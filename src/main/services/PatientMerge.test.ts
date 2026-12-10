import fs from 'fs';
import os from 'os';
import path from 'path';
import { DatabaseManager } from '../../database/DatabaseManager';
import { PatientService } from './PatientService';

describe('patient merge with a real database', () => {
  let dir: string;
  let db: DatabaseManager;
  let service: PatientService;

  const addPatient = (first: string, phone: string) =>
    service.createPatient({ firstName: first, lastName: 'Test', dateOfBirth: new Date(1990, 0, 1), phone } as any);

  const addChart = (patientId: string) =>
    db.executeUpdate(
      "INSERT INTO dental_charts (patient_id, chart_json, revision, updated_by, updated_at) VALUES (?, '{\"teeth\":{}}', 1, NULL, ?)",
      [patientId, new Date().toISOString()]
    );

  const chartCount = () => db.executeQueryOne<any>('SELECT COUNT(*) AS c FROM dental_charts')!.c;

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'merge-'));
    db = new DatabaseManager(path.join(dir, 'test.db'));
    await db.initialize();
    service = new PatientService(db);
  });

  afterEach(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('a new patient has no chart, so two ordinary duplicates merge', () => {
    const keep = addPatient('Keep', '0100');
    const dup = addPatient('Dup', '0200');
    expect(chartCount()).toBe(0);
    service.mergePatients(keep.id, dup.id);
    expect(service.getPatient(dup.id)).toBeNull();
    expect(service.getPatient(keep.id)).not.toBeNull();
  });

  it('moves the duplicate chart when only the duplicate has one', () => {
    const keep = addPatient('Keep', '0100');
    const dup = addPatient('Dup', '0200');
    addChart(dup.id);
    service.mergePatients(keep.id, dup.id);
    const row = db.executeQueryOne<any>('SELECT patient_id FROM dental_charts');
    expect(row.patient_id).toBe(keep.id);
  });

  it('keeps the chart of the kept file when only it has one', () => {
    const keep = addPatient('Keep', '0100');
    const dup = addPatient('Dup', '0200');
    addChart(keep.id);
    service.mergePatients(keep.id, dup.id);
    expect(chartCount()).toBe(1);
  });

  it('refuses when both have a chart and changes nothing', () => {
    const keep = addPatient('Keep', '0100');
    const dup = addPatient('Dup', '0200');
    addChart(keep.id);
    addChart(dup.id);
    expect(() => service.mergePatients(keep.id, dup.id)).toThrow('رسم أسنان');
    expect(service.getPatient(dup.id)).not.toBeNull();
    expect(chartCount()).toBe(2);
  });

  it('delete is refused while a chart exists, and works for an empty file', () => {
    const withChart = addPatient('Charted', '0100');
    const empty = addPatient('Empty', '0200');
    addChart(withChart.id);
    expect(() => service.deletePatient(withChart.id)).toThrow('رسم أسنان');
    expect(service.deletePatient(empty.id)).toBe(true);
  });
});
