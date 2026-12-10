import { randomUUID } from 'crypto';
import { DatabaseManager } from '../../database/DatabaseManager';
import { Diagnosis, DiagnosisSeverity } from '../../shared/types';
import { logger } from '../utils/logger';

export interface DiagnosisInput {
  /** The visit the finding was made in. Optional for a finding recorded from the chart. */
  visitId?: string;
  /** FDI tooth number, when the finding is on a tooth. */
  toothNumber?: number;
  title: string;
  details?: string;
  severity?: DiagnosisSeverity;
}

const SEVERITIES: DiagnosisSeverity[] = ['Mild', 'Moderate', 'Severe'];

/**
 * The patient's diagnoses: what the dentist found, on which tooth, in which visit.
 *
 * Kept apart from the chart (which is the drawing of the mouth) and the plan (which is the
 * work to be done), because a diagnosis is the clinical record a dentist reads back and
 * prints for the patient.
 */
export class DiagnosisService {
  constructor(private db: DatabaseManager) {}

  createDiagnosis(patientId: string, input: DiagnosisInput, diagnosedBy: string): Diagnosis {
    if (!patientId) throw new Error('Patient is required');
    if (!diagnosedBy) throw new Error('A user is required to record a diagnosis');
    if (!input.title || input.title.trim() === '') throw new Error('Diagnosis title is required');
    if (input.visitId) {
      const visit = this.db.executeQueryOne<any>('SELECT id, patient_id FROM visits WHERE id = ?', [
        input.visitId,
      ]);
      if (!visit) throw new Error('Visit not found');
      if (visit.patient_id !== patientId) throw new Error('That visit belongs to another patient');
    }
    if (input.toothNumber !== undefined && input.toothNumber !== null) {
      if (!Number.isInteger(input.toothNumber) || input.toothNumber < 11 || input.toothNumber > 48) {
        throw new Error(`Invalid tooth number: ${input.toothNumber}. Use an FDI number between 11 and 48.`);
      }
    }
    if (input.severity && !SEVERITIES.includes(input.severity)) {
      throw new Error(`Invalid severity: ${input.severity}`);
    }

    const id = randomUUID();
    const now = new Date().toISOString();
    try {
      this.db.executeUpdate(
        `INSERT INTO diagnoses (
          id, patient_id, visit_id, tooth_number, title, details, severity,
          diagnosed_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          patientId,
          input.visitId || null,
          input.toothNumber ?? null,
          input.title.trim(),
          input.details?.trim() || null,
          input.severity || null,
          diagnosedBy,
          now,
          now,
        ]
      );
      const created = this.getDiagnosis(id);
      if (!created) throw new Error('Failed to read back the diagnosis');
      logger.info('Diagnosis recorded', { id, patientId, visitId: input.visitId, tooth: input.toothNumber });
      return created;
    } catch (error) {
      logger.error('Failed to record diagnosis', { error, patientId });
      throw error;
    }
  }

  getDiagnosis(id: string): Diagnosis | undefined {
    const row = this.db.executeQueryOne<any>(
      `SELECT d.*, u.first_name || ' ' || u.last_name AS dentist_name
       FROM diagnoses d LEFT JOIN users u ON u.id = d.diagnosed_by
       WHERE d.id = ?`,
      [id]
    );
    return row ? this.mapRow(row) : undefined;
  }

  /** Every diagnosis for a patient, newest first, with the visit it came from. */
  getByPatient(patientId: string): Diagnosis[] {
    return this.db
      .executeQuery<any>(
        `SELECT d.*, u.first_name || ' ' || u.last_name AS dentist_name
         FROM diagnoses d LEFT JOIN users u ON u.id = d.diagnosed_by
         WHERE d.patient_id = ?
         ORDER BY d.created_at DESC`,
        [patientId]
      )
      .map((row) => this.mapRow(row));
  }

  getByVisit(visitId: string): Diagnosis[] {
    return this.db
      .executeQuery<any>(
        `SELECT d.*, u.first_name || ' ' || u.last_name AS dentist_name
         FROM diagnoses d LEFT JOIN users u ON u.id = d.diagnosed_by
         WHERE d.visit_id = ?
         ORDER BY d.created_at`,
        [visitId]
      )
      .map((row) => this.mapRow(row));
  }

  /** The findings recorded on one tooth, newest first. */
  getByTooth(patientId: string, toothNumber: number): Diagnosis[] {
    return this.db
      .executeQuery<any>(
        `SELECT d.*, u.first_name || ' ' || u.last_name AS dentist_name
         FROM diagnoses d LEFT JOIN users u ON u.id = d.diagnosed_by
         WHERE d.patient_id = ? AND d.tooth_number = ?
         ORDER BY d.created_at DESC`,
        [patientId, toothNumber]
      )
      .map((row) => this.mapRow(row));
  }

  /** Removes a diagnosis recorded in error. */
  deleteDiagnosis(id: string): boolean {
    const existing = this.db.executeQueryOne<any>('SELECT id FROM diagnoses WHERE id = ?', [id]);
    if (!existing) return false;
    this.db.executeUpdate('DELETE FROM diagnoses WHERE id = ?', [id]);
    return true;
  }

  private mapRow(row: any): Diagnosis {
    return {
      id: row.id,
      patientId: row.patient_id,
      visitId: row.visit_id || undefined,
      toothNumber: row.tooth_number ?? undefined,
      title: row.title,
      details: row.details || undefined,
      severity: (row.severity || undefined) as DiagnosisSeverity | undefined,
      diagnosedBy: row.diagnosed_by,
      dentistName: row.dentist_name || undefined,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
}
