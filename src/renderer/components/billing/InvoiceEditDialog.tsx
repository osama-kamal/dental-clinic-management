import React, { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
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

interface EditItem {
  id: string;
  description: string;
  quantity: number;
  unitPrice: number;
}

interface InvoiceEditDialogProps {
  open: boolean;
  invoice: any;
  userId: string;
  onClose: (changed: boolean) => void;
}

/**
 * Fix a wrong invoice: the item descriptions, quantities and prices, the tax rate and the
 * discount. An invoice that already has money on it is corrected by reversing the payment
 * first, so this dialog is only offered while nothing has been paid.
 */
export const InvoiceEditDialog: React.FC<InvoiceEditDialogProps> = ({ open, invoice, userId, onClose }) => {
  const [items, setItems] = useState<EditItem[]>([]);
  const [taxRate, setTaxRate] = useState('0');
  const [discount, setDiscount] = useState('0');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open || !invoice) return;
    setItems(
      (invoice.items || []).map((item: any) => ({
        id: item.id,
        description: item.description || '',
        quantity: Number(item.quantity) || 1,
        unitPrice: Number(item.unitPrice ?? item.total ?? 0),
      }))
    );
    setTaxRate(String(Math.round((Number(invoice.taxRate) || 0) * 100)));
    setDiscount(String(Number(invoice.discountAmount) || 0));
    setError('');
  }, [open, invoice]);

  const subtotal = items.reduce((sum, item) => sum + (Number(item.quantity) || 0) * (Number(item.unitPrice) || 0), 0);
  const taxAmount = subtotal * ((Number(taxRate) || 0) / 100);
  const total = subtotal + taxAmount - (Number(discount) || 0);

  const patchItem = (id: string, patch: Partial<EditItem>) => {
    setItems((current) => current.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  };

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const res = await ipcClient.updateInvoice(
        invoice.id,
        {
          items: items.map((item) => ({
            id: item.id,
            description: item.description,
            quantity: Number(item.quantity) || 0,
            unitPrice: Number(item.unitPrice) || 0,
          })),
          taxRate: (Number(taxRate) || 0) / 100,
          discountAmount: Number(discount) || 0,
        },
        userId
      );
      if (!res.success) {
        setError(res.error || 'تعذر تعديل الفاتورة');
        return;
      }
      onClose(true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={() => onClose(false)} maxWidth="md" fullWidth>
      <DialogTitle>تعديل الفاتورة {invoice?.invoiceNumber || ''}</DialogTitle>
      <DialogContent>
        {error && (
          <Alert severity="error" sx={{ mb: 2, borderRadius: '10px' }}>
            {error}
          </Alert>
        )}

        <Table size="small" sx={{ mb: 2 }}>
          <TableHead>
            <TableRow>
              <TableCell>الوصف</TableCell>
              <TableCell width={110}>الكمية</TableCell>
              <TableCell width={130}>سعر الوحدة</TableCell>
              <TableCell width={110}>الإجمالي</TableCell>
              <TableCell width={56} />
            </TableRow>
          </TableHead>
          <TableBody>
            {items.map((item) => (
              <TableRow key={item.id}>
                <TableCell>
                  <TextField
                    size="small"
                    fullWidth
                    value={item.description}
                    onChange={(e) => patchItem(item.id, { description: e.target.value })}
                  />
                </TableCell>
                <TableCell>
                  <TextField
                    size="small"
                    value={item.quantity}
                    onChange={(e) => patchItem(item.id, { quantity: Number(e.target.value.replace(/[^0-9]/g, '')) || 0 })}
                    inputProps={{ dir: 'ltr' }}
                  />
                </TableCell>
                <TableCell>
                  <TextField
                    size="small"
                    value={item.unitPrice}
                    onChange={(e) => patchItem(item.id, { unitPrice: Number(e.target.value.replace(/[^0-9.]/g, '')) || 0 })}
                    inputProps={{ dir: 'ltr' }}
                  />
                </TableCell>
                <TableCell>{(Number(item.quantity) * Number(item.unitPrice)).toFixed(2)}</TableCell>
                <TableCell>
                  <IconButton
                    size="small"
                    onClick={() => setItems((current) => current.filter((row) => row.id !== item.id))}
                    aria-label="حذف البند"
                  >
                    <Delete fontSize="small" />
                  </IconButton>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>

        {items.length === 0 && (
          <Alert severity="warning" sx={{ mb: 2, borderRadius: '10px' }}>
            الفاتورة لازم يكون فيها بند واحد على الأقل.
          </Alert>
        )}

        <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', alignItems: 'center' }}>
          <TextField
            size="small"
            label="الضريبة %"
            value={taxRate}
            onChange={(e) => setTaxRate(e.target.value.replace(/[^0-9.]/g, ''))}
            sx={{ width: 120 }}
            inputProps={{ dir: 'ltr' }}
          />
          <TextField
            size="small"
            label="الخصم"
            value={discount}
            onChange={(e) => setDiscount(e.target.value.replace(/[^0-9.]/g, ''))}
            sx={{ width: 120 }}
            inputProps={{ dir: 'ltr' }}
          />
          <Box sx={{ ml: 'auto', textAlign: 'left' }}>
            <Typography sx={{ fontSize: 12.5, color: G.textSecondary }}>
              المجموع الفرعي: {subtotal.toFixed(2)}
            </Typography>
            <Typography sx={{ fontSize: 12.5, color: G.textSecondary }}>
              الضريبة: {taxAmount.toFixed(2)}
            </Typography>
            <Typography sx={{ fontSize: 14, fontWeight: 700 }}>الإجمالي: {total.toFixed(2)}</Typography>
          </Box>
        </Box>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={() => onClose(false)}>إلغاء</Button>
        <Button
          variant="contained"
          disabled={saving || items.length === 0}
          onClick={save}
          sx={{ bgcolor: G.brand700, '&:hover': { bgcolor: G.brand800 } }}
        >
          {saving ? 'بيتحفظ...' : 'حفظ التعديل'}
        </Button>
      </DialogActions>
    </Dialog>
  );
};
