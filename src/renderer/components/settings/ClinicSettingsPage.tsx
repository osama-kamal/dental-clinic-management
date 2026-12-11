import React, { useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, CircularProgress, Paper, TextField, Typography } from '@mui/material';
import { Backup, Restore, Save, UploadFile } from '@mui/icons-material';
import { ipcClient } from '../../api/ipcClient';
import { formatArabicDate } from '../../utils/format';
import { UsersSettings } from './UsersSettings';
import { HostGatewayPanel } from '../network/HostGatewayPanel';
import { TreatmentMaterialsPanel } from '../inventory/TreatmentMaterialsPanel';
import { DuplicateInvoicesNotice } from '../billing/DuplicateInvoicesNotice';
import { ChangePasswordDialog } from './ChangePasswordDialog';
import { useAuth } from '../../context/AuthContext';
import { G } from '../../theme/green';

/**
 * "الإعدادات" screen: the clinic's own identity. The invoice header, the currency printed
 * on every amount and the default tax on a new invoice all come from here.
 */
export const ClinicSettingsPage: React.FC = () => {
  const { user } = useAuth();
  const [passwordOpen, setPasswordOpen] = useState(false);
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
  const [backupStatus, setBackupStatus] = useState<any>(null);
  const [backupBusy, setBackupBusy] = useState('');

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
      await refreshBackupStatus();
      setLoading(false);
    })();
  }, []);

  const refreshBackupStatus = async () => {
    const res = await ipcClient.getBackupStatus();
    if (res.success && res.data) setBackupStatus(res.data);
  };

  const runBackupNow = async () => {
    setBackupBusy('run');
    setError('');
    setNotice('');
    try {
      const res = await ipcClient.runBackup();
      if (!res.success) {
        setError(res.error || 'تعذر عمل نسخة احتياطية');
        return;
      }
      await refreshBackupStatus();
      setNotice('اتعملت نسخة احتياطية.');
    } finally {
      setBackupBusy('');
    }
  };

  const exportBackup = async () => {
    setBackupBusy('export');
    setError('');
    setNotice('');
    try {
      const res = await ipcClient.exportBackup();
      if (!res.success) {
        setError(res.error || 'تعذر تصدير النسخة');
        return;
      }
      if (res.data) {
        setNotice(`اتحفظت نسخة على: ${res.data.path}`);
      }
    } finally {
      setBackupBusy('');
    }
  };

  const restoreBackup = async () => {
    setBackupBusy('restore');
    setError('');
    setNotice('');
    try {
      const res = await ipcClient.restoreBackup();
      if (!res.success) {
        setError(res.error || 'تعذر استعادة النسخة');
        return;
      }
      if (res.data && res.data.restored) {
        setNotice('تمت الاستعادة. البيانات رجعت لتاريخ النسخة.');
        await refreshBackupStatus();
      }
    } finally {
      setBackupBusy('');
    }
  };

  const lastBackupLabel = (() => {
    if (!backupStatus) return '...';
    if (!backupStatus.lastBackupAt) return 'مفيش نسخة احتياطية لسه';
    const when = new Date(backupStatus.lastBackupAt);
    const time = when.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
    return `${formatArabicDate(when)} - ${time}`;
  })();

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

      <Paper sx={{ border: `1px solid ${G.border}`, borderRadius: '14px', p: 2.5, mt: '14px' }}>
        <Typography sx={{ fontSize: 13.5, fontWeight: 700, mb: 0.5 }}>النسخ الاحتياطي</Typography>
        <Typography sx={{ fontSize: 12, color: G.textSecondary, mb: 1.5 }}>
          نسخة من قاعدة البيانات بتتعمل لوحدها كل يوم أول ما البرنامج يفتح، وبتتحفظ على الجهاز ده.
          صدّر نسخة على فلاشة أو هارد تاني عشان تبقى بعيدة عن الجهاز.
        </Typography>

        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center', mb: 1.5 }}>
          <Typography sx={{ fontSize: 12.5, color: G.text }}>آخر نسخة:</Typography>
          <Typography
            data-testid="last-backup"
            sx={{ fontSize: 12.5, fontWeight: 700, color: backupStatus?.stale ? G.warn : G.brand700 }}
          >
            {lastBackupLabel}
          </Typography>
          {backupStatus && (
            <Typography sx={{ fontSize: 11.5, color: G.textMuted }}>
              ({backupStatus.count} نسخة محفوظة)
            </Typography>
          )}
        </Box>

        {backupStatus?.stale && (
          <Alert severity="warning" sx={{ mb: 1.5, borderRadius: '10px' }}>
            آخر نسخة بقالها أكتر من يوم. اضغط "نسخ احتياطي الآن".
          </Alert>
        )}

        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
          <Button
            variant="contained"
            startIcon={<Backup fontSize="small" />}
            disabled={backupBusy !== ''}
            onClick={runBackupNow}
            sx={{ bgcolor: G.brand700, '&:hover': { bgcolor: G.brand800 } }}
          >
            {backupBusy === 'run' ? 'بيتعمل...' : 'نسخ احتياطي الآن'}
          </Button>
          <Button
            variant="outlined"
            startIcon={<UploadFile fontSize="small" />}
            disabled={backupBusy !== ''}
            onClick={exportBackup}
            sx={{ borderColor: G.border, color: G.text, '&:hover': { borderColor: G.borderStrong, bgcolor: G.pageAlt } }}
          >
            {backupBusy === 'export' ? 'بيتصدّر...' : 'تصدير نسخة إلى مجلد'}
          </Button>
          <Button
            startIcon={<Restore fontSize="small" />}
            disabled={backupBusy !== ''}
            onClick={restoreBackup}
            sx={{ color: G.textSecondary }}
          >
            {backupBusy === 'restore' ? 'بتستعيد...' : 'استعادة من نسخة'}
          </Button>
        </Box>
      </Paper>

      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mt: 2, flexWrap: 'wrap', gap: 1 }}>
        <Button onClick={() => setPasswordOpen(true)} sx={{ color: G.textSecondary }}>
          تغيير كلمة السر بتاعتي
        </Button>
      </Box>

      <UsersSettings />

      {user && (
        <ChangePasswordDialog
          open={passwordOpen}
          userId={user.id}
          onClose={(changed) => {
            setPasswordOpen(false);
            if (changed) setNotice('اتغيرت كلمة السر.');
          }}
        />
      )}

      {/* The main computer's door to the second one. Administrator only, and the panel hides itself otherwise. */}
      {user?.role === 'Administrator' && <DuplicateInvoicesNotice />}

      <TreatmentMaterialsPanel isAdmin={user?.role === 'Administrator'} />

      <HostGatewayPanel isAdmin={user?.role === 'Administrator'} />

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
