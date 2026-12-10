import React from 'react';
import { Box, Button, Dialog, Typography } from '@mui/material';
import { Save, Warning } from '@mui/icons-material';
import { G } from '../../theme/green';

interface ConfirmLeaveDialogProps {
  open: boolean;
  saving?: boolean;
  onSaveAndLeave: () => void;
  onDiscard: () => void;
  onCancel: () => void;
}

/**
 * In-app replacement for the native window.confirm the app used to show: the three
 * choices the dentist actually needs (save and leave, leave without saving, stay),
 * styled like the rest of the app instead of the browser/Electron dialog.
 */
export const ConfirmLeaveDialog: React.FC<ConfirmLeaveDialogProps> = ({
  open,
  saving = false,
  onSaveAndLeave,
  onDiscard,
  onCancel,
}) => (
  <Dialog
    open={open}
    onClose={onCancel}
    maxWidth={false}
    PaperProps={{
      sx: { width: 452, borderRadius: '16px', boxShadow: '0 30px 60px -20px rgba(2,6,23,.45)' },
    }}
    slotProps={{ backdrop: { sx: { backgroundColor: 'rgba(11,42,46,.42)' } } }}
  >
    <Box sx={{ display: 'flex', gap: 1.5, p: '20px 20px 0' }}>
      <Box
        sx={{
          width: 40,
          height: 40,
          borderRadius: '12px',
          bgcolor: '#fef3e2',
          color: '#b45309',
          display: 'grid',
          placeItems: 'center',
          flex: '0 0 auto',
        }}
      >
        <Warning sx={{ fontSize: 20 }} />
      </Box>
      <Box>
        <Typography sx={{ fontSize: 15, fontWeight: 700 }}>تعديلات على المخطط غير محفوظة</Typography>
        <Typography sx={{ mt: '5px', fontSize: 12.5, color: G.textSecondary, lineHeight: 1.75 }}>
          لديك تعديلات على مخطط الأسنان لم تُحفظ بعد. إذا خرجت من هذه الشاشة الآن ستفقد هذه
          التعديلات.
        </Typography>
      </Box>
    </Box>
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, p: '16px 20px 18px' }}>
      <Button
        variant="contained"
        startIcon={<Save fontSize="small" />}
        disabled={saving}
        onClick={onSaveAndLeave}
        sx={{ height: 40, bgcolor: G.brand700, '&:hover': { bgcolor: G.brand800 } }}
      >
        {saving ? 'جاري الحفظ...' : 'حفظ المخطط والخروج'}
      </Button>
      <Button
        onClick={onDiscard}
        disabled={saving}
        sx={{
          height: 40,
          border: '1px solid #f1d3d3',
          bgcolor: '#fef7f7',
          color: '#b91c1c',
          '&:hover': { bgcolor: '#fdecec' },
        }}
      >
        الخروج بدون حفظ
      </Button>
      <Button
        onClick={onCancel}
        disabled={saving}
        sx={{ height: 40, border: `1px solid ${G.border}`, color: G.text, '&:hover': { bgcolor: G.pageAlt } }}
      >
        إلغاء والبقاء هنا
      </Button>
      <Typography sx={{ textAlign: 'center', fontSize: 11, color: G.textMuted, mt: '2px' }}>
        يُسجَّل الحفظ باسمك في سجل المريض مع تاريخ ووقت التعديل
      </Typography>
    </Box>
  </Dialog>
);
