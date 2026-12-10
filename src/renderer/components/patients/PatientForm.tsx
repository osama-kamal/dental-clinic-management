import React, { useState } from 'react';
import {
  Box,
  Paper,
  TextField,
  Button,
  Typography,
  Grid,
  Alert,
  CircularProgress,
} from '@mui/material';
import { Save, Cancel } from '@mui/icons-material';
import { ipcClient } from '../../api/ipcClient';
import { useAuth } from '../../context/AuthContext';

interface Patient {
  id?: string;
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  phone: string;
  email?: string;
  address?: string;
  emergencyContact?: string;
  emergencyPhone?: string;
  medicalHistory?: string;
  allergies?: string | string[];
  medications?: string;
}

interface PatientFormProps {
  patient: Patient | null;
  onClose: (saved: boolean) => void;
}

export const PatientForm: React.FC<PatientFormProps> = ({ patient, onClose }) => {
  const { hasPermission } = useAuth();
  // The medical file is the doctor's. The front desk registers the patient and leaves it alone.
  const canEditClinical = hasPermission('clinicalNotes:write');
  const [formData, setFormData] = useState<Patient>({
    firstName: patient?.firstName || '',
    lastName: patient?.lastName || '',
    dateOfBirth: patient?.dateOfBirth || '',
    phone: patient?.phone || '',
    email: patient?.email || '',
    address: patient?.address || '',
    emergencyContact: patient?.emergencyContact || '',
    emergencyPhone: patient?.emergencyPhone || '',
    medicalHistory: patient?.medicalHistory || '',
    allergies: Array.isArray(patient?.allergies) ? (patient!.allergies as string[]).join(', ') : patient?.allergies || '',
    medications: patient?.medications || '',
  });

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});

  const validate = (): boolean => {
    const newErrors: Record<string, string> = {};

    if (!formData.firstName.trim()) {
      newErrors.firstName = 'الاسم الأول مطلوب';
    }
    if (!formData.lastName.trim()) {
      newErrors.lastName = 'اسم العائلة مطلوب';
    }
    if (!formData.dateOfBirth) {
      newErrors.dateOfBirth = 'تاريخ الميلاد مطلوب';
    }
    if (!formData.phone.trim()) {
      newErrors.phone = 'رقم الهاتف مطلوب';
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleChange = (field: keyof Patient) => (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    setFormData({ ...formData, [field]: event.target.value });
    if (errors[field]) {
      setErrors({ ...errors, [field]: '' });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!validate()) {
      return;
    }

    setLoading(true);
    setError('');

    try {
      // Without clinical access the medical fields are not shown, so they are not sent either:
      // sending an empty value would erase what the doctor recorded.
      const payload: any = { ...formData };
      if (!canEditClinical) {
        delete payload.medicalHistory;
        delete payload.allergies;
        delete payload.medications;
      }
      let response;
      if (patient?.id) {
        response = await ipcClient.updatePatient(patient.id, payload);
      } else {
        response = await ipcClient.createPatient(payload);
      }

      if (response.success) {
        onClose(true);
      } else {
        setError(response.error || 'تعذر حفظ بيانات المريض');
      }
    } catch (err) {
      setError('تعذر الاتصال بقاعدة البيانات');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Box>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1, mb: 3 }}>
        <Typography sx={{ fontSize: 20, fontWeight: 700 }}>
          {patient ? 'تعديل بيانات المريض' : 'مريض جديد'}
        </Typography>
        <Button variant="outlined" startIcon={<Cancel />} onClick={() => onClose(false)}>
          إلغاء
        </Button>
      </Box>

      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      <Paper sx={{ p: 2.5, border: '1px solid #e6eaf0', borderRadius: '14px', boxShadow: '0 1px 2px rgba(15,23,42,.04)' }}>
        <form onSubmit={handleSubmit}>
          <Grid container spacing={3}>
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth
                required
                label="الاسم الأول"
                value={formData.firstName}
                onChange={handleChange('firstName')}
                error={!!errors.firstName}
                helperText={errors.firstName}
                disabled={loading}
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth
                required
                label="اسم العائلة"
                value={formData.lastName}
                onChange={handleChange('lastName')}
                error={!!errors.lastName}
                helperText={errors.lastName}
                disabled={loading}
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth
                required
                label="تاريخ الميلاد"
                type="date"
                value={formData.dateOfBirth}
                onChange={handleChange('dateOfBirth')}
                error={!!errors.dateOfBirth}
                helperText={errors.dateOfBirth}
                InputLabelProps={{ shrink: true }}
                disabled={loading}
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth
                required
                label="الهاتف"
                value={formData.phone}
                onChange={handleChange('phone')}
                error={!!errors.phone}
                helperText={errors.phone}
                disabled={loading}
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth
                label="البريد الإلكتروني"
                type="email"
                value={formData.email}
                onChange={handleChange('email')}
                disabled={loading}
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth
                label="العنوان"
                value={formData.address}
                onChange={handleChange('address')}
                disabled={loading}
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth
                label="اسم جهة الاتصال للطوارئ"
                value={formData.emergencyContact}
                onChange={handleChange('emergencyContact')}
                disabled={loading}
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth
                label="هاتف جهة الاتصال"
                value={formData.emergencyPhone}
                onChange={handleChange('emergencyPhone')}
                disabled={loading}
              />
            </Grid>
            {canEditClinical && (
              <>
              <Grid item xs={12}>
                <TextField
                  fullWidth
                  multiline
                  rows={3}
                  label="التاريخ المرضي"
                  value={formData.medicalHistory}
                  onChange={handleChange('medicalHistory')}
                  disabled={loading}
                />
              </Grid>
              <Grid item xs={12}>
                <TextField
                  fullWidth
                  multiline
                  rows={2}
                  label="الحساسية"
                  value={formData.allergies}
                  onChange={handleChange('allergies')}
                  disabled={loading}
                  helperText="اكتب أي حساسية معروفة، مفصولة بفاصلة"
                />
              </Grid>
              <Grid item xs={12}>
                <TextField
                  fullWidth
                  multiline
                  rows={2}
                  label="الأدوية الحالية"
                  value={formData.medications}
                  onChange={handleChange('medications')}
                  disabled={loading}
                />
              </Grid>
              </>
            )}
            <Grid item xs={12}>
              <Box sx={{ display: 'flex', gap: 2, justifyContent: 'flex-end' }}>
                <Button
                  variant="outlined"
                  onClick={() => onClose(false)}
                  disabled={loading}
                >
                  إلغاء
                </Button>
                <Button
                  type="submit"
                  variant="contained"
                  startIcon={loading ? <CircularProgress size={20} /> : <Save />}
                  disabled={loading}
                >
                  {loading ? 'جاري الحفظ...' : 'حفظ بيانات المريض'}
                </Button>
              </Box>
            </Grid>
          </Grid>
        </form>
      </Paper>
    </Box>
  );
};
