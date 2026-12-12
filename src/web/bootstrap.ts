import { Buffer } from 'buffer';
import bcrypt from 'bcryptjs';
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import { DatabaseManager } from '../database/DatabaseManager';
import { setupIpcHandlers } from '../main/ipc/ipcHandlers';
import { AuthService } from '../main/services/AuthService';
import { PatientService } from '../main/services/PatientService';
import { AppointmentService } from '../main/services/AppointmentService';
import { TreatmentService } from '../main/services/TreatmentService';
import { DiagnosisService } from '../main/services/DiagnosisService';
import { BillingService } from '../main/services/BillingService';
import { InventoryService } from '../main/services/InventoryService';
import { DentalChartService } from '../main/services/DentalChartService';
import { VisitService } from '../main/services/VisitService';
import demoChart from './demoChart.json';
import { __preload, __setWriteListener } from './shims/fs';
import { clearFile, loadFile, saveFileDebounced } from './persistence';

(globalThis as any).Buffer = Buffer;
(globalThis as any).__SQLJS_CONFIG__ = { locateFile: () => wasmUrl };

const DB_PATH = '/demo/clinic.db';

async function seed(db: DatabaseManager, auth: AuthService, demoPassword: string) {
  const patients = new PatientService(db);
  const appts = new AppointmentService(db);
  const treatments = new TreatmentService(db);
  const billing = new BillingService(db);
  const inventory = new InventoryService(db);
  const charts = new DentalChartService(db);

  const admin = (await auth.createUser({ username: 'demo', password: demoPassword, firstName: 'Demo', lastName: 'Admin', role: 'Administrator' })).data!;
  const dentist = (await auth.createUser({ username: 'dr.hassan', password: demoPassword + 'd', firstName: 'Hassan', lastName: 'Mahmoud', role: 'Dentist' })).data!;
  const dentist2 = (await auth.createUser({ username: 'dr.mona', password: demoPassword + 'm', firstName: 'Mona', lastName: 'Adel', role: 'Dentist' })).data!;
  // A front-desk account, so the demo can show what reception sees (read-only chart, no clinical actions).
  await auth.createUser({ username: 'frontdesk', password: demoPassword + 'r', firstName: 'Sara', lastName: 'Fouad', role: 'Receptionist' });

  const people: Array<[string, string, string, string, string[]]> = [
    ['Ahmed', 'Samir', '1988-03-14', '0100 000 0001', ['Penicillin']],
    ['Sara', 'Khaled', '1995-07-02', '0100 000 0002', []],
    ['Omar', 'Fathy', '1979-11-23', '0100 000 0003', ['Latex']],
    ['Nour', 'Ibrahim', '2001-01-30', '0100 000 0004', []],
    ['Laila', 'Mostafa', '1968-09-09', '0100 000 0005', []],
    ['Youssef', 'Adly', '2010-05-18', '0100 000 0006', []],
  ];
  const created = people.map(([firstName, lastName, dob, phone, allergies]) =>
    patients.createPatient({ firstName, lastName, dateOfBirth: new Date(dob), phone, allergies, email: `${firstName.toLowerCase()}@example.com` })
  );

  const today = new Date();
  const slot = (dayOffset: number, hour: number) => {
    const d = new Date(today);
    d.setDate(d.getDate() + dayOffset);
    d.setHours(hour, 0, 0, 0);
    return d;
  };
  const types = ['Checkup', 'Cleaning', 'Filling', 'Consultation'];
  // All of today, one patient an hour, so the day sheet has a real queue to show.
  const booked = created.map((p, i) =>
    appts.createAppointment(
      {
        patientId: p.id,
        dentistId: i % 2 ? dentist2.id : dentist.id,
        startTime: slot(0, 9 + i),
        duration: 30,
        appointmentType: types[i % 4],
      },
      admin.id
    )
  );

  // The day in progress: one visit finished, one patient waiting, one in the chair.
  const visits = new VisitService(db, appts);
  const finished = visits.openVisit({ appointmentId: booked[0].id, createdBy: dentist.id });
  treatments.addTreatmentsToVisit(
    finished.id,
    [{ code: 'T16', description: 'حشو كومبوزيت', estimatedCost: 900, toothNumber: 16 }],
    dentist.id
  );
  visits.closeVisit(finished.id, { notes: 'حشوة كومبوزيت في الضرس العلوي الأيمن، والمريض مرتاح.' });
  appts.setStatus(booked[1].id, 'Arrived');
  const inChair = visits.openVisit({
    appointmentId: booked[2].id,
    chiefComplaint: 'ألم في الضرس السفلي',
    createdBy: dentist.id,
  });
  const diagnoses = new DiagnosisService(db);
  diagnoses.createDiagnosis(
    created[2].id,
    { visitId: inChair.id, toothNumber: 46, title: 'التهاب لب', severity: 'Severe', details: 'ألم مستمر مع البرد' },
    dentist.id
  );
  treatments.addTreatmentsToVisit(
    inChair.id,
    [{ code: 'T46', description: 'علاج عصب', estimatedCost: 1800, toothNumber: 46 }],
    dentist.id
  );

  const plan = treatments.createTreatmentPlan(created[0].id, [
    { code: 'D2391', description: 'Composite filling', estimatedCost: 900, toothNumber: 26 },
    { code: 'D1110', description: 'Scaling and polishing', estimatedCost: 450 },
  ], dentist.id);
  treatments.completeTreatment(plan.treatments[0].id, { completedBy: dentist.id });
  // A charted mouth, so the dental chart tab has a real chart to show.
  charts.saveChart(created[0].id, demoChart as any, 0, dentist.id);

  const inv = billing.createInvoice({ patientId: created[0].id, treatmentIds: [plan.treatments[0].id], taxRate: 0 }, admin.id);
  billing.recordPayment(inv.id, { amount: 500, method: 'Cash', date: new Date() }, admin.id);

  [
    ['Composite resin A2', 'Restorative', 'syringe', 14, 10, 120],
    ['Lidocaine 2%', 'Anesthetics', 'cartridge', 6, 20, 15],
    ['Nitrile gloves (M)', 'Consumables', 'box', 40, 12, 90],
    ['Dental floss', 'Consumables', 'pack', 3, 10, 25],
  ].forEach(([name, category, unitOfMeasure, currentQuantity, minimumThreshold, unitCost]) =>
    inventory.createItem({ name, category, unitOfMeasure, currentQuantity, minimumThreshold, unitCost } as any)
  );

  // Twelve more patients, so the list and the reports look like a clinic rather than a test.
  const morePeople: Array<[string, string, string, string, string[]]> = [
    ['Mahmoud', 'El-Sayed', '1972-02-11', '0100 000 0007', ['Aspirin']],
    ['Hoda', 'Fawzy', '1990-12-05', '0100 000 0008', []],
    ['Karim', 'Nabil', '1985-06-19', '0100 000 0009', []],
    ['Dina', 'Shawky', '1998-09-27', '0100 000 0010', ['Penicillin', 'Latex']],
    ['Tarek', 'Hegazy', '1964-04-02', '0100 000 0011', []],
    ['Mai', 'Abdelrahman', '2003-08-15', '0100 000 0012', []],
    ['Sherif', 'Kamal', '1979-01-08', '0100 000 0013', []],
    ['Nada', 'Younis', '1993-11-30', '0100 000 0014', []],
    ['Amr', 'Zaki', '1968-07-21', '0100 000 0015', ['Ibuprofen']],
    ['Rania', 'Sabry', '1987-03-03', '0100 000 0016', []],
    ['Hany', 'Mostafa', '1991-10-12', '0100 000 0017', []],
    ['Salma', 'Adel', '2000-05-06', '0100 000 0018', []],
  ];
  const extra = morePeople.map(([firstName, lastName, dob, phone, allergies]) =>
    patients.createPatient({ firstName, lastName, dateOfBirth: new Date(dob), phone, allergies, email: `${firstName.toLowerCase()}@example.com` })
  );
  const everyone = [...created, ...extra];

  // A month of finished work behind today, so the dashboard and the reports have numbers.
  const history: Array<[number, number, string, string, number, number]> = [
    [0, 2, 'D1110', 'Scaling and polishing', 450, 450],
    [1, 3, 'D2391', 'Composite filling', 900, 400],
    [2, 4, 'T46', 'علاج عصب', 1800, 1800],
    [3, 5, 'D7140', 'خلع ضرس', 600, 600],
    [4, 6, 'D1110', 'Scaling and polishing', 450, 0],
    [5, 7, 'D2391', 'Composite filling', 900, 900],
    [6, 8, 'D9310', 'استشارة', 250, 250],
    [7, 9, 'T16', 'حشو كومبوزيت', 900, 500],
    [8, 11, 'D1110', 'Scaling and polishing', 450, 450],
    [9, 12, 'T46', 'علاج عصب', 1800, 900],
    [10, 14, 'D7140', 'خلع ضرس', 600, 600],
    [11, 16, 'D2391', 'Composite filling', 900, 0],
    [0, 18, 'D9310', 'استشارة', 250, 250],
    [3, 21, 'D1110', 'Scaling and polishing', 450, 450],
    [5, 24, 'D7140', 'خلع ضرس', 600, 600],
  ];
  history.forEach(([patientIndex, daysAgo, code, description, cost, paid], i) => {
    try {
      const patient = everyone[patientIndex % everyone.length];
      const appt = appts.createAppointment(
        {
          patientId: patient.id,
          dentistId: i % 2 ? dentist2.id : dentist.id,
          startTime: slot(-daysAgo, 9 + (i % 6)),
          duration: 30,
          appointmentType: 'Treatment',
        },
        admin.id
      );
      appts.setStatus(appt.id, 'Completed');
      const visit = visits.openVisit({ appointmentId: appt.id, createdBy: dentist.id });
      const visitPlan = treatments.addTreatmentsToVisit(
        visit.id,
        [{ code, description, estimatedCost: cost }],
        dentist.id
      );
      visits.closeVisit(visit.id, { notes: 'تم العلاج، والمريض بخير.' });
      const treatmentId = visitPlan.treatments[0].id;
      treatments.completeTreatment(treatmentId, { completedBy: dentist.id });
      const invoice = billing.createInvoice({ patientId: patient.id, treatmentIds: [treatmentId], taxRate: 0 }, admin.id);
      if (paid > 0) {
        billing.recordPayment(
          invoice.id,
          { amount: paid, method: i % 3 === 0 ? 'Card' : 'Cash', date: new Date() },
          admin.id
        );
      }
    } catch {
      /* the demo should still open if one seeded row is rejected */
    }
  });

  // A diagnosis or two on every patient, so any file a visitor opens has something in it.
  const dxTemplates: Array<[number, string, string, string]> = [
    [26, 'تسوس عميق', 'Moderate', 'تسوس في السطح الإطباقي مع حساسية للبرد'],
    [36, 'التهاب لثة', 'Mild', 'نزيف بسيط عند التنظيف'],
    [46, 'التهاب لب', 'Severe', 'ألم مستمر يوقظ المريض ليلاً'],
    [16, 'كسر في التاج', 'Moderate', 'كسر قديم في الحافة الإنسية'],
    [24, 'تسوس سطحي', 'Mild', 'بقعة بيضاء على السطح الدهليزي'],
  ];
  everyone.forEach((patient, i) => {
    const first = dxTemplates[i % dxTemplates.length];
    const second = dxTemplates[(i + 2) % dxTemplates.length];
    [first, second].forEach(([toothNumber, title, severity, details]) => {
      try {
        diagnoses.createDiagnosis(
          patient.id,
          { toothNumber, title, severity, details } as any,
          i % 2 ? dentist2.id : dentist.id
        );
      } catch {
        /* ignore a rejected row */
      }
    });
  });
}

export async function bootstrap(): Promise<void> {
  const saved = await loadFile(DB_PATH);
  if (saved) __preload(DB_PATH, saved);
  __setWriteListener((p, data) => { if (p === DB_PATH) saveFileDebounced(DB_PATH, data); });

  const db = new DatabaseManager(DB_PATH, '/demo/backups');
  await db.initialize();

  const handlers = new Map<string, (...a: any[]) => any>();
  setupIpcHandlers({ handle: (c: string, fn: any) => handlers.set(c, fn), on: () => {} } as any, db);

  // A fixed demo login, so the link can be handed out together with its credentials.
  const auth = new AuthService(db);
  const demoPassword = 'demo1234';
  const isFresh = (db.executeQueryOne<any>('SELECT COUNT(*) as count FROM users')?.count ?? 0) === 0;
  if (isFresh) {
    await seed(db, auth, demoPassword);
  } else {
    // returning visitor: make sure the published demo login still works on this copy
    const hash = await bcrypt.hash(demoPassword, 10);
    db.executeUpdate("UPDATE users SET password_hash = ?, is_active = 1 WHERE username = 'demo'", [hash]);
  }
  (window as any).__DEMO__ = { username: 'demo', password: demoPassword };
  (window as any).__DEMO_RESET__ = async () => {
    await clearFile(DB_PATH);
    window.location.reload();
  };

  // Things a browser page cannot do. Say so in plain Arabic instead of failing oddly.
  const NOT_IN_DEMO = 'ده مش متاح في النسخة التجريبية. البرنامج الكامل بيعمل كده على جهاز العيادة.';
  ['backup:export', 'backup:restore', 'backup:run', 'billing:generatePDF'].forEach((channel) => {
    handlers.set(channel, async () => ({ success: false, error: NOT_IN_DEMO }));
  });
  Array.from(handlers.keys())
    .filter((channel) => channel.startsWith('lan:'))
    .forEach((channel) => handlers.set(channel, async () => ({ success: false, error: NOT_IN_DEMO })));

  (window as any).api = {
    invoke: async (channel: string, ...args: any[]) => {
      const h = handlers.get(channel);
      if (!h) return { success: false, error: `Unknown channel ${channel}` };
      return h({}, ...args);
    },
    on: () => {},
    removeListener: () => {},
  };
}
