import initSqlJs, { Database as SqlJsDatabase } from 'sql.js';
import { logger } from '../main/utils/logger';
import fs from 'fs';
import path from 'path';

export class DatabaseManager {
  private db: SqlJsDatabase | null = null;
  private dbPath: string;
  private backupInterval: NodeJS.Timeout | null = null;
  private backupDirectory: string;
  private SQL: any = null;

  constructor(dbPath: string, backupDirectory?: string) {
    this.dbPath = dbPath;
    this.backupDirectory = backupDirectory || path.join(path.dirname(dbPath), 'backups');
  }

  /**
   * Initialize the database connection and schema
   */
  async initialize(): Promise<void> {
    try {
      // Initialize sql.js
      // The browser demo sets this to tell sql.js where its .wasm file is
      this.SQL = await initSqlJs((globalThis as any).__SQLJS_CONFIG__);

      // Ensure the directory exists
      const dbDir = path.dirname(this.dbPath);
      if (!this.isInMemory() && !fs.existsSync(dbDir)) {
        fs.mkdirSync(dbDir, { recursive: true });
      }

      // Load existing database or create new one
      if (!this.isInMemory() && fs.existsSync(this.dbPath)) {
        const buffer = fs.readFileSync(this.dbPath);
        this.db = new this.SQL.Database(buffer);
        logger.info('Loaded existing database');
      } else {
        this.db = new this.SQL.Database();
        logger.info('Created new database');
      }

      // Enable foreign keys
      if (this.db) {
        this.db.run('PRAGMA foreign_keys = ON');
      }

      // Run migrations
      await this.runMigrations();

      // Save database to disk
      this.saveDatabase();

      logger.info('Database initialized successfully');
    } catch (error) {
      logger.error('Failed to initialize database', { error });
      throw error;
    }
  }

  /**
   * Save database to disk
   */
  private isInMemory(): boolean {
    return this.dbPath === ':memory:';
  }

  private saveDatabase(): void {
    if (!this.db) {
      throw new Error('Database not initialized');
    }

    // sql.js export() ends any open transaction, so never persist mid-transaction.
    if (this.inTransaction) {
      return;
    }

    // ':memory:' databases are never written to disk (they used to create a file
    // literally named ':memory:' that leaked data between runs)
    if (this.isInMemory()) {
      return;
    }

    try {
      const data = this.db.export();
      // sql.js resets connection pragmas on export(): without this, foreign keys silently turn OFF after the first save
      this.db.run('PRAGMA foreign_keys = ON');
      const buffer = Buffer.from(data);
      // Write to a sibling file and rename over the database. rename() is atomic on the same
      // filesystem, so a crash or a power cut mid-write leaves either the old file or the new
      // one, never a half-written database.
      const tempPath = `${this.dbPath}.tmp`;
      fs.writeFileSync(tempPath, buffer);
      fs.renameSync(tempPath, this.dbPath);
    } catch (error) {
      logger.error('Failed to save database', { error });
      throw error;
    }
  }

  /**
   * Run database migrations
   */
  private async runMigrations(): Promise<void> {
    if (!this.db) {
      throw new Error('Database not initialized');
    }

    // Create schema_version table if it doesn't exist
    this.db.run(`
      CREATE TABLE IF NOT EXISTS schema_version (
        version INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL
      );
    `);

    // Get current schema version
    const currentVersion = this.getCurrentSchemaVersion();
    logger.info('Current schema version', { version: currentVersion });

    // Apply migrations
    const migrations = this.getMigrations();
    for (const migration of migrations) {
      if (migration.version > currentVersion) {
        logger.info('Applying migration', { version: migration.version });
        migration.up(this.db);
        this.db.run(
          'INSERT INTO schema_version (version, applied_at) VALUES (?, ?)',
          [migration.version, new Date().toISOString()]
        );
        this.saveDatabase();
        logger.info('Migration applied successfully', { version: migration.version });
      }
    }
  }

  /**
   * Get current schema version
   */
  private getCurrentSchemaVersion(): number {
    if (!this.db) {
      return 0;
    }

    try {
      const result = this.db.exec('SELECT MAX(version) as version FROM schema_version');
      if (result.length > 0 && result[0].values.length > 0) {
        return result[0].values[0][0] as number || 0;
      }
      return 0;
    } catch (error) {
      return 0;
    }
  }

  /**
   * Get all migrations
   */
  private getMigrations(): Array<{
    version: number;
    up: (db: SqlJsDatabase) => void;
  }> {
    return [
      {
        version: 1,
        up: (db: SqlJsDatabase) => {
          // Initial schema with all tables
          db.run(`
            -- Users table
            CREATE TABLE IF NOT EXISTS users (
              id TEXT PRIMARY KEY,
              username TEXT UNIQUE NOT NULL,
              password_hash TEXT NOT NULL,
              first_name TEXT NOT NULL,
              last_name TEXT NOT NULL,
              role TEXT NOT NULL CHECK(role IN ('Administrator', 'Dentist', 'Receptionist')),
              email TEXT,
              is_active INTEGER DEFAULT 1,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL
            );

            -- Patients table
            CREATE TABLE IF NOT EXISTS patients (
              id TEXT PRIMARY KEY,
              first_name TEXT NOT NULL,
              last_name TEXT NOT NULL,
              date_of_birth TEXT NOT NULL,
              phone TEXT NOT NULL,
              email TEXT,
              address TEXT,
              emergency_contact_name TEXT,
              emergency_contact_phone TEXT,
              allergies TEXT,
              medical_conditions TEXT,
              current_medications TEXT,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_patients_name ON patients(last_name, first_name);
            CREATE INDEX IF NOT EXISTS idx_patients_phone ON patients(phone);

            -- Appointments table
            CREATE TABLE IF NOT EXISTS appointments (
              id TEXT PRIMARY KEY,
              patient_id TEXT NOT NULL,
              dentist_id TEXT NOT NULL,
              start_time TEXT NOT NULL,
              duration INTEGER NOT NULL,
              appointment_type TEXT NOT NULL,
              status TEXT NOT NULL CHECK(status IN ('Scheduled', 'Confirmed', 'Completed', 'Cancelled')),
              notes TEXT,
              cancellation_reason TEXT,
              created_by TEXT NOT NULL,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL,
              FOREIGN KEY (patient_id) REFERENCES patients(id),
              FOREIGN KEY (dentist_id) REFERENCES users(id),
              FOREIGN KEY (created_by) REFERENCES users(id)
            );

            CREATE INDEX IF NOT EXISTS idx_appointments_patient ON appointments(patient_id);
            CREATE INDEX IF NOT EXISTS idx_appointments_dentist_time ON appointments(dentist_id, start_time);
            CREATE INDEX IF NOT EXISTS idx_appointments_date ON appointments(start_time);

            -- Treatment plans table
            CREATE TABLE IF NOT EXISTS treatment_plans (
              id TEXT PRIMARY KEY,
              patient_id TEXT NOT NULL,
              created_by TEXT NOT NULL,
              total_estimated_cost REAL NOT NULL,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL,
              FOREIGN KEY (patient_id) REFERENCES patients(id),
              FOREIGN KEY (created_by) REFERENCES users(id)
            );

            -- Treatments table
            CREATE TABLE IF NOT EXISTS treatments (
              id TEXT PRIMARY KEY,
              treatment_plan_id TEXT NOT NULL,
              code TEXT NOT NULL,
              description TEXT NOT NULL,
              estimated_cost REAL NOT NULL,
              status TEXT NOT NULL CHECK(status IN ('Planned', 'In Progress', 'Completed', 'Cancelled')),
              completed_date TEXT,
              completed_by TEXT,
              notes TEXT,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL,
              FOREIGN KEY (treatment_plan_id) REFERENCES treatment_plans(id),
              FOREIGN KEY (completed_by) REFERENCES users(id)
            );

            CREATE INDEX IF NOT EXISTS idx_treatments_plan ON treatments(treatment_plan_id);
            CREATE INDEX IF NOT EXISTS idx_treatments_status ON treatments(status);

            -- Treatment templates table
            CREATE TABLE IF NOT EXISTS treatment_templates (
              id TEXT PRIMARY KEY,
              code TEXT UNIQUE NOT NULL,
              description TEXT NOT NULL,
              category TEXT NOT NULL,
              default_cost REAL NOT NULL,
              default_duration INTEGER,
              is_active INTEGER DEFAULT 1,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_treatment_templates_category ON treatment_templates(category);

            -- Invoices table
            CREATE TABLE IF NOT EXISTS invoices (
              id TEXT PRIMARY KEY,
              invoice_number TEXT UNIQUE NOT NULL,
              patient_id TEXT NOT NULL,
              subtotal REAL NOT NULL,
              tax_rate REAL NOT NULL,
              tax_amount REAL NOT NULL,
              discount_amount REAL DEFAULT 0,
              total_amount REAL NOT NULL,
              amount_paid REAL DEFAULT 0,
              balance REAL NOT NULL,
              status TEXT NOT NULL CHECK(status IN ('Unpaid', 'Partial', 'Paid', 'Cancelled')),
              due_date TEXT,
              created_by TEXT NOT NULL,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL,
              FOREIGN KEY (patient_id) REFERENCES patients(id),
              FOREIGN KEY (created_by) REFERENCES users(id)
            );

            CREATE INDEX IF NOT EXISTS idx_invoices_patient ON invoices(patient_id);
            CREATE INDEX IF NOT EXISTS idx_invoices_status ON invoices(status);
            CREATE INDEX IF NOT EXISTS idx_invoices_date ON invoices(created_at);

            -- Invoice items table
            CREATE TABLE IF NOT EXISTS invoice_items (
              id TEXT PRIMARY KEY,
              invoice_id TEXT NOT NULL,
              treatment_id TEXT NOT NULL,
              description TEXT NOT NULL,
              quantity INTEGER NOT NULL,
              unit_price REAL NOT NULL,
              total_price REAL NOT NULL,
              FOREIGN KEY (invoice_id) REFERENCES invoices(id),
              FOREIGN KEY (treatment_id) REFERENCES treatments(id)
            );

            -- Payments table
            CREATE TABLE IF NOT EXISTS payments (
              id TEXT PRIMARY KEY,
              invoice_id TEXT NOT NULL,
              amount REAL NOT NULL,
              method TEXT NOT NULL CHECK(method IN ('Cash', 'Credit Card', 'Debit Card', 'Check', 'Insurance')),
              reference TEXT,
              payment_date TEXT NOT NULL,
              recorded_by TEXT NOT NULL,
              created_at TEXT NOT NULL,
              FOREIGN KEY (invoice_id) REFERENCES invoices(id),
              FOREIGN KEY (recorded_by) REFERENCES users(id)
            );

            CREATE INDEX IF NOT EXISTS idx_payments_invoice ON payments(invoice_id);

            -- Inventory items table
            CREATE TABLE IF NOT EXISTS inventory_items (
              id TEXT PRIMARY KEY,
              name TEXT NOT NULL,
              category TEXT NOT NULL,
              unit_of_measure TEXT NOT NULL,
              current_quantity REAL NOT NULL,
              minimum_threshold REAL NOT NULL,
              unit_cost REAL NOT NULL,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_inventory_category ON inventory_items(category);
            CREATE INDEX IF NOT EXISTS idx_inventory_low_stock ON inventory_items(current_quantity, minimum_threshold);

            -- Inventory transactions table
            CREATE TABLE IF NOT EXISTS inventory_transactions (
              id TEXT PRIMARY KEY,
              item_id TEXT NOT NULL,
              transaction_type TEXT NOT NULL CHECK(transaction_type IN ('Addition', 'Usage', 'Adjustment')),
              quantity_change REAL NOT NULL,
              quantity_after REAL NOT NULL,
              reason TEXT,
              reference_id TEXT,
              performed_by TEXT NOT NULL,
              created_at TEXT NOT NULL,
              FOREIGN KEY (item_id) REFERENCES inventory_items(id),
              FOREIGN KEY (performed_by) REFERENCES users(id)
            );

            CREATE INDEX IF NOT EXISTS idx_inventory_transactions_item ON inventory_transactions(item_id);

            -- Clinical notes table
            CREATE TABLE IF NOT EXISTS clinical_notes (
              id TEXT PRIMARY KEY,
              patient_id TEXT NOT NULL,
              note_text TEXT NOT NULL,
              note_type TEXT NOT NULL,
              created_by TEXT NOT NULL,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL,
              FOREIGN KEY (patient_id) REFERENCES patients(id),
              FOREIGN KEY (created_by) REFERENCES users(id)
            );

            CREATE INDEX IF NOT EXISTS idx_clinical_notes_patient ON clinical_notes(patient_id);

            -- Attachments table
            CREATE TABLE IF NOT EXISTS attachments (
              id TEXT PRIMARY KEY,
              patient_id TEXT NOT NULL,
              file_name TEXT NOT NULL,
              file_type TEXT NOT NULL,
              file_data BLOB NOT NULL,
              file_size INTEGER NOT NULL,
              uploaded_by TEXT NOT NULL,
              created_at TEXT NOT NULL,
              FOREIGN KEY (patient_id) REFERENCES patients(id),
              FOREIGN KEY (uploaded_by) REFERENCES users(id)
            );

            CREATE INDEX IF NOT EXISTS idx_attachments_patient ON attachments(patient_id);

            -- Sessions table
            CREATE TABLE IF NOT EXISTS sessions (
              id TEXT PRIMARY KEY,
              user_id TEXT NOT NULL,
              created_at TEXT NOT NULL,
              last_activity TEXT NOT NULL,
              FOREIGN KEY (user_id) REFERENCES users(id)
            );

            CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
          `);
        },
      },
      {
        version: 2,
        up: (db: SqlJsDatabase) => {
          // Dental chart (odontogram): one saved chart per patient, stored as the chart library's JSON
          db.run(`
            CREATE TABLE IF NOT EXISTS dental_charts (
              patient_id TEXT PRIMARY KEY,
              chart_json TEXT NOT NULL,
              revision INTEGER NOT NULL DEFAULT 1,
              updated_by TEXT,
              updated_at TEXT NOT NULL,
              FOREIGN KEY (patient_id) REFERENCES patients(id),
              FOREIGN KEY (updated_by) REFERENCES users(id)
            );
          `);
        },
      },
      {
        version: 3,
        up: (db: SqlJsDatabase) => {
          // Patient file number: the number the clinic writes on the paper file, shown to staff
          // instead of the internal UUID. Existing patients are numbered in registration order
          // starting at 1001, then the column is unique so no two patients share a file number.
          db.run(`
            ALTER TABLE patients ADD COLUMN file_number INTEGER;
            UPDATE patients SET file_number = (
              SELECT COUNT(*) FROM patients p2
              WHERE p2.created_at < patients.created_at
                 OR (p2.created_at = patients.created_at AND p2.id <= patients.id)
            ) + 1000;
            CREATE UNIQUE INDEX IF NOT EXISTS idx_patients_file_number ON patients(file_number);
          `);
        },
      },
      {
        version: 4,
        up: (db: SqlJsDatabase) => {
          // The appointment status now follows the patient through the chair: booked,
          // confirmed, arrived, seated, completed, plus no-show. SQLite cannot widen a
          // CHECK constraint in place, so the table is rebuilt with the same columns
          // (and the three check-in timestamps) and the rows are copied over.
          db.run(`
            CREATE TABLE appointments_v4 (
              id TEXT PRIMARY KEY,
              patient_id TEXT NOT NULL,
              dentist_id TEXT NOT NULL,
              start_time TEXT NOT NULL,
              duration INTEGER NOT NULL,
              appointment_type TEXT NOT NULL,
              status TEXT NOT NULL CHECK(status IN ('Scheduled', 'Confirmed', 'Arrived', 'In Chair', 'Completed', 'Cancelled', 'No-Show')),
              notes TEXT,
              cancellation_reason TEXT,
              checked_in_at TEXT,
              in_chair_at TEXT,
              completed_at TEXT,
              created_by TEXT NOT NULL,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL,
              FOREIGN KEY (patient_id) REFERENCES patients(id),
              FOREIGN KEY (dentist_id) REFERENCES users(id),
              FOREIGN KEY (created_by) REFERENCES users(id)
            );

            INSERT INTO appointments_v4 (
              id, patient_id, dentist_id, start_time, duration, appointment_type, status,
              notes, cancellation_reason, checked_in_at, in_chair_at, completed_at,
              created_by, created_at, updated_at
            )
            SELECT
              id, patient_id, dentist_id, start_time, duration, appointment_type, status,
              notes, cancellation_reason, NULL, NULL, NULL,
              created_by, created_at, updated_at
            FROM appointments;

            DROP TABLE appointments;
            ALTER TABLE appointments_v4 RENAME TO appointments;

            CREATE INDEX IF NOT EXISTS idx_appointments_patient ON appointments(patient_id);
            CREATE INDEX IF NOT EXISTS idx_appointments_dentist_time ON appointments(dentist_id, start_time);
            CREATE INDEX IF NOT EXISTS idx_appointments_date ON appointments(start_time);
          `);

          // One row per clinical session. The appointment is optional (a walk-in visit has
          // none) and unique (one appointment opens one visit).
          db.run(`
            CREATE TABLE IF NOT EXISTS visits (
              id TEXT PRIMARY KEY,
              appointment_id TEXT UNIQUE,
              patient_id TEXT NOT NULL,
              dentist_id TEXT NOT NULL,
              status TEXT NOT NULL CHECK(status IN ('Open', 'Closed')),
              started_at TEXT NOT NULL,
              closed_at TEXT,
              chief_complaint TEXT,
              notes TEXT,
              created_by TEXT NOT NULL,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL,
              FOREIGN KEY (appointment_id) REFERENCES appointments(id),
              FOREIGN KEY (patient_id) REFERENCES patients(id),
              FOREIGN KEY (dentist_id) REFERENCES users(id),
              FOREIGN KEY (created_by) REFERENCES users(id)
            );

            CREATE INDEX IF NOT EXISTS idx_visits_patient ON visits(patient_id);
            CREATE INDEX IF NOT EXISTS idx_visits_appointment ON visits(appointment_id);
            CREATE INDEX IF NOT EXISTS idx_visits_status ON visits(status);
          `);
        },
      },
      {
        version: 5,
        up: (db: SqlJsDatabase) => {
          // A treatment now belongs to the visit it was done in, while still sitting on the
          // patient's plan, and the tooth is a number of its own instead of "(tooth 24)"
          // inside the description text.
          db.run(`
            ALTER TABLE treatments ADD COLUMN visit_id TEXT REFERENCES visits(id);
            ALTER TABLE treatments ADD COLUMN tooth_number INTEGER;
            CREATE INDEX IF NOT EXISTS idx_treatments_visit ON treatments(visit_id);

            -- Backfill the teeth the old screens wrote into the description, so existing
            -- plans stop depending on that text.
            UPDATE treatments
            SET tooth_number = CAST(substr(description, instr(lower(description), '(tooth ') + 7, 2) AS INTEGER)
            WHERE tooth_number IS NULL
              AND instr(lower(description), '(tooth ') > 0;
          `);
        },
      },
      {
        version: 6,
        up: (db: SqlJsDatabase) => {
          // A diagnosis is what the dentist found: on a tooth, during a visit, or both.
          // It is the clinical record behind the chart and the plan, kept as its own list so
          // it can be read and printed for the patient.
          db.run(`
            CREATE TABLE IF NOT EXISTS diagnoses (
              id TEXT PRIMARY KEY,
              patient_id TEXT NOT NULL,
              visit_id TEXT,
              tooth_number INTEGER,
              title TEXT NOT NULL,
              details TEXT,
              severity TEXT CHECK(severity IN ('Mild', 'Moderate', 'Severe')),
              diagnosed_by TEXT NOT NULL,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL,
              FOREIGN KEY (patient_id) REFERENCES patients(id),
              FOREIGN KEY (visit_id) REFERENCES visits(id),
              FOREIGN KEY (diagnosed_by) REFERENCES users(id)
            );
            CREATE INDEX IF NOT EXISTS idx_diagnoses_patient ON diagnoses(patient_id);
            CREATE INDEX IF NOT EXISTS idx_diagnoses_visit ON diagnoses(visit_id);
            CREATE INDEX IF NOT EXISTS idx_diagnoses_tooth ON diagnoses(patient_id, tooth_number);
          `);
        },
      },
      {
        version: 7,
        up: (db: SqlJsDatabase) => {
          // One row of clinic identity: the invoice header, the currency and the default tax
          // come from here instead of being hardcoded in the screens and the PDF.
          db.run(`
            CREATE TABLE IF NOT EXISTS clinic_settings (
              id TEXT PRIMARY KEY,
              name TEXT NOT NULL,
              address TEXT,
              phone TEXT,
              logo_data TEXT,
              logo_type TEXT,
              currency_code TEXT NOT NULL,
              currency_symbol TEXT NOT NULL,
              tax_rate REAL NOT NULL DEFAULT 0,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL
            );
          `);
          const now = new Date().toISOString();
          db.run(
            `INSERT INTO clinic_settings (
              id, name, address, phone, logo_data, logo_type,
              currency_code, currency_symbol, tax_rate, created_at, updated_at
            ) SELECT 'clinic', 'عيادة الأسنان', NULL, NULL, NULL, NULL, 'EGP', 'ج.م', 0, ?, ?
            WHERE NOT EXISTS (SELECT 1 FROM clinic_settings WHERE id = 'clinic')`,
            [now, now]
          );
        },
      },
      {
        version: 8,
        up: (db: SqlJsDatabase) => {
          // Corrections have to be visible. A cancelled invoice keeps its reason and who
          // cancelled it, a reversed payment keeps why it was taken back, and both leave a row
          // in the audit log, so a changed invoice can always be explained afterwards.
          db.run(`
            ALTER TABLE invoices ADD COLUMN cancel_reason TEXT;
            ALTER TABLE invoices ADD COLUMN cancelled_at TEXT;
            ALTER TABLE invoices ADD COLUMN cancelled_by TEXT;
            ALTER TABLE payments ADD COLUMN reversed_at TEXT;
            ALTER TABLE payments ADD COLUMN reversed_by TEXT;
            ALTER TABLE payments ADD COLUMN reverse_reason TEXT;

            CREATE TABLE IF NOT EXISTS audit_log (
              id TEXT PRIMARY KEY,
              entity_type TEXT NOT NULL,
              entity_id TEXT NOT NULL,
              action TEXT NOT NULL,
              details TEXT,
              user_id TEXT,
              created_at TEXT NOT NULL,
              FOREIGN KEY (user_id) REFERENCES users(id)
            );
            CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_log(entity_type, entity_id);
            CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at);
          `);
        },
      },
      {
        version: 9,
        up: (db: SqlJsDatabase) => {
          // The front desk calls patients before their visit. Each call attempt is kept, so the
          // list can show who was reached, who did not answer and who is running late, instead
          // of a note that gets overwritten on the next attempt.
          db.run(`
            CREATE TABLE IF NOT EXISTS appointment_reminders (
              id TEXT PRIMARY KEY,
              appointment_id TEXT NOT NULL,
              outcome TEXT NOT NULL,
              note TEXT,
              created_by TEXT,
              created_at TEXT NOT NULL,
              FOREIGN KEY (appointment_id) REFERENCES appointments(id)
            );
            CREATE INDEX IF NOT EXISTS idx_reminders_appointment ON appointment_reminders(appointment_id);
            CREATE INDEX IF NOT EXISTS idx_reminders_created ON appointment_reminders(created_at);
          `);
        },
      },
      {
        version: 10,
        up: (db: SqlJsDatabase) => {
          // Two lists the clinic keeps on paper today: patients due back for a check-up or a
          // follow-up, and patients who want to be called when a slot frees up.
          db.run(`
            CREATE TABLE IF NOT EXISTS recalls (
              id TEXT PRIMARY KEY,
              patient_id TEXT NOT NULL,
              due_date TEXT NOT NULL,
              reason TEXT NOT NULL,
              status TEXT NOT NULL DEFAULT 'due',
              notes TEXT,
              created_by TEXT,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL,
              completed_at TEXT,
              FOREIGN KEY (patient_id) REFERENCES patients(id)
            );
            CREATE INDEX IF NOT EXISTS idx_recalls_due ON recalls(status, due_date);
            CREATE INDEX IF NOT EXISTS idx_recalls_patient ON recalls(patient_id);

            CREATE TABLE IF NOT EXISTS waiting_list (
              id TEXT PRIMARY KEY,
              patient_id TEXT NOT NULL,
              reason TEXT,
              urgency TEXT NOT NULL DEFAULT 'normal',
              preferred_window TEXT,
              status TEXT NOT NULL DEFAULT 'waiting',
              notes TEXT,
              created_by TEXT,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL,
              booked_appointment_id TEXT,
              FOREIGN KEY (patient_id) REFERENCES patients(id)
            );
            CREATE INDEX IF NOT EXISTS idx_waiting_status ON waiting_list(status);
          `);
        },
      },
      {
        version: 11,
        up: (db: SqlJsDatabase) => {
          // What the clinic buys, from whom and at what price. Each purchase keeps its own unit
          // cost, so spend can be summed by month even after the item's current cost changes.
          db.run(`
            CREATE TABLE IF NOT EXISTS suppliers (
              id TEXT PRIMARY KEY,
              name TEXT NOT NULL UNIQUE,
              phone TEXT,
              created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS stock_purchases (
              id TEXT PRIMARY KEY,
              item_id TEXT NOT NULL,
              supplier_id TEXT,
              quantity REAL NOT NULL CHECK(quantity > 0),
              unit_cost REAL NOT NULL CHECK(unit_cost >= 0),
              total_cost REAL NOT NULL,
              purchased_on TEXT NOT NULL,
              reference TEXT,
              notes TEXT,
              created_by TEXT,
              created_at TEXT NOT NULL,
              FOREIGN KEY (item_id) REFERENCES inventory_items(id),
              FOREIGN KEY (supplier_id) REFERENCES suppliers(id)
            );
            CREATE INDEX IF NOT EXISTS idx_purchases_date ON stock_purchases(purchased_on);
            CREATE INDEX IF NOT EXISTS idx_purchases_item ON stock_purchases(item_id);
          `);
        },
      },
      {
        version: 12,
        up: (db: SqlJsDatabase) => {
          // Why the patient is coming, as the desk wrote it down. This is the appointment's own
          // reason, separate from any clinical diagnosis the doctor records later.
          const columns = db.exec('PRAGMA table_info(appointments)');
          const names = columns.length ? columns[0].values.map((row: any) => String(row[1])) : [];
          if (!names.includes('reason')) {
            db.run('ALTER TABLE appointments ADD COLUMN reason TEXT');
          }
        },
      },
      {
        version: 13,
        up: (db: SqlJsDatabase) => {
          // A payment can be retried after a lost connection. The client sends the same request id
          // for the retry, and the unique index makes the second one a replay instead of a second
          // payment.
          const columns = db.exec('PRAGMA table_info(payments)');
          const names = columns.length ? columns[0].values.map((row: any) => String(row[1])) : [];
          if (!names.includes('request_id')) {
            db.run('ALTER TABLE payments ADD COLUMN request_id TEXT');
          }
          db.run('CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_request ON payments(request_id) WHERE request_id IS NOT NULL');
        },
      },
      {
        version: 14,
        up: (db: SqlJsDatabase) => {
          // The second computer: whether this machine serves the gateway, and which devices may use it.
          // The gateway used to create its device table on first start; the table belongs to the
          // schema, so a fresh database has it before anything opens a port.
          db.run(`CREATE TABLE IF NOT EXISTS gateway_settings (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            enabled INTEGER NOT NULL DEFAULT 0,
            port INTEGER NOT NULL DEFAULT 47821
          )`);
          db.run('INSERT OR IGNORE INTO gateway_settings (id, enabled, port) VALUES (1, 0, 47821)');
          db.run(`CREATE TABLE IF NOT EXISTS paired_devices (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            token_hash TEXT NOT NULL UNIQUE,
            created_at TEXT NOT NULL,
            revoked_at TEXT
          )`);
        },
      },
      {
        version: 15,
        up: (db: SqlJsDatabase) => {
          // A treatment recorded from the second computer carries the request it came in with, so a
          // retry after a lost answer is the same treatment, not a second one (and not a second
          // deduction of the same materials).
          const columns = db.exec('PRAGMA table_info(treatments)');
          const names = columns.length ? columns[0].values.map((row: any) => String(row[1])) : [];
          if (!names.includes('request_id')) {
            db.run('ALTER TABLE treatments ADD COLUMN request_id TEXT');
          }
          db.run('CREATE UNIQUE INDEX IF NOT EXISTS idx_treatments_request ON treatments(request_id) WHERE request_id IS NOT NULL');
        },
      },
      {
        version: 16,
        up: (db: SqlJsDatabase) => {
          // The same treatment is billed once. The service checks before it inserts; the index is
          // what holds when two invoices are written at the same moment.
          const dupes = db.exec(
            'SELECT treatment_id FROM invoice_items GROUP BY treatment_id HAVING COUNT(*) > 1'
          );
          const count = dupes.length ? dupes[0].values.length : 0;
          if (count > 0) {
            console.warn(
              `Skipped the one-treatment-one-invoice index: ${count} treatment(s) already sit on more than one invoice`
            );
            return;
          }
          db.run('CREATE UNIQUE INDEX IF NOT EXISTS idx_invoice_items_treatment ON invoice_items(treatment_id)');
        },
      },
      {
        version: 17,
        up: (db: SqlJsDatabase) => {
          // What a treatment type normally uses, set once by the administrator: recording that
          // treatment takes these quantities out of stock unless the doctor says otherwise.
          db.run(`CREATE TABLE IF NOT EXISTS treatment_material_defaults (
            code TEXT NOT NULL,
            item_id TEXT NOT NULL,
            quantity REAL NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (code, item_id),
            FOREIGN KEY (item_id) REFERENCES inventory_items(id)
          )`);
        },
      },
      {
        version: 18,
        up: (db: SqlJsDatabase) => {
          // Cancelling an invoice releases its treatments so they can be billed again, while the
          // cancelled invoice keeps its own lines as the archive of what it contained. The line
          // keeps its treatment id; detached_at says it no longer holds that treatment.
          const columns = db.exec('PRAGMA table_info(invoice_items)');
          const names = columns.length ? columns[0].values.map((row: any) => String(row[1])) : [];
          if (!names.includes('detached_at')) {
            db.run('ALTER TABLE invoice_items ADD COLUMN detached_at TEXT');
          }
          db.run('DROP INDEX IF EXISTS idx_invoice_items_treatment');
          const dupes = db.exec(
            'SELECT treatment_id FROM invoice_items WHERE detached_at IS NULL GROUP BY treatment_id HAVING COUNT(*) > 1'
          );
          const count = dupes.length ? dupes[0].values.length : 0;
          if (count > 0) {
            console.warn(
              `Skipped the one-treatment-one-invoice index: ${count} treatment(s) already sit on more than one live invoice`
            );
            return;
          }
          db.run(
            'CREATE UNIQUE INDEX IF NOT EXISTS idx_invoice_items_treatment_live ON invoice_items(treatment_id) WHERE detached_at IS NULL'
          );
        },
      },
      {
        version: 19,
        up: (db: SqlJsDatabase) => {
          // The reception computer has to be serving for the doctor's computer to work, so it can
          // start with Windows: the app remembers the choice and re-applies it on every launch.
          const columns = db.exec('PRAGMA table_info(gateway_settings)');
          const names = columns.length ? columns[0].values.map((row: any) => String(row[1])) : [];
          if (!names.includes('auto_start')) {
            db.run('ALTER TABLE gateway_settings ADD COLUMN auto_start INTEGER NOT NULL DEFAULT 0');
          }
        },
      },
    ];
  }

  /**
   * Execute a query and return results
   */
  executeQuery<T = any>(sql: string, params: any[] = []): T[] {
    if (!this.db) {
      throw new Error('Database not initialized');
    }

    try {
      const results = this.db.exec(sql, params);
      if (results.length === 0) {
        return [];
      }

      const columns = results[0].columns;
      const values = results[0].values;

      return values.map((row: any) => {
        const obj: any = {};
        columns.forEach((col: string, index: number) => {
          obj[col] = row[index];
        });
        // Plain object copy. (A JSON round trip here used to turn BLOB columns into {"0":..} objects.)
        return obj as T;
      });
    } catch (error) {
      logger.error('Query execution failed', { sql, params, error });
      throw error;
    }
  }

  /**
   * Execute a query and return a single result
   */
  executeQueryOne<T = any>(sql: string, params: any[] = []): T | null {
    const results = this.executeQuery<T>(sql, params);
    return results.length > 0 ? results[0] : null;
  }

  /**
   * Execute a query that modifies data (INSERT, UPDATE, DELETE)
   */
  executeUpdate(sql: string, params: any[] = []): { changes: number; lastInsertRowid: number } {
    if (!this.db) {
      throw new Error('Database not initialized');
    }

    try {
      this.db.run(sql, params);
      this.saveDatabase();
      
      // Get changes count
      const changesResult = this.db.exec('SELECT changes() as changes');
      const changes = changesResult.length > 0 ? (changesResult[0].values[0][0] as number) : 0;
      
      // Get last insert rowid
      const rowidResult = this.db.exec('SELECT last_insert_rowid() as rowid');
      const lastInsertRowid = rowidResult.length > 0 ? (rowidResult[0].values[0][0] as number) : 0;
      
      return { changes, lastInsertRowid };
    } catch (error) {
      logger.error('Update execution failed', { sql, params, error });
      throw error;
    }
  }

  /**
   * Execute operations within a transaction
   */
  private inTransaction = false;

  executeTransaction(operations: () => void): void {
    if (!this.db) {
      throw new Error('Database not initialized');
    }

    if (this.inTransaction) {
      // Nested call: join the outer transaction.
      operations();
      return;
    }

    try {
      this.db.run('BEGIN TRANSACTION');
      this.inTransaction = true;
      operations();
      this.db.run('COMMIT');
      this.inTransaction = false;
      this.saveDatabase();
    } catch (error) {
      this.inTransaction = false;
      try {
        this.db.run('ROLLBACK');
      } catch {
        // no active transaction to roll back
      }
      logger.error('Transaction failed and was rolled back', { error });
      throw error;
    }
  }

  /** Where this database lives on disk. */
  getDatabasePath(): string {
    return this.dbPath;
  }

  /** Write the current state to disk now, without waiting for the next write. */
  saveNow(): void {
    this.saveDatabase();
  }

  /**
   * Check that a file is a clinic database before it is put in place of the live one.
   *
   * A backup that cannot be opened, or that has none of the tables this app owns, is not a
   * backup, and finding that out after the restore is too late.
   */
  async validateDatabaseFile(filePath: string): Promise<{ ok: boolean; error?: string }> {
    try {
      if (!fs.existsSync(filePath)) {
        return { ok: false, error: 'الملف غير موجود' };
      }
      const buffer = fs.readFileSync(filePath);
      if (buffer.length === 0) {
        return { ok: false, error: 'الملف فاضي' };
      }
      const probe = new this.SQL.Database(buffer);
      const result = probe.exec("SELECT name FROM sqlite_master WHERE type='table'");
      probe.close();
      const tables = new Set<string>(
        result.length > 0 ? (result[0].values as any[][]).map((row) => String(row[0])) : []
      );
      const required = ['patients', 'users', 'appointments'];
      const missing = required.filter((table) => !tables.has(table));
      if (missing.length > 0) {
        return { ok: false, error: 'الملف مش قاعدة بيانات العيادة' };
      }
      return { ok: true };
    } catch (error) {
      logger.error('Database file validation failed', { filePath, error });
      return { ok: false, error: 'الملف تالف أو مش مقروء' };
    }
  }

  /**
   * Put a backup file in place of the live database and load it.
   *
   * The caller validates the file first; this only swaps it in. The in-memory copy is replaced
   * so the running app reads the restored data immediately, without a restart.
   */
  async restoreFromFile(filePath: string): Promise<void> {
    if (!this.db) {
      throw new Error('Database not initialized');
    }

    const buffer = fs.readFileSync(filePath);
    const tempPath = `${this.dbPath}.restore.tmp`;
    fs.writeFileSync(tempPath, buffer);
    fs.renameSync(tempPath, this.dbPath);

    this.db.close();
    const restored = new this.SQL.Database(buffer);
    restored.run('PRAGMA foreign_keys = ON');
    this.db = restored;

    await this.runMigrations();
    this.saveDatabase();
    logger.info('Database restored', { filePath });
  }

  /**
   * Create a backup of the database
   */
  async backup(destination: string): Promise<void> {
    if (!this.db) {
      throw new Error('Database not initialized');
    }

    try {
      // Ensure destination directory exists
      const destDir = path.dirname(destination);
      if (!fs.existsSync(destDir)) {
        fs.mkdirSync(destDir, { recursive: true });
      }

      // Export and save database (export() resets pragmas, so turn foreign keys back on)
      const data = this.db.export();
      this.db.run('PRAGMA foreign_keys = ON');
      const buffer = Buffer.from(data);
      fs.writeFileSync(destination, buffer);
      
      logger.info('Database backup created', { destination });
    } catch (error) {
      logger.error('Backup failed', { destination, error });
      throw error;
    }
  }

  /**
   * Start automatic daily backup
   */
  startAutomaticBackup(backupTime: { hour: number; minute: number } = { hour: 2, minute: 0 }): void {
    // Stop existing backup schedule if any
    this.stopAutomaticBackup();

    // Calculate milliseconds until next backup time
    const now = new Date();
    const nextBackup = new Date();
    nextBackup.setHours(backupTime.hour, backupTime.minute, 0, 0);

    // If the time has passed today, schedule for tomorrow
    if (nextBackup <= now) {
      nextBackup.setDate(nextBackup.getDate() + 1);
    }

    const msUntilBackup = nextBackup.getTime() - now.getTime();

    // Schedule first backup
    setTimeout(() => {
      this.performScheduledBackup();
      
      // Then schedule daily backups
      this.backupInterval = setInterval(() => {
        this.performScheduledBackup();
      }, 24 * 60 * 60 * 1000); // 24 hours
    }, msUntilBackup);

    logger.info('Automatic backup scheduled', { nextBackup: nextBackup.toISOString() });
  }

  /**
   * Stop automatic backup
   */
  stopAutomaticBackup(): void {
    if (this.backupInterval) {
      clearInterval(this.backupInterval);
      this.backupInterval = null;
      logger.info('Automatic backup stopped');
    }
  }

  /**
   * Perform scheduled backup with timestamp
   */
  private async performScheduledBackup(): Promise<void> {
    try {
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
      const backupFileName = `backup-${timestamp}.db`;
      const backupPath = path.join(this.backupDirectory, backupFileName);

      await this.backup(backupPath);
      
      // Apply retention policy
      await this.applyBackupRetentionPolicy();
      
      logger.info('Scheduled backup completed', { backupPath });
    } catch (error) {
      logger.error('Scheduled backup failed', { error });
    }
  }

  /**
   * Apply backup retention policy (keep last 30 backups)
   */
  private async applyBackupRetentionPolicy(): Promise<void> {
    try {
      if (!fs.existsSync(this.backupDirectory)) {
        return;
      }

      // Get all backup files
      const files = fs.readdirSync(this.backupDirectory)
        .filter(file => file.startsWith('backup-') && file.endsWith('.db'))
        .map(file => ({
          name: file,
          path: path.join(this.backupDirectory, file),
          mtime: fs.statSync(path.join(this.backupDirectory, file)).mtime,
        }))
        .sort((a, b) => b.mtime.getTime() - a.mtime.getTime()); // Sort by newest first

      // Keep only the last 30 backups
      const maxBackups = 30;
      if (files.length > maxBackups) {
        const filesToDelete = files.slice(maxBackups);
        for (const file of filesToDelete) {
          fs.unlinkSync(file.path);
          logger.info('Old backup deleted', { file: file.name });
        }
      }
    } catch (error) {
      logger.error('Failed to apply backup retention policy', { error });
    }
  }

  /**
   * Validate database integrity
   */
  validateIntegrity(): boolean {
    if (!this.db) {
      throw new Error('Database not initialized');
    }

    try {
      const result = this.db.exec('PRAGMA integrity_check');
      const isValid = result.length > 0 && result[0].values[0][0] === 'ok';
      
      if (!isValid) {
        logger.error('Database integrity check failed', { result });
      }
      
      return isValid;
    } catch (error) {
      logger.error('Database integrity validation failed', { error });
      return false;
    }
  }

  /**
   * Close the database connection
   */
  close(): void {
    // Stop automatic backup
    this.stopAutomaticBackup();
    
    if (this.db) {
      // Save one last time before closing
      this.saveDatabase();
      this.db.close();
      this.db = null;
      logger.info('Database connection closed');
    }
  }

  /**
   * Get the underlying database instance (use with caution)
   */
  getDatabase(): SqlJsDatabase {
    if (!this.db) {
      throw new Error('Database not initialized');
    }
    return this.db;
  }
}
