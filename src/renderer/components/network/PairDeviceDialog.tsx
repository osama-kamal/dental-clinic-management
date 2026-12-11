import React, { useState } from 'react';
import { Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, TextField, Typography } from '@mui/material';
import { ipcClient } from '../../api/ipcClient';
import { G } from '../../theme/green';

interface PairDeviceDialogProps {
  open: boolean;
  onClose: () => void;
  /** Called once the main computer accepted this one; the app switches to the second-computer screens. */
  onPaired: () => void;
}

/**
 * Pairing, as the person at the second computer does it: type the main computer's address, the port
 * it shows, and the 8-digit code read out on the main computer. The code is the proof; nothing is
 * typed twice and nothing is sent in the clear.
 */
export const PairDeviceDialog: React.FC<PairDeviceDialogProps> = ({ open, onClose, onPaired }) => {
  const [host, setHost] = useState('');
  const [port, setPort] = useState('47821');
  const [code, setCode] = useState('');
  const [deviceName, setDeviceName] = useState('جهاز الدكتور');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<Array<{ name: string; address: string; port: number }>>([]);
  const [searching, setSearching] = useState(false);

  const search = async () => {
    setError('');
    setSearching(true);
    const res = await ipcClient.discoverHosts();
    setSearching(false);
    if (!res.success) {
      setError(res.error || 'تعذر البحث في الشبكة');
      return;
    }
    const list = Array.isArray(res.data) ? res.data : [];
    setFound(list);
    if (list.length > 0) {
      // Fill the first address the way the other computer can reach it; the person can pick
      // another one from the list if the machine has more than one network.
      const preferred = list.find((item: any) => item.address && !item.address.startsWith('127.')) || list[0];
      setHost(preferred.address);
      setPort(String(preferred.port));
    }
    if (list.length === 0) setError('مفيش جهاز استقبال رد على الشبكة. اكتب العنوان من جهاز الاستقبال.');
  };

  const submit = async () => {
    setError('');
    setBusy(true);
    try {
      const res = await ipcClient.pairComputer({
        host: host.trim(),
        port: Number(port),
        code: code.trim(),
        deviceName: deviceName.trim(),
      });
      if (!res.success) {
        setError(res.error || 'تعذر الربط');
        return;
      }
      onPaired();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle sx={{ fontSize: 17, fontWeight: 700 }}>ربط الجهاز بجهاز الاستقبال</DialogTitle>
      <DialogContent>
        <Typography sx={{ fontSize: 12.5, color: G.textSecondary, mb: 1.5 }}>
          افتح الربط على جهاز الاستقبال من الإعدادات، وهتلاقي كود ٨ أرقام. دوس "دوّر على الجهاز" وهتلاقيه لوحده على نفس الشبكة، وبعدين اكتب الكود.
        </Typography>
        <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', mb: 1.5, flexWrap: 'wrap' }}>
          <Button size="small" variant="outlined" onClick={() => void search()} disabled={searching}>
            {searching ? 'بيدور...' : 'دوّر على الجهاز'}
          </Button>
          {found.map((device) => (
            <Button
              key={`${device.address}:${device.port}`}
              size="small"
              onClick={() => {
                setHost(device.address);
                setPort(String(device.port));
              }}
            >
              {device.name} · {device.address}
            </Button>
          ))}
        </Box>
        {error && (
          <Alert severity="error" sx={{ mb: 1.5, borderRadius: '10px' }}>
            {error}
          </Alert>
        )}
        <TextField
          fullWidth
          label="عنوان الجهاز الرئيسي"
          placeholder="192.168.1.20"
          value={host}
          onChange={(e) => setHost(e.target.value)}
          inputProps={{ dir: 'ltr' }}
          sx={{ mb: 1.5 }}
        />
        <TextField
          fullWidth
          label="المنفذ"
          value={port}
          onChange={(e) => setPort(e.target.value.replace(/[^0-9]/g, '').slice(0, 5))}
          inputProps={{ dir: 'ltr' }}
          sx={{ mb: 1.5 }}
        />
        <TextField
          fullWidth
          label="كود الربط"
          placeholder="12345678"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, '').slice(0, 8))}
          inputProps={{ dir: 'ltr', style: { letterSpacing: 4, fontSize: 20, fontWeight: 700 } }}
          sx={{ mb: 1.5 }}
        />
        <TextField fullWidth label="اسم الجهاز" value={deviceName} onChange={(e) => setDeviceName(e.target.value)} />
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy} sx={{ color: G.textSecondary }}>
          إلغاء
        </Button>
        <Button variant="contained" onClick={submit} disabled={busy || !host.trim() || code.length !== 8}>
          {busy ? <CircularProgress size={18} sx={{ color: '#fff' }} /> : 'ربط'}
        </Button>
      </DialogActions>
    </Dialog>
  );
};

/** The way in from the sign-in screen of a computer that has not been paired yet. */
export const PairComputerLink: React.FC<{ onPaired: () => void }> = ({ onPaired }) => {
  const [open, setOpen] = useState(false);
  return (
    <Box sx={{ mt: 1.5, textAlign: 'center' }}>
      <Button size="small" onClick={() => setOpen(true)} sx={{ color: G.accent, fontSize: 12.5 }}>
        الجهاز ده تابع لجهاز الاستقبال؟ اربطه من هنا
      </Button>
      <PairDeviceDialog open={open} onClose={() => setOpen(false)} onPaired={onPaired} />
    </Box>
  );
};
