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
  deviceCount: number;
}

const DEFAULT_PORT = 47821;

export class GatewayHost {
  private gateway: BookingGateway | null = null;
  private boundPort = 0;

  constructor(private db: DatabaseManager, private certDir: string) {}

  settings(): { enabled: boolean; port: number } {
    const row = this.db.executeQueryOne<any>('SELECT enabled, port FROM gateway_settings WHERE id = 1');
    if (!row) {
      this.db.executeUpdate('INSERT OR IGNORE INTO gateway_settings (id, enabled, port) VALUES (1, 0, ?)', [DEFAULT_PORT]);
      return { enabled: false, port: DEFAULT_PORT };
    }
    return { enabled: Number(row.enabled) === 1, port: Number(row.port) || DEFAULT_PORT };
  }

  private saveSettings(enabled: boolean, port: number): void {
    this.db.executeUpdate('INSERT INTO gateway_settings (id, enabled, port) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET enabled = excluded.enabled, port = excluded.port', [
      enabled ? 1 : 0,
      port,
    ]);
  }

  status(): GatewayStatus {
    const { enabled, port } = this.settings();
    return {
      enabled,
      running: !!this.gateway,
      port: this.boundPort || port,
      fingerprint: this.gateway?.fingerprint || '',
      addresses: localAddresses(),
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
    logger.info('Gateway started', { port: bound });
    return this.status();
  }

  async stop(): Promise<GatewayStatus> {
    if (this.gateway) {
      await this.gateway.stop();
      this.gateway = null;
      this.boundPort = 0;
      logger.info('Gateway stopped');
    }
    return this.status();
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
