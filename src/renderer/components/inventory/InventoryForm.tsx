import React, { useState, useEffect } from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  TextField,
  Grid,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  Alert,
  CircularProgress,
} from '@mui/material';
import { ipcClient } from '../../api/ipcClient';
import { useCurrencySymbol } from './inventoryText';
import { useAuth } from '../../context/AuthContext';

interface InventoryItem {
  id?: string;
  itemName: string;
  category: string;
  currentQuantity: number;
  minimumThreshold: number;
  unitCost: number;
  unit: string;
  supplier?: string;
  description?: string;
}

interface InventoryFormProps {
  item: InventoryItem | null;
  open: boolean;
  onClose: (saved: boolean) => void;
}

/**
 * Inventory Form Component
 * Implement item creation and editing
 * Add validation for required fields
 * Requirements: 6.1
 */
export const InventoryForm: React.FC<InventoryFormProps> = ({ item, open, onClose }) => {
  const { user } = useAuth();
  const [formData, setFormData] = useState<InventoryItem>({
    itemName: '',
    category: '',
    currentQuantity: 0,
    minimumThreshold: 0,
    unitCost: 0,
    unit: '',
    supplier: '',
    description: '',
  });
  const currency = useCurrencySymbol();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (item) {
      setFormData(item);
    } else {
      setFormData({
        itemName: '',
        category: '',
        currentQuantity: 0,
        minimumThreshold: 0,
        unitCost: 0,
        unit: '',
        supplier: '',
        description: '',
      });
    }
    setError('');
  }, [item, open]);

  const handleChange = (field: keyof InventoryItem, value: any) => {
    setFormData({ ...formData, [field]: value });
  };

  const validate = (): boolean => {
    if (!formData.itemName.trim()) {
      setError('اسم الصنف مطلوب');
      return false;
    }
    if (!formData.category) {
      setError('الفئة مطلوبة');
      return false;
    }
    if (!formData.unit.trim()) {
      setError('الوحدة مطلوبة');
      return false;
    }
    if (formData.currentQuantity < 0) {
      setError('الكمية لا يمكن أن تكون سالبة');
      return false;
    }
    if (formData.minimumThreshold < 0) {
      setError('الحد الأدنى لا يمكن أن يكون سالبا');
      return false;
    }
    if (formData.unitCost < 0) {
      setError('سعر الوحدة لا يمكن أن يكون سالبا');
      return false;
    }
    return true;
  };

  const handleSubmit = async () => {
    if (!validate() || !user) return;

    setLoading(true);
    setError('');

    try {
      let response;
      if (item?.id) {
        // Update existing item
        response = await ipcClient.updateInventoryItem(item.id, formData);
      } else {
        // Create new item
        response = await ipcClient.createInventoryItem(formData, user.id);
      }

      if (response.success) {
        onClose(true);
      } else {
        setError(response.error || 'تعذر حفظ الصنف');
      }
    } catch (err) {
      setError('خطأ في الاتصال');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onClose={() => onClose(false)} maxWidth="md" fullWidth>
      <DialogTitle>{item ? 'تعديل صنف' : 'إضافة صنف'}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

        <Grid container spacing={2} sx={{ mt: 1 }}>
          <Grid item xs={12} sm={6}>
            <TextField
              fullWidth
              required
              label="اسم الصنف"
              value={formData.itemName}
              onChange={(e) => handleChange('itemName', e.target.value)}
              disabled={loading}
            />
          </Grid>
          <Grid item xs={12} sm={6}>
            <FormControl fullWidth required>
              <InputLabel>الفئة</InputLabel>
              <Select
                value={formData.category}
                onChange={(e) => handleChange('category', e.target.value)}
                disabled={loading}
                label="الفئة"
              >
                <MenuItem value="Dental Materials">مواد أسنان</MenuItem>
                <MenuItem value="Instruments">أدوات</MenuItem>
                <MenuItem value="Medications">أدوية</MenuItem>
                <MenuItem value="Consumables">مستهلكات</MenuItem>
                <MenuItem value="Equipment">أجهزة</MenuItem>
                <MenuItem value="Office Supplies">مستلزمات مكتبية</MenuItem>
              </Select>
            </FormControl>
          </Grid>
          <Grid item xs={12} sm={6}>
            <TextField
              fullWidth
              required
              label="الكمية الحالية"
              type="number"
              value={formData.currentQuantity}
              onChange={(e) => handleChange('currentQuantity', parseFloat(e.target.value) || 0)}
              disabled={loading}
              inputProps={{ min: 0, step: 1 }}
            />
          </Grid>
          <Grid item xs={12} sm={6}>
            <TextField
              fullWidth
              required
              label="الحد الأدنى"
              type="number"
              value={formData.minimumThreshold}
              onChange={(e) => handleChange('minimumThreshold', parseFloat(e.target.value) || 0)}
              disabled={loading}
              inputProps={{ min: 0, step: 1 }}
            />
          </Grid>
          <Grid item xs={12} sm={6}>
            <TextField
              fullWidth
              required
              label="سعر الوحدة"
              type="number"
              value={formData.unitCost}
              onChange={(e) => handleChange('unitCost', parseFloat(e.target.value) || 0)}
              disabled={loading}
              inputProps={{ min: 0, step: 0.01 }}
              InputProps={{ endAdornment: currency }}
            />
          </Grid>
          <Grid item xs={12} sm={6}>
            <TextField
              fullWidth
              required
              label="الوحدة"
              value={formData.unit}
              onChange={(e) => handleChange('unit', e.target.value)}
              disabled={loading}
              placeholder="مثلا: قطعة، علبة، مل"
            />
          </Grid>
          <Grid item xs={12}>
            <TextField
              fullWidth
              label="المورد"
              value={formData.supplier}
              onChange={(e) => handleChange('supplier', e.target.value)}
              disabled={loading}
            />
          </Grid>
          <Grid item xs={12}>
            <TextField
              fullWidth
              multiline
              rows={3}
              label="الوصف"
              value={formData.description}
              onChange={(e) => handleChange('description', e.target.value)}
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
          disabled={loading}
          startIcon={loading ? <CircularProgress size={20} /> : null}
        >
          {loading ? 'جاري الحفظ...' : 'حفظ'}
        </Button>
      </DialogActions>
    </Dialog>
  );
};
