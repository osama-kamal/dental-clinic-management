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
import { Add, DeleteOutline, Print } from '@mui/icons-material';
import { ipcClient } from '../../api/ipcClient';
import { useAuth } from '../../context/AuthContext';
import { G } from '../../theme/green';
import { formatArabicDate } from '../../utils/format';

interface DiagnosisRow {
  id: string;
  visitId?: string;
  toothNumber?: number;
  title: string;
  details?: string;
  severity?: 'Mild' | 'Moderate' | 'Severe';
  dentistName?: string;
  createdAt: string;
}

interface DiagnosesPanelProps {
  patientId: string;
  patientName: string;
}

const SEVERITY_LABEL: Record<string, string> = {
  Mild: 'بسيط',
  Moderate: 'متوسط',
  Severe: 'شديد',
};

const COMMON_FINDINGS = [
  'تسوس',
  'التهاب لب',
  'التهاب لثة',
  'خراج',
  'كسر في السن',
  'فقد سن',
  'تسوس متكرر تحت حشوة',
];

/**
 * "التشخيصات" tab of the patient file: what the dentist found, on which tooth, in which
 * visit, with a print sheet the clinic can hand to the patient.
 */
export const DiagnosesPanel: React.FC<DiagnosesPanelProps> = ({ patientId, patientName }) => {
  const { user, hasPermission } = useAuth();
  const canDiagnose = hasPermission('treatments:write');

  const [rows, setRows] = useState<DiagnosisRow[]>([]);
  const [visits, setVisits] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState(COMMON_FINDINGS[0]);
  const [tooth, setTooth] = useState('');
  const [severity, setSeverity] = useState('');
  const [visitId, setVisitId] = useState('');
  const [details, setDetails] = useState('');
  const [formError, setFormError] = useState('');
  const [clinic, setClinic] = useState<any>({});

  const load = useCallback(async () => {
    setLoading(true);
    const [res, visitRes] = await Promise.all([
      ipcClient.getDiagnosesByPatient(patientId),
      ipcClient.getVisitsByPatient(patientId),
    ]);
    if (res.success && Array.isArray(res.data)) {
      setRows(res.data as DiagnosisRow[]);
      setError('');
    } else {
      setError(res.error || 'تعذر تحميل التشخيصات');
    }
    if (visitRes.success && Array.isArray(visitRes.data)) setVisits(visitRes.data);
    setLoading(false);
  }, [patientId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    (async () => {
      const res = await ipcClient.getClinicSettings();
      if (res.success && res.data) setClinic(res.data);
    })();
  }, []);

  const visitDate = (id?: string) => {
    const visit = visits.find((v) => v.id === id);
    return visit ? formatArabicDate(visit.startedAt) : null;
  };

  const resetForm = () => {
    setTitle(COMMON_FINDINGS[0]);
    setTooth('');
    setSeverity('');
    setVisitId('');
    setDetails('');
    setFormError('');
  };

  const save = async () => {
    if (!title.trim()) {
      setFormError('اكتب التشخيص');
      return;
    }
    const parsedTooth = tooth.trim() ? Number(tooth) : undefined;
    if (parsedTooth !== undefined && (!Number.isInteger(parsedTooth) || parsedTooth < 11 || parsedTooth > 48)) {
      setFormError('رقم السن بين 11 و 48');
      return;
    }
    if (!user) {
      setFormError('لازم تسجيل الدخول');
      return;
    }
    setBusy(true);
    setFormError('');
    try {
      const res = await ipcClient.createDiagnosis(
        patientId,
        {
          title: title.trim(),
          toothNumber: parsedTooth,
          visitId: visitId || undefined,
          severity: severity || undefined,
          details: details.trim() || undefined,
        },
        user.id
      );
      if (!res.success) {
        setFormError(res.error || 'تعذر تسجيل التشخيص');
        return;
      }
      setOpen(false);
      resetForm();
      await load();
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    setBusy(true);
    try {
      await ipcClient.deleteDiagnosis(id);
      await load();
    } finally {
      setBusy(false);
    }
  };

  const printSheet = () => window.print();

  return (
    <Box>
      <Paper
        className="diagnoses-card"
        sx={{
          border: `1px solid ${G.border}`,
          borderRadius: '14px',
          boxShadow: '0 1px 2px rgba(15,23,42,.04)',
          overflow: 'hidden',
        }}
      >
        <Box
          className="diagnoses-actions"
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
          <Typography sx={{ fontSize: 13.5, fontWeight: 700 }}>التشخيصات</Typography>
          <Typography sx={{ fontSize: 11.5, color: G.textSecondary }}>
            {rows.length ? `${rows.length} تشخيص مسجل` : 'ما وجده الطبيب لكل سن ولكل زيارة'}
          </Typography>
          <Box sx={{ marginInlineStart: 'auto', display: 'flex', gap: 1 }}>
            {rows.length > 0 && (
              <Button
                size="small"
                variant="outlined"
                startIcon={<Print fontSize="small" />}
                onClick={printSheet}
                sx={{ borderColor: G.border, color: G.text, '&:hover': { borderColor: G.borderStrong, bgcolor: G.pageAlt } }}
              >
                طباعة
              </Button>
            )}
            {canDiagnose && (
              <Button
                size="small"
                variant="contained"
                startIcon={<Add fontSize="small" />}
                onClick={() => {
                  resetForm();
                  setOpen(true);
                }}
                sx={{ bgcolor: G.brand700, '&:hover': { bgcolor: G.brand800 } }}
              >
                تشخيص جديد
              </Button>
            )}
          </Box>
        </Box>

        {error && (
          <Alert severity="error" sx={{ borderRadius: 0 }} onClose={() => setError('')}>
            {error}
          </Alert>
        )}

        {loading ? (
          <Box sx={{ p: 4, textAlign: 'center' }}>
            <CircularProgress size={24} />
          </Box>
        ) : rows.length === 0 ? (
          <Box sx={{ p: 3, textAlign: 'center', fontSize: 12.5, color: G.textSecondary, fontWeight: 500 }}>
            لا توجد تشخيصات مسجلة لهذا المريض بعد.
          </Box>
        ) : (
          <>
            <Box
              sx={{
                display: { xs: 'none', md: 'grid' },
                gridTemplateColumns: '1.4fr 90px 110px 130px 1fr',
                gap: 1.5,
                px: 2,
                py: 0.9,
                bgcolor: G.pageAlt,
                fontSize: 11,
                fontWeight: 700,
                color: G.textSecondary,
              }}
            >
              <span>التشخيص</span>
              <span>السن</span>
              <span>الشدة</span>
              <span>التاريخ</span>
              <span>الزيارة / الطبيب</span>
            </Box>
            {rows.map((row, index) => (
              <Box
                key={row.id}
                sx={{
                  display: 'grid',
                  gridTemplateColumns: { xs: '1fr', md: '1.4fr 90px 110px 130px 1fr' },
                  gap: { xs: 0.5, md: 1.5 },
                  alignItems: 'center',
                  px: 2,
                  py: 1.2,
                  borderTop: index === 0 ? 0 : `1px solid ${G.borderSoft}`,
                }}
              >
                <Box sx={{ minWidth: 0 }}>
                  <Typography sx={{ fontSize: 12.5, fontWeight: 600 }}>{row.title}</Typography>
                  {row.details ? (
                    <Typography sx={{ fontSize: 11.5, color: G.textSecondary }}>{row.details}</Typography>
                  ) : null}
                </Box>
                <Typography sx={{ fontSize: 12, color: G.textSecondary }} dir="ltr">
                  {row.toothNumber ?? '—'}
                </Typography>
                <Box>
                  {row.severity ? (
                    <Chip
                      size="small"
                      label={SEVERITY_LABEL[row.severity] || row.severity}
                      sx={{
                        height: 22,
                        fontSize: 10.5,
                        fontWeight: 700,
                        bgcolor: row.severity === 'Severe' ? '#fee2e2' : row.severity === 'Moderate' ? '#fef3c7' : G.pageAlt,
                        color: row.severity === 'Severe' ? '#b91c1c' : row.severity === 'Moderate' ? '#b45309' : G.textSecondary,
                      }}
                    />
                  ) : (
                    <Typography sx={{ fontSize: 11, color: G.textMuted }}>—</Typography>
                  )}
                </Box>
                <Typography sx={{ fontSize: 11.5, color: G.textSecondary }}>{formatArabicDate(row.createdAt)}</Typography>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
                  {row.visitId && visitDate(row.visitId) ? (
                    <Chip
                      size="small"
                      label={`زيارة ${visitDate(row.visitId)}`}
                      sx={{ height: 22, fontSize: 10.5, bgcolor: G.pageAlt, color: G.text }}
                    />
                  ) : (
                    <Typography sx={{ fontSize: 11, color: G.textMuted }}>من المخطط</Typography>
                  )}
                  <Typography sx={{ fontSize: 11, color: G.textMuted }}>{row.dentistName || ''}</Typography>
                  {canDiagnose && (
                    <Button
                      size="small"
                      onClick={() => remove(row.id)}
                      disabled={busy}
                      sx={{ minWidth: 0, p: 0.4, color: G.textMuted }}
                      aria-label="حذف التشخيص"
                    >
                      <DeleteOutline sx={{ fontSize: 16 }} />
                    </Button>
                  )}
                </Box>
              </Box>
            ))}
          </>
        )}
      </Paper>

      {/* Print sheet: only this block is printed. It carries the clinic's own name, because a
          sheet the patient takes home has to say where it came from. */}
      <Box className="diagnoses-print" sx={{ display: 'none' }}>
        {/* A table, not a stack of boxes: a table head repeats on every printed page, so a
            loose sheet still says which clinic and which patient it belongs to. */}
        <table className="diagnoses-sheet">
          <thead>
            <tr>
              <th>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  {clinic.logoData ? (
                    <Box
                      component="img"
                      alt=""
                      src={`data:${clinic.logoType || 'image/png'};base64,${clinic.logoData}`}
                      sx={{ maxHeight: 34, maxWidth: 54 }}
                    />
                  ) : null}
                  <Box sx={{ minWidth: 0 }}>
                    <Typography sx={{ fontSize: 13, fontWeight: 700, color: '#14532d' }}>
                      {clinic.name || 'عيادة الأسنان'}
                    </Typography>
                    <Typography sx={{ fontSize: 10.5, color: '#555' }}>
                      {[clinic.address, clinic.phone].filter(Boolean).join(' · ')}
                    </Typography>
                  </Box>
                </Box>
              </th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                <Typography sx={{ fontSize: 17, fontWeight: 700 }}>تشخيصات: {patientName}</Typography>
                <Typography sx={{ fontSize: 11.5, color: '#555', mb: 1.5 }}>
                  طُبعت في {formatArabicDate(new Date().toISOString())}
                </Typography>
              </td>
            </tr>
            {rows.map((row) => (
              <tr key={`p-${row.id}`}>
                <td style={{ borderBottom: '1px solid #ddd', padding: '6px 0' }}>
                  <Typography sx={{ fontSize: 13, fontWeight: 600 }}>
                    {row.title}
                    {row.toothNumber ? ` — سن ${row.toothNumber}` : ''}
                    {row.severity ? ` — ${SEVERITY_LABEL[row.severity] || row.severity}` : ''}
                  </Typography>
                  <Typography sx={{ fontSize: 11.5 }}>
                    {formatArabicDate(row.createdAt)}
                    {row.visitId && visitDate(row.visitId) ? ` · زيارة ${visitDate(row.visitId)}` : ''}
                    {row.dentistName ? ` · ${row.dentistName}` : ''}
                  </Typography>
                  {row.details ? <Typography sx={{ fontSize: 11.5 }}>{row.details}</Typography> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Box>

      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontSize: 16, fontWeight: 700 }}>تشخيص جديد</DialogTitle>
        <DialogContent>
          {formError && (
            <Alert severity="error" sx={{ mb: 1.5 }}>
              {formError}
            </Alert>
          )}
          <TextField
            select
            fullWidth
            label="التشخيص"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            sx={{ mb: 1.5 }}
          >
            {COMMON_FINDINGS.map((finding) => (
              <MenuItem key={finding} value={finding}>
                {finding}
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
              select
              label="الشدة"
              value={severity}
              onChange={(e) => setSeverity(e.target.value)}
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
            select
            fullWidth
            label="الزيارة (اختياري)"
            value={visitId}
            onChange={(e) => setVisitId(e.target.value)}
            sx={{ mt: 1.5 }}
          >
            <MenuItem value="">
              <em>بدون زيارة</em>
            </MenuItem>
            {visits.map((visit) => (
              <MenuItem key={visit.id} value={visit.id}>
                {`${formatArabicDate(visit.startedAt)} — ${visit.status === 'Open' ? 'مفتوحة' : 'منتهية'}`}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            fullWidth
            multiline
            minRows={2}
            label="تفاصيل"
            value={details}
            onChange={(e) => setDetails(e.target.value)}
            sx={{ mt: 1.5 }}
          />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setOpen(false)} sx={{ color: G.textSecondary }}>
            رجوع
          </Button>
          <Button
            variant="contained"
            onClick={save}
            disabled={busy}
            sx={{ bgcolor: G.brand700, '&:hover': { bgcolor: G.brand800 } }}
          >
            حفظ التشخيص
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};
