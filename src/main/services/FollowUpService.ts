import { DatabaseManager } from '../../database/DatabaseManager';
import { logger } from '../utils/logger';
import { randomUUID } from 'crypto';

export type RecallStatus = 'due' | 'booked' | 'done' | 'dismissed';
export type WaitingUrgency = 'low' | 'normal' | 'high';
export type WaitingStatus = 'waiting' | 'offered' | 'booked' | 'removed';

export const RECALL_REASONS = [
  'فحص دوري',
  'متابعة حشو',
  'متابعة علاج جذور',
  'متابعة تقويم',
  'تنظيف جير',
  'تركيبة أو زرعة',
] as const;

export const WAITING_WINDOWS = ['صباح', 'بعد الظهر', 'أي وقت'] as const;

/** A patient the clinic wants to see again by a certain date. */
export interface RecallEntry {
  id: string;
  patientId: string;
  patientName: string;
  phone: string;
  dueDate: string;
  reason: string;
  status: RecallStatus;
  notes?: string;
  /** Days from today; negative once the recall is overdue. */
  daysUntil: number;
  overdue: boolean;
}

/** A patient waiting for a slot to free up. */
export interface WaitingEntry {
  id: string;
  patientId: string;
  patientName: string;
  phone: string;
  reason?: string;
  urgency: WaitingUrgency;
  preferredWindow?: string;
  status: WaitingStatus;
  notes?: string;
  createdAt: string;
  waitingDays: number;
}

export interface RecallInput {
  patientId: string;
  dueDate: string | Date;
  reason: string;
  notes?: string;
  createdBy?: string;
}

export interface WaitingInput {
  patientId: string;
  reason?: string;
  urgency?: WaitingUrgency;
  preferredWindow?: string;
  notes?: string;
  createdBy?: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;

const startOfDay = (value: Date): Date => {
  const date = new Date(value);
  date.setHours(0, 0, 0, 0);
  return date;
};

/** The date as YYYY-MM-DD in local time, which is how the clinic reads a due date. */
const toDateKey = (value: Date): string => {
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  return `${value.getFullYear()}-${month}-${day}`;
};

const parseDueDate = (value: string | Date): Date => {
  const date = value instanceof Date ? new Date(value) : new Date(`${String(value).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(date.getTime())) {
    throw new Error('تاريخ المتابعة غير مفهوم');
  }
  return startOfDay(date);
};

/**
 * The two follow-up lists: who is due back, and who is waiting for a slot.
 *
 * Both are kept on paper in most clinics, which means the second one is usually lost. They are
 * separate from appointments on purpose: a recall has no time yet, and a waiting patient has no
 * date yet.
 */
export class FollowUpService {
  constructor(private db: DatabaseManager) {}

  /** Recalls that are due now or within the window, most overdue first. */
  listDueRecalls(withinDays = 30, now: Date = new Date()): RecallEntry[] {
    const today = startOfDay(now);
    const limit = new Date(today.getTime() + withinDays * DAY_MS);

    const rows = this.db.executeQuery<any>(
      `SELECT r.id, r.patient_id, r.due_date, r.reason, r.status, r.notes,
              p.first_name, p.last_name, p.phone
       FROM recalls r
       JOIN patients p ON p.id = r.patient_id
       WHERE r.status = 'due' AND r.due_date <= ?
       ORDER BY r.due_date ASC`,
      [toDateKey(limit)]
    );

    return rows.map((row) => {
      const due = parseDueDate(row.due_date);
      const daysUntil = Math.round((due.getTime() - today.getTime()) / DAY_MS);
      return {
        id: row.id,
        patientId: row.patient_id,
        patientName: `${row.first_name} ${row.last_name}`.trim(),
        phone: row.phone || '',
        dueDate: toDateKey(due),
        reason: row.reason,
        status: row.status as RecallStatus,
        notes: row.notes || undefined,
        daysUntil,
        overdue: daysUntil < 0,
      };
    });
  }

  /** Put a patient on the recall list. A second open recall for the same reason is refused. */
  createRecall(input: RecallInput): RecallEntry {
    const due = parseDueDate(input.dueDate);
    const reason = String(input.reason || '').trim();
    if (!reason) {
      throw new Error('سبب المتابعة مطلوب');
    }

    const patient = this.db.executeQueryOne<any>('SELECT id FROM patients WHERE id = ?', [input.patientId]);
    if (!patient) {
      throw new Error('المريض غير موجود');
    }

    const existing = this.db.executeQueryOne<any>(
      `SELECT id FROM recalls WHERE patient_id = ? AND reason = ? AND status = 'due'`,
      [input.patientId, reason]
    );
    if (existing) {
      throw new Error('فيه متابعة مفتوحة للمريض بنفس السبب');
    }

    const now = new Date().toISOString();
    const id = randomUUID();
    this.db.executeUpdate(
      `INSERT INTO recalls (id, patient_id, due_date, reason, status, notes, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'due', ?, ?, ?, ?)`,
      [id, input.patientId, toDateKey(due), reason, input.notes?.trim() || null, input.createdBy || null, now, now]
    );

    logger.info('Recall created', { patientId: input.patientId, dueDate: toDateKey(due), reason });
    return this.listDueRecalls(3650).find((entry) => entry.id === id) as RecallEntry;
  }

  /** Close a recall: booked means an appointment was made, done means the visit happened. */
  setRecallStatus(id: string, status: Exclude<RecallStatus, 'due'>): { id: string; status: RecallStatus } {
    if (!['booked', 'done', 'dismissed'].includes(status)) {
      throw new Error('حالة المتابعة غير معروفة');
    }
    const existing = this.db.executeQueryOne<any>('SELECT id FROM recalls WHERE id = ?', [id]);
    if (!existing) {
      throw new Error('المتابعة غير موجودة');
    }

    const now = new Date().toISOString();
    this.db.executeUpdate(
      'UPDATE recalls SET status = ?, updated_at = ?, completed_at = ? WHERE id = ?',
      [status, now, now, id]
    );
    return { id, status };
  }

  /** Everyone waiting for a slot, urgent first and then the longest wait. */
  listWaiting(): WaitingEntry[] {
    const rows = this.db.executeQuery<any>(
      `SELECT w.id, w.patient_id, w.reason, w.urgency, w.preferred_window, w.status, w.notes, w.created_at,
              p.first_name, p.last_name, p.phone
       FROM waiting_list w
       JOIN patients p ON p.id = w.patient_id
       WHERE w.status IN ('waiting', 'offered')
       ORDER BY CASE w.urgency WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END, w.created_at ASC`
    );

    const now = Date.now();
    return rows.map((row) => ({
      id: row.id,
      patientId: row.patient_id,
      patientName: `${row.first_name} ${row.last_name}`.trim(),
      phone: row.phone || '',
      reason: row.reason || undefined,
      urgency: row.urgency as WaitingUrgency,
      preferredWindow: row.preferred_window || undefined,
      status: row.status as WaitingStatus,
      notes: row.notes || undefined,
      createdAt: row.created_at,
      waitingDays: Math.floor((now - new Date(row.created_at).getTime()) / DAY_MS),
    }));
  }

  addToWaitingList(input: WaitingInput): WaitingEntry {
    const patient = this.db.executeQueryOne<any>('SELECT id FROM patients WHERE id = ?', [input.patientId]);
    if (!patient) {
      throw new Error('المريض غير موجود');
    }

    const urgency: WaitingUrgency = input.urgency && ['low', 'normal', 'high'].includes(input.urgency)
      ? input.urgency
      : 'normal';

    const existing = this.db.executeQueryOne<any>(
      `SELECT id FROM waiting_list WHERE patient_id = ? AND status IN ('waiting', 'offered')`,
      [input.patientId]
    );
    if (existing) {
      throw new Error('المريض موجود بالفعل في قائمة الانتظار');
    }

    const now = new Date().toISOString();
    const id = randomUUID();
    this.db.executeUpdate(
      `INSERT INTO waiting_list (id, patient_id, reason, urgency, preferred_window, status, notes, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'waiting', ?, ?, ?, ?)`,
      [
        id,
        input.patientId,
        input.reason?.trim() || null,
        urgency,
        input.preferredWindow?.trim() || null,
        input.notes?.trim() || null,
        input.createdBy || null,
        now,
        now,
      ]
    );

    logger.info('Patient added to waiting list', { patientId: input.patientId, urgency });
    return this.listWaiting().find((entry) => entry.id === id) as WaitingEntry;
  }

  setWaitingStatus(id: string, status: Exclude<WaitingStatus, 'waiting'>): { id: string; status: WaitingStatus } {
    if (!['offered', 'booked', 'removed'].includes(status)) {
      throw new Error('حالة قائمة الانتظار غير معروفة');
    }
    const existing = this.db.executeQueryOne<any>('SELECT id FROM waiting_list WHERE id = ?', [id]);
    if (!existing) {
      throw new Error('المريض مش في قائمة الانتظار');
    }

    this.db.executeUpdate('UPDATE waiting_list SET status = ?, updated_at = ? WHERE id = ?', [
      status,
      new Date().toISOString(),
      id,
    ]);
    return { id, status };
  }
}
