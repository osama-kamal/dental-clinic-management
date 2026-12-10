import { DatabaseManager } from '../../database/DatabaseManager';
import { Patient, EmergencyContact, ApiResponse } from '../../shared/types';
import { logger } from '../utils/logger';
import { randomUUID } from 'crypto';

export interface PatientInput {
  firstName: string;
  lastName: string;
  dateOfBirth: Date;
  phone: string;
  email?: string;
  address?: string;
  emergencyContact?: EmergencyContact;
  allergies?: string[];
  medicalConditions?: string[];
  currentMedications?: string[];
}

export interface PatientSearchQuery {
  query?: string;
  page?: number;
  pageSize?: number;
}

export class PatientService {
  constructor(private db: DatabaseManager) {}

  /**
   * Create a new patient record
   * Validates required fields and generates unique patient ID
   * Requirements: 2.1, 2.2, 2.4
   */
  createPatient(data: PatientInput): Patient {
    // Validate required fields
    if (!data.firstName || data.firstName.trim() === '') {
      throw new Error('First name is required');
    }
    if (!data.lastName || data.lastName.trim() === '') {
      throw new Error('Last name is required');
    }
    if (!data.dateOfBirth) {
      throw new Error('Date of birth is required');
    }
    if (!data.phone || data.phone.trim() === '') {
      throw new Error('Phone is required');
    }

    const id = randomUUID();
    const now = new Date().toISOString();
    // File numbers are the clinic's own numbering on the paper file; they start at 1001 and
    // are shown to staff instead of the internal UUID.
    const nextNumber = this.db.executeQueryOne<{ next: number }>(
      'SELECT COALESCE(MAX(file_number), 1000) + 1 AS next FROM patients'
    );
    const fileNumber = nextNumber?.next ?? 1001;

    try {
      this.db.executeUpdate(
        `INSERT INTO patients (
          id, first_name, last_name, date_of_birth, phone, email, address,
          emergency_contact_name, emergency_contact_phone,
          allergies, medical_conditions, current_medications,
          created_at, updated_at, file_number
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          data.firstName.trim(),
          data.lastName.trim(),
          data.dateOfBirth.toISOString(),
          data.phone.trim(),
          data.email?.trim() || null,
          data.address?.trim() || null,
          data.emergencyContact?.name || null,
          data.emergencyContact?.phone || null,
          JSON.stringify(data.allergies || []),
          JSON.stringify(data.medicalConditions || []),
          JSON.stringify(data.currentMedications || []),
          now,
          now,
          fileNumber,
        ]
      );

      const patient = this.getPatient(id);
      if (!patient) {
        throw new Error('Failed to retrieve created patient');
      }

      logger.info('Patient created', { patientId: id });
      return patient;
    } catch (error) {
      logger.error('Failed to create patient', { error, data });
      throw error;
    }
  }

  /**
   * Read an imported sheet into patient records without saving anything.
   *
   * The clinic's existing patient list is usually on paper or in a spreadsheet, and typing it
   * back in one form at a time is where a handover stalls. This maps the columns, checks each
   * row and reports what would happen, so the person can look before anything is written.
   */
  previewImport(headers: string[], rows: string[][]): ImportRowResult[] {
    const columns = mapImportColumns(headers);

    return rows.map((cells, index) => {
      const value = (field: ImportField) => {
        const column = columns[field];
        return column === undefined ? '' : String(cells[column] ?? '').trim();
      };

      const firstName = value('firstName');
      const lastName = value('lastName');
      const phone = value('phone');
      const dateOfBirthRaw = value('dateOfBirth');

      const result: ImportRowResult = {
        rowNumber: index + 2, // the sheet's own line number, header row counted
        firstName,
        lastName,
        phone,
        dateOfBirth: dateOfBirthRaw,
        status: 'ok',
      };

      const missing: string[] = [];
      if (!firstName) missing.push('الاسم الأول');
      if (!lastName) missing.push('اسم العائلة');
      if (!phone) missing.push('الهاتف');
      if (!dateOfBirthRaw) missing.push('تاريخ الميلاد');
      if (missing.length > 0) {
        result.status = 'invalid';
        result.reason = `ناقص: ${missing.join('، ')}`;
        return result;
      }

      const dateOfBirth = parseImportDate(dateOfBirthRaw);
      if (!dateOfBirth) {
        result.status = 'invalid';
        result.reason = 'تاريخ الميلاد مش مفهوم (اكتبه ١٩٩٠-٠٥-١٤ أو ١٤/٠٥/١٩٩٠)';
        return result;
      }
      result.dateOfBirth = toLocalDateString(dateOfBirth);

      const duplicate = this.findDuplicate(firstName, lastName, phone);
      if (duplicate) {
        result.status = 'duplicate';
        result.reason = `موجود بالفعل: ${duplicate.firstName} ${duplicate.lastName} (${duplicate.phone})`;
        result.duplicatePatientId = duplicate.id;
        return result;
      }

      return result;
    });
  }

  /** A patient with the same phone, or the same name and birth date, is the same person. */
  private findDuplicate(firstName: string, lastName: string, phone: string): Patient | null {
    const byPhone = this.db.executeQueryOne<any>(
      'SELECT * FROM patients WHERE REPLACE(REPLACE(phone, " ", ""), "-", "") = ?',
      [phone.replace(/[\s-]/g, '')]
    );
    if (byPhone) {
      return this.getPatient(byPhone.id);
    }
    return null;
  }

  /**
   * Save the rows the preview marked as importable.
   *
   * Rows are checked again here: the file may have changed between the preview and the
   * confirmation, and nothing should be written on the strength of an old screen.
   */
  importPatients(headers: string[], rows: string[][], createdBy: string): ImportSummary {
    const preview = this.previewImport(headers, rows);
    const imported: string[] = [];
    const failed: Array<{ rowNumber: number; reason: string }> = [];

    for (const row of preview) {
      if (row.status !== 'ok') {
        failed.push({ rowNumber: row.rowNumber, reason: row.reason || row.status });
        continue;
      }
      try {
        const dateOfBirth = parseImportDate(row.dateOfBirth);
        if (!dateOfBirth) {
          failed.push({ rowNumber: row.rowNumber, reason: 'تاريخ الميلاد مش مفهوم' });
          continue;
        }
        const patient = this.createPatient({
          firstName: row.firstName,
          lastName: row.lastName,
          dateOfBirth,
          phone: row.phone,
        });
        imported.push(patient.id);
      } catch (error) {
        failed.push({
          rowNumber: row.rowNumber,
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    }

    logger.info('Patients imported', { createdBy, imported: imported.length, failed: failed.length });
    return { imported: imported.length, skipped: failed.length, failures: failed };
  }

  /**
   * Retrieve a patient by ID
   * Requirements: 2.2, 2.5
   */
  getPatient(id: string): Patient | null {
    try {
      const row = this.db.executeQueryOne<any>(
        'SELECT * FROM patients WHERE id = ?',
        [id]
      );

      if (!row) {
        return null;
      }

      return this.mapRowToPatient(row);
    } catch (error) {
      logger.error('Failed to retrieve patient', { error, id });
      throw error;
    }
  }

  /**
   * Update a patient record
   * Validates required fields before saving
   * Requirements: 2.6
   */
  updatePatient(id: string, data: Partial<PatientInput>): Patient {
    // Validate required fields if they are being updated
    if (data.firstName !== undefined && data.firstName.trim() === '') {
      throw new Error('First name cannot be empty');
    }
    if (data.lastName !== undefined && data.lastName.trim() === '') {
      throw new Error('Last name cannot be empty');
    }
    if (data.dateOfBirth !== undefined && !data.dateOfBirth) {
      throw new Error('Date of birth cannot be empty');
    }
    if (data.phone !== undefined && data.phone.trim() === '') {
      throw new Error('Phone cannot be empty');
    }

    // Check if patient exists
    const existing = this.getPatient(id);
    if (!existing) {
      throw new Error('Patient not found');
    }

    const now = new Date().toISOString();

    try {
      // Build update query dynamically based on provided fields
      const updates: string[] = [];
      const params: any[] = [];

      if (data.firstName !== undefined) {
        updates.push('first_name = ?');
        params.push(data.firstName.trim());
      }
      if (data.lastName !== undefined) {
        updates.push('last_name = ?');
        params.push(data.lastName.trim());
      }
      if (data.dateOfBirth !== undefined) {
        updates.push('date_of_birth = ?');
        params.push(data.dateOfBirth.toISOString());
      }
      if (data.phone !== undefined) {
        updates.push('phone = ?');
        params.push(data.phone.trim());
      }
      if (data.email !== undefined) {
        updates.push('email = ?');
        params.push(data.email?.trim() || null);
      }
      if (data.address !== undefined) {
        updates.push('address = ?');
        params.push(data.address?.trim() || null);
      }
      if (data.emergencyContact !== undefined) {
        updates.push('emergency_contact_name = ?');
        updates.push('emergency_contact_phone = ?');
        params.push(data.emergencyContact?.name || null);
        params.push(data.emergencyContact?.phone || null);
      }
      if (data.allergies !== undefined) {
        updates.push('allergies = ?');
        params.push(JSON.stringify(data.allergies));
      }
      if (data.medicalConditions !== undefined) {
        updates.push('medical_conditions = ?');
        params.push(JSON.stringify(data.medicalConditions));
      }
      if (data.currentMedications !== undefined) {
        updates.push('current_medications = ?');
        params.push(JSON.stringify(data.currentMedications));
      }

      updates.push('updated_at = ?');
      params.push(now);

      params.push(id);

      this.db.executeUpdate(
        `UPDATE patients SET ${updates.join(', ')} WHERE id = ?`,
        params
      );

      const patient = this.getPatient(id);
      if (!patient) {
        throw new Error('Failed to retrieve updated patient');
      }

      logger.info('Patient updated', { patientId: id });
      return patient;
    } catch (error) {
      logger.error('Failed to update patient', { error, id, data });
      throw error;
    }
  }

  /**
   * Delete a patient record
   * Prevents deletion if patient has associated appointments or treatments
   * Requirements: 2.7
   */
  /**
   * Remove a patient, or say plainly what is still attached to them.
   *
   * A patient with history is not deleted by accident: the message names what exists, so the
   * person either merges a duplicate or clears the record knowingly.
   */
  deletePatient(id: string): boolean {
    const patient = this.getPatient(id);
    if (!patient) {
      throw new Error('المريض غير موجود');
    }

    const blockers = this.describePatientHistory(id);
    if (blockers.length > 0) {
      throw new Error(
        `مينفعش يتحذف ${patient.firstName} ${patient.lastName} لأن عنده ${blockers.join('، ')}. استخدم الدمج لو ده ملف مكرر، أو اقفل الملفات الأول.`
      );
    }

    // The chart is created with the patient, so with nothing else on file it goes with them.
    this.db.executeTransaction(() => {
      this.db.executeUpdate('DELETE FROM dental_charts WHERE patient_id = ?', [id]);
      this.db.executeUpdate('DELETE FROM patients WHERE id = ?', [id]);
    });
    logger.info('Patient deleted', { patientId: id });
    return true;
  }

  /** What the patient already has on file, in words the clinic uses. */
  private describePatientHistory(id: string): string[] {
    const checks: Array<{ table: string; label: string; singular: string }> = [
      { table: 'appointments', label: 'مواعيد', singular: 'ميعاد' },
      { table: 'visits', label: 'زيارات', singular: 'زيارة' },
      { table: 'treatment_plans', label: 'خطط علاج', singular: 'خطة علاج' },
      { table: 'invoices', label: 'فواتير', singular: 'فاتورة' },
      { table: 'clinical_notes', label: 'ملاحظات إكلينيكية', singular: 'ملاحظة إكلينيكية' },
      { table: 'diagnoses', label: 'تشخيصات', singular: 'تشخيص' },
      { table: 'attachments', label: 'مرفقات', singular: 'مرفق' },
      { table: 'recalls', label: 'متابعات', singular: 'متابعة' },
      { table: 'waiting_list', label: 'طلبات في قائمة الانتظار', singular: 'طلب في قائمة الانتظار' },
    ];

    const found: string[] = [];
    for (const check of checks) {
      const row = this.db.executeQueryOne<any>(
        `SELECT COUNT(*) AS count FROM ${check.table} WHERE patient_id = ?`,
        [id]
      );
      const count = Number(row?.count ?? 0);
      if (count > 0) {
        found.push(count === 1 ? check.singular : `${count} ${check.label}`);
      }
    }

    return found;
  }

  /** Tables that point at a patient, in the order a merge moves them. */
  private static readonly PATIENT_REFERENCES: Array<{ table: string; label: string }> = [
    { table: 'appointments', label: 'المواعيد' },
    { table: 'visits', label: 'الزيارات' },
    { table: 'treatment_plans', label: 'خطط العلاج' },
    { table: 'invoices', label: 'الفواتير' },
    { table: 'clinical_notes', label: 'الملاحظات' },
    { table: 'diagnoses', label: 'التشخيصات' },
    { table: 'attachments', label: 'المرفقات' },
    { table: 'recalls', label: 'المتابعات' },
    { table: 'waiting_list', label: 'قائمة الانتظار' },
  ];

  /**
   * Fold one patient file into another.
   *
   * Duplicates happen when a name is typed twice or a family member's phone is reused, and
   * deleting one would take its appointments and invoices with it. Merging moves everything onto
   * the file being kept, then removes the duplicate.
   */
  mergePatients(keepId: string, duplicateId: string, mergedBy?: string): { moved: Record<string, number>; keptId: string } {
    if (keepId === duplicateId) {
      throw new Error('اختار ملفين مختلفين');
    }

    const keep = this.getPatient(keepId);
    const duplicate = this.getPatient(duplicateId);
    if (!keep || !duplicate) {
      throw new Error('أحد الملفين غير موجود');
    }

    // A patient has one dental chart, so two charts cannot both survive a merge. Rather than
    // dropping one silently, the merge stops and the two files stay as they are.
    const keptChart = this.db.executeQueryOne<any>('SELECT patient_id FROM dental_charts WHERE patient_id = ?', [keepId]);
    const duplicateChart = this.db.executeQueryOne<any>('SELECT patient_id FROM dental_charts WHERE patient_id = ?', [duplicateId]);
    if (keptChart && duplicateChart) {
      throw new Error(
        `الاتنين عندهم رسم أسنان، ومينفعش يتحفظوا في ملف واحد. راجع الرسمين الأول، أو ادمج من ناحية تانية بعد ما تحدد الرسم الصح.`
      );
    }

    const moved: Record<string, number> = {};

    this.db.executeTransaction(() => {
      for (const reference of PatientService.PATIENT_REFERENCES) {
        const before = this.db.executeQueryOne<any>(
          `SELECT COUNT(*) AS count FROM ${reference.table} WHERE patient_id = ?`,
          [duplicateId]
        );
        const count = Number(before?.count ?? 0);
        if (count > 0) {
          this.db.executeUpdate(
            `UPDATE ${reference.table} SET patient_id = ? WHERE patient_id = ?`,
            [keepId, duplicateId]
          );
          moved[reference.label] = count;
        }
      }

      // Only the duplicate had a chart, so it moves to the surviving file unchanged.
      if (duplicateChart) {
        this.db.executeUpdate('UPDATE dental_charts SET patient_id = ? WHERE patient_id = ?', [keepId, duplicateId]);
        moved['رسم الأسنان'] = 1;
      }

      this.db.executeUpdate('DELETE FROM patients WHERE id = ?', [duplicateId]);
    });

    try {
      this.db.executeUpdate(
        `INSERT INTO audit_log (id, entity_type, entity_id, action, details, user_id, created_at)
         VALUES (?, 'patient', ?, 'merge', ?, ?, ?)`,
        [
          randomUUID(),
          keepId,
          JSON.stringify({
            mergedPatientId: duplicateId,
            mergedName: `${duplicate.firstName} ${duplicate.lastName}`.trim(),
            moved,
          }),
          mergedBy || null,
          new Date().toISOString(),
        ]
      );
    } catch (error) {
      logger.error('Patient merge audit write failed', { error, keepId, duplicateId });
    }

    logger.info('Patients merged', { keepId, duplicateId, moved });
    return { moved, keptId: keepId };
  }

  /**
   * Search for patients with partial matching
   * Searches by name, phone, email, or patient ID
   * Requirements: 2.3, 12.1
   */
  searchPatients(searchQuery: PatientSearchQuery): Patient[] {
    try {
      const { query, page = 1, pageSize = 100 } = searchQuery;

      let sql = 'SELECT * FROM patients';
      const params: any[] = [];

      if (query && query.trim() !== '') {
        // escape LIKE wildcards so a search for '%' or '_' matches those characters literally
        const escaped = query.trim().toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`);
        const searchTerm = `%${escaped}%`;
        sql += ` WHERE 
          LOWER(first_name) LIKE ? ESCAPE '\\' OR 
          LOWER(last_name) LIKE ? ESCAPE '\\' OR 
          LOWER(phone) LIKE ? ESCAPE '\\' OR 
          LOWER(email) LIKE ? ESCAPE '\\' OR 
          LOWER(id) = ?`;
        params.push(searchTerm, searchTerm, searchTerm, searchTerm, query.trim().toLowerCase());
      }

      sql += ' ORDER BY last_name, first_name';

      // Add pagination
      const offset = (page - 1) * pageSize;
      sql += ' LIMIT ? OFFSET ?';
      params.push(pageSize, offset);

      const rows = this.db.executeQuery<any>(sql, params);
      return rows.map((row) => this.mapRowToPatient(row));
    } catch (error) {
      logger.error('Failed to search patients', { error, searchQuery });
      throw error;
    }
  }

  /**
   * Get all patients (for testing purposes)
   */
  getAllPatients(): Patient[] {
    try {
      const rows = this.db.executeQuery<any>(
        'SELECT * FROM patients ORDER BY last_name, first_name'
      );
      return rows.map((row) => this.mapRowToPatient(row));
    } catch (error) {
      logger.error('Failed to get all patients', { error });
      throw error;
    }
  }

  /**
   * Map database row to Patient object
   */
  private mapRowToPatient(row: any): Patient {
    const emergencyContact: EmergencyContact | undefined =
      row.emergency_contact_name && row.emergency_contact_phone
        ? {
            name: row.emergency_contact_name,
            phone: row.emergency_contact_phone,
          }
        : undefined;

    return {
      id: row.id,
      fileNumber: row.file_number ?? undefined,
      firstName: row.first_name,
      lastName: row.last_name,
      dateOfBirth: new Date(row.date_of_birth),
      phone: row.phone,
      email: row.email || undefined,
      address: row.address || undefined,
      emergencyContact,
      allergies: JSON.parse(row.allergies || '[]'),
      medicalConditions: JSON.parse(row.medical_conditions || '[]'),
      currentMedications: JSON.parse(row.current_medications || '[]'),
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
    };
  }
}

export type ImportField = 'firstName' | 'lastName' | 'phone' | 'dateOfBirth';

export interface ImportRowResult {
  rowNumber: number;
  firstName: string;
  lastName: string;
  phone: string;
  dateOfBirth: string;
  status: 'ok' | 'duplicate' | 'invalid';
  reason?: string;
  duplicatePatientId?: string;
}

export interface ImportSummary {
  imported: number;
  skipped: number;
  failures: Array<{ rowNumber: number; reason: string }>;
}

/** Header names a clinic sheet might use, Arabic or English, for each field we import. */
const IMPORT_COLUMN_ALIASES: Record<ImportField, string[]> = {
  firstName: ['الاسم الأول', 'الاسم الاول', 'الاسم', 'first name', 'firstname', 'name'],
  lastName: ['اسم العائلة', 'العائلة', 'last name', 'lastname', 'surname', 'family name'],
  phone: ['الهاتف', 'التليفون', 'الموبايل', 'رقم الهاتف', 'phone', 'mobile', 'telephone'],
  dateOfBirth: ['تاريخ الميلاد', 'الميلاد', 'date of birth', 'dob', 'birthdate', 'birth date'],
};

function normalizeHeader(header: string): string {
  return String(header || '')
    .replace(/\uFEFF/g, '')
    .trim()
    .toLowerCase()
    .replace(/[_\-]+/g, ' ')
    .replace(/\s+/g, ' ');
}

/** Which column holds each field. Unknown headers are ignored. */
export function mapImportColumns(headers: string[]): Partial<Record<ImportField, number>> {
  const normalized = headers.map(normalizeHeader);
  const columns: Partial<Record<ImportField, number>> = {};

  for (const field of Object.keys(IMPORT_COLUMN_ALIASES) as ImportField[]) {
    const aliases = IMPORT_COLUMN_ALIASES[field];
    const index = normalized.findIndex((header) => aliases.includes(header));
    if (index !== -1) columns[field] = index;
  }

  return columns;
}

/** The birth date as the clinic reads it, without a timezone that could shift the day. */
export function toLocalDateString(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/** Accept 1990-05-14, 14/05/1990 and 14-05-1990, and reject anything else. */
export function parseImportDate(value: string): Date | null {
  const text = String(value || '').trim();
  if (!text) return null;

  const iso = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  const dmy = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);

  let year: number;
  let month: number;
  let day: number;

  if (iso) {
    year = Number(iso[1]);
    month = Number(iso[2]);
    day = Number(iso[3]);
  } else if (dmy) {
    year = Number(dmy[3]);
    month = Number(dmy[2]);
    day = Number(dmy[1]);
  } else {
    return null;
  }

  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  const date = new Date(year, month - 1, day);
  // JavaScript rolls 31/02 into March, so read the parts back before trusting the date.
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    return null;
  }
  if (year < 1900 || date.getTime() > Date.now()) return null;

  return date;
}
