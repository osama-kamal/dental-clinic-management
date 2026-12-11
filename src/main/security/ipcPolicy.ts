import { AuthService } from '../services/AuthService';
import { User } from '../../shared/types';
import { hasPermission } from '../middleware/authMiddleware';
import { logger } from '../utils/logger';

/**
 * Who may call which IPC channel. Enforced in the main process, not in the UI.
 *
 * - PUBLIC channels work before login.
 * - A channel listed in REQUIRED needs a valid session whose role holds that permission in
 *   ROLE_PERMISSIONS (the written policy), or the Administrator-only marker.
 * - Every other channel needs a valid session (any role). The completeness test makes every new
 *   channel be classified here on purpose, so a new feature cannot ship unguarded by accident.
 */
export const ADMIN_ONLY = 'admin:only';

export const PUBLIC_CHANNELS = new Set<string>([
  'app:health',
  'db:health',
  'auth:login',
  'auth:logout',
  'auth:validateSession',
  'auth:needsSetup',
  'auth:setupAdmin',
  // The second computer. These are the app talking to the main computer over the gateway, not the
  // local database: there is no local session to check here, so each one is judged by the gateway
  // session it holds. Everything except pairing, status, sign-in and sign-out needs that session.
  'gatewayClient:status',
  'gatewayClient:pair',
  'gatewayClient:login',
  'gatewayClient:logout',
  'gatewayClient:unpair',
  'gatewayClient:appointments',
  'gatewayClient:appointment',
  'gatewayClient:appointmentVisit',
  'gatewayClient:patients',
  'gatewayClient:clinic',
  'gatewayClient:chart',
  'gatewayClient:chartSave',
  'gatewayClient:visitOpen',
  'gatewayClient:visitClose',
  'gatewayClient:visitTreatments',
  'gatewayClient:treatmentDefaults',
  'gatewayClient:discover',
  // Administrator work on the second computer: the gateway checks the session's role, so these
  // are judged the same way as every other client channel.
  'gatewayClient:adminSettings',
  'gatewayClient:adminSaveSettings',
  'gatewayClient:adminMaterials',
  'gatewayClient:adminSaveMaterial',
  'gatewayClient:adminDeleteMaterial',
  'gatewayClient:adminInventory',
  'gatewayClient:adminAdjustInventory',
  'gatewayClient:adminInvoices',
  'gatewayClient:adminReports',
  'gatewayClient:treatmentRecord',
  'gatewayClient:notes',
  'gatewayClient:noteCreate',
  'gatewayClient:billing',
]);

export const REQUIRED: Record<string, string> = {
  // staff accounts
  'auth:createUser': 'users:create',
  'auth:listUsers': 'users:read',
  'auth:resetPassword': 'users:update',
  'auth:setUserActive': 'users:update',
  // backups and restore
  'backup:status': ADMIN_ONLY,
  'backup:run': ADMIN_ONLY,
  'backup:list': ADMIN_ONLY,
  'backup:export': ADMIN_ONLY,
  'backup:restore': ADMIN_ONLY,
  // clinic identity, currency, tax
  'settings:update': ADMIN_ONLY,
  // stock, costs and supplier spend
  'inventory:createItem': 'inventory:create',
  'inventory:getItem': 'inventory:read',
  'inventory:updateItem': 'inventory:update',
  'inventory:adjustQuantity': 'inventory:update',
  'inventory:getLowStock': 'inventory:read',
  'inventory:getTransactionHistory': 'inventory:read',
  'inventory:search': 'inventory:read',
  // What a treatment type normally uses: configuration, administrator only.
  'inventory:listTreatmentDefaults': 'inventory:read',
  'inventory:setTreatmentDefault': 'inventory:update',
  'inventory:deleteTreatmentDefault': 'inventory:update',
  'reports:inventory': 'inventory:read',
  'purchases:record': 'inventory:update',
  'purchases:list': 'inventory:read',
  'purchases:suppliers': 'inventory:read',
  'purchases:summary': 'inventory:read',
  // destructive patient operations
  'patients:delete': 'patients:delete',
  'patients:merge': 'patients:delete',
  // invoice changes
  'billing:updateInvoice': 'invoices:update',
  'billing:applyDiscount': 'invoices:update',
  'billing:cancelInvoice': 'invoices:delete',
  'billing:reversePayment': 'invoices:delete',
  // a read-only list of treatments that sit on more than one invoice in an old database
  'billing:duplicateTreatmentLinks': ADMIN_ONLY,
  // serving the second computer: pairing and device control stay with the administrator
  'gateway:status': ADMIN_ONLY,
  'gateway:setEnabled': ADMIN_ONLY,
  'gateway:openPairing': ADMIN_ONLY,
  'gateway:setAutoStart': ADMIN_ONLY,
  'gateway:listDevices': ADMIN_ONLY,
  'gateway:revokeDevice': ADMIN_ONLY,
};

export const DENIED_MESSAGE = 'غير مصرح لك بهذا الإجراء';

/**
 * What a role may do, listed explicitly. A role that appears here may use only the channels
 * listed (a trailing ":*" allows a whole family); everything else, including any channel added
 * later, is refused. That keeps a new feature closed to the role until someone adds it here on
 * purpose.
 *
 * Reception books appointments, takes the patient's intake details and collects payment on the
 * invoice. The clinical record, analytics, the invoice audit trail and invoice changes beyond
 * taking a payment stay closed to it by default.
 */
export const ROLE_ALLOW: Record<string, string[]> = {
  Receptionist: [
    // the shell itself
    'app:health',
    'db:health',
    'settings:get',
    // registration and intake
    'patients:search',
    'patients:get',
    'patients:create',
    'patients:update',
    'patients:importPreview',
    'patients:importCommit',
    // the diary and the follow-up list
    'appointments:search',
    'appointments:get',
    'appointments:getByDateRange',
    'appointments:getCallList',
    'appointments:create',
    'appointments:update',
    'appointments:setStatus',
    'appointments:cancel',
    'appointments:generateReminders',
    'followUps:listDueRecalls',
    'followUps:listWaiting',
    'followUps:addWaiting',
    'followUps:setWaitingStatus',
    'followUps:createRecall',
    'followUps:setRecallStatus',
    // billing a visit: the invoice, and the two read-only projections it fills from
    // (visits and treatments cut down to what an invoice line needs, never the clinical record)
    'billing:searchInvoices',
    'billing:getInvoice',
    'billing:visitsForPatient',
    'billing:treatmentsForVisit',
    'billing:createInvoice',
    'billing:recordPayment',
    'billing:paymentByRequest',
    'billing:generatePDF',
    // own password
    'auth:changePassword',
  ],
};

/** True when `channel` is `pattern`, or is inside `pattern`'s family when it ends with ":*". */
export function channelMatches(pattern: string, channel: string): boolean {
  if (pattern === channel) return true;
  return pattern.endsWith(':*') && channel.startsWith(pattern.slice(0, -1));
}

/** Whether a role with an explicit allow list may use the channel. Roles without a list are not restricted here. */
export function roleAllows(role: string, channel: string): boolean {
  const allow = ROLE_ALLOW[role];
  if (!allow) return true;
  return allow.some((pattern) => channelMatches(pattern, channel));
}

/**
 * The tax rate an invoice is created with. The front desk collects what the clinic charges, so it
 * does not set the rate on a new invoice; the clinic's own setting is used instead. Other roles
 * keep the rate they pass.
 */
export function effectiveTaxRate(role: string, requested: number, clinicRatePercent: number): number {
  if (role === 'Receptionist') {
    const percent = Number(clinicRatePercent);
    return Number.isFinite(percent) ? percent / 100 : 0;
  }
  return requested;
}

/**
 * Clinical fields on a patient record. Reception takes the minimum intake (name, address, date of
 * birth, reason for the visit) and collects payment, so it neither reads nor writes these.
 * Whether the front desk should see allergies at intake is still an open question with the clinic;
 * until it is answered the default is no.
 */
export const CLINICAL_PATIENT_FIELDS = [
  'allergies',
  'medicalConditions',
  'currentMedications',
  'medications',
  'medicalHistory',
] as const;

/** Patient channels whose payload and response carry clinical fields, per role. */
export const CLINICAL_PATIENT_CHANNELS: Record<string, string[]> = {
  Receptionist: ['patients:create', 'patients:update', 'patients:get', 'patients:search'],
};

function stripClinical<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => stripClinical(item)) as unknown as T;
  if (value && typeof value === 'object') {
    const copy: any = { ...(value as any) };
    for (const field of CLINICAL_PATIENT_FIELDS) delete copy[field];
    return copy as T;
  }
  return value;
}

/**
 * Drops clinical fields from what a role may send. patients:update only writes the fields it is
 * given, so a reception edit of a phone number leaves the dentist's clinical notes untouched.
 */
export function scopeForRole(role: string, channel: string, args: any[]): any[] {
  if (!(CLINICAL_PATIENT_CHANNELS[role] ?? []).includes(channel)) return args;
  return args.map((arg) => stripClinical(arg));
}

/** Drops clinical fields from what a role gets back. */
export function scopeResultForRole(role: string, channel: string, result: any): any {
  if (!(CLINICAL_PATIENT_CHANNELS[role] ?? []).includes(channel)) return result;
  if (result && typeof result === 'object' && 'data' in result) {
    return { ...result, data: stripClinical(result.data) };
  }
  return result;
}

export const LOGIN_REQUIRED_MESSAGE = 'يجب تسجيل الدخول أولا';

export interface CallerLike {
  /** Stable id of the window that made the call (webContents.id). */
  senderId: number;
}

export type GuardResult =
  | { allowed: true; user: User | null }
  | { allowed: false; error: string };

/**
 * Binds a login to the window that made it, so a call is judged by the session the main process
 * issued to that window, never by an id or role the renderer says about itself.
 */
export class IpcGuard {
  private bound = new Map<number, string>();

  constructor(private auth: AuthService) {}

  bind(senderId: number, sessionId: string): void {
    this.bound.set(senderId, sessionId);
  }

  unbind(senderId: number): void {
    this.bound.delete(senderId);
  }

  check(senderId: number, channel: string): GuardResult {
    if (PUBLIC_CHANNELS.has(channel)) return { allowed: true, user: null };
    const sessionId = this.bound.get(senderId);
    const user = sessionId ? this.auth.validateSession(sessionId) : null;
    if (!user) {
      if (sessionId) this.bound.delete(senderId);
      return { allowed: false, error: LOGIN_REQUIRED_MESSAGE };
    }
    if (!roleAllows(user.role, channel)) return this.deny(user, channel);
    const need = REQUIRED[channel];
    if (need === ADMIN_ONLY && user.role !== 'Administrator') return this.deny(user, channel);
    if (need && need !== ADMIN_ONLY && !hasPermission(user, need)) return this.deny(user, channel);
    return { allowed: true, user };
  }

  private deny(user: User, channel: string): GuardResult {
    logger.warn('IPC call denied', { channel, userId: user.id, role: user.role });
    return { allowed: false, error: DENIED_MESSAGE };
  }

  /**
   * The acting user is the session's user. Channels that take an actor or "my user id" from the
   * renderer get it overwritten here, so nobody can act as someone else.
   */
  fixActor(channel: string, args: any[], user: User): { args: any[]; error?: string } {
    const a = [...args];
    switch (channel) {
      case 'auth:createUser':
        a[1] = user.id;
        break;
      case 'auth:resetPassword':
      case 'auth:setUserActive':
        a[2] = user.id;
        break;
      case 'auth:changePassword':
        if (a[0] !== user.id && user.role !== 'Administrator') return { args: a, error: DENIED_MESSAGE };
        break;
      case 'billing:updateInvoice':
      case 'billing:cancelInvoice':
      case 'billing:applyDiscount':
        a[a.length - 1] = user.id;
        break;
      case 'billing:reversePayment':
        a[4] = user.id;
        break;
      case 'billing:recordPayment':
        a[2] = user.id;
        break;
      case 'billing:createInvoice':
        a[1] = user.id;
        break;
      case 'appointments:create':
        // The desk books for the patient; who booked is the session's user, not a renderer value.
        a[1] = user.id;
        break;
      default:
        break;
    }
    return { args: a };
  }
}

type Handler = (event: any, ...args: any[]) => any;

/** Wraps an ipcMain-like object so every handler registered through it goes through the guard. */
export function createGuardedIpc<T extends { handle: (channel: string, fn: Handler) => any }>(
  raw: T,
  guard: IpcGuard
): T {
  const handle = (channel: string, fn: Handler) =>
    raw.handle(channel, async (event: any, ...args: any[]) => {
      const senderId: number = event?.sender?.id ?? -1;
      const verdict = guard.check(senderId, channel);
      if (!verdict.allowed) return { success: false, error: verdict.error };
      // Handlers that need to know who is calling (without trusting the renderer) read this.
      if (verdict.user) (event as any).actingRole = verdict.user.role;
      let callArgs = args;
      if (verdict.user) {
        const fixed = guard.fixActor(channel, args, verdict.user);
        if (fixed.error) {
          logger.warn('IPC actor mismatch denied', { channel, userId: verdict.user.id });
          return { success: false, error: fixed.error };
        }
        callArgs = fixed.args;
        callArgs = scopeForRole(verdict.user.role, channel, callArgs);
      }
      const result = await fn(event, ...callArgs);
      if (channel === 'auth:login' && result?.success && result.data?.success && result.data.sessionId) {
        guard.bind(senderId, result.data.sessionId);
      } else if (channel === 'auth:validateSession' && result?.success && result.data && typeof args[0] === 'string') {
        guard.bind(senderId, args[0]);
      } else if (channel === 'auth:logout') {
        guard.unbind(senderId);
      }
      return verdict.user ? scopeResultForRole(verdict.user.role, channel, result) : result;
    });
  return { ...raw, handle } as T;
}
