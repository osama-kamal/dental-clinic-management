import React, { useCallback, useEffect, useState } from 'react';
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
import { useAuth } from '../../context/AuthContext';
import { DentalChartPanel } from './DentalChartPanel';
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
  const [saved, setSaved] = useState<any | null>(null);
  const [revision, setRevision] = useState(0);
  const [pending, setPending] = useState<any | null>(null);
  const [saving, setSaving] = useState(false);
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
        setSaved(res.data.chart);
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

  /** Saves the pending chart. Returns true when there is nothing left unsaved. */
  const saveNow = useCallback(async (): Promise<boolean> => {
    if (!pending) return true;
    if (!user) return false;
    setSaving(true);
    const res = await ipcClient.saveDentalChart(patientId, pending, revision, user.id);
    setSaving(false);
    if (res.success && res.data) {
      setRevision(res.data.revision);
      setSaved(res.data.chart);
      setPending(null);
      setLastSavedAt(
        new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })
      );
      setMessage({ type: 'success', text: 'تم حفظ مخطط الأسنان' });
      return true;
    }
    setMessage({ type: 'error', text: res.error || 'تعذر حفظ المخطط' });
    return false;
  }, [pending, user, patientId, revision]);

  useEffect(() => {
    if (saveRef) saveRef.current = saveNow;
  }, [saveRef, saveNow]);

  const openTreatmentDialog = (tooth: number) => {
    setTreatmentTooth(tooth);
    setTreatmentType(suggestTreatment(pending || saved, tooth));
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
    setTreatmentSaving(true);
    setTreatmentError('');
    try {
      const res = await ipcClient.createTreatmentPlan(
        patientId,
        [
          {
            code: `T${treatmentTooth}`,
            description: treatmentType,
            estimatedCost: parsedCost,
            notes: treatmentNotes.trim() || undefined,
            toothNumber: treatmentTooth,
          },
        ],
        user.id
      );
      if (!res.success) {
        setTreatmentError(res.error || 'تعذر تسجيل العلاج');
        return;
      }
      setTreatmentTooth(null);
      setMessage({ type: 'success', text: `تم تسجيل ${treatmentType} للسن ${treatmentTooth} في خطة المريض` });
    } finally {
      setTreatmentSaving(false);
    }
  };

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
      {/* card header: title, save state, actions */}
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

      {/* The chart keeps global state, so it is keyed by patient and the saved revision. */}
      <DentalChartPanel
        key={`${patientId}-${revision}`}
        initialChart={saved}
        readOnly={!canEdit}
        onChange={setPending}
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
          تسجيل علاج للسن {treatmentTooth ?? ''}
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
