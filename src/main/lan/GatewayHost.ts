import dgram from 'dgram';
import os from 'os';
import { DatabaseManager } from '../../database/DatabaseManager';
import { AuthService } from '../services/AuthService';
import { AppointmentService } from '../services/AppointmentService';
import { PatientService } from '../services/PatientService';
import { DentalChartService } from '../services/DentalChartService';
import { VisitService } from '../services/VisitService';
import { ClinicalNotesService } from '../services/ClinicalNotesService';
import { BillingService } from '../services/BillingService';
import { BookingGateway } from './BookingGateway';
import { logger } from '../utils/logger';

/**
 * The main computer: owns the only database and serves the gateway on the clinic network.
 *
 * It is off until an Administrator turns it on, and the setting is remembered in the database, so a
 * computer that is restarted comes back the way it was left. Nothing else in the app opens a port.
 */

export interface GatewayStatus {
  /** Whether the gateway should run on this computer (the saved setting). */
  enabled: boolean;
  running: boolean;
  port: number;
  fingerprint: string;
  /** Addresses the second computer can type in, this machine's own network addresses. */
  addresses: string[];
  /** Whether the app starts with Windows on this computer. */
  autoStart: boolean;
  deviceCount: number;
}

const DEFAULT_PORT = 47821;

/** The port the second computer asks on to find the main one without anyone typing an address. */
export const DISCOVERY_PORT = 47823;
export const DISCOVERY_PROBE = 'DCM-DISCOVER-1';

export class GatewayHost {
  private gateway: BookingGateway | null = null;
  private boundPort = 0;
  private discovery: dgram.Socket | null = null;

  constructor(private db: DatabaseManager, private certDir: string) {}

  settings(): { enabled: boolean; port: number; autoStart: boolean } {
    const row = this.db.executeQueryOne<any>('SELECT enabled, port, auto_start FROM gateway_settings WHERE id = 1');
    if (!row) {
      this.db.executeUpdate('INSERT OR IGNORE INTO gateway_settings (id, enabled, port) VALUES (1, 0, ?)', [DEFAULT_PORT]);
      return { enabled: false, port: DEFAULT_PORT, autoStart: false };
    }
    return {
      enabled: Number(row.enabled) === 1,
      port: Number(row.port) || DEFAULT_PORT,
      autoStart: Number(row.auto_start) === 1,
    };
  }

  /** Whether this computer should start the app with Windows (applied by the main process). */
  setAutoStart(enabled: boolean): { autoStart: boolean } {
    const { enabled: gatewayEnabled, port } = this.settings();
    this.db.executeUpdate(
      'INSERT INTO gateway_settings (id, enabled, port, auto_start) VALUES (1, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET auto_start = excluded.auto_start',
      [gatewayEnabled ? 1 : 0, port, enabled ? 1 : 0]
    );
    return { autoStart: enabled };
  }

  private saveSettings(enabled: boolean, port: number): void {
    this.db.executeUpdate('INSERT INTO gateway_settings (id, enabled, port) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET enabled = excluded.enabled, port = excluded.port', [
      enabled ? 1 : 0,
      port,
    ]);
  }

  status(): GatewayStatus {
    const { enabled, port, autoStart } = this.settings();
    return {
      enabled,
      running: !!this.gateway,
      port: this.boundPort || port,
      fingerprint: this.gateway?.fingerprint || '',
      addresses: localAddresses(),
      autoStart,
      deviceCount: this.gateway ? this.gateway.listDevices().filter((d: any) => !d.revokedAt).length : this.countDevices(),
    };
  }

  private countDevices(): number {
    try {
      return this.db.executeQuery<any>('SELECT id FROM paired_devices WHERE revoked_at IS NULL').length;
    } catch {
      return 0;
    }
  }

  async start(): Promise<GatewayStatus> {
    if (this.gateway) return this.status();
    const { port } = this.settings();
    const auth = new AuthService(this.db);
    const appointments = new AppointmentService(this.db);
    const gateway = new BookingGateway({
      db: this.db,
      auth,
      appointments,
      patients: new PatientService(this.db),
      chart: new DentalChartService(this.db),
      visits: new VisitService(this.db, appointments),
      notes: new ClinicalNotesService(this.db),
      billing: new BillingService(this.db),
      certDir: this.certDir,
    });

    // The address the second computer reaches. A busy port falls back to one the system picks, and
    // that port is what the screen shows, so nobody has to guess.
    let bound = 0;
    try {
      bound = await gateway.start(port, '0.0.0.0');
    } catch (error) {
      logger.warn('Gateway port busy, letting the system choose', { port, error });
      bound = await gateway.start(0, '0.0.0.0');
    }
    this.gateway = gateway;
    this.boundPort = bound;
    if (bound !== port) this.saveSettings(this.settings().enabled, bound);
    this.startDiscovery();
    logger.info('Gateway started', { port: bound });
    return this.status();
  }

  async stop(): Promise<GatewayStatus> {
    this.stopDiscovery();
    if (this.gateway) {
      await this.gateway.stop();
      this.gateway = null;
      this.boundPort = 0;
      logger.info('Gateway stopped');
    }
    return this.status();
  }

  /**
   * Answer a computer on the same network that is looking for the main one, so pairing starts from
   * the code alone instead of someone reading an address off the other screen.
   */
  private startDiscovery(): void {
    if (this.discovery) return;
    try {
      const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      socket.on('message', (message, remote) => {
        if (message.toString('utf8').trim() !== DISCOVERY_PROBE) return;
        const clinic = this.db.executeQueryOne<any>("SELECT name FROM clinic_settings WHERE id = 'clinic'");
        const answer = JSON.stringify({
          name: clinic?.name || 'عيادة',
          port: this.boundPort,
          fingerprint: this.gateway?.fingerprint || '',
        });
        socket.send(Buffer.from(answer, 'utf8'), remote.port, remote.address);
      });
      socket.on('error', (error) => logger.warn('Discovery socket error', { error }));
      socket.bind(DISCOVERY_PORT, () => {
        try {
          socket.setBroadcast(true);
        } catch {
          // a network without broadcast still works when the address is typed by hand
        }
      });
      this.discovery = socket;
    } catch (error) {
      logger.warn('Could not start discovery', { error });
    }
  }

  private stopDiscovery(): void {
    if (!this.discovery) return;
    try {
      this.discovery.close();
    } catch {
      // closing twice is harmless
    }
    this.discovery = null;
  }

  async setEnabled(enabled: boolean): Promise<GatewayStatus> {
    const { port } = this.settings();
    this.saveSettings(enabled, port);
    if (enabled) return this.start();
    return this.stop();
  }

  openPairing(): { code: string; expiresAt: number } {
    if (!this.gateway) throw new Error('الربط مش شغّال على الجهاز ده');
    return this.gateway.openPairing();
  }

  listDevices(): any[] {
    if (!this.gateway) return this.db.executeQuery<any>('SELECT id, name, created_at AS createdAt, revoked_at AS revokedAt FROM paired_devices ORDER BY created_at');
    return this.gateway.listDevices();
  }

  revokeDevice(id: string): void {
    if (!this.gateway) throw new Error('الربط مش شغّال على الجهاز ده');
    this.gateway.revokeDevice(String(id));
  }
}

/** This machine's IPv4 addresses on the clinic network, the ones the other computer can type. */
export function localAddresses(): string[] {
  const out: string[] = [];
  const interfaces = os.networkInterfaces();
  for (const list of Object.values(interfaces)) {
    for (const entry of list || []) {
      if (entry.family === 'IPv4' && !entry.internal) out.push(entry.address);
    }
  }
  return out;
}
