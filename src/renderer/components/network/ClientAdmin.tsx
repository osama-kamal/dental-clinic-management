import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  MenuItem,
  Paper,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { ipcClient } from '../../api/ipcClient';
import { G } from '../../theme/green';
import { TreatmentMaterialsPanel, MaterialsApi } from '../inventory/TreatmentMaterialsPanel';

const money = (amount: number, symbol: string) => `${Number(amount || 0).toFixed(2)} ${symbol}`.trim();

const invoiceStatus: Record<string, string> = {
  Unpaid: 'غير مدفوعة',
  Partial: 'مدفوعة جزئياً',
  Paid: 'مدفوعة',
  Cancelled: 'ملغي',
};

/** The administrator's screens, reached over the connection while an Administrator is signed in here. */
const gatewayMaterials: MaterialsApi = {
  list: () => ipcClient.adminMaterials(),
  save: (input) => ipcClient.adminSaveMaterial(input),
  remove: (code, itemId) => ipcClient.adminDeleteMaterial(code, itemId),
  inventory: async () => {
    const res = await ipcClient.adminInventory();
    return res.success && Array.isArray(res.data) ? res.data : [];
  },
};

const ClientInventory: React.FC<{ currencySymbol: string }> = () => {
  const [rows, setRows] = useState<any[]>([]);
  const [editing, setEditing] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    const res = await ipcClient.adminInventory();
    if (res.success) setRows(Array.isArray(res.data) ? res.data : []);
    else setError(res.error || 'تعذر قراءة المخزون');
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (row: any) => {
    const value = Number(editing[row.id] ?? row.quantity);
    if (!Number.isFinite(value) || value < 0) {
      setError('الكمية مش صحيحة');
      return;
    }
    const res = await ipcClient.adminAdjustInventory(row.id, { quantity: value, reason: 'جرد من جهاز الطبيب' });
    if (res.success) {
      setNotice(`اتظبطت كمية ${row.name}.`);
      setEditing((current) => {
        const next = { ...current };
        delete next[row.id];
        return next;
      });
      await load();
    } else {
      setError(res.error || 'تعذر تعديل الكمية');
    }
  };

  return (
    <Box>
      {error && <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setError('')}>{error}</Alert>}
      {notice && <Alert severity="success" sx={{ mb: 1.5 }} onClose={() => setNotice('')}>{notice}</Alert>}
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell>الصنف</TableCell>
            <TableCell align="right">الكمية</TableCell>
            <TableCell align="right">الحد الأدنى</TableCell>
            <TableCell align="right">تعديل</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.id}>
              <TableCell>{row.name}</TableCell>
              <TableCell align="right">
                {row.quantity} {row.unit}
              </TableCell>
              <TableCell align="right">{row.minimum}</TableCell>
              <TableCell align="right">
                <Box sx={{ display: 'flex', gap: 1, justifyContent: 'flex-end' }}>
                  <TextField
                    size="small"
                    value={editing[row.id] ?? String(row.quantity)}
                    onChange={(e) => setEditing((c) => ({ ...c, [row.id]: e.target.value.replace(/[^0-9.]/g, '').slice(0, 6) }))}
                    inputProps={{ dir: 'ltr' }}
                    sx={{ width: 90 }}
                  />
                  <Button size="small" variant="outlined" onClick={() => void save(row)}>
                    حفظ
                  </Button>
                </Box>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Box>
  );
};

const ClientInvoices: React.FC<{ currencySymbol: string }> = ({ currencySymbol }) => {
  const [rows, setRows] = useState<any[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    (async () => {
      const res = await ipcClient.adminInvoices(50);
      if (res.success) setRows(Array.isArray(res.data) ? res.data : []);
      else setError(res.error || 'تعذر قراءة الفواتير');
    })();
  }, []);

  return (
    <Box>
      {error && <Alert severity="error" sx={{ mb: 1.5 }}>{error}</Alert>}
      <Typography sx={{ fontSize: 12, color: G.textSecondary, mb: 1 }}>
        للعرض فقط. التحصيل وتسجيل الدفع بيتعملوا على جهاز الاستقبال.
      </Typography>
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell>رقم الفاتورة</TableCell>
            <TableCell>المريض</TableCell>
            <TableCell align="right">الإجمالي</TableCell>
            <TableCell align="right">المتبقي</TableCell>
            <TableCell>الحالة</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.id}>
              <TableCell>{row.number}</TableCell>
              <TableCell>{row.patientName}</TableCell>
              <TableCell align="right">{money(row.total, currencySymbol)}</TableCell>
              <TableCell align="right">{money(row.balance, currencySymbol)}</TableCell>
              <TableCell>{invoiceStatus[row.status] || row.status}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Box>
  );
};

const ClientReports: React.FC<{ currencySymbol: string }> = ({ currencySymbol }) => {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    (async () => {
      const res = await ipcClient.adminReports();
      if (res.success) setData(res.data);
      else setError(res.error || 'تعذر قراءة الأرقام');
    })();
  }, []);

  if (error) return <Alert severity="error">{error}</Alert>;
  if (!data) return null;

  const cards = [
    { label: 'مواعيد النهاردة', value: String(data.todayBookings) },
    { label: 'فواتير النهاردة', value: String(data.todayInvoices) },
    { label: 'محصّل النهاردة', value: money(data.todayPaid, currencySymbol) },
    { label: 'إجمالي المتبقي', value: money(data.outstanding, currencySymbol) },
  ];

  return (
    <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap' }}>
      {cards.map((card) => (
        <Paper key={card.label} sx={{ border: `1px solid ${G.border}`, borderRadius: '12px', p: 2, minWidth: 170 }}>
          <Typography sx={{ fontSize: 12, color: G.textSecondary }}>{card.label}</Typography>
          <Typography sx={{ fontSize: 20, fontWeight: 700 }}>{card.value}</Typography>
        </Paper>
      ))}
    </Box>
  );
};

const ClientSettings: React.FC = () => {
  const [form, setForm] = useState<any>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      const res = await ipcClient.adminSettings();
      if (res.success) setForm(res.data);
      else setError(res.error || 'تعذر قراءة الإعدادات');
    })();
  }, []);

  if (error && !form) return <Alert severity="error">{error}</Alert>;
  if (!form) return null;

  const save = async () => {
    setBusy(true);
    setError('');
    const res = await ipcClient.adminSaveSettings({
      name: form.name,
      currencyCode: form.currencyCode,
      currencySymbol: form.currencySymbol,
      taxRate: Number(form.taxRate),
    });
    if (res.success) setNotice('اتحفظت إعدادات العيادة.');
    else setError(res.error || 'تعذر الحفظ');
    setBusy(false);
  };

  return (
    <Box sx={{ maxWidth: 520 }}>
      {error && <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setError('')}>{error}</Alert>}
      {notice && <Alert severity="success" sx={{ mb: 1.5 }} onClose={() => setNotice('')}>{notice}</Alert>}
      <TextField fullWidth size="small" label="اسم العيادة" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} sx={{ mb: 1.5 }} />
      <Box sx={{ display: 'flex', gap: 1.5, mb: 1.5 }}>
        <TextField size="small" label="رمز العملة" value={form.currencyCode} onChange={(e) => setForm({ ...form, currencyCode: e.target.value.toUpperCase().slice(0, 3) })} sx={{ width: 120 }} />
        <TextField size="small" label="علامة العملة" value={form.currencySymbol} onChange={(e) => setForm({ ...form, currencySymbol: e.target.value.slice(0, 6) })} sx={{ width: 120 }} />
        <TextField size="small" label="الضريبة %" value={form.taxRate} onChange={(e) => setForm({ ...form, taxRate: e.target.value.replace(/[^0-9.]/g, '').slice(0, 5) })} inputProps={{ dir: 'ltr' }} sx={{ width: 120 }} />
      </Box>
      <Button variant="contained" onClick={() => void save()} disabled={busy}>
        حفظ
      </Button>
    </Box>
  );
};

export const ClientAdmin: React.FC<{ currencySymbol: string }> = ({ currencySymbol }) => {
  const [tab, setTab] = useState(0);

  return (
    <Box sx={{ p: 3 }}>
      <Typography sx={{ fontSize: 19, fontWeight: 700, mb: 0.5 }}>الإدارة</Typography>
      <Typography sx={{ fontSize: 12, color: G.textSecondary, mb: 2 }}>
        شاشات مدير النظام، وهي متاحة على الجهاز ده لأن الحساب اللي داخل مدير نظام. البيانات على جهاز الاستقبال.
      </Typography>
      <Tabs value={tab} onChange={(_, value) => setTab(value)} sx={{ mb: 2 }}>
        <Tab label="خامات العلاج" />
        <Tab label="المخزون" />
        <Tab label="الفواتير" />
        <Tab label="التقارير" />
        <Tab label="الإعدادات" />
      </Tabs>
      {tab === 0 && <TreatmentMaterialsPanel isAdmin api={gatewayMaterials} />}
      {tab === 1 && <ClientInventory currencySymbol={currencySymbol} />}
      {tab === 2 && <ClientInvoices currencySymbol={currencySymbol} />}
      {tab === 3 && <ClientReports currencySymbol={currencySymbol} />}
      {tab === 4 && <ClientSettings />}
    </Box>
  );
};
