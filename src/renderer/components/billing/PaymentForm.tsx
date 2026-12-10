import React, { useEffect, useState } from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  TextField,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  Grid,
  Typography,
  Alert,
  CircularProgress,
  Box,
} from '@mui/material';
import { ipcClient } from '../../api/ipcClient';
import { useAuth } from '../../context/AuthContext';

interface Invoice {
  id: string;
  invoiceNumber: string;
  patientName: string;
  total: number;
  balance: number;
}

interface PaymentFormProps {
  invoice: Invoice | null;
  open: boolean;
  onClose: (updated: boolean) => void;
}

export const PaymentForm: React.FC<PaymentFormProps> = ({ invoice, open, onClose }) => {
  const { user } = useAuth();
  const [amount, setAmount] = useState(invoice?.balance || 0);
  const [paymentMethod, setPaymentMethod] = useState('Cash');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [currency, setCurrency] = useState('');

  useEffect(() => {
    ipcClient.getClinicSettings().then((res) => {
      if (res.success && res.data) setCurrency((res.data as any).currencySymbol || '');
    });
  }, []);

  const handleSubmit = async () => {
    if (!invoice || !user) return;
    if (amount <= 0 || amount > invoice.balance) {
      setError('قيمة الدفعة غير صحيحة');
      return;
    }

    setLoading(true);
    setError('');

    try {
      const response = await ipcClient.recordPayment(
        invoice.id,
        { amount, paymentMethod, reference, notes },
        user.id
      );

      if (response.success) {
        onClose(true);
      } else {
        setError(response.error || 'فشل تسجيل الدفعة');
      }
    } catch (err) {
      setError('تعذر الاتصال');
    } finally {
      setLoading(false);
    }
  };

  if (!invoice) return null;

  return (
    <Dialog open={open} onClose={() => onClose(false)} maxWidth="sm" fullWidth>
      <DialogTitle>تسجيل دفعة</DialogTitle>
      <DialogContent>
        <Box sx={{ mb: 2, mt: 1 }}>
          <Typography variant="subtitle2" color="text.secondary">فاتورة</Typography>
          <Typography variant="body1" fontWeight="bold">
            {invoice.invoiceNumber} - {invoice.patientName}
          </Typography>
          <Typography variant="h6" color="primary" sx={{ mt: 1 }}>
            المتبقي: {invoice.balance.toFixed(2)} {currency}
          </Typography>
        </Box>

        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

        <Grid container spacing={2}>
          <Grid item xs={12}>
            <TextField
              fullWidth
              required
              label="قيمة الدفعة"
              type="number"
              value={amount}
              onChange={(e) => setAmount(parseFloat(e.target.value))}
              disabled={loading}
              inputProps={{ min: 0, max: invoice.balance, step: 0.01 }}
              InputProps={{ startAdornment: <Typography sx={{ mr: 1 }}>{currency}</Typography> }}
            />
          </Grid>
          <Grid item xs={12}>
            <FormControl fullWidth required>
              <InputLabel>طريقة الدفع</InputLabel>
              <Select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value)}
                disabled={loading}
                label="طريقة الدفع"
              >
                <MenuItem value="Cash">نقدي</MenuItem>
                <MenuItem value="بطاقة ائتمان">بطاقة ائتمان</MenuItem>
                <MenuItem value="بطاقة خصم">بطاقة خصم</MenuItem>
                <MenuItem value="Check">شيك</MenuItem>
                <MenuItem value="Insurance">تأمين</MenuItem>
              </Select>
            </FormControl>
          </Grid>
          <Grid item xs={12}>
            <TextField
              fullWidth
              label="رقم المرجع"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              disabled={loading}
              placeholder="رقم الشيك أو رقم العملية..."
            />
          </Grid>
          <Grid item xs={12}>
            <TextField
              fullWidth
              multiline
              rows={2}
              label="ملاحظات"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              disabled={loading}
            />
          </Grid>
        </Grid>
      </DialogContent>
      <DialogActions>
        <Button onClick={() => onClose(false)} disabled={loading}>إلغاء</Button>
        <Button
          onClick={handleSubmit}
          variant="contained"
          disabled={loading || amount <= 0}
          startIcon={loading ? <CircularProgress size={20} /> : null}
        >
          {loading ? 'Recording...' : 'تسجيل دفعة'}
        </Button>
      </DialogActions>
    </Dialog>
  );
};
