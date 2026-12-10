import React, { useRef, useState } from 'react';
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
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import { CloudUpload, Download } from '@mui/icons-material';
import { ipcClient } from '../../api/ipcClient';
import { formatArabicDate } from '../../utils/format';
import { downloadFile } from '../../utils/downloadFile';
import { parseCsv, PATIENT_IMPORT_TEMPLATE } from '../../utils/csv';
import { G } from '../../theme/green';

interface ImportRow {
  rowNumber: number;
  firstName: string;
  lastName: string;
  phone: string;
  dateOfBirth: string;
  status: 'ok' | 'duplicate' | 'invalid';
  reason?: string;
}

interface ImportColumns {
  firstName?: number;
  lastName?: number;
  phone?: number;
  dateOfBirth?: number;
}

interface Props {
  open: boolean;
  onClose: (imported: boolean) => void;
}

const FIELD_LABELS: Record<keyof ImportColumns, string> = {
  firstName: 'الاسم الأول',
  lastName: 'اسم العائلة',
  phone: 'الهاتف',
  dateOfBirth: 'تاريخ الميلاد',
};

const STATUS_LABEL: Record<ImportRow['status'], string> = {
  ok: 'جاهز',
  duplicate: 'مكرر',
  invalid: 'ناقص',
};

const STATUS_COLOR: Record<ImportRow['status'], 'success' | 'warning' | 'error'> = {
  ok: 'success',
  duplicate: 'warning',
  invalid: 'error',
};

type Step = 'pick' | 'preview' | 'done';

export const PatientImportDialog: React.FC<Props> = ({ open, onClose }) => {
  const [step, setStep] = useState<Step>('pick');
  const [fileName, setFileName] = useState('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<string[][]>([]);
  const [preview, setPreview] = useState<ImportRow[]>([]);
  const [columns, setColumns] = useState<ImportColumns>({});
  const [result, setResult] = useState<{ imported: number; skipped: number; failures: Array<{ rowNumber: number; reason: string }> } | null>(null);
  const [busy, setBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [error, setError] = useState('');

  const reset = () => {
    setStep('pick');
    setFileName('');
    setHeaders([]);
    setRows([]);
    setPreview([]);
    setColumns({});
    setResult(null);
    setBusy(false);
    setError('');
  };

  const handleClose = () => {
    const imported = result ? result.imported > 0 : false;
    reset();
    onClose(imported);
  };

  const handleFileChosen = async (file: File) => {
    setError('');
    setBusy(true);
    try {
      const text = await file.text();
      const parsed = parseCsv(text);
      if (parsed.headers.length === 0 || parsed.rows.length === 0) {
        setError('الملف فاضي أو مفيهوش صفوف بيانات تحت العناوين');
        setBusy(false);
        return;
      }

      const response = await ipcClient.previewPatientImport(parsed.headers, parsed.rows);
      if (!response.success || !response.data) {
        setError(response.error || 'تعذر قراءة الملف');
        setBusy(false);
        return;
      }

      setFileName(file.name);
      setHeaders(parsed.headers);
      setRows(parsed.rows);
      setPreview(response.data.rows as ImportRow[]);
      setColumns((response.data.columns || {}) as ImportColumns);
      setStep('preview');
    } catch (err) {
      setError('تعذر فتح الملف');
    } finally {
      setBusy(false);
    }
  };

  const handleCommit = async () => {
    setError('');
    setBusy(true);
    try {
      const response = await ipcClient.importPatients(headers, rows, 'clinic');
      if (!response.success || !response.data) {
        setError(response.error || 'تعذر استيراد المرضى');
        setBusy(false);
        return;
      }
      setResult(response.data);
      setStep('done');
    } catch (err) {
      setError('تعذر استيراد المرضى');
    } finally {
      setBusy(false);
    }
  };

  const missingColumns = (Object.keys(FIELD_LABELS) as Array<keyof ImportColumns>).filter(
    (field) => columns[field] === undefined
  );
  const readyCount = preview.filter((row) => row.status === 'ok').length;
  const duplicateCount = preview.filter((row) => row.status === 'duplicate').length;
  const invalidCount = preview.filter((row) => row.status === 'invalid').length;

  return (
    <Dialog open={open} onClose={busy ? undefined : handleClose} maxWidth="md" fullWidth>
      <DialogTitle sx={{ fontSize: 18, fontWeight: 700 }}>استيراد المرضى من ملف</DialogTitle>

      <DialogContent dividers>
        {error && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {error}
          </Alert>
        )}

        {step === 'pick' && (
          <Box>
            <Typography sx={{ fontSize: 13.5, color: G.textSecondary, lineHeight: 1.8 }}>
              الملف يكون CSV (من إكسل: ملف ← حفظ باسم ← CSV). الأعمدة المطلوبة: الاسم الأول، اسم العائلة،
              الهاتف، تاريخ الميلاد. الترتيب مش مهم، وأي عمود تاني بيتجاهل.
            </Typography>
            <Box
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                const dropped = event.dataTransfer.files && event.dataTransfer.files[0];
                if (dropped && !busy) handleFileChosen(dropped);
              }}
              sx={{
                mt: 2,
                p: 2.5,
                border: `1.5px dashed ${G.border}`,
                borderRadius: '12px',
                textAlign: 'center',
              }}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.txt,text/csv"
                data-testid="patient-import-file"
                style={{ display: 'none' }}
                onChange={(event) => {
                  const chosen = event.target.files && event.target.files[0];
                  if (chosen) handleFileChosen(chosen);
                  event.target.value = '';
                }}
              />
              <Typography sx={{ fontSize: 13, color: G.textSecondary, mb: 1.5 }}>
                اسحب الملف هنا أو اختاره من الجهاز
              </Typography>
              <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', justifyContent: 'center' }}>
              <Button
                variant="contained"
                startIcon={busy ? <CircularProgress size={16} color="inherit" /> : <CloudUpload />}
                onClick={() => fileInputRef.current?.click()}
                disabled={busy}
                sx={{ bgcolor: G.brand700, '&:hover': { bgcolor: G.brand800 } }}
              >
                اختيار ملف CSV
              </Button>
              <Button
                variant="text"
                startIcon={<Download />}
                onClick={() =>
                  downloadFile('\uFEFF' + PATIENT_IMPORT_TEMPLATE, 'text/csv;charset=utf-8', 'نموذج-المرضى.csv')
                }
              >
                تحميل نموذج فاضي
              </Button>
              </Box>
            </Box>
            <Typography sx={{ fontSize: 12, color: G.textSecondary, mt: 2 }}>
              هتشوف معاينة لكل صف قبل أي تسجيل. مفيش حاجة بتتحفظ غير لما توافق.
            </Typography>
          </Box>
        )}

        {step === 'preview' && (
          <Box>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', mb: 1.5 }}>
              <Typography sx={{ fontSize: 13, fontWeight: 600 }}>{fileName}</Typography>
              <Chip size="small" label={`${preview.length} صف`} variant="outlined" />
              <Chip size="small" color="success" label={`${readyCount} جاهز`} />
              {duplicateCount > 0 && <Chip size="small" color="warning" label={`${duplicateCount} مكرر`} />}
              {invalidCount > 0 && <Chip size="small" color="error" label={`${invalidCount} ناقص`} />}
            </Box>

            {missingColumns.length > 0 && (
              <Alert severity="warning" sx={{ mb: 1.5 }}>
                مش لاقي عمود: {missingColumns.map((field) => FIELD_LABELS[field]).join('، ')}. راجع أسماء
                العناوين في أول صف، أو نزّل النموذج واملا فيه.
              </Alert>
            )}

            <Alert severity="info" sx={{ mb: 1.5 }}>
              دي معاينة بس. مفيش أي مريض اتسجل لسه.
            </Alert>

            <TableContainer sx={{ maxHeight: 340, border: `1px solid ${G.border}`, borderRadius: '10px' }}>
              <Table size="small" stickyHeader>
                <TableHead>
                  <TableRow>
                    <TableCell sx={{ fontWeight: 700, width: 52 }}>سطر</TableCell>
                    <TableCell sx={{ fontWeight: 700 }}>الاسم</TableCell>
                    <TableCell sx={{ fontWeight: 700 }}>الهاتف</TableCell>
                    <TableCell sx={{ fontWeight: 700 }}>تاريخ الميلاد</TableCell>
                    <TableCell sx={{ fontWeight: 700 }}>الحالة</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {preview.map((row) => (
                    <TableRow key={row.rowNumber} hover>
                      <TableCell sx={{ color: G.textSecondary }}>{row.rowNumber}</TableCell>
                      <TableCell>
                        {`${row.firstName} ${row.lastName}`.trim() || '—'}
                      </TableCell>
                      <TableCell dir="ltr" sx={{ textAlign: 'right' }}>
                        {row.phone || '—'}
                      </TableCell>
                      <TableCell>
                        {/^\d{4}-\d{2}-\d{2}$/.test(row.dateOfBirth)
                          ? formatArabicDate(row.dateOfBirth)
                          : row.dateOfBirth || '—'}
                      </TableCell>
                      <TableCell>
                        <Chip size="small" color={STATUS_COLOR[row.status]} label={STATUS_LABEL[row.status]} />
                        {row.reason && (
                          <Typography sx={{ fontSize: 11.5, color: G.textSecondary, mt: '3px' }}>
                            {row.reason}
                          </Typography>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </Box>
        )}

        {step === 'done' && result && (
          <Box>
            <Alert severity="success" sx={{ mb: 2 }}>
              تم استيراد {result.imported} مريض.
            </Alert>
            {result.skipped > 0 && (
              <Box>
                <Typography sx={{ fontSize: 13, fontWeight: 600, mb: 1 }}>
                  {result.skipped} صف اتساب:
                </Typography>
                <Box component="ul" sx={{ m: 0, pr: 2.5 }}>
                  {result.failures.map((failure) => (
                    <Typography component="li" key={failure.rowNumber} sx={{ fontSize: 12.5, color: G.textSecondary, mb: '4px' }}>
                      سطر {failure.rowNumber}: {failure.reason}
                    </Typography>
                  ))}
                </Box>
              </Box>
            )}
          </Box>
        )}
      </DialogContent>

      <DialogActions sx={{ px: 3, py: 2 }}>
        {step === 'pick' && (
          <Button onClick={handleClose} disabled={busy}>
            إلغاء
          </Button>
        )}
        {step === 'preview' && (
          <>
            <Button onClick={handleClose} disabled={busy}>
              إلغاء
            </Button>
            <Button onClick={() => setStep('pick')} disabled={busy}>
              ملف تاني
            </Button>
            <Button
              variant="contained"
              onClick={handleCommit}
              disabled={busy || readyCount === 0}
              sx={{ bgcolor: G.brand700, '&:hover': { bgcolor: G.brand800 } }}
            >
              {busy ? 'بيستورد…' : `استيراد ${readyCount} مريض`}
            </Button>
          </>
        )}
        {step === 'done' && (
          <Button
            variant="contained"
            onClick={handleClose}
            sx={{ bgcolor: G.brand700, '&:hover': { bgcolor: G.brand800 } }}
          >
            تم
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
};
