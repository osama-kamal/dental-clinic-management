import React, { useState, useEffect } from 'react';
import {
  Box,
  Paper,
  Typography,
  Button,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Grid,
  Divider,
  Alert,
  CircularProgress,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
} from '@mui/material';
import { Save, Cancel } from '@mui/icons-material';
import { ipcClient } from '../../api/ipcClient';
import { useAuth } from '../../context/AuthContext';

const visitStatusLabel: Record<string, string> = { Open: 'مفتوحة', Closed: 'منتهية' };

/** Money on this screen is the clinic's currency, from its own settings. */
const money = (amount: number, symbol: string) => `${Number(amount || 0).toFixed(2)} ${symbol}`.trim();

/** Invoice line text: code, description, and the tooth when the treatment has one. */
const describeTreatment = (treatment: any): string =>
  `${treatment.code} - ${treatment.description}${
    treatment.toothNumber ? ` (سن ${treatment.toothNumber})` : ''
  }`;

interface InvoiceItem {
  treatmentId?: string;
  description: string;
  quantity: number;
  unitPrice: number;
  total: number;
}

interface Patient {
  id: string;
  firstName: string;
  lastName: string;
}

interface InvoiceFormProps {
  patientId?: string;
  treatmentPlanId?: string;
  onClose: (saved: boolean) => void;
}

/**
 * Invoice Form Component
 * Implement invoice creation from treatments
 * Calculate totals automatically
 * Requirements: 5.1, 5.3
 */
export const InvoiceForm: React.FC<InvoiceFormProps> = ({
  patientId: initialPatientId,
  treatmentPlanId,
  onClose,
}) => {
  const { user, hasPermission } = useAuth();
  // The invoice is built from the treatments recorded in the visit: the main process reads their
  // own description and price and ignores anything typed here. The form shows that rather than
  // offering fields that would not be charged.
  const canReadPlans = hasPermission('treatments:read');
  const [patients, setPatients] = useState<Patient[]>([]);
  const [patientId, setPatientId] = useState(initialPatientId || '');
  const [items, setItems] = useState<InvoiceItem[]>([]);
  const [taxRate, setTaxRate] = useState(0);
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [loadingData, setLoadingData] = useState(true);
  const [error, setError] = useState('');
  const [visits, setVisits] = useState<any[]>([]);
  const [currencySymbol, setCurrencySymbol] = useState('ج.م');
  const [visitId, setVisitId] = useState('');

  useEffect(() => {
    loadInitialData();
    // The clinic's default tax applies to a new invoice; it stays editable.
    ipcClient.getClinicSettings().then((res) => {
      if (res.success && res.data) {
        const rate = Number((res.data as any).taxRate || 0);
        if (rate > 0) setTaxRate(rate);
      }
    });
  }, []);

  useEffect(() => {
    ipcClient.getClinicSettings().then((res) => {
      const symbol = (res.data as any)?.currencySymbol;
      if (res.success && symbol) setCurrencySymbol(symbol);
    });
  }, []);

  useEffect(() => {
    if (treatmentPlanId) {
      loadTreatmentPlan();
    }
  }, [treatmentPlanId]);

  // Without a plan id, the invoice pulls treatments: from the chosen visit when one is
  // selected, otherwise from the patient's whole plan.
  useEffect(() => {
    if (treatmentPlanId || !patientId) return;
    (async () => {
      // The billing projection: the same treatments, cut down to what an invoice line needs,
      // so this screen works for the front desk without opening the clinical record.
      const res = visitId
        ? await ipcClient.getTreatmentsForVisitBilling(visitId)
        : await ipcClient.getTreatmentsByPatient(patientId);
      if (!res.success || !Array.isArray(res.data)) return;
      const treatments: any[] = visitId
        ? res.data
        : res.data.flatMap((plan: any) => plan.treatments || []);
      setItems(
        treatments
          .filter((t: any) => t.status !== 'Cancelled' && !t.invoiced)
          .map((t: any) => ({
            treatmentId: t.id,
            description: describeTreatment(t),
            quantity: 1,
            unitPrice: t.cost ?? t.estimatedCost,
            total: t.cost ?? t.estimatedCost,
          }))
      );
    })();
  }, [patientId, treatmentPlanId, visitId]);

  // The visit picker lists this patient's visits, newest first.
  useEffect(() => {
    if (!patientId) {
      setVisits([]);
      return;
    }
    (async () => {
      const res = await ipcClient.getVisitsForBilling(patientId);
      if (res.success && Array.isArray(res.data)) setVisits(res.data);
    })();
  }, [patientId]);

  const loadInitialData = async () => {
    setLoadingData(true);
    try {
      const response = await ipcClient.searchPatients({});
      if (response.success && response.data) {
        setPatients(response.data);
      }
    } catch (err) {
      setError('فشل تحميل المرضى');
    } finally {
      setLoadingData(false);
    }
  };

  const loadTreatmentPlan = async () => {
    if (!treatmentPlanId) return;

    try {
      const response = await ipcClient.getTreatmentPlan(treatmentPlanId);
      if (response.success && response.data) {
        const plan = response.data;
        const invoiceItems: InvoiceItem[] = plan.treatments.map((t: any) => ({
          description: describeTreatment(t),
          treatmentId: t.id,
          quantity: 1,
          unitPrice: t.actualCost || t.estimatedCost,
          total: t.actualCost || t.estimatedCost,
        }));
        setItems(invoiceItems);
      }
    } catch (err) {
      setError('فشل تحميل خطة العلاج');
    }
  };

  const handleRemoveItem = (index: number) => {
    setItems(items.filter((_, i) => i !== index));
  };

  const handleItemChange = (index: number, field: keyof InvoiceItem, value: any) => {
    const updated = [...items];
    updated[index] = { ...updated[index], [field]: value };

    // Recalculate total
    if (field === 'quantity' || field === 'unitPrice') {
      updated[index].total = updated[index].quantity * updated[index].unitPrice;
    }

    setItems(updated);
  };

  const calculateSubtotal = (): number => {
    return items.reduce((sum, item) => sum + item.total, 0);
  };

  const calculateTax = (): number => {
    return calculateSubtotal() * (taxRate / 100);
  };

  const calculateTotal = (): number => {
    return calculateSubtotal() + calculateTax();
  };

  const handleSubmit = async () => {
    if (!patientId) {
      setError('اختر المريض أولاً');
      return;
    }

    if (items.length === 0) {
      setError('أضف بنداً واحداً على الأقل');
      return;
    }

    if (!user) {
      setError('المستخدم غير مسجل الدخول');
      return;
    }

    setLoading(true);
    setError('');

    try {
      const invoiceData = {
        patientId,
        items,
        subtotal: calculateSubtotal(),
        taxRate,
        taxAmount: calculateTax(),
        total: calculateTotal(),
        notes,
      };

      const response = await ipcClient.createInvoice(invoiceData, user.id);

      if (response.success) {
        onClose(true);
      } else {
        setError(response.error || 'فشل إنشاء الفاتورة');
      }
    } catch (err) {
      setError('تعذر الاتصال');
    } finally {
      setLoading(false);
    }
  };

  if (loadingData) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', p: 4 }}>
        <CircularProgress />
      </Box>
    );
  }

  return (
    <Box>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1, mb: 3 }}>
        <Typography variant="h4">إنشاء فاتورة</Typography>
        <Button variant="outlined" startIcon={<Cancel />} onClick={() => onClose(false)}>
          إلغاء
        </Button>
      </Box>

      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      <Paper sx={{ p: 3, mb: 2 }}>
        <Typography variant="h6" gutterBottom>
          بيانات المريض
        </Typography>
        <FormControl fullWidth required>
          <InputLabel>المريض</InputLabel>
          <Select
            value={patientId}
            onChange={(e) => setPatientId(e.target.value)}
            disabled={loading || !!initialPatientId}
            label="المريض"
          >
            {patients.map((patient) => (
              <MenuItem key={patient.id} value={patient.id}>
                {patient.firstName} {patient.lastName}
              </MenuItem>
            ))}
          </Select>
        </FormControl>
        {!treatmentPlanId && (
          <FormControl fullWidth sx={{ mt: 2 }}>
            <InputLabel>الزيارة (اختياري)</InputLabel>
            <Select
              value={visitId}
              onChange={(e) => setVisitId(e.target.value)}
              label="الزيارة (اختياري)"
              disabled={loading || visits.length === 0}
            >
              {canReadPlans && (
                <MenuItem value="">
                  <em>الخطة كاملة</em>
                </MenuItem>
              )}
              {visits.map((visit) => (
                <MenuItem key={visit.id} value={visit.id}>
                  {new Date(visit.startedAt || visit.createdAt).toLocaleString()} -{' '}
                  {visitStatusLabel[visit.status] || visit.status}
                  {visit.dentistName ? ` - ${visit.dentistName}` : ''}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
        )}
      </Paper>

      <Paper sx={{ p: 3, mb: 2 }}>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2 }}>
          <Typography variant="h6">بنود الفاتورة</Typography>
          <Typography variant="body2" color="text.secondary">
            البنود تأتي من العلاجات المسجلة في الزيارة
          </Typography>
        </Box>

        <TableContainer>
          <Table sx={{ minWidth: 560 }}>
            <TableHead>
              <TableRow>
                <TableCell width="40%">الوصف</TableCell>
                <TableCell width="15%" align="right">الكمية</TableCell>
                <TableCell width="20%" align="right">سعر الوحدة</TableCell>
                <TableCell width="20%" align="right">الإجمالي</TableCell>
                <TableCell width="5%" align="right">إجراء</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {items.map((item, index) => (
                <TableRow key={index}>
                  <TableCell>
                    <TextField
                      fullWidth
                      size="small"
                      value={item.description}
                      disabled
                      title={item.treatmentId ? 'وصف العلاج كما سُجل' : undefined}
                    />
                  </TableCell>
                  <TableCell align="right">
                    <TextField
                      type="number"
                      size="small"
                      value={item.quantity}
                      disabled
                      inputProps={{ min: 1, style: { textAlign: 'right' } }}
                    />
                  </TableCell>
                  <TableCell align="right">
                    <TextField
                      type="number"
                      size="small"
                      value={item.unitPrice}
                      disabled
                      inputProps={{ min: 0, step: 0.01, style: { textAlign: 'right' } }}
                    />
                  </TableCell>
                  <TableCell align="right">
                    <Typography fontWeight="bold">{money(item.total, currencySymbol)}</Typography>
                  </TableCell>
                  <TableCell align="right">
                    <Button
                      size="small"
                      color="error"
                      onClick={() => handleRemoveItem(index)}
                      disabled={loading}
                    >
                      حذف
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
              {items.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} align="center">
                    <Typography color="text.secondary">
                      {canReadPlans
                        ? 'لم تُضف بنود. اختر زيارة فيها علاجات مسجلة، أو اختر علاجاً من خطة المريض.'
                        : 'مفيش علاجات مسجلة في الزيارة دي. سجّلها من شاشة الطبيب الأول، وبعدها تظهر هنا كبند.'}
                    </Typography>
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>
      </Paper>

      <Paper sx={{ p: 3, mb: 2 }}>
        <Grid container spacing={2}>
          <Grid item xs={12} md={6}>
            <TextField
              fullWidth
              multiline
              rows={3}
              label="ملاحظات"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              disabled={loading}
            />
          </Grid>
          <Grid item xs={12} md={6}>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <TextField
                label="نسبة الضريبة (%)"
                type="number"
                value={taxRate}
                onChange={(e) => setTaxRate(parseFloat(e.target.value) || 0)}
                disabled={loading}
                inputProps={{ min: 0, max: 100, step: 0.1 }}
              />
              <Divider />
              <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                <Typography>المجموع الفرعي:</Typography>
                <Typography fontWeight="bold">{money(calculateSubtotal(), currencySymbol)}</Typography>
              </Box>
              <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                <Typography>الضريبة ({taxRate}%):</Typography>
                <Typography fontWeight="bold">{money(calculateTax(), currencySymbol)}</Typography>
              </Box>
              <Divider />
              <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                <Typography variant="h6">الإجمالي:</Typography>
                <Typography variant="h6" color="primary">
                  {money(calculateTotal(), currencySymbol)}
                </Typography>
              </Box>
            </Box>
          </Grid>
        </Grid>
      </Paper>

      <Box sx={{ display: 'flex', gap: 2, justifyContent: 'flex-end' }}>
        <Button variant="outlined" onClick={() => onClose(false)} disabled={loading}>
          إلغاء
        </Button>
        <Button
          variant="contained"
          startIcon={loading ? <CircularProgress size={20} /> : <Save />}
          onClick={handleSubmit}
          disabled={loading || items.length === 0 || !patientId}
        >
          {loading ? 'Creating...' : 'إنشاء فاتورة'}
        </Button>
      </Box>
    </Box>
  );
};
