import React, { useEffect, useState } from 'react';
import { Alert, Box, Chip, CircularProgress, Paper, Typography } from '@mui/material';
import { ipcClient } from '../../api/ipcClient';
import { G } from '../../theme/green';
import { formatArabicDate } from '../../utils/format';

interface PlanTreatment {
  id: string;
  code: string;
  description: string;
  estimatedCost: number;
  status: string;
  toothNumber?: number;
  visitId?: string;
  invoiced?: boolean;
}

interface Plan {
  id: string;
  treatments: PlanTreatment[];
}

interface TreatmentsPlanPanelProps {
  patientId: string;
}

const statusLabel: Record<string, string> = {
  Planned: 'مخطط',
  'In Progress': 'قيد التنفيذ',
  Completed: 'منتهي',
  Cancelled: 'ملغي',
};

const statusStyle = (status: string) => {
  if (status === 'Completed') return { bgcolor: '#e6f4f1', color: '#0f766e' };
  if (status === 'In Progress') return { bgcolor: '#fef3c7', color: '#b45309' };
  if (status === 'Cancelled') return { bgcolor: G.pageAlt, color: G.textMuted };
  return { bgcolor: G.pageAlt, color: G.textSecondary };
};

/**
 * "الخطة العلاجية" tab of the patient file: every treatment across the patient's plans,
 * with its tooth, status, whether it is invoiced, and the visit it was done in.
 * A treatment recorded inside a visit shows up here too: the visit is the session, the
 * plan is the patient's whole course of treatment. Read-only for the front desk.
 */
export const TreatmentsPlanPanel: React.FC<TreatmentsPlanPanelProps> = ({ patientId }) => {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [visitDates, setVisitDates] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    (async () => {
      setLoading(true);
      const [planRes, visitRes] = await Promise.all([
        ipcClient.getTreatmentsByPatient(patientId),
        ipcClient.getVisitsByPatient(patientId),
      ]);
      if (planRes.success && Array.isArray(planRes.data)) {
        setPlans(planRes.data as Plan[]);
        setError('');
      } else {
        setError(planRes.error || 'تعذر تحميل الخطة العلاجية');
      }
      if (visitRes.success && Array.isArray(visitRes.data)) {
        const map: Record<string, string> = {};
        for (const v of visitRes.data as any[]) map[v.id] = v.startedAt;
        setVisitDates(map);
      }
      setLoading(false);
    })();
  }, [patientId]);

  const treatments = plans.flatMap((plan) => plan.treatments || []);
  const total = treatments.reduce((sum, t) => sum + (t.estimatedCost || 0), 0);
  const open = treatments.filter((t) => t.status !== 'Completed' && t.status !== 'Cancelled').length;

  return (
    <Paper
      sx={{
        border: `1px solid ${G.border}`,
        borderRadius: '14px',
        boxShadow: '0 1px 2px rgba(15,23,42,.04)',
        overflow: 'hidden',
      }}
    >
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1,
          flexWrap: 'wrap',
          px: 2,
          py: 1.25,
          borderBottom: `1px solid ${G.border}`,
        }}
      >
        <Typography sx={{ fontSize: 13.5, fontWeight: 700 }}>الخطة العلاجية</Typography>
        <Typography sx={{ fontSize: 11.5, color: G.textSecondary }}>
          {treatments.length
            ? `${treatments.length} علاج · ${open} قيد التنفيذ · الإجمالي ${total.toLocaleString()}`
            : 'كل علاجات المريض في مكان واحد'}
        </Typography>
      </Box>

      {error && (
        <Alert severity="error" sx={{ borderRadius: 0 }} onClose={() => setError('')}>
          {error}
        </Alert>
      )}

      {loading ? (
        <Box sx={{ p: 4, textAlign: 'center' }}>
          <CircularProgress size={24} />
        </Box>
      ) : treatments.length === 0 ? (
        <Box sx={{ p: 3, textAlign: 'center', fontSize: 12.5, color: G.textSecondary, fontWeight: 500 }}>
          لا توجد علاجات مخططة لهذا المريض بعد. سجّل علاجًا من تبويب الزيارات.
        </Box>
      ) : (
        <>
          <Box
            sx={{
              display: { xs: 'none', md: 'grid' },
              gridTemplateColumns: '1fr 90px 110px 110px 1fr',
              gap: 1.5,
              px: 2,
              py: 0.9,
              bgcolor: G.pageAlt,
              fontSize: 11,
              fontWeight: 700,
              color: G.textSecondary,
            }}
          >
            <span>العلاج</span>
            <span>السن</span>
            <span>التكلفة</span>
            <span>الحالة</span>
            <span>الزيارة</span>
          </Box>
          {treatments.map((t, index) => (
            <Box
              key={t.id}
              sx={{
                display: 'grid',
                gridTemplateColumns: { xs: '1fr 1fr', md: '1fr 90px 110px 110px 1fr' },
                gap: { xs: 0.75, md: 1.5 },
                alignItems: 'center',
                px: 2,
                py: 1.2,
                borderTop: index === 0 ? 0 : `1px solid ${G.borderSoft}`,
              }}
            >
              <Box sx={{ minWidth: 0 }}>
                <Typography sx={{ fontSize: 12.5, fontWeight: 600 }}>{t.description}</Typography>
                <Typography sx={{ fontSize: 10.5, color: G.textMuted }}>{t.code}</Typography>
              </Box>
              <Typography sx={{ fontSize: 12, color: G.textSecondary }} dir="ltr">
                {t.toothNumber ?? '—'}
              </Typography>
              <Typography sx={{ fontSize: 12, color: G.textSecondary }}>
                {t.estimatedCost?.toLocaleString()}
              </Typography>
              <Chip
                size="small"
                label={statusLabel[t.status] || t.status}
                sx={{ height: 24, fontSize: 11, fontWeight: 700, justifySelf: 'start', ...statusStyle(t.status) }}
              />
              <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
                {t.visitId && visitDates[t.visitId] ? (
                  <Chip
                    size="small"
                    label={`زيارة ${formatArabicDate(visitDates[t.visitId])}`}
                    sx={{ height: 22, fontSize: 10.5, bgcolor: G.pageAlt, color: G.text }}
                  />
                ) : (
                  <Typography sx={{ fontSize: 11, color: G.textMuted }}>غير مرتبطة بزيارة</Typography>
                )}
                {t.invoiced && (
                  <Chip
                    size="small"
                    label="مفوتر"
                    sx={{ height: 22, fontSize: 10.5, bgcolor: '#e6f4f1', color: '#0f766e' }}
                  />
                )}
              </Box>
            </Box>
          ))}
        </>
      )}
    </Paper>
  );
};
