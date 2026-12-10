import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Button,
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
import { Save, Lock, CheckCircle, MedicalServices } from '@mui/icons-material';
import { ipcClient } from '../../api/ipcClient';
import { classifySaveResult, reconcileChart } from '../../utils/saveOutcome';
import { useAuth } from '../../context/AuthContext';
import { DentalChartPanel } from './DentalChartPanel';
import { DENTITIONS, displayedTooth, readChart, type ChartBundle, type Dentition } from './dentition';
import { G } from '../../theme/green';

interface DentalChartSectionProps {
  patientId: string;
  /**
   * Called when the section gains or loses unsaved edits, so the patient screen can
   * warn before it unmounts the chart (tab switch, back to the patient list).
   */
  onDirtyChange?: (dirty: boolean) => void;
  /**
   * Lets the patient screen trigger the same Save the header button runs, so the
   * "save and leave" choice in the unsaved-changes dialog can finish the job.
   */
  saveRef?: React.MutableRefObject<(() => Promise<boolean>) | null>;
}

const TREATMENT_TYPES = ['حشو', 'تنظيف', 'خلع', 'علاج عصب', 'تركيب تاج', 'زرعة', 'كشف'];

/** Reads the tooth's current chart state and suggests the treatment that finding implies. */
const suggestTreatment = (chart: any, tooth: number): string => {
  const toothState = chart?.teeth?.[String(tooth)];
  if (!toothState) return 'كشف';
  if (toothState.restorationType === 'implant') return 'زرعة';
  if (toothState.crownNeeded) return 'تركيب تاج';
  if (toothState.missingClosed) return 'خلع';
  if (Array.isArray(toothState.caries) && toothState.caries.length > 0) return 'حشو';
  return 'كشف';
};

const LEGEND: Array<{ label: string; color: string }> = [
  { label: 'سليم', color: '#ffffff' },
  { label: 'تاج', color: G.brand700 },
  { label: 'حشوة', color: '#d97706' },
  { label: 'مفقود', color: G.textMuted },
  { label: 'زرعة', color: '#1d4ed8' },
  { label: 'تسوس', color: '#dc2626' },
];

/**
 * "Dental chart" tab of the patient screen: loads the saved chart, lets dentists edit it,
 * and saves it with an explicit Save button. Receptionists get a read-only chart.
 *
 * A patient has two charts, one per dentition, and the header toggle switches between
 * them: an adult's 32 permanent teeth, a child's 20 primary ones. Both stay in memory
 * while the screen is open, so switching never drops unsaved charting and one Save keeps
 * them together. Nothing is chosen by age: a patient with no chart yet opens on the adult
 * chart and the dentist picks the dentition with the toggle.
 */
export const DentalChartSection: React.FC<DentalChartSectionProps> = ({
  patientId,
  onDirtyChange,
  saveRef,
}) => {
  const { user, hasPermission } = useAuth();
  // Charting is a clinical edit, so it needs the permission the app actually grants the
  // Dentist role. ('treatments:update' only exists in the main-process ROLE_PERMISSIONS
  // table, which the renderer never consults, so it read as false for every dentist.)
  const canEdit = hasPermission('treatments:write');
  const [loading, setLoading] = useState(true);
  const [dentition, setDentition] = useState<Dentition>('permanent');
  /** What is in the database. */
  const [stored, setStored] = useState<ChartBundle>(() => readChart(null));
  /** What is on screen, per dentition. Only a real edit replaces a dentition's payload. */
  const [draft, setDraft] = useState<Record<Dentition, any | null>>({ permanent: null, primary: null });
  const [revision, setRevision] = useState(0);
  const [saving, setSaving] = useState(false);
  // A save whose outcome the host never confirmed: the edits stay on screen until we know.
  const [unknownSave, setUnknownSave] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  // Treatment recorded straight from the chart: the tooth is the one the dentist selected.
  const [treatmentTooth, setTreatmentTooth] = useState<number | null>(null);
  const [treatmentType, setTreatmentType] = useState(TREATMENT_TYPES[0]);
  const [treatmentCost, setTreatmentCost] = useState('');
  const [treatmentNotes, setTreatmentNotes] = useState('');
  const [treatmentError, setTreatmentError] = useState('');
  const [treatmentSaving, setTreatmentSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    ipcClient.getDentalChart(patientId).then((res) => {
      if (cancelled) return;
      if (res.success && res.data) {
        const bundle = readChart(res.data.chart);
        setStored(bundle);
        setDraft({ ...bundle.charts });
        setDentition(bundle.dentition);
        setRevision(res.data.revision);
      } else if (!res.success) {
        setMessage({ type: 'error', text: res.error || 'تعذر تحميل مخطط الأسنان' });
      }
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [patientId]);

  /** Dentitions whose on-screen chart differs from the saved one. */
  const changed = useMemo(
    () =>
      DENTITIONS.map((option) => option.id).filter(
        (id) => JSON.stringify(draft[id] ?? null) !== JSON.stringify(stored.charts[id] ?? null)
      ),
    [draft, stored]
  );

  /** The record a Save would write, or null when there is nothing to save. */
  const pending: ChartBundle | null = useMemo(
    () =>
      changed.length === 0
        ? null
        : { version: 2, dentition, charts: { permanent: draft.permanent, primary: draft.primary } },
    [changed.length, dentition, draft]
  );

  // Let the patient screen know there are unsaved edits, and clear the flag on the way out.
  useEffect(() => {
    onDirtyChange?.(!!pending);
  }, [pending, onDirtyChange]);

  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  // Warn before closing the window with unsaved changes.
  useEffect(() => {
    if (!pending) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [pending]);

  /**
   * Saves the pending charts. Returns true when there is nothing left unsaved.
   *
   * A refused save leaves the edits on screen and says so. A save with no answer is reported as
   * exactly that - we do not know whether it landed - and the next attempt asks the host what it
   * holds before writing again, so a landed save is recognised and a lost one is retried.
   */
  const saveNow = useCallback(async (): Promise<boolean> => {
    if (!user) return false;

    if (unknownSave) {
      setSaving(true);
      let check: any;
      try {
        check = await ipcClient.getDentalChart(patientId);
      } catch {
        check = undefined;
      }
      setSaving(false);
      if (classifySaveResult(check) === 'saved') {
        const hostChart = readChart(check.data.chart);
        const verdict = reconcileChart(hostChart.charts, stored.charts, pending ? pending : stored.charts);
        setRevision(check.data.revision ?? revision);
        if (verdict === 'saved') {
          setStored(hostChart);
          setDraft({ ...hostChart.charts });
          setUnknownSave(false);
          setLastSavedAt(
            new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })
          );
          setMessage({ type: 'success', text: 'وصل الحفظ السابق، والتعديلات محفوظة' });
          return true;
        }
        if (verdict === 'conflict') {
          // Someone else changed the chart while our save was in the air. Keep the draft and stop.
          setMessage({
            type: 'error',
            text: 'حد تاني عدّل مخطط الأسنان بعد آخر حفظ. تعديلاتك لسه على الشاشة ومش هنكتبها فوق تعديله - راجع الفرق قبل الحفظ.',
          });
          return false;
        }
        setStored(hostChart);
        setUnknownSave(false);
      } else if (classifySaveResult(check) === 'failed') {
        setMessage({ type: 'error', text: 'تعذر التحقق من الحفظ، أعد المحاولة' });
        return false;
      }
    }

    if (!pending) return true;
    setSaving(true);
    let res: any;
    try {
      res = await ipcClient.saveDentalChart(patientId, pending, revision, user.id);
    } catch {
      res = undefined;
    }
    setSaving(false);

    const outcome = classifySaveResult(res);
    if (outcome === 'saved') {
      const saved = readChart(res.data.chart);
      setRevision(res.data.revision);
      setStored(saved);
      setDraft({ ...saved.charts });
      setUnknownSave(false);
      setLastSavedAt(
        new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })
      );
      setMessage({ type: 'success', text: 'تم حفظ مخطط الأسنان' });
      return true;
    }
    if (outcome === 'failed') {
      setMessage({ type: 'error', text: res.error || 'تعذر حفظ المخطط، والتعديلات لسه على الشاشة' });
      return false;
    }
    setUnknownSave(true);
    setMessage({
      type: 'error',
      text: 'انقطع الاتصال أثناء الحفظ. مش متأكدين إذا وصل ولا لأ، وتعديلاتك لسه على الشاشة. أعد المحاولة.',
    });
    return false;
  }, [pending, user, patientId, revision, unknownSave, stored]);

  useEffect(() => {
    if (saveRef) saveRef.current = saveNow;
  }, [saveRef, saveNow]);

  /** The chart currently on screen for the dentition being viewed. */
  const shownChart = draft[dentition] ?? stored.charts[dentition];

  const openTreatmentDialog = (tooth: number) => {
    setTreatmentTooth(tooth);
    setTreatmentType(suggestTreatment(shownChart, tooth));
    setTreatmentCost('');
    setTreatmentNotes('');
    setTreatmentError('');
  };

  const saveChartTreatment = async () => {
    if (treatmentTooth === null) return;
    const parsedCost = Number(treatmentCost);
    if (!Number.isFinite(parsedCost) || parsedCost < 0) {
      setTreatmentError('اكتب تكلفة صحيحة');
      return;
    }
    if (!user) {
      setTreatmentError('لازم تسجيل الدخول');
      return;
    }
    // Primary teeth are recorded under the number the chart shows (51-85).
    const toothNumber = displayedTooth(treatmentTooth, dentition);
    setTreatmentSaving(true);
    setTreatmentError('');
    try {
      const res = await ipcClient.createTreatmentPlan(
        patientId,
        [
          {
            code: `T${toothNumber}`,
            description: treatmentType,
            estimatedCost: parsedCost,
            notes: treatmentNotes.trim() || undefined,
            toothNumber,
          },
        ],
        user.id
      );
      if (!res.success) {
        setTreatmentError(res.error || 'تعذر تسجيل العلاج');
        return;
      }
      setTreatmentTooth(null);
      setMessage({ type: 'success', text: `تم تسجيل ${treatmentType} للسن ${toothNumber} في خطة المريض` });
    } finally {
      setTreatmentSaving(false);
    }
  };

  /** The panel only reports a dentition it actually edited. */
  const handleChartChange = useCallback(
    (chart: any) => {
      setDraft((prev) => ({ ...prev, [dentition]: chart }));
    },
    [dentition]
  );

  if (loading) {
    return (
      <Box sx={{ p: 4, textAlign: 'center' }}>
        <CircularProgress size={26} />
      </Box>
    );
  }

  return (
    <Paper
      sx={{
        border: `1px solid ${G.border}`,
        borderRadius: '14px',
        boxShadow: '0 1px 2px rgba(15,23,42,.04)',
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
        minWidth: 0,
        maxWidth: '100%',
      }}
    >
      {/* card header: title, dentition toggle, save state, actions */}
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1.25,
          px: 2,
          py: 1.5,
          borderBottom: `1px solid ${G.border}`,
          flexWrap: 'wrap',
        }}
      >
        <Box>
          <Typography sx={{ fontSize: 14, fontWeight: 700 }}>مخطط الأسنان</Typography>
          <Typography sx={{ fontSize: 11, color: G.textSecondary, mt: '1px' }}>
            {canEdit
              ? 'التعديلات تُحفظ يدويًا · ترقيم FDI'
              : `آخر تحديث: نسخة ${revision}`}
          </Typography>
        </Box>

        {/* adult / child: each dentition is charted separately */}
        <Box
          role="group"
          aria-label="نوع الأسنان"
          sx={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '2px',
            p: '3px',
            borderRadius: '11px',
            bgcolor: G.pageAlt,
            border: `1px solid ${G.border}`,
          }}
        >
          {DENTITIONS.map((option) => {
            const active = option.id === dentition;
            return (
              <Box
                key={option.id}
                component="button"
                type="button"
                aria-pressed={active}
                title={
                  option.id === 'permanent'
                    ? 'أسنان دائمة — 32 سنًا'
                    : 'أسنان لبنية للأطفال — 20 سنًا'
                }
                onClick={() => {
                  if (option.id !== dentition) setDentition(option.id);
                }}
                sx={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 0.75,
                  height: 28,
                  px: 1.25,
                  borderRadius: '8px',
                  border: '1px solid transparent',
                  bgcolor: active ? '#fff' : 'transparent',
                  color: active ? G.brand700 : G.textSecondary,
                  borderColor: active ? G.border : 'transparent',
                  boxShadow: active ? '0 1px 2px rgba(15,23,42,.08)' : 'none',
                  fontSize: 11.5,
                  fontWeight: active ? 700 : 600,
                  fontFamily: 'inherit',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                  '&:hover': { color: active ? G.brand700 : G.text, bgcolor: active ? '#fff' : 'rgba(255,255,255,.55)' },
                }}
              >
                {option.label}
                <Box
                  component="span"
                  sx={{
                    minWidth: 20,
                    height: 17,
                    px: '5px',
                    borderRadius: '99px',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: 10,
                    fontWeight: 700,
                    fontVariantNumeric: 'tabular-nums',
                    bgcolor: active ? G.brand50 : 'transparent',
                    color: active ? G.brand700 : G.textMuted,
                  }}
                >
                  {option.count}
                </Box>
              </Box>
            );
          })}
        </Box>

        <Box sx={{ marginInlineStart: 'auto', display: 'flex', alignItems: 'center', gap: 1 }}>
          {message && (
            <Typography
              sx={{
                fontSize: 11.5,
                fontWeight: 600,
                color: message.type === 'error' ? '#b91c1c' : G.brand700,
              }}
            >
              {message.text}
            </Typography>
          )}
          {canEdit ? (
            <>
              {pending && (
                <Box
                  sx={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 0.75,
                    height: 26,
                    px: 1.25,
                    borderRadius: '99px',
                    bgcolor: '#fef3e2',
                    color: '#b45309',
                    fontSize: 11.5,
                    fontWeight: 600,
                  }}
                >
                  <Box component="span" sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: '#b45309' }} />
                  تعديلات غير محفوظة
                </Box>
              )}
              <Button
                variant="contained"
                size="small"
                startIcon={<Save fontSize="small" />}
                disabled={!pending || saving}
                onClick={() => void saveNow()}
                sx={{ bgcolor: G.brand700, '&:hover': { bgcolor: G.brand800 }, px: 1.75 }}
              >
                {saving ? 'جاري الحفظ...' : 'حفظ المخطط'}
              </Button>
            </>
          ) : (
            <Box
              sx={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 0.75,
                height: 26,
                px: 1.25,
                borderRadius: '99px',
                bgcolor: G.borderSoft,
                color: G.textSecondary,
                fontSize: 11.5,
                fontWeight: 600,
              }}
            >
              <Lock sx={{ fontSize: 14 }} />
              للعرض فقط
            </Box>
          )}
        </Box>
      </Box>

      {/* read-only explanation, receptionist only */}
      {!canEdit && (
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 1.25,
            bgcolor: G.pageAlt,
            border: `1px solid ${G.border}`,
            color: G.text,
            px: 1.75,
            py: 1.4,
            borderRadius: '11px',
            m: '12px 16px 0',
          }}
        >
          <Box
            sx={{
              width: 30,
              height: 30,
              borderRadius: '9px',
              bgcolor: G.borderSoft,
              color: G.textSecondary,
              display: 'grid',
              placeItems: 'center',
              flex: '0 0 auto',
            }}
          >
            <Lock sx={{ fontSize: 16 }} />
          </Box>
          <Box>
            <Typography sx={{ fontSize: 12.5, fontWeight: 700 }}>
              أنت تستعرض المخطط بحساب استقبال — العرض فقط
            </Typography>
            <Typography sx={{ fontSize: 11.5, color: G.textSecondary }}>
              يمكنك الاطلاع على حالة الأسنان وآخر تحديث، والتعديل متاح للطبيب المسؤول فقط.
            </Typography>
          </Box>
        </Box>
      )}

      {/* The chart keeps global state, so it is keyed by patient, revision and dentition. */}
      <DentalChartPanel
        key={`${patientId}-${revision}-${dentition}`}
        initialChart={draft[dentition]}
        dentition={dentition}
        readOnly={!canEdit}
        onChange={handleChartChange}
        onRecordTreatment={canEdit ? openTreatmentDialog : undefined}
      />

      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1.75,
          px: 2,
          py: 1.25,
          borderTop: `1px solid ${G.border}`,
          fontSize: 11.5,
          color: G.textSecondary,
          flexWrap: 'wrap',
        }}
      >
        {LEGEND.map((item) => (
          <Box key={item.label} sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}>
            <Box
              component="span"
              sx={{
                width: 12,
                height: 12,
                borderRadius: '4px',
                border: '1px solid rgba(15,23,42,.12)',
                bgcolor: item.color,
              }}
            />
            {item.label}
          </Box>
        ))}
        <Box sx={{ marginInlineStart: 'auto', display: 'flex', alignItems: 'center', gap: 1.25 }}>
          {canEdit && lastSavedAt && (
            <Box
              sx={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 0.5,
                height: 24,
                px: 1.1,
                borderRadius: '99px',
                bgcolor: G.okBg,
                color: G.brand700,
                fontSize: 11.5,
                fontWeight: 600,
              }}
            >
              <CheckCircle sx={{ fontSize: 13 }} />
              آخر حفظ: اليوم {lastSavedAt}
            </Box>
          )}
          <span>ترقيم FDI</span>
        </Box>
      </Box>

      <Dialog open={treatmentTooth !== null} onClose={() => setTreatmentTooth(null)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontSize: 16, fontWeight: 700 }}>
          تسجيل علاج للسن {treatmentTooth === null ? '' : displayedTooth(treatmentTooth, dentition)}
        </DialogTitle>
        <DialogContent>
          <Typography sx={{ fontSize: 12, color: G.textSecondary, mb: 1.5 }}>
            العلاج يُضاف إلى خطة المريض بنفس السن المحدد في المخطط.
          </Typography>
          {treatmentError && (
            <Alert severity="error" sx={{ mb: 1.5 }}>
              {treatmentError}
            </Alert>
          )}
          <TextField
            select
            fullWidth
            label="نوع العلاج"
            value={treatmentType}
            onChange={(e) => setTreatmentType(e.target.value)}
            sx={{ mb: 1.5 }}
          >
            {TREATMENT_TYPES.map((type) => (
              <MenuItem key={type} value={type}>
                {type}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            fullWidth
            label="التكلفة"
            value={treatmentCost}
            onChange={(e) => setTreatmentCost(e.target.value.replace(/[^0-9.]/g, ''))}
            inputProps={{ dir: 'ltr' }}
          />
          <TextField
            fullWidth
            multiline
            minRows={2}
            label="ملاحظات"
            value={treatmentNotes}
            onChange={(e) => setTreatmentNotes(e.target.value)}
            sx={{ mt: 1.5 }}
          />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setTreatmentTooth(null)} sx={{ color: G.textSecondary }}>
            رجوع
          </Button>
          <Button
            variant="contained"
            startIcon={<MedicalServices fontSize="small" />}
            onClick={saveChartTreatment}
            disabled={treatmentSaving}
            sx={{ bgcolor: G.brand700, '&:hover': { bgcolor: G.brand800 } }}
          >
            حفظ العلاج
          </Button>
        </DialogActions>
      </Dialog>
    </Paper>
  );
};
