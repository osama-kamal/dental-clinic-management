/**
 * Backup worker.
 *
 * Runs in its own process, forked by the main process, so that copying the database file never
 * takes time away from the window. It does one job per run: copy a database file to a
 * destination, and optionally prune old backups in that folder.
 *
 * The copy is written to a `.part` file, flushed to disk, then renamed into place, so a copy
 * that is interrupted never leaves a half-written file that looks like a backup.
 */
import fs from 'fs';
import path from 'path';

interface CopyJob {
  mode: 'copy';
  source: string;
  destination: string;
  /** Keep only this many `backup-*.db` files in the destination folder. Omit to keep everything. */
  keep?: number;
}

function prune(directory: string, keep: number): void {
  const files = fs
    .readdirSync(directory)
    .filter((file) => file.startsWith('backup-') && file.endsWith('.db'))
    .map((file) => ({
      name: file,
      path: path.join(directory, file),
      mtime: fs.statSync(path.join(directory, file)).mtimeMs,
    }))
    .sort((a, b) => b.mtime - a.mtime);

  for (const file of files.slice(keep)) {
    try {
      fs.unlinkSync(file.path);
    } catch {
      // A backup we cannot delete is not a reason to fail the backup we just made.
    }
  }
}

function copy(job: CopyJob): number {
  const destinationDirectory = path.dirname(job.destination);
  fs.mkdirSync(destinationDirectory, { recursive: true });

  const partPath = `${job.destination}.part`;
  fs.copyFileSync(job.source, partPath);

  const fd = fs.openSync(partPath, 'r+');
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }

  const size = fs.statSync(partPath).size;
  if (size === 0) {
    fs.unlinkSync(partPath);
    throw new Error('النسخة طلعت فاضية');
  }

  fs.renameSync(partPath, job.destination);

  if (job.keep) {
    prune(destinationDirectory, job.keep);
  }

  return size;
}

process.on('message', (job: CopyJob) => {
  try {
    const size = copy(job);
    process.send?.({ ok: true, size, destination: job.destination });
  } catch (error) {
    process.send?.({ ok: false, error: String(error) });
  }
  process.exit(0);
});

// A worker that cannot talk to the main process has nothing to do.
process.on('disconnect', () => process.exit(0));
