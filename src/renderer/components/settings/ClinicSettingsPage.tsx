import React, { useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, CircularProgress, Paper, TextField, Typography } from '@mui/material';
import { Save, UploadFile } from '@mui/icons-material';
import { ipcClient } from '../../api/ipcClient';
import { G } from '../../theme/green';

/**
 * "الإعدادات" screen: the clinic's own identity. The invoice header, the currency printed
 * on every amount and the default tax on a new invoice all come from here.
 */
export const ClinicSettingsPage: React.FC = () => {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [currencyCode, setCurrencyCode] = useState('EGP');
  const [currencySymbol, setCurrencySymbol] = useState('ج.م');
  const [taxRate, setTaxRate] = useState('0');
  const [logoData, setLogoData] = useState<string | null>(null);
  const [logoType, setLogoType] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    (async () => {
      const res = await ipcClient.getClinicSettings();
      if (res.success && res.data) {
        const s: any = res.data;
        setName(s.name || '');
        setAddress(s.address || '');
        setPhone(s.phone || '');
        setCurrencyCode(s.currencyCode || 'EGP');
        setCurrencySymbol(s.currencySymbol || 'ج.م');
        setTaxRate(String(s.taxRate ?? 0));
        setLogoData(s.logoData || null);
        setLogoType(s.logoType || null);
      } else {
        setError(res.error || 'تعذر تحميل الإعدادات');
      }
      setLoading(false);
    })();
  }, []);

  const pickLogo = async (file: File) => {
    if (!['image/png', 'image/jpeg'].includes(file.type)) {
      setError('الشعار لازم يكون صورة PNG أو JPEG');
      return;
    }
    const dataUrl = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.readAsDataURL(file);
    });
    setLogoData(dataUrl.split(',')[1] || null);
    setLogoType(file.type);
    setError('');
  };

  const save = async () => {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const res = await ipcClient.updateClinicSettings({
        name,
        address,
        phone,
        currencyCode,
        currencySymbol,
        taxRate: Number(taxRate),
        logoData,
        logoType,
      });
      if (!res.success) {
        setError(res.error || 'تعذر حفظ الإعدادات');
        return;
      }
      setNotice('تم حفظ إعدادات العيادة. الفواتير الجديدة هتطلع بالبيانات دي.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <Box sx={{ p: 4, textAlign: 'center' }}>
        <CircularProgress size={26} />
      </Box>
    );
  }

  return (
    <Box sx={{ maxWidth: 760 }}>
      <Typography sx={{ fontSize: 20, fontWeight: 700, mb: 0.5 }}>إعدادات العيادة</Typography>
      <Typography sx={{ fontSize: 12.5, color: G.textSecondary, mb: 2 }}>
        الاسم والعنوان والشعار والعملة والضريبة، وكلها تظهر على الفاتورة.
      </Typography>

      {error && (
        <Alert severity="error" sx={{ mb: 1.5, borderRadius: '10px' }} onClose={() => setError('')}>
          {error}
        </Alert>
      )}
      {notice && (
        <Alert severity="success" sx={{ mb: 1.5, borderRadius: '10px' }} onClose={() => setNotice('')}>
          {notice}
        </Alert>
      )}

      <Paper sx={{ border: `1px solid ${G.border}`, borderRadius: '14px', p: 2.5, mb: '14px' }}>
        <Typography sx={{ fontSize: 13.5, fontWeight: 700, mb: 1.5 }}>بيانات العيادة</Typography>
        <TextField
          fullWidth
          label="اسم العيادة"
          value={name}
          onChange={(e) => setName(e.target.value)}
          sx={{ mb: 1.5 }}
        />
        <TextField
          fullWidth
          label="العنوان"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          sx={{ mb: 1.5 }}
        />
        <TextField
          fullWidth
          label="الهاتف"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          inputProps={{ dir: 'ltr' }}
        />
      </Paper>

      <Paper sx={{ border: `1px solid ${G.border}`, borderRadius: '14px', p: 2.5, mb: '14px' }}>
        <Typography sx={{ fontSize: 13.5, fontWeight: 700, mb: 1.5 }}>العملة والضريبة</Typography>
        <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap' }}>
          <TextField
            label="كود العملة"
            placeholder="EGP"
            value={currencyCode}
            onChange={(e) => setCurrencyCode(e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3))}
            sx={{ flex: 1, minWidth: 120 }}
            inputProps={{ dir: 'ltr' }}
          />
          <TextField
            label="رمز العملة"
            placeholder="ج.م"
            value={currencySymbol}
            onChange={(e) => setCurrencySymbol(e.target.value)}
            sx={{ flex: 1, minWidth: 120 }}
          />
          <TextField
            label="الضريبة %"
            value={taxRate}
            onChange={(e) => setTaxRate(e.target.value.replace(/[^0-9.]/g, ''))}
            sx={{ flex: 1, minWidth: 120 }}
            inputProps={{ dir: 'ltr' }}
          />
        </Box>
      </Paper>

      <Paper sx={{ border: `1px solid ${G.border}`, borderRadius: '14px', p: 2.5 }}>
        <Typography sx={{ fontSize: 13.5, fontWeight: 700, mb: 1.5 }}>الشعار</Typography>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
          <Box
            sx={{
              width: 88,
              height: 88,
              borderRadius: '12px',
              border: `1px dashed ${G.borderStrong}`,
              bgcolor: G.pageAlt,
              display: 'grid',
              placeItems: 'center',
              overflow: 'hidden',
            }}
          >
            {logoData ? (
              <Box
                component="img"
                alt="شعار العيادة"
                src={`data:${logoType || 'image/png'};base64,${logoData}`}
                sx={{ maxWidth: '100%', maxHeight: '100%' }}
              />
            ) : (
              <Typography sx={{ fontSize: 11, color: G.textMuted }}>لا يوجد شعار</Typography>
            )}
          </Box>
          <Box sx={{ display: 'flex', gap: 1 }}>
            <Button
              variant="outlined"
              startIcon={<UploadFile fontSize="small" />}
              onClick={() => fileInput.current?.click()}
              sx={{ borderColor: G.border, color: G.text, '&:hover': { borderColor: G.borderStrong, bgcolor: G.pageAlt } }}
            >
              اختيار صورة
            </Button>
            {logoData && (
              <Button onClick={() => { setLogoData(null); setLogoType(null); }} sx={{ color: G.textSecondary }}>
                إزالة
              </Button>
            )}
          </Box>
          <input
            ref={fileInput}
            type="file"
            accept="image/png,image/jpeg"
            style={{ display: 'none' }}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void pickLogo(file);
              e.target.value = '';
            }}
          />
        </Box>
      </Paper>

      <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: 2 }}>
        <Button
          variant="contained"
          startIcon={<Save fontSize="small" />}
          disabled={saving}
          onClick={save}
          sx={{ bgcolor: G.brand700, '&:hover': { bgcolor: G.brand800 } }}
        >
          {saving ? 'جاري الحفظ...' : 'حفظ الإعدادات'}
        </Button>
      </Box>
    </Box>
  );
};
