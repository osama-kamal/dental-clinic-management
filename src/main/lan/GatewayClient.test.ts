import fs from 'fs';
import os from 'os';
import path from 'path';
import { DatabaseManager } from '../../database/DatabaseManager';
import { AuthService } from '../services/AuthService';
import { AppointmentService } from '../services/AppointmentService';
import { PatientService } from '../services/PatientService';
import { BookingGateway } from './BookingGateway';
import { GatewayClient } from './GatewayClient';

/**
 * The second computer, as the app itself does it: the real client against a real gateway over TLS
 * on localhost, with sample data. This is the one-machine check; a real two-PC run is separate.
 */
describe('the second computer over the gateway (sample data, real TLS on localhost)', () => {
  const PC1 = 1; // the window on the second computer
  let dir: string;
  let db: DatabaseManager;
  let gateway: BookingGateway;
  let client: GatewayClient;
  let configPath: string;
  let dentistId: string;
  let patientId: string;
  let appointmentId: string;
  let visitId = '';
  let deviceId = '';

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gwclient-'));
    db = new DatabaseManager(path.join(dir, 'c.db'));
    await db.initialize();
    const auth = new AuthService(db);
    for (const [username, role] of [
      ['doc', 'Dentist'],
      ['rec', 'Receptionist'],
      ['adm', 'Administrator'],
    ] as const) {
      const created: any = await auth.createUser({ username, password: 'password123', firstName: username, lastName: 'Sample', role } as any);
      if (role === 'Dentist') dentistId = created.data.id;
    }

    const patients = new PatientService(db);
    patientId = patients.createPatient({
      firstName: 'سلمى',
      lastName: 'فؤاد',
      dateOfBirth: new Date('1992-04-11T00:00:00'),
      phone: '01000000001',
      address: '٤ شارع النيل، المنصورة',
    }).id;

    const appointments = new AppointmentService(db);
    const booked = appointments.createAppointment(
      {
        patientId,
        dentistId,
        startTime: new Date(),
        duration: 30,
        appointmentType: 'كشف',
        notes: 'ألم في الضرس السفلي',
      },
      dentistId
    );
    appointmentId = booked.id;

    gateway = new BookingGateway({ db, auth, appointments, patients, certDir: path.join(dir, 'cert') });
    const port = await gateway.start(0, '127.0.0.1');
    configPath = path.join(dir, 'gateway-client.json');
    client = new GatewayClient(configPath);
    (global as any).__gatewayPort = port;
  }, 60000);

  const port = () => (global as any).__gatewayPort as number;

  test('nothing works before pairing', async () => {
    expect(client.status(PC1).paired).toBe(false);
    const call = await client.appointments(PC1, new Date().toISOString(), new Date().toISOString());
    expect(call).toEqual({ success: false, error: expect.any(String), kind: 'not-paired' });
  });

  test('a wrong code does not pair, and a code only exists while pairing is open', async () => {
    const closed = await client.pair({ host: '127.0.0.1', port: port(), code: '12345678' }, PC1);
    expect(closed.success).toBe(false);
    expect((closed as any).kind).toBe('refused');

    gateway.openPairing();
    const wrong = await client.pair({ host: '127.0.0.1', port: port(), code: '00000000' }, PC1);
    expect(wrong.success).toBe(false);
    expect(client.status(PC1).paired).toBe(false);
  });

  test('pairing pins the certificate the host actually presented', async () => {
    const opened = gateway.openPairing();
    const paired = await client.pair({ host: '127.0.0.1', port: port(), code: opened.code, deviceName: 'جهاز الدكتور' }, PC1);
    expect(paired.success).toBe(true);
    expect(paired.success && paired.data.paired).toBe(true);

    const saved = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    expect(saved.fingerprint).toBe(gateway.fingerprint);
    expect(saved.deviceName).toBe('جهاز الدكتور');
    // The device token is a credential: only the app's own user may read it.
    if (process.platform !== 'win32') {
      expect(fs.statSync(configPath).mode & 0o077).toBe(0);
    }
    const row: any = db.executeQueryOne<any>('SELECT id, token_hash FROM paired_devices');
    deviceId = row.id;
    // The token itself is never stored on the host, only its hash.
    expect(row.token_hash).not.toBe(saved.deviceToken);
  });

  test('the doctor signs in through the gateway, not the local database', async () => {
    const wrong = await client.login(PC1, 'doc', 'not-the-password');
    expect(wrong.success).toBe(false);
    expect((wrong as any).kind).toBe('refused');

    const signedIn = await client.login(PC1, 'doc', 'password123');
    expect(signedIn.success).toBe(true);
    expect(signedIn.success && signedIn.data.user?.role).toBe('Dentist');
  });

  test('the day list and the booking itself come from the host', async () => {
    const from = new Date(new Date().setHours(0, 0, 0, 0)).toISOString();
    const to = new Date(new Date().setHours(23, 59, 59, 0)).toISOString();
    const list = await client.appointments(PC1, from, to);
    expect(list.success).toBe(true);
    expect(list.success && (list.data as any[]).map((r) => r.id)).toContain(appointmentId);

    const detail: any = await client.appointment(PC1, appointmentId);
    expect(detail.success).toBe(true);
    expect(detail.data.patient.firstName).toBe('سلمى');
    expect(detail.data.patient.address).toBe('٤ شارع النيل، المنصورة');
    expect(detail.data.reason).toBe('ألم في الضرس السفلي');
  });

  test('the clinic name and currency come from the host, so money reads the same on both', async () => {
    const clinic: any = await client.clinic(PC1);
    expect(clinic.success).toBe(true);
    expect(clinic.data.currencySymbol).toBe('ج.م');
  });

  test('the doctor charts, and a second save with the old revision is a conflict', async () => {
    const empty: any = await client.chart(PC1, patientId);
    expect(empty.success).toBe(true);
    expect(empty.data.revision).toBe(0);

    const chart = { teeth: { 16: { status: 'filling' } } };
    const saved: any = await client.saveChart(PC1, patientId, chart, 0);
    expect(saved.success).toBe(true);
    expect(saved.data.revision).toBe(1);

    const stale: any = await client.saveChart(PC1, patientId, { teeth: { 16: { status: 'crown' } } }, 0);
    expect(stale.success).toBe(false);
    expect(stale.kind).toBe('conflict');

    const reread: any = await client.chart(PC1, patientId);
    expect(reread.data.chart).toEqual(chart);
    expect(reread.data.revision).toBe(1);
  });

  test('the visit opens, is found again after a reload, and closes with notes', async () => {
    const opened: any = await client.openVisit(PC1, { appointmentId, patientId, dentistId, chiefComplaint: 'ألم' });
    expect(opened.success).toBe(true);
    visitId = opened.data.id;

    const found: any = await client.visitForAppointment(PC1, appointmentId);
    expect(found.success).toBe(true);
    expect(found.data.id).toBe(visitId);
    expect(found.data.status).toBe('Open');

    const closed: any = await client.closeVisit(PC1, visitId, 'حشو ضرس ١٦');
    expect(closed.success).toBe(true);
    expect(closed.data.status).not.toBe('Open');

    const after: any = await client.visitForAppointment(PC1, appointmentId);
    expect(after.data.status).not.toBe('Open');
  });

  test('a treatment recorded in the visit lands on the host, ready for reception to bill', async () => {
    const opened: any = await client.openVisit(PC1, { patientId, dentistId, chiefComplaint: 'حشو' });
    const visit = opened.data.id;
    const recorded: any = await client.recordTreatments(PC1, visit, [
      { code: 'حشو', description: 'حشو كومبوزيت', toothNumber: 26, estimatedCost: 450, notes: 'سطح إطباقي' },
    ]);
    expect(recorded.success).toBe(true);
    expect(recorded.data[0]).toMatchObject({ description: 'حشو كومبوزيت', toothNumber: 26, estimatedCost: 450 });

    // The same row reception's invoice reads: one visit, one patient, the cost the doctor set.
    const row: any = db.executeQueryOne<any>('SELECT visit_id, tooth_number, estimated_cost FROM treatments WHERE id = ?', [recorded.data[0].id]);
    expect(row.visit_id).toBe(visit);
    expect(row.estimated_cost).toBe(450);
    const plan: any = db.executeQueryOne<any>('SELECT patient_id FROM treatment_plans WHERE id = (SELECT treatment_plan_id FROM treatments WHERE id = ?)', [recorded.data[0].id]);
    expect(plan.patient_id).toBe(patientId);

    const list: any = await client.visitTreatments(PC1, visit);
    expect((list.data as any[]).length).toBe(1);

    // The same request id again is the same treatment: a retry after a lost answer, not a second one.
    const retried: any = await client.recordTreatments(PC1, visit, [
      { code: 'حشو', description: 'حشو كومبوزيت', toothNumber: 26, estimatedCost: 450 },
    ], 'req-treatment-1');
    expect(retried.success).toBe(true);
    const again: any = await client.recordTreatments(PC1, visit, [
      { code: 'حشو', description: 'حشو كومبوزيت', toothNumber: 26, estimatedCost: 450 },
    ], 'req-treatment-1');
    expect(again.success).toBe(true);
    expect((again.data as any[]).length).toBe(2); // the first treatment and the one recorded above
    const rows: any = db.executeQuery<any>('SELECT id FROM treatments WHERE request_id = ?', ['req-treatment-1']);
    expect(rows.length).toBe(1);
  });

  test('clinical notes are written and read back', async () => {
    const created: any = await client.createNote(PC1, patientId, 'حساسية من البنسلين', 'Consultation');
    expect(created.success).toBe(true);
    const list: any = await client.notes(PC1, patientId);
    expect(list.success).toBe(true);
    expect((list.data as any[]).map((n) => n.noteText)).toContain('حساسية من البنسلين');
  });

  test('payment status is figures only, and there is no way to pay from here', async () => {
    const now = new Date().toISOString();
    db.executeUpdate(
      `INSERT INTO invoices (id, invoice_number, patient_id, subtotal, tax_rate, tax_amount, total_amount, amount_paid, balance, status, created_by, created_at, updated_at)
       VALUES ('inv-2', 'INV-0002', ?, 500, 0, 0, 500, 200, 300, 'Partial', ?, ?, ?)`,
      [patientId, dentistId, now, now]
    );
    const billing: any = await client.billing(PC1, patientId);
    expect(billing.success).toBe(true);
    expect(billing.data[0]).toMatchObject({ invoiceNumber: 'INV-0002', total: 500, paid: 200, balance: 300 });

    // The client has no payment method at all: nothing in this class can send one.
    expect((client as any).recordPayment).toBeUndefined();
  });

  test('the receptionist on the second computer cannot reach the clinical routes', async () => {
    const rec = new GatewayClient(configPath);
    const signedIn = await rec.login(PC1, 'rec', 'password123');
    expect(signedIn.success).toBe(true);
    const chart = await rec.chart(PC1, patientId);
    expect(chart.success).toBe(false);
    expect((chart as any).kind).toBe('refused');
    const billing = await rec.billing(PC1, patientId);
    expect(billing.success).toBe(false);
  });

  test('a revoked device is refused on the next call, and signing in again does not help', async () => {
    gateway.revokeDevice(deviceId);
    const call: any = await client.appointments(PC1, new Date().toISOString(), new Date().toISOString());
    expect(call.success).toBe(false);
    expect(call.kind).toBe('unauthorized');
    const again = await client.login(PC1, 'doc', 'password123');
    expect(again.success).toBe(false);
  });

  test('an unreachable host is a lost answer, not a refusal', async () => {
    // A second device pairs and signs in while the host is up, then the host goes away.
    const opened = gateway.openPairing();
    const fresh = new GatewayClient(configPath);
    const paired = await fresh.pair({ host: '127.0.0.1', port: port(), code: opened.code, deviceName: 'جهاز تانٍ' }, PC1);
    expect(paired.success).toBe(true);
    expect((await fresh.login(PC1, 'doc', 'password123')).success).toBe(true);

    await gateway.stop();
    const call: any = await fresh.appointments(PC1, new Date().toISOString(), new Date().toISOString());
    expect(call.success).toBe(false);
    // The request may have reached the host; the screen must not claim it failed.
    expect(call.kind).toBe('network');
  });

  test('unpairing forgets the host on this computer', async () => {
    const status = client.unpair(PC1);
    expect(status.paired).toBe(false);
    expect(fs.existsSync(configPath)).toBe(false);
  });
});
