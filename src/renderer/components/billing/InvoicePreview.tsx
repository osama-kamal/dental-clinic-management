import { invoiceStatusLabel } from './invoiceStatus';
import { formatArabicDate } from '../../utils/format';
import { downloadFile } from '../../utils/downloadFile';
import React, { useState, useEffect } from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  Box,
  Paper,
  Typography,
  Divider,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  CircularProgress,
  Alert,
  Grid,
} from '@mui/material';
import { PictureAsPdf, Close, Print } from '@mui/icons-material';
import { ipcClient } from '../../api/ipcClient';

interface InvoiceItem {
  description: string;
  quantity: number;
  unitPrice: number;
  total: number;
}

interface Payment {
  id: string;
  amount: number;
  paymentMethod: string;
  paymentDate: string;
  reference?: string;
}

interface Invoice {
  id: string;
  invoiceNumber: string;
  invoiceDate: string;
  patientId: string;
  patientName: string;
  patientPhone?: string;
  patientEmail?: string;
  items: InvoiceItem[];
  subtotal: number;
  taxRate: number;
  taxAmount: number;
  discountPercentage?: number;
  discountAmount?: number;
  total: number;
  balance: number;
  status: 'Unpaid' | 'Partially Paid' | 'Paid';
  notes?: string;
  payments?: Payment[];
}

interface InvoicePreviewProps {
  invoiceId: string | null;
  open: boolean;
  onClose: () => void;
}

/**
 * Invoice Preview Component
 * Display printable invoice view
 * Add PDF export button
 * Requirements: 5.8
 */
export const InvoicePreview: React.FC<InvoicePreviewProps> = ({ invoiceId, open, onClose }) => {
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [clinic, setClinic] = useState<any>(null);
  const currency = clinic?.currencySymbol || '';
  const money = (amount: number) => `${Number(amount || 0).toFixed(2)} ${currency}`.trim();
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    ipcClient.getClinicSettings().then((res) => {
      if (res.success && res.data) setClinic(res.data);
    });
  }, []);

  useEffect(() => {
    if (invoiceId && open) {
      loadInvoice();
    }
  }, [invoiceId, open]);

  const loadInvoice = async () => {
    if (!invoiceId) return;

    setLoading(true);
    setError('');
    try {
      const response = await ipcClient.getInvoice(invoiceId);
      if (response.success && response.data) {
        setInvoice(response.data);
      } else {
        setError(response.error || 'فشل تحميل الفاتورة');
      }
    } catch (err) {
      setError('تعذر الاتصال');
    } finally {
      setLoading(false);
    }
  };

  const handleExportPDF = async () => {
    if (!invoiceId) return;

    setExporting(true);
    setError('');
    try {
      const response = await ipcClient.generateInvoicePDF(invoiceId);
      if (response.success && response.data) {
        downloadFile(response.data, 'application/pdf', `${invoice?.invoiceNumber || 'invoice'}.pdf`);
        alert('تم تنزيل ملف الفاتورة');
      } else {
        setError(response.error || 'فشل إنشاء ملف PDF');
      }
    } catch (err) {
      setError('تعذر الاتصال');
    } finally {
      setExporting(false);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  if (loading) {
    return (
      <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
        <DialogContent>
          <Box sx={{ display: 'flex', justifyContent: 'center', p: 4 }}>
            <CircularProgress />
          </Box>
        </DialogContent>
      </Dialog>
    );
  }

  if (!invoice) {
    return null;
  }

  return (
    <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <Typography variant="h5">معاينة الفاتورة</Typography>
          <Button startIcon={<Close />} onClick={onClose}>
            إغلاق
          </Button>
        </Box>
      </DialogTitle>

      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

        <Paper sx={{ p: 4 }} id="invoice-content">
          {/* Header */}
          <Box sx={{ mb: 4 }}>
            <Typography variant="h4" gutterBottom>
              فاتورة
            </Typography>
            <Grid container spacing={2}>
              <Grid item xs={6}>
                {clinic?.logoData ? (
                  <Box
                    component="img"
                    alt="شعار العيادة"
                    src={`data:${clinic.logoType || 'image/png'};base64,${clinic.logoData}`}
                    sx={{ maxHeight: 56, mb: 1 }}
                  />
                ) : null}
                <Typography variant="h6" color="primary">
                  {clinic?.name || 'عيادة الأسنان'}
                </Typography>
                {clinic?.address ? (
                  <Typography variant="body2" color="text.secondary">
                    {clinic.address}
                  </Typography>
                ) : null}
                {clinic?.phone ? (
                  <Typography variant="body2" color="text.secondary">
                    {clinic.phone}
                  </Typography>
                ) : null}
              </Grid>
              <Grid item xs={6} sx={{ textAlign: 'right' }}>
                <Typography variant="h6">
                  رقم الفاتورة: {invoice.invoiceNumber}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  التاريخ: {formatArabicDate(invoice.invoiceDate)}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  الحالة: {invoiceStatusLabel(invoice.status)}
                </Typography>
              </Grid>
            </Grid>
          </Box>

          <Divider sx={{ my: 3 }} />

          {/* Patient Information */}
          <Box sx={{ mb: 4 }}>
            <Typography variant="h6" gutterBottom>
              إلى:
            </Typography>
            <Typography variant="body1" fontWeight="bold">
              {invoice.patientName}
            </Typography>
            {invoice.patientPhone && (
              <Typography variant="body2" color="text.secondary">
                Phone: {invoice.patientPhone}
              </Typography>
            )}
            {invoice.patientEmail && (
              <Typography variant="body2" color="text.secondary">
                Email: {invoice.patientEmail}
              </Typography>
            )}
          </Box>

          {/* Invoice Items */}
          <TableContainer sx={{ mb: 3 }}>
            <Table>
              <TableHead>
                <TableRow>
                  <TableCell><strong>الوصف</strong></TableCell>
                  <TableCell align="right"><strong>الكمية</strong></TableCell>
                  <TableCell align="right"><strong>سعر الوحدة</strong></TableCell>
                  <TableCell align="right"><strong>الإجمالي</strong></TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {invoice.items.map((item, index) => (
                  <TableRow key={index}>
                    <TableCell>{item.description}</TableCell>
                    <TableCell align="right">{item.quantity}</TableCell>
                    <TableCell align="right">{money(item.unitPrice)}</TableCell>
                    <TableCell align="right">{money(item.total)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>

          {/* Totals */}
          <Box sx={{ display: 'flex', justifyContent: 'flex-end', mb: 3 }}>
            <Box sx={{ width: '300px' }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 1 }}>
                <Typography>المجموع الفرعي:</Typography>
                <Typography>{money(invoice.subtotal)}</Typography>
              </Box>
              {invoice.discountPercentage && invoice.discountPercentage > 0 && (
                <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 1 }}>
                  <Typography>Discount ({invoice.discountPercentage}%):</Typography>
                  <Typography>-{money(invoice.discountAmount || 0)}</Typography>
                </Box>
              )}
              <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 1 }}>
                <Typography>الضريبة ({invoice.taxRate}%):</Typography>
                <Typography>{money(invoice.taxAmount)}</Typography>
              </Box>
              <Divider sx={{ my: 1 }} />
              <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 2 }}>
                <Typography variant="h6">الإجمالي:</Typography>
                <Typography variant="h6" color="primary">
                  {money(invoice.total)}
                </Typography>
              </Box>
              {invoice.payments && invoice.payments.length > 0 && (
                <>
                  <Divider sx={{ my: 1 }} />
                  <Typography variant="subtitle2" gutterBottom>
                    المدفوعات:
                  </Typography>
                  {invoice.payments.map((payment) => (
                    <Box key={payment.id} sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.5 }}>
                      <Typography variant="body2" color="text.secondary">
                        {new Date(payment.paymentDate).toLocaleDateString()} - {payment.paymentMethod}
                      </Typography>
                      <Typography variant="body2">-{money(payment.amount)}</Typography>
                    </Box>
                  ))}
                  <Divider sx={{ my: 1 }} />
                  <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                    <Typography variant="h6">المتبقي المستحق:</Typography>
                    <Typography variant="h6" color={invoice.balance > 0 ? 'error' : 'success'}>
                      {money(invoice.balance)}
                    </Typography>
                  </Box>
                </>
              )}
            </Box>
          </Box>

          {/* Notes */}
          {invoice.notes && (
            <Box sx={{ mt: 3 }}>
              <Typography variant="subtitle2" gutterBottom>
                ملاحظات:
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {invoice.notes}
              </Typography>
            </Box>
          )}

          {/* Footer */}
          <Box sx={{ mt: 4, pt: 2, borderTop: '1px solid #e0e0e0' }}>
            <Typography variant="body2" color="text.secondary" align="center">
              شكراً لتعاملكم معنا
            </Typography>
          </Box>
        </Paper>
      </DialogContent>

      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose}>إغلاق</Button>
        <Button
          variant="outlined"
          startIcon={<Print />}
          onClick={handlePrint}
        >
          طباعة
        </Button>
        <Button
          variant="contained"
          startIcon={exporting ? <CircularProgress size={20} /> : <PictureAsPdf />}
          onClick={handleExportPDF}
          disabled={exporting}
        >
          {exporting ? 'Exporting...' : 'تصدير PDF'}
        </Button>
      </DialogActions>
    </Dialog>
  );
};
