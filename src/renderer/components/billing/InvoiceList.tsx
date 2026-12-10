import { invoiceStatusLabel } from './invoiceStatus';
import { downloadFile } from '../../utils/downloadFile';
import React, { useState, useEffect } from 'react';
import {
  Box,
  Paper,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Button,
  IconButton,
  Typography,
  Chip,
  TablePagination,
  CircularProgress,
  Alert,
  Grid,
  MenuItem,
  FormControl,
  InputLabel,
  Select,
} from '@mui/material';
import { Add, Visibility, Payment, PictureAsPdf, FilterList } from '@mui/icons-material';
import { ipcClient } from '../../api/ipcClient';
import { formatArabicDate } from '../../utils/format';

interface Invoice {
  id: string;
  invoiceNumber: string;
  patientId: string;
  patientName: string;
  invoiceDate: string;
  total: number;
  balance: number;
  status: 'Unpaid' | 'Partially Paid' | 'Paid';
}

interface InvoiceListProps {
  onAddInvoice?: () => void;
  onViewInvoice?: (invoice: Invoice) => void;
  onRecordPayment?: (invoice: Invoice) => void;
}

export const InvoiceList: React.FC<InvoiceListProps> = ({
  onAddInvoice,
  onViewInvoice,
  onRecordPayment,
}) => {
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [currency, setCurrency] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(10);
  const [showFilters, setShowFilters] = useState(false);
  const [filters, setFilters] = useState({
    startDate: '',
    endDate: '',
    status: '',
    patientName: '',
  });

  useEffect(() => {
    loadInvoices();
  }, [filters]);

  useEffect(() => {
    ipcClient.getClinicSettings().then((res) => {
      if (res.success && res.data) setCurrency((res.data as any).currencySymbol || '');
    });
  }, []);

  const loadInvoices = async () => {
    setLoading(true);
    setError('');
    try {
      const response = await ipcClient.searchInvoices(filters);
      if (response.success && response.data) {
        setInvoices(response.data);
      } else {
        setError(response.error || 'فشل تحميل الفواتير');
      }
    } catch (err) {
      setError('تعذر الاتصال');
    } finally {
      setLoading(false);
    }
  };

  const handleExportPDF = async (invoiceId: string) => {
    try {
      const response = await ipcClient.generateInvoicePDF(invoiceId);
      if (response.success && response.data) {
        downloadFile(response.data, 'application/pdf', `${invoices.find((i) => i.id === invoiceId)?.invoiceNumber || 'invoice'}.pdf`);
        alert('تم تنزيل ملف الفاتورة');
      } else {
        setError(response.error || 'فشل إنشاء ملف PDF');
      }
    } catch (err) {
      setError('تعذر الاتصال');
    }
  };

  const money = (value: number) => `${Number(value || 0).toFixed(2)} ${currency}`.trim();

  const getStatusColor = (status: Invoice['status']) => {
    switch (status) {
      case 'Paid':
        return 'success';
      case 'Partially Paid':
        return 'warning';
      case 'Unpaid':
        return 'error';
      default:
        return 'default';
    }
  };

  return (
    <Box>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1, mb: 3 }}>
        <Typography variant="h4">الفواتير</Typography>
        <Box sx={{ display: 'flex', gap: 1 }}>
          <Button
            variant="outlined"
            startIcon={<FilterList />}
            onClick={() => setShowFilters(!showFilters)}
          >
            {showFilters ? 'إخفاء الفلاتر' : 'إظهار الفلاتر'}
          </Button>
          <Button variant="contained" startIcon={<Add />} onClick={onAddInvoice}>
            فاتورة جديدة
          </Button>
        </Box>
      </Box>

      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      {showFilters && (
        <Paper sx={{ p: 2, mb: 2 }}>
          <Grid container spacing={2}>
            <Grid item xs={12} sm={6} md={3}>
              <TextField
                fullWidth
                label="من تاريخ"
                type="date"
                value={filters.startDate}
                onChange={(e) => setFilters({ ...filters, startDate: e.target.value })}
                InputLabelProps={{ shrink: true }}
                size="small"
              />
            </Grid>
            <Grid item xs={12} sm={6} md={3}>
              <TextField
                fullWidth
                label="إلى تاريخ"
                type="date"
                value={filters.endDate}
                onChange={(e) => setFilters({ ...filters, endDate: e.target.value })}
                InputLabelProps={{ shrink: true }}
                size="small"
              />
            </Grid>
            <Grid item xs={12} sm={6} md={3}>
              <FormControl fullWidth size="small">
                <InputLabel>الحالة</InputLabel>
                <Select
                  value={filters.status}
                  onChange={(e) => setFilters({ ...filters, status: e.target.value })}
                  label="الحالة"
                >
                  <MenuItem value="">All</MenuItem>
                  <MenuItem value="Paid">Paid</MenuItem>
                  <MenuItem value="Partially Paid">Partially Paid</MenuItem>
                  <MenuItem value="Unpaid">Unpaid</MenuItem>
                </Select>
              </FormControl>
            </Grid>
            <Grid item xs={12} sm={6} md={3}>
              <TextField
                fullWidth
                label="اسم المريض"
                value={filters.patientName}
                onChange={(e) => setFilters({ ...filters, patientName: e.target.value })}
                size="small"
              />
            </Grid>
          </Grid>
        </Paper>
      )}

      {loading ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', p: 4 }}>
          <CircularProgress />
        </Box>
      ) : (
        <Paper>
          <TableContainer>
            <Table>
              <TableHead>
                <TableRow>
                  <TableCell>رقم الفاتورة</TableCell>
                  <TableCell>التاريخ</TableCell>
                  <TableCell>المريض</TableCell>
                  <TableCell align="right">الإجمالي</TableCell>
                  <TableCell align="right">المتبقي</TableCell>
                  <TableCell>الحالة</TableCell>
                  <TableCell align="right">إجراءات</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {invoices
                  .slice(page * rowsPerPage, page * rowsPerPage + rowsPerPage)
                  .map((invoice) => (
                    <TableRow key={invoice.id} hover>
                      <TableCell>{invoice.invoiceNumber}</TableCell>
                      <TableCell>{formatArabicDate(invoice.invoiceDate)}</TableCell>
                      <TableCell>{invoice.patientName}</TableCell>
                      <TableCell align="right">{money(invoice.total)}</TableCell>
                      <TableCell align="right">{money(invoice.balance)}</TableCell>
                      <TableCell>
                        <Chip label={invoiceStatusLabel(invoice.status)} color={getStatusColor(invoice.status)} size="small" />
                      </TableCell>
                      <TableCell align="right">
                        <IconButton size="small" onClick={() => onViewInvoice?.(invoice)}>
                          <Visibility />
                        </IconButton>
                        {invoice.status !== 'Paid' && (
                          <IconButton size="small" onClick={() => onRecordPayment?.(invoice)}>
                            <Payment />
                          </IconButton>
                        )}
                        <IconButton size="small" onClick={() => handleExportPDF(invoice.id)}>
                          <PictureAsPdf />
                        </IconButton>
                      </TableCell>
                    </TableRow>
                  ))}
                {invoices.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={7} align="center">
                      <Typography color="text.secondary">لا توجد فواتير</Typography>
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
          <TablePagination labelRowsPerPage="عدد الصفوف في الصفحة"
            rowsPerPageOptions={[10, 25, 50, 100]}
            component="div"
            count={invoices.length}
            rowsPerPage={rowsPerPage}
            page={page}
            onPageChange={(_, newPage) => setPage(newPage)}
            onRowsPerPageChange={(e) => {
              setRowsPerPage(parseInt(e.target.value, 10));
              setPage(0);
            }}
          />
        </Paper>
      )}
    </Box>
  );
};
