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
  MenuItem,
  Paper,
  TextField,
  Typography,
} from '@mui/material';
import { Add, EventAvailable, NotificationsActive, PersonRemove } from '@mui/icons-material';
import { ipcClient } from '../../api/ipcClient';
import { useAuth } from '../../context/AuthContext';
import { G } from '../../theme/green';
import { formatArabicDate } from '../../utils/format';

interface Recall {
  id: string;
  patientId: string;
  patientName: string;
  phone: string;
  dueDate: string;
  reason: string;
  daysUntil: number;
  overdue: boolean;
}

interface Waiting {
  id: string;
  patientId: string;
  patientName: string;
  phone: string;
  reason?: string;
  urgency: 'low' | 'normal' | 'high';
  preferredWindow?: string;
  waitingDays: number;
}

interface PatientOption {
  id: string;
  firstName: string;
  lastName: string;
  phone?: string;
}

const RECALL_REASONS = [
  'فحص دوري',
  'متابعة حشو',
  'متابعة علاج جذور',
  'متابعة تقويم',
  'تنظيف جير',
  'تركيبة أو زرعة',
];

const WAITING_WINDOWS = ['صباح', 'بعد الظهر', 'أي وقت'];

const URGENCY_LABEL: Record<Waiting['urgency'], string> = {
  high: 'مستعجل',
  normal: 'عادي',
  low: 'مرن',
};

const URGENCY_TONE: Record<Waiting['urgency'], { fg: string; bg: string }> = {
  high: { fg: G.error, bg: G.errorBg },
  normal: { fg: G.brand700, bg: G.brand50 },
  low: { fg: G.textSecondary, bg: G.pageAlt },
};

const todayKey = (): string => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

const dueLabel = (recall: Recall): string => {
  if (recall.overdue) {
    const days = Math.abs(recall.daysUntil);
    return days === 0 ? 'متأخر' : days === 1 ? 'متأخر يوم' : `متأخر ${days} يوم`;
  }
  if (recall.daysUntil === 0) return 'النهاردة';
  return recall.daysUntil === 1 ? 'بكرة' : `بعد ${recall.daysUntil} يوم`;
};

/**
 * "المتابعة" — the two lists the clinic keeps on paper.
 *
 * الاستدعاءات: patients who should come back by a date (check-up, filling review, ortho review).
 * قائمة الانتظار: patients who want an earlier slot if one frees up.
 */
export const FollowUpsPage: React.FC = () => {
  const { user } = useAuth();
  const [recalls, setRecalls] = useState<Recall[]>([]);
  const [waiting, setWaiting] = useState<Waiting[]>([]);
  const [patients, setPatients] = useState<PatientOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const [recallOpen, setRecallOpen] = useState(false);
  const [recallPatient, setRecallPatient] = useState('');
  const [recallDate, setRecallDate] = useState(todayKey());
  const [recallReason, setRecallReason] = useState(RECALL_REASONS[0]);
  const [recallNotes, setRecallNotes] = useState('');

  const [waitingOpen, setWaitingOpen] = useState(false);
  const [waitingPatient, setWaitingPatient] = useState('');
  const [waitingUrgency, setWaitingUrgency] = useState<Waiting['urgency']>('normal');
  const [waitingWindow, setWaitingWindow] = useState('أي وقت');
  const [waitingReason, setWaitingReason] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [recallRes, waitingRes, patientRes] = await Promise.all([
        ipcClient.listDueRecalls(60),
        ipcClient.listWaiting(),
        ipcClient.searchPatients({}),
      ]);

      if (!recallRes.success) setError(recallRes.error || 'تعذر تحميل الاستدعاءات');
      else setRecalls((recallRes.data || []) as Recall[]);

      if (!waitingRes.success) setError(waitingRes.error || 'تعذر تحميل قائمة الانتظار');
      else setWaiting((waitingRes.data || []) as Waiting[]);

      if (patientRes.success) setPatients((patientRes.data || []) as PatientOption[]);
    } catch (e) {
      setError('تعذر تحميل المتابعات');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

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
    } finally {
      setBusyId(null);
    }
  };

  const saveRecall = async () => {
    if (!recallPatient) return;
    setBusyId('new-recall');
    setError('');
    try {
      const res = await ipcClient.createRecall({
        patientId: recallPatient,
        dueDate: recallDate,
        reason: recallReason,
        notes: recallNotes.trim() || undefined,
        createdBy: user?.id,
      });
      if (!res.success) {
        setError(res.error || 'تعذر إضافة المتابعة');
        return;
      }
      setRecallOpen(false);
      setRecallNotes('');
      setNotice('اتضافت متابعة جديدة');
      await load();
    } finally {
      setBusyId(null);
    }
  };

  const saveWaiting = async () => {
    if (!waitingPatient) return;
    setBusyId('new-waiting');
    setError('');
    try {
      const res = await ipcClient.addToWaitingList({
        patientId: waitingPatient,
        reason: waitingReason.trim() || undefined,
        urgency: waitingUrgency,
        preferredWindow: waitingWindow,
        createdBy: user?.id,
      });
      if (!res.success) {
        setError(res.error || 'تعذر إضافة المريض لقائمة الانتظار');
        return;
      }
      setWaitingOpen(false);
      setWaitingReason('');
      setNotice('المريض اتضاف لقائمة الانتظار');
      await load();
    } finally {
      setBusyId(null);
    }
  };

  const patientName = (id: string): string => {
    const found = patients.find((patient) => patient.id === id);
    return found ? `${found.firstName} ${found.lastName}`.trim() : '';
  };

  return (
    <Box>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, flexWrap: 'wrap', mb: 1.75 }}>
        <Box>
          <Typography sx={{ fontSize: 20, fontWeight: 700, lineHeight: 1.25 }}>المتابعة</Typography>
          <Typography sx={{ fontSize: 12, color: G.textSecondary, mt: '3px' }}>
            مرضى المفروض يرجعوا للعيادة، ومرضى مستنيين ميعاد يفضى
          </Typography>
        </Box>
        <Box sx={{ marginInlineStart: 'auto', display: 'flex', gap: 1 }}>
          <Button variant="outlined" startIcon={<Add fontSize="small" />} onClick={() => setRecallOpen(true)}>
            متابعة جديدة
          </Button>
          <Button
            variant="contained"
            startIcon={<NotificationsActive fontSize="small" />}
            onClick={() => setWaitingOpen(true)}
            sx={{ bgcolor: G.brand700, '&:hover': { bgcolor: G.brand800 } }}
          >
            ضيف لقائمة الانتظار
          </Button>
        </Box>
      </Box>

      {error && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>
          {error}
        </Alert>
      )}
      {notice && !error && (
        <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice('')}>
          {notice}
        </Alert>
      )}

      {loading ? (
        <Box sx={{ p: 5, textAlign: 'center' }}>
          <CircularProgress size={24} />
        </Box>
      ) : (
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', lg: '1.15fr 1fr' } }}>
          <Paper sx={{ border: `1px solid ${G.border}`, borderRadius: '14px', overflow: 'hidden' }}>
            <Box sx={{ px: 2, py: 1.25, borderBottom: `1px solid ${G.border}`, display: 'flex', gap: 1, alignItems: 'center' }}>
              <Typography sx={{ fontSize: 14, fontWeight: 700 }}>الاستدعاءات</Typography>
              <Chip size="small" variant="outlined" label={`${recalls.length}`} sx={{ height: 20, fontSize: 11 }} />
              <Typography sx={{ fontSize: 11.5, color: G.textSecondary }}>
                المستحق خلال ٦٠ يوم
              </Typography>
            </Box>

            {recalls.length === 0 ? (
              <Box sx={{ p: 3, textAlign: 'center', fontSize: 12.5, color: G.textSecondary }}>
                مفيش متابعات مستحقة دلوقتي.
              </Box>
            ) : (
              recalls.map((recall, index) => (
                <Box
                  key={recall.id}
                  sx={{
                    display: 'grid',
                    gridTemplateColumns: { xs: '1fr', md: '1.2fr 120px 100px auto' },
                    gap: { xs: 0.5, md: 1.25 },
                    alignItems: 'center',
                    px: 2,
                    py: 1.1,
                    borderTop: index === 0 ? 0 : `1px solid ${G.borderSoft}`,
                  }}
                >
                  <Box sx={{ minWidth: 0 }}>
                    <Typography sx={{ fontSize: 13.5, fontWeight: 600 }} noWrap>
                      {recall.patientName}
                    </Typography>
                    <Typography sx={{ fontSize: 11.5, color: G.textSecondary }} noWrap>
                      {recall.reason} · {recall.phone || 'بدون رقم'}
                    </Typography>
                  </Box>
                  <Typography sx={{ fontSize: 11.5, color: G.textSecondary }}>
                    {formatArabicDate(recall.dueDate)}
                  </Typography>
                  <Chip
                    size="small"
                    label={dueLabel(recall)}
                    sx={{
                      justifySelf: { xs: 'start', md: 'center' },
                      height: 22,
                      fontSize: 11,
                      fontWeight: 700,
                      bgcolor: recall.overdue ? G.errorBg : G.warnBg,
                      color: recall.overdue ? G.error : G.warn,
                    }}
                  />
                  <Box sx={{ display: 'flex', gap: 0.75, justifySelf: { xs: 'start', md: 'end' }, flexWrap: 'wrap' }}>
                    <Button
                      size="small"
                      variant="contained"
                      disabled={busyId === recall.id}
                      onClick={() =>
                        run(recall.id, () => ipcClient.setRecallStatus(recall.id, 'booked'), `اتحجز ميعاد ${recall.patientName}`)
                      }
                      sx={{ bgcolor: G.brand700, '&:hover': { bgcolor: G.brand800 } }}
                    >
                      اتحجز
                    </Button>
                    <Button
                      size="small"
                      variant="outlined"
                      disabled={busyId === recall.id}
                      onClick={() => run(recall.id, () => ipcClient.setRecallStatus(recall.id, 'done'), `تمت متابعة ${recall.patientName}`)}
                      sx={{ borderColor: G.border, color: G.textSecondary }}
                    >
                      تم
                    </Button>
                  </Box>
                </Box>
              ))
            )}
          </Paper>

          <Paper sx={{ border: `1px solid ${G.border}`, borderRadius: '14px', overflow: 'hidden' }}>
            <Box sx={{ px: 2, py: 1.25, borderBottom: `1px solid ${G.border}`, display: 'flex', gap: 1, alignItems: 'center' }}>
              <Typography sx={{ fontSize: 14, fontWeight: 700 }}>قائمة الانتظار</Typography>
              <Chip size="small" variant="outlined" label={`${waiting.length}`} sx={{ height: 20, fontSize: 11 }} />
              <Typography sx={{ fontSize: 11.5, color: G.textSecondary }}>
                المستعجل الأول
              </Typography>
            </Box>

            {waiting.length === 0 ? (
              <Box sx={{ p: 3, textAlign: 'center', fontSize: 12.5, color: G.textSecondary }}>
                مفيش حد مستني ميعاد دلوقتي.
              </Box>
            ) : (
              waiting.map((entry, index) => (
                <Box
                  key={entry.id}
                  sx={{
                    display: 'grid',
                    gridTemplateColumns: { xs: '1fr', md: '1.2fr 100px auto' },
                    gap: { xs: 0.5, md: 1.25 },
                    alignItems: 'center',
                    px: 2,
                    py: 1.1,
                    borderTop: index === 0 ? 0 : `1px solid ${G.borderSoft}`,
                  }}
                >
                  <Box sx={{ minWidth: 0 }}>
                    <Typography sx={{ fontSize: 13.5, fontWeight: 600 }} noWrap>
                      {entry.patientName}
                    </Typography>
                    <Typography sx={{ fontSize: 11.5, color: G.textSecondary }} noWrap>
                      {entry.preferredWindow || 'أي وقت'}
                      {entry.reason ? ` · ${entry.reason}` : ''} · مستني {entry.waitingDays} يوم
                    </Typography>
                  </Box>
                  <Chip
                    size="small"
                    label={URGENCY_LABEL[entry.urgency]}
                    sx={{
                      justifySelf: { xs: 'start', md: 'center' },
                      height: 22,
                      fontSize: 11,
                      fontWeight: 700,
                      bgcolor: URGENCY_TONE[entry.urgency].bg,
                      color: URGENCY_TONE[entry.urgency].fg,
                    }}
                  />
                  <Box sx={{ display: 'flex', gap: 0.75, justifySelf: { xs: 'start', md: 'end' }, flexWrap: 'wrap' }}>
                    <Button
                      size="small"
                      variant="contained"
                      startIcon={<EventAvailable fontSize="small" />}
                      disabled={busyId === entry.id}
                      onClick={() => run(entry.id, () => ipcClient.setWaitingStatus(entry.id, 'booked'), `اتحجز ميعاد ${entry.patientName}`)}
                      sx={{ bgcolor: G.brand700, '&:hover': { bgcolor: G.brand800 } }}
                    >
                      اتحجز
                    </Button>
                    <Button
                      size="small"
                      variant="outlined"
                      startIcon={<PersonRemove fontSize="small" />}
                      disabled={busyId === entry.id}
                      onClick={() => run(entry.id, () => ipcClient.setWaitingStatus(entry.id, 'removed'), `اتشال ${entry.patientName} من القائمة`)}
                      sx={{ borderColor: G.border, color: G.textSecondary }}
                    >
                      شيله
                    </Button>
                  </Box>
                </Box>
              ))
            )}
          </Paper>
        </Box>
      )}

      <Dialog open={recallOpen} onClose={() => setRecallOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontSize: 16, fontWeight: 700 }}>متابعة جديدة</DialogTitle>
        <DialogContent>
          <TextField
            select
            fullWidth
            label="المريض"
            value={recallPatient}
            onChange={(event) => setRecallPatient(event.target.value)}
            sx={{ mt: 1, mb: 2 }}
          >
            {patients.map((patient) => (
              <MenuItem key={patient.id} value={patient.id}>
                {`${patient.firstName} ${patient.lastName}`.trim()}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            fullWidth
            type="date"
            label="تاريخ المتابعة"
            value={recallDate}
            onChange={(event) => setRecallDate(event.target.value)}
            InputLabelProps={{ shrink: true }}
            sx={{ mb: 2 }}
          />
          <TextField
            select
            fullWidth
            label="السبب"
            value={recallReason}
            onChange={(event) => setRecallReason(event.target.value)}
            sx={{ mb: 2 }}
          >
            {RECALL_REASONS.map((reason) => (
              <MenuItem key={reason} value={reason}>
                {reason}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            fullWidth
            multiline
            minRows={2}
            label="ملاحظة (اختياري)"
            value={recallNotes}
            onChange={(event) => setRecallNotes(event.target.value)}
          />
          {recallPatient && (
            <Typography sx={{ fontSize: 11.5, color: G.textSecondary, mt: 1.5 }}>
              هيتضاف: {patientName(recallPatient)} — {recallReason}
            </Typography>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setRecallOpen(false)} sx={{ color: G.textSecondary }}>
            إلغاء
          </Button>
          <Button
            variant="contained"
            disabled={!recallPatient || busyId === 'new-recall'}
            onClick={saveRecall}
            sx={{ bgcolor: G.brand700, '&:hover': { bgcolor: G.brand800 } }}
          >
            إضافة
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={waitingOpen} onClose={() => setWaitingOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontSize: 16, fontWeight: 700 }}>ضيف لقائمة الانتظار</DialogTitle>
        <DialogContent>
          <TextField
            select
            fullWidth
            label="المريض"
            value={waitingPatient}
            onChange={(event) => setWaitingPatient(event.target.value)}
            sx={{ mt: 1, mb: 2 }}
          >
            {patients.map((patient) => (
              <MenuItem key={patient.id} value={patient.id}>
                {`${patient.firstName} ${patient.lastName}`.trim()}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            select
            fullWidth
            label="الأولوية"
            value={waitingUrgency}
            onChange={(event) => setWaitingUrgency(event.target.value as Waiting['urgency'])}
            sx={{ mb: 2 }}
          >
            <MenuItem value="high">مستعجل</MenuItem>
            <MenuItem value="normal">عادي</MenuItem>
            <MenuItem value="low">مرن</MenuItem>
          </TextField>
          <TextField
            select
            fullWidth
            label="يفضل"
            value={waitingWindow}
            onChange={(event) => setWaitingWindow(event.target.value)}
            sx={{ mb: 2 }}
          >
            {WAITING_WINDOWS.map((window) => (
              <MenuItem key={window} value={window}>
                {window}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            fullWidth
            label="ملاحظة (اختياري)"
            value={waitingReason}
            onChange={(event) => setWaitingReason(event.target.value)}
            placeholder="مثال: عايز ميعاد بدري، أو أي حاجة تلاقيها"
          />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setWaitingOpen(false)} sx={{ color: G.textSecondary }}>
            إلغاء
          </Button>
          <Button
            variant="contained"
            disabled={!waitingPatient || busyId === 'new-waiting'}
            onClick={saveWaiting}
            sx={{ bgcolor: G.brand700, '&:hover': { bgcolor: G.brand800 } }}
          >
            إضافة
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};
