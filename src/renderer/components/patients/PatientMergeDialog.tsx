import React, { useEffect, useState } from 'react';
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, TextField, Typography } from '@mui/material';
import { ipcClient } from '../../api/ipcClient';
import { useAuth } from '../../context/AuthContext';
import { G } from '../../theme/green';

interface P { id: string; fileNumber?: number; firstName: string; lastName: string; phone: string }

interface Props {
  duplicate: P | null;
  patients: P[];
  onClose: (changed: boolean) => void;
}

const nameOf = (p: P) => `${p.fileNumber ?? ''} ${p.firstName} ${p.lastName}`.trim();

/** Fold a duplicate file into the one being kept. The duplicate is the row the user clicked. */
export const PatientMergeDialog: React.FC<Props> = ({ duplicate, patients, onClose }) => {
  const { user } = useAuth();
  const [keepId, setKeepId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<Record<string, number> | null>(null);

  useEffect(() => {
    setKeepId('');
    setError('');
    setResult(null);
  }, [duplicate]);

  const options = patients.filter((p) => duplicate && p.id !== duplicate.id);
  const keep = options.find((p) => p.id === keepId);

  const confirm = async () => {
    if (!duplicate || !keepId) return;
    setBusy(true);
    setError('');
    try {
      const res = await ipcClient.mergePatients(keepId, duplicate.id, user?.id);
      if (!res.success) {
        setError(res.error || 'تعذر دمج الملفين');
        return;
      }
      setResult((res.data as any).moved || {});
    } finally {
      setBusy(false);
    }
  };

  const movedText = result
    ? Object.entries(result).map(([label, count]) => `${label}: ${count}`).join('، ') || 'مفيش سجلات اتنقلت'
    : '';

  return (
    <Dialog open={!!duplicate} onClose={() => !busy && onClose(!!result)} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ fontSize: 16, fontWeight: 700 }}>دمج ملف مكرر</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {result ? (
          <Alert severity="success">تم الدمج في ملف {keep ? nameOf(keep) : ''}. اتنقل: {movedText}</Alert>
        ) : (
          <Box>
            <Typography sx={{ fontSize: 13, mb: 1.5 }}>
              الملف المكرر (هيتحذف): <b>{duplicate ? nameOf(duplicate) : ''}</b>
            </Typography>
            <TextField select fullWidth label="الملف اللي هيتبقى" value={keepId} onChange={(e) => setKeepId(e.target.value)}>
              {options.map((p) => (
                <MenuItem key={p.id} value={p.id}>{`${nameOf(p)} — ${p.phone}`}</MenuItem>
              ))}
            </TextField>
            <Typography sx={{ fontSize: 12, color: G.textSecondary, mt: 1.5 }}>
              كل المواعيد والفواتير والملاحظات والتشخيصات والمرفقات بتتنقل للملف اللي هيتبقى، وبعدين الملف المكرر بيتحذف. مينفعش يتراجع عنها.
            </Typography>
          </Box>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        {result ? (
          <Button variant="contained" onClick={() => onClose(true)} sx={{ bgcolor: G.brand700 }}>تم</Button>
        ) : (
          <>
            <Button onClick={() => onClose(false)} disabled={busy} sx={{ color: G.textSecondary }}>إلغاء</Button>
            <Button variant="contained" disabled={!keepId || busy} onClick={confirm} sx={{ bgcolor: G.brand700, '&:hover': { bgcolor: G.brand800 } }}>
              ادمج
            </Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
};
