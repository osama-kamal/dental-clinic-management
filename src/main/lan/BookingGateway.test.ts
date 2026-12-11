import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import https from 'https';
import crypto from 'crypto';
import tls from 'tls';
import { DatabaseManager } from '../../database/DatabaseManager';
import { AuthService } from '../services/AuthService';
import { AppointmentService } from '../services/AppointmentService';
import { PatientService } from '../services/PatientService';
import { BookingGateway } from './BookingGateway';

const hmac = (k: string, m: string) => crypto.createHmac('sha256', k).update(m).digest('hex');

describe('booking gateway (sample data, real TLS on localhost)', () => {
  let dir: string;
  let db: DatabaseManager;
  let gw: BookingGateway;
  let port: number;
  let dentistId: string;
  let deviceToken = '';
  let hostPem = '';
  const sessions: Record<string, string> = {};

  /** A client that pins the host certificate fingerprint, like the second computer does. */
  const req = (method: string, p: string, opts: { token?: string; session?: string; body?: any; pin?: string; pinPem?: string; raw?: string } = {}) =>
    new Promise<{ status: number; json: any }>((resolve, reject) => {
      const data = opts.raw ?? (opts.body ? JSON.stringify(opts.body) : '');
      const r = https.request(
        {
          host: '127.0.0.1',
          port,
          path: p,
          method,
          // With a pinned certificate the client trusts ONLY that certificate; without one (pairing) it
          // has nothing to trust yet and reads the certificate to pin.
          ...(opts.pinPem
            ? { rejectUnauthorized: true, ca: [opts.pinPem], checkServerIdentity: () => undefined }
            : { rejectUnauthorized: false }),
          headers: {
            'Content-Type': 'application/json',
            ...(opts.token ? { Authorization: `Device ${opts.token}` } : {}),
            ...(opts.session ? { 'X-Session': opts.session } : {}),
          },
        },
        (res) => {
          let s = '';
          res.on('data', (c) => (s += c));
          res.on('end', () => resolve({ status: res.statusCode || 0, json: s ? JSON.parse(s) : null }));
        }
      );
      r.on('error', reject);
      // Pinning, as the second computer does it: the certificate must be the one seen at pairing.
      r.on('socket', (sock) => {
        sock.on('secureConnect', () => {
          if (opts.pin !== undefined && (sock as tls.TLSSocket).getPeerCertificate().fingerprint256 !== opts.pin) {
            r.destroy(new Error('certificate does not match the pinned one'));
          }
        });
      });
      r.end(data);
    });

  const pairWith = async (code: string, pin?: string) => {
    const nonce = crypto.randomBytes(16).toString('hex');
    const fp = await new Promise<string>((resolve, reject) => {
      const s = tls.connect({ host: '127.0.0.1', port, rejectUnauthorized: false }, () => {
        const f = s.getPeerCertificate().fingerprint256;
        s.end();
        resolve(f);
      });
      s.on('error', reject);
    });
    const res = await req('POST', '/v1/pair', { pin, body: { deviceName: 'PC2', nonce, proof: hmac(code, `pair|${nonce}|${fp}`) } });
    return { res, nonce, fp };
  };

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gw-'));
    db = new DatabaseManager(path.join(dir, 't.db'));
    await db.initialize();
    const auth = new AuthService(db);
    for (const [u, role] of [['rec', 'Receptionist'], ['doc', 'Dentist'], ['adm', 'Administrator']] as const) {
      const r: any = await auth.createUser({ username: u, password: 'password123', firstName: u, lastName: 'Sample', role } as any);
      if (role === 'Dentist') dentistId = r.data.id;
    }
    gw = new BookingGateway({ db, auth, appointments: new AppointmentService(db), patients: new PatientService(db), certDir: path.join(dir, 'cert') });
    port = await gw.start(0, '127.0.0.1');
  }, 60000);

  afterAll(async () => {
    await gw.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('plain HTTP is not served', async () => {
    await expect(
      new Promise((resolve, reject) => {
        const r = http.request({ host: '127.0.0.1', port, path: '/v1/dentists', method: 'GET' }, (res) => resolve(res.statusCode));
        r.on('error', reject);
        r.setTimeout(3000, () => reject(new Error('timeout')));
        r.end();
      })
    ).rejects.toBeDefined();
  });

  test('nothing works before pairing', async () => {
    expect((await req('GET', '/v1/dentists')).status).toBe(401);
    expect((await req('GET', '/v1/appointments?from=2026-01-01&to=2026-01-02', { token: 'x'.repeat(43) })).status).toBe(401);
    expect((await req('POST', '/v1/pair', { body: { nonce: 'n'.repeat(20), proof: 'x' } })).status).toBe(403); // not open
  });

  test('pairing: a wrong code fails, five wrong tries close pairing', async () => {
    const { code } = gw.openPairing();
    const wrong = code === '00000000' ? '11111111' : '00000000';
    for (let i = 0; i < 5; i++) expect((await pairWith(wrong)).res.status).toBe(403);
    expect((await pairWith(code)).res.status).toBe(403); // closed after too many tries
  });

  test('pairing: a man in the middle with another certificate cannot complete it', async () => {
    const { code } = gw.openPairing();
    // The client believes the host fingerprint is something else (a different certificate in the path).
    const nonce = crypto.randomBytes(16).toString('hex');
    const res = await req('POST', '/v1/pair', { body: { deviceName: 'PC2', nonce, proof: hmac(code, `pair|${nonce}|AA:BB:CC`) } });
    expect(res.status).toBe(403);
    expect(gw.listDevices().length).toBe(0);
  });

  test('pairing with the right code works once, and the host proves the code too', async () => {
    const { code } = gw.openPairing();
    const { res, nonce, fp } = await pairWith(code, gw.fingerprint);
    expect(res.status).toBe(200);
    hostPem = fs.readFileSync(path.join(dir, 'cert', 'gateway-cert.pem'), 'utf8');
    expect(res.json.hostProof).toBe(hmac(code, `host|${nonce}|${fp}`));
    deviceToken = res.json.deviceToken;
    expect((await pairWith(code)).res.status).toBe(403); // one-time
    // the stored token is hashed
    const stored = db.executeQuery<any>('SELECT token_hash FROM paired_devices')[0].token_hash;
    expect(stored).not.toBe(deviceToken);
  });

  test('a client pinned to another certificate refuses to talk', async () => {
    // the right certificate is accepted...
    expect((await req('GET', '/v1/dentists', { token: deviceToken, pinPem: hostPem })).status).toBe(401); // reached the host (no login yet)
    // ...a different certificate in the path is not
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const other = require('selfsigned').generate([{ name: 'commonName', value: 'attacker' }], { days: 30, keySize: 2048 });
    await expect(req('GET', '/v1/dentists', { token: deviceToken, pinPem: other.cert })).rejects.toBeDefined();
  });

  test('staff sign in over the paired device; wrong passwords lock the device out', async () => {
    for (const u of ['rec', 'doc', 'adm']) {
      const r = await req('POST', '/v1/login', { token: deviceToken, body: { username: u, password: 'password123' } });
      expect(r.status).toBe(200);
      sessions[u] = r.json.session;
    }
    for (let i = 0; i < 5; i++) expect((await req('POST', '/v1/login', { token: deviceToken, body: { username: 'rec', password: 'bad' } })).status).toBe(401);
    expect((await req('POST', '/v1/login', { token: deviceToken, body: { username: 'rec', password: 'password123' } })).status).toBe(429);
  });

  let apptId = '';
  test('reception books a new patient with intake; the booking is stored', async () => {
    const start = new Date(Date.now() + 86_400_000).toISOString();
    const r = await req('POST', '/v1/appointments', {
      token: deviceToken,
      session: sessions.rec,
      body: {
        dentistId,
        startTime: start,
        duration: 30,
        appointmentType: 'Consultation',
        reason: 'ألم في الضرس السفلي',
        newPatient: { firstName: 'سامي', lastName: 'نموذج', dateOfBirth: '1990-05-17', phone: '01000000000', address: 'القاهرة، حي النموذج' },
      },
    });
    expect(r.status).toBe(201);
    apptId = r.json.id;
  });

  test('the doctor sees the booking and the intake on the second computer; reason is not a diagnosis', async () => {
    const day = new Date();
    const list = await req('GET', `/v1/appointments?from=${day.toISOString()}&to=${new Date(+day + 3 * 86_400_000).toISOString()}`, { token: deviceToken, session: sessions.doc });
    expect(list.status).toBe(200);
    expect(list.json.length).toBe(1);
    const d = await req('GET', `/v1/appointments/${apptId}`, { token: deviceToken, session: sessions.doc });
    expect(d.status).toBe(200);
    expect(d.json.reason).toBe('ألم في الضرس السفلي');
    expect(d.json.patient).toMatchObject({ firstName: 'سامي', lastName: 'نموذج', dateOfBirth: '1990-05-17', address: 'القاهرة، حي النموذج', phone: '01000000000' });
    expect(d.json.patient).toHaveProperty('allergies');
    const keys = JSON.stringify(d.json);
    for (const forbidden of ['diagnos', 'invoice', 'balance', 'password', 'clinicalNote', 'chart']) expect(keys.toLowerCase()).not.toContain(forbidden.toLowerCase());
  });

  test('reception sees the booking and basic intake but not the medical lists', async () => {
    const d = await req('GET', `/v1/appointments/${apptId}`, { token: deviceToken, session: sessions.rec });
    expect(d.status).toBe(200);
    expect(d.json.patient.address).toBe('القاهرة، حي النموذج');
    expect(d.json.patient).not.toHaveProperty('allergies');
    expect(d.json.patient).not.toHaveProperty('medicalConditions');
  });

  test('the doctor cannot book or cancel; reception can cancel', async () => {
    const body = { dentistId, startTime: new Date(Date.now() + 2 * 86_400_000).toISOString(), duration: 30, appointmentType: 'Checkup', patientId: 'x' };
    expect((await req('POST', '/v1/appointments', { token: deviceToken, session: sessions.doc, body })).status).toBe(403);
    expect((await req('POST', `/v1/appointments/${apptId}/cancel`, { token: deviceToken, session: sessions.doc, body: { reason: 'x' } })).status).toBe(403);
    expect((await req('POST', `/v1/appointments/${apptId}/cancel`, { token: deviceToken, session: sessions.rec, body: { reason: 'المريض اعتذر' } })).status).toBe(200);
  });

  let patientId = '';
  test('the doctor charts on the second computer: save, read back, and a stale revision is a conflict', async () => {
    const d = await req('GET', `/v1/appointments/${apptId}`, { token: deviceToken, session: sessions.doc });
    patientId = d.json.patient.id;
    const chart = { adult: { 11: { status: 'Filled' } }, child: {} };

    const save = await req('PUT', `/v1/patients/${patientId}/chart`, {
      token: deviceToken,
      session: sessions.doc,
      body: { chart, expectedRevision: 0 },
    });
    expect(save.status).toBe(200);
    expect(save.json.revision).toBe(1);

    const read = await req('GET', `/v1/patients/${patientId}/chart`, { token: deviceToken, session: sessions.doc });
    expect(read.status).toBe(200);
    expect(read.json.revision).toBe(1);

    // Another computer saved in the meantime: this write must be refused, not silently applied.
    const stale = await req('PUT', `/v1/patients/${patientId}/chart`, {
      token: deviceToken,
      session: sessions.doc,
      body: { chart: { adult: {}, child: {} }, expectedRevision: 0 },
    });
    expect(stale.status).toBe(409);

    const after = await req('GET', `/v1/patients/${patientId}/chart`, { token: deviceToken, session: sessions.doc });
    expect(after.json.revision).toBe(1);
  });

  test('reception is refused the chart, visits and clinical notes', async () => {
    const attempts: Array<[string, string, any]> = [
      ['GET', `/v1/patients/${patientId}/chart`, undefined],
      ['PUT', `/v1/patients/${patientId}/chart`, { chart: {}, expectedRevision: 1 }],
      ['POST', '/v1/visits', { patientId }],
      ['GET', `/v1/patients/${patientId}/notes`, undefined],
      ['POST', `/v1/patients/${patientId}/notes`, { noteText: 'x', noteType: 'General' }],
    ];
    for (const [method, p, body] of attempts) {
      const r = await req(method, p, { token: deviceToken, session: sessions.rec, body });
      expect({ p, status: r.status }).toEqual({ p, status: 403 });
    }
  });

  test('the doctor opens a visit for the booking, writes a note, and closes the visit', async () => {
    const book = await req('POST', '/v1/appointments', {
      token: deviceToken,
      session: sessions.rec,
      body: { dentistId, startTime: new Date(Date.now() + 3 * 86_400_000).toISOString(), duration: 30, appointmentType: 'Checkup', patientId },
    });
    expect(book.status).toBe(201);

    const open = await req('POST', '/v1/visits', {
      token: deviceToken,
      session: sessions.doc,
      body: { appointmentId: book.json.id, chiefComplaint: 'ألم في الضرس' },
    });
    expect(open.status).toBe(201);
    expect(open.json.id).toBeTruthy();

    const close = await req('POST', `/v1/visits/${open.json.id}/close`, {
      token: deviceToken,
      session: sessions.doc,
      body: { notes: 'تم الفحص' },
    });
    expect(close.status).toBe(200);

    const note = await req('POST', `/v1/patients/${patientId}/notes`, {
      token: deviceToken,
      session: sessions.doc,
      body: { noteText: 'ملاحظة من الكشف', noteType: 'Treatment' },
    });
    expect(note.status).toBe(201);

    const notes = await req('GET', `/v1/patients/${patientId}/notes`, { token: deviceToken, session: sessions.doc });
    expect(notes.status).toBe(200);
    expect(notes.json.length).toBe(1);

    const empty = await req('POST', `/v1/patients/${patientId}/notes`, {
      token: deviceToken,
      session: sessions.doc,
      body: { noteText: '   ', noteType: 'General' },
    });
    expect(empty.status).toBe(400);
  });

  test('a recorded treatment takes the mapped materials out of stock once, even on retry', async () => {
    const now = new Date().toISOString();
    db.executeUpdate(
      'INSERT INTO inventory_items (id, name, category, unit_of_measure, current_quantity, minimum_threshold, unit_cost, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ['item-composite', 'كومبوزيت', 'Consumables', 'أمبولة', 10, 2, 40, now, now]
    );
    db.executeUpdate(
      'INSERT INTO treatment_material_defaults (code, item_id, quantity, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      ['حشو', 'item-composite', 2, now, now]
    );

    // The doctor's form reads the usual quantities from the main computer.
    const defaults = await req('GET', '/v1/treatment-defaults', { token: deviceToken, session: sessions.doc });
    expect(defaults.status).toBe(200);
    expect(defaults.json).toEqual([{ code: 'حشو', itemId: 'item-composite', name: 'كومبوزيت', unit: 'أمبولة', quantity: 2 }]);
    expect((await req('GET', '/v1/treatment-defaults', { token: deviceToken, session: sessions.rec })).status).toBe(403);

    const book = await req('POST', '/v1/appointments', {
      token: deviceToken,
      session: sessions.rec,
      body: { dentistId, startTime: new Date(Date.now() + 4 * 86_400_000).toISOString(), duration: 30, appointmentType: 'Checkup', patientId },
    });
    const open = await req('POST', '/v1/visits', {
      token: deviceToken,
      session: sessions.doc,
      body: { appointmentId: book.json.id, chiefComplaint: 'ألم' },
    });
    const visitId = open.json.id;

    const body = {
      requestId: 'req-stock-1',
      treatments: [{ code: 'حشو', description: 'حشو كومبوزيت', toothNumber: 36, estimatedCost: 450, materialsUsed: [{ itemId: 'item-composite', quantity: 3 }] }],
    };
    const first = await req('POST', `/v1/visits/${visitId}/treatments`, { token: deviceToken, session: sessions.doc, body });
    expect([200, 201]).toContain(first.status);
    const afterFirst = db.executeQueryOne<any>('SELECT current_quantity FROM inventory_items WHERE id = ?', ['item-composite']);
    expect(afterFirst.current_quantity).toBe(7);

    // The same request id is a retry, not a second treatment: stock does not move again.
    const retry = await req('POST', `/v1/visits/${visitId}/treatments`, { token: deviceToken, session: sessions.doc, body });
    expect([200, 201]).toContain(retry.status);
    const afterRetry = db.executeQueryOne<any>('SELECT current_quantity FROM inventory_items WHERE id = ?', ['item-composite']);
    expect(afterRetry.current_quantity).toBe(7);
    const treatments = db.executeQuery<any>("SELECT id FROM treatments WHERE visit_id = ?", [visitId]);
    expect(treatments).toHaveLength(1);

    // The movement is tied to the treatment, so the stock history says which one used it.
    const movement = db.executeQueryOne<any>(
      "SELECT quantity_change, reference_id FROM inventory_transactions WHERE item_id = 'item-composite'"
    );
    expect(movement).toMatchObject({ quantity_change: -3, reference_id: treatments[0].id });
  });

  test('administrator screens follow the account: the admin on this computer gets them, nobody else does', async () => {
    const now = new Date().toISOString();
    db.executeUpdate(
      'INSERT INTO inventory_items (id, name, category, unit_of_measure, current_quantity, minimum_threshold, unit_cost, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ['item-sealant', 'سيلانت', 'Consumables', 'سرنجة', 12, 3, 60, now, now]
    );

    // Nothing here for reception or for a dentist who is not an administrator.
    for (const session of [sessions.rec, sessions.doc]) {
      for (const [method, path, body] of [
        ['GET', '/v1/admin/materials', undefined],
        ['POST', '/v1/admin/materials', { code: 'حشو', itemId: 'item-sealant', quantity: 1 }],
        ['GET', '/v1/admin/inventory', undefined],
        ['POST', '/v1/admin/inventory/item-sealant/adjust', { quantity: 5 }],
        ['GET', '/v1/admin/invoices', undefined],
        ['GET', '/v1/admin/reports', undefined],
        ['GET', '/v1/admin/settings', undefined],
        ['PUT', '/v1/admin/settings', { name: 'x' }],
      ] as Array<[string, string, any]>) {
        const r = await req(method, path, { token: deviceToken, session, body });
        expect({ path, status: r.status }).toEqual({ path, status: 403 });
      }
    }

    // The administrator, signed in on the second computer, configures materials from here.
    const saved = await req('POST', '/v1/admin/materials', {
      token: deviceToken,
      session: sessions.adm,
      body: { code: 'تنظيف', itemId: 'item-sealant', quantity: 2 },
    });
    expect(saved.status).toBe(200);
    expect(saved.json).toContainEqual({ code: 'تنظيف', itemId: 'item-sealant', name: 'سيلانت', unit: 'سرنجة', quantity: 2 });

    const inventory = await req('GET', '/v1/admin/inventory', { token: deviceToken, session: sessions.adm });
    expect(inventory.status).toBe(200);
    expect(inventory.json.find((i: any) => i.id === 'item-sealant')).toMatchObject({ name: 'سيلانت', quantity: 12 });

    // A stock correction from here is recorded as an adjustment by that account.
    const adjusted = await req('POST', '/v1/admin/inventory/item-sealant/adjust', {
      token: deviceToken,
      session: sessions.adm,
      body: { quantity: 9, reason: 'جرد' },
    });
    expect(adjusted.status).toBe(200);
    const movement = db.executeQueryOne<any>(
      "SELECT quantity_change, performed_by, transaction_type FROM inventory_transactions WHERE item_id = 'item-sealant' ORDER BY created_at DESC LIMIT 1"
    );
    expect(movement).toMatchObject({ quantity_change: -3, transaction_type: 'Adjustment' });

    const invoices = await req('GET', '/v1/admin/invoices', { token: deviceToken, session: sessions.adm });
    expect(invoices.status).toBe(200);
    expect(Array.isArray(invoices.json)).toBe(true);

    const reports = await req('GET', '/v1/admin/reports', { token: deviceToken, session: sessions.adm });
    expect(reports.status).toBe(200);
    expect(Object.keys(reports.json).sort()).toEqual(['outstanding', 'todayBookings', 'todayCharged', 'todayInvoices', 'todayPaid']);

    const settings = await req('GET', '/v1/admin/settings', { token: deviceToken, session: sessions.adm });
    expect(settings.status).toBe(200);
    expect(settings.json.currencyCode).toBeTruthy();

    // There is still no route here that takes, changes or reverses a payment.
    for (const path of ['/v1/admin/payments', '/v1/admin/invoices/x/pay']) {
      const r = await req('POST', path, { token: deviceToken, session: sessions.adm, body: { amount: 1 } });
      expect({ path, status: r.status }).toEqual({ path, status: 404 });
    }
  });

  test('the doctor sees the payment status of the booking, read only; reception cannot use that route', async () => {
    const now = new Date().toISOString();
    db.executeUpdate(
      `INSERT INTO invoices (id, invoice_number, patient_id, subtotal, tax_rate, tax_amount, discount_amount, total_amount, amount_paid, balance, status, due_date, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ['inv-gw', 'INV-GW-1', patientId, 900, 0, 0, 0, 900, 100, 800, 'Partial', null, dentistId, now, now]
    );

    const read = await req('GET', `/v1/patients/${patientId}/billing`, { token: deviceToken, session: sessions.doc });
    expect(read.status).toBe(200);
    expect(read.json.length).toBe(1);
    expect(read.json[0]).toMatchObject({ invoiceNumber: 'INV-GW-1', total: 900, paid: 100, balance: 800, status: 'Partial' });

    expect((await req('GET', `/v1/patients/${patientId}/billing`, { token: deviceToken, session: sessions.rec })).status).toBe(403);
    // No route here takes money or changes an invoice.
    expect((await req('POST', `/v1/patients/${patientId}/billing`, { token: deviceToken, session: sessions.doc, body: { amount: 50 } })).status).toBe(404);
  });

  test('no other part of the app is reachable: billing, inventory, users, backup, generic IPC all 404', async () => {
    for (const p of ['/v1/invoices', '/v1/inventory', '/v1/users', '/v1/backup', '/ipc/inventory:search', '/v1/patients', '/v1/diagnoses', '/']) {
      const r = await req('GET', p, { token: deviceToken, session: sessions.adm });
      expect({ p, status: r.status }).toEqual({ p, status: 404 });
    }
  });

  test('a session cannot be used without its device, and bad input is refused', async () => {
    expect((await req('GET', '/v1/dentists', { session: sessions.doc })).status).toBe(401);
    expect((await req('GET', '/v1/appointments?from=2026-01-01&to=2027-12-31', { token: deviceToken, session: sessions.doc })).status).toBe(400);
    expect((await req('POST', '/v1/appointments', { token: deviceToken, session: sessions.rec, raw: 'x'.repeat(40_000) })).status).toBe(413);
    expect((await req('POST', '/v1/appointments', { token: deviceToken, session: sessions.rec, body: { dentistId: 'nope' } })).status).toBe(400);
  });

  test('revoking the device cuts it off immediately', async () => {
    const id = gw.listDevices()[0].id;
    gw.revokeDevice(id);
    expect((await req('GET', '/v1/dentists', { token: deviceToken, session: sessions.doc })).status).toBe(401);
  });
});
