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
import { Add, Edit, History, Warning, FilterList } from '@mui/icons-material';
import { ipcClient } from '../../api/ipcClient';
import { categoryLabel, formatMoney, useCurrencySymbol } from './inventoryText';

interface InventoryItem {
  id: string;
  itemName: string;
  category: string;
  currentQuantity: number;
  minimumThreshold: number;
  unitCost: number;
  unit: string;
  supplier?: string;
  lastRestocked?: string;
}

interface InventoryListProps {
  onAddItem?: () => void;
  onEditItem?: (item: InventoryItem) => void;
  onViewHistory?: (item: InventoryItem) => void;
  onAdjustStock?: (item: InventoryItem) => void;
}

/**
 * Inventory List Component
 * Display searchable inventory with filters
 * Show low stock warnings prominently
 * Requirements: 6.3, 6.8
 */
export const InventoryList: React.FC<InventoryListProps> = ({
  onAddItem,
  onEditItem,
  onViewHistory,
  onAdjustStock,
}) => {
  const currency = useCurrencySymbol();
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(10);
  const [showFilters, setShowFilters] = useState(false);
  const [filters, setFilters] = useState({
    itemName: '',
    category: '',
    stockLevel: '', // 'all', 'low', 'normal'
  });

  useEffect(() => {
    loadInventory();
  }, [filters]);

  const loadInventory = async () => {
    setLoading(true);
    setError('');
    try {
      const response = await ipcClient.searchInventory(filters);
      if (response.success && response.data) {
        setItems(response.data);
      } else {
        setError(response.error || 'تعذر تحميل المخزون');
      }
    } catch (err) {
      setError('خطأ في الاتصال');
    } finally {
      setLoading(false);
    }
  };

  const isLowStock = (item: InventoryItem): boolean => {
    return item.currentQuantity <= item.minimumThreshold;
  };

  const getStockStatusColor = (item: InventoryItem) => {
    if (item.currentQuantity === 0) return 'error';
    if (isLowStock(item)) return 'warning';
    return 'success';
  };

  const getStockStatusLabel = (item: InventoryItem) => {
    if (item.currentQuantity === 0) return 'نفد';
    if (isLowStock(item)) return 'مخزون منخفض';
    return 'متوفر';
  };

  const calculateValue = (item: InventoryItem): number => {
    return item.currentQuantity * item.unitCost;
  };

  const filteredItems = items.filter((item) => {
    if (filters.stockLevel === 'low' && !isLowStock(item)) return false;
    if (filters.stockLevel === 'normal' && isLowStock(item)) return false;
    return true;
  });

  const lowStockCount = items.filter(isLowStock).length;

  return (
    <Box>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1, mb: 3 }}>
        <Box>
          <Typography variant="h4">إدارة المخزون</Typography>
          {lowStockCount > 0 && (
            <Alert severity="warning" sx={{ mt: 1 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <Warning />
                <Typography>
                  {lowStockCount} صنف على وشك النفاد
                </Typography>
              </Box>
            </Alert>
          )}
        </Box>
        <Box sx={{ display: 'flex', gap: 1 }}>
          <Button
            variant="outlined"
            startIcon={<FilterList />}
            onClick={() => setShowFilters(!showFilters)}
          >
            {showFilters ? 'إخفاء التصفية' : 'إظهار التصفية'}
          </Button>
          <Button variant="contained" startIcon={<Add />} onClick={onAddItem}>
            إضافة صنف
          </Button>
        </Box>
      </Box>

      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      {showFilters && (
        <Paper sx={{ p: 2, mb: 2 }}>
          <Grid container spacing={2}>
            <Grid item xs={12} sm={6} md={4}>
              <TextField
                fullWidth
                label="اسم الصنف"
                value={filters.itemName}
                onChange={(e) => setFilters({ ...filters, itemName: e.target.value })}
                size="small"
              />
            </Grid>
            <Grid item xs={12} sm={6} md={4}>
              <FormControl fullWidth size="small">
                <InputLabel>الفئة</InputLabel>
                <Select
                  value={filters.category}
                  onChange={(e) => setFilters({ ...filters, category: e.target.value })}
                  label="الفئة"
                >
                  <MenuItem value="">كل الفئات</MenuItem>
                  <MenuItem value="Dental Materials">مواد أسنان</MenuItem>
                  <MenuItem value="Instruments">أدوات</MenuItem>
                  <MenuItem value="Medications">أدوية</MenuItem>
                  <MenuItem value="Consumables">مستهلكات</MenuItem>
                  <MenuItem value="Equipment">أجهزة</MenuItem>
                  <MenuItem value="Office Supplies">مستلزمات مكتبية</MenuItem>
                </Select>
              </FormControl>
            </Grid>
            <Grid item xs={12} sm={6} md={4}>
              <FormControl fullWidth size="small">
                <InputLabel>مستوى المخزون</InputLabel>
                <Select
                  value={filters.stockLevel}
                  onChange={(e) => setFilters({ ...filters, stockLevel: e.target.value })}
                  label="مستوى المخزون"
                >
                  <MenuItem value="">كل الأصناف</MenuItem>
                  <MenuItem value="low">المنخفض فقط</MenuItem>
                  <MenuItem value="normal">الطبيعي فقط</MenuItem>
                </Select>
              </FormControl>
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
                  <TableCell>اسم الصنف</TableCell>
                  <TableCell>الفئة</TableCell>
                  <TableCell align="right">الكمية</TableCell>
                  <TableCell align="right">الحد الأدنى</TableCell>
                  <TableCell align="right">سعر الوحدة</TableCell>
                  <TableCell align="right">القيمة</TableCell>
                  <TableCell>الحالة</TableCell>
                  <TableCell align="right">إجراءات</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {filteredItems
                  .slice(page * rowsPerPage, page * rowsPerPage + rowsPerPage)
                  .map((item) => (
                    <TableRow 
                      key={item.id} 
                      hover
                      sx={{ 
                        backgroundColor: isLowStock(item) ? 'rgba(255, 152, 0, 0.08)' : 'inherit'
                      }}
                    >
                      <TableCell>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                          {isLowStock(item) && <Warning color="warning" fontSize="small" />}
                          <Typography fontWeight={isLowStock(item) ? 'bold' : 'normal'}>
                            {item.itemName}
                          </Typography>
                        </Box>
                      </TableCell>
                      <TableCell>{categoryLabel(item.category)}</TableCell>
                      <TableCell align="right">
                        <Typography 
                          fontWeight={isLowStock(item) ? 'bold' : 'normal'}
                          color={item.currentQuantity === 0 ? 'error' : 'inherit'}
                        >
                          {item.currentQuantity} {item.unit}
                        </Typography>
                      </TableCell>
                      <TableCell align="right">{item.minimumThreshold} {item.unit}</TableCell>
                      <TableCell align="right">{formatMoney(item.unitCost, currency)}</TableCell>
                      <TableCell align="right">{formatMoney(calculateValue(item), currency)}</TableCell>
                      <TableCell>
                        <Chip 
                          label={getStockStatusLabel(item)} 
                          color={getStockStatusColor(item)} 
                          size="small" 
                        />
                      </TableCell>
                      <TableCell align="right">
                        <IconButton size="small" onClick={() => onEditItem?.(item)} title="تعديل">
                          <Edit />
                        </IconButton>
                        <IconButton 
                          size="small" 
                          onClick={() => onAdjustStock?.(item)}
                          title="تعديل الكمية"
                        >
                          <Add />
                        </IconButton>
                        <IconButton 
                          size="small" 
                          onClick={() => onViewHistory?.(item)}
                          title="سجل الحركة"
                        >
                          <History />
                        </IconButton>
                      </TableCell>
                    </TableRow>
                  ))}
                {filteredItems.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={8} align="center">
                      <Typography color="text.secondary">لا توجد أصناف</Typography>
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
          <TablePagination
            rowsPerPageOptions={[10, 25, 50, 100]}
            labelRowsPerPage="عدد الصفوف"
            labelDisplayedRows={({ from, to, count }) => `${from}–${to} من ${count}`}
            component="div"
            count={filteredItems.length}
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
