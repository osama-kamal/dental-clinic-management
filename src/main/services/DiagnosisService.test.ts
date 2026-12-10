import { randomUUID } from 'crypto';
import fs from 'fs';
import path from 'path';
import { DatabaseManager } from '../../database/DatabaseManager';
import { DiagnosisService } from './DiagnosisService';

describe('DiagnosisService', () => {
  let db: DatabaseManager;
  let service: DiagnosisService;
  const testDbPath = path.join(__dirname, '../../test-data/diagnosis-test.db');
  let patientId: string;
  let otherPatientId: string;
  let dentistId: string;

  beforeEach(async () => {
    for (const suffix of ['', '-shm', '-wal']) {
      if (fs.existsSync(`${testDbPath}${suffix}`)) fs.unlinkSync(`${testDbPath}${suffix}`);
    }
    db = new DatabaseManager(testDbPath);
    await db.initialize();
    service = new DiagnosisService(db);

    const now = new Date().toISOString();
    const addPatient = (first: string, last: string) => {
      const id = randomUUID();
      db.executeUpdate(
        `INSERT INTO patients (
          id, first_name, last_name, date_of_birth, phone,
          allergies, medical_conditions, current_medications, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, first, last, '1990-01-01', '555-0100', '[]', '[]', '[]', now, now]
      );
      return id;
    };
    patientId = addPatient('Mona', 'Adel');
    otherPatientId = addPatient('Omar', 'Fathy');

    dentistId = randomUUID();
    db.executeUpdate(
      `INSERT INTO users (id, username, password_hash, first_name, last_name, role, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [dentistId, 'dr.test', 'x', 'Hassan', 'Mahmoud', 'Dentist', 1, now, now]
    );
  });

  afterEach(() => db.close());

  const makeVisit = (patient = patientId): string => {
    const id = randomUUID();
    const now = new Date().toISOString();
    db.executeUpdate(
      `INSERT INTO visits (id, patient_id, dentist_id, status, started_at, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, patient, dentistId, 'Open', now, dentistId, now, now]
    );
    return id;
  };

  it('records a diagnosis on a tooth inside a visit', () => {
    const visitId = makeVisit();
    const diagnosis = service.createDiagnosis(
      patientId,
      { visitId, toothNumber: 24, title: 'تسوس', severity: 'Moderate', details: 'سطح مضغى' },
      dentistId
    );

    expect(diagnosis.patientId).toBe(patientId);
    expect(diagnosis.visitId).toBe(visitId);
    expect(diagnosis.toothNumber).toBe(24);
    expect(diagnosis.severity).toBe('Moderate');
    expect(diagnosis.dentistName).toBe('Hassan Mahmoud');

    expect(service.getByVisit(visitId).map((d) => d.id)).toEqual([diagnosis.id]);
    expect(service.getByTooth(patientId, 24).map((d) => d.id)).toEqual([diagnosis.id]);
    expect(service.getByPatient(patientId)).toHaveLength(1);
  });

  it('records a finding with no tooth and no visit', () => {
    const diagnosis = service.createDiagnosis(patientId, { title: 'التهاب لثة عام' }, dentistId);
    expect(diagnosis.toothNumber).toBeUndefined();
    expect(diagnosis.visitId).toBeUndefined();
    expect(service.getByPatient(patientId)).toHaveLength(1);
  });

  it('lists only that patient and that tooth', () => {
    service.createDiagnosis(patientId, { toothNumber: 11, title: 'تسوس' }, dentistId);
    service.createDiagnosis(patientId, { toothNumber: 21, title: 'خراج' }, dentistId);
    const otherVisit = makeVisit(otherPatientId);
    service.createDiagnosis(otherPatientId, { visitId: otherVisit, toothNumber: 11, title: 'كسر في السن' }, dentistId);

    expect(service.getByTooth(patientId, 11)).toHaveLength(1);
    expect(service.getByPatient(patientId)).toHaveLength(2);
    expect(service.getByPatient(otherPatientId)).toHaveLength(1);
  });

  it('rejects a bad tooth, an empty title and another patient\'s visit', () => {
    const otherVisit = makeVisit(otherPatientId);
    expect(() => service.createDiagnosis(patientId, { toothNumber: 99, title: 'تسوس' }, dentistId)).toThrow(/tooth/i);
    expect(() => service.createDiagnosis(patientId, { title: '  ' }, dentistId)).toThrow(/title/i);
    expect(() => service.createDiagnosis(patientId, { visitId: otherVisit, title: 'تسوس' }, dentistId)).toThrow(
      /another patient/i
    );
  });

  it('deletes a diagnosis recorded in error', () => {
    const diagnosis = service.createDiagnosis(patientId, { title: 'تسوس' }, dentistId);
    expect(service.deleteDiagnosis(diagnosis.id)).toBe(true);
    expect(service.getByPatient(patientId)).toHaveLength(0);
    expect(service.deleteDiagnosis(diagnosis.id)).toBe(false);
  });
});
