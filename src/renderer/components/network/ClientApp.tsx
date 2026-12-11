import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  IconButton,
  Paper,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { CalendarMonth, ChevronLeft, ChevronRight, Lock, Logout, Person, Refresh, Settings } from '@mui/icons-material';
import { ipcClient } from '../../api/ipcClient';
import { G } from '../../theme/green';
import { appointmentStatusLabel } from '../appointments/statusLabels';
import { ClientVisit } from './ClientVisit';
import { ClientAdmin } from './ClientAdmin';

const pad = (n: number) => String(n).padStart(2, '0');
const dayString = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const timeOf = (iso: string) => {
  const d = new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const dayLabel = (d: Date) =>
  d.toLocaleDateString('ar-EG', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

const ROLE_LABEL: Record<string, string> = {
  Administrator: 'مدير النظام',
  Dentist: 'طبيب أسنان',
  Receptionist: 'موظف استقبال',
};

interface ClientAppProps {
  /** Called when this computer stops being the second one (unpaired). */
  onUnpaired: () => void;
}

/**
 * The second computer. It has no database of its own: every screen here reads and writes through
 * the main computer's gateway, so the clinic has one record and not two copies that drift apart.
 */
export const ClientApp: React.FC<ClientAppProps> = ({ onUnpaired }) => {
  const [status, setStatus] = useState<any>(null);
  const [clinic, setClinic] = useState<{ name?: string; currencySymbol?: string }>({});
  const [checking, setChecking] = useState(true);

  const refresh = useCallback(async () => {
    const res = await ipcClient.gatewayClientStatus();
    setStatus(res.success ? res.data : null);
    setChecking(false);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!status?.signedIn) return;
    ipcClient.clientClinic().then((res) => {
      if (res.success && res.data) setClinic(res.data);
    });
  }, [status?.signedIn]);

  if (checking) {
    return (
      <Box sx={{ display: 'grid', placeItems: 'center', height: '100vh', bgcolor: G.page }}>
        <CircularProgress size={28} />
      </Box>
    );
  }

  if (!status?.paired) {
    return (
      <Box sx={{ p: 4 }}>
        <Alert severity="info" sx={{ borderRadius: '10px' }}>
          الجهاز ده مش مربوط بجهاز رئيسي.
        </Alert>
        <Button sx={{ mt: 2 }} onClick={onUnpaired}>
          رجوع
        </Button>
      </Box>
    );
  }

  if (!status.signedIn) {
    return <ClientSignIn status={status} onSignedIn={refresh} onUnpaired={onUnpaired} />;
  }

  return (
    <ClientShell
      status={status}
      clinicName={clinic.name || 'عيادة الأسنان'}
      currencySymbol={clinic.currencySymbol || ''}
      onSignOut={async () => {
        await ipcClient.clientLogout();
        await refresh();
      }}
      onUnpaired={onUnpaired}
    />
  );
};

const ClientSignIn: React.FC<{ status: any; onSignedIn: () => void; onUnpaired: () => void }> = ({
  status,
  onSignedIn,
  onUnpaired,
}) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await ipcClient.clientLogin(username.trim(), password);
      if (!res.success) {
        setError(res.error || 'تعذر تسجيل الدخول');
        return;
      }
      onSignedIn();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Box
      sx={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: '100vh',
        p: 2,
        background: `radial-gradient(1200px 600px at 85% -10%, ${G.brand600} 0%, ${G.sidebar} 55%, #082415 100%)`,
      }}
    >
      <Box sx={{ width: '100%', maxWidth: 400 }}>
        <Typography sx={{ color: '#fff', fontSize: 19, fontWeight: 700, mb: 0.5 }}>الجهاز الثاني</Typography>
        <Typography sx={{ color: G.sidebarText, fontSize: 12.5, mb: 2.5 }}>
          متوصل بجهاز الاستقبال على {status.host}:{status.port}
        </Typography>

        <Paper component="form" onSubmit={submit} sx={{ p: 3, borderRadius: '16px' }}>
          {error && (
            <Alert severity="error" sx={{ mb: 1.5, borderRadius: '10px' }}>
              {error}
            </Alert>
          )}
          <TextField
            fullWidth
            label="اسم المستخدم"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            InputProps={{ startAdornment: <Person sx={{ color: G.textMuted, mr: 1, fontSize: 18 }} /> }}
            sx={{ mb: 1.5 }}
          />
          <TextField
            fullWidth
            type="password"
            label="كلمة السر"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            InputProps={{ startAdornment: <Lock sx={{ color: G.textMuted, mr: 1, fontSize: 18 }} /> }}
            sx={{ mb: 2 }}
          />
          <Button fullWidth type="submit" variant="contained" disabled={busy || !username || !password} sx={{ py: 1.1 }}>
            {busy ? <CircularProgress size={18} sx={{ color: '#fff' }} /> : 'دخول'}
          </Button>
          <Box sx={{ mt: 1.5, textAlign: 'center' }}>
            <Button size="small" onClick={onUnpaired} sx={{ color: G.textMuted, fontSize: 11.5 }}>
              فك الربط بالجهاز الرئيسي
            </Button>
          </Box>
        </Paper>
      </Box>
    </Box>
  );
};

const ClientShell: React.FC<{
  status: any;
  clinicName: string;
  currencySymbol: string;
  onSignOut: () => void;
  onUnpaired: () => void;
}> = ({ status, clinicName, currencySymbol, onSignOut, onUnpaired }) => {
  const [appointmentId, setAppointmentId] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  // The administrator's screens follow the account: an Administrator signed in on this computer
  // gets them, anyone else never sees the entry.
  const [adminView, setAdminView] = useState(false);
  const isAdmin = status.user?.role === 'Administrator';

  return (
    <Box sx={{ display: 'flex', height: '100vh', bgcolor: G.page, overflow: 'hidden' }}>
      <Box
        component="aside"
        sx={{ width: 220, flex: '0 0 220px', bgcolor: G.sidebar, color: G.sidebarText, p: '16px 12px', display: 'flex', flexDirection: 'column' }}
      >
        <Typography sx={{ color: '#fff', fontSize: 14.5, fontWeight: 700, px: 1 }}>{clinicName}</Typography>
        <Typography sx={{ fontSize: 10.5, color: G.sidebarMuted, px: 1, mb: 2 }}>
          متوصل بـ {status.host}
        </Typography>

        <Box
          component="button"
          type="button"
          onClick={() => {
            setAdminView(false);
            setAppointmentId(null);
          }}
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 1.25,
            px: 1.25,
            py: 1.1,
            border: 0,
            width: '100%',
            textAlign: 'start',
            borderRadius: '9px',
            cursor: 'pointer',
            font: 'inherit',
            fontSize: 13.5,
            color: '#fff',
            bgcolor: appointmentId || adminView ? 'transparent' : G.sidebarActive,
            '& svg': { color: G.accent },
          }}
        >
          <CalendarMonth fontSize="small" />
          <span>مواعيد اليوم</span>
        </Box>

        {isAdmin && (
          <Box
            component="button"
            type="button"
            onClick={() => {
              setAdminView(true);
              setAppointmentId(null);
            }}
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: 1.25,
              px: 1.25,
              py: 1.1,
              mt: 0.5,
              border: 0,
              width: '100%',
              textAlign: 'start',
              borderRadius: '9px',
              cursor: 'pointer',
              font: 'inherit',
              fontSize: 13.5,
              color: '#fff',
              bgcolor: adminView ? G.sidebarActive : 'transparent',
              '& svg': { color: G.accent },
            }}
          >
            <Settings fontSize="small" />
            <span>الإدارة</span>
          </Box>
        )}

        <Box sx={{ flex: 1 }} />

        <Box sx={{ p: 1.1, borderRadius: '10px', bgcolor: G.sidebarHover }}>
          <Typography sx={{ color: '#fff', fontSize: 12.5, fontWeight: 600 }}>{status.user?.name}</Typography>
          <Typography sx={{ fontSize: 10.5, color: G.sidebarMuted }}>
            {ROLE_LABEL[status.user?.role] || status.user?.role}
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', gap: 0.5, mt: 1 }}>
          <Button size="small" startIcon={<Logout sx={{ fontSize: 16 }} />} onClick={onSignOut} sx={{ color: G.sidebarText, fontSize: 11.5 }}>
            خروج
          </Button>
          <Button size="small" onClick={onUnpaired} sx={{ color: G.sidebarMuted, fontSize: 11 }}>
            فك الربط
          </Button>
        </Box>
      </Box>

      <Box sx={{ flex: 1, overflow: 'auto' }}>
        {adminView && isAdmin ? (
          <ClientAdmin currencySymbol={currencySymbol} />
        ) : appointmentId ? (
          <ClientVisit
            appointmentId={appointmentId}
            role={status.user?.role}
            currencySymbol={currencySymbol}
            onBack={() => setAppointmentId(null)}
            onChanged={() => setRefreshKey((k) => k + 1)}
          />
        ) : (
          <ClientQueue key={refreshKey} onOpen={(id) => setAppointmentId(id)} />
        )}
      </Box>
    </Box>
  );
};

const ClientQueue: React.FC<{ onOpen: (appointmentId: string) => void }> = ({ onOpen }) => {
  const [day, setDay] = useState(() => new Date());
  const [rows, setRows] = useState<any[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    setError('');
    const from = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, 0, 0);
    const to = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 23, 59, 59);
    const res = await ipcClient.clientAppointments(from.toISOString(), to.toISOString());
    if (res.success) setRows(Array.isArray(res.data) ? res.data : []);
    else setError(res.error || 'تعذر قراءة المواعيد');
    setBusy(false);
  }, [day]);

  useEffect(() => {
    void load();
  }, [load]);

  const shift = (days: number) => setDay((d) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, 12, 0, 0));

  return (
    <Box sx={{ p: 3 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}>
        <Typography sx={{ fontSize: 19, fontWeight: 700, flex: 1 }}>مواعيد اليوم</Typography>
        <Tooltip title="اليوم">
          <IconButton size="small" onClick={() => setDay(new Date())}>
            <Refresh fontSize="small" />
          </IconButton>
        </Tooltip>
        <IconButton size="small" onClick={() => shift(1)}>
          <ChevronRight fontSize="small" />
        </IconButton>
        <Typography sx={{ fontSize: 13, color: G.textSecondary, minWidth: 190, textAlign: 'center' }}>{dayLabel(day)}</Typography>
        <IconButton size="small" onClick={() => shift(-1)}>
          <ChevronLeft fontSize="small" />
        </IconButton>
      </Box>

      {error && (
        <Alert severity="error" sx={{ mb: 1.5, borderRadius: '10px' }} onClose={() => setError('')}>
          {error}
        </Alert>
      )}

      <Paper sx={{ border: `1px solid ${G.border}`, borderRadius: '14px', overflow: 'hidden' }}>
        {busy && !rows ? (
          <Box sx={{ p: 4, textAlign: 'center' }}>
            <CircularProgress size={24} />
          </Box>
        ) : !rows || rows.length === 0 ? (
          <Box sx={{ p: 4, textAlign: 'center', color: G.textSecondary, fontSize: 13 }}>مفيش مواعيد في اليوم ده</Box>
        ) : (
          rows.map((row, index) => (
            <Box
              key={row.id}
              component="button"
              type="button"
              onClick={() => onOpen(row.id)}
              sx={{
                display: 'flex',
                alignItems: 'center',
                gap: 1.5,
                width: '100%',
                px: 2,
                py: 1.5,
                border: 0,
                borderTop: index === 0 ? 0 : `1px solid ${G.borderSoft}`,
                bgcolor: 'transparent',
                cursor: 'pointer',
                font: 'inherit',
                textAlign: 'start',
                '&:hover': { bgcolor: G.pageAlt },
              }}
            >
              <Typography sx={{ fontVariantNumeric: 'tabular-nums', fontSize: 14, fontWeight: 700, minWidth: 52 }} dir="ltr">
                {timeOf(row.startTime)}
              </Typography>
              <Box sx={{ flex: 1 }}>
                <Typography sx={{ fontSize: 13.5, fontWeight: 600 }}>{row.patient?.displayName || '—'}</Typography>
                <Typography sx={{ fontSize: 11.5, color: G.textSecondary }}>
                  {row.reason || row.appointmentType || ''}
                  {row.dentistName ? ` · د. ${row.dentistName}` : ''}
                </Typography>
              </Box>
              <Typography
                sx={{
                  fontSize: 11.5,
                  px: 1,
                  py: 0.4,
                  borderRadius: '999px',
                  bgcolor: G.brand50,
                  color: G.brand800,
                  fontWeight: 600,
                }}
              >
                {appointmentStatusLabel(row.status)}
              </Typography>
            </Box>
          ))
        )}
      </Paper>
    </Box>
  );
};
