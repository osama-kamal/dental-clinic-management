import React, { useState } from 'react';
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, TextField, Typography } from '@mui/material';
import { ipcClient } from '../../api/ipcClient';
import { G } from '../../theme/green';

interface ChangePasswordDialogProps {
  open: boolean;
  userId: string;
  userName?: string;
  /** When set, the old password is not asked for: an administrator is setting a new one. */
  adminReset?: boolean;
  actorId?: string;
  onClose: (changed: boolean) => void;
}

/** Change your own password, or set a new one for a member of staff who forgot theirs. */
export const ChangePasswordDialog: React.FC<ChangePasswordDialogProps> = ({
  open,
  userId,
  userName,
  adminReset = false,
  actorId,
  onClose,
}) => {
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const reset = () => {
    setOldPassword('');
    setNewPassword('');
    setConfirm('');
    setError('');
  };

  const save = async () => {
    setError('');
    if (newPassword.length < 8) {
      setError('كلمة السر لازم تكون ٨ حروف على الأقل');
      return;
    }
    if (newPassword !== confirm) {
      setError('كلمتين السر مش زي بعض');
      return;
    }
    setSaving(true);
    try {
      const res = adminReset
        ? await ipcClient.resetPassword(userId, newPassword, actorId || '')
        : await ipcClient.changePassword(userId, oldPassword, newPassword);
      if (!res.success) {
        setError(res.error || 'تعذر تغيير كلمة السر');
        return;
      }
      reset();
      onClose(true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={() => { reset(); onClose(false); }} maxWidth="xs" fullWidth>
      <DialogTitle>{adminReset ? `كلمة سر جديدة${userName ? ` لـ ${userName}` : ''}` : 'تغيير كلمة السر'}</DialogTitle>
      <DialogContent>
        {error && (
          <Alert severity="error" sx={{ mb: 1.5, borderRadius: '10px' }}>
            {error}
          </Alert>
        )}
        {!adminReset && (
          <TextField
            fullWidth
            type="password"
            label="كلمة السر الحالية"
            value={oldPassword}
            onChange={(e) => setOldPassword(e.target.value)}
            sx={{ mb: 1.5 }}
            autoFocus
          />
        )}
        <TextField
          fullWidth
          type="password"
          label="كلمة السر الجديدة"
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          sx={{ mb: 1.5 }}
          autoFocus={adminReset}
        />
        <TextField
          fullWidth
          type="password"
          label="تأكيد كلمة السر"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
        />
        <Typography sx={{ fontSize: 11.5, color: G.textMuted, mt: 1.5 }}>
          ٨ حروف على الأقل.
        </Typography>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={() => { reset(); onClose(false); }}>إلغاء</Button>
        <Button
          variant="contained"
          disabled={saving}
          onClick={save}
          sx={{ bgcolor: G.brand700, '&:hover': { bgcolor: G.brand800 } }}
        >
          {saving ? 'بيتحفظ...' : 'حفظ'}
        </Button>
      </DialogActions>
    </Dialog>
  );
};
