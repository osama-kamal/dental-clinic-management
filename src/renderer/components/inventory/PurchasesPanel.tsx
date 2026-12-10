import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem,
  Paper, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography, Autocomplete,
} from '@mui/material';
import { ShoppingCart } from '@mui/icons-material';
import { ipcClient } from '../../api/ipcClient';
import { useAuth } from '../../context/AuthContext';
import { G } from '../../theme/green';
import { formatArabicDate } from '../../utils/format';
import { formatMoney, useCurrencySymbol } from './inventoryText';

interface Purchase {
  id: string; itemName: string; unit: string; supplierName: string; quantity: number;
  unitCost: number; totalCost: number; purchasedOn: string; reference?: string;
}
interface Summary {
  stockValue: number; spentThisMonth: number; spentTotal: number; purchaseCountThisMonth: number;
  bySupplier: Array<{ supplierName: string; total: number }>;
}
interface Item { id: string; itemName: string; unit: string; currentQuantity: number }

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

interface Props { refreshKey?: number; onChanged?: () => void }

/** "المشتريات" — what the clinic buys from suppliers, and what stock is worth. */
export const PurchasesPanel: React.FC<Props> = ({ refreshKey = 0, onChanged }) => {
  const currency = useCurrencySymbol();
  const fmt = (n: number) => formatMoney(n, currency);
  const { user } = useAuth();
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [suppliers, setSuppliers] = useState<string[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [itemId, setItemId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [unitCost, setUnitCost] = useState('');
  const [supplier, setSupplier] = useState('');
  const [date, setDate] = useState(today());
  const [reference, setReference] = useState('');

  const load = useCallback(async () => {
    const [p, s, sup, inv] = await Promise.all([
      ipcClient.listPurchases(), ipcClient.getPurchaseSummary(), ipcClient.listSuppliers(), ipcClient.searchInventory({}),
    ]);
    if (p.success) setPurchases((p.data || []) as Purchase[]);
    if (s.success) setSummary(s.data as Summary);
    if (sup.success) setSuppliers((sup.data || []) as string[]);
    if (inv.success) setItems((inv.data || []) as Item[]);
  }, []);

  useEffect(() => { void load(); }, [load, refreshKey]);

  const qty = Number(quantity);
  const cost = Number(unitCost);
  const total = Number.isFinite(qty) && Number.isFinite(cost) ? qty * cost : 0;
  const valid = !!itemId && qty > 0 && cost >= 0 && unitCost !== '';

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const res = await ipcClient.recordPurchase({
        itemId, quantity: qty, unitCost: cost, supplierName: supplier, purchasedOn: date,
        reference: reference || undefined, createdBy: user?.id,
      });
      if (!res.success) { setError(res.error || 'تعذر تسجيل الشراء'); return; }
      setOpen(false);
      setQuantity(''); setUnitCost(''); setReference('');
      setNotice('اتسجل الشراء واتضافت الكمية للمخزون');
      await load();
      onChanged?.();
    } finally { setSaving(false); }
  };

  return (
    <Paper sx={{ border: `1px solid ${G.border}`, borderRadius: '14px', mt: 2, overflow: 'hidden' }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', px: 2, py: 1.25, borderBottom: `1px solid ${G.border}` }}>
        <Typography sx={{ fontSize: 14, fontWeight: 700 }}>المشتريات من الموردين</Typography>
        {summary && (
          <>
            <Chip size="small" label={`قيمة المخزون ${fmt(summary.stockValue)}`} sx={{ bgcolor: G.brand50, color: G.brand700, fontWeight: 700 }} />
            <Chip size="small" label={`مشتريات الشهر ${fmt(summary.spentThisMonth)}`} sx={{ bgcolor: G.warnBg, color: G.warn, fontWeight: 700 }} />
            <Chip size="small" variant="outlined" label={`الإجمالي ${fmt(summary.spentTotal)}`} />
          </>
        )}
        <Button variant="contained" startIcon={<ShoppingCart fontSize="small" />} onClick={() => setOpen(true)}
          sx={{ marginInlineStart: 'auto', bgcolor: G.brand700, '&:hover': { bgcolor: G.brand800 } }}>
          تسجيل شراء
        </Button>
      </Box>
      {error && !open && <Alert severity="error" onClose={() => setError('')} sx={{ borderRadius: 0 }}>{error}</Alert>}
      {notice && <Alert severity="success" onClose={() => setNotice('')} sx={{ borderRadius: 0 }}>{notice}</Alert>}
      {summary && summary.bySupplier.length > 0 && (
        <Box sx={{ px: 2, py: 1, display: 'flex', gap: 1, flexWrap: 'wrap', bgcolor: G.pageAlt }}>
          <Typography sx={{ fontSize: 12, color: G.textSecondary }}>الشهر ده حسب المورد:</Typography>
          {summary.bySupplier.map((s) => (
            <Typography key={s.supplierName} sx={{ fontSize: 12, fontWeight: 600 }}>{s.supplierName}: {fmt(s.total)}</Typography>
          ))}
        </Box>
      )}
      {purchases.length === 0 ? (
        <Box sx={{ p: 3, textAlign: 'center', fontSize: 12.5, color: G.textSecondary }}>لسه مفيش مشتريات متسجلة.</Box>
      ) : (
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>التاريخ</TableCell><TableCell>الصنف</TableCell><TableCell>المورد</TableCell>
              <TableCell>الكمية</TableCell><TableCell>سعر الوحدة</TableCell><TableCell>الإجمالي</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {purchases.slice(0, 15).map((p) => (
              <TableRow key={p.id}>
                <TableCell>{formatArabicDate(p.purchasedOn)}</TableCell>
                <TableCell>{p.itemName}</TableCell>
                <TableCell>{p.supplierName || '—'}</TableCell>
                <TableCell>{p.quantity} {p.unit}</TableCell>
                <TableCell>{fmt(p.unitCost)}</TableCell>
                <TableCell sx={{ fontWeight: 700 }}>{fmt(p.totalCost)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <Dialog open={open} onClose={() => !saving && setOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontSize: 16, fontWeight: 700 }}>تسجيل شراء</DialogTitle>
        <DialogContent>
          {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
          <TextField select fullWidth label="الصنف" value={itemId} onChange={(e) => setItemId(e.target.value)} sx={{ mt: 1, mb: 2 }}>
            {items.map((i) => <MenuItem key={i.id} value={i.id}>{`${i.itemName} (${i.currentQuantity} ${i.unit})`}</MenuItem>)}
          </TextField>
          <Box sx={{ display: 'flex', gap: 1.5, mb: 2 }}>
            <TextField fullWidth type="number" label="الكمية" value={quantity} onChange={(e) => setQuantity(e.target.value)} inputProps={{ min: 0, step: 'any' }} />
            <TextField fullWidth type="number" label={`سعر الوحدة${currency ? ` (${currency})` : ''}`} value={unitCost} onChange={(e) => setUnitCost(e.target.value)} inputProps={{ min: 0, step: 'any' }} />
          </Box>
          <Autocomplete freeSolo options={suppliers} inputValue={supplier} onInputChange={(_e, v) => setSupplier(v)}
            renderInput={(params) => <TextField {...params} label="المورد" />} sx={{ mb: 2 }} />
          <Box sx={{ display: 'flex', gap: 1.5 }}>
            <TextField fullWidth type="date" label="تاريخ الشراء" value={date} onChange={(e) => setDate(e.target.value)} InputLabelProps={{ shrink: true }} />
            <TextField fullWidth label="رقم الفاتورة (اختياري)" value={reference} onChange={(e) => setReference(e.target.value)} />
          </Box>
          {valid && (
            <Typography sx={{ mt: 2, fontSize: 13, fontWeight: 700 }}>إجمالي الشراء: {fmt(total)}</Typography>
          )}
          <Typography sx={{ fontSize: 11.5, color: G.textSecondary, mt: 1 }}>
            الكمية بتتضاف للمخزون، وتكلفة الوحدة للصنف بتتحسب كمتوسط مرجّح بين اللي موجود واللي اتشرى.
          </Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setOpen(false)} disabled={saving} sx={{ color: G.textSecondary }}>إلغاء</Button>
          <Button variant="contained" disabled={!valid || saving} onClick={save} sx={{ bgcolor: G.brand700, '&:hover': { bgcolor: G.brand800 } }}>حفظ الشراء</Button>
        </DialogActions>
      </Dialog>
    </Paper>
  );
};
