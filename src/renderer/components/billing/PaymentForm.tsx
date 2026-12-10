import React, { useEffect, useRef, useState } from 'react';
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
  /**
   * One id per payment attempt, kept in storage so a retry after a lost connection or a restart
   * carries the same id and the server can tell it apart from a second payment. Changing the
   * amount or the method makes it a different payment, so it gets a new id.
   */
  const requestId = useRef<string>('');
  const requestKey = invoice?.id ? `payment-request:${invoice.id}` : '';

  useEffect(() => {
    if (!invoice?.id) return;
    const key = `payment-request:${invoice.id}`;
    const mint = () => {
      const id =
        typeof crypto !== 'undefined' && 'randomUUID' in crypto
          ? crypto.randomUUID()
          : `pay-${Date.now()}-${Math.random().toString(16).slice(2)}`;
      localStorage.setItem(key, JSON.stringify({ id, amount: invoice.balance, method: 'Cash' }));
      return id;
    };
    try {
      const stored = localStorage.getItem(key);
      if (!stored) {
        requestId.current = mint();
        return;
      }
      const parsed = JSON.parse(stored);
      requestId.current = parsed?.id || mint();
    } catch {
      requestId.current = mint();
    }
  }, [invoice?.id, invoice?.balance]);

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

    // A changed amount or method is a different payment, so it must not reuse the earlier id.
    // But if the earlier attempt never got an answer and actually landed, the replacement would
    // take the money twice: ask the host first and stop if it already has that payment.
    if (requestKey) {
      try {
        const stored = localStorage.getItem(requestKey);
        const parsed = stored ? JSON.parse(stored) : null;
        const changed = !parsed || parsed.amount !== amount || parsed.method !== paymentMethod;
        if (parsed?.id && changed) {
          const known = await ipcClient.paymentByRequest(parsed.id);
          if (known.success && known.data) {
            localStorage.removeItem(requestKey);
            setLoading(false);
            setError('الدفعة السابقة وصلت خلاص واتسجلت. حدّث القائمة قبل تسجيل دفعة جديدة.');
            return;
          }
        }
        if (!requestId.current || changed) {
          requestId.current =
            typeof crypto !== 'undefined' && 'randomUUID' in crypto
              ? crypto.randomUUID()
              : `pay-${Date.now()}-${Math.random().toString(16).slice(2)}`;
          localStorage.setItem(requestKey, JSON.stringify({ id: requestId.current, amount, method: paymentMethod }));
        }
      } catch {
        /* storage unavailable: the id in memory still keeps this attempt's retries together */
      }
    }

    try {
      const response = await ipcClient.recordPayment(
        invoice.id,
        { amount, paymentMethod, reference, notes },
        user.id,
        requestId.current
      );

      if (response.success) {
        if (requestKey) {
          try {
            localStorage.removeItem(requestKey);
          } catch {
            /* nothing to clean up */
          }
        }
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
