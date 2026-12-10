import { randomUUID } from 'crypto';
import fs from 'fs';
import path from 'path';
import { DatabaseManager } from '../../database/DatabaseManager';
import { TreatmentService } from './TreatmentService';

/**
 * A treatment is recorded in the visit it was done in and still belongs to the patient's
 * plan, and the tooth is a column of its own rather than "(tooth 24)" in the description.
 */
describe('Treatments recorded in visits', () => {
  let db: DatabaseManager;
  let service: TreatmentService;
  const testDbPath = path.join(__dirname, '../../test-data/treatment-visit-test.db');
  let patientId: string;
  let dentistId: string;

  beforeEach(async () => {
    for (const suffix of ['', '-shm', '-wal']) {
      if (fs.existsSync(`${testDbPath}${suffix}`)) fs.unlinkSync(`${testDbPath}${suffix}`);
    }
    db = new DatabaseManager(testDbPath);
    await db.initialize();
    service = new TreatmentService(db);

    const now = new Date().toISOString();
    patientId = randomUUID();
    db.executeUpdate(
      `INSERT INTO patients (
        id, first_name, last_name, date_of_birth, phone,
        allergies, medical_conditions, current_medications, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [patientId, 'Mona', 'Adel', '1990-05-05', '555-0100', '[]', '[]', '[]', now, now]
    );
    dentistId = randomUUID();
    db.executeUpdate(
      `INSERT INTO users (id, username, password_hash, first_name, last_name, role, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [dentistId, 'dr.test', 'x', 'Dr', 'Test', 'Dentist', 1, now, now]
    );
  });

  afterEach(() => {
    db.close();
  });

  const makeVisit = (status: 'Open' | 'Closed' = 'Open'): string => {
    const id = randomUUID();
    const now = new Date().toISOString();
    db.executeUpdate(
      `INSERT INTO visits (id, patient_id, dentist_id, status, started_at, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, patientId, dentistId, status, now, dentistId, now, now]
    );
    return id;
  };

  it('stores the tooth and the visit on a planned treatment', () => {
    const visitId = makeVisit();
    const plan = service.createTreatmentPlan(
      patientId,
      [{ code: 'D2391', description: 'Composite filling', estimatedCost: 900, toothNumber: 24, visitId }],
      dentistId
    );

    const [treatment] = plan.treatments;
    expect(treatment.toothNumber).toBe(24);
    expect(treatment.visitId).toBe(visitId);
    expect(service.getTreatmentsByVisit(visitId).map((t) => t.id)).toEqual([treatment.id]);
  });

  it('adds a treatment done in a visit to the patient plan', () => {
    const visitId = makeVisit();
    const plan = service.addTreatmentsToVisit(
      visitId,
      [{ code: 'T16', description: 'حشو', estimatedCost: 700, toothNumber: 16 }],
      dentistId
    );

    expect(plan.patientId).toBe(patientId);
    expect(plan.treatments).toHaveLength(1);
    expect(plan.treatments[0].visitId).toBe(visitId);
    expect(plan.treatments[0].toothNumber).toBe(16);
    expect(plan.totalEstimatedCost).toBe(700);
    expect(service.getTreatmentsByVisit(visitId)).toHaveLength(1);
    expect(service.getTreatmentsByPatient(patientId)).toHaveLength(1);
  });

  it('reuses the newest plan instead of creating a second one', () => {
    const first = service.createTreatmentPlan(
      patientId,
      [{ code: 'D1110', description: 'Scaling', estimatedCost: 450 }],
      dentistId
    );
    const second = service.addTreatmentsToVisit(
      makeVisit(),
      [{ code: 'T46', description: 'علاج عصب', estimatedCost: 1800, toothNumber: 46 }],
      dentistId
    );

    expect(second.id).toBe(first.id);
    expect(service.getTreatmentsByPatient(patientId)).toHaveLength(1);
    expect(service.getTreatmentPlan(first.id)!.treatments).toHaveLength(2);
  });

  it('keeps each visit to its own work', () => {
    const visitA = makeVisit();
    const visitB = makeVisit();
    service.addTreatmentsToVisit(visitA, [{ code: 'T11', description: 'حشو', estimatedCost: 500, toothNumber: 11 }], dentistId);
    service.addTreatmentsToVisit(visitB, [{ code: 'T21', description: 'خلع', estimatedCost: 600, toothNumber: 21 }], dentistId);

    expect(service.getTreatmentsByVisit(visitA).map((t) => t.toothNumber)).toEqual([11]);
    expect(service.getTreatmentsByVisit(visitB).map((t) => t.toothNumber)).toEqual([21]);
  });

  it('refuses a closed visit and an invalid tooth', () => {
    const closed = makeVisit('Closed');
    expect(() =>
      service.addTreatmentsToVisit(closed, [{ code: 'T11', description: 'حشو', estimatedCost: 500 }], dentistId)
    ).toThrow(/closed/i);

    const open = makeVisit();
    expect(() =>
      service.addTreatmentsToVisit(open, [{ code: 'T11', description: 'حشو', estimatedCost: 500, toothNumber: 99 }], dentistId)
    ).toThrow(/tooth/i);
  });
});
