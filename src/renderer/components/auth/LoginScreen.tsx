import React, { useEffect, useState } from 'react';
import { Box, Button, TextField, Typography, Alert, CircularProgress, InputAdornment } from '@mui/material';
import { Lock, Person } from '@mui/icons-material';
import { useAuth } from '../../context/AuthContext';
import { G } from '../../theme/green';
import { ipcClient } from '../../api/ipcClient';
import { PairComputerLink } from '../network/PairDeviceDialog';

/** The clinic mark: same tooth glyph the shell uses, so sign-in already looks like the app. */
const ToothMark: React.FC<{ size?: number }> = ({ size = 26 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="1.9">
    <path d="M7 3.5c2 0 2.6 1.2 5 1.2s3-1.2 5-1.2c2.2 0 3.4 2 3 4.6-.3 2.2-1.4 3-1.8 5.6-.4 2.4-.7 6.3-2.3 6.3-1.4 0-1.5-4.4-3.9-4.4s-2.5 4.4-3.9 4.4c-1.6 0-1.9-3.9-2.3-6.3C5.4 11.1 4.3 10.3 4 8.1 3.6 5.5 4.8 3.5 7 3.5Z" />
  </svg>
);

export const LoginScreen: React.FC<{ onPaired?: () => void }> = ({ onPaired }) => {
  const { login } = useAuth();
  // In the browser demo the credentials are fixed and published, so they are filled in already.
  const demo = (window as any).__DEMO__ as { username: string; password: string } | undefined;
  const [username, setUsername] = useState(demo?.username || '');
  const [password, setPassword] = useState(demo?.password || '');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  // A fresh install has no accounts: the first screen creates the administrator.
  const [setup, setSetup] = useState(false);
  const [fullName, setFullName] = useState('');
  const [confirm, setConfirm] = useState('');

  useEffect(() => {
    ipcClient.needsSetup().then((res) => {
      if (res.success && res.data === true) setSetup(true);
    }).catch(() => undefined);
  }, []);

  const handleSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (password.length < 8) return setError('كلمة السر لازم تكون ٨ حروف على الأقل');
    if (password !== confirm) return setError('كلمتا السر غير متطابقتين');
    setLoading(true);
    try {
      const [first, ...rest] = fullName.trim().split(/\s+/);
      const res = await ipcClient.setupAdmin({ username, password, firstName: first || '', lastName: rest.join(' ') });
      if (!res.success) return setError(res.error || 'تعذر الإعداد');
      const result = await login(username, password);
      if (!result.success) setError(result.error || 'تعذر تسجيل الدخول');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const result = await login(username, password);
      if (!result.success) {
        setError(result.error || 'تعذر تسجيل الدخول');
      }
    } catch (err) {
      setError('حدث خطأ غير متوقع');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Box
      sx={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: '100vh',
        p: 2,
        background: `radial-gradient(1200px 600px at 85% -10%, ${G.brand600} 0%, ${G.sidebar} 55%, #082415 100%)`,
      }}
    >
      <Box
        sx={{
          width: 400,
          maxWidth: '100%',
          bgcolor: G.card,
          borderRadius: '18px',
          border: `1px solid ${G.border}`,
          boxShadow: '0 24px 60px rgba(4,24,14,.35)',
          p: '30px 28px 26px',
        }}
      >
        <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', mb: 2.5 }}>
          <Box
            sx={{
              width: 52,
              height: 52,
              borderRadius: '15px',
              background: `linear-gradient(140deg, ${G.brand400}, ${G.brand700})`,
              display: 'grid',
              placeItems: 'center',
              boxShadow: `0 8px 18px rgba(21,122,65,.28)`,
            }}
          >
            <ToothMark />
          </Box>
          <Typography sx={{ mt: 1.6, fontSize: 20, fontWeight: 700, color: G.text }}>
            عيادة الأسنان
          </Typography>
          <Typography sx={{ fontSize: 12.5, color: G.textSecondary, mt: '2px' }}>
            نظام إدارة العيادة
          </Typography>
        </Box>

        {error && (
          <Alert severity="error" sx={{ mb: 2, fontSize: 12.5 }}>
            {error}
          </Alert>
        )}

        {setup && (
          <form onSubmit={handleSetup}>
            <Typography sx={{ fontSize: 13.5, fontWeight: 700, mb: 1 }}>إعداد أول مرة: أنشئ حساب المدير</Typography>
            <TextField fullWidth label="الاسم الكامل" value={fullName} onChange={(e) => setFullName(e.target.value)} margin="dense" required disabled={loading} />
            <TextField fullWidth label="اسم المستخدم" value={username} onChange={(e) => setUsername(e.target.value)} margin="dense" required disabled={loading} />
            <TextField fullWidth label="كلمة المرور (٨ حروف على الأقل)" type="password" value={password} onChange={(e) => setPassword(e.target.value)} margin="dense" required disabled={loading} />
            <TextField fullWidth label="تأكيد كلمة المرور" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} margin="dense" required disabled={loading} />
            <Button fullWidth type="submit" variant="contained" size="large" disabled={loading} sx={{ mt: 2, height: 44, bgcolor: G.brand700, '&:hover': { bgcolor: G.brand800 } }}>
              {loading ? <CircularProgress size={22} sx={{ color: '#fff' }} /> : 'إنشاء الحساب والدخول'}
            </Button>
          </form>
        )}

        {!setup && <form onSubmit={handleSubmit}>
          <TextField
            fullWidth
            label="اسم المستخدم"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            margin="normal"
            required
            autoFocus
            disabled={loading}
            InputProps={{
              startAdornment: (
                <InputAdornment position="start">
                  <Person sx={{ fontSize: 18, color: G.textMuted }} />
                </InputAdornment>
              ),
            }}
            sx={{ mt: 0 }}
          />
          <TextField
            fullWidth
            label="كلمة المرور"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            margin="normal"
            required
            disabled={loading}
            InputProps={{
              startAdornment: (
                <InputAdornment position="start">
                  <Lock sx={{ fontSize: 17, color: G.textMuted }} />
                </InputAdornment>
              ),
            }}
          />
          <Button
            fullWidth
            type="submit"
            variant="contained"
            size="large"
            disabled={loading}
            sx={{
              mt: 2.5,
              height: 44,
              fontSize: 14,
              bgcolor: G.brand700,
              '&:hover': { bgcolor: G.brand800 },
            }}
          >
            {loading ? <CircularProgress size={22} sx={{ color: '#fff' }} /> : 'تسجيل الدخول'}
          </Button>
        </form>}

        {(window as any).__DEMO__ && (
          <Box sx={{ mt: 2 }}>
            <Button
              fullWidth
              variant="outlined"
              disabled={loading}
              onClick={async () => {
                setError('');
                setLoading(true);
                const d = (window as any).__DEMO__;
                const result = await login(d.username, d.password);
                if (!result.success) setError(result.error || 'تعذر تسجيل الدخول');
                setLoading(false);
              }}
            >
              تجربة النسخة التجريبية
            </Button>
            <Typography variant="caption" color="text.secondary" display="block" align="center" sx={{ mt: 1 }}>
              نسخة تجريبية ببيانات وهمية، وكل حاجة بتفضل على جهازك.
            </Typography>
            <Typography display="block" align="center" sx={{ mt: 1, fontSize: 11.5, color: G.textMuted }}>
              الدخول التجريبي: <span dir="ltr">{demo?.username}</span> / <span dir="ltr">{demo?.password}</span>
            </Typography>
          </Box>
        )}

        <Typography sx={{ mt: 2.5, textAlign: 'center', fontSize: 11, color: G.textMuted }}>
          البرنامج يعمل بدون إنترنت، والبيانات محفوظة على جهاز العيادة.
        </Typography>

        {onPaired && <PairComputerLink onPaired={onPaired} />}
      </Box>
    </Box>
  );
};
