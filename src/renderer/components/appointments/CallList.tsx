import React, { useCallback, useEffect, useState } from 'react';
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
  TextField,
  Typography,
} from '@mui/material';
import { Phone, PhoneCallback } from '@mui/icons-material';
import { ipcClient } from '../../api/ipcClient';
import { useAuth } from '../../context/AuthContext';
import { G } from '../../theme/green';

type CallOutcome = 'confirmed' | 'no-answer' | 'running-late' | 'cancelled';

interface CallEntry {
  appointmentId: string;
  patientName: string;
  phone: string;
  startTime: string;
  status: string;
  minutesUntil: number;
  overdue: boolean;
  dueSoon: boolean;
  lastCall?: { outcome: CallOutcome; note?: string; at: string };
}

const OUTCOME_LABEL: Record<CallOutcome, string> = {
  confirmed: 'أكد الحضور',
  'no-answer': 'مردش',
  'running-late': 'جاي متأخر',
  cancelled: 'ألغى على التليفون',
};

const OUTCOME_TONE: Record<CallOutcome, { fg: string; bg: string }> = {
  confirmed: { fg: G.brand700, bg: G.brand50 },
  'no-answer': { fg: G.warn, bg: G.warnBg },
  'running-late': { fg: '#9a3412', bg: '#fdf0e7' },
  cancelled: { fg: G.error, bg: G.errorBg },
};

const OUTCOMES: CallOutcome[] = ['confirmed', 'no-answer', 'running-late', 'cancelled'];

const dueLabel = (entry: CallEntry): string => {
  if (entry.overdue) {
    const late = Math.abs(entry.minutesUntil);
    return late < 60 ? `متأخر ${late} دقيقة` : `متأخر ${Math.round(late / 60)} ساعة`;
  }
  if (entry.minutesUntil < 60) return `بعد ${entry.minutesUntil} دقيقة`;
  return `بعد ${Math.round(entry.minutesUntil / 60)} ساعة`;
};

interface CallListProps {
  refreshKey?: number;
  onChanged?: () => void;
}

/**
 * "قائمة الاتصال" — the patients the front desk still has to reach today.
 *
 * Sits next to the day sheet and lists only the appointments that have not arrived, late ones
 * first, with the phone number and a place to record what the call ended in. Nothing is sent to
 * the patient; the clinic dials and writes down the answer.
 */
export const CallList: React.FC<CallListProps> = ({ refreshKey = 0, onChanged }) => {
  const { user } = useAuth();
  const [entries, setEntries] = useState<CallEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [calling, setCalling] = useState<CallEntry | null>(null);
  const [outcome, setOutcome] = useState<CallOutcome | null>(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await ipcClient.getCallList();
      if (!response.success) {
        setError(response.error || 'تعذر تحميل قائمة الاتصال');
        setEntries([]);
        return;
      }
      setEntries((response.data || []) as CallEntry[]);
    } catch (e) {
      setError('تعذر تحميل قائمة الاتصال');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const openCall = (entry: CallEntry) => {
    setCalling(entry);
    setOutcome(entry.lastCall?.outcome ?? null);
    setNote(entry.lastCall?.note ?? '');
  };

  const save = async () => {
    if (!calling || !outcome) return;
    setSaving(true);
    setError('');
    try {
      const response = await ipcClient.recordAppointmentCall(calling.appointmentId, outcome, note.trim(), user?.id);
      if (!response.success) {
        setError(response.error || 'تعذر تسجيل الاتصال');
        return;
      }
      setNotice(`اتسجل اتصال ${calling.patientName}: ${OUTCOME_LABEL[outcome]}`);
      setCalling(null);
      await load();
      onChanged?.();
    } finally {
      setSaving(false);
    }
  };

  const due = entries.filter((entry) => entry.dueSoon);
  const later = entries.filter((entry) => !entry.dueSoon);
  const sorted = [...due.sort((a, b) => a.minutesUntil - b.minutesUntil), ...later];

  return (
    <Box sx={{ borderTop: `1px solid ${G.border}`, bgcolor: G.pageAlt, px: 2, py: 1.25 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', mb: sorted.length > 0 ? 1 : 0 }}>
        <Phone sx={{ fontSize: 16, color: G.textSecondary }} />
        <Typography sx={{ fontSize: 12.5, fontWeight: 700 }}>قائمة الاتصال</Typography>
        <Typography sx={{ fontSize: 11.5, color: G.textSecondary }}>
          المرضى اللي لسه ما وصلوش
        </Typography>
        <Box sx={{ marginInlineStart: 'auto', display: 'flex', gap: 0.75 }}>
          {due.length > 0 && (
            <Chip
              size="small"
              label={`${due.length} مستحق الآن`}
              sx={{ bgcolor: G.warnBg, color: G.warn, fontWeight: 700, fontSize: 11, height: 22 }}
            />
          )}
          <Chip
            size="small"
            variant="outlined"
            label={`${entries.length} في القائمة`}
            sx={{ fontSize: 11, height: 22 }}
          />
        </Box>
      </Box>

      {error && (
        <Alert severity="error" sx={{ mb: 1, py: 0 }} onClose={() => setError('')}>
          {error}
        </Alert>
      )}
      {notice && !error && (
        <Alert severity="success" sx={{ mb: 1, py: 0 }} onClose={() => setNotice('')}>
          {notice}
        </Alert>
      )}

      {loading ? (
        <Box sx={{ py: 1.5, textAlign: 'center' }}>
          <CircularProgress size={18} />
        </Box>
      ) : sorted.length === 0 ? (
        <Typography sx={{ fontSize: 12, color: G.textSecondary, py: 0.5 }}>
          مفيش حد محتاج اتصال دلوقتي. كل المرضى النهاردة وصلوا أو خلصوا.
        </Typography>
      ) : (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
          {sorted.map((entry) => (
            <Box
              key={entry.appointmentId}
              sx={{
                display: 'grid',
                gridTemplateColumns: { xs: '1fr', md: '58px 1.3fr 130px 120px auto' },
                alignItems: 'center',
                gap: { xs: 0.5, md: 1.25 },
                bgcolor: '#fff',
                border: `1px solid ${entry.overdue ? '#f3d6c4' : G.border}`,
                borderRadius: '10px',
                px: 1.25,
                py: 0.75,
              }}
            >
              <Typography sx={{ fontSize: 12.5, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                {entry.startTime}
              </Typography>
              <Typography sx={{ fontSize: 13, fontWeight: 600 }} noWrap>
                {entry.patientName}
              </Typography>
              <Typography dir="ltr" sx={{ fontSize: 12.5, fontWeight: 600, color: G.textSecondary, textAlign: 'right' }}>
                {entry.phone || '—'}
              </Typography>
              <Typography
                sx={{
                  fontSize: 11.5,
                  fontWeight: 600,
                  color: entry.overdue ? G.error : entry.dueSoon ? G.warn : G.textSecondary,
                }}
              >
                {dueLabel(entry)}
              </Typography>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, justifySelf: { xs: 'start', md: 'end' } }}>
                {entry.lastCall && (
                  <Chip
                    size="small"
                    label={OUTCOME_LABEL[entry.lastCall.outcome]}
                    sx={{
                      bgcolor: OUTCOME_TONE[entry.lastCall.outcome].bg,
                      color: OUTCOME_TONE[entry.lastCall.outcome].fg,
                      fontWeight: 700,
                      fontSize: 10.5,
                      height: 20,
                    }}
                  />
                )}
                <Button
                  size="small"
                  variant={entry.dueSoon ? 'contained' : 'outlined'}
                  startIcon={<PhoneCallback fontSize="small" />}
                  onClick={() => openCall(entry)}
                  sx={
                    entry.dueSoon
                      ? { bgcolor: G.brand700, '&:hover': { bgcolor: G.brand800 } }
                      : { borderColor: G.border, color: G.textSecondary }
                  }
                >
                  {entry.lastCall ? 'اتصال تاني' : 'سجل الاتصال'}
                </Button>
              </Box>
            </Box>
          ))}
        </Box>
      )}

      <Dialog open={!!calling} onClose={() => setCalling(null)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontSize: 16, fontWeight: 700 }}>اتصال بـ {calling?.patientName}</DialogTitle>
        <DialogContent>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}>
            <Typography dir="ltr" sx={{ fontSize: 18, fontWeight: 800, letterSpacing: 0.5 }}>
              {calling?.phone || '—'}
            </Typography>
            <Typography sx={{ fontSize: 12, color: G.textSecondary }}>
              موعد {calling?.startTime}
            </Typography>
          </Box>

          <Typography sx={{ fontSize: 12.5, fontWeight: 600, mb: 1 }}>النتيجة</Typography>
          <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap', mb: 2 }}>
            {OUTCOMES.map((value) => (
              <Button
                key={value}
                size="small"
                variant={outcome === value ? 'contained' : 'outlined'}
                onClick={() => setOutcome(value)}
                sx={
                  outcome === value
                    ? { bgcolor: OUTCOME_TONE[value].fg, '&:hover': { bgcolor: OUTCOME_TONE[value].fg } }
                    : { borderColor: G.border, color: G.textSecondary }
                }
              >
                {OUTCOME_LABEL[value]}
              </Button>
            ))}
          </Box>

          {outcome === 'cancelled' && (
            <Alert severity="warning" sx={{ mb: 2, py: 0.5 }}>
              الموعد هيتلغي ويفضى الميعاد في الجدول.
            </Alert>
          )}

          <TextField
            fullWidth
            multiline
            minRows={2}
            label="ملاحظة (اختياري)"
            placeholder="مثال: هيتأخر ربع ساعة، أو طلب يغير الميعاد"
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setCalling(null)} sx={{ color: G.textSecondary }}>
            رجوع
          </Button>
          <Button
            variant="contained"
            disabled={!outcome || saving}
            onClick={save}
            sx={{ bgcolor: G.brand700, '&:hover': { bgcolor: G.brand800 } }}
          >
            حفظ
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};
