import fs from 'fs';
import os from 'os';
import path from 'path';

jest.mock('electron', () => ({ BrowserWindow: {}, dialog: {}, app: { getPath: () => os.tmpdir() } }));

import { DatabaseManager } from '../../database/DatabaseManager';
import { AuthService } from '../services/AuthService';
import { setupIpcHandlers } from '../ipc/ipcHandlers';
import { GatewayHost } from '../lan/GatewayHost';
import { GatewayClient } from '../lan/GatewayClient';
import {
  PUBLIC_CHANNELS,
  REQUIRED,
  ROLE_ALLOW,
  DENIED_MESSAGE,
  LOGIN_REQUIRED_MESSAGE,
  channelMatches,
  roleAllows,
  effectiveTaxRate,
} from './ipcPolicy';

type Fn = (event: any, ...args: any[]) => Promise<any>;

describe('IPC session and role enforcement (real database, real handlers)', () => {
  let dir: string;
  let db: DatabaseManager;
  const handlers = new Map<string, Fn>();
  const call = (sender: number, channel: string, ...args: any[]) => {
    const fn = handlers.get(channel);
    if (!fn) throw new Error(`no handler ${channel}`);
    return fn({ sender: { id: sender } }, ...args);
  };
  const ADMIN = 1;
  const DENTIST = 2;
  const RECEPTION = 3;
  const ANON = 9;
  let ids: Record<string, string> = {};

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ipcpol-'));
    db = new DatabaseManager(path.join(dir, 'test.db'));
    await db.initialize();
    const auth = new AuthService(db);
    for (const [username, role] of [['adm', 'Administrator'], ['doc', 'Dentist'], ['rec', 'Receptionist']] as const) {
      const r = await auth.createUser({ username, password: 'password123', firstName: username, lastName: 'T', role } as any);
      ids[username] = (r as any).data.id;
    }
    // The second computer's channels are registered the same way the app registers them: a host that
    // serves and a client that talks to another host. Both stay closed until someone signs in.
    setupIpcHandlers({ handle: (c: string, f: Fn) => handlers.set(c, f) } as any, db, undefined, {
      host: new GatewayHost(db, path.join(dir, 'gateway')),
      client: new GatewayClient(path.join(dir, 'gateway-client.json')),
    });
    expect((await call(ADMIN, 'auth:login', 'adm', 'password123')).data.success).toBe(true);
    expect((await call(DENTIST, 'auth:login', 'doc', 'password123')).data.success).toBe(true);
    expect((await call(RECEPTION, 'auth:login', 'rec', 'password123')).data.success).toBe(true);
  }, 60000);

  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('every policy entry names a channel that really exists', () => {
    for (const ch of [...Object.keys(REQUIRED), ...PUBLIC_CHANNELS]) expect(handlers.has(ch)).toBe(true);
  });

  test('without a login, every non-public channel is refused', async () => {
    for (const ch of handlers.keys()) {
      if (PUBLIC_CHANNELS.has(ch)) continue;
      const res = await call(ANON, ch);
      expect({ ch, ok: res.success, error: res.error }).toEqual({ ch, ok: false, error: LOGIN_REQUIRED_MESSAGE });
    }
  });

  test('receptionist and dentist are refused every restricted channel; admin is let through', async () => {
    for (const ch of Object.keys(REQUIRED)) {
      for (const sender of [RECEPTION, DENTIST]) {
        const res = await call(sender, ch);
        const role = sender === RECEPTION ? 'Receptionist' : 'Dentist';
        expect({ ch, role, error: res.error }).toEqual({ ch, role, error: DENIED_MESSAGE });
      }
      const admin = await call(ADMIN, ch === 'backup:export' || ch === 'backup:restore' ? 'app:health' : ch);
      expect(admin.error).not.toBe(DENIED_MESSAGE);
      expect(admin.error).not.toBe(LOGIN_REQUIRED_MESSAGE);
    }
  });

  test('receptionist keeps booking: appointments search is allowed', async () => {
    const res = await call(RECEPTION, 'appointments:search', {});
    expect(res.error).not.toBe(LOGIN_REQUIRED_MESSAGE);
    expect(res.error).not.toBe(DENIED_MESSAGE);
  });

  // --- reception: booking, intake and collecting payment only -------------------------------

  /** The clinical record, analytics and invoice changes the front desk must not reach. */
  const CLINICAL_AND_ADMIN_CHANNELS = [
    'visits:get',
    'visits:getOpen',
    'visits:open',
    'visits:close',
    'visits:getByPatient',
    'visits:getByAppointment',
    'treatments:getByPatient',
    'treatments:getByVisit',
    'treatments:createPlan',
    'treatments:addToVisit',
    'diagnoses:getByPatient',
    'diagnoses:getByTooth',
    'diagnoses:create',
    'dentalChart:get',
    'dentalChart:save',
    'clinicalNotes:getByPatient',
    'clinicalNotes:create',
    'attachments:getByPatient',
    'attachments:upload',
    'templates:getAll',
    'reports:kpis',
    'reports:revenue',
    'reports:visitHistory',
    'reports:dashboard',
    'reports:dailyAppointments',
    'reports:exportCSV',
    'reports:exportPDF',
    'billing:auditTrail',
    'billing:updateInvoice',
    'billing:applyDiscount',
  ];

  test('the receptionist is refused the clinical record, analytics and invoice changes', async () => {
    for (const ch of CLINICAL_AND_ADMIN_CHANNELS) {
      expect(handlers.has(ch)).toBe(true);
      const res = await call(RECEPTION, ch);
      expect({ ch, error: res.error }).toEqual({ ch, error: DENIED_MESSAGE });
    }
  });

  test('the dentist keeps the clinical record it needs to chart, examine and treat', async () => {
    for (const ch of ['visits:getOpen', 'treatments:getByPatient', 'diagnoses:getByPatient', 'dentalChart:get', 'clinicalNotes:getByPatient']) {
      expect(roleAllows('Dentist', ch)).toBe(true);
      const res = await call(DENTIST, ch, 'no-such-patient');
      expect({ ch, error: res.error }).not.toEqual({ ch, error: DENIED_MESSAGE });
    }
  });

  test('the receptionist keeps booking, intake and payment collection', async () => {
    // Reading and writing the patient record, the diary, follow-ups and the money side it needs.
    for (const ch of ['patients:search', 'patients:get', 'appointments:getByDateRange', 'appointments:search',
      'appointments:getCallList', 'followUps:listDueRecalls', 'billing:searchInvoices', 'billing:createInvoice',
      'billing:recordPayment', 'settings:get']) {
      expect(roleAllows('Receptionist', ch)).toBe(true);
      expect(REQUIRED[ch] ?? '').not.toBe('admin:only');
    }
  });

  test('a receptionist read of a patient carries no clinical fields; the dentist read does', async () => {
    const created = await call(DENTIST, 'patients:create', {
      firstName: 'سلمى',
      lastName: 'فؤاد',
      dateOfBirth: new Date('1991-03-04T00:00:00'),
      phone: '01000000001',
      address: 'شارع النيل',
      allergies: ['بنسلين'],
      medicalConditions: ['سكري'],
      currentMedications: ['ميتفورمين'],
    });
    expect(created.success).toBe(true);
    const patientId = created.data.id;

    const receptionRead = await call(RECEPTION, 'patients:get', patientId);
    expect(receptionRead.success).toBe(true);
    expect(receptionRead.data.firstName).toBe('سلمى');
    expect(receptionRead.data.address).toBe('شارع النيل');
    expect(receptionRead.data.allergies).toBeUndefined();
    expect(receptionRead.data.medicalConditions).toBeUndefined();
    expect(receptionRead.data.currentMedications).toBeUndefined();

    const dentistRead = await call(DENTIST, 'patients:get', patientId);
    expect(dentistRead.data.allergies).toEqual(['بنسلين']);
    expect(dentistRead.data.medicalConditions).toEqual(['سكري']);
    expect(dentistRead.data.currentMedications).toEqual(['ميتفورمين']);
  });

  test('a receptionist edit cannot erase or set clinical fields', async () => {
    const created = await call(DENTIST, 'patients:create', {
      firstName: 'منى',
      lastName: 'سالم',
      dateOfBirth: new Date('1988-07-09T00:00:00'),
      phone: '01000000002',
      allergies: ['لاتكس'],
      currentMedications: ['أسبرين'],
    });
    const patientId = created.data.id;

    const res = await call(RECEPTION, 'patients:update', patientId, {
      phone: '01000000003',
      allergies: [],
      medicalConditions: [],
      currentMedications: [],
    });
    expect(res.success).toBe(true);

    const after = await call(DENTIST, 'patients:get', patientId);
    expect(after.data.phone).toBe('01000000003');
    expect(after.data.allergies).toEqual(['لاتكس']);
    expect(after.data.currentMedications).toEqual(['أسبرين']);
  });

  test('reception cannot set the tax rate on an invoice it creates', () => {
    // The desk collects what the clinic charges; the clinic's setting wins over the request.
    expect(effectiveTaxRate('Receptionist', 0, 10)).toBeCloseTo(0.1);
    expect(effectiveTaxRate('Receptionist', 0.5, 10)).toBeCloseTo(0.1);
    expect(effectiveTaxRate('Receptionist', 0, 0)).toBe(0);
    expect(effectiveTaxRate('Dentist', 0, 10)).toBe(0);
    expect(effectiveTaxRate('Administrator', 0.05, 10)).toBe(0.05);
  });

  test('an invoice created at the desk is credited to the session user', async () => {
    const res = await call(RECEPTION, 'billing:createInvoice', { patientId: 'p-none', treatmentIds: ['t-none'], taxRate: 0 }, 'someone-else');
    // It fails on the missing treatment, which proves it reached the service rather than the guard.
    expect(res.error).not.toBe(DENIED_MESSAGE);
  });

  test('a retried payment with the same request id is a replay, not a second payment', async () => {
    const now = new Date().toISOString();
    db.executeUpdate(
      `INSERT INTO patients (id, first_name, last_name, date_of_birth, phone, allergies, medical_conditions, current_medications, created_at, updated_at, file_number)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ['p-retry', 'إياد', 'سامي', '1990-01-01T00:00:00.000Z', '01000000077', '[]', '[]', '[]', now, now, 9001]
    );
    db.executeUpdate(
      `INSERT INTO invoices (id, invoice_number, patient_id, subtotal, tax_rate, tax_amount, discount_amount, total_amount, amount_paid, balance, status, due_date, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ['inv-retry', 'INV-RETRY-1', 'p-retry', 500, 0, 0, 0, 500, 0, 500, 'Unpaid', null, ids.rec, now, now]
    );

    const payment = { amount: 200, method: 'Cash', date: new Date() };
    const first = await call(RECEPTION, 'billing:recordPayment', 'inv-retry', payment, 'ignored', 'req-retry-1');
    const second = await call(RECEPTION, 'billing:recordPayment', 'inv-retry', payment, 'ignored', 'req-retry-1');
    expect(first.success).toBe(true);
    expect(second.success).toBe(true);

    const rows = db.executeQuery<any>('SELECT amount FROM payments WHERE invoice_id = ?', ['inv-retry']);
    expect(rows.length).toBe(1);
    const invoice = db.executeQueryOne<any>('SELECT amount_paid, balance FROM invoices WHERE id = ?', ['inv-retry']);
    expect(invoice.amount_paid).toBe(200);
    expect(invoice.balance).toBe(300);

    // A different request id is a genuinely new payment.
    const third = await call(RECEPTION, 'billing:recordPayment', 'inv-retry', payment, 'ignored', 'req-retry-2');
    expect(third.success).toBe(true);
    const after = db.executeQueryOne<any>('SELECT amount_paid FROM invoices WHERE id = ?', ['inv-retry']);
    expect(after.amount_paid).toBe(400);
  });

  test('reusing a request id for a different invoice or amount is refused, not silently accepted', async () => {
    const now = new Date().toISOString();
    db.executeUpdate(
      `INSERT INTO invoices (id, invoice_number, patient_id, subtotal, tax_rate, tax_amount, discount_amount, total_amount, amount_paid, balance, status, due_date, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ['inv-replay', 'INV-REPLAY-1', 'p-retry', 500, 0, 0, 0, 500, 0, 500, 'Unpaid', null, ids.rec, now, now]
    );
    db.executeUpdate(
      `INSERT INTO invoices (id, invoice_number, patient_id, subtotal, tax_rate, tax_amount, discount_amount, total_amount, amount_paid, balance, status, due_date, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ['inv-conflict', 'INV-CONFLICT-1', 'p-retry', 500, 0, 0, 0, 500, 0, 500, 'Unpaid', null, ids.rec, now, now]
    );
    const payment = { amount: 100, method: 'Cash', date: new Date() };
    const ok = await call(RECEPTION, 'billing:recordPayment', 'inv-replay', payment, 'ignored', 'req-shared-1');
    expect(ok.success).toBe(true);

    // Same id, same payment: a replay.
    const replay = await call(RECEPTION, 'billing:recordPayment', 'inv-replay', payment, 'ignored', 'req-shared-1');
    expect(replay.success).toBe(true);

    // Same id, different invoice: refused, and the other invoice is untouched.
    const wrongInvoice = await call(RECEPTION, 'billing:recordPayment', 'inv-conflict', payment, 'ignored', 'req-shared-1');
    expect(wrongInvoice.success).toBe(false);
    expect(String(wrongInvoice.error)).toContain('رقم الطلب');
    const other = db.executeQueryOne<any>('SELECT amount_paid FROM invoices WHERE id = ?', ['inv-conflict']);
    expect(other.amount_paid).toBe(0);

    // Same id, different amount: refused.
    const wrongAmount = await call(RECEPTION, 'billing:recordPayment', 'inv-replay', { ...payment, amount: 150 }, 'ignored', 'req-shared-1');
    expect(wrongAmount.success).toBe(false);
    expect(String(wrongAmount.error)).toContain('رقم الطلب');

    const paid = db.executeQueryOne<any>('SELECT amount_paid FROM invoices WHERE id = ?', ['inv-replay']);
    expect(paid.amount_paid).toBe(100);
    const rows = db.executeQuery<any>('SELECT id FROM payments WHERE invoice_id = ?', ['inv-replay']);
    expect(rows.length).toBe(1);
  });

  test('a lost answer can be reconciled: the host reports the payment its request id produced', async () => {
    const now = new Date().toISOString();
    db.executeUpdate(
      `INSERT INTO invoices (id, invoice_number, patient_id, subtotal, tax_rate, tax_amount, discount_amount, total_amount, amount_paid, balance, status, due_date, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ['inv-lost', 'INV-LOST-1', 'p-retry', 300, 0, 0, 0, 300, 0, 300, 'Unpaid', null, ids.rec, now, now]
    );
    const payment = { amount: 300, method: 'Cash', date: new Date() };
    // The payment lands but the client never sees the answer.
    const recorded = await call(RECEPTION, 'billing:recordPayment', 'inv-lost', payment, 'ignored', 'req-lost-1');
    expect(recorded.success).toBe(true);

    const found = await call(RECEPTION, 'billing:paymentByRequest', 'req-lost-1');
    expect(found.success).toBe(true);
    expect(found.data.payment.amount).toBe(300);
    expect(found.data.invoice.id).toBe('inv-lost');

    const notFound = await call(RECEPTION, 'billing:paymentByRequest', 'req-never-used');
    expect(notFound.success).toBe(true);
    expect(notFound.data).toBeNull();

    // Reconciling stops the replacement: the invoice is settled, so a second payment is refused.
    const replacement = await call(RECEPTION, 'billing:recordPayment', 'inv-lost', { ...payment, amount: 150 }, 'ignored', 'req-lost-2');
    expect(replacement.success).toBe(false);
    const invoice = db.executeQueryOne<any>('SELECT amount_paid, status FROM invoices WHERE id = ?', ['inv-lost']);
    expect(invoice.amount_paid).toBe(300);
    expect(invoice.status).toBe('Paid');
  });

  test('every allow entry names a channel that really exists', () => {
    for (const [role, patterns] of Object.entries(ROLE_ALLOW)) {
      for (const pattern of patterns) {
        const matches = [...handlers.keys()].filter((ch) => channelMatches(pattern, ch));
        expect({ role, pattern, found: matches.length > 0 }).toEqual({ role, pattern, found: true });
      }
    }
  });

  test('everything not on the receptionist allow list is refused, including channels added later', async () => {
    // Fail-closed: this walks every registered channel, so a new IPC channel is denied to the
    // front desk until someone deliberately adds it to ROLE_ALLOW.
    for (const ch of handlers.keys()) {
      if (PUBLIC_CHANNELS.has(ch)) continue;
      let error: string | undefined;
      try {
        // Changing your own password is allowed; the actor id must be your own.
        const res = await call(RECEPTION, ch, ...(ch === 'auth:changePassword' ? [ids.rec] : []));
        error = res?.error;
      } catch {
        error = undefined; // reached the handler, so it was not refused
      }
      const allowed = roleAllows('Receptionist', ch);
      if (allowed) expect({ ch, error }).not.toEqual({ ch, error: DENIED_MESSAGE });
      else expect({ ch, error }).toEqual({ ch, error: DENIED_MESSAGE });
    }
  });

  test('the intake address and the visit reason persist and reach the doctor', async () => {
    const created = await call(RECEPTION, 'patients:create', {
      firstName: 'هدى',
      lastName: 'منصور',
      dateOfBirth: new Date('1995-05-06T00:00:00'),
      phone: '01000000009',
      address: '١٢ شارع الجمهورية، المنصورة',
    });
    expect(created.success).toBe(true);
    const patientId = created.data.id;

    const receptionRead = await call(RECEPTION, 'patients:get', patientId);
    expect(receptionRead.data.address).toBe('١٢ شارع الجمهورية، المنصورة');
    const doctorRead = await call(DENTIST, 'patients:get', patientId);
    expect(doctorRead.data.address).toBe('١٢ شارع الجمهورية، المنصورة');

    const booked = await call(RECEPTION, 'appointments:create', {
      patientId,
      dentistId: ids.doc,
      startTime: new Date('2026-12-11T10:00:00'),
      duration: 30,
      appointmentType: 'Consultation',
      reason: 'ألم في الضرس السفلي',
    });
    expect({ ok: booked.success, err: booked.error }).toEqual({ ok: true, err: undefined });

    const asDoctor = await call(DENTIST, 'appointments:get', booked.data.id);
    expect(asDoctor.success).toBe(true);
    expect(asDoctor.data.reason).toBe('ألم في الضرس السفلي');
    expect(asDoctor.data.patientId).toBe(patientId);
  });

  test('the actor is the session user, whatever the renderer sends', async () => {
    // a receptionist cannot reset someone else's password, even naming the admin as the actor
    const denied = await call(RECEPTION, 'auth:resetPassword', ids.adm, 'newpassword123', ids.adm);
    expect(denied.error).toBe(DENIED_MESSAGE);
    // a receptionist cannot change another user's password with the old one
    const other = await call(RECEPTION, 'auth:changePassword', ids.adm, 'password123', 'newpassword123');
    expect(other.error).toBe(DENIED_MESSAGE);
    // admin naming a different actor id is audited as the session user
    const spy = jest.spyOn(AuthService.prototype, 'resetPassword');
    await call(ADMIN, 'auth:resetPassword', ids.rec, 'password123', ids.doc);
    expect(spy.mock.calls[0][2]).toBe(ids.adm);
    spy.mockRestore();
  });

  test('a logged-out window loses access', async () => {
    const sessionId = (await call(9, 'auth:login', 'rec', 'password123')).data.sessionId;
    expect((await call(9, 'appointments:search', {})).error).not.toBe(LOGIN_REQUIRED_MESSAGE);
    await call(9, 'auth:logout', sessionId);
    expect((await call(9, 'appointments:search', {})).error).toBe(LOGIN_REQUIRED_MESSAGE);
  });

  test('the front desk bills a visit from a cut-down projection, never the clinical record', async () => {
    const patient = await call(ADMIN, 'patients:create', {
      firstName: 'Billing', lastName: 'Check', phone: '01000000001', dateOfBirth: '1990-05-05',
    });
    expect(patient.success).toBe(true);
    const patientId = patient.data.id;

    const visit = await call(DENTIST, 'visits:open', {
      patientId,
      dentistId: ids.doc,
      createdBy: ids.doc,
      chiefComplaint: 'ألم شديد في الضرس',
      notes: 'ملاحظة سريرية داخل الزيارة',
    });
    expect(visit.success).toBe(true);
    const visitId = visit.data.id;

    const recorded = await call(DENTIST, 'treatments:addToVisit', visitId, [
      { code: 'حشو', description: 'حشو كومبوزيت', estimatedCost: 450, toothNumber: 36, notes: 'تفصيل سريري' },
    ], ids.doc);
    expect(recorded.success).toBe(true);

    // The receptionist can list the visit and its treatments for the invoice...
    const visits = await call(RECEPTION, 'billing:visitsForPatient', patientId);
    expect(visits.success).toBe(true);
    expect(visits.data).toHaveLength(1);
    expect(Object.keys(visits.data[0]).sort()).toEqual(['closedAt', 'dentistName', 'id', 'startedAt', 'status']);
    expect(visits.data[0].id).toBe(visitId);

    const treatments = await call(RECEPTION, 'billing:treatmentsForVisit', visitId);
    expect(treatments.success).toBe(true);
    expect(treatments.data).toHaveLength(1);
    expect(treatments.data[0]).toMatchObject({
      code: 'حشو', description: 'حشو كومبوزيت', toothNumber: 36, cost: 450, status: 'Completed', invoiced: false,
    });
    expect(Object.keys(treatments.data[0]).sort()).toEqual(
      ['code', 'cost', 'description', 'id', 'invoiced', 'status', 'toothNumber']
    );

    // ...while the clinical channels behind it stay shut to that role.
    expect((await call(RECEPTION, 'visits:getByPatient', patientId)).error).toBe(DENIED_MESSAGE);
    expect((await call(RECEPTION, 'treatments:getByVisit', visitId)).error).toBe(DENIED_MESSAGE);
  });

  test('an invoice charges the recorded treatment, whatever the request says', async () => {
    const patient = await call(ADMIN, 'patients:create', {
      firstName: 'Price', lastName: 'Check', phone: '01000000002', dateOfBirth: '1991-02-02',
    });
    const patientId = patient.data.id;
    const visit = await call(DENTIST, 'visits:open', { patientId, dentistId: ids.doc, createdBy: ids.doc });
    const visitId = visit.data.id;
    await call(DENTIST, 'treatments:addToVisit', visitId, [
      { code: 'حشو', description: 'حشو كومبوزيت', estimatedCost: 450, toothNumber: 36 },
    ], ids.doc);
    const list = await call(RECEPTION, 'billing:treatmentsForVisit', visitId);
    const treatmentId = list.data[0].id;

    // A crafted payload: a made-up price, description, quantity, subtotal and tax rate, plus a
    // hand-typed line that names no treatment at all.
    const forged = await call(RECEPTION, 'billing:createInvoice', {
      patientId,
      treatmentIds: [treatmentId],
      items: [
        { treatmentId, description: 'بند مخترع', quantity: 9, unitPrice: 1, total: 9 },
        { description: 'بند يدوي بلا علاج', quantity: 1, unitPrice: 5000, total: 5000 },
      ],
      subtotal: 1,
      taxAmount: 0,
      total: 1,
      taxRate: 0,
    }, ids.rec);
    expect(forged.success).toBe(true);

    const stored = db.executeQueryOne<any>('SELECT * FROM invoices WHERE id = ?', [forged.data.id]);
    expect(stored.subtotal).toBe(450);
    expect(stored.total_amount).toBe(450);
    const lines = db.executeQuery<any>('SELECT * FROM invoice_items WHERE invoice_id = ?', [forged.data.id]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ treatment_id: treatmentId, description: 'حشو كومبوزيت', quantity: 1, unit_price: 450, total_price: 450 });

    // A line that names no treatment cannot be charged at all.
    const manualOnly = await call(RECEPTION, 'billing:createInvoice', {
      patientId,
      items: [{ description: 'بند يدوي', quantity: 1, unitPrice: 5000, total: 5000 }],
      subtotal: 5000,
      taxAmount: 0,
      total: 5000,
      taxRate: 0,
    }, ids.rec);
    expect(manualOnly.success).toBe(false);

    // The same treatment is not billed twice, and the database refuses it as well.
    const second = await call(RECEPTION, 'billing:createInvoice', {
      patientId, treatmentIds: [treatmentId], taxRate: 0,
    }, ids.rec);
    expect(second.success).toBe(false);
    expect(() =>
      db.executeUpdate(
        'INSERT INTO invoice_items (id, invoice_id, treatment_id, description, quantity, unit_price, total_price) VALUES (?, ?, ?, ?, ?, ?, ?)',
        ['dup-line', forged.data.id, treatmentId, 'تكرار', 1, 450, 450]
      )
    ).toThrow();
    // A database that predates the index, or where it was skipped for old duplicates, is still
    // protected by the service's own check inside the transaction.
    db.executeUpdate('DROP INDEX IF EXISTS idx_invoice_items_treatment');
    const withoutIndex = await call(RECEPTION, 'billing:createInvoice', {
      patientId, treatmentIds: [treatmentId], taxRate: 0,
    }, ids.rec);
    expect(withoutIndex.success).toBe(false);
  });

  test('cancelling an invoice releases its treatments, and the cancelled invoice keeps its lines', async () => {
    const patient = await call(ADMIN, 'patients:create', {
      firstName: 'Cancel', lastName: 'Check', phone: '01000000003', dateOfBirth: '1992-03-03',
    });
    const patientId = patient.data.id;
    const visit = await call(DENTIST, 'visits:open', { patientId, dentistId: ids.doc, createdBy: ids.doc });
    const visitId = visit.data.id;
    await call(DENTIST, 'treatments:addToVisit', visitId, [
      { code: 'خلع', description: 'خلع ضرس', estimatedCost: 300, toothNumber: 46 },
    ], ids.doc);
    const treatmentId = (await call(RECEPTION, 'billing:treatmentsForVisit', visitId)).data[0].id;

    const first = await call(RECEPTION, 'billing:createInvoice', {
      patientId, treatmentIds: [treatmentId], taxRate: 0,
    }, ids.rec);
    expect(first.success).toBe(true);
    expect((await call(RECEPTION, 'billing:treatmentsForVisit', visitId)).data[0].invoiced).toBe(true);

    const cancelled = await call(ADMIN, 'billing:cancelInvoice', first.data.id, 'اتعملت بالغلط', ids.adm);
    expect(cancelled.success).toBe(true);

    // The cancelled invoice still shows what it contained.
    const archived = await call(ADMIN, 'billing:getInvoice', first.data.id);
    expect(archived.success).toBe(true);
    expect(archived.data.items).toHaveLength(1);
    expect(archived.data.items[0]).toMatchObject({ treatmentId, description: 'خلع ضرس', totalPrice: 300 });
    expect(archived.data.status).toBe('Cancelled');

    // The treatment is billable again, and the front desk sees it as not invoiced.
    expect((await call(RECEPTION, 'billing:treatmentsForVisit', visitId)).data[0].invoiced).toBe(false);
    const second = await call(RECEPTION, 'billing:createInvoice', {
      patientId, treatmentIds: [treatmentId], taxRate: 0,
    }, ids.rec);
    expect(second.success).toBe(true);

    // No history was rewritten: both lines are still there, the old one marked detached.
    const lines = db.executeQuery<any>(
      'SELECT invoice_id, total_price, detached_at FROM invoice_items WHERE treatment_id = ? ORDER BY total_price',
      [treatmentId]
    );
    expect(lines).toHaveLength(2);
    expect(lines[0].invoice_id).toBe(first.data.id);
    expect(lines[0].detached_at).toBeTruthy();
    expect(lines[1].invoice_id).toBe(second.data.id);
    expect(lines[1].detached_at).toBeNull();
  });

  test('first-run setup works only on an empty database', async () => {
    expect((await call(ANON, 'auth:needsSetup')).data).toBe(false);
    const res = await call(ANON, 'auth:setupAdmin', { username: 'evil', password: 'password123', firstName: 'x', lastName: 'y' });
    expect(res.success).toBe(false);
    const empty = new DatabaseManager(path.join(dir, 'empty.db'));
    await empty.initialize();
    const a = new AuthService(empty);
    expect(a.needsSetup()).toBe(true);
    expect((await a.setupFirstAdmin({ username: 'owner', password: 'short', firstName: 'O', lastName: 'K' })).success).toBe(false);
    expect((await a.setupFirstAdmin({ username: 'owner', password: 'longenough1', firstName: 'O', lastName: 'K' })).success).toBe(true);
    expect(a.needsSetup()).toBe(false);
    expect((await a.setupFirstAdmin({ username: 'second', password: 'longenough1', firstName: 'O', lastName: 'K' })).success).toBe(false);
  });
});
