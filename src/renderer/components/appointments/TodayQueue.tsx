import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Paper,
  TextField,
  Typography,
} from '@mui/material';
import { CheckCircle, HowToReg, Login, PersonOff } from '@mui/icons-material';
import { ipcClient } from '../../api/ipcClient';
import { CallList } from './CallList';
import { useAuth } from '../../context/AuthContext';
import { G } from '../../theme/green';
import { formatArabicTime } from '../../utils/format';

type AppointmentStatus =
  | 'Scheduled'
  | 'Confirmed'
  | 'Arrived'
  | 'In Chair'
  | 'Completed'
  | 'Cancelled'
  | 'No-Show';

interface QueueAppointment {
  id: string;
  patientId: string;
  patientName: string;
  dentistName: string;
  startTime: string;
  endTime: string;
  status: AppointmentStatus;
  reason?: string;
}

export const STATUS_LABEL: Record<AppointmentStatus, string> = {
  Scheduled: 'محجوز',
  Confirmed: 'مؤكد',
  Arrived: 'وصل',
  'In Chair': 'على الكرسي',
  Completed: 'مكتمل',
  Cancelled: 'ملغي',
  'No-Show': 'لم يحضر',
};

export const STATUS_COLOR: Record<AppointmentStatus, { fg: string; bg: string }> = {
  Scheduled: { fg: G.info, bg: '#eef2ff' },
  Confirmed: { fg: G.brand700, bg: G.brand50 },
  Arrived: { fg: G.warn, bg: G.warnBg },
  'In Chair': { fg: '#0f766e', bg: '#e6f4f1' },
  Completed: { fg: G.textSecondary, bg: G.pageAlt },
  Cancelled: { fg: G.error, bg: G.errorBg },
  'No-Show': { fg: '#9a3412', bg: '#fdf0e7' },
};

/** Waiting patients first, finished ones last, each group in clock order. */
const RANK: Record<AppointmentStatus, number> = {
  'In Chair': 0,
  Arrived: 1,
  Scheduled: 2,
  Confirmed: 2,
  Completed: 3,
  'No-Show': 4,
  Cancelled: 4,
};

interface TodayQueueProps {
  /** Bumped by the parent after an appointment is created or edited. */
  refreshKey?: number;
  /** Lets the parent refresh the calendar after the queue changes a status. */
  onChanged?: () => void;
}

/**
 * "قائمة اليوم" — the front desk's day sheet.
 *
 * Today's appointments with the one action that is due next: check the patient in when
 * they arrive, seat them when the dentist calls them, close the visit when the dentist is
 * done, or mark a no-show. Each action writes the appointment status, so the calendar and
 * the dashboard follow without anyone re-entering anything.
 */
export const TodayQueue: React.FC<TodayQueueProps> = ({ refreshKey = 0, onChanged }) => {
  const { user, hasPermission } = useAuth();
  const [rows, setRows] = useState<QueueAppointment[]>([]);
  const [openVisits, setOpenVisits] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [closing, setClosing] = useState<{ appointment: QueueAppointment; visitId: string } | null>(null);
  const [closeNotes, setCloseNotes] = useState('');

  const canCheckIn = hasPermission('appointments:write');
  // Seating and closing are clinical acts, so the front desk does not get them.
  const canChart = hasPermission('treatments:write');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const start = new Date();
      start.setHours(0, 0, 0, 0);
      const end = new Date(start);
      end.setHours(23, 59, 59, 999);

      // Only the chair side may ask which visits are open; the front desk would be refused.
      const [apts, visits] = await Promise.all([
        ipcClient.getAppointmentsByDateRange(start.toISOString(), end.toISOString()),
        canChart
          ? ipcClient.getOpenVisits()
          : Promise.resolve({ success: true, data: [] as any[] } as any),
      ]);

      if (!apts.success) {
        setError(apts.error || 'تعذر تحميل مواعيد اليوم');
        setRows([]);
        return;
      }

      const list = (apts.data || []) as QueueAppointment[];
      setRows(list);

      const open: Record<string, string> = {};
      if (visits.success && Array.isArray(visits.data)) {
        for (const v of visits.data as any[]) {
          if (v.appointmentId) open[v.appointmentId] = v.id;
        }
      }
      setOpenVisits(open);
    } catch (e) {
      setError('تعذر تحميل مواعيد اليوم');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const sorted = useMemo(
    () =>
      [...rows].sort((a, b) => {
        const rank = RANK[a.status] - RANK[b.status];
        return rank !== 0 ? rank : a.startTime.localeCompare(b.startTime);
      }),
    [rows]
  );

  const counts = useMemo(
    () => ({
      waiting: rows.filter((r) => r.status === 'Arrived').length,
      booked: rows.filter((r) => r.status === 'Scheduled' || r.status === 'Confirmed').length,
      inChair: rows.filter((r) => r.status === 'In Chair').length,
      done: rows.filter((r) => r.status === 'Completed').length,
      noShow: rows.filter((r) => r.status === 'No-Show').length,
    }),
    [rows]
  );

  const run = async (id: string, action: () => Promise<{ success: boolean; error?: string }>, okText: string) => {
    setBusyId(id);
    setError('');
    setNotice('');
    try {
      const res = await action();
      if (!res.success) {
        setError(res.error || 'تعذر تنفيذ الخطوة');
        return;
      }
      setNotice(okText);
      await load();
      onChanged?.();
    } finally {
      setBusyId(null);
    }
  };

  const checkIn = (apt: QueueAppointment) =>
    run(apt.id, () => ipcClient.setAppointmentStatus(apt.id, 'Arrived'), `تم تسجيل وصول ${apt.patientName}`);

  const markNoShow = (apt: QueueAppointment) =>
    run(apt.id, () => ipcClient.setAppointmentStatus(apt.id, 'No-Show'), `تم تسجيل غياب ${apt.patientName}`);

  const seat = (apt: QueueAppointment) =>
    run(
      apt.id,
      () =>
        ipcClient.openVisit({
          appointmentId: apt.id,
          chiefComplaint: apt.reason || undefined,
          createdBy: user?.id || '',
        }),
      `بدأت زيارة ${apt.patientName}`
    );

  const confirmClose = async () => {
    if (!closing) return;
    const { appointment, visitId } = closing;
    setBusyId(appointment.id);
    setError('');
    try {
      const res = await ipcClient.closeVisit(visitId, closeNotes.trim() || undefined);
      if (!res.success) {
        setError(res.error || 'تعذر إنهاء الزيارة');
        return;
      }
      setClosing(null);
      setCloseNotes('');
      setNotice(`انتهت زيارة ${appointment.patientName}`);
      await load();
      onChanged?.();
    } finally {
      setBusyId(null);
    }
  };

  const actionFor = (apt: QueueAppointment) => {
    if (apt.status === 'Cancelled' || apt.status === 'Completed' || apt.status === 'No-Show') return null;

    if (apt.status === 'In Chair') {
      const visitId = openVisits[apt.id];
      if (!canChart) return null;
      return (
        <Button
          size="small"
          variant="contained"
          startIcon={<CheckCircle fontSize="small" />}
          disabled={busyId === apt.id || !visitId}
          onClick={() => {
            setClosing({ appointment: apt, visitId: visitId || '' });
            setCloseNotes('');
          }}
          sx={{ bgcolor: G.brand700, '&:hover': { bgcolor: G.brand800 } }}
        >
          إنهاء الزيارة
        </Button>
      );
    }

    if (apt.status === 'Arrived') {
      if (!canChart) {
        return <Typography sx={{ fontSize: 11.5, color: G.textSecondary }}>في الانتظار</Typography>;
      }
      return (
        <Button
          size="small"
          variant="contained"
          startIcon={<HowToReg fontSize="small" />}
          disabled={busyId === apt.id}
          onClick={() => seat(apt)}
          sx={{ bgcolor: G.brand700, '&:hover': { bgcolor: G.brand800 } }}
        >
          بدء الزيارة
        </Button>
      );
    }

    // Scheduled / Confirmed
    if (!canCheckIn) return null;
    return (
      <Box sx={{ display: 'flex', gap: 0.75, justifyContent: 'flex-end' }}>
        <Button
          size="small"
          variant="contained"
          startIcon={<Login fontSize="small" />}
          disabled={busyId === apt.id}
          onClick={() => checkIn(apt)}
          sx={{ bgcolor: G.brand700, '&:hover': { bgcolor: G.brand800 } }}
        >
          تسجيل وصول
        </Button>
        <Button
          size="small"
          variant="outlined"
          startIcon={<PersonOff fontSize="small" />}
          disabled={busyId === apt.id}
          onClick={() => markNoShow(apt)}
          sx={{ borderColor: G.border, color: G.textSecondary }}
        >
          لم يحضر
        </Button>
      </Box>
    );
  };

  const today = new Date().toLocaleDateString('ar-EG', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });

  return (
    <Paper
      sx={{
        border: `1px solid ${G.border}`,
        borderRadius: '14px',
        boxShadow: '0 1px 2px rgba(15,23,42,.04)',
        overflow: 'hidden',
        mb: 2,
      }}
    >
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1.25,
          flexWrap: 'wrap',
          px: 2,
          py: 1.25,
          borderBottom: `1px solid ${G.border}`,
        }}
      >
        <Typography sx={{ fontSize: 14, fontWeight: 700 }}>قائمة اليوم</Typography>
        <Typography sx={{ fontSize: 11.5, color: G.textSecondary }}>{today}</Typography>
        <Box sx={{ marginInlineStart: 'auto', display: 'flex', gap: 0.75, flexWrap: 'wrap' }}>
          <CountChip label="في الانتظار" value={counts.waiting} tone={STATUS_COLOR.Arrived} />
          <CountChip label="على الكرسي" value={counts.inChair} tone={STATUS_COLOR['In Chair']} />
          <CountChip label="محجوز" value={counts.booked} tone={STATUS_COLOR.Scheduled} />
          <CountChip label="انتهى" value={counts.done} tone={STATUS_COLOR.Completed} />
          {counts.noShow > 0 && <CountChip label="لم يحضر" value={counts.noShow} tone={STATUS_COLOR['No-Show']} />}
        </Box>
      </Box>

      {error && (
        <Alert severity="error" sx={{ borderRadius: 0 }} onClose={() => setError('')}>
          {error}
        </Alert>
      )}
      {notice && !error && (
        <Alert severity="success" sx={{ borderRadius: 0 }} onClose={() => setNotice('')}>
          {notice}
        </Alert>
      )}

      <CallList refreshKey={refreshKey} onChanged={() => { void load(); onChanged?.(); }} />

      {loading ? (
        <Box sx={{ p: 4, textAlign: 'center' }}>
          <CircularProgress size={24} />
        </Box>
      ) : sorted.length === 0 ? (
        <Box sx={{ p: 3, textAlign: 'center', fontSize: 12.5, color: G.textSecondary, fontWeight: 500 }}>
          لا توجد مواعيد اليوم.
        </Box>
      ) : (
        <Box>
          {sorted.map((apt, index) => {
            const tone = STATUS_COLOR[apt.status];
            return (
              <Box
                key={apt.id}
                sx={{
                  display: 'grid',
                  gridTemplateColumns: { xs: '1fr', md: '64px 1.4fr 1fr 120px auto' },
                  alignItems: 'center',
                  gap: { xs: 0.75, md: 1.5 },
                  px: 2,
                  py: 1.1,
                  borderTop: index === 0 ? 0 : `1px solid ${G.borderSoft}`,
                  bgcolor: apt.status === 'In Chair' ? '#f7fbf9' : 'transparent',
                }}
              >
                <Typography sx={{ fontSize: 13, fontWeight: 700, color: G.text, fontVariantNumeric: 'tabular-nums' }}>
                  {apt.startTime}
                </Typography>
                <Box sx={{ minWidth: 0 }}>
                  <Typography sx={{ fontSize: 13.5, fontWeight: 600 }} noWrap>
                    {apt.patientName}
                  </Typography>
                  {apt.reason ? (
                    <Typography sx={{ fontSize: 11, color: G.textMuted }} noWrap>
                      {apt.reason}
                    </Typography>
                  ) : null}
                </Box>
                <Typography sx={{ fontSize: 12, color: G.textSecondary }} noWrap>
                  {apt.dentistName}
                </Typography>
                <Chip
                  size="small"
                  label={STATUS_LABEL[apt.status]}
                  sx={{
                    justifySelf: { xs: 'start', md: 'center' },
                    bgcolor: tone.bg,
                    color: tone.fg,
                    fontWeight: 700,
                    fontSize: 11,
                    height: 24,
                  }}
                />
                <Box sx={{ justifySelf: { xs: 'stretch', md: 'end' } }}>{actionFor(apt)}</Box>
              </Box>
            );
          })}
        </Box>
      )}

      <Dialog open={!!closing} onClose={() => setClosing(null)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontSize: 16, fontWeight: 700 }}>
          إنهاء زيارة {closing?.appointment.patientName}
        </DialogTitle>
        <DialogContent>
          <Typography sx={{ fontSize: 12.5, color: G.textSecondary, mb: 1.5 }}>
            ملاحظة قصيرة عن الزيارة (اختياري). إنهاء الزيارة يعلّم الموعد كمكتمل.
          </Typography>
          <TextField
            fullWidth
            multiline
            minRows={3}
            placeholder="ما تم في الزيارة..."
            value={closeNotes}
            onChange={(e) => setCloseNotes(e.target.value)}
          />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setClosing(null)} sx={{ color: G.textSecondary }}>
            رجوع
          </Button>
          <Button
            variant="contained"
            onClick={confirmClose}
            disabled={busyId === closing?.appointment.id}
            sx={{ bgcolor: G.brand700, '&:hover': { bgcolor: G.brand800 } }}
          >
            إنهاء الزيارة
          </Button>
        </DialogActions>
      </Dialog>
    </Paper>
  );
};

const CountChip: React.FC<{ label: string; value: number; tone: { fg: string; bg: string } }> = ({
  label,
  value,
  tone,
}) => (
  <Box
    sx={{
      display: 'flex',
      alignItems: 'center',
      gap: 0.5,
      bgcolor: tone.bg,
      color: tone.fg,
      borderRadius: '8px',
      px: 1,
      py: 0.4,
      fontSize: 11.5,
      fontWeight: 600,
    }}
  >
    <span>{label}</span>
    <Box component="span" sx={{ fontWeight: 800 }}>
      {value}
    </Box>
  </Box>
);
