import { DatabaseManager } from '../../database/DatabaseManager';
import { Appointment, AppointmentStatus, DateRange } from '../../shared/types';
import { logger } from '../utils/logger';
import { randomUUID } from 'crypto';

export interface AppointmentInput {
  patientId: string;
  dentistId: string;
  startTime: Date;
  duration: number; // minutes
  appointmentType: string;
  /** Why the patient is coming, as the desk wrote it. Kept apart from clinical notes. */
  reason?: string;
  notes?: string;
}

export interface AppointmentSearchQuery {
  patientId?: string;
  dentistId?: string;
  status?: AppointmentStatus;
  dateRange?: DateRange;
  page?: number;
  pageSize?: number;
}

/** Every status the appointments table accepts, in the order the patient goes through them. */
export const APPOINTMENT_STATUSES: AppointmentStatus[] = [
  'Scheduled',
  'Confirmed',
  'Arrived',
  'In Chair',
  'Completed',
  'Cancelled',
  'No-Show',
];

/** A finished appointment is history: nothing may move it again. */
const TERMINAL_STATUSES: AppointmentStatus[] = ['Completed', 'Cancelled', 'No-Show'];

export type AppointmentUpdate = Partial<AppointmentInput> & { status?: AppointmentStatus };

/** How far ahead the call list starts showing a patient as due. */
export const CALL_LIST_HORIZON_MINUTES = 90;

export type CallOutcome = 'confirmed' | 'no-answer' | 'running-late' | 'cancelled';

export const CALL_OUTCOMES: CallOutcome[] = ['confirmed', 'no-answer', 'running-late', 'cancelled'];

/** One row of "قائمة الاتصال": a patient due today who has not arrived yet. */
export interface CallListEntry {
  appointmentId: string;
  patientId: string;
  patientName: string;
  phone: string;
  startsAt: string;
  /** The appointment's clock time as HH:mm, which is what the front desk reads out. */
  startTime: string;
  status: AppointmentStatus;
  appointmentType: string;
  /** Minutes from now until the appointment; negative once it is late. */
  minutesUntil: number;
  overdue: boolean;
  dueSoon: boolean;
  lastCall?: { outcome: CallOutcome; note?: string; at: string };
}

export interface AppointmentReminder {
  appointmentId: string;
  patientId: string;
  dentistId: string;
  startTime: Date;
  appointmentType: string;
}

export class AppointmentService {
  constructor(private db: DatabaseManager) {}

  /**
   * Create a new appointment
   * Validates required fields and checks for conflicts
   * Requirements: 3.1, 3.2, 3.3, 3.6
   */
  createAppointment(data: AppointmentInput, createdBy: string): Appointment {
    // Validate required fields
    if (!data.patientId || data.patientId.trim() === '') {
      throw new Error('Patient ID is required');
    }
    if (!data.dentistId || data.dentistId.trim() === '') {
      throw new Error('Dentist ID is required');
    }
    if (!data.startTime) {
      throw new Error('Start time is required');
    }
    if (!data.duration || data.duration <= 0) {
      throw new Error('Duration is required and must be positive');
    }
    if (!data.appointmentType || data.appointmentType.trim() === '') {
      throw new Error('Appointment type is required');
    }

    // Check for conflicts
    const hasConflict = this.checkConflict(
      data.dentistId.trim(),
      data.startTime,
      data.duration
    );
    if (hasConflict) {
      throw new Error('Appointment conflict detected: The dentist already has an appointment during this time');
    }

    const id = randomUUID();
    const now = new Date().toISOString();
    const status: AppointmentStatus = 'Scheduled';

    try {
      this.db.executeUpdate(
        `INSERT INTO appointments (
          id, patient_id, dentist_id, start_time, duration, appointment_type,
          status, reason, notes, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          data.patientId.trim(),
          data.dentistId.trim(),
          data.startTime.toISOString(),
          data.duration,
          data.appointmentType.trim(),
          status,
          data.reason?.trim() || null,
          data.notes?.trim() || null,
          createdBy,
          now,
          now,
        ]
      );

      const appointment = this.getAppointment(id);
      if (!appointment) {
        throw new Error('Failed to retrieve created appointment');
      }

      logger.info('Appointment created', { appointmentId: id });
      return appointment;
    } catch (error) {
      logger.error('Failed to create appointment', { error, data });
      throw error;
    }
  }

  /**
   * Retrieve an appointment by ID
   * Requirements: 3.3
   */
  getAppointment(id: string): Appointment | null {
    try {
      const row = this.db.executeQueryOne<any>(
        `SELECT a.*, u.first_name || ' ' || u.last_name AS dentist_name
         FROM appointments a LEFT JOIN users u ON u.id = a.dentist_id
         WHERE a.id = ?`,
        [id]
      );

      if (!row) {
        return null;
      }

      return this.mapRowToAppointment(row);
    } catch (error) {
      logger.error('Failed to retrieve appointment', { error, id });
      throw error;
    }
  }

  /**
   * Update an appointment
   * Requirements: 3.3, 3.9
   */
  updateAppointment(id: string, data: AppointmentUpdate): Appointment {
    // Check if appointment exists
    const existing = this.getAppointment(id);
    if (!existing) {
      throw new Error('Appointment not found');
    }

    // Validate fields if they are being updated
    if (data.duration !== undefined && data.duration <= 0) {
      throw new Error('Duration must be positive');
    }
    if (data.appointmentType !== undefined && data.appointmentType.trim() === '') {
      throw new Error('Appointment type cannot be empty');
    }

    // Check for conflicts if rescheduling (dentist, startTime, or duration changed)
    const dentistId = data.dentistId !== undefined ? data.dentistId.trim() : existing.dentistId;
    const startTime = data.startTime !== undefined ? data.startTime : existing.startTime;
    const duration = data.duration !== undefined ? data.duration : existing.duration;

    // Only check conflict if time-related fields are being changed
    if (data.dentistId !== undefined || data.startTime !== undefined || data.duration !== undefined) {
      const hasConflict = this.checkConflict(dentistId, startTime, duration, id);
      if (hasConflict) {
        throw new Error('Appointment conflict detected: The dentist already has an appointment during this time');
      }
    }

    const now = new Date().toISOString();

    try {
      // Build update query dynamically based on provided fields
      const updates: string[] = [];
      const params: any[] = [];

      if (data.patientId !== undefined) {
        updates.push('patient_id = ?');
        params.push(data.patientId.trim());
      }
      if (data.dentistId !== undefined) {
        updates.push('dentist_id = ?');
        params.push(data.dentistId.trim());
      }
      if (data.startTime !== undefined) {
        updates.push('start_time = ?');
        params.push(data.startTime.toISOString());
      }
      if (data.duration !== undefined) {
        updates.push('duration = ?');
        params.push(data.duration);
      }
      if (data.appointmentType !== undefined) {
        updates.push('appointment_type = ?');
        params.push(data.appointmentType.trim());
      }
      if (data.reason !== undefined) {
        updates.push('reason = ?');
        params.push(data.reason?.trim() || null);
      }
      if (data.notes !== undefined) {
        updates.push('notes = ?');
        params.push(data.notes?.trim() || null);
      }

      if (data.status !== undefined) {
        const next = data.status;
        if (!APPOINTMENT_STATUSES.includes(next)) {
          throw new Error(`Unknown appointment status: ${next}`);
        }
        if (TERMINAL_STATUSES.includes(existing.status) && next !== existing.status) {
          throw new Error(
            `This appointment is already ${existing.status} and cannot be moved back to ${next}.`
          );
        }
        updates.push('status = ?');
        params.push(next);

        // Stamp the step the first time it happens, so the day sheet keeps its times even
        // if someone switches back and forth later.
        if (next === 'Arrived' && !existing.checkedInAt) {
          updates.push('checked_in_at = ?');
          params.push(now);
        }
        if (next === 'In Chair' && !existing.inChairAt) {
          updates.push('in_chair_at = ?');
          params.push(now);
        }
        if (next === 'Completed' && !existing.completedAt) {
          updates.push('completed_at = ?');
          params.push(now);
        }
      }

      updates.push('updated_at = ?');
      params.push(now);

      params.push(id);

      this.db.executeUpdate(
        `UPDATE appointments SET ${updates.join(', ')} WHERE id = ?`,
        params
      );

      const appointment = this.getAppointment(id);
      if (!appointment) {
        throw new Error('Failed to retrieve updated appointment');
      }

      logger.info('Appointment updated', { appointmentId: id });
      return appointment;
    } catch (error) {
      logger.error('Failed to update appointment', { error, id, data });
      throw error;
    }
  }

  /**
   * Move an appointment to a status and return the saved record.
   * Used by the front desk (check-in, no-show) and by the visit flow (seated, completed).
   */
  setStatus(id: string, status: AppointmentStatus): Appointment {
    return this.updateAppointment(id, { status });
  }

  /**
   * Cancel an appointment
   * Updates status to 'Cancelled' and retains the record
   * Requirements: 3.7
   */
  cancelAppointment(id: string, reason: string): Appointment {
    // Check if appointment exists
    const existing = this.getAppointment(id);
    if (!existing) {
      throw new Error('Appointment not found');
    }

    const now = new Date().toISOString();

    try {
      this.db.executeUpdate(
        `UPDATE appointments 
         SET status = ?, cancellation_reason = ?, updated_at = ? 
         WHERE id = ?`,
        ['Cancelled', reason, now, id]
      );

      const appointment = this.getAppointment(id);
      if (!appointment) {
        throw new Error('Failed to retrieve cancelled appointment');
      }

      logger.info('Appointment cancelled', { appointmentId: id, reason });
      return appointment;
    } catch (error) {
      logger.error('Failed to cancel appointment', { error, id, reason });
      throw error;
    }
  }

  /**
   * Get appointments by date range
   * Requirements: 3.4
   */
  getAppointmentsByDateRange(start: Date, end: Date): Appointment[] {
    try {
      const rows = this.db.executeQuery<any>(
        `SELECT a.*, u.first_name || ' ' || u.last_name AS dentist_name
         FROM appointments a LEFT JOIN users u ON u.id = a.dentist_id
         WHERE a.start_time >= ? AND a.start_time <= ?
         ORDER BY a.start_time`,
        [start.toISOString(), end.toISOString()]
      );

      return rows.map((row) => this.mapRowToAppointment(row));
    } catch (error) {
      logger.error('Failed to get appointments by date range', { error, start, end });
      throw error;
    }
  }

  /**
   * Check for appointment conflicts
   * Returns true if there is a conflict, false otherwise
   * Requirements: 3.2, 3.6, 3.9
   */
  checkConflict(
    dentistId: string,
    startTime: Date,
    duration: number,
    excludeAppointmentId?: string
  ): boolean {
    try {
      const endTime = new Date(startTime.getTime() + duration * 60000);

      // Find overlapping appointments for the same dentist
      // Two appointments overlap if:
      // (start1 < end2) AND (end1 > start2)
      let sql = `
        SELECT COUNT(*) as count FROM appointments
        WHERE dentist_id = ?
        AND status != 'Cancelled'
        AND (
          (start_time < ? AND strftime('%Y-%m-%dT%H:%M:%fZ', start_time, '+' || duration || ' minutes') > ?)
        )
      `;
      const params: any[] = [
        dentistId,
        endTime.toISOString(),
        startTime.toISOString(),
      ];

      // Exclude the current appointment if updating
      if (excludeAppointmentId) {
        sql += ' AND id != ?';
        params.push(excludeAppointmentId);
      }

      const result = this.db.executeQueryOne<any>(sql, params);
      return result && result.count > 0;
    } catch (error) {
      logger.error('Failed to check appointment conflict', {
        error,
        dentistId,
        startTime,
        duration,
      });
      throw error;
    }
  }

  /**
   * Search appointments with filters
   * Requirements: 12.2
   */
  searchAppointments(searchQuery: AppointmentSearchQuery): Appointment[] {
    try {
      const {
        patientId,
        dentistId,
        status,
        dateRange,
        page = 1,
        pageSize = 100,
      } = searchQuery;

      let sql = 'SELECT * FROM appointments WHERE 1=1';
      const params: any[] = [];

      if (patientId) {
        sql += ' AND patient_id = ?';
        params.push(patientId);
      }

      if (dentistId) {
        sql += ' AND dentist_id = ?';
        params.push(dentistId);
      }

      if (status) {
        sql += ' AND status = ?';
        params.push(status);
      }

      if (dateRange) {
        sql += ' AND start_time >= ? AND start_time <= ?';
        params.push(dateRange.start.toISOString(), dateRange.end.toISOString());
      }

      sql += ' ORDER BY start_time DESC';

      // Add pagination
      const offset = (page - 1) * pageSize;
      sql += ' LIMIT ? OFFSET ?';
      params.push(pageSize, offset);

      const rows = this.db.executeQuery<any>(sql, params);
      return rows.map((row) => this.mapRowToAppointment(row));
    } catch (error) {
      logger.error('Failed to search appointments', { error, searchQuery });
      throw error;
    }
  }

  /**
   * Generate appointment reminders for appointments 24 hours in the future
   * Requirements: 3.8
   */
  generateReminders(): AppointmentReminder[] {
    try {
      const now = new Date();
      const reminderTime = new Date(now.getTime() + 24 * 60 * 60 * 1000); // 24 hours from now
      const reminderWindowStart = new Date(reminderTime.getTime() - 5 * 60 * 1000); // 5 minutes before
      const reminderWindowEnd = new Date(reminderTime.getTime() + 5 * 60 * 1000); // 5 minutes after

      const rows = this.db.executeQuery<any>(
        `SELECT id, patient_id, dentist_id, start_time, appointment_type
         FROM appointments
         WHERE status IN ('Scheduled', 'Confirmed')
         AND start_time >= ? AND start_time <= ?`,
        [reminderWindowStart.toISOString(), reminderWindowEnd.toISOString()]
      );

      return rows.map((row) => ({
        appointmentId: row.id,
        patientId: row.patient_id,
        dentistId: row.dentist_id,
        startTime: new Date(row.start_time),
        appointmentType: row.appointment_type,
      }));
    } catch (error) {
      logger.error('Failed to generate reminders', { error });
      throw error;
    }
  }

  /**
   * Today's appointments that still need the patient, with what the front desk needs to call them.
   *
   * "قائمة الاتصال" is the part of the day sheet that was missing: who is due, who is late, and
   * who has already been called and what they said. Nothing is sent to the patient from here;
   * the clinic dials and records the answer.
   */
  getCallList(now: Date = new Date()): CallListEntry[] {
    const dayStart = new Date(now);
    dayStart.setHours(0, 0, 0, 0);
    const dayEnd = new Date(now);
    dayEnd.setHours(23, 59, 59, 999);

    const rows = this.db.executeQuery<any>(
      `SELECT a.id, a.patient_id, a.start_time, a.status, a.appointment_type,
              p.first_name, p.last_name, p.phone
       FROM appointments a
       JOIN patients p ON p.id = a.patient_id
       WHERE a.status IN ('Scheduled', 'Confirmed')
         AND a.start_time >= ? AND a.start_time <= ?
       ORDER BY a.start_time`,
      [dayStart.toISOString(), dayEnd.toISOString()]
    );

    const calls = this.db.executeQuery<any>(
      `SELECT appointment_id, outcome, note, created_at
       FROM appointment_reminders
       WHERE created_at >= ?
       ORDER BY created_at DESC`,
      [dayStart.toISOString()]
    );

    const lastCall = new Map<string, { outcome: CallOutcome; note?: string; at: string }>();
    for (const call of calls) {
      if (!lastCall.has(call.appointment_id)) {
        lastCall.set(call.appointment_id, {
          outcome: call.outcome as CallOutcome,
          note: call.note || undefined,
          at: call.created_at,
        });
      }
    }

    return rows.map((row) => {
      const startsAt = new Date(row.start_time);
      const minutesUntil = Math.round((startsAt.getTime() - now.getTime()) / 60000);
      return {
        appointmentId: row.id,
        patientId: row.patient_id,
        patientName: `${row.first_name} ${row.last_name}`.trim(),
        phone: row.phone || '',
        startsAt: startsAt.toISOString(),
        startTime: `${String(startsAt.getHours()).padStart(2, '0')}:${String(startsAt.getMinutes()).padStart(2, '0')}`,
        status: row.status as AppointmentStatus,
        appointmentType: row.appointment_type,
        minutesUntil,
        overdue: minutesUntil < 0,
        dueSoon: minutesUntil <= CALL_LIST_HORIZON_MINUTES,
        lastCall: lastCall.get(row.id),
      };
    });
  }

  /** Record what happened on a call. Cancelling by phone also frees the slot. */
  recordCall(
    appointmentId: string,
    outcome: CallOutcome,
    note: string | undefined,
    createdBy: string | undefined
  ): CallListEntry {
    if (!CALL_OUTCOMES.includes(outcome)) {
      throw new Error('نتيجة الاتصال غير معروفة');
    }

    const appointment = this.getAppointment(appointmentId);
    if (!appointment) {
      throw new Error('الموعد غير موجود');
    }
    if (!['Scheduled', 'Confirmed'].includes(appointment.status)) {
      throw new Error('الموعد مش في حالة تسمح بتسجيل اتصال');
    }

    const now = new Date();
    this.db.executeUpdate(
      `INSERT INTO appointment_reminders (id, appointment_id, outcome, note, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [randomUUID(), appointmentId, outcome, note?.trim() || null, createdBy || null, now.toISOString()]
    );

    // A patient who cancels on the phone gives the slot back, so the day sheet stops waiting on them.
    if (outcome === 'cancelled') {
      this.setStatus(appointmentId, 'Cancelled');
    }

    const entry = this.getCallList(now).find((row) => row.appointmentId === appointmentId);
    if (entry) return entry;

    return {
      appointmentId,
      patientId: appointment.patientId,
      patientName: '',
      phone: '',
      startsAt: appointment.startTime.toISOString(),
      startTime: '',
      status: appointment.status,
      appointmentType: appointment.appointmentType,
      minutesUntil: 0,
      overdue: false,
      dueSoon: false,
      lastCall: { outcome, note: note?.trim() || undefined, at: now.toISOString() },
    };
  }

  /**
   * Get all appointments (for testing purposes)
   */
  getAllAppointments(): Appointment[] {
    try {
      const rows = this.db.executeQuery<any>(
        'SELECT * FROM appointments ORDER BY start_time DESC'
      );
      return rows.map((row) => this.mapRowToAppointment(row));
    } catch (error) {
      logger.error('Failed to get all appointments', { error });
      throw error;
    }
  }

  /**
   * Map database row to Appointment object
   */
  private mapRowToAppointment(row: any): Appointment {
    return {
      id: row.id,
      patientId: row.patient_id,
      dentistId: row.dentist_id,
      dentistName: row.dentist_name || undefined,
      startTime: new Date(row.start_time),
      duration: row.duration,
      appointmentType: row.appointment_type,
      status: row.status as AppointmentStatus,
      reason: row.reason || undefined,
      notes: row.notes || undefined,
      cancellationReason: row.cancellation_reason || undefined,
      checkedInAt: row.checked_in_at ? new Date(row.checked_in_at) : undefined,
      inChairAt: row.in_chair_at ? new Date(row.in_chair_at) : undefined,
      completedAt: row.completed_at ? new Date(row.completed_at) : undefined,
      createdBy: row.created_by,
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
    };
  }
}
