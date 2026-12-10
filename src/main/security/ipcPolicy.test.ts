import fs from 'fs';
import os from 'os';
import path from 'path';

jest.mock('electron', () => ({ BrowserWindow: {}, dialog: {}, app: { getPath: () => os.tmpdir() } }));

import { DatabaseManager } from '../../database/DatabaseManager';
import { AuthService } from '../services/AuthService';
import { setupIpcHandlers } from '../ipc/ipcHandlers';
import { PUBLIC_CHANNELS, REQUIRED, DENIED_MESSAGE, LOGIN_REQUIRED_MESSAGE } from './ipcPolicy';

type Fn = (event: any, ...args: any[]) => Promise<any>;

describe('IPC session and role enforcement (real database, real handlers)', () => {
  let dir: string;
  let db: DatabaseManager;
  const handlers = new Map<string, Fn>();
  const call = (sender: number, channel: string, ...args: any[]) => {
    const fn = handlers.get(channel);
    if (!fn) throw new Error(`no handler ${channel}`);
    return fn({ sender: { id: sender } }, ...args);
  };
  const ADMIN = 1;
  const DENTIST = 2;
  const RECEPTION = 3;
  const ANON = 9;
  let ids: Record<string, string> = {};

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ipcpol-'));
    db = new DatabaseManager(path.join(dir, 'test.db'));
    await db.initialize();
    const auth = new AuthService(db);
    for (const [username, role] of [['adm', 'Administrator'], ['doc', 'Dentist'], ['rec', 'Receptionist']] as const) {
      const r = await auth.createUser({ username, password: 'password123', firstName: username, lastName: 'T', role } as any);
      ids[username] = (r as any).data.id;
    }
    setupIpcHandlers({ handle: (c: string, f: Fn) => handlers.set(c, f) } as any, db);
    expect((await call(ADMIN, 'auth:login', 'adm', 'password123')).data.success).toBe(true);
    expect((await call(DENTIST, 'auth:login', 'doc', 'password123')).data.success).toBe(true);
    expect((await call(RECEPTION, 'auth:login', 'rec', 'password123')).data.success).toBe(true);
  }, 60000);

  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('every policy entry names a channel that really exists', () => {
    for (const ch of [...Object.keys(REQUIRED), ...PUBLIC_CHANNELS]) expect(handlers.has(ch)).toBe(true);
  });

  test('without a login, every non-public channel is refused', async () => {
    for (const ch of handlers.keys()) {
      if (PUBLIC_CHANNELS.has(ch)) continue;
      const res = await call(ANON, ch);
      expect({ ch, ok: res.success, error: res.error }).toEqual({ ch, ok: false, error: LOGIN_REQUIRED_MESSAGE });
    }
  });

  test('receptionist and dentist are refused every admin-only channel; admin is let through', async () => {
    for (const ch of Object.keys(REQUIRED)) {
      for (const sender of [RECEPTION, DENTIST]) {
        const res = await call(sender, ch);
        const role = sender === RECEPTION ? 'Receptionist' : 'Dentist';
        // billing:updateInvoice / applyDiscount belong to invoices:update, which the receptionist holds.
        const holds = role === 'Receptionist' && ['billing:updateInvoice', 'billing:applyDiscount'].includes(ch);
        if (holds) expect(res.error).not.toBe(DENIED_MESSAGE);
        else expect({ ch, role, error: res.error }).toEqual({ ch, role, error: DENIED_MESSAGE });
      }
      const admin = await call(ADMIN, ch === 'backup:export' || ch === 'backup:restore' ? 'app:health' : ch);
      expect(admin.error).not.toBe(DENIED_MESSAGE);
      expect(admin.error).not.toBe(LOGIN_REQUIRED_MESSAGE);
    }
  });

  test('receptionist keeps booking: appointments search is allowed', async () => {
    const res = await call(RECEPTION, 'appointments:search', {});
    expect(res.error).not.toBe(LOGIN_REQUIRED_MESSAGE);
    expect(res.error).not.toBe(DENIED_MESSAGE);
  });

  test('the actor is the session user, whatever the renderer sends', async () => {
    // a receptionist cannot reset someone else's password, even naming the admin as the actor
    const denied = await call(RECEPTION, 'auth:resetPassword', ids.adm, 'newpassword123', ids.adm);
    expect(denied.error).toBe(DENIED_MESSAGE);
    // a receptionist cannot change another user's password with the old one
    const other = await call(RECEPTION, 'auth:changePassword', ids.adm, 'password123', 'newpassword123');
    expect(other.error).toBe(DENIED_MESSAGE);
    // admin naming a different actor id is audited as the session user
    const spy = jest.spyOn(AuthService.prototype, 'resetPassword');
    await call(ADMIN, 'auth:resetPassword', ids.rec, 'password123', ids.doc);
    expect(spy.mock.calls[0][2]).toBe(ids.adm);
    spy.mockRestore();
  });

  test('a logged-out window loses access', async () => {
    const sessionId = (await call(9, 'auth:login', 'rec', 'password123')).data.sessionId;
    expect((await call(9, 'appointments:search', {})).error).not.toBe(LOGIN_REQUIRED_MESSAGE);
    await call(9, 'auth:logout', sessionId);
    expect((await call(9, 'appointments:search', {})).error).toBe(LOGIN_REQUIRED_MESSAGE);
  });

  test('first-run setup works only on an empty database', async () => {
    expect((await call(ANON, 'auth:needsSetup')).data).toBe(false);
    const res = await call(ANON, 'auth:setupAdmin', { username: 'evil', password: 'password123', firstName: 'x', lastName: 'y' });
    expect(res.success).toBe(false);
    const empty = new DatabaseManager(path.join(dir, 'empty.db'));
    await empty.initialize();
    const a = new AuthService(empty);
    expect(a.needsSetup()).toBe(true);
    expect((await a.setupFirstAdmin({ username: 'owner', password: 'short', firstName: 'O', lastName: 'K' })).success).toBe(false);
    expect((await a.setupFirstAdmin({ username: 'owner', password: 'longenough1', firstName: 'O', lastName: 'K' })).success).toBe(true);
    expect(a.needsSetup()).toBe(false);
    expect((await a.setupFirstAdmin({ username: 'second', password: 'longenough1', firstName: 'O', lastName: 'K' })).success).toBe(false);
  });
});
