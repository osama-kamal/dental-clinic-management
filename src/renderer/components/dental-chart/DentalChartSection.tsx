import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Box, Button, CircularProgress, Typography } from '@mui/material';
import { Save } from '@mui/icons-material';
import { ipcClient } from '../../api/ipcClient';
import { useAuth } from '../../context/AuthContext';
import { DentalChartPanel } from './DentalChartPanel';

interface DentalChartSectionProps {
  patientId: string;
  /**
   * Called when the section gains or loses unsaved edits, so the patient screen can
   * warn before it unmounts the chart (tab switch, back to the patient list).
   */
  onDirtyChange?: (dirty: boolean) => void;
}

/**
 * "Dental chart" tab of the patient screen: loads the saved chart, lets dentists edit it,
 * and saves it with an explicit Save button. Receptionists get a read-only chart.
 */
export const DentalChartSection: React.FC<DentalChartSectionProps> = ({ patientId, onDirtyChange }) => {
  const { user, hasPermission } = useAuth();
  // Charting is a clinical edit, so it needs the permission the app actually grants the
  // Dentist role. ('treatments:update' only exists in the main-process ROLE_PERMISSIONS
  // table, which the renderer never consults, so it read as false for every dentist.)
  const canEdit = hasPermission('treatments:write');
  const [loading, setLoading] = useState(true);
  const [saved, setSaved] = useState<any | null>(null);
  const [revision, setRevision] = useState(0);
  const [pending, setPending] = useState<any | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    ipcClient.getDentalChart(patientId).then((res) => {
      if (cancelled) return;
      if (res.success && res.data) {
        setSaved(res.data.chart);
        setRevision(res.data.revision);
      } else if (!res.success) {
        setMessage({ type: 'error', text: res.error || 'Could not load the dental chart' });
      }
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [patientId]);

  // Let the patient screen know there are unsaved edits, and clear the flag on the way out.
  useEffect(() => {
    onDirtyChange?.(!!pending);
  }, [pending, onDirtyChange]);

  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  // Warn before closing the window with unsaved changes.
  useEffect(() => {
    if (!pending) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [pending]);

  const handleSave = useCallback(async () => {
    if (!pending || !user) return;
    setSaving(true);
    const res = await ipcClient.saveDentalChart(patientId, pending, revision, user.id);
    setSaving(false);
    if (res.success && res.data) {
      setRevision(res.data.revision);
      setSaved(res.data.chart);
      setPending(null);
      setMessage({ type: 'success', text: 'تم حفظ مخطط الأسنان' });
    } else {
      setMessage({ type: 'error', text: res.error || 'Save failed' });
    }
  }, [pending, user, patientId, revision]);

  if (loading) {
    return (
      <Box sx={{ p: 4, textAlign: 'center' }}>
        <CircularProgress />
      </Box>
    );
  }

  return (
    <Box>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, mb: 2, flexWrap: 'wrap' }}>
        {canEdit ? (
          <Button variant="contained" startIcon={<Save />} disabled={!pending || saving} onClick={handleSave}>
            {saving ? 'جاري الحفظ...' : 'حفظ المخطط'}
          </Button>
        ) : (
          <Typography color="text.secondary">عرض فقط (لا تملك صلاحية التعديل)</Typography>
        )}
        {pending && (
          <Alert severity="warning" sx={{ py: 0 }}>
            عندك تعديلات لم تُحفظ بعد
          </Alert>
        )}
        {message && (
          <Alert severity={message.type} onClose={() => setMessage(null)} sx={{ py: 0 }}>
            {message.text}
          </Alert>
        )}
      </Box>
      {/* The chart keeps global state, so it is keyed by patient and the saved revision. */}
      <DentalChartPanel key={`${patientId}-${revision}`} initialChart={saved} readOnly={!canEdit} onChange={setPending} />
    </Box>
  );
};
