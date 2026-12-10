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
import { Add, CheckCircle, MedicalServices, ReportProblem } from '@mui/icons-material';
import { ipcClient } from '../../api/ipcClient';
import { useAuth } from '../../context/AuthContext';
import { G } from '../../theme/green';
import { formatArabicDate, formatArabicTime } from '../../utils/format';

interface VisitRow {
  id: string;
  appointmentId?: string;
  dentistName?: string;
  status: 'Open' | 'Closed';
  startedAt: string;
  closedAt?: string;
  chiefComplaint?: string;
  notes?: string;
}

interface VisitTreatment {
  id: string;
  code: string;
  description: string;
  estimatedCost: number;
  status: string;
  toothNumber?: number;
}

const TREATMENT_TYPES = ['حشو', 'تنظيف', 'خلع', 'علاج عصب', 'تركيب تاج', 'كشف'];
const DIAGNOSIS_TYPES = ['تسوس', 'التهاب لب', 'التهاب لثة', 'خراج', 'كسر في السن', 'فقد سن'];

interface VisitsPanelProps {
  patientId: string;
  /** The patient's name, for the confirm dialog. */
  patientName: string;
}

/**
 * "الزيارات" tab of the patient file: every clinical session this patient had, newest
 * first, with who saw them, what they came for and what was recorded when it closed.
 * The front desk sees the same list read-only; only a dentist can open or close a visit.
 */
export const VisitsPanel: React.FC<VisitsPanelProps> = ({ patientId, patientName }) => {
  const { user, hasPermission } = useAuth();
  const canChart = hasPermission('treatments:write');

  const [visits, setVisits] = useState<VisitRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [closing, setClosing] = useState<VisitRow | null>(null);
  const [notes, setNotes] = useState('');
  const [complaint, setComplaint] = useState('');
  const [workByVisit, setWorkByVisit] = useState<Record<string, VisitTreatment[]>>({});
  const [addingTo, setAddingTo] = useState<VisitRow | null>(null);
  const [treatmentType, setTreatmentType] = useState(TREATMENT_TYPES[0]);
  const [tooth, setTooth] = useState('');
  const [cost, setCost] = useState('');
  const [treatmentNotes, setTreatmentNotes] = useState('');
  const [formError, setFormError] = useState('');
  const [stockItems, setStockItems] = useState<any[]>([]);
  const [stockItemId, setStockItemId] = useState('');
  const [stockQty, setStockQty] = useState('1');
  const [diagnosing, setDiagnosing] = useState<VisitRow | null>(null);
  const [diagnosisTitle, setDiagnosisTitle] = useState(DIAGNOSIS_TYPES[0]);
  const [diagnosisTooth, setDiagnosisTooth] = useState('');
  const [diagnosisSeverity, setDiagnosisSeverity] = useState('');
  const [diagnosisDetails, setDiagnosisDetails] = useState('');
  const [diagnosisError, setDiagnosisError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    const res = await ipcClient.getVisitsByPatient(patientId);
    if (res.success && Array.isArray(res.data)) {
      const rows = res.data as VisitRow[];
      setVisits(rows);
      setError('');
      // What was actually done in each visit, so the row shows the work, not only the note.
      const entries = await Promise.all(
        rows.map(async (v) => {
          const work = await ipcClient.getTreatmentsByVisit(v.id);
          return [v.id, work.success && Array.isArray(work.data) ? (work.data as VisitTreatment[]) : []] as const;
        })
      );
      setWorkByVisit(Object.fromEntries(entries));
    } else {
      setError(res.error || 'تعذر تحميل الزيارات');
    }
    setLoading(false);
  }, [patientId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!canChart) return;
    (async () => {
      const res = await ipcClient.searchInventory({});
      if (res.success && Array.isArray(res.data)) setStockItems(res.data);
    })();
  }, [canChart]);

  const openWalkIn = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await ipcClient.openVisit({
        patientId,
        dentistId: user?.id,
        chiefComplaint: complaint.trim() || undefined,
        createdBy: user?.id || '',
      });
      if (!res.success) {
        setError(res.error || 'تعذر بدء الزيارة');
        return;
      }
      setComplaint('');
      setNotice('بدأت زيارة جديدة');
      await load();
    } finally {
      setBusy(false);
    }
  };

  const confirmClose = async () => {
    if (!closing) return;
    setBusy(true);
    try {
      const res = await ipcClient.closeVisit(closing.id, notes.trim() || undefined);
      if (!res.success) {
        setError(res.error || 'تعذر إنهاء الزيارة');
        return;
      }
      setClosing(null);
      setNotes('');
      setNotice('انتهت الزيارة');
      await load();
    } finally {
      setBusy(false);
    }
  };

  const openDiagnosis = (visit: VisitRow) => {
    setDiagnosing(visit);
    setDiagnosisTitle(DIAGNOSIS_TYPES[0]);
    setDiagnosisTooth('');
    setDiagnosisSeverity('');
    setDiagnosisDetails('');
    setDiagnosisError('');
  };

  const saveDiagnosis = async () => {
    if (!diagnosing) return;
    const parsedTooth = diagnosisTooth.trim() ? Number(diagnosisTooth) : undefined;
    if (parsedTooth !== undefined && (!Number.isInteger(parsedTooth) || parsedTooth < 11 || parsedTooth > 48)) {
      setDiagnosisError('رقم السن بين 11 و 48');
      return;
    }
    setBusy(true);
    setDiagnosisError('');
    try {
      const res = await ipcClient.createDiagnosis(
        patientId,
        {
          visitId: diagnosing.id,
          title: diagnosisTitle,
          toothNumber: parsedTooth,
          severity: diagnosisSeverity || undefined,
          details: diagnosisDetails.trim() || undefined,
        },
        user?.id || ''
      );
      if (!res.success) {
        setDiagnosisError(res.error || 'تعذر تسجيل التشخيص');
        return;
      }
      setDiagnosing(null);
      setNotice('تم تسجيل التشخيص في الزيارة');
    } finally {
      setBusy(false);
    }
  };

  const openAddTreatment = (visit: VisitRow) => {
    setAddingTo(visit);
    setTreatmentType(TREATMENT_TYPES[0]);
    setTooth('');
    setCost('');
    setTreatmentNotes('');
    setStockItemId('');
    setStockQty('1');
    setFormError('');
  };

  const saveTreatment = async () => {
    if (!addingTo) return;
    const parsedCost = Number(cost);
    if (!Number.isFinite(parsedCost) || parsedCost < 0) {
      setFormError('اكتب تكلفة صحيحة');
      return;
    }
    const parsedTooth = tooth.trim() ? Number(tooth) : undefined;
    if (parsedTooth !== undefined && (!Number.isInteger(parsedTooth) || parsedTooth < 11 || parsedTooth > 48)) {
      setFormError('رقم السن بين 11 و 48');
      return;
    }
    setBusy(true);
    setFormError('');
    try {
      const usedQuantity = Number(stockQty);
      if (stockItemId && (!Number.isFinite(usedQuantity) || usedQuantity <= 0)) {
        setFormError('اكتب كمية صحيحة للصنف المستخدم');
        return;
      }
      const res = await ipcClient.addTreatmentsToVisit(
        addingTo.id,
        [
          {
            code: parsedTooth ? `T${parsedTooth}` : 'TRT',
            description: treatmentType,
            estimatedCost: parsedCost,
            notes: treatmentNotes.trim() || undefined,
            toothNumber: parsedTooth,
            materialsUsed: stockItemId ? [{ itemId: stockItemId, quantity: usedQuantity }] : undefined,
          },
        ],
        user?.id || ''
      );
      if (!res.success) {
        setFormError(res.error || 'تعذر تسجيل العلاج');
        return;
      }
      setAddingTo(null);
      setNotice(
        stockItemId
          ? 'تم تسجيل العلاج كمنتهٍ في الزيارة، وخصم الصنف من المخزون، وأضيف إلى خطة المريض'
          : 'تم تسجيل العلاج كمنتهٍ في الزيارة وأضيف إلى خطة المريض'
      );
      await load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Box>
      <Paper
        sx={{
          border: `1px solid ${G.border}`,
          borderRadius: '14px',
          boxShadow: '0 1px 2px rgba(15,23,42,.04)',
          overflow: 'hidden',
        }}
      >
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 1,
            flexWrap: 'wrap',
            px: 2,
            py: 1.25,
            borderBottom: `1px solid ${G.border}`,
          }}
        >
          <Typography sx={{ fontSize: 13.5, fontWeight: 700 }}>الزيارات</Typography>
          <Typography sx={{ fontSize: 11.5, color: G.textSecondary }}>
            {visits.length ? `${visits.length} زيارة مسجلة` : 'سجل الكشف لكل زيارة'}
          </Typography>
          {canChart && (
            <Button
              size="small"
              variant="contained"
              startIcon={<Add fontSize="small" />}
              disabled={busy}
              onClick={openWalkIn}
              sx={{ marginInlineStart: 'auto', bgcolor: G.brand700, '&:hover': { bgcolor: G.brand800 } }}
            >
              زيارة بدون موعد
            </Button>
          )}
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

        {loading ? (
          <Box sx={{ p: 4, textAlign: 'center' }}>
            <CircularProgress size={24} />
          </Box>
        ) : visits.length === 0 ? (
          <Box sx={{ p: 3, textAlign: 'center', fontSize: 12.5, color: G.textSecondary, fontWeight: 500 }}>
            لا توجد زيارات مسجلة لهذا المريض بعد.
          </Box>
        ) : (
          visits.map((v, index) => (
            <Box
              key={v.id}
              sx={{
                display: 'grid',
                gridTemplateColumns: { xs: '1fr', md: '150px 1fr 110px auto' },
                gap: { xs: 0.5, md: 1.5 },
                alignItems: 'center',
                px: 2,
                py: 1.2,
                borderTop: index === 0 ? 0 : `1px solid ${G.borderSoft}`,
              }}
            >
              <Box>
                <Typography sx={{ fontSize: 12.5, fontWeight: 600 }}>{formatArabicDate(v.startedAt)}</Typography>
                <Typography sx={{ fontSize: 11, color: G.textMuted }}>
                  {formatArabicTime(v.startedAt)}
                  {v.closedAt ? ` — ${formatArabicTime(v.closedAt)}` : ''}
                </Typography>
              </Box>
              <Box sx={{ minWidth: 0 }}>
                <Typography sx={{ fontSize: 12.5, fontWeight: 600 }}>
                  {v.chiefComplaint || 'كشف'}
                </Typography>
                {v.notes ? (
                  <Typography sx={{ fontSize: 11.5, color: G.textSecondary }}>{v.notes}</Typography>
                ) : null}
                {(workByVisit[v.id] || []).length > 0 && (
                  <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap', mt: 0.5 }}>
                    {(workByVisit[v.id] || []).map((t) => (
                      <Chip
                        key={t.id}
                        size="small"
                        icon={<MedicalServices sx={{ fontSize: 13 }} />}
                        label={`${t.description}${t.toothNumber ? ` - سن ${t.toothNumber}` : ''}`}
                        sx={{ height: 22, fontSize: 10.5, bgcolor: G.pageAlt, color: G.text }}
                      />
                    ))}
                  </Box>
                )}
              </Box>
              <Typography sx={{ fontSize: 11.5, color: G.textSecondary }} noWrap>
                {v.dentistName || ''}
              </Typography>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, justifySelf: { xs: 'start', md: 'end' } }}>
                <Chip
                  size="small"
                  label={v.status === 'Open' ? 'مفتوحة' : 'منتهية'}
                  sx={{
                    height: 24,
                    fontSize: 11,
                    fontWeight: 700,
                    bgcolor: v.status === 'Open' ? '#e6f4f1' : G.pageAlt,
                    color: v.status === 'Open' ? '#0f766e' : G.textSecondary,
                  }}
                />
                {v.status === 'Open' && canChart && (
                  <Button
                    size="small"
                    variant="outlined"
                    startIcon={<ReportProblem fontSize="small" />}
                    disabled={busy}
                    onClick={() => openDiagnosis(v)}
                    sx={{ borderColor: G.border, color: G.text, '&:hover': { borderColor: G.borderStrong, bgcolor: G.pageAlt } }}
                  >
                    تشخيص
                  </Button>
                )}
                {v.status === 'Open' && canChart && (
                  <Button
                    size="small"
                    variant="outlined"
                    startIcon={<MedicalServices fontSize="small" />}
                    disabled={busy}
                    onClick={() => openAddTreatment(v)}
                    sx={{ borderColor: G.border, color: G.text, '&:hover': { borderColor: G.borderStrong, bgcolor: G.pageAlt } }}
                  >
                    علاج
                  </Button>
                )}
                {v.status === 'Open' && canChart && (
                  <Button
                    size="small"
                    variant="contained"
                    startIcon={<CheckCircle fontSize="small" />}
                    disabled={busy}
                    onClick={() => {
                      setClosing(v);
                      setNotes('');
                    }}
                    sx={{ bgcolor: G.brand700, '&:hover': { bgcolor: G.brand800 } }}
                  >
                    إنهاء
                  </Button>
                )}
              </Box>
            </Box>
          ))
        )}
      </Paper>

      <Dialog open={!!closing} onClose={() => setClosing(null)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontSize: 16, fontWeight: 700 }}>إنهاء زيارة {patientName}</DialogTitle>
        <DialogContent>
          <TextField
            fullWidth
            multiline
            minRows={3}
            label="ملاحظات الزيارة"
            placeholder="ما تم في الزيارة..."
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            sx={{ mt: 1 }}
          />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setClosing(null)} sx={{ color: G.textSecondary }}>
            رجوع
          </Button>
          <Button
            variant="contained"
            onClick={confirmClose}
            disabled={busy}
            sx={{ bgcolor: G.brand700, '&:hover': { bgcolor: G.brand800 } }}
          >
            إنهاء الزيارة
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!diagnosing} onClose={() => setDiagnosing(null)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontSize: 16, fontWeight: 700 }}>تشخيص في الزيارة</DialogTitle>
        <DialogContent>
          {diagnosisError && (
            <Alert severity="error" sx={{ mb: 1.5 }}>
              {diagnosisError}
            </Alert>
          )}
          <TextField
            select
            fullWidth
            label="التشخيص"
            value={diagnosisTitle}
            onChange={(e) => setDiagnosisTitle(e.target.value)}
            sx={{ mb: 1.5 }}
          >
            {DIAGNOSIS_TYPES.map((type) => (
              <MenuItem key={type} value={type}>
                {type}
              </MenuItem>
            ))}
          </TextField>
          <Box sx={{ display: 'flex', gap: 1.5 }}>
            <TextField
              label="رقم السن"
              placeholder="مثال: 24"
              value={diagnosisTooth}
              onChange={(e) => setDiagnosisTooth(e.target.value.replace(/[^0-9]/g, ''))}
              sx={{ flex: 1 }}
              inputProps={{ dir: 'ltr' }}
            />
            <TextField
              select
              label="الشدة"
              value={diagnosisSeverity}
              onChange={(e) => setDiagnosisSeverity(e.target.value)}
              sx={{ flex: 1 }}
            >
              <MenuItem value="">
                <em>غير محددة</em>
              </MenuItem>
              <MenuItem value="Mild">بسيط</MenuItem>
              <MenuItem value="Moderate">متوسط</MenuItem>
              <MenuItem value="Severe">شديد</MenuItem>
            </TextField>
          </Box>
          <TextField
            fullWidth
            multiline
            minRows={2}
            label="تفاصيل"
            value={diagnosisDetails}
            onChange={(e) => setDiagnosisDetails(e.target.value)}
            sx={{ mt: 1.5 }}
          />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setDiagnosing(null)} sx={{ color: G.textSecondary }}>
            رجوع
          </Button>
          <Button
            variant="contained"
            onClick={saveDiagnosis}
            disabled={busy}
            sx={{ bgcolor: G.brand700, '&:hover': { bgcolor: G.brand800 } }}
          >
            حفظ التشخيص
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!addingTo} onClose={() => setAddingTo(null)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontSize: 16, fontWeight: 700 }}>تسجيل علاج في الزيارة</DialogTitle>
        <DialogContent>
          <Typography sx={{ fontSize: 12, color: G.textSecondary, mb: 1.5 }}>
            العلاج يُسجَّل كمنتهٍ داخل الزيارة، ويظهر أيضًا في خطة {patientName}. اختيار صنف من
            المخزون اختياري، وبدونه يُسجَّل العلاج بدون خصم.
          </Typography>
          {formError && (
            <Alert severity="error" sx={{ mb: 1.5 }}>
              {formError}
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
          <Box sx={{ display: 'flex', gap: 1.5 }}>
            <TextField
              label="رقم السن"
              placeholder="مثال: 24"
              value={tooth}
              onChange={(e) => setTooth(e.target.value.replace(/[^0-9]/g, ''))}
              sx={{ flex: 1 }}
              inputProps={{ dir: 'ltr' }}
            />
            <TextField
              label="التكلفة"
              value={cost}
              onChange={(e) => setCost(e.target.value.replace(/[^0-9.]/g, ''))}
              sx={{ flex: 1 }}
              inputProps={{ dir: 'ltr' }}
            />
          </Box>
          <Box sx={{ display: 'flex', gap: 1.5, mt: 1.5 }}>
            <TextField
              select
              fullWidth
              label="صنف من المخزون (اختياري)"
              value={stockItemId}
              onChange={(e) => setStockItemId(e.target.value)}
              sx={{ flex: 2 }}
            >
              <MenuItem value="">
                <em>بدون خصم من المخزون</em>
              </MenuItem>
              {stockItems.map((item) => (
                <MenuItem key={item.id} value={item.id}>
                  {`${item.name} (${item.currentQuantity} ${item.unitOfMeasure || ''})`}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              label="الكمية"
              value={stockQty}
              onChange={(e) => setStockQty(e.target.value.replace(/[^0-9.]/g, ''))}
              disabled={!stockItemId}
              sx={{ flex: 1 }}
              inputProps={{ dir: 'ltr' }}
            />
          </Box>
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
          <Button onClick={() => setAddingTo(null)} sx={{ color: G.textSecondary }}>
            رجوع
          </Button>
          <Button
            variant="contained"
            onClick={saveTreatment}
            disabled={busy}
            sx={{ bgcolor: G.brand700, '&:hover': { bgcolor: G.brand800 } }}
          >
            حفظ العلاج
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};
