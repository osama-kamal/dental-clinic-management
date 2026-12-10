import React, { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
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
import { PersonAdd, Key } from '@mui/icons-material';
import { ipcClient } from '../../api/ipcClient';
import { useAuth } from '../../context/AuthContext';
import { G } from '../../theme/green';
import { ChangePasswordDialog } from './ChangePasswordDialog';

const ROLE_LABEL: Record<string, string> = {
  Administrator: 'مدير النظام',
  Dentist: 'طبيب أسنان',
  Receptionist: 'موظف استقبال',
};

/**
 * The clinic's staff accounts. Before this screen every install shipped admin/admin123 with
 * no way to change it and no way to add the receptionist.
 */
export const UsersSettings: React.FC = () => {
  const { user } = useAuth();
  const [users, setUsers] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [passwordFor, setPasswordFor] = useState<any | null>(null);
  const [form, setForm] = useState({ username: '', firstName: '', lastName: '', role: 'Receptionist', password: '' });
  const [saving, setSaving] = useState(false);

  const isAdmin = user?.role === 'Administrator';

  const load = async () => {
    const res = await ipcClient.listUsers();
    if (res.success && Array.isArray(res.data)) setUsers(res.data);
    else setError(res.error || 'تعذر تحميل المستخدمين');
  };

  useEffect(() => {
    void load();
  }, []);

  const addUser = async () => {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const res = await ipcClient.createUser(
        {
          username: form.username.trim(),
          password: form.password,
          firstName: form.firstName.trim(),
          lastName: form.lastName.trim(),
          role: form.role,
        },
        user?.id || ''
      );
      if (!res.success) {
        setError(res.error || 'تعذر إضافة المستخدم');
        return;
      }
      setAddOpen(false);
      setForm({ username: '', firstName: '', lastName: '', role: 'Receptionist', password: '' });
      setNotice('تمت إضافة المستخدم.');
      await load();
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (row: any) => {
    setError('');
    setNotice('');
    const res = await ipcClient.setUserActive(row.id, !row.isActive, user?.id || '');
    if (!res.success) {
      setError(res.error || 'تعذر تعديل حالة المستخدم');
      return;
    }
    setNotice(row.isActive ? 'تم إيقاف الحساب.' : 'تم تنشيط الحساب.');
    await load();
  };

  const canManage = (row: any) => isAdmin || row.role !== 'Administrator';

  return (
    <Paper sx={{ border: `1px solid ${G.border}`, borderRadius: '14px', p: 2.5, mt: '14px' }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
        <Box>
          <Typography sx={{ fontSize: 13.5, fontWeight: 700 }}>المستخدمون</Typography>
          <Typography sx={{ fontSize: 12, color: G.textSecondary }}>
            كل واحد بيدخل باسمه وكلمة سر. اللي مشي بيتوقف حسابه بدل ما يتمسح.
          </Typography>
        </Box>
        <Button variant="contained" startIcon={<PersonAdd fontSize="small" />} onClick={() => setAddOpen(true)}
          sx={{ bgcolor: G.brand700, '&:hover': { bgcolor: G.brand800 } }}>
          إضافة مستخدم
        </Button>
      </Box>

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

      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell>الاسم</TableCell>
            <TableCell>اسم الدخول</TableCell>
            <TableCell>الدور</TableCell>
            <TableCell>الحالة</TableCell>
            <TableCell align="right">إجراءات</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {users.map((row) => (
            <TableRow key={row.id} hover>
              <TableCell>
                {row.firstName} {row.lastName}
                {row.id === user?.id ? ' (انت)' : ''}
              </TableCell>
              <TableCell>{row.username}</TableCell>
              <TableCell>{ROLE_LABEL[row.role] || row.role}</TableCell>
              <TableCell>
                <Chip
                  size="small"
                  label={row.isActive ? 'شغال' : 'موقوف'}
                  color={row.isActive ? 'success' : 'default'}
                />
              </TableCell>
              <TableCell align="right">
                {canManage(row) && (
                  <>
                    <Button size="small" startIcon={<Key fontSize="small" />} onClick={() => setPasswordFor(row)}>
                      كلمة السر
                    </Button>
                    <Button
                      size="small"
                      onClick={() => toggleActive(row)}
                      disabled={row.id === user?.id}
                      sx={{ color: row.isActive ? 'error.main' : G.brand700 }}
                    >
                      {row.isActive ? 'إيقاف' : 'تنشيط'}
                    </Button>
                  </>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>

      <Dialog open={addOpen} onClose={() => setAddOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>إضافة مستخدم</DialogTitle>
        <DialogContent>
          <TextField fullWidth label="الاسم الأول" value={form.firstName}
            onChange={(e) => setForm({ ...form, firstName: e.target.value })} sx={{ mb: 1.5, mt: 1 }} />
          <TextField fullWidth label="اسم العائلة" value={form.lastName}
            onChange={(e) => setForm({ ...form, lastName: e.target.value })} sx={{ mb: 1.5 }} />
          <TextField fullWidth label="اسم الدخول" value={form.username} inputProps={{ dir: 'ltr' }}
            onChange={(e) => setForm({ ...form, username: e.target.value.replace(/\s/g, '') })} sx={{ mb: 1.5 }} />
          <TextField select fullWidth label="الدور" value={form.role}
            onChange={(e) => setForm({ ...form, role: e.target.value })} sx={{ mb: 1.5 }}>
            <MenuItem value="Receptionist">موظف استقبال</MenuItem>
            <MenuItem value="Dentist">طبيب أسنان</MenuItem>
            {isAdmin && <MenuItem value="Administrator">مدير النظام</MenuItem>}
          </TextField>
          <TextField fullWidth type="password" label="كلمة السر" value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })} />
          <Typography sx={{ fontSize: 11.5, color: G.textMuted, mt: 1.5 }}>٨ حروف على الأقل.</Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setAddOpen(false)}>إلغاء</Button>
          <Button variant="contained" disabled={saving} onClick={addUser}
            sx={{ bgcolor: G.brand700, '&:hover': { bgcolor: G.brand800 } }}>
            {saving ? 'بيتحفظ...' : 'إضافة'}
          </Button>
        </DialogActions>
      </Dialog>

      {passwordFor && (
        <ChangePasswordDialog
          open={!!passwordFor}
          userId={passwordFor.id}
          userName={`${passwordFor.firstName} ${passwordFor.lastName}`}
          adminReset
          actorId={user?.id}
          onClose={(changed) => {
            setPasswordFor(null);
            if (changed) setNotice('اتغيرت كلمة السر.');
          }}
        />
      )}
    </Paper>
  );
};
