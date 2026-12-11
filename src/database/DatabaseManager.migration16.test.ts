import fs from 'fs';
import os from 'os';
import path from 'path';

import { DatabaseManager } from './DatabaseManager';

/** The one-treatment-one-invoice index, on a database that already has history. */
describe('migration 16 on an upgraded database', () => {
  let dir: string;

  const indexes = (db: DatabaseManager): string[] =>
    db
      .executeQuery<any>("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'invoice_items'")
      .map((row) => row.name as string);

  /** The rows an older database already held: a staff account, a patient, a treatment, invoices. */
  const seedHistory = (db: DatabaseManager) => {
    const now = new Date().toISOString();
    db.executeUpdate(
      'INSERT INTO users (id, username, password_hash, first_name, last_name, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      ['user-old', 'old', 'x', 'Old', 'User', 'Administrator', now, now]
    );
    db.executeUpdate(
      'INSERT INTO patients (id, first_name, last_name, date_of_birth, phone, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ['patient-old', 'Old', 'Patient', '1980-01-01', '0100', now, now]
    );
    db.executeUpdate(
      'INSERT INTO treatment_plans (id, patient_id, created_by, total_estimated_cost, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      ['plan-old', 'patient-old', 'user-old', 850, now, now]
    );
    db.executeUpdate(
      `INSERT INTO treatments (id, treatment_plan_id, code, description, estimated_cost, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ['treatment-dup', 'plan-old', 'حشو', 'حشو قديم', 450, 'Completed', now, now]
    );
  };

  const seedInvoice = (db: DatabaseManager, invoiceId: string, lineId: string, treatmentId: string, amount: number) => {
    const now = new Date().toISOString();
    db.executeUpdate(
      `INSERT INTO invoices (
        id, invoice_number, patient_id, subtotal, tax_rate, tax_amount, discount_amount,
        total_amount, amount_paid, balance, status, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [invoiceId, invoiceId, 'patient-old', amount, 0, 0, 0, amount, 0, amount, 'Unpaid', 'user-old', now, now]
    );
    db.executeUpdate(
      `INSERT INTO invoice_items (id, invoice_id, treatment_id, description, quantity, unit_price, total_price)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [lineId, invoiceId, treatmentId, 'حشو', 1, amount, amount]
    );
  };

  /** Take a current database back to the state just before migration 16. */
  const downgrade = (db: DatabaseManager) => {
    db.executeUpdate('DROP INDEX IF EXISTS idx_invoice_items_treatment');
    db.executeUpdate('DROP INDEX IF EXISTS idx_invoice_items_treatment_live');
    // Back to the last version before the one-invoice-per-treatment rule: the migration runner
    // starts from the highest recorded version, so every later row goes too.
    db.executeUpdate('DELETE FROM schema_version WHERE version >= 16');
  };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mig16-'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('a clean upgrade creates the index', async () => {
    const file = path.join(dir, 'clean.db');
    const first = new DatabaseManager(file);
    await first.initialize();
    downgrade(first);

    const upgraded = new DatabaseManager(file);
    await upgraded.initialize();
    expect(indexes(upgraded)).toContain('idx_invoice_items_treatment_live');
  });

  test('historical duplicate links do not break startup and keep their own amounts', async () => {
    const file = path.join(dir, 'dupes.db');
    const first = new DatabaseManager(file);
    await first.initialize();
    downgrade(first);
    // Two invoices from before the rule, both billing the same treatment at different amounts.
    seedHistory(first);
    seedInvoice(first, 'INV-OLD-1', 'line-1', 'treatment-dup', 400);
    seedInvoice(first, 'INV-OLD-2', 'line-2', 'treatment-dup', 450);

    const upgraded = new DatabaseManager(file);
    await expect(upgraded.initialize()).resolves.toBeUndefined();
    expect(indexes(upgraded)).not.toContain('idx_invoice_items_treatment_live');
    const lines = upgraded.executeQuery<any>(
      "SELECT id, invoice_id, total_price FROM invoice_items WHERE treatment_id = 'treatment-dup' ORDER BY id"
    );
    expect(lines).toHaveLength(2);
    expect(lines.map((l) => l.total_price)).toEqual([400, 450]);
  });
});
