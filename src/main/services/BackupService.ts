import { fork, ChildProcess } from 'child_process';
import fs from 'fs';
import path from 'path';
import { DatabaseManager } from '../../database/DatabaseManager';
import { logger } from '../utils/logger';

export interface BackupStatus {
  /** When the newest backup was written, ISO string, or null when there is none yet. */
  lastBackupAt: string | null;
  count: number;
  directory: string;
  databasePath: string;
  /** True when the newest backup is older than a day, which is what the launch check fixes. */
  stale: boolean;
}

export interface BackupFile {
  name: string;
  path: string;
  at: string;
  size: number;
}

const MAX_BACKUPS = 30;
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const COPY_TIMEOUT_MS = 2 * 60 * 1000;

/**
 * Copies, exports and restores the clinic database.
 *
 * The copy itself runs in a forked child process: the main process only writes its current
 * state to disk and waits for a message back, so the window never stops responding while a
 * backup is being made. Backups land in `<userData>/backups`; the newest 30 are kept.
 */
export class BackupService {
  private inFlight: Promise<unknown> = Promise.resolve();
  private schedulerTimer: NodeJS.Timeout | null = null;
  private dailyTimer: NodeJS.Timeout | null = null;

  constructor(
    private dbManager: DatabaseManager,
    private backupDirectory: string,
    private onRestored?: () => void
  ) {}

  getDirectory(): string {
    return this.backupDirectory;
  }

  private timestamp(): string {
    return new Date().toISOString().replace(/[:.]/g, '-');
  }

  /**
   * Run one copy job in its own process.
   *
   * Jobs are serialised: two copies of the same file at once would only compete for the disk.
   */
  private runCopy(source: string, destination: string, keep?: number): Promise<{ size: number }> {
    const job = this.inFlight.then(
      () =>
        new Promise<{ size: number }>((resolve, reject) => {
          const workerPath = path.join(__dirname, '..', 'backupWorker.js');
          let settled = false;
          const child: ChildProcess = fork(workerPath, [], {
            stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
          });

          const finish = (error: Error | null, size?: number) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            if (error) reject(error);
            else resolve({ size: size || 0 });
          };

          const timer = setTimeout(() => {
            child.kill();
            finish(new Error('النسخ الاحتياطي خد وقت أطول من المتوقع'));
          }, COPY_TIMEOUT_MS);

          child.on('message', (message: any) => {
            if (message && message.ok) finish(null, message.size);
            else finish(new Error((message && message.error) || 'فشل النسخ'));
          });
          child.on('error', (error) => finish(error instanceof Error ? error : new Error(String(error))));
          child.on('exit', (code) => {
            if (!settled) finish(new Error(`عملية النسخ قفلت (${code})`));
          });

          child.send({ mode: 'copy', source, destination, keep });
        })
    );

    // Keep the chain alive even when a job fails, so the next backup still runs.
    this.inFlight = job.catch(() => undefined);
    return job;
  }

  /** Copy the live database into the backups folder and prune old ones. */
  async backupNow(reason = 'manual'): Promise<BackupFile> {
    this.dbManager.saveNow();
    const destination = path.join(this.backupDirectory, `backup-${this.timestamp()}.db`);
    const { size } = await this.runCopy(this.dbManager.getDatabasePath(), destination, MAX_BACKUPS);
    const stat = fs.statSync(destination);
    logger.info('Backup created', { reason, destination, size });
    return { name: path.basename(destination), path: destination, at: stat.mtime.toISOString(), size };
  }

  /**
   * Back up on launch when the newest backup is more than a day old.
   *
   * The scheduled backup runs at 2 AM, which on a clinic PC that is switched off at night never
   * comes. This is what makes a backup actually happen.
   */
  async catchUpIfStale(): Promise<BackupFile | null> {
    const status = this.getStatus();
    if (!status.stale) return null;
    try {
      return await this.backupNow('catch-up');
    } catch (error) {
      logger.error('Catch-up backup failed', { error });
      return null;
    }
  }

  /** Keep the 2 AM schedule, but run it through the worker like every other backup. */
  startScheduler(hour = 2, minute = 0): void {
    this.stopScheduler();
    const now = new Date();
    const next = new Date();
    next.setHours(hour, minute, 0, 0);
    if (next <= now) next.setDate(next.getDate() + 1);

    this.schedulerTimer = setTimeout(() => {
      void this.backupNow('scheduled').catch((error) => logger.error('Scheduled backup failed', { error }));
      this.dailyTimer = setInterval(() => {
        void this.backupNow('scheduled').catch((error) => logger.error('Scheduled backup failed', { error }));
      }, MAX_AGE_MS);
    }, next.getTime() - now.getTime());

    logger.info('Backup schedule set', { next: next.toISOString() });
  }

  stopScheduler(): void {
    if (this.schedulerTimer) clearTimeout(this.schedulerTimer);
    if (this.dailyTimer) clearInterval(this.dailyTimer);
    this.schedulerTimer = null;
    this.dailyTimer = null;
  }

  listBackups(): BackupFile[] {
    try {
      if (!fs.existsSync(this.backupDirectory)) return [];
      return fs
        .readdirSync(this.backupDirectory)
        .filter((file) => file.startsWith('backup-') && file.endsWith('.db'))
        .map((file) => {
          const fullPath = path.join(this.backupDirectory, file);
          const stat = fs.statSync(fullPath);
          return { name: file, path: fullPath, at: stat.mtime.toISOString(), size: stat.size };
        })
        .sort((a, b) => b.at.localeCompare(a.at));
    } catch (error) {
      logger.error('Failed to list backups', { error });
      return [];
    }
  }

  getStatus(): BackupStatus {
    const backups = this.listBackups();
    const lastBackupAt = backups[0]?.at || null;
    const stale = !lastBackupAt || Date.now() - new Date(lastBackupAt).getTime() > MAX_AGE_MS;
    return {
      lastBackupAt,
      count: backups.length,
      directory: this.backupDirectory,
      databasePath: this.dbManager.getDatabasePath(),
      stale,
    };
  }

  /** Copy the database to a folder the user picks, so a copy can live off this disk. */
  async exportTo(destination: string): Promise<BackupFile> {
    this.dbManager.saveNow();
    await this.runCopy(this.dbManager.getDatabasePath(), destination);
    const stat = fs.statSync(destination);
    logger.info('Backup exported', { destination });
    return { name: path.basename(destination), path: destination, at: stat.mtime.toISOString(), size: stat.size };
  }

  /**
   * Put a backup back in place.
   *
   * A safety copy of the current database is taken first, so restoring the wrong file is
   * itself undoable.
   */
  async restoreFrom(filePath: string): Promise<void> {
    const check = await this.dbManager.validateDatabaseFile(filePath);
    if (!check.ok) {
      throw new Error(check.error || 'الملف مش صالح');
    }

    try {
      await this.backupNow('before-restore');
    } catch (error) {
      // The safety copy is a courtesy; the restore the user asked for still goes ahead.
      logger.error('Pre-restore backup failed', { error });
    }

    await this.dbManager.restoreFromFile(filePath);
    logger.info('Database restored from backup', { filePath });
    this.onRestored?.();
  }
}
