import fs from 'fs';
import path from 'path';

import { DatabaseManager } from '../../database/DatabaseManager';
import { BackupService } from './BackupService';

/**
 * Backups run against a real database file: the copy, the pruning, the staleness check, the
 * export and the restore. Only the fork is stubbed, because the worker is a separate TypeScript
 * process that a test runner cannot start; the stub does the same copy-and-prune job the worker
 * does, so everything around it is the real code.
 */
jest.mock('child_process', () => {
  const actual = jest.requireActual('child_process');
  const fsm = jest.requireActual('fs');
  const pathm = jest.requireActual('path');

  const runJob = (job: any) => {
    const directory = pathm.dirname(job.destination);
    fsm.mkdirSync(directory, { recursive: true });
    fsm.copyFileSync(job.source, job.destination);
    if (job.keep) {
      const files = fsm
        .readdirSync(directory)
        .filter((file: string) => file.startsWith('backup-') && file.endsWith('.db'))
        .map((file: string) => ({
          filePath: pathm.join(directory, file),
          mtime: fsm.statSync(pathm.join(directory, file)).mtimeMs,
        }))
        .sort((a: any, b: any) => b.mtime - a.mtime);
      for (const file of files.slice(job.keep)) fsm.unlinkSync(file.filePath);
    }
    return fsm.statSync(job.destination).size;
  };

  return {
    ...actual,
    fork: () => {
      const { EventEmitter } = jest.requireActual('events');
      const child: any = new EventEmitter();
      child.kill = () => undefined;
      child.send = (job: any) => {
        setTimeout(() => {
          try {
            child.emit('message', { ok: true, size: runJob(job) });
          } catch (error) {
            child.emit('message', { ok: false, error: String(error) });
          }
        }, 0);
      };
      return child;
    },
  };
});

describe('Backups', () => {
  const root = path.join(__dirname, '../../test-data/backup-service-test');
  let databasePath: string;
  let backupsDirectory: string;
  let db: DatabaseManager;
  let service: BackupService;

  beforeEach(async () => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(root, { recursive: true });
    databasePath = path.join(root, 'clinic.db');
    backupsDirectory = path.join(root, 'backups');
    db = new DatabaseManager(databasePath);
    await db.initialize();
    service = new BackupService(db, backupsDirectory);
  });

  afterAll(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('copies the database into the backups folder', async () => {
    const backup = await service.backupNow('manual');

    expect(fs.existsSync(backup.path)).toBe(true);
    expect(path.basename(backup.path)).toMatch(/^backup-.*\.db$/);
    expect(backup.size).toBeGreaterThan(0);
    expect(fs.statSync(backup.path).size).toBe(fs.statSync(databasePath).size);
  });

  it('keeps the newest thirty copies and drops the rest', async () => {
    fs.mkdirSync(backupsDirectory, { recursive: true });
    const old = new Date('2026-01-01T00:00:00Z').getTime() / 1000;
    const seeded: string[] = [];
    for (let i = 0; i < 31; i += 1) {
      const filePath = path.join(backupsDirectory, `backup-2026-01-${String(i + 1).padStart(2, '0')}T00-00-00-000Z.db`);
      fs.writeFileSync(filePath, 'x');
      // A minute apart, so "oldest" is a fact and not a tie.
      fs.utimesSync(filePath, old + i * 60, old + i * 60);
      seeded.push(filePath);
    }

    const newest = await service.backupNow('manual');

    const files = fs.readdirSync(backupsDirectory).filter((file) => file.startsWith('backup-'));
    expect(files).toHaveLength(30);
    expect(service.listBackups()[0].name).toBe(path.basename(newest.path));
    // The two oldest copies are the ones that went.
    expect(fs.existsSync(seeded[0])).toBe(false);
    expect(fs.existsSync(seeded[1])).toBe(false);
    expect(fs.existsSync(seeded[2])).toBe(true);
  });

  it('calls a day-old copy stale, and the launch check replaces it', async () => {
    expect(service.getStatus().lastBackupAt).toBeNull();
    expect(service.getStatus().stale).toBe(true);

    const first = await service.backupNow('manual');
    expect(service.getStatus().stale).toBe(false);

    const twoDaysAgo = (Date.now() - 2 * 24 * 60 * 60 * 1000) / 1000;
    fs.utimesSync(first.path, twoDaysAgo, twoDaysAgo);
    expect(service.getStatus().stale).toBe(true);

    const caughtUp = await service.catchUpIfStale();
    expect(caughtUp).not.toBeNull();
    expect(service.getStatus().stale).toBe(false);
    expect(service.listBackups().length).toBe(2);
  });

  it('exports a copy to a folder the user picked', async () => {
    const destination = path.join(root, 'usb', 'clinic-backup.db');
    const exported = await service.exportTo(destination);

    expect(exported.path).toBe(destination);
    expect(fs.existsSync(destination)).toBe(true);
    expect(fs.statSync(destination).size).toBe(fs.statSync(databasePath).size);
    // An export is a copy somewhere else; it does not count as one of the clinic's backups.
    expect(service.listBackups()).toHaveLength(0);
  });

  it('puts a backup back and keeps a copy of what was there before', async () => {
    const point = await service.backupNow('manual');

    db.executeUpdate('CREATE TABLE marker_of_later_work (id INTEGER)');
    db.saveNow();
    const before = db.executeQueryOne<{ c: number }>(
      "SELECT count(*) AS c FROM sqlite_master WHERE name = 'marker_of_later_work'"
    );
    expect(Number(before?.c)).toBe(1);

    await service.restoreFrom(point.path);

    const after = db.executeQueryOne<{ c: number }>(
      "SELECT count(*) AS c FROM sqlite_master WHERE name = 'marker_of_later_work'"
    );
    expect(Number(after?.c)).toBe(0);
    // The work that was in place before the restore survives in its own copy.
    expect(service.listBackups().length).toBe(2);
  });

  it('refuses a file that is not a clinic database', async () => {
    const notADatabase = path.join(root, 'notes.db');
    fs.writeFileSync(notADatabase, 'this is not a database');

    await expect(service.restoreFrom(notADatabase)).rejects.toThrow();
  });
});
