import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  MenuItem,
  Paper,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { Delete } from '@mui/icons-material';
import { ipcClient } from '../../api/ipcClient';
import { G } from '../../theme/green';

const TREATMENT_TYPES = ['حشو', 'تنظيف', 'خلع', 'علاج عصب', 'تركيب تاج', 'زرعة', 'كشف'];

/**
 * "خامات العلاج" in the settings screen: what each treatment normally uses. Set once here, and
 * recording that treatment on the doctor's computer takes these quantities out of stock, unless
 * the doctor changes the quantity for that visit. Administrator only.
 */
export interface MaterialsApi {
  list: () => Promise<any>;
  save: (input: { code: string; itemId: string; quantity: number }) => Promise<any>;
  remove: (code: string, itemId: string) => Promise<any>;
  inventory: () => Promise<any[]>;
}

const localApi: MaterialsApi = {
  list: () => ipcClient.listTreatmentMaterials(),
  save: (input) => ipcClient.setTreatmentMaterial(input),
  remove: (code, itemId) => ipcClient.deleteTreatmentMaterial(code, itemId),
  inventory: async () => {
    const res = await ipcClient.searchInventory({ pageSize: 200 });
    const list = Array.isArray(res.data) ? res.data : (res.data as any)?.items || [];
    return list as any[];
  },
};

export const TreatmentMaterialsPanel: React.FC<{ isAdmin: boolean; api?: MaterialsApi }> = ({ isAdmin, api = localApi }) => {
  const [rows, setRows] = useState<any[]>([]);
  const [items, setItems] = useState<any[]>([]);
  const [code, setCode] = useState(TREATMENT_TYPES[0]);
  const [itemId, setItemId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await api.list();
    if (res.success) setRows(Array.isArray(res.data) ? res.data : []);
    else setError(res.error || 'تعذر قراءة خامات العلاج');
  }, [api]);

  useEffect(() => {
    if (!isAdmin) return;
    void load();
    (async () => setItems(await api.inventory()))();
  }, [isAdmin, load, api]);

  if (!isAdmin) return null;

  const add = async () => {
    setError('');
    const value = Number(quantity);
    if (!itemId) {
      setError('اختر الصنف من المخزون');
      return;
    }
    if (!Number.isFinite(value) || value <= 0) {
      setError('الكمية لازم تكون أكبر من صفر');
      return;
    }
    setBusy(true);
    const res = await api.save({ code, itemId, quantity: value });
    if (res.success) {
      setRows(Array.isArray(res.data) ? res.data : []);
      setQuantity('');
    } else {
      setError(res.error || 'تعذر حفظ الخامات');
    }
    setBusy(false);
  };

  const remove = async (row: any) => {
    const res = await api.remove(row.code, row.itemId);
    if (res.success) setRows(Array.isArray(res.data) ? res.data : []);
    else setError(res.error || 'تعذر الحذف');
  };

  return (
    <Paper sx={{ border: `1px solid ${G.border}`, borderRadius: '14px', p: 2.5, mb: '14px' }}>
      <Typography sx={{ fontSize: 13.5, fontWeight: 700 }}>خامات العلاج</Typography>
      <Typography sx={{ fontSize: 12, color: G.textSecondary, mb: 1.5 }}>
        الكمية المعتادة لكل علاج. لما الدكتور يسجّل العلاج، الكميات دي بتتخصم من المخزون، ويقدر يغيّرها للحالة دي وقت الكشف.
      </Typography>

      {error && (
        <Alert severity="error" sx={{ mb: 1.5, borderRadius: '10px' }} onClose={() => setError('')}>
          {error}
        </Alert>
      )}

      {rows.length > 0 && (
        <Table size="small" sx={{ mb: 2 }}>
          <TableHead>
            <TableRow>
              <TableCell>العلاج</TableCell>
              <TableCell>الصنف</TableCell>
              <TableCell align="right">الكمية</TableCell>
              <TableCell align="right">إجراء</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={`${row.code}-${row.itemId}`}>
                <TableCell>{row.code}</TableCell>
                <TableCell>{row.itemName}</TableCell>
                <TableCell align="right">
                  {row.quantity} {row.unit}
                </TableCell>
                <TableCell align="right">
                  <Button size="small" color="error" startIcon={<Delete fontSize="small" />} onClick={() => void remove(row)}>
                    حذف
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <TextField select size="small" label="العلاج" value={code} onChange={(e) => setCode(e.target.value)} sx={{ width: 150 }}>
          {TREATMENT_TYPES.map((t) => (
            <MenuItem key={t} value={t}>
              {t}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          select
          size="small"
          label="الصنف"
          value={itemId}
          onChange={(e) => setItemId(e.target.value)}
          sx={{ minWidth: 220 }}
        >
          {items.map((item) => (
            <MenuItem key={item.id} value={item.id}>
              {item.name}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          size="small"
          label="الكمية"
          value={quantity}
          onChange={(e) => setQuantity(e.target.value.replace(/[^0-9.]/g, '').slice(0, 6))}
          inputProps={{ dir: 'ltr' }}
          sx={{ width: 110 }}
        />
        <Button variant="outlined" onClick={() => void add()} disabled={busy}>
          إضافة
        </Button>
      </Box>
    </Paper>
  );
};
