import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  MenuItem,
  Paper,
  TextField,
  Typography,
} from '@mui/material';
import { Add, AttachFile, DeleteOutline, Download } from '@mui/icons-material';
import { ipcClient } from '../../api/ipcClient';
import { useAuth } from '../../context/AuthContext';
import { G } from '../../theme/green';
import { formatArabicDate } from '../../utils/format';

interface HistoryPanelProps {
  patientId: string;
}

interface NoteRow {
  id: string;
  noteText: string;
  noteType: string;
  createdBy?: string;
  createdAt: string;
}

interface AttachmentRow {
  id: string;
  fileName: string;
  fileType: string;
  fileSize: number;
  uploadedBy?: string;
  createdAt: string;
}

const NOTE_TYPES: Array<{ value: string; label: string }> = [
  { value: 'General', label: 'عامة' },
  { value: 'Treatment', label: 'علاج' },
  { value: 'Consultation', label: 'استشارة' },
];

const sectionHeader = {
  display: 'flex',
  alignItems: 'center',
  gap: 1,
  flexWrap: 'wrap',
  px: 2,
  py: 1.25,
  borderBottom: `1px solid ${G.border}`,
} as const;

const card = {
  border: `1px solid ${G.border}`,
  borderRadius: '14px',
  boxShadow: '0 1px 2px rgba(15,23,42,.04)',
  overflow: 'hidden',
  mb: '14px',
} as const;

const formatSize = (bytes: number) => {
  if (bytes < 1024) return `${bytes} بايت`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} ك.ب`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} م.ب`;
};

/**
 * "التاريخ" tab of the patient file: the whole record in one place - the money side
 * (invoices and the running balance), the clinical notes, and the x-rays and attachments.
 */
export const HistoryPanel: React.FC<HistoryPanelProps> = ({ patientId }) => {
  const { user, hasPermission } = useAuth();
  const canWrite = hasPermission('treatments:write');
  // A single-doctor clinic: the dentist needs to see what the patient owes on their own
  // file, even though only the front desk holds the billing permission.
  const canBill = hasPermission('billing:read') || canWrite;

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [invoices, setInvoices] = useState<any[]>([]);
  const [notes, setNotes] = useState<NoteRow[]>([]);
  const [attachments, setAttachments] = useState<AttachmentRow[]>([]);
  const [noteText, setNoteText] = useState('');
  const [noteType, setNoteType] = useState('General');
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const [invoiceRes, noteRes, attachmentRes] = await Promise.all([
      canBill ? ipcClient.searchInvoices({ patientId }) : Promise.resolve({ success: true, data: [] } as any),
      ipcClient.getClinicalNotesByPatient(patientId),
      ipcClient.getAttachmentsByPatient(patientId),
    ]);
    if (invoiceRes.success && Array.isArray(invoiceRes.data)) setInvoices(invoiceRes.data);
    if (noteRes.success && Array.isArray(noteRes.data)) setNotes(noteRes.data as NoteRow[]);
    else setError(noteRes.error || 'تعذر تحميل الملاحظات');
    if (attachmentRes.success && Array.isArray(attachmentRes.data)) {
      setAttachments(attachmentRes.data as AttachmentRow[]);
    }
    setLoading(false);
  }, [patientId, canBill]);

  useEffect(() => {
    void load();
  }, [load]);

  const totalBilled = invoices.reduce((sum, inv) => sum + Number(inv.total || 0), 0);
  const totalPaid = invoices.reduce((sum, inv) => sum + Number(inv.amountPaid || 0), 0);
  const balance = invoices.reduce((sum, inv) => sum + Number(inv.balance ?? inv.total ?? 0), 0);

  const addNote = async () => {
    if (!noteText.trim() || !user) return;
    setBusy(true);
    try {
      const res = await ipcClient.createClinicalNote(
        { patientId, noteText: noteText.trim(), noteType },
        user.id
      );
      if (!res.success) {
        setError(res.error || 'تعذر حفظ الملاحظة');
        return;
      }
      setNoteText('');
      await load();
    } finally {
      setBusy(false);
    }
  };

  const removeNote = async (id: string) => {
    setBusy(true);
    try {
      await ipcClient.deleteClinicalNote(id);
      await load();
    } finally {
      setBusy(false);
    }
  };

  const pickFile = () => fileInput.current?.click();

  const uploadFile = async (file: File) => {
    if (!user) return;
    setBusy(true);
    setError('');
    try {
      const buffer = new Uint8Array(await file.arrayBuffer());
      const res = await ipcClient.uploadAttachment(
        { patientId, fileName: file.name, fileType: file.type, fileData: buffer },
        user.id
      );
      if (!res.success) setError(res.error || 'تعذر رفع الملف');
      await load();
    } finally {
      setBusy(false);
    }
  };

  const openAttachment = async (id: string, fileName: string) => {
    const res = await ipcClient.getAttachment(id);
    if (!res.success || !res.data) return;
    const raw = (res.data as any).fileData;
    const bytes = raw?.data ? new Uint8Array(raw.data) : new Uint8Array(raw);
    const blob = new Blob([bytes], { type: (res.data as any).fileType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(url);
  };

  const removeAttachment = async (id: string) => {
    setBusy(true);
    try {
      await ipcClient.deleteAttachment(id);
      await load();
    } finally {
      setBusy(false);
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
    <Box>
      {error && (
        <Alert severity="error" sx={{ mb: 1.5, borderRadius: '10px' }} onClose={() => setError('')}>
          {error}
        </Alert>
      )}

      {/* money */}
      {canBill && (
        <Paper sx={card}>
          <Box sx={sectionHeader}>
            <Typography sx={{ fontSize: 13.5, fontWeight: 700 }}>الفواتير والرصيد</Typography>
            <Typography sx={{ fontSize: 11.5, color: G.textSecondary }}>
              {invoices.length ? `${invoices.length} فاتورة` : 'لا توجد فواتير'}
            </Typography>
            <Box sx={{ marginInlineStart: 'auto', display: 'flex', gap: 1.5, flexWrap: 'wrap' }}>
              <Typography sx={{ fontSize: 12, color: G.textSecondary }}>
                إجمالي: <strong>{totalBilled.toLocaleString()}</strong>
              </Typography>
              <Typography sx={{ fontSize: 12, color: G.textSecondary }}>
                مدفوع: <strong>{totalPaid.toLocaleString()}</strong>
              </Typography>
              <Typography sx={{ fontSize: 12, color: balance > 0 ? '#b45309' : G.brand700, fontWeight: 700 }}>
                المتبقي: {balance.toLocaleString()}
              </Typography>
            </Box>
          </Box>
          {invoices.length === 0 ? (
            <Box sx={{ p: 2.5, textAlign: 'center', fontSize: 12.5, color: G.textSecondary }}>
              لم تُصدر فواتير لهذا المريض بعد.
            </Box>
          ) : (
            invoices.map((inv, index) => (
              <Box
                key={inv.id}
                sx={{
                  display: 'grid',
                  gridTemplateColumns: { xs: '1fr', md: '1fr 120px 110px 110px 100px' },
                  gap: 1.25,
                  alignItems: 'center',
                  px: 2,
                  py: 1.1,
                  borderTop: index === 0 ? 0 : `1px solid ${G.borderSoft}`,
                }}
              >
                <Typography sx={{ fontSize: 12.5, fontWeight: 600 }}>
                  {inv.invoiceNumber || inv.id.slice(0, 8)}
                </Typography>
                <Typography sx={{ fontSize: 11.5, color: G.textSecondary }}>
                  {formatArabicDate(inv.createdAt || inv.date)}
                </Typography>
                <Typography sx={{ fontSize: 12, color: G.textSecondary }}>
                  {Number(inv.total || 0).toLocaleString()}
                </Typography>
                <Typography sx={{ fontSize: 12, color: G.textSecondary }}>
                  {Number(inv.balance ?? 0).toLocaleString()}
                </Typography>
                <Chip
                  size="small"
                  label={
                    inv.status === 'Paid'
                      ? 'مدفوعة'
                      : inv.status === 'Partially Paid' || inv.status === 'Partial'
                        ? 'جزئية'
                        : 'غير مدفوعة'
                  }
                  sx={{
                    height: 22,
                    fontSize: 10.5,
                    fontWeight: 700,
                    justifySelf: 'start',
                    bgcolor: inv.status === 'Paid' ? '#e6f4f1' : G.pageAlt,
                    color: inv.status === 'Paid' ? '#0f766e' : G.textSecondary,
                  }}
                />
              </Box>
            ))
          )}
        </Paper>
      )}

      {/* clinical notes */}
      <Paper sx={card}>
        <Box sx={sectionHeader}>
          <Typography sx={{ fontSize: 13.5, fontWeight: 700 }}>الملاحظات الإكلينيكية</Typography>
          <Typography sx={{ fontSize: 11.5, color: G.textSecondary }}>
            {notes.length ? `${notes.length} ملاحظة` : 'سجل ما قيل وما تقرر في كل جلسة'}
          </Typography>
        </Box>
        {canWrite && (
          <Box sx={{ p: 2, borderBottom: `1px solid ${G.borderSoft}` }}>
            <Box sx={{ display: 'flex', gap: 1.25, flexWrap: 'wrap' }}>
              <TextField
                select
                size="small"
                label="النوع"
                value={noteType}
                onChange={(e) => setNoteType(e.target.value)}
                sx={{ width: 130 }}
              >
                {NOTE_TYPES.map((type) => (
                  <MenuItem key={type.value} value={type.value}>
                    {type.label}
                  </MenuItem>
                ))}
              </TextField>
              <TextField
                size="small"
                multiline
                minRows={1}
                placeholder="ملاحظة على الجلسة..."
                value={noteText}
                onChange={(e) => setNoteText(e.target.value)}
                sx={{ flex: 1, minWidth: 220 }}
              />
              <Button
                size="small"
                variant="contained"
                startIcon={<Add fontSize="small" />}
                disabled={busy || !noteText.trim()}
                onClick={addNote}
                sx={{ bgcolor: G.brand700, '&:hover': { bgcolor: G.brand800 } }}
              >
                إضافة
              </Button>
            </Box>
          </Box>
        )}
        {notes.length === 0 ? (
          <Box sx={{ p: 2.5, textAlign: 'center', fontSize: 12.5, color: G.textSecondary }}>
            لا توجد ملاحظات مسجلة.
          </Box>
        ) : (
          notes.map((note, index) => (
            <Box
              key={note.id}
              sx={{
                px: 2,
                py: 1.2,
                borderTop: index === 0 ? 0 : `1px solid ${G.borderSoft}`,
                display: 'flex',
                gap: 1,
                alignItems: 'flex-start',
              }}
            >
              <Box sx={{ minWidth: 0, flex: 1 }}>
                <Typography sx={{ fontSize: 12.5 }}>{note.noteText}</Typography>
                <Typography sx={{ fontSize: 11, color: G.textMuted }}>
                  {formatArabicDate(note.createdAt)} ·{' '}
                  {NOTE_TYPES.find((t) => t.value === note.noteType)?.label || note.noteType}
                </Typography>
              </Box>
              {canWrite && (
                <Button
                  size="small"
                  onClick={() => removeNote(note.id)}
                  disabled={busy}
                  sx={{ minWidth: 0, p: 0.4, color: G.textMuted }}
                  aria-label="حذف الملاحظة"
                >
                  <DeleteOutline sx={{ fontSize: 16 }} />
                </Button>
              )}
            </Box>
          ))
        )}
      </Paper>

      {/* x-rays and attachments */}
      <Paper sx={card}>
        <Box sx={sectionHeader}>
          <Typography sx={{ fontSize: 13.5, fontWeight: 700 }}>الأشعة والمرفقات</Typography>
          <Typography sx={{ fontSize: 11.5, color: G.textSecondary }}>
            {attachments.length ? `${attachments.length} ملف` : 'أشعة، تحاليل، أو أي مستند'}
          </Typography>
          {canWrite && (
            <Button
              size="small"
              variant="contained"
              startIcon={<AttachFile fontSize="small" />}
              disabled={busy}
              onClick={pickFile}
              sx={{ marginInlineStart: 'auto', bgcolor: G.brand700, '&:hover': { bgcolor: G.brand800 } }}
            >
              رفع ملف
            </Button>
          )}
          <input
            ref={fileInput}
            type="file"
            accept="image/png,image/jpeg,application/pdf"
            style={{ display: 'none' }}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void uploadFile(file);
              e.target.value = '';
            }}
          />
        </Box>
        {attachments.length === 0 ? (
          <Box sx={{ p: 2.5, textAlign: 'center', fontSize: 12.5, color: G.textSecondary }}>
            لا توجد ملفات مرفقة. الأنواع المدعومة: PNG، JPEG، PDF.
          </Box>
        ) : (
          attachments.map((file, index) => (
            <Box
              key={file.id}
              sx={{
                display: 'grid',
                gridTemplateColumns: { xs: '1fr', md: '1fr 120px 110px auto' },
                gap: 1.25,
                alignItems: 'center',
                px: 2,
                py: 1.1,
                borderTop: index === 0 ? 0 : `1px solid ${G.borderSoft}`,
              }}
            >
              <Typography sx={{ fontSize: 12.5, fontWeight: 600 }} noWrap>
                {file.fileName}
              </Typography>
              <Typography sx={{ fontSize: 11.5, color: G.textSecondary }}>
                {formatArabicDate(file.createdAt)}
              </Typography>
              <Typography sx={{ fontSize: 11.5, color: G.textSecondary }}>
                {formatSize(Number(file.fileSize || 0))}
              </Typography>
              <Box sx={{ display: 'flex', gap: 0.5, justifySelf: { xs: 'start', md: 'end' } }}>
                <Button
                  size="small"
                  startIcon={<Download fontSize="small" />}
                  onClick={() => openAttachment(file.id, file.fileName)}
                  sx={{ color: G.text, minWidth: 0 }}
                >
                  تنزيل
                </Button>
                {canWrite && (
                  <Button
                    size="small"
                    onClick={() => removeAttachment(file.id)}
                    disabled={busy}
                    sx={{ minWidth: 0, p: 0.4, color: G.textMuted }}
                    aria-label="حذف الملف"
                  >
                    <DeleteOutline sx={{ fontSize: 16 }} />
                  </Button>
                )}
              </Box>
            </Box>
          ))
        )}
      </Paper>
    </Box>
  );
};
