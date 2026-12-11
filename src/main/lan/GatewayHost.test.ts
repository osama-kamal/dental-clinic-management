import fs from 'fs';
import os from 'os';
import path from 'path';
import { DatabaseManager } from '../../database/DatabaseManager';
import { AuthService } from '../services/AuthService';
import { GatewayHost, localAddresses } from './GatewayHost';
import { GatewayClient } from './GatewayClient';

/** The main computer: off by default, remembered across restarts, and pairing needs it running. */
describe('the main computer serving the second one (sample data)', () => {
  let dir: string;
  let db: DatabaseManager;
  let host: GatewayHost;

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gwhost-'));
    db = new DatabaseManager(path.join(dir, 'h.db'));
    await db.initialize();
    const auth = new AuthService(db);
    await auth.createUser({ username: 'adm', password: 'password123', firstName: 'Admin', lastName: 'Sample', role: 'Administrator' } as any);
    host = new GatewayHost(db, path.join(dir, 'gateway'));
    // A port nobody else is likely to hold, so the test does not depend on the default one.
    db.executeUpdate('UPDATE gateway_settings SET port = ? WHERE id = 1', [49000 + Math.floor(Math.random() * 900)]);
  }, 60000);

  afterAll(async () => {
    await host.stop();
  });

  test('the schema owns the setting and the device table, and the gateway starts off', () => {
    const row: any = db.executeQueryOne<any>('SELECT enabled, port FROM gateway_settings WHERE id = 1');
    expect(row.enabled).toBe(0);
    const table: any = db.executeQueryOne<any>("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'paired_devices'");
    expect(table?.name).toBe('paired_devices');

    const status = host.status();
    expect(status.enabled).toBe(false);
    expect(status.running).toBe(false);
  });

  test('a computer on the network finds the main one without anyone typing an address', async () => {
    await host.setEnabled(true);
    const port = host.status().port;
    const client = new GatewayClient(path.join(dir, 'gw-client.json'));
    const found = await client.discover(1500);
    expect(found.some((answer) => answer.port === port)).toBe(true);
    const answer = found.find((item) => item.port === port)!;
    expect(answer.name).toBeTruthy();
    // leave the suite the way it found it: off
    await host.setEnabled(false);
  });

  test('pairing cannot be opened while the gateway is off', () => {
    expect(() => host.openPairing()).toThrow();
  });

  test('turning it on serves it and reports the address to type on the other computer', async () => {
    const status = await host.setEnabled(true);
    expect(status.running).toBe(true);
    expect(status.enabled).toBe(true);
    expect(status.port).toBeGreaterThan(0);
    expect(status.fingerprint).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
    expect(Array.isArray(status.addresses)).toBe(true);
    expect(localAddresses()).toEqual(status.addresses);

    // The setting is remembered, so the computer comes back the same way after a restart.
    const saved: any = db.executeQueryOne<any>('SELECT enabled, port FROM gateway_settings WHERE id = 1');
    expect(saved.enabled).toBe(1);
    expect(saved.port).toBe(status.port);
  });

  test('a code can be read out, and a device can be taken away again', async () => {
    const pairing = host.openPairing();
    expect(pairing.code).toMatch(/^\d{8}$/);
    expect(pairing.expiresAt).toBeGreaterThan(Date.now());

    db.executeUpdate('INSERT INTO paired_devices (id, name, token_hash, created_at) VALUES (?, ?, ?, ?)', [
      'dev-1',
      'جهاز الدكتور',
      'hash-1',
      new Date().toISOString(),
    ]);
    expect(host.status().deviceCount).toBe(1);

    host.revokeDevice('dev-1');
    const device: any = db.executeQueryOne<any>('SELECT revoked_at FROM paired_devices WHERE id = ?', ['dev-1']);
    expect(device.revoked_at).toBeTruthy();
    expect(host.status().deviceCount).toBe(0);
  });

  test('turning it off stops listening and keeps the setting off', async () => {
    const status = await host.setEnabled(false);
    expect(status.running).toBe(false);
    expect(status.enabled).toBe(false);
    const saved: any = db.executeQueryOne<any>('SELECT enabled FROM gateway_settings WHERE id = 1');
    expect(saved.enabled).toBe(0);
  });
});
