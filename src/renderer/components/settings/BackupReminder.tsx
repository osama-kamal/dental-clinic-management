import React, { useEffect, useState } from 'react';
import { Alert, Box, Button, Typography } from '@mui/material';
import { ipcClient } from '../../api/ipcClient';
import { formatArabicDate } from '../../utils/format';
import { G } from '../../theme/green';

interface BackupStatus {
  lastBackupAt: string | null;
  count: number;
  stale: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;

const useBackupStatus = (refreshKey: string): BackupStatus | null => {
  const [status, setStatus] = useState<BackupStatus | null>(null);

  useEffect(() => {
    let alive = true;
    const read = async () => {
      const res = await ipcClient.getBackupStatus();
      if (alive && res.success && res.data) setStatus(res.data as BackupStatus);
    };
    void read();
    // A backup taken from Settings clears the prompt without leaving the screen.
    const timer = setInterval(read, 60000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [refreshKey]);

  return status;
};

const labelOf = (status: BackupStatus): string => {
  if (!status.lastBackupAt) return 'مفيش نسخة لسه';
  const when = new Date(status.lastBackupAt);
  const time = when.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
  return `${formatArabicDate(when)} - ${time}`;
};

/**
 * "آخر نسخة: …" in the top bar, so how old the last copy is stays in sight on every screen.
 *
 * A copy on the clinic's own disk does not survive that disk failing, so the line turns to the
 * warning colour once it is a day old.
 */
export const BackupStatusChip: React.FC<{ refreshKey: string }> = ({ refreshKey }) => {
  const status = useBackupStatus(refreshKey);
  if (!status) return null;

  return (
    <Box
      data-testid="backup-chip"
      sx={{
        fontSize: 12,
        color: status.stale ? G.warn : G.textSecondary,
        bgcolor: G.pageAlt,
        border: `1px solid ${G.border}`,
        px: 1.4,
        py: 0.75,
        borderRadius: '8px',
        display: { xs: 'none', sm: 'block' },
        whiteSpace: 'nowrap',
      }}
    >
      آخر نسخة: {labelOf(status)}
    </Box>
  );
};

/**
 * The prompt: when the newest copy is more than a day old, say so on the screen the person is
 * already on, and send them to the backup buttons instead of hoping they open Settings.
 */
export const BackupReminderBanner: React.FC<{
  refreshKey: string;
  canOpenSettings: boolean;
  onOpenSettings: () => void;
}> = ({ refreshKey, canOpenSettings, onOpenSettings }) => {
  const status = useBackupStatus(refreshKey);
  if (!status || !status.stale) return null;

  const since = status.lastBackupAt
    ? `آخر نسخة كانت ${labelOf(status)}`
    : 'مفيش نسخة احتياطية على الجهاز ده لسه';

  return (
    <Alert
      severity="warning"
      data-testid="backup-reminder"
      sx={{ mb: 1.5, borderRadius: '10px', alignItems: 'center' }}
      action={
        canOpenSettings ? (
          <Button color="inherit" size="small" onClick={onOpenSettings}>
            افتح الإعدادات
          </Button>
        ) : undefined
      }
    >
      <Typography sx={{ fontSize: 12.5, fontWeight: 700 }}>
        {since}. اعمل نسخة النهارده، وخدها على فلاشة أو هارد تاني عشان تبقى بعيدة عن الجهاز.
      </Typography>
      {!canOpenSettings && (
        <Typography sx={{ fontSize: 11.5, mt: 0.5 }}>
          قول للمدير يعمل نسخة من شاشة الإعدادات.
        </Typography>
      )}
    </Alert>
  );
};

/** Kept so a caller can reason about the same cutoff the prompt uses. */
export const BACKUP_STALE_MS = DAY_MS;
