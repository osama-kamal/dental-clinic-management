import React, { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Grid,
  MenuItem,
  Paper,
  TextField,
  Typography,
} from '@mui/material';
import { OdontogramToothPicker } from './OdontogramToothPicker';
import { ipcClient } from '../../api/ipcClient';
import { useAuth } from '../../context/AuthContext';

type ToothStatusValue = 'cavity' | 'filled';

/**
 * Teeth are FDI numbers (11-48) everywhere here: the chart draws FDI, and the treatment
 * service only accepts FDI tooth numbers.
 */

/**
 * Tooth chart treatment planning.
 * Pick a patient, select teeth, enter the treatment and cost, and save a treatment plan.
 * Teeth with a saved treatment are coloured: planned work shows as "cavity", completed as "filled".
 */
export const ToothChartExample: React.FC = () => {
  const { user } = useAuth();
  const [patients, setPatients] = useState<any[]>([]);
  const [patientId, setPatientId] = useState('');
  const [selectedTeeth, setSelectedTeeth] = useState<number[]>([]);
  const [treatmentType, setTreatmentType] = useState('');
  const [cost, setCost] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [toothStatuses, setToothStatuses] = useState<
    { toothNumber: number; status: ToothStatusValue; treatment?: string }[]
  >([]);

  useEffect(() => {
    ipcClient.searchPatients({}).then((res) => {
      if (res.success && Array.isArray(res.data)) setPatients(res.data);
    });
  }, []);

  const loadStatuses = async (id: string) => {
    if (!id) {
      setToothStatuses([]);
      return;
    }
    const res = await ipcClient.getTreatmentsByPatient(id);
    const statuses: { toothNumber: number; status: ToothStatusValue; treatment?: string }[] = [];
    if (res.success && Array.isArray(res.data)) {
      for (const plan of res.data) {
        for (const t of plan.treatments || []) {
          // The tooth is its own column now; older rows are backfilled by migration 5.
          if (t.toothNumber && t.status !== 'Cancelled') {
            statuses.push({
              toothNumber: t.toothNumber,
              status: t.status === 'Completed' ? 'filled' : 'cavity',
              treatment: t.description,
            });
          }
        }
      }
    }
    setToothStatuses(statuses);
  };

  useEffect(() => {
    loadStatuses(patientId);
  }, [patientId]);

  const handleToothSelect = (toothNumber: number) => {
    setSelectedTeeth((prev) =>
      prev.includes(toothNumber) ? prev.filter((t) => t !== toothNumber) : [...prev, toothNumber]
    );
  };

  const handleClearSelection = () => setSelectedTeeth([]);

  const handleSave = async () => {
    setMessage(null);
    if (!patientId) return setMessage({ type: 'error', text: 'اختر المريض أولاً' });
    if (!treatmentType.trim()) return setMessage({ type: 'error', text: 'أدخل نوع العلاج' });
    const unitCost = Number(cost);
    if (!(unitCost >= 0) || cost === '') return setMessage({ type: 'error', text: 'أدخل التكلفة' });
    if (!user) return setMessage({ type: 'error', text: 'لم تسجل الدخول' });

    const treatments = [...selectedTeeth]
      .sort((a, b) => a - b)
      .map((tooth) => ({
        code: `T${tooth}`,
        description: treatmentType.trim(),
        estimatedCost: unitCost,
        notes: notes.trim() || undefined,
        toothNumber: tooth,
      }));

    setSaving(true);
    try {
      const res = await ipcClient.createTreatmentPlan(patientId, treatments, user.id);
      if (res.success) {
        setMessage({ type: 'success', text: `Treatment plan saved (${treatments.length} treatment(s))` });
        setSelectedTeeth([]);
        setTreatmentType('');
        setCost('');
        setNotes('');
        await loadStatuses(patientId);
      } else {
        setMessage({ type: 'error', text: res.error || 'فشل حفظ خطة العلاج' });
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Box>
      <Typography variant="h4" gutterBottom>
        مخطط الأسنان - تخطيط العلاج
      </Typography>

      <Grid container spacing={3}>
        <Grid item xs={12} md={8}>
          <OdontogramToothPicker
            selected={selectedTeeth}
            planned={toothStatuses.filter((t) => t.status === 'cavity').map((t) => t.toothNumber)}
            completed={toothStatuses.filter((t) => t.status === 'filled').map((t) => t.toothNumber)}
            onToggle={handleToothSelect}
          />
        </Grid>

        <Grid item xs={12} md={4}>
          <Paper sx={{ p: 3 }}>
            <Typography variant="h6" gutterBottom>
              تفاصيل العلاج
            </Typography>

            <TextField
              select
              fullWidth
              size="small"
              label="المريض"
              margin="normal"
              value={patientId}
              onChange={(e) => setPatientId(e.target.value)}
            >
              {patients.map((p) => (
                <MenuItem key={p.id} value={p.id}>
                  {p.firstName} {p.lastName}
                </MenuItem>
              ))}
            </TextField>

            {message && (
              <Alert severity={message.type} sx={{ mt: 1 }}>
                {message.text}
              </Alert>
            )}

            {selectedTeeth.length > 0 ? (
              <>
                <Typography variant="body2" gutterBottom sx={{ mt: 1 }}>
                  Selected Teeth: {[...selectedTeeth].sort((a, b) => a - b).join(', ')}
                </Typography>

                <TextField
                  fullWidth
                  label="نوع العلاج"
                  placeholder="e.g., Filling, Crown, Extraction"
                  margin="normal"
                  value={treatmentType}
                  onChange={(e) => setTreatmentType(e.target.value)}
                />

                <TextField
                  fullWidth
                  type="number"
                  label="تكلفة السن"
                  margin="normal"
                  value={cost}
                  onChange={(e) => setCost(e.target.value)}
                />

                <TextField
                  fullWidth
                  multiline
                  rows={3}
                  label="ملاحظات"
                  placeholder="أضف ملاحظات العلاج..."
                  margin="normal"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />

                <Box sx={{ mt: 2, display: 'flex', gap: 1 }}>
                  <Button variant="contained" fullWidth onClick={handleSave} disabled={saving}>
                    حفظ خطة العلاج
                  </Button>
                  <Button variant="outlined" onClick={handleClearSelection}>
                    مسح
                  </Button>
                </Box>
              </>
            ) : (
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                اضغط على الأسنان لاختيارها للعلاج
              </Typography>
            )}
          </Paper>

          <Paper sx={{ p: 3, mt: 2 }}>
            <Typography variant="h6" gutterBottom>
              الدليل
            </Typography>
            <Typography variant="body2" gutterBottom>
              • Click teeth to select for treatment
            </Typography>
            <Typography variant="body2" gutterBottom>
              • Orange: planned treatment, grey: completed
            </Typography>
          </Paper>
        </Grid>
      </Grid>
    </Box>
  );
};
