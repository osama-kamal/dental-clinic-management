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
};

export const DENIED_MESSAGE = 'غير مصرح لك بهذا الإجراء';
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
      let callArgs = args;
      if (verdict.user) {
        const fixed = guard.fixActor(channel, args, verdict.user);
        if (fixed.error) {
          logger.warn('IPC actor mismatch denied', { channel, userId: verdict.user.id });
          return { success: false, error: fixed.error };
        }
        callArgs = fixed.args;
      }
      const result = await fn(event, ...callArgs);
      if (channel === 'auth:login' && result?.success && result.data?.success && result.data.sessionId) {
        guard.bind(senderId, result.data.sessionId);
      } else if (channel === 'auth:validateSession' && result?.success && result.data && typeof args[0] === 'string') {
        guard.bind(senderId, args[0]);
      } else if (channel === 'auth:logout') {
        guard.unbind(senderId);
      }
      return result;
    });
  return { ...raw, handle } as T;
}
