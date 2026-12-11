import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Box, Button, Chip, CircularProgress, FormControlLabel, Paper, Switch, Typography } from '@mui/material';
import { Devices, LanOutlined, PowerSettingsNew, Refresh } from '@mui/icons-material';
import { ipcClient } from '../../api/ipcClient';
import { G } from '../../theme/green';

const pad = (n: number) => String(n).padStart(2, '0');
const dateTime = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/**
 * The main computer's own screen: turn the gateway on, show the code for a new computer, and take a
 * device away again. Administrator only - it is the clinic's door, not a preference.
 */
export const HostGatewayPanel: React.FC<{ isAdmin: boolean }> = ({ isAdmin }) => {
  const [status, setStatus] = useState<any>(null);
  const [devices, setDevices] = useState<any[]>([]);
  const [pairing, setPairing] = useState<{ code: string; expiresAt: number } | null>(null);
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    const [statusRes, devicesRes] = await Promise.all([ipcClient.gatewayStatus(), ipcClient.listGatewayDevices()]);
    if (statusRes.success) setStatus(statusRes.data);
    else setError(statusRes.error || 'تعذر قراءة حالة الربط');
    if (devicesRes.success) setDevices(Array.isArray(devicesRes.data) ? devicesRes.data : []);
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    void load();
  }, [isAdmin, load]);

  useEffect(() => {
    if (!pairing) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [pairing]);

  if (!isAdmin) return null;

  const toggle = async () => {
    setBusy(true);
    setError('');
    setNotice('');
    const res = await ipcClient.setGatewayEnabled(!status?.running);
    if (res.success) {
      setStatus(res.data);
      setNotice(res.data?.running ? 'الربط شغّال. الجهاز التاني يقدر يتوصل.' : 'الربط اتقفل.');
      if (!res.data?.running) setPairing(null);
      await load();
    } else {
      setError(res.error || 'تعذر تغيير حالة الربط');
    }
    setBusy(false);
  };

  const toggleAutoStart = async () => {
    setBusy(true);
    setError('');
    const wanted = !status?.autoStart;
    const res = await ipcClient.setGatewayAutoStart(wanted);
    if (res.success) {
      setStatus(res.data);
      setNotice(wanted ? 'البرنامج هيفتح لوحده مع ويندوز على الجهاز ده.' : 'البرنامج مش هيفتح لوحده مع ويندوز.');
    } else {
      setError(res.error || 'تعذر تغيير الإعداد');
    }
    setBusy(false);
  };

  const openPairing = async () => {
    setError('');
    setNotice('');
    const res = await ipcClient.openGatewayPairing();
    if (res.success && res.data) {
      setPairing(res.data);
      setNow(Date.now());
    } else {
      setError(res.error || 'تعذر فتح الربط');
    }
  };

  const revoke = async (id: string) => {
    setBusy(true);
    const res = await ipcClient.revokeGatewayDevice(id);
    if (res.success) {
      setDevices(Array.isArray(res.data) ? res.data : []);
      setNotice('الجهاز اتشال. مش هيقدر يدخل تاني.');
    } else {
      setError(res.error || 'تعذر شيل الجهاز');
    }
    setBusy(false);
  };

  const secondsLeft = pairing ? Math.max(0, Math.round((pairing.expiresAt - now) / 1000)) : 0;
  const activeDevices = devices.filter((d) => !d.revokedAt);

  return (
    <Paper sx={{ border: `1px solid ${G.border}`, borderRadius: '14px', p: 2.5, mt: '14px' }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
        <Devices sx={{ fontSize: 18, color: G.brand700 }} />
        <Typography sx={{ fontSize: 13.5, fontWeight: 700, flex: 1 }}>جهاز تاني في العيادة</Typography>
        <Chip
          size="small"
          label={status?.running ? 'شغّال' : 'مقفول'}
          sx={{ bgcolor: status?.running ? G.brand50 : '#f1f3f2', color: status?.running ? G.brand800 : G.textSecondary, fontWeight: 600 }}
        />
      </Box>
      <Typography sx={{ fontSize: 12, color: G.textSecondary, mb: 2 }}>
        جهاز الاستقبال هو الرئيسي: كل البيانات عليه، والجهاز التاني بيشتغل من خلاله. لازم يفضل شغّال طول الشيفت.
      </Typography>

      {error && (
        <Alert severity="error" sx={{ mb: 1.5, borderRadius: '10px' }} onClose={() => setError('')}>
          {error}
        </Alert>
      )}
      {notice && (
        <Alert severity="success" sx={{ mb: 1.5, borderRadius: '10px' }} onClose={() => setNotice('')}>
          {notice}
        </Alert>
      )}

      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 2, flexWrap: 'wrap' }}>
        <Button
          variant={status?.running ? 'outlined' : 'contained'}
          startIcon={busy ? <CircularProgress size={16} /> : <PowerSettingsNew />}
          onClick={toggle}
          disabled={busy || !status}
        >
          {status?.running ? 'إيقاف الربط' : 'تشغيل الربط'}
        </Button>
        <Button variant="outlined" startIcon={<LanOutlined />} onClick={openPairing} disabled={busy || !status?.running}>
          ربط جهاز جديد
        </Button>
        <Button size="small" startIcon={<Refresh sx={{ fontSize: 16 }} />} onClick={load} sx={{ color: G.textSecondary }}>
          تحديث
        </Button>
      </Box>

      {status?.running && (
        <Box sx={{ mb: 2, p: 1.5, bgcolor: G.pageAlt, borderRadius: '10px' }}>
          <Typography sx={{ fontSize: 11.5, color: G.textMuted, mb: 0.5 }}>العنوان اللي تكتبه على الجهاز التاني</Typography>
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
            {(status.addresses || []).length === 0 ? (
              <Typography sx={{ fontSize: 13 }}>مفيش عنوان شبكة. اتأكد إن الجهاز على الشبكة.</Typography>
            ) : (
              status.addresses.map((address: string) => (
                <Chip key={address} label={`${address} : ${status.port}`} size="small" sx={{ fontFamily: 'monospace', direction: 'ltr' }} />
              ))
            )}
          </Box>
        </Box>
      )}

      <FormControlLabel
        sx={{ mt: 0, mb: 2, display: 'flex', ml: 0, alignItems: 'flex-start' }}
        control={
          <Switch
            size="small"
            checked={!!status?.autoStart}
            onChange={() => void toggleAutoStart()}
            disabled={busy || !status}
            sx={{ mt: 0.2 }}
          />
        }
        label={
          <Box>
            <Typography sx={{ fontSize: 12.5, fontWeight: 600 }}>يفتح مع ويندوز</Typography>
            <Typography sx={{ fontSize: 11.5, color: G.textSecondary }}>
              لو الجهاز ده هو اللي بيخدم جهاز الطبيب، سيبه شغّال عشان البرنامج والربط يفتحوا لوحدهم بعد ريستارت.
            </Typography>
          </Box>
        }
      />

      {pairing && secondsLeft > 0 && (
        <Box sx={{ mb: 2, p: 2, border: `1px dashed ${G.brand400}`, borderRadius: '12px', textAlign: 'center', bgcolor: G.brand50 }}>
          <Typography sx={{ fontSize: 11.5, color: G.textSecondary }}>اكتب الكود ده على الجهاز التاني</Typography>
          <Typography sx={{ fontSize: 30, fontWeight: 800, letterSpacing: 6, direction: 'ltr', my: 0.5 }}>{pairing.code}</Typography>
          <Typography sx={{ fontSize: 11.5, color: G.textSecondary }}>
            صالح {Math.floor(secondsLeft / 60)}:{pad(secondsLeft % 60)} · مرة واحدة
          </Typography>
        </Box>
      )}

      <Typography sx={{ fontSize: 12.5, fontWeight: 600, mb: 1 }}>الأجهزة المربوطة</Typography>
      {activeDevices.length === 0 ? (
        <Typography sx={{ fontSize: 12.5, color: G.textSecondary }}>مفيش أجهزة مربوطة.</Typography>
      ) : (
        activeDevices.map((device) => (
          <Box
            key={device.id}
            sx={{ display: 'flex', alignItems: 'center', gap: 1.5, py: 1, borderBottom: `1px solid ${G.borderSoft}` }}
          >
            <Box sx={{ flex: 1 }}>
              <Typography sx={{ fontSize: 13 }}>{device.name}</Typography>
              <Typography sx={{ fontSize: 11, color: G.textMuted }}>اتربط {dateTime(device.createdAt)}</Typography>
            </Box>
            <Button size="small" color="error" onClick={() => revoke(device.id)} disabled={busy}>
              شيله
            </Button>
          </Box>
        ))
      )}
    </Paper>
  );
};
