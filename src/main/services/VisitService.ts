import { DatabaseManager } from '../../database/DatabaseManager';
import { Visit, VisitStatus } from '../../shared/types';
import { AppointmentService } from './AppointmentService';
import { logger } from '../utils/logger';
import { randomUUID } from 'crypto';

export interface OpenVisitInput {
  /** The appointment the patient was booked for. Omitted for a walk-in. */
  appointmentId?: string;
  patientId?: string;
  dentistId?: string;
  chiefComplaint?: string;
  createdBy: string;
}

export interface CloseVisitInput {
  notes?: string;
}

/**
 * One clinical session per visit.
 *
 * A visit is opened when the patient is seated (the appointment becomes "In Chair") and
 * closed when the dentist finishes (the appointment becomes "Completed"). It is the row
 * that later joins the chart, the treatments done in that session and the invoice, so the
 * patient file can show a real history instead of only the last saved chart.
 */
export class VisitService {
  constructor(
    private db: DatabaseManager,
    private appointments: AppointmentService
  ) {}

  /**
   * Open the visit for an appointment, or for a walk-in patient.
   * Opening twice returns the visit already open for that appointment.
   */
  openVisit(input: OpenVisitInput): Visit {
    if (!input.createdBy) throw new Error('A user is required to open a visit');

    let appointmentId: string | undefined;
    let patientId = input.patientId?.trim();
    let dentistId = input.dentistId?.trim();

    if (input.appointmentId) {
      const appointment = this.appointments.getAppointment(input.appointmentId);
      if (!appointment) throw new Error('Appointment not found');

      if (appointment.status === 'Cancelled') {
        throw new Error('A cancelled appointment cannot be started');
      }
      if (appointment.status === 'Completed') {
        throw new Error('This appointment is already completed');
      }

      const existing = this.getVisitByAppointment(appointment.id);
      if (existing) {
        if (existing.status === 'Closed') throw new Error('The visit for this appointment is already closed');
        return existing;
      }

      appointmentId = appointment.id;
      patientId = appointment.patientId;
      dentistId = appointment.dentistId;
    }

    if (!patientId) throw new Error('Patient is required');
    if (!dentistId) throw new Error('Dentist is required');

    const patient = this.db.executeQueryOne<any>('SELECT id FROM patients WHERE id = ?', [patientId]);
    if (!patient) throw new Error('Patient not found');
    const dentist = this.db.executeQueryOne<any>('SELECT id FROM users WHERE id = ?', [dentistId]);
    if (!dentist) throw new Error('Dentist not found');

    const now = new Date().toISOString();
    const id = randomUUID();

    try {
      this.db.executeTransaction(() => {
        this.db.executeUpdate(
          `INSERT INTO visits (
            id, appointment_id, patient_id, dentist_id, status, started_at,
            chief_complaint, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, 'Open', ?, ?, ?, ?, ?)`,
          [
            id,
            appointmentId || null,
            patientId,
            dentistId,
            now,
            input.chiefComplaint?.trim() || null,
            input.createdBy,
            now,
            now,
          ]
        );

        // The appointment follows the visit: the patient is in the chair.
        if (appointmentId) {
          this.appointments.setStatus(appointmentId, 'In Chair');
        }
      });

      const visit = this.getVisit(id);
      if (!visit) throw new Error('Failed to retrieve the opened visit');
      logger.info('Visit opened', { visitId: id, appointmentId, patientId });
      return visit;
    } catch (error) {
      logger.error('Failed to open visit', { error, input });
      throw error;
    }
  }

  /**
   * Close an open visit and complete its appointment.
   * The notes are the dentist's record of what was done in the session.
   */
  closeVisit(visitId: string, input: CloseVisitInput): Visit {
    const existing = this.getVisit(visitId);
    if (!existing) throw new Error('Visit not found');
    if (existing.status === 'Closed') throw new Error('This visit is already closed');

    const now = new Date().toISOString();

    try {
      this.db.executeTransaction(() => {
        this.db.executeUpdate(
          `UPDATE visits SET status = 'Closed', closed_at = ?, notes = COALESCE(?, notes), updated_at = ?
           WHERE id = ?`,
          [now, input.notes?.trim() || null, now, visitId]
        );

        if (existing.appointmentId) {
          this.appointments.setStatus(existing.appointmentId, 'Completed');
        }
      });

      const visit = this.getVisit(visitId);
      if (!visit) throw new Error('Failed to retrieve the closed visit');
      logger.info('Visit closed', { visitId });
      return visit;
    } catch (error) {
      logger.error('Failed to close visit', { error, visitId });
      throw error;
    }
  }

  getVisit(id: string): Visit | null {
    const row = this.db.executeQueryOne<any>(
      `SELECT v.*, u.first_name || ' ' || u.last_name AS dentist_name
       FROM visits v LEFT JOIN users u ON u.id = v.dentist_id
       WHERE v.id = ?`,
      [id]
    );
    return row ? this.mapRow(row) : null;
  }

  getVisitByAppointment(appointmentId: string): Visit | null {
    const row = this.db.executeQueryOne<any>(
      `SELECT v.*, u.first_name || ' ' || u.last_name AS dentist_name
       FROM visits v LEFT JOIN users u ON u.id = v.dentist_id
       WHERE v.appointment_id = ?`,
      [appointmentId]
    );
    return row ? this.mapRow(row) : null;
  }

  /** Every visit for a patient, newest first. This is the patient's clinical history. */
  getVisitsByPatient(patientId: string): Visit[] {
    const rows = this.db.executeQuery<any>(
      `SELECT v.*, u.first_name || ' ' || u.last_name AS dentist_name
       FROM visits v LEFT JOIN users u ON u.id = v.dentist_id
       WHERE v.patient_id = ?
       ORDER BY v.started_at DESC`,
      [patientId]
    );
    return rows.map((row) => this.mapRow(row));
  }

  /** Visits still open, so a closed browser or a forgotten tab does not lose the session. */
  getOpenVisits(): Visit[] {
    const rows = this.db.executeQuery<any>(
      `SELECT v.*, u.first_name || ' ' || u.last_name AS dentist_name
       FROM visits v LEFT JOIN users u ON u.id = v.dentist_id
       WHERE v.status = 'Open'
       ORDER BY v.started_at DESC`
    );
    return rows.map((row) => this.mapRow(row));
  }

  private mapRow(row: any): Visit {
    return {
      id: row.id,
      appointmentId: row.appointment_id || undefined,
      patientId: row.patient_id,
      dentistId: row.dentist_id,
      dentistName: row.dentist_name || undefined,
      status: row.status as VisitStatus,
      startedAt: new Date(row.started_at),
      closedAt: row.closed_at ? new Date(row.closed_at) : undefined,
      chiefComplaint: row.chief_complaint || undefined,
      notes: row.notes || undefined,
      createdBy: row.created_by,
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
    } as Visit;
  }
}
