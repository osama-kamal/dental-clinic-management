import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  MenuItem,
  Paper,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { ArrowForward, CheckCircle, PlayArrow, Save, Stop } from '@mui/icons-material';
import { ipcClient } from '../../api/ipcClient';
import { G } from '../../theme/green';
import { appointmentStatusLabel } from '../appointments/statusLabels';
import { invoiceStatusLabel } from '../billing/invoiceStatus';
import { reconcileChart } from '../../utils/saveOutcome';
import { DentalChartPanel } from '../dental-chart/DentalChartPanel';

const pad = (n: number) => String(n).padStart(2, '0');
const dateLabel = (iso?: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
};
const timeLabel = (iso?: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
/** The stored values stay English; only what a person reads is translated. */
const TREATMENT_STATUS_LABEL: Record<string, string> = {
  Planned: 'مخطط',
  'In Progress': 'قيد التنفيذ',
  Completed: 'مكتمل',
  Cancelled: 'ملغي',
};
const treatmentStatusLabel = (status: string) => TREATMENT_STATUS_LABEL[status] || status;

const money = (n: number, symbol: string) => `${Number(n || 0).toLocaleString('ar-EG')} ${symbol}`.trim();

interface ClientVisitProps {
  appointmentId: string;
  role?: string;
  currencySymbol: string;
  onBack: () => void;
  onChanged: () => void;
}

/**
 * One booking as the second computer shows it: what the desk wrote at intake, the visit the doctor
 * runs (chart, visit, notes) and the payment status as figures. Nothing here takes or changes money;
 * collection stays at reception.
 */
export const ClientVisit: React.FC<ClientVisitProps> = ({ appointmentId, role, currencySymbol, onBack, onChanged }) => {
  const clinical = role === 'Dentist' || role === 'Administrator';
  const [detail, setDetail] = useState<any>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'data' | 'clinical' | 'payment'>('data');

  const load = useCallback(async () => {
    const res = await ipcClient.clientAppointment(appointmentId);
    if (res.success) setDetail(res.data);
    else setError(res.error || 'تعذر قراءة الحجز');
  }, [appointmentId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (error) {
    return (
      <Box sx={{ p: 3 }}>
        <Button startIcon={<ArrowForward />} onClick={onBack} sx={{ mb: 2 }}>
          رجوع
        </Button>
        <Alert severity="error" sx={{ borderRadius: '10px' }}>
          {error}
        </Alert>
      </Box>
    );
  }

  if (!detail) {
    return (
      <Box sx={{ p: 6, textAlign: 'center' }}>
        <CircularProgress size={26} />
      </Box>
    );
  }

  const patient = detail.patient || {};

  return (
    <Box sx={{ p: 3 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 2 }}>
        <Button startIcon={<ArrowForward />} onClick={onBack} sx={{ color: G.textSecondary, fontSize: 12.5 }}>
          رجوع
        </Button>
        <Box sx={{ flex: 1 }}>
          <Typography sx={{ fontSize: 19, fontWeight: 700 }}>
            {`${patient.firstName || ''} ${patient.lastName || ''}`.trim() || 'مريض'}
          </Typography>
          <Typography sx={{ fontSize: 12, color: G.textSecondary }}>
            ملف {patient.fileNumber || '—'} · {timeLabel(detail.startTime)} · {appointmentStatusLabel(detail.status)}
            {detail.dentistName ? ` · د. ${detail.dentistName}` : ''}
          </Typography>
        </Box>
      </Box>

      <Paper sx={{ border: `1px solid ${G.border}`, borderRadius: '14px', mb: 2 }}>
        <Tabs
          value={tab}
          onChange={(_, value) => setTab(value)}
          variant="scrollable"
          sx={{ borderBottom: `1px solid ${G.borderSoft}`, minHeight: 44, '& .MuiTab-root': { minHeight: 44, fontSize: 13, fontWeight: 600 } }}
        >
          <Tab value="data" label="بيانات الحجز" />
          {clinical && <Tab value="clinical" label="الكشف والعلاج" />}
          {clinical && <Tab value="payment" label="حالة الدفع" />}
        </Tabs>

        <Box sx={{ p: 2.5 }}>
          {tab === 'data' && <IntakePanel detail={detail} patient={patient} clinical={clinical} />}
          {tab === 'clinical' && clinical && (
            <ClinicalPanel appointmentId={appointmentId} patient={patient} dentistId={detail.dentistId} onChanged={onChanged} />
          )}
          {tab === 'payment' && clinical && <PaymentPanel patientId={patient.id} currencySymbol={currencySymbol} />}
        </Box>
      </Paper>
    </Box>
  );
};

const Field: React.FC<{ label: string; value?: React.ReactNode; ltr?: boolean }> = ({ label, value, ltr }) => (
  <Box sx={{ mb: 1.25 }}>
    <Typography sx={{ fontSize: 11, color: G.textMuted, mb: 0.2 }}>{label}</Typography>
    <Typography sx={{ fontSize: 13.5 }} dir={ltr ? 'ltr' : undefined} style={ltr ? { textAlign: 'right' } : undefined}>
      {value || '—'}
    </Typography>
  </Box>
);

const IntakePanel: React.FC<{ detail: any; patient: any; clinical: boolean }> = ({ detail, patient, clinical }) => (
  <Box sx={{ display: 'flex', gap: 3, flexWrap: 'wrap' }}>
    <Box sx={{ flex: 1, minWidth: 220 }}>
      <Field label="سبب الزيارة" value={detail.reason} />
      <Field label="نوع الحجز" value={detail.appointmentType} />
      <Field label="الهاتف" value={patient.phone} ltr />
      <Field label="تاريخ الميلاد" value={dateLabel(patient.dateOfBirth)} ltr />
      <Field label="العنوان" value={patient.address} />
      <Field label="رقم الطوارئ" value={patient.emergencyContact} ltr />
    </Box>
    {clinical && (
      <Box sx={{ flex: 1, minWidth: 220 }}>
        <Field label="الحساسية" value={(patient.allergies || []).join('، ')} />
        <Field label="أمراض مزمنة" value={(patient.medicalConditions || []).join('، ')} />
        <Field label="أدوية حالية" value={(patient.currentMedications || []).join('، ')} />
      </Box>
    )}
  </Box>
);

const ClinicalPanel: React.FC<{ appointmentId: string; patient: any; dentistId?: string; onChanged: () => void }> = ({
  appointmentId,
  patient,
  dentistId,
  onChanged,
}) => (
  <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
    <VisitPanel appointmentId={appointmentId} patientId={patient.id} dentistId={dentistId} onChanged={onChanged} />
    <ClientChart patientId={patient.id} />
    <NotesPanel patientId={patient.id} />
  </Box>
);

const VisitPanel: React.FC<{ appointmentId: string; patientId: string; dentistId?: string; onChanged: () => void }> = ({
  appointmentId,
  patientId,
  dentistId,
  onChanged,
}) => {
  const [visit, setVisit] = useState<any>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [closingNotes, setClosingNotes] = useState('');
  const [treatments, setTreatments] = useState<any[]>([]);
  const [tooth, setTooth] = useState('');
  const [treatmentType, setTreatmentType] = useState('حشو');
  const [cost, setCost] = useState('');
  const [treatmentNotes, setTreatmentNotes] = useState('');
  const [treatmentError, setTreatmentError] = useState('');
  const [recording, setRecording] = useState(false);
  // What each treatment type normally uses, set by the administrator on the main computer.
  const [materialDefaults, setMaterialDefaults] = useState<any[]>([]);
  // The quantities this visit actually used: start from the defaults, the doctor can change them.
  const [usedMaterials, setUsedMaterials] = useState<Record<string, string>>({});
  // One id per recording attempt: a retry after a lost answer is the same treatment, not a second one.
  const requestId = useRef<string | null>(null);

  const load = useCallback(async () => {
    const res = await ipcClient.clientVisitForAppointment(appointmentId);
    if (res.success) setVisit(res.data);
    setLoaded(true);
  }, [appointmentId]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadTreatments = useCallback(async (visitId: string) => {
    const res = await ipcClient.clientVisitTreatments(visitId);
    if (res.success) setTreatments(Array.isArray(res.data) ? res.data : []);
  }, []);

  useEffect(() => {
    if (visit?.id) void loadTreatments(visit.id);
  }, [visit?.id, loadTreatments]);

  useEffect(() => {
    (async () => {
      const res = await ipcClient.clientTreatmentDefaults();
      if (res.success) setMaterialDefaults(Array.isArray(res.data) ? res.data : []);
    })();
  }, []);

  // The materials mapped to the chosen treatment, with the usual quantity filled in.
  const mappedMaterials = materialDefaults.filter((d) => d.code === treatmentType);
  useEffect(() => {
    setUsedMaterials((current) => {
      const next: Record<string, string> = {};
      for (const m of mappedMaterials) {
        next[m.itemId] = current[m.itemId] ?? String(m.quantity);
      }
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [treatmentType, materialDefaults.length]);

  const recordTreatment = async () => {
    if (!visit) return;
    const toothNumber = Number(tooth);
    if (!Number.isInteger(toothNumber) || toothNumber < 11 || toothNumber > 85) {
      setTreatmentError('اكتب رقم السن (١١ إلى ٤٨)');
      return;
    }
    const estimatedCost = Number(cost);
    if (!Number.isFinite(estimatedCost) || estimatedCost < 0) {
      setTreatmentError('اكتب تكلفة صحيحة');
      return;
    }
    setRecording(true);
    setTreatmentError('');
    if (!requestId.current) requestId.current = `${visit.id}-${crypto.randomUUID()}`;
    const materialsUsed = mappedMaterials
      .map((m) => ({ itemId: m.itemId, quantity: Number(usedMaterials[m.itemId]) }))
      .filter((m) => Number.isFinite(m.quantity) && m.quantity > 0);
    const res = await ipcClient.clientRecordTreatments(
      visit.id,
      [{
        code: treatmentType,
        description: treatmentType,
        toothNumber,
        estimatedCost,
        notes: treatmentNotes.trim() || undefined,
        materialsUsed: materialsUsed.length ? materialsUsed : undefined,
      }],
      requestId.current
    );
    if (res.success) {
      requestId.current = null;
      setTreatments(Array.isArray(res.data) ? res.data : []);
      setTooth('');
      setCost('');
      setTreatmentNotes('');
      setUsedMaterials({});
      onChanged();
    } else {
      const message = res.error || '';
      // The service speaks English; a person reads Arabic.
      setTreatmentError(
        /visit is closed/i.test(message)
          ? 'الزيارة اتقفلت. سجّل العلاج في زيارة مفتوحة.'
          : /At least one treatment|required/i.test(message)
          ? 'اكتب بيانات العلاج'
          : 'تعذر تسجيل العلاج'
      );
    }
    setRecording(false);
  };

  const open = async () => {
    setBusy(true);
    setError('');
    const res = await ipcClient.clientOpenVisit({ appointmentId, patientId, dentistId });
    if (res.success) {
      setVisit(res.data);
      onChanged();
    } else {
      setError(res.error || 'تعذر فتح الزيارة');
    }
    setBusy(false);
  };

  const close = async () => {
    if (!visit) return;
    setBusy(true);
    setError('');
    const res = await ipcClient.clientCloseVisit(visit.id, closingNotes.trim() || undefined);
    if (res.success) {
      setVisit(res.data);
      setClosingNotes('');
      onChanged();
    } else {
      setError(res.error || 'تعذر إنهاء الزيارة');
    }
    setBusy(false);
  };

  if (!loaded) return null;

  return (
    <Paper variant="outlined" sx={{ border: `1px solid ${G.border}`, borderRadius: '12px', p: 2 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: visit ? 1.5 : 0 }}>
        <Typography sx={{ fontSize: 13.5, fontWeight: 700, flex: 1 }}>الزيارة</Typography>
        {!visit && (
          <Button size="small" variant="contained" startIcon={<PlayArrow />} onClick={open} disabled={busy}>
            بدء الزيارة
          </Button>
        )}
        {visit && visit.status === 'Open' && (
          <Typography sx={{ fontSize: 12, color: G.brand700, fontWeight: 600 }}>
            بدأت {timeLabel(visit.startedAt)}
          </Typography>
        )}
        {visit && visit.status !== 'Open' && (
          <Typography sx={{ fontSize: 12, color: G.textSecondary }}>
            <CheckCircle sx={{ fontSize: 14, verticalAlign: 'middle', color: G.brand600 }} /> انتهت {timeLabel(visit.closedAt)}
          </Typography>
        )}
      </Box>

      {error && (
        <Alert severity="error" sx={{ mb: 1.5, borderRadius: '10px' }}>
          {error}
        </Alert>
      )}

      {visit && visit.status === 'Open' && (
        <>
          <TextField
            fullWidth
            size="small"
            multiline
            minRows={2}
            label="ملاحظات إنهاء الزيارة (اختياري)"
            value={closingNotes}
            onChange={(e) => setClosingNotes(e.target.value)}
            sx={{ mb: 1 }}
          />
          <Button size="small" variant="outlined" startIcon={<Stop />} onClick={close} disabled={busy}>
            إنهاء الزيارة
          </Button>
        </>
      )}

      {visit && (
        <Box sx={{ mt: 2, pt: 2, borderTop: `1px solid ${G.borderSoft}` }}>
          <Typography sx={{ fontSize: 13, fontWeight: 700, mb: 1 }}>العلاجات المسجلة</Typography>
          {treatments.length === 0 ? (
            <Typography sx={{ fontSize: 12.5, color: G.textSecondary, mb: 1.5 }}>مفيش علاجات مسجلة في الزيارة دي.</Typography>
          ) : (
            treatments.map((t) => (
              <Box key={t.id} sx={{ display: 'flex', gap: 1.5, py: 0.8, borderBottom: `1px solid ${G.borderSoft}` }}>
                <Typography sx={{ fontSize: 13, flex: 1 }}>
                  {t.description}
                  {t.toothNumber ? ` · سن ${t.toothNumber}` : ''}
                </Typography>
                <Typography sx={{ fontSize: 12.5, color: G.textSecondary }}>{treatmentStatusLabel(t.status)}</Typography>
              </Box>
            ))
          )}

          {treatmentError && (
            <Alert severity="error" sx={{ mb: 1.5, borderRadius: '10px' }}>
              {treatmentError}
            </Alert>
          )}

          <Box sx={{ display: 'flex', gap: 1, alignItems: 'flex-start', flexWrap: 'wrap', mt: 1 }}>
            <TextField
              size="small"
              label="رقم السن"
              value={tooth}
              onChange={(e) => setTooth(e.target.value.replace(/[^0-9]/g, '').slice(0, 2))}
              inputProps={{ dir: 'ltr' }}
              sx={{ width: 100 }}
            />
            <TextField select size="small" label="العلاج" value={treatmentType} onChange={(e) => setTreatmentType(e.target.value)} sx={{ width: 140 }}>
              {['حشو', 'تنظيف', 'خلع', 'علاج عصب', 'تركيب تاج', 'زرعة', 'كشف'].map((t) => (
                <MenuItem key={t} value={t}>
                  {t}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              size="small"
              label="التكلفة"
              value={cost}
              onChange={(e) => setCost(e.target.value.replace(/[^0-9.]/g, '').slice(0, 8))}
              inputProps={{ dir: 'ltr' }}
              sx={{ width: 120 }}
            />
            <TextField
              size="small"
              label="ملاحظات"
              value={treatmentNotes}
              onChange={(e) => setTreatmentNotes(e.target.value)}
              sx={{ flex: 1, minWidth: 160 }}
            />
            <Button variant="outlined" onClick={recordTreatment} disabled={recording || !tooth || !cost}>
              تسجيل العلاج
            </Button>
          </Box>
          {mappedMaterials.length > 0 && (
            <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap', mt: 1.5 }}>
              <Typography sx={{ fontSize: 12.5, color: G.textSecondary }}>خامات بتتخصم من المخزون:</Typography>
              {mappedMaterials.map((m) => (
                <TextField
                  key={m.itemId}
                  size="small"
                  label={`${m.name} (${m.unit})`}
                  value={usedMaterials[m.itemId] ?? ''}
                  onChange={(e) =>
                    setUsedMaterials((current) => ({ ...current, [m.itemId]: e.target.value.replace(/[^0-9.]/g, '').slice(0, 6) }))
                  }
                  inputProps={{ dir: 'ltr' }}
                  sx={{ width: 170 }}
                />
              ))}
            </Box>
          )}
        </Box>
      )}
    </Paper>
  );
};

const ClientChart: React.FC<{ patientId: string }> = ({ patientId }) => {
  const [record, setRecord] = useState<{ chart: any; revision: number } | null>(null);
  const [draft, setDraft] = useState<any>(null);
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'conflict' | 'unknown' | 'error'>('idle');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const res = await ipcClient.clientChart(patientId);
    if (res.success) {
      setRecord({ chart: res.data?.chart ?? null, revision: Number(res.data?.revision ?? 0) });
      setDraft(null);
      setState('idle');
      setMessage('');
    } else {
      setState('error');
      setMessage(res.error || 'تعذر قراءة ملف الأسنان');
    }
    setLoading(false);
  }, [patientId]);

  useEffect(() => {
    void load();
  }, [load]);

  /**
   * A save whose answer was lost, or a save the host refused because someone else wrote first: ask
   * the host what it holds now and decide, instead of guessing or writing over the other edit.
   */
  const resolve = async () => {
    if (!record || !draft) return;
    const host = await ipcClient.clientChart(patientId);
    if (!host.success) {
      setState('unknown');
      setMessage('لسه مش عارفين. الجهاز الرئيسي مش بيرد.');
      return;
    }
    const verdict = reconcileChart(host.data?.chart ?? null, record.chart, draft);
    if (verdict === 'saved') {
      setRecord({ chart: host.data?.chart ?? null, revision: Number(host.data?.revision ?? 0) });
      setDraft(null);
      setState('saved');
      setMessage('اتحفظ فعلاً على الجهاز الرئيسي.');
      return;
    }
    if (verdict === 'resend') {
      const retry = await ipcClient.clientSaveChart(patientId, draft, Number(host.data?.revision ?? 0));
      if (retry.success) {
        setRecord({ chart: retry.data.chart, revision: retry.data.revision });
        setDraft(null);
        setState('saved');
        setMessage('اتحفظ.');
        return;
      }
      setState('unknown');
      setMessage('إعادة الإرسال لم تنجح. التعديل لسه على الشاشة.');
      return;
    }
    setState('conflict');
    setMessage('حد تاني حفظ تعديل على نفس الملف. تعديلك لسه على الشاشة ومش محفوظ.');
  };

  const save = async () => {
    if (!record || !draft) return;
    setState('saving');
    setMessage('');
    const res = await ipcClient.clientSaveChart(patientId, draft, record.revision);
    if (res.success) {
      setRecord({ chart: res.data.chart, revision: res.data.revision });
      setDraft(null);
      setState('saved');
      return;
    }
    if (res.kind === 'network') {
      setState('unknown');
      setMessage('الاتصال اتقطع قبل ما نعرف الحفظ تم ولا لأ.');
      return;
    }
    if (res.kind === 'conflict') {
      await resolve();
      return;
    }
    setState('error');
    setMessage(res.error || 'تعذر الحفظ');
  };

  if (loading) {
    return (
      <Box sx={{ p: 3, textAlign: 'center' }}>
        <CircularProgress size={22} />
      </Box>
    );
  }

  return (
    <Paper variant="outlined" sx={{ border: `1px solid ${G.border}`, borderRadius: '12px', p: 2 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 1.5 }}>
        <Typography sx={{ fontSize: 13.5, fontWeight: 700, flex: 1 }}>ملف الأسنان</Typography>
        <Button size="small" onClick={load} disabled={state === 'saving'}>
          تحديث
        </Button>
        <Button size="small" variant="contained" startIcon={<Save />} onClick={save} disabled={!draft || state === 'saving'}>
          {state === 'saving' ? 'بيتحفظ…' : 'حفظ'}
        </Button>
      </Box>

      {state === 'saved' && (
        <Alert severity="success" sx={{ mb: 1.5, borderRadius: '10px' }} onClose={() => setState('idle')}>
          اتحفظ
        </Alert>
      )}
      {(state === 'unknown' || state === 'conflict' || state === 'error') && message && (
        <Alert
          severity={state === 'error' ? 'error' : 'warning'}
          sx={{ mb: 1.5, borderRadius: '10px' }}
          action={
            state === 'error' ? undefined : (
              <Button color="inherit" size="small" onClick={resolve}>
                تحقق
              </Button>
            )
          }
        >
          {message}
        </Alert>
      )}

      <DentalChartPanel
        key={`${record?.revision ?? 0}-${state === 'saved' ? 'saved' : 'open'}`}
        initialChart={record?.chart ?? null}
        onChange={(chart) => setDraft(chart)}
      />
    </Paper>
  );
};

const NOTE_TYPES: Array<{ value: string; label: string }> = [
  { value: 'General', label: 'عام' },
  { value: 'Treatment', label: 'علاج' },
  { value: 'Consultation', label: 'استشارة' },
];

const NotesPanel: React.FC<{ patientId: string }> = ({ patientId }) => {
  const [notes, setNotes] = useState<any[]>([]);
  const [text, setText] = useState('');
  const [type, setType] = useState('General');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const res = await ipcClient.clientNotes(patientId);
    if (res.success) setNotes(Array.isArray(res.data) ? res.data : []);
    else setError(res.error || 'تعذر قراءة الملاحظات');
  }, [patientId]);

  useEffect(() => {
    void load();
  }, [load]);

  const add = async () => {
    if (!text.trim()) return;
    setBusy(true);
    setError('');
    const res = await ipcClient.clientCreateNote(patientId, text.trim(), type);
    if (res.success) {
      setText('');
      await load();
    } else {
      setError(res.error || 'تعذر حفظ الملاحظة');
    }
    setBusy(false);
  };

  return (
    <Paper variant="outlined" sx={{ border: `1px solid ${G.border}`, borderRadius: '12px', p: 2 }}>
      <Typography sx={{ fontSize: 13.5, fontWeight: 700, mb: 1.5 }}>ملاحظات الكشف</Typography>
      {error && (
        <Alert severity="error" sx={{ mb: 1.5, borderRadius: '10px' }}>
          {error}
        </Alert>
      )}
      {notes.length === 0 ? (
        <Typography sx={{ fontSize: 12.5, color: G.textSecondary, mb: 1.5 }}>مفيش ملاحظات لسه.</Typography>
      ) : (
        notes.map((note) => (
          <Box key={note.id} sx={{ mb: 1.25, pb: 1.25, borderBottom: `1px solid ${G.borderSoft}` }}>
            <Typography sx={{ fontSize: 12, color: G.textMuted }}>
              {dateLabel(note.createdAt)} · {NOTE_TYPES.find((t) => t.value === note.noteType)?.label || note.noteType}
            </Typography>
            <Typography sx={{ fontSize: 13, whiteSpace: 'pre-wrap' }}>{note.noteText}</Typography>
          </Box>
        ))
      )}
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'flex-start' }}>
        <TextField
          fullWidth
          size="small"
          multiline
          minRows={2}
          label="ملاحظة جديدة"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <TextField select size="small" label="النوع" value={type} onChange={(e) => setType(e.target.value)} sx={{ width: 120 }}>
          {NOTE_TYPES.map((t) => (
            <MenuItem key={t.value} value={t.value}>
              {t.label}
            </MenuItem>
          ))}
        </TextField>
        <Button variant="outlined" onClick={add} disabled={busy || !text.trim()}>
          إضافة
        </Button>
      </Box>
    </Paper>
  );
};

const PaymentPanel: React.FC<{ patientId: string; currencySymbol: string }> = ({ patientId, currencySymbol }) => {
  const [rows, setRows] = useState<any[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    ipcClient.clientBilling(patientId).then((res) => {
      if (res.success) setRows(Array.isArray(res.data) ? res.data : []);
      else setError(res.error || 'تعذر قراءة حالة الدفع');
    });
  }, [patientId]);

  if (error) {
    return (
      <Alert severity="error" sx={{ borderRadius: '10px' }}>
        {error}
      </Alert>
    );
  }

  if (!rows) {
    return (
      <Box sx={{ p: 2, textAlign: 'center' }}>
        <CircularProgress size={22} />
      </Box>
    );
  }

  return (
    <Box>
      <Typography sx={{ fontSize: 12, color: G.textSecondary, mb: 1.5 }}>
        أرقام الفواتير فقط. التحصيل وتسجيل الدفع بيتعملوا على جهاز الاستقبال.
      </Typography>
      {rows.length === 0 ? (
        <Typography sx={{ fontSize: 13, color: G.textSecondary }}>مفيش فواتير للمريض ده.</Typography>
      ) : (
        rows.map((row) => (
          <Box
            key={row.id}
            sx={{ display: 'flex', alignItems: 'center', gap: 2, py: 1.25, borderBottom: `1px solid ${G.borderSoft}` }}
          >
            <Box sx={{ flex: 1 }}>
              <Typography sx={{ fontSize: 13, fontWeight: 600 }} dir="ltr" style={{ textAlign: 'right' }}>
                {row.invoiceNumber}
              </Typography>
              <Typography sx={{ fontSize: 11.5, color: G.textMuted }}>{dateLabel(row.date)}</Typography>
            </Box>
            <Box sx={{ textAlign: 'center', minWidth: 90 }}>
              <Typography sx={{ fontSize: 10.5, color: G.textMuted }}>الإجمالي</Typography>
              <Typography sx={{ fontSize: 13 }}>{money(row.total, currencySymbol)}</Typography>
            </Box>
            <Box sx={{ textAlign: 'center', minWidth: 90 }}>
              <Typography sx={{ fontSize: 10.5, color: G.textMuted }}>المدفوع</Typography>
              <Typography sx={{ fontSize: 13 }}>{money(row.paid, currencySymbol)}</Typography>
            </Box>
            <Box sx={{ textAlign: 'center', minWidth: 90 }}>
              <Typography sx={{ fontSize: 10.5, color: G.textMuted }}>المتبقي</Typography>
              <Typography sx={{ fontSize: 13, fontWeight: 600, color: row.balance > 0 ? '#b45309' : G.brand700 }}>
                {money(row.balance, currencySymbol)}
              </Typography>
            </Box>
            <Typography
              sx={{ fontSize: 11.5, px: 1, py: 0.4, borderRadius: '999px', bgcolor: G.brand50, color: G.brand800, fontWeight: 600 }}
            >
              {invoiceStatusLabel(row.status)}
            </Typography>
          </Box>
        ))
      )}
    </Box>
  );
};
