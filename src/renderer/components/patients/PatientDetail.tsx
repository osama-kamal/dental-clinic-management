import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Box, Button, CircularProgress, Paper, Tab, Tabs, Typography } from '@mui/material';
import { ArrowForward, Edit } from '@mui/icons-material';
import { ipcClient } from '../../api/ipcClient';
import { formatAgeAndDate } from '../../utils/format';
import { PatientForm } from './PatientForm';
import { ConfirmLeaveDialog } from './ConfirmLeaveDialog';
import { VisitsPanel } from './VisitsPanel';
import { TreatmentsPlanPanel } from './TreatmentsPlanPanel';
import { DiagnosesPanel } from './DiagnosesPanel';
import { HistoryPanel } from './HistoryPanel';
import { G } from '../../theme/green';
import { useAuth } from '../../context/AuthContext';

// Loaded only when the dental chart tab is opened (the chart library is large).
const DentalChartSection = React.lazy(() =>
  import('../dental-chart/DentalChartSection').then((m) => ({ default: m.DentalChartSection }))
);

interface Patient {
  id: string;
  fileNumber?: number;
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  phone: string;
  email?: string;
  address?: string;
  emergencyContact?: { name: string; phone: string } | string;
  emergencyPhone?: string;
  medicalConditions?: string[];
  medicalHistory?: string;
  allergies?: string | string[];
  medications?: string;
  currentMedications?: string[];
}

interface PatientDetailProps {
  patient: Patient;
  onClose: () => void;
}

const asText = (value?: string | string[] | null): string =>
  Array.isArray(value) ? value.join('، ') : (value || '').trim();

/** One label/value line inside a card. */
const InfoRow: React.FC<{ label: string; children: React.ReactNode; last?: boolean }> = ({
  label,
  children,
  last,
}) => (
  <Box
    sx={{
      display: 'flex',
      gap: 1.5,
      py: 0.6,
      fontSize: 12.5,
      borderBottom: last ? 0 : `1px dashed ${G.borderSoft}`,
    }}
  >
    <Box sx={{ width: 104, flex: '0 0 104px', color: G.textSecondary }}>{label}</Box>
    <Box sx={{ flex: 1, fontWeight: 600 }}>{children}</Box>
  </Box>
);

/** Empty field: plain Arabic "not recorded" plus the inline way to record it. */
const EmptyValue: React.FC<{ text: string; onAdd?: () => void }> = ({ text, onAdd }) => (
  <Box component="span" sx={{ color: G.textMuted, fontWeight: 500 }}>
    {text}
    {onAdd && (
      <Box
        component="button"
        type="button"
        onClick={onAdd}
        sx={{
          border: 0,
          background: 'none',
          color: G.brand700,
          fontWeight: 600,
          fontSize: 11.5,
          cursor: 'pointer',
          marginInlineStart: '6px',
          font: 'inherit',
          fontFamily: 'inherit',
          '&:hover': { textDecoration: 'underline' },
        }}
      >
        + إضافة
      </Box>
    )}
  </Box>
);

const Card: React.FC<{ title: string; hint?: string; children: React.ReactNode }> = ({
  title,
  hint,
  children,
}) => (
  <Paper
    sx={{
      border: `1px solid ${G.border}`,
      borderRadius: '14px',
      boxShadow: '0 1px 2px rgba(15,23,42,.04)',
      overflow: 'hidden',
    }}
  >
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 2, py: '11px', borderBottom: `1px solid ${G.border}` }}>
      <Typography sx={{ fontSize: 13.5, fontWeight: 700 }}>{title}</Typography>
      {hint && <Typography sx={{ marginInlineStart: 'auto', fontSize: 11.5, color: G.textSecondary }}>{hint}</Typography>}
    </Box>
    <Box sx={{ px: 2, pt: 0.75, pb: 1.5 }}>{children}</Box>
  </Paper>
);

export const PatientDetail: React.FC<PatientDetailProps> = ({ patient, onClose }) => {
  const { hasPermission } = useAuth();
  // The chart, visits, plan, diagnoses and clinical notes belong to the doctor. Reception opens
  // the patient to book, register and collect payment, so it gets the overview only.
  const canClinical = hasPermission('clinicalNotes:read');
  const tabs = [
    { key: 'overview', label: 'نظرة عامة' },
    ...(canClinical
      ? [
          { key: 'chart', label: 'مخطط الأسنان' },
          { key: 'visits', label: 'الزيارات' },
          { key: 'plan', label: 'الخطة العلاجية' },
          { key: 'diagnoses', label: 'التشخيصات' },
          { key: 'history', label: 'التاريخ' },
        ]
      : []),
  ];
  const [record, setRecord] = useState<Patient>(patient);
  const [tab, setTab] = useState(0);
  const activeTab = tabs[Math.min(tab, tabs.length - 1)].key;
  const [editing, setEditing] = useState(false);
  const [savingChart, setSavingChart] = useState(false);
  // The dental chart holds its edits until Save, so leaving it must not drop them silently.
  const [chartDirty, setChartDirty] = useState(false);
  const chartSaveRef = useRef<(() => Promise<boolean>) | null>(null);
  const [pendingLeave, setPendingLeave] = useState<{ run: () => void } | null>(null);

  const reload = useCallback(async () => {
    const res = await ipcClient.getPatient(patient.id);
    if (res.success && res.data) setRecord(res.data as Patient);
  }, [patient.id]);

  useEffect(() => {
    void reload();
  }, [reload]);

  /** Runs `proceed` now, or asks what to do with the unsaved chart first. */
  const askBeforeLeaving = (proceed: () => void) => {
    if (!chartDirty) {
      proceed();
      return;
    }
    setPendingLeave({ run: proceed });
  };

  const handleSaveAndLeave = async () => {
    const proceed = pendingLeave?.run;
    setSavingChart(true);
    const saved = await chartSaveRef.current?.();
    setSavingChart(false);
    if (saved === false) return; // save failed: stay on the chart, the chart shows the error
    setChartDirty(false);
    setPendingLeave(null);
    proceed?.();
  };

  const handleDiscard = () => {
    const proceed = pendingLeave?.run;
    setChartDirty(false);
    setPendingLeave(null);
    proceed?.();
  };

  if (editing) {
    return (
      <PatientForm
        patient={record as any}
        onClose={(saved) => {
          setEditing(false);
          if (saved) void reload();
        }}
      />
    );
  }

  const allergyText = asText(record.allergies);
  const conditionsText = asText(record.medicalConditions);
  const medicationsText = asText(record.currentMedications) || asText(record.medications);
  const historyText = asText(record.medicalHistory);
  const emergencyName = typeof record.emergencyContact === 'string' ? record.emergencyContact : record.emergencyContact?.name;
  const emergencyPhone =
    typeof record.emergencyContact === 'string' ? record.emergencyPhone : record.emergencyContact?.phone;
  const initials = `${record.firstName?.[0] || ''} ${record.lastName?.[0] || ''}`.trim();

  return (
    <Box>
      {/* patient header */}
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.75, flexWrap: 'wrap' }}>
        <Box
          sx={{
            width: 46,
            height: 46,
            borderRadius: '14px',
            bgcolor: G.brand50,
            color: G.brand700,
            display: 'grid',
            placeItems: 'center',
            fontWeight: 700,
            fontSize: 16,
            flex: '0 0 auto',
          }}
        >
          {initials}
        </Box>
        <Box>
          <Typography sx={{ fontSize: 20, fontWeight: 700, lineHeight: 1.25 }}>
            {record.firstName} {record.lastName}
          </Typography>
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: 1,
              color: G.textSecondary,
              fontSize: 12,
              mt: '3px',
              flexWrap: 'wrap',
            }}
          >
            {record.fileNumber ? <span>ملف رقم {record.fileNumber}</span> : null}
            <Dot />
            <span>{formatAgeAndDate(record.dateOfBirth)}</span>
            {record.phone && (
              <>
                <Dot />
                <span dir="ltr">{record.phone}</span>
              </>
            )}
          </Box>
        </Box>
        <Box sx={{ marginInlineStart: 'auto', display: 'flex', gap: 1 }}>
          <Button
            variant="outlined"
            startIcon={<ArrowForward fontSize="small" />}
            onClick={() => askBeforeLeaving(onClose)}
            sx={{ borderColor: G.border, color: G.text, '&:hover': { borderColor: G.borderStrong, bgcolor: G.pageAlt } }}
          >
            رجوع
          </Button>
          <Button
            variant="contained"
            startIcon={<Edit fontSize="small" />}
            onClick={() => setEditing(true)}
            sx={{ bgcolor: G.brand700, '&:hover': { bgcolor: G.brand800 } }}
          >
            تعديل الملف
          </Button>
        </Box>
      </Box>

      {/* tabs */}
      <Tabs
        value={tab}
        variant="scrollable"
        allowScrollButtonsMobile
        onChange={(_, v) => {
          if (v === tab) return;
          askBeforeLeaving(() => setTab(v));
        }}
        sx={{
          mt: 1,
          minHeight: 38,
          borderBottom: `1px solid ${G.border}`,
          '& .MuiTab-root': { minHeight: 38, fontSize: 13, fontWeight: 600, color: G.textSecondary, px: 1.75 },
          '& .Mui-selected': { color: G.brand700 },
          '& .MuiTabs-indicator': { backgroundColor: G.brand700, height: 2.5 },
        }}
      >
        {tabs.map((item) => (
          <Tab key={item.key} label={item.label} />
        ))}
      </Tabs>

      <Box sx={{ pt: 1.75 }}>
        {activeTab === 'chart' && (
          <Suspense
            fallback={
              <Box sx={{ p: 4, textAlign: 'center' }}>
                <CircularProgress size={26} />
              </Box>
            }
          >
            <DentalChartSection
              patientId={record.id}
              onDirtyChange={setChartDirty}
              saveRef={chartSaveRef}
            />
          </Suspense>
        )}

        {activeTab === 'visits' && (
          <VisitsPanel
            patientId={record.id}
            patientName={`${record.firstName} ${record.lastName}`.trim()}
          />
        )}

        {activeTab === 'plan' && <TreatmentsPlanPanel patientId={record.id} />}

        {activeTab === 'diagnoses' && (
          <DiagnosesPanel
            patientId={record.id}
            patientName={`${record.firstName} ${record.lastName}`.trim()}
          />
        )}

        {activeTab === 'history' && <HistoryPanel patientId={record.id} />}

        {activeTab === 'overview' && (
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1.55fr 1fr' }, gap: '14px', alignItems: 'start' }}>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <Card title="البيانات الشخصية">
                <InfoRow label="الاسم بالكامل">
                  {record.firstName} {record.lastName}
                </InfoRow>
                <InfoRow label="تاريخ الميلاد">{formatAgeAndDate(record.dateOfBirth)}</InfoRow>
                <InfoRow label="رقم الملف">
                  {record.fileNumber ? record.fileNumber : <EmptyValue text="غير مسجل" />}
                </InfoRow>
                <InfoRow label="الهاتف">
                  <span dir="ltr">{record.phone}</span>
                </InfoRow>
                <InfoRow label="العنوان">
                  {record.address ? record.address : <EmptyValue text="غير مسجل" onAdd={() => setEditing(true)} />}
                </InfoRow>
                <InfoRow label="البريد الإلكتروني" last>
                  {record.email ? (
                    <span dir="ltr">{record.email}</span>
                  ) : (
                    <EmptyValue text="غير مسجل" onAdd={() => setEditing(true)} />
                  )}
                </InfoRow>
              </Card>

              {canClinical && (
                <>
                <Card title="الملف الطبي" hint="مهم قبل أي علاج">
                  <InfoRow label="الحساسية">
                    {allergyText ? (
                      <Box component="span" sx={{ color: '#b45309' }}>
                        {allergyText}
                      </Box>
                    ) : (
                      <EmptyValue text="لا توجد حساسية مسجلة" onAdd={() => setEditing(true)} />
                    )}
                  </InfoRow>
                  <InfoRow label="الأدوية الحالية">
                    {medicationsText || <EmptyValue text="لا توجد أدوية" onAdd={() => setEditing(true)} />}
                  </InfoRow>
                  <InfoRow label="التاريخ المرضي">
                    {conditionsText || <EmptyValue text="لا يوجد" onAdd={() => setEditing(true)} />}
                  </InfoRow>
                  <InfoRow label="ملاحظات" last>
                    {historyText || <EmptyValue text="لا توجد ملاحظات" onAdd={() => setEditing(true)} />}
                  </InfoRow>
                </Card>
                </>
              )}
            </Box>

            <Box sx={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <Card title="جهة الاتصال للطوارئ">
                {emergencyName || emergencyPhone ? (
                  <>
                    <InfoRow label="الاسم">{emergencyName || '—'}</InfoRow>
                    <InfoRow label="الهاتف" last>
                      <span dir="ltr">{emergencyPhone || '—'}</span>
                    </InfoRow>
                  </>
                ) : (
                  <Box sx={{ py: 1.5, fontSize: 12.5, color: G.textSecondary, fontWeight: 500 }}>
                    لا توجد جهة اتصال مسجلة لهذا المريض.
                    <Box
                      component="button"
                      type="button"
                      onClick={() => setEditing(true)}
                      sx={{
                        border: 0,
                        background: 'none',
                        color: G.brand700,
                        fontWeight: 600,
                        fontSize: 11.5,
                        cursor: 'pointer',
                        fontFamily: 'inherit',
                        marginInlineStart: '6px',
                        '&:hover': { textDecoration: 'underline' },
                      }}
                    >
                      + إضافة
                    </Box>
                  </Box>
                )}
              </Card>
            </Box>
          </Box>
        )}
      </Box>

      <ConfirmLeaveDialog
        open={!!pendingLeave}
        saving={savingChart}
        onSaveAndLeave={handleSaveAndLeave}
        onDiscard={handleDiscard}
        onCancel={() => setPendingLeave(null)}
      />
    </Box>
  );
};

const Dot: React.FC = () => (
  <Box component="span" sx={{ width: 3, height: 3, borderRadius: '50%', bgcolor: G.borderStrong, display: 'inline-block' }} />
);
