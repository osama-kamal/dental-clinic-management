import https from 'https';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { AddressInfo } from 'net';
import { DatabaseManager } from '../../database/DatabaseManager';
import { AuthService } from '../services/AuthService';
import { AppointmentService } from '../services/AppointmentService';
import { PatientService } from '../services/PatientService';
import { DentalChartService } from '../services/DentalChartService';
import { VisitService } from '../services/VisitService';
import { ClinicalNotesService } from '../services/ClinicalNotesService';
import { BillingService } from '../services/BillingService';
import { ClinicSettingsService } from '../services/ClinicSettingsService';
import { TreatmentService } from '../services/TreatmentService';
import { logger } from '../utils/logger';

/**
 * Booking gateway: the ONLY thing a second clinic computer can reach on the host.
 *
 * It is not a window onto the app's IPC. It is a short list of routes, each with the roles allowed to
 * use it and a fixed projection of what comes back. Anything not listed is 404.
 *
 * Security model:
 *  - TLS only (1.2+), a self-signed certificate made on the host. The second computer pins the
 *    certificate's SHA-256 fingerprint at pairing and refuses any other certificate afterwards.
 *  - Pairing needs a one-time 8-digit code that an Administrator opens on the host (5 minutes, 5 tries).
 *    The code is never sent: both sides prove they know it with an HMAC that covers the certificate
 *    fingerprint, so a man in the middle presenting another certificate cannot complete pairing.
 *  - After pairing the device holds a random token (stored hashed on the host, revocable).
 *  - Staff then sign in with their normal username and password over that channel. The session belongs
 *    to the device that made it and is judged by the user's role on every request.
 */

export const MAX_BODY_BYTES = 32 * 1024;
const PAIRING_TTL_MS = 5 * 60 * 1000;
const PAIRING_MAX_ATTEMPTS = 5;
const LOGIN_MAX_FAILURES = 5;
const LOGIN_LOCK_MS = 5 * 60 * 1000;
const MAX_RANGE_DAYS = 31;

type Role = 'Administrator' | 'Dentist' | 'Receptionist';
const ALL: Role[] = ['Administrator', 'Dentist', 'Receptionist'];
const BOOKERS: Role[] = ['Administrator', 'Receptionist'];
const CLINICAL: Role[] = ['Administrator', 'Dentist'];

export interface GatewayOptions {
  db: DatabaseManager;
  auth: AuthService;
  appointments: AppointmentService;
  patients: PatientService;
  /** The doctor's side: chart, visits and clinical notes. Built from the database when omitted. */
  chart?: DentalChartService;
  visits?: VisitService;
  notes?: ClinicalNotesService;
  billing?: BillingService;
  /** Treatments recorded against a visit; reception bills them from the same rows. */
  treatments?: TreatmentService;
  /** Where the certificate and key live (inside the app's data folder). */
  certDir: string;
}

const sha256 = (s: string | Buffer) => crypto.createHash('sha256').update(s).digest('hex');
const hmac = (key: string, msg: string) => crypto.createHmac('sha256', key).update(msg).digest('hex');
const safeEq = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

/** A date of birth is a calendar date: keep the local day, never shift it through UTC. */
const localDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export class BookingGateway {
  private server?: https.Server;
  private pairing?: { code: string; expiresAt: number; attempts: number };
  private sessions = new Map<string, string>(); // sessionId -> deviceId
  private loginFailures = new Map<string, { count: number; lockedUntil: number }>();
  fingerprint = '';

  private chart: DentalChartService;
  private visits: VisitService;
  private notes: ClinicalNotesService;
  private billing: BillingService;
  private settings: ClinicSettingsService;
  private treatments: TreatmentService;

  constructor(private o: GatewayOptions) {
    this.chart = o.chart ?? new DentalChartService(o.db);
    this.visits = o.visits ?? new VisitService(o.db, o.appointments);
    this.notes = o.notes ?? new ClinicalNotesService(o.db);
    this.billing = o.billing ?? new BillingService(o.db);
    this.settings = new ClinicSettingsService(o.db);
    this.treatments = o.treatments ?? new TreatmentService(o.db);
    this.o.db.executeUpdate(
      `CREATE TABLE IF NOT EXISTS paired_devices (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL,
        revoked_at TEXT
      )`
    );
  }

  // ---------- certificate ----------
  private loadOrCreateCert(): { key: string; cert: string } {
    const keyPath = path.join(this.o.certDir, 'gateway-key.pem');
    const certPath = path.join(this.o.certDir, 'gateway-cert.pem');
    if (!fs.existsSync(keyPath) || !fs.existsSync(certPath)) {
      fs.mkdirSync(this.o.certDir, { recursive: true });
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const selfsigned = require('selfsigned');
      const pems = selfsigned.generate([{ name: 'commonName', value: 'clinic-main-computer' }], {
        days: 3650,
        keySize: 2048,
        algorithm: 'sha256',
      });
      fs.writeFileSync(keyPath, pems.private, { mode: 0o600 });
      fs.writeFileSync(certPath, pems.cert);
    }
    return { key: fs.readFileSync(keyPath, 'utf8'), cert: fs.readFileSync(certPath, 'utf8') };
  }

  // ---------- lifecycle ----------
  async start(port = 0, host = '0.0.0.0'): Promise<number> {
    const { key, cert } = this.loadOrCreateCert();
    this.fingerprint = new crypto.X509Certificate(cert).fingerprint256;
    this.server = https.createServer({ key, cert, minVersion: 'TLSv1.2' }, (req, res) => {
      void this.handle(req, res);
    });
    this.server.headersTimeout = 10_000;
    this.server.requestTimeout = 15_000;
    await new Promise<void>((resolve) => this.server!.listen(port, host, resolve));
    return (this.server.address() as AddressInfo).port;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => (this.server ? this.server.close(() => resolve()) : resolve()));
    this.server = undefined;
  }

  /** Called from an Administrator-only host screen. Returns the code to read out to the other computer. */
  openPairing(): { code: string; expiresAt: number } {
    const code = String(crypto.randomInt(0, 100_000_000)).padStart(8, '0');
    this.pairing = { code, expiresAt: Date.now() + PAIRING_TTL_MS, attempts: 0 };
    return { code, expiresAt: this.pairing.expiresAt };
  }

  listDevices() {
    return this.o.db.executeQuery<any>('SELECT id, name, created_at AS createdAt, revoked_at AS revokedAt FROM paired_devices ORDER BY created_at');
  }

  revokeDevice(id: string): void {
    this.o.db.executeUpdate('UPDATE paired_devices SET revoked_at = ? WHERE id = ?', [new Date().toISOString(), id]);
    for (const [sid, dev] of this.sessions) if (dev === id) this.sessions.delete(sid);
  }

  // ---------- http ----------
  private async readJson(req: import('http').IncomingMessage): Promise<any> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of req) {
      size += (c as Buffer).length;
      if (size > MAX_BODY_BYTES) throw new HttpError(413, 'too large');
      chunks.push(c as Buffer);
    }
    if (size === 0) return {};
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      throw new HttpError(400, 'bad json');
    }
  }

  private send(res: import('http').ServerResponse, status: number, body: unknown) {
    const text = JSON.stringify(body);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(text);
  }

  private deviceFrom(req: import('http').IncomingMessage): string {
    const h = String(req.headers['authorization'] || '');
    const m = /^Device ([A-Za-z0-9_-]{20,128})$/.exec(h);
    if (!m) throw new HttpError(401, 'device not paired');
    const row = this.o.db.executeQueryOne<any>('SELECT id FROM paired_devices WHERE token_hash = ? AND revoked_at IS NULL', [sha256(m[1])]);
    if (!row) throw new HttpError(401, 'device not paired');
    return row.id;
  }

  /**
   * Administrator work from the second computer: the same configuration and the same read-only
   * views the main computer shows an administrator, nothing else. Every route here needs an
   * Administrator session; reception is refused before any of it runs.
   */
  private adminRoutes(
    req: import('http').IncomingMessage,
    url: URL,
    route: string,
    deviceId: string
  ): ((res: import('http').ServerResponse) => Promise<void>) | null {
    const settings = route === 'GET /v1/admin/settings' || route === 'PUT /v1/admin/settings';
    const materials = route === 'GET /v1/admin/materials' || route === 'POST /v1/admin/materials' || route === 'DELETE /v1/admin/materials';
    const inventory = route === 'GET /v1/admin/inventory' || /^POST \/v1\/admin\/inventory\/[A-Za-z0-9-]{1,64}\/adjust$/.test(route);
    const invoices = route === 'GET /v1/admin/invoices';
    const reports = route === 'GET /v1/admin/reports';
    if (!settings && !materials && !inventory && !invoices && !reports) return null;

    return async (res) => {
      const user = this.userFrom(req, deviceId, ['Administrator']);
      const db = this.o.db;

      if (route === 'GET /v1/admin/settings') {
        const s = this.settings.getSettings();
        return this.send(res, 200, { name: s.name, currencyCode: s.currencyCode, currencySymbol: s.currencySymbol, taxRate: s.taxRate });
      }
      if (route === 'PUT /v1/admin/settings') {
        const body = await this.readJson(req);
        const updated = this.settings.updateSettings({
          name: body.name === undefined ? undefined : this.str(body.name, 120),
          currencyCode: body.currencyCode === undefined ? undefined : this.str(body.currencyCode, 3),
          currencySymbol: body.currencySymbol === undefined ? undefined : this.str(body.currencySymbol, 6),
          taxRate: body.taxRate === undefined ? undefined : Number(body.taxRate),
        } as any);
        return this.send(res, 200, { name: updated.name, currencyCode: updated.currencyCode, currencySymbol: updated.currencySymbol, taxRate: updated.taxRate });
      }
      if (route === 'GET /v1/admin/materials') {
        return this.send(res, 200, this.materialDefaults());
      }
      if (route === 'POST /v1/admin/materials') {
        const body = await this.readJson(req);
        const code = this.str(body.code, 40, true);
        const itemId = this.str(body.itemId, 64, true);
        const quantity = Math.round((Number(body.quantity) || 0) * 100) / 100;
        if (!Number.isFinite(quantity) || quantity <= 0) throw new HttpError(400, 'الكمية لازم تكون أكبر من صفر');
        const item = db.executeQueryOne<any>('SELECT id FROM inventory_items WHERE id = ?', [itemId]);
        if (!item) throw new HttpError(400, 'الصنف مش موجود في المخزون');
        const now = new Date().toISOString();
        const existing = db.executeQueryOne<any>('SELECT code FROM treatment_material_defaults WHERE code = ? AND item_id = ?', [code, itemId]);
        if (existing) {
          db.executeUpdate('UPDATE treatment_material_defaults SET quantity = ?, updated_at = ? WHERE code = ? AND item_id = ?', [quantity, now, code, itemId]);
        } else {
          db.executeUpdate('INSERT INTO treatment_material_defaults (code, item_id, quantity, created_at, updated_at) VALUES (?, ?, ?, ?, ?)', [code, itemId, quantity, now, now]);
        }
        return this.send(res, 200, this.materialDefaults());
      }
      if (route === 'DELETE /v1/admin/materials') {
        const code = this.str(url.searchParams.get('code'), 40, true);
        const itemId = this.str(url.searchParams.get('itemId'), 64, true);
        db.executeUpdate('DELETE FROM treatment_material_defaults WHERE code = ? AND item_id = ?', [code, itemId]);
        return this.send(res, 200, this.materialDefaults());
      }
      if (route === 'GET /v1/admin/inventory') {
        return this.send(
          res,
          200,
          db.executeQuery<any>('SELECT id, name, unit_of_measure, current_quantity, minimum_threshold FROM inventory_items ORDER BY name')
            .map((row) => ({
              id: row.id,
              name: row.name,
              unit: row.unit_of_measure,
              quantity: Number(row.current_quantity),
              minimum: Number(row.minimum_threshold),
            }))
        );
      }
      if (req.method === 'POST' && /^\/v1\/admin\/inventory\/[A-Za-z0-9-]{1,64}\/adjust$/.test(url.pathname)) {
        const itemId = decodeURIComponent(url.pathname.split('/')[4] || '');
        const body = await this.readJson(req);
        const quantity = Math.round((Number(body.quantity) || 0) * 100) / 100;
        const reason = this.str(body.reason, 200) || 'جرد من جهاز الطبيب';
        if (!Number.isFinite(quantity) || quantity < 0) throw new HttpError(400, 'الكمية مش صحيحة');
        const item = db.executeQueryOne<any>('SELECT current_quantity FROM inventory_items WHERE id = ?', [itemId]);
        if (!item) throw new HttpError(404, 'الصنف مش موجود');
        const now = new Date().toISOString();
        const delta = Math.round((quantity - Number(item.current_quantity)) * 100) / 100;
        db.executeTransaction(() => {
          db.executeUpdate('UPDATE inventory_items SET current_quantity = ?, updated_at = ? WHERE id = ?', [quantity, now, itemId]);
          db.executeUpdate(
            `INSERT INTO inventory_transactions (id, item_id, transaction_type, quantity_change, quantity_after, reason, reference_id, performed_by, created_at)
             VALUES (?, ?, 'Adjustment', ?, ?, ?, NULL, ?, ?)`,
            [crypto.randomUUID(), itemId, delta, quantity, reason, user.id, now]
          );
        });
        return this.send(res, 200, { id: itemId, quantity });
      }
      if (route === 'GET /v1/admin/invoices') {
        const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 50));
        const rows = db.executeQuery<any>(
          `SELECT i.id, i.invoice_number, i.total_amount, i.amount_paid, i.balance, i.status, i.created_at,
                  p.first_name, p.last_name
             FROM invoices i
             LEFT JOIN patients p ON p.id = i.patient_id
            ORDER BY i.created_at DESC
            LIMIT ?`,
          [limit]
        );
        return this.send(
          res,
          200,
          rows.map((row) => ({
            id: row.id,
            number: row.invoice_number,
            patientName: `${row.first_name || ''} ${row.last_name || ''}`.trim(),
            total: Number(row.total_amount),
            paid: Number(row.amount_paid),
            balance: Number(row.balance),
            status: row.status,
            createdAt: row.created_at,
          }))
        );
      }
      // A small read-only summary: what came in today and what is still due.
      const dayStart = new Date();
      dayStart.setHours(0, 0, 0, 0);
      const dayEnd = new Date(dayStart.getTime() + 86_400_000);
      const today = db.executeQueryOne<any>(
        `SELECT COUNT(*) AS invoices, COALESCE(SUM(total_amount), 0) AS charged, COALESCE(SUM(amount_paid), 0) AS paid
           FROM invoices WHERE created_at >= ? AND created_at < ? AND status != 'Cancelled'`,
        [dayStart.toISOString(), dayEnd.toISOString()]
      );
      const due = db.executeQueryOne<any>(
        "SELECT COALESCE(SUM(balance), 0) AS due FROM invoices WHERE status != 'Cancelled'"
      );
      const bookings = db.executeQueryOne<any>(
        'SELECT COUNT(*) AS n FROM appointments WHERE start_time >= ? AND start_time < ?',
        [dayStart.toISOString(), dayEnd.toISOString()]
      );
      return this.send(res, 200, {
        todayInvoices: Number(today?.invoices || 0),
        todayCharged: Number(today?.charged || 0),
        todayPaid: Number(today?.paid || 0),
        outstanding: Number(due?.due || 0),
        todayBookings: Number(bookings?.n || 0),
      });
    };
  }

  private materialDefaults() {
    return this.o.db
      .executeQuery<any>(
        `SELECT d.code, d.item_id, d.quantity, i.name, i.unit_of_measure
           FROM treatment_material_defaults d
           JOIN inventory_items i ON i.id = d.item_id
          ORDER BY d.code, i.name`
      )
      .map((row) => ({ code: row.code, itemId: row.item_id, name: row.name, unit: row.unit_of_measure, quantity: Number(row.quantity) }));
  }

  private userFrom(req: import('http').IncomingMessage, deviceId: string, roles: Role[]) {
    const sid = String(req.headers['x-session'] || '');
    if (!sid || this.sessions.get(sid) !== deviceId) throw new HttpError(401, 'login required');
    const user = this.o.auth.validateSession(sid);
    if (!user) {
      this.sessions.delete(sid);
      throw new HttpError(401, 'login required');
    }
    if (!roles.includes(user.role as Role)) {
      logger.warn('Gateway call denied', { role: user.role, userId: user.id });
      throw new HttpError(403, 'not allowed');
    }
    return user;
  }

  private async handle(req: import('http').IncomingMessage, res: import('http').ServerResponse) {
    try {
      const url = new URL(req.url || '/', 'https://gateway');
      const route = `${req.method} ${url.pathname}`;
      const apptId = /^\/v1\/appointments\/([A-Za-z0-9-]{1,64})(\/cancel)?$/.exec(url.pathname);
      const patientChart = /^\/v1\/patients\/([A-Za-z0-9-]{1,64})\/chart$/.exec(url.pathname);
      const patientNotes = /^\/v1\/patients\/([A-Za-z0-9-]{1,64})\/notes$/.exec(url.pathname);
      const visitClose = /^\/v1\/visits\/([A-Za-z0-9-]{1,64})\/close$/.exec(url.pathname);
      const apptVisit = /^\/v1\/appointments\/([A-Za-z0-9-]{1,64})\/visit$/.exec(url.pathname);
      const visitTreatments = /^\/v1\/visits\/([A-Za-z0-9-]{1,64})\/treatments$/.exec(url.pathname);
      const patientBilling = /^\/v1\/patients\/([A-Za-z0-9-]{1,64})\/billing$/.exec(url.pathname);

      if (route === 'POST /v1/pair') return this.send(res, 200, await this.pair(req));

      const deviceId = this.deviceFrom(req);

      if (route === 'POST /v1/login') return this.send(res, 200, await this.login(req, deviceId));
      if (route === 'POST /v1/logout') {
        this.sessions.delete(String(req.headers['x-session'] || ''));
        return this.send(res, 200, { ok: true });
      }
      // The clinic's own name and currency, so the second computer labels money the way the clinic does.
      if (route === 'GET /v1/clinic') {
        this.userFrom(req, deviceId, ALL);
        const s = this.settings.getSettings();
        return this.send(res, 200, { name: s.name, currencyCode: s.currencyCode, currencySymbol: s.currencySymbol });
      }
      if (route === 'GET /v1/patients/search') {
        this.userFrom(req, deviceId, ALL);
        return this.send(res, 200, this.searchPatients(url.searchParams.get('q') || ''));
      }
      if (route === 'GET /v1/dentists') {
        this.userFrom(req, deviceId, ALL);
        return this.send(
          res,
          200,
          this.o.db
            .executeQuery<any>("SELECT id, first_name, last_name FROM users WHERE role = 'Dentist' AND is_active = 1 ORDER BY first_name")
            .map((d) => ({ id: d.id, name: `${d.first_name} ${d.last_name}`.trim() }))
        );
      }
      if (route === 'GET /v1/appointments') {
        this.userFrom(req, deviceId, ALL);
        return this.send(res, 200, this.listAppointments(url.searchParams.get('from'), url.searchParams.get('to')));
      }
      if (req.method === 'GET' && apptId && !apptId[2]) {
        const user = this.userFrom(req, deviceId, ALL);
        return this.send(res, 200, this.appointmentDetail(apptId[1], CLINICAL.includes(user.role as Role)));
      }
      if (route === 'POST /v1/appointments') {
        const user = this.userFrom(req, deviceId, BOOKERS);
        return this.send(res, 201, this.book(await this.readJson(req), user.id));
      }
      // ---- the doctor's side: chart, visits and clinical notes (clinical roles only) ----
      if (req.method === 'GET' && patientChart) {
        this.userFrom(req, deviceId, CLINICAL);
        const record = this.chart.getChart(patientChart[1]);
        return this.send(res, 200, record ?? { patientId: patientChart[1], chart: null, revision: 0 });
      }
      if (req.method === 'PUT' && patientChart) {
        const user = this.userFrom(req, deviceId, CLINICAL);
        const body = await this.readJson(req);
        const revision = Number(body.expectedRevision);
        if (!Number.isInteger(revision) || revision < 0) throw new HttpError(400, 'expectedRevision required');
        try {
          return this.send(res, 200, this.chart.saveChart(patientChart[1], body.chart, revision, user.id));
        } catch (e) {
          const message = e instanceof Error ? e.message : '';
          // A chart someone else changed is a conflict the client must resolve, not a generic failure.
          if (/changed by someone else/i.test(message)) throw new HttpError(409, 'chart changed by someone else');
          throw e;
        }
      }
      if (route === 'POST /v1/visits') {
        const user = this.userFrom(req, deviceId, CLINICAL);
        const body = await this.readJson(req);
        const visit = this.visits.openVisit({
          appointmentId: body.appointmentId ? String(body.appointmentId).slice(0, 64) : undefined,
          patientId: body.patientId ? String(body.patientId).slice(0, 64) : undefined,
          dentistId: body.dentistId ? String(body.dentistId).slice(0, 64) : undefined,
          chiefComplaint: body.chiefComplaint ? String(body.chiefComplaint).slice(0, 500) : undefined,
          createdBy: user.id,
        });
        return this.send(res, 201, visit);
      }
      // Treatments recorded in the visit. Reception bills these same rows, so nothing is re-typed.
      // What each treatment type normally uses, so the doctor's form starts with the right
      // quantities and can change them for this visit. Configuration stays on the main computer.
      // Administrator screens on the second computer. They follow the account, not the machine:
      // an Administrator signed in here gets them, and nobody else does. Data stays on the host.
      const adminRoutes = this.adminRoutes(req, url, route, deviceId);
      if (adminRoutes) return await adminRoutes(res);

      if (route === 'GET /v1/treatment-defaults') {
        this.userFrom(req, deviceId, CLINICAL);
        return this.send(
          res,
          200,
          this.o.db
            .executeQuery<any>(
              `SELECT d.code, d.item_id, d.quantity, i.name, i.unit_of_measure
                 FROM treatment_material_defaults d
                 JOIN inventory_items i ON i.id = d.item_id
                ORDER BY d.code, i.name`
            )
            .map((row) => ({
              code: row.code,
              itemId: row.item_id,
              name: row.name,
              unit: row.unit_of_measure,
              quantity: Number(row.quantity),
            }))
        );
      }
      if (req.method === 'GET' && visitTreatments) {
        this.userFrom(req, deviceId, CLINICAL);
        return this.send(res, 200, this.treatmentRows(visitTreatments[1]));
      }
      if (req.method === 'POST' && visitTreatments) {
        const user = this.userFrom(req, deviceId, CLINICAL);
        const body = await this.readJson(req);
        const list = Array.isArray(body.treatments) ? body.treatments.slice(0, 20) : [];
        if (list.length === 0) throw new HttpError(400, 'treatments required');
        const requestId = this.str(body.requestId, 64) || null;
        const input = list.map((t: any) => ({
          code: this.str(t.code, 40, true),
          description: this.str(t.description, 200, true),
          estimatedCost: Math.max(0, Math.round(Number(t.estimatedCost) || 0)),
          toothNumber: t.toothNumber === undefined || t.toothNumber === null || t.toothNumber === '' ? undefined : Number(t.toothNumber),
          notes: this.str(t.notes, 500) || undefined,
          requestId: requestId ?? undefined,
          // The quantities this visit actually used: the form's defaults, adjusted by the doctor.
          materialsUsed: Array.isArray(t.materialsUsed)
            ? t.materialsUsed.slice(0, 20).map((m: any) => ({
                itemId: this.str(m?.itemId, 64, true),
                quantity: Math.round((Number(m?.quantity) || 0) * 100) / 100,
              })).filter((m: any) => m.quantity > 0)
            : undefined,
        }));
        if (requestId) {
          const seen = this.o.db.executeQueryOne<any>('SELECT id FROM treatments WHERE request_id = ?', [requestId]);
          // A retry with the same request id is the same treatment: answer with what is there.
          if (seen) return this.send(res, 200, this.treatmentRows(visitTreatments[1]));
        }
        try {
          this.treatments.addTreatmentsToVisit(visitTreatments[1], input as any, user.id);
        } catch (e) {
          const message = e instanceof Error ? e.message : '';
          // Two requests raced with the same id; the unique index refused the second one.
          if (requestId && /UNIQUE|constraint/i.test(message)) {
            return this.send(res, 200, this.treatmentRows(visitTreatments[1]));
          }
          throw e;
        }
        return this.send(res, 201, this.treatmentRows(visitTreatments[1]));
      }
      // Whether this booking already has a visit open, so a reloaded screen does not open a second one.
      if (req.method === 'GET' && apptVisit) {
        this.userFrom(req, deviceId, CLINICAL);
        return this.send(res, 200, this.visitFor(apptVisit[1]));
      }
      if (req.method === 'POST' && visitClose) {
        this.userFrom(req, deviceId, CLINICAL);
        const body = await this.readJson(req);
        return this.send(res, 200, this.visits.closeVisit(visitClose[1], { notes: body.notes ? String(body.notes).slice(0, 2000) : undefined }));
      }
      // Payment status as the doctor needs to see it: what was charged and what is still due.
      // Read only - there is no route here that takes, changes or reverses a payment.
      if (req.method === 'GET' && patientBilling) {
        this.userFrom(req, deviceId, CLINICAL);
        return this.send(res, 200, this.billingSummary(patientBilling[1]));
      }
      if (req.method === 'GET' && patientNotes) {
        this.userFrom(req, deviceId, CLINICAL);
        return this.send(res, 200, this.notes.getClinicalNotesByPatient(patientNotes[1]));
      }
      if (req.method === 'POST' && patientNotes) {
        const user = this.userFrom(req, deviceId, CLINICAL);
        const body = await this.readJson(req);
        const noteText = String(body.noteText || '').trim();
        if (!noteText) throw new HttpError(400, 'noteText required');
        const noteType = ['General', 'Treatment', 'Consultation'].includes(String(body.noteType)) ? String(body.noteType) : 'General';
        return this.send(res, 201, this.notes.createClinicalNote({ patientId: patientNotes[1], noteText: noteText.slice(0, 4000), noteType: noteType as any }, user.id));
      }
      if (req.method === 'POST' && apptId && apptId[2]) {
        this.userFrom(req, deviceId, BOOKERS);
        const body = await this.readJson(req);
        const reason = String(body.reason || '').trim().slice(0, 300);
        if (!reason) throw new HttpError(400, 'reason required');
        this.o.appointments.cancelAppointment(apptId[1], reason);
        return this.send(res, 200, { ok: true });
      }
      throw new HttpError(404, 'not found');
    } catch (e) {
      if (e instanceof HttpError) return this.send(res, e.status, { error: e.message });
      logger.error('Gateway error', { error: e });
      return this.send(res, 400, { error: e instanceof Error ? e.message : 'bad request' });
    }
  }

  // ---------- pairing and login ----------
  private async pair(req: import('http').IncomingMessage) {
    const body = await this.readJson(req);
    const p = this.pairing;
    if (!p || Date.now() > p.expiresAt) throw new HttpError(403, 'pairing is not open');
    p.attempts += 1;
    if (p.attempts > PAIRING_MAX_ATTEMPTS) {
      this.pairing = undefined;
      throw new HttpError(403, 'pairing is not open');
    }
    const nonce = String(body.nonce || '');
    const proof = String(body.proof || '');
    const name = String(body.deviceName || 'Computer 2').slice(0, 60);
    if (nonce.length < 16 || nonce.length > 128) throw new HttpError(400, 'bad request');
    // The proof covers the fingerprint the client SAW; the host checks it against its OWN certificate.
    if (!safeEq(proof, hmac(p.code, `pair|${nonce}|${this.fingerprint}`))) throw new HttpError(403, 'wrong code');
    const token = crypto.randomBytes(32).toString('base64url');
    this.o.db.executeUpdate('INSERT INTO paired_devices (id, name, token_hash, created_at) VALUES (?, ?, ?, ?)', [
      crypto.randomUUID(),
      name,
      sha256(token),
      new Date().toISOString(),
    ]);
    const hostProof = hmac(p.code, `host|${nonce}|${this.fingerprint}`);
    this.pairing = undefined; // one-time
    logger.info('Gateway device paired', { name });
    return { deviceToken: token, hostProof };
  }

  private async login(req: import('http').IncomingMessage, deviceId: string) {
    const lock = this.loginFailures.get(deviceId);
    if (lock && lock.lockedUntil > Date.now()) throw new HttpError(429, 'try again later');
    const body = await this.readJson(req);
    const r = await this.o.auth.authenticate(String(body.username || ''), String(body.password || ''));
    if (!r.success || !r.sessionId || !r.user) {
      const f = this.loginFailures.get(deviceId) || { count: 0, lockedUntil: 0 };
      f.count += 1;
      if (f.count >= LOGIN_MAX_FAILURES) {
        f.lockedUntil = Date.now() + LOGIN_LOCK_MS;
        f.count = 0;
      }
      this.loginFailures.set(deviceId, f);
      throw new HttpError(401, 'wrong username or password');
    }
    this.loginFailures.delete(deviceId);
    this.sessions.set(r.sessionId, deviceId);
    return { session: r.sessionId, role: r.user.role, name: `${r.user.firstName} ${r.user.lastName}`.trim() };
  }

  // ---------- projections: fixed shapes, nothing else leaves the host ----------
  /** Treatments in a visit, as figures and the tooth: no costs editing, no stock, no billing action. */
  private treatmentRows(visitId: string) {
    return this.treatments.getTreatmentsByVisit(visitId).map((t: any) => ({
      id: t.id,
      code: t.code,
      description: t.description,
      toothNumber: t.toothNumber ?? null,
      estimatedCost: Number(t.estimatedCost || 0),
      status: t.status,
      createdAt: t.createdAt,
    }));
  }

  /** The visit opened for a booking, if any. Fixed shape; no other visit fields leave the host. */
  private visitFor(appointmentId: string) {
    const v = this.visits.getVisitByAppointment(appointmentId);
    if (!v) return null;
    const iso = (d: any) => (d instanceof Date ? d.toISOString() : d ? String(d) : null);
    return {
      id: v.id,
      appointmentId: v.appointmentId || null,
      patientId: v.patientId,
      status: v.status,
      startedAt: iso(v.startedAt),
      closedAt: iso(v.closedAt),
      chiefComplaint: v.chiefComplaint || '',
      notes: v.notes || '',
    };
  }

  /** Invoices for a patient, as figures only: no line-item editing, no payment action. */
  private billingSummary(patientId: string) {
    const rows = this.o.db.executeQuery<any>(
      `SELECT id, invoice_number, total_amount, amount_paid, balance, status, created_at
       FROM invoices WHERE patient_id = ? ORDER BY created_at DESC`,
      [patientId]
    );
    return rows.map((r) => ({
      id: r.id,
      invoiceNumber: r.invoice_number,
      date: r.created_at,
      total: Number(r.total_amount || 0),
      paid: Number(r.amount_paid || 0),
      balance: Number(r.balance || 0),
      status: r.status,
    }));
  }

  private searchPatients(q: string) {
    const term = q.trim().slice(0, 60);
    if (term.length < 2) return [];
    return this.o.patients
      .searchPatients({ query: term, page: 1, pageSize: 15 })
      .map((p) => ({ id: p.id, fileNumber: p.fileNumber, displayName: `${p.firstName} ${p.lastName}`.trim(), phone: p.phone }));
  }

  private listAppointments(from: string | null, to: string | null) {
    const a = from ? new Date(from) : null;
    const b = to ? new Date(to) : null;
    if (!a || !b || isNaN(+a) || isNaN(+b) || b < a) throw new HttpError(400, 'bad range');
    if ((+b - +a) / 86_400_000 > MAX_RANGE_DAYS) throw new HttpError(400, 'range too long');
    return this.o.appointments.getAppointmentsByDateRange(a, b).map((x) => {
      const p = this.o.patients.getPatient(x.patientId);
      return {
        id: x.id,
        startTime: new Date(x.startTime).toISOString(),
        duration: x.duration,
        status: x.status,
        appointmentType: x.appointmentType,
        reason: x.notes || '',
        dentistName: x.dentistName || '',
        patient: p ? { id: p.id, displayName: `${p.firstName} ${p.lastName}`.trim(), phone: p.phone } : null,
      };
    });
  }

  /**
   * Booking details. The reason for the visit is what reception wrote when booking; it is not a
   * diagnosis. Diagnoses, chart, clinical notes and invoices are never part of this projection.
   * The medical lists (allergies, conditions, medications) go to the clinical roles only.
   */
  private appointmentDetail(id: string, clinical: boolean) {
    const x = this.o.appointments.getAppointment(id);
    if (!x) throw new HttpError(404, 'not found');
    const p = this.o.patients.getPatient(x.patientId);
    if (!p) throw new HttpError(404, 'not found');
    return {
      id: x.id,
      startTime: new Date(x.startTime).toISOString(),
      duration: x.duration,
      status: x.status,
      appointmentType: x.appointmentType,
      reason: x.notes || '',
      dentistName: x.dentistName || '',
      patient: {
        id: p.id,
        fileNumber: p.fileNumber,
        firstName: p.firstName,
        lastName: p.lastName,
        dateOfBirth: localDate(new Date(p.dateOfBirth)),
        phone: p.phone,
        address: p.address || '',
        emergencyContact: p.emergencyContact || null,
        ...(clinical ? { allergies: p.allergies, medicalConditions: p.medicalConditions, currentMedications: p.currentMedications } : {}),
      },
    };
  }

  private str(v: unknown, max: number, required = false): string {
    const s = typeof v === 'string' ? v.trim() : '';
    if (required && !s) throw new HttpError(400, 'missing field');
    return s.slice(0, max);
  }

  private book(b: any, userId: string) {
    const start = new Date(String(b.startTime || ''));
    const duration = Number(b.duration);
    if (isNaN(+start)) throw new HttpError(400, 'bad start time');
    if (!Number.isInteger(duration) || duration < 5 || duration > 480) throw new HttpError(400, 'bad duration');
    const dentist = this.o.db.executeQueryOne<any>("SELECT id FROM users WHERE id = ? AND role = 'Dentist' AND is_active = 1", [String(b.dentistId || '')]);
    if (!dentist) throw new HttpError(400, 'unknown dentist');

    let patientId = this.str(b.patientId, 64);
    if (!patientId) {
      const n = b.newPatient || {};
      const dob = new Date(`${this.str(n.dateOfBirth, 10, true)}T00:00:00`);
      if (isNaN(+dob)) throw new HttpError(400, 'bad date of birth');
      patientId = this.o.patients.createPatient({
        firstName: this.str(n.firstName, 60, true),
        lastName: this.str(n.lastName, 60, true),
        dateOfBirth: dob,
        phone: this.str(n.phone, 30, true),
        address: this.str(n.address, 200) || undefined,
      }).id;
    } else if (!this.o.patients.getPatient(patientId)) {
      throw new HttpError(400, 'unknown patient');
    }
    const appt = this.o.appointments.createAppointment(
      {
        patientId,
        dentistId: dentist.id,
        startTime: start,
        duration,
        appointmentType: this.str(b.appointmentType, 40, true),
        notes: this.str(b.reason, 300) || undefined,
      },
      userId
    );
    return { id: appt.id, patientId };
  }
}
