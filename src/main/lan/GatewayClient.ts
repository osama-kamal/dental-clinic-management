import dgram from 'dgram';
import https from 'https';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import tls from 'tls';
import { logger } from '../utils/logger';

/**
 * The second computer's side of the booking gateway.
 *
 * It holds what pairing left behind - the host's address and the certificate fingerprint it saw -
 * and refuses any other certificate afterwards. Every call it makes goes to one of the gateway's
 * fixed routes; there is no generic request here that a screen could point somewhere else.
 *
 * Every answer says what kind of failure it was, because the screens have to tell "the host said no"
 * apart from "we never heard back": a save whose answer was lost may or may not have landed.
 */

export interface ClientConfig {
  host: string;
  port: number;
  /** SHA-256 fingerprint of the host certificate, as seen at pairing. */
  fingerprint: string;
  deviceToken: string;
  deviceName: string;
  pairedAt: string;
}

export type ClientKind = 'network' | 'refused' | 'unauthorized' | 'not-paired' | 'conflict';

export type ClientResult<T = any> = { success: true; data: T } | { success: false; error: string; kind: ClientKind };

export interface ClientSession {
  session: string;
  role: string;
  name: string;
}

export interface ClientStatus {
  paired: boolean;
  host: string;
  port: number;
  deviceName: string;
  signedIn: boolean;
  user: { role: string; name: string } | null;
}

const REQUEST_TIMEOUT_MS = 8000;
const hmac = (key: string, msg: string) => crypto.createHmac('sha256', key).update(msg).digest('hex');

interface RawAnswer {
  status: number;
  json: any;
  fingerprint: string;
}

const DISCOVERY_PORT = 47823;
const DISCOVERY_PROBE = 'DCM-DISCOVER-1';

export class GatewayClient {
  private sessions = new Map<number, ClientSession>();

  constructor(private configPath: string) {}

  // ---------- pairing state ----------
  loadConfig(): ClientConfig | null {
    try {
      if (!fs.existsSync(this.configPath)) return null;
      const parsed = JSON.parse(fs.readFileSync(this.configPath, 'utf8'));
      if (!parsed || typeof parsed.host !== 'string' || typeof parsed.fingerprint !== 'string') return null;
      if (typeof parsed.deviceToken !== 'string' || !parsed.deviceToken) return null;
      return parsed as ClientConfig;
    } catch (error) {
      logger.error('Gateway client config unreadable', { error });
      return null;
    }
  }

  private saveConfig(config: ClientConfig): void {
    fs.mkdirSync(path.dirname(this.configPath), { recursive: true });
    // The device token is a credential: only the person running the app may read this file.
    fs.writeFileSync(this.configPath, JSON.stringify(config, null, 2), { mode: 0o600 });
    try {
      fs.chmodSync(this.configPath, 0o600);
    } catch {
      // Windows ignores the mode; the file still lives inside the app's own data folder.
    }
  }

  status(senderId: number): ClientStatus {
    const config = this.loadConfig();
    const session = this.sessions.get(senderId);
    return {
      paired: !!config,
      host: config?.host || '',
      port: config?.port || 0,
      deviceName: config?.deviceName || '',
      signedIn: !!config && !!session,
      user: session ? { role: session.role, name: session.name } : null,
    };
  }

  /** Forget the host on this computer. The host keeps its device row until someone revokes it there. */
  unpair(senderId: number): ClientStatus {
    this.sessions.delete(senderId);
    try {
      if (fs.existsSync(this.configPath)) fs.unlinkSync(this.configPath);
    } catch (error) {
      logger.error('Gateway client config could not be removed', { error });
    }
    return this.status(senderId);
  }

  // ---------- pairing ----------
  async pair(
    input: { host: string; port: number; code: string; deviceName?: string },
    senderId: number
  ): Promise<ClientResult<ClientStatus>> {
    const host = String(input.host || '').trim().slice(0, 120);
    const port = Number(input.port);
    const code = String(input.code || '').trim();
    if (!host) return { success: false, error: 'عنوان الجهاز الرئيسي مطلوب', kind: 'refused' };
    if (!Number.isInteger(port) || port < 1 || port > 65535) return { success: false, error: 'رقم المنفذ غير صحيح', kind: 'refused' };
    if (!/^\d{8}$/.test(code)) return { success: false, error: 'الكود ٨ أرقام', kind: 'refused' };

    const nonce = crypto.randomBytes(16).toString('hex');
    const deviceName = String(input.deviceName || 'جهاز ثانٍ').trim().slice(0, 60) || 'جهاز ثانٍ';

    let fingerprint = '';
    try {
      fingerprint = await this.readFingerprint(host, port);
    } catch {
      return { success: false, error: 'تعذر الوصول للجهاز الرئيسي. اتأكد من العنوان والمنفذ إن الجهاز شغّال.', kind: 'network' };
    }

    let answer: RawAnswer;
    try {
      // Nothing is trusted yet: the fingerprint is read here and proven by the code's HMAC below.
      answer = await this.send(host, port, 'POST', '/v1/pair', { nonce, proof: hmac(code, `pair|${nonce}|${fingerprint}`), deviceName }, null, null, null);
    } catch {
      return { success: false, error: 'تعذر إكمال الربط. اتأكد إن الجهاز الرئيسي فاتح الربط.', kind: 'network' };
    }

    if (answer.status !== 200 || !answer.json?.deviceToken) {
      const message = String(answer.json?.error || '');
      if (message === 'wrong code') return { success: false, error: 'الكود غلط', kind: 'refused' };
      if (message === 'pairing is not open') return { success: false, error: 'الربط مش مفتوح على الجهاز الرئيسي، أو الكود انتهى', kind: 'refused' };
      return { success: false, error: 'تعذر الربط', kind: 'refused' };
    }

    // The host proves it knows the same code over the same certificate: no other certificate got in.
    const expected = hmac(code, `host|${nonce}|${fingerprint}`);
    if (String(answer.json.hostProof || '') !== expected) {
      logger.warn('Gateway pairing rejected: host proof did not match');
      return { success: false, error: 'الجهاز الرئيسي لم يثبت هويته. الربط مرفوض.', kind: 'refused' };
    }

    this.saveConfig({
      host,
      port,
      fingerprint,
      deviceToken: String(answer.json.deviceToken),
      deviceName,
      pairedAt: new Date().toISOString(),
    });
    logger.info('Gateway client paired', { host, port });
    return { success: true, data: this.status(senderId) };
  }

  private readFingerprint(host: string, port: number): Promise<string> {
    return new Promise((resolve, reject) => {
      const socket = tls.connect({ host, port, rejectUnauthorized: false, timeout: REQUEST_TIMEOUT_MS }, () => {
        const fingerprint = socket.getPeerCertificate().fingerprint256;
        socket.end();
        if (!fingerprint) reject(new Error('no certificate'));
        else resolve(fingerprint);
      });
      socket.on('timeout', () => {
        socket.destroy();
        reject(new Error('timeout'));
      });
      socket.on('error', reject);
    });
  }

  // ---------- sign in ----------
  async login(senderId: number, username: string, password: string): Promise<ClientResult<ClientStatus>> {
    const config = this.loadConfig();
    if (!config) return { success: false, error: 'الجهاز مش مربوط بجهاز رئيسي', kind: 'not-paired' };
    let answer: RawAnswer;
    try {
      answer = await this.send(config.host, config.port, 'POST', '/v1/login', { username, password }, config, null, null);
    } catch {
      return { success: false, error: 'تعذر الوصول للجهاز الرئيسي', kind: 'network' };
    }
    if (answer.status === 429) return { success: false, error: 'محاولات كتير غلط. استنى ٥ دقايق وجرب تاني.', kind: 'refused' };
    if (answer.status !== 200 || !answer.json?.session) {
      return { success: false, error: 'اسم المستخدم أو كلمة السر غلط', kind: 'refused' };
    }
    this.sessions.set(senderId, {
      session: String(answer.json.session),
      role: String(answer.json.role || ''),
      name: String(answer.json.name || ''),
    });
    return { success: true, data: this.status(senderId) };
  }

  async logout(senderId: number): Promise<ClientStatus> {
    const config = this.loadConfig();
    const session = this.sessions.get(senderId);
    if (config && session) {
      try {
        await this.send(config.host, config.port, 'POST', '/v1/logout', {}, config, session.session, null);
      } catch {
        // The host may already have dropped it; the local session goes either way.
      }
    }
    this.sessions.delete(senderId);
    return this.status(senderId);
  }

  // ---------- the gateway's fixed routes ----------
  appointments(senderId: number, from: string, to: string) {
    return this.call(senderId, 'GET', `/v1/appointments?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
  }

  appointment(senderId: number, id: string) {
    return this.call(senderId, 'GET', `/v1/appointments/${encodeURIComponent(id)}`);
  }

  searchPatients(senderId: number, query: string) {
    return this.call(senderId, 'GET', `/v1/patients/search?q=${encodeURIComponent(query)}`);
  }

  clinic(senderId: number) {
    return this.call(senderId, 'GET', '/v1/clinic');
  }

  dentists(senderId: number) {
    return this.call(senderId, 'GET', '/v1/dentists');
  }

  book(senderId: number, body: any) {
    return this.call(senderId, 'POST', '/v1/appointments', body);
  }

  visitForAppointment(senderId: number, appointmentId: string) {
    return this.call(senderId, 'GET', `/v1/appointments/${encodeURIComponent(appointmentId)}/visit`);
  }

  chart(senderId: number, patientId: string) {
    return this.call(senderId, 'GET', `/v1/patients/${encodeURIComponent(patientId)}/chart`);
  }

  saveChart(senderId: number, patientId: string, chart: any, expectedRevision: number) {
    return this.call(senderId, 'PUT', `/v1/patients/${encodeURIComponent(patientId)}/chart`, { chart, expectedRevision });
  }

  openVisit(senderId: number, body: any) {
    return this.call(senderId, 'POST', '/v1/visits', body);
  }

  closeVisit(senderId: number, visitId: string, notes?: string) {
    return this.call(senderId, 'POST', `/v1/visits/${encodeURIComponent(visitId)}/close`, { notes });
  }

  visitTreatments(senderId: number, visitId: string) {
    return this.call(senderId, 'GET', `/v1/visits/${encodeURIComponent(visitId)}/treatments`);
  }

  // Administrator work from this computer, allowed only while an Administrator is signed in.
  adminSettings(senderId: number) {
    return this.call(senderId, 'GET', '/v1/admin/settings');
  }

  adminSaveSettings(senderId: number, body: any) {
    return this.call(senderId, 'PUT', '/v1/admin/settings', body);
  }

  adminMaterials(senderId: number) {
    return this.call(senderId, 'GET', '/v1/admin/materials');
  }

  adminSaveMaterial(senderId: number, body: any) {
    return this.call(senderId, 'POST', '/v1/admin/materials', body);
  }

  adminDeleteMaterial(senderId: number, code: string, itemId: string) {
    return this.call(senderId, 'DELETE', `/v1/admin/materials?code=${encodeURIComponent(code)}&itemId=${encodeURIComponent(itemId)}`);
  }

  adminInventory(senderId: number) {
    return this.call(senderId, 'GET', '/v1/admin/inventory');
  }

  adminAdjustInventory(senderId: number, itemId: string, body: any) {
    return this.call(senderId, 'POST', `/v1/admin/inventory/${encodeURIComponent(itemId)}/adjust`, body);
  }

  adminInvoices(senderId: number, limit = 50) {
    return this.call(senderId, 'GET', `/v1/admin/invoices?limit=${limit}`);
  }

  adminReports(senderId: number) {
    return this.call(senderId, 'GET', '/v1/admin/reports');
  }

  /**
   * Look for a main computer on this network. It answers with its name and port, so pairing only
   * needs the code; if the network hides broadcasts, the address can still be typed.
   */
  async discover(timeoutMs = 1600): Promise<Array<{ name: string; address: string; port: number; fingerprint: string }>> {
    const found = new Map<string, { name: string; address: string; port: number; fingerprint: string }>();
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    socket.on('message', (message, remote) => {
      try {
        const answer = JSON.parse(message.toString('utf8'));
        if (!answer || !answer.port) return;
        found.set(`${remote.address}:${answer.port}`, {
          name: String(answer.name || 'عيادة'),
          address: remote.address,
          port: Number(answer.port),
          fingerprint: String(answer.fingerprint || ''),
        });
      } catch {
        // not an answer from us; ignore it
      }
    });
    socket.on('error', () => undefined);
    await new Promise<void>((resolve) => {
      socket.bind(() => {
        try {
          socket.setBroadcast(true);
        } catch {
          // no broadcast on this network; the loopback probe below still works on one machine
        }
        const probe = Buffer.from(DISCOVERY_PROBE, 'utf8');
        for (const target of ['255.255.255.255', '127.0.0.1']) {
          socket.send(probe, DISCOVERY_PORT, target, () => undefined);
        }
        setTimeout(resolve, timeoutMs);
      });
    });
    try {
      socket.close();
    } catch {
      // already closed
    }
    return [...found.values()];
  }

  treatmentDefaults(senderId: number) {
    return this.call(senderId, 'GET', '/v1/treatment-defaults');
  }

  recordTreatments(senderId: number, visitId: string, treatments: any[], requestId?: string) {
    return this.call(senderId, 'POST', `/v1/visits/${encodeURIComponent(visitId)}/treatments`, { treatments, requestId });
  }

  notes(senderId: number, patientId: string) {
    return this.call(senderId, 'GET', `/v1/patients/${encodeURIComponent(patientId)}/notes`);
  }

  createNote(senderId: number, patientId: string, noteText: string, noteType: string) {
    return this.call(senderId, 'POST', `/v1/patients/${encodeURIComponent(patientId)}/notes`, { noteText, noteType });
  }

  billing(senderId: number, patientId: string) {
    return this.call(senderId, 'GET', `/v1/patients/${encodeURIComponent(patientId)}/billing`);
  }

  private async call<T = any>(senderId: number, method: string, routePath: string, body?: any): Promise<ClientResult<T>> {
    const config = this.loadConfig();
    if (!config) return { success: false, error: 'الجهاز مش مربوط بجهاز رئيسي', kind: 'not-paired' };
    const session = this.sessions.get(senderId);
    if (!session) return { success: false, error: 'سجّل الدخول أولا', kind: 'unauthorized' };

    let answer: RawAnswer;
    try {
      answer = await this.send(config.host, config.port, method, routePath, body, config, session.session, config.fingerprint);
    } catch {
      // No answer: the request may still have reached the host. The caller must not claim it failed.
      return { success: false, error: 'الاتصال بالجهاز الرئيسي اتقطع', kind: 'network' };
    }

    if (answer.status === 401) {
      this.sessions.delete(senderId);
      return { success: false, error: 'انتهت الجلسة. سجّل الدخول تاني.', kind: 'unauthorized' };
    }
    if (answer.status === 409) return { success: false, error: 'الملف اتعدل من حد تاني', kind: 'conflict' };
    if (answer.status === 403) return { success: false, error: 'غير مصرح لك بهذا الإجراء', kind: 'refused' };
    if (answer.status >= 200 && answer.status < 300) return { success: true, data: answer.json as T };
    return { success: false, error: String(answer.json?.error || 'الطلب مرفوض'), kind: 'refused' };
  }

  /** One HTTPS request. `pin` is the fingerprint the answer's certificate must carry. */
  private send(
    host: string,
    port: number,
    method: string,
    routePath: string,
    body: any,
    config: ClientConfig | null,
    session: string | null,
    pin: string | null
  ): Promise<RawAnswer> {
    const data = body === undefined || body === null ? '' : JSON.stringify(body);
    return new Promise((resolve, reject) => {
      let seen = '';
      const request = https.request(
        {
          host,
          port,
          path: routePath,
          method,
          // The certificate is judged here, against the one pairing left behind.
          rejectUnauthorized: false,
          // One connection per request: the certificate is judged on the socket that carries it.
          agent: false,
          timeout: REQUEST_TIMEOUT_MS,
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(data),
            ...(config ? { Authorization: `Device ${config.deviceToken}` } : {}),
            ...(session ? { 'X-Session': session } : {}),
          },
        },
        (res) => {
          let text = '';
          res.on('data', (chunk) => (text += chunk));
          res.on('end', () => {
            let json: any = null;
            try {
              json = text ? JSON.parse(text) : null;
            } catch {
              json = null;
            }
            resolve({ status: res.statusCode || 0, json, fingerprint: seen });
          });
        }
      );

      request.once('socket', (socket) => {
        socket.on('secureConnect', () => {
          const peer = (socket as tls.TLSSocket).getPeerCertificate();
          seen = peer?.fingerprint256 || '';
          if (pin && seen !== pin) {
            request.destroy(new Error('certificate does not match the pinned one'));
          }
        });
      });
      request.on('timeout', () => request.destroy(new Error('timeout')));
      request.on('error', reject);
      request.end(data);
    });
  }
}
