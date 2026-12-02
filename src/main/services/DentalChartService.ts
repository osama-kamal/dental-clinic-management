import { DatabaseManager } from '../../database/DatabaseManager';

export interface DentalChartRecord {
  patientId: string;
  chart: any;
  revision: number;
  updatedBy: string | null;
  updatedAt: string;
}

const MAX_CHART_BYTES = 1024 * 1024; // 1 MB is far more than any real chart

/**
 * Stores one dental chart per patient. The chart is the JSON produced by the
 * odontogram component; the service keeps it as is and tracks a revision number so a
 * stale screen cannot overwrite a newer save.
 */
export class DentalChartService {
  constructor(private db: DatabaseManager) {}

  getChart(patientId: string): DentalChartRecord | null {
    const row = this.db.executeQueryOne<any>(
      'SELECT patient_id, chart_json, revision, updated_by, updated_at FROM dental_charts WHERE patient_id = ?',
      [patientId]
    );
    if (!row) return null;
    return {
      patientId: row.patient_id,
      chart: JSON.parse(row.chart_json),
      revision: row.revision,
      updatedBy: row.updated_by ?? null,
      updatedAt: row.updated_at,
    };
  }

  saveChart(patientId: string, chart: any, expectedRevision: number, userId: string): DentalChartRecord {
    if (!patientId) throw new Error('Patient ID is required');
    if (chart === null || typeof chart !== 'object') throw new Error('Chart data is invalid');
    const json = JSON.stringify(chart);
    if (json.length > MAX_CHART_BYTES) throw new Error('Chart data is too large');

    const patient = this.db.executeQueryOne<any>('SELECT id FROM patients WHERE id = ?', [patientId]);
    if (!patient) throw new Error('Patient not found');

    const now = new Date().toISOString();
    const existing = this.db.executeQueryOne<any>('SELECT revision FROM dental_charts WHERE patient_id = ?', [patientId]);
    if (!existing) {
      this.db.executeUpdate(
        'INSERT INTO dental_charts (patient_id, chart_json, revision, updated_by, updated_at) VALUES (?, ?, 1, ?, ?)',
        [patientId, json, userId, now]
      );
    } else {
      if (existing.revision !== expectedRevision) {
        throw new Error('The chart was changed by someone else. Reload it and try again.');
      }
      this.db.executeUpdate(
        'UPDATE dental_charts SET chart_json = ?, revision = revision + 1, updated_by = ?, updated_at = ? WHERE patient_id = ?',
        [json, userId, now, patientId]
      );
    }
    return this.getChart(patientId)!;
  }
}
