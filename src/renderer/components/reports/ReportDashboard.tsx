import React, { useState, useEffect } from 'react';
import { Box, Typography, CircularProgress, Alert, LinearProgress } from '@mui/material';
import {
  TrendingUp,
  CalendarToday,
  People,
  Payments,
  Assignment,
  Inventory,
  InfoOutlined,
} from '@mui/icons-material';
import { ipcClient } from '../../api/ipcClient';
import { G, SHADOW_CARD } from '../../theme/green';

interface DashboardAnalytics {
  dailyRevenue: number;
  appointmentCount: number;
  pendingTreatments: number;
  totalPatients: number;
  lowStockItems: number;
  completedAppointments: number;
}

interface KPIData {
  averageTreatmentValue: number;
  patientRetentionRate: number;
  appointmentUtilization: number;
}

const money = (value: number | undefined, currency: string) =>
  `${(value || 0).toFixed(2)} ${currency}`.trim();

/** One figure on the board: tinted icon tile, label, value and an optional note. */
const StatCard: React.FC<{
  label: string;
  value: string | number;
  note?: string;
  icon: React.ReactNode;
  tone?: 'brand' | 'warn' | 'info';
  /** How many of the six board columns this figure takes, so the last row fills evenly. */
  span?: number;
}> = ({ label, value, note, icon, tone = 'brand', span = 2 }) => {
  const tones = {
    brand: { bg: G.brand50, fg: G.brand700 },
    warn: { bg: G.warnBg, fg: G.warn },
    info: { bg: '#eef2fb', fg: G.info },
  }[tone];

  return (
    <Box
      sx={{
        bgcolor: G.card,
        border: `1px solid ${G.border}`,
        borderRadius: '14px',
        boxShadow: SHADOW_CARD,
        p: '14px 16px',
        display: 'flex',
        alignItems: 'center',
        gap: 1.5,
        minWidth: 0,
        gridColumn: {
          xs: 'span 1',
          sm: span >= 3 ? 'span 3' : 'span 1',
          md: `span ${span}`,
        },
      }}
    >
      <Box
        sx={{
          width: 38,
          height: 38,
          borderRadius: '11px',
          bgcolor: tones.bg,
          color: tones.fg,
          display: 'grid',
          placeItems: 'center',
          flex: '0 0 auto',
        }}
      >
        {icon}
      </Box>
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontSize: 11.5, color: G.textSecondary, fontWeight: 600 }}>{label}</Typography>
        <Typography sx={{ fontSize: 21, fontWeight: 700, lineHeight: 1.25, color: tones.fg }} noWrap>
          {value}
        </Typography>
        {note && <Typography sx={{ fontSize: 11, color: G.textMuted }}>{note}</Typography>}
      </Box>
    </Box>
  );
};

/** A KPI with a bar: the share is the value itself, so the card reads at a glance. */
const KpiCard: React.FC<{ label: string; value: string; share?: number; note: string }> = ({
  label,
  value,
  share,
  note,
}) => (
  <Box
    sx={{
      bgcolor: G.card,
      border: `1px solid ${G.border}`,
      borderRadius: '14px',
      boxShadow: SHADOW_CARD,
      p: '14px 16px',
    }}
  >
    <Typography sx={{ fontSize: 12.5, fontWeight: 700, color: G.text }}>{label}</Typography>
    <Typography sx={{ fontSize: 22, fontWeight: 700, color: G.brand700, mt: '2px' }}>{value}</Typography>
    {share !== undefined && (
      <LinearProgress
        variant="determinate"
        value={Math.max(0, Math.min(100, share))}
        sx={{ mt: 1, bgcolor: G.brand50, '& .MuiLinearProgress-bar': { bgcolor: G.brand500 } }}
      />
    )}
    <Typography sx={{ fontSize: 11, color: G.textMuted, mt: '8px' }}>{note}</Typography>
  </Box>
);

const SectionTitle: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <Typography sx={{ fontSize: 13.5, fontWeight: 700, color: G.text, mb: 1.25 }}>{children}</Typography>
);

/**
 * The clinic's home screen: today's figures and the 30-day indicators.
 */
export const ReportDashboard: React.FC = () => {
  const [analytics, setAnalytics] = useState<DashboardAnalytics | null>(null);
  const [kpis, setKpis] = useState<KPIData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [currency, setCurrency] = useState('');

  useEffect(() => {
    loadDashboardData();
  }, []);

  const loadDashboardData = async () => {
    setLoading(true);
    setError('');
    try {
      const today = new Date().toISOString().split('T')[0];

      const settings = await ipcClient.getClinicSettings();
      if (settings.success && settings.data) {
        setCurrency((settings.data as any).currencySymbol || '');
      }

      const analyticsResponse = await ipcClient.getDashboardAnalytics(today);
      if (analyticsResponse.success && analyticsResponse.data) {
        setAnalytics(analyticsResponse.data);
      }

      const kpiResponse = await ipcClient.getKPIs({
        startDate: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
        endDate: today,
      });
      if (kpiResponse.success && kpiResponse.data) {
        setKpis(kpiResponse.data);
      }
    } catch (err) {
      setError('تعذر تحميل بيانات لوحة التحكم');
    } finally {
      setLoading(false);
    }
  };

  if (loading) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', p: 4 }}>
        <CircularProgress size={26} />
      </Box>
    );
  }

  if (error) {
    return <Alert severity="error">{error}</Alert>;
  }

  return (
    <Box>
      <Box sx={{ mb: 2 }}>
        <Typography sx={{ fontSize: 20, fontWeight: 700, lineHeight: 1.25 }}>لوحة التحكم</Typography>
        <Typography sx={{ fontSize: 12, color: G.textSecondary, mt: '3px' }}>
          ملخص اليوم وأرقام العيادة
        </Typography>
      </Box>

      <SectionTitle>أرقام اليوم</SectionTitle>
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: {
            xs: '1fr',
            sm: 'repeat(3, minmax(0, 1fr))',
            md: 'repeat(6, minmax(0, 1fr))',
          },
          gap: '12px',
          mb: 2.5,
        }}
      >
        <StatCard
          label="إيراد اليوم"
          value={money(analytics?.dailyRevenue, currency)}
          icon={<Payments sx={{ fontSize: 20 }} />}
        />
        <StatCard
          label="مواعيد اليوم"
          value={analytics?.appointmentCount || 0}
          note={`${analytics?.completedAppointments || 0} مكتمل`}
          icon={<CalendarToday sx={{ fontSize: 19 }} />}
          tone="info"
        />
        <StatCard
          label="علاجات معلقة"
          value={analytics?.pendingTreatments || 0}
          icon={<Assignment sx={{ fontSize: 19 }} />}
          tone="warn"
        />
        <StatCard
          label="إجمالي المرضى"
          value={analytics?.totalPatients || 0}
          icon={<People sx={{ fontSize: 20 }} />}
          span={3}
        />
        <StatCard
          label="أصناف قاربت على النفاد"
          value={analytics?.lowStockItems || 0}
          icon={<Inventory sx={{ fontSize: 19 }} />}
          tone={analytics?.lowStockItems ? 'warn' : 'brand'}
          span={3}
        />
      </Box>

      <SectionTitle>مؤشرات الأداء · آخر 30 يوم</SectionTitle>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: '12px' }}>
        <KpiCard
          label="متوسط قيمة العلاج"
          value={money(kpis?.averageTreatmentValue, currency)}
          note="لكل خطة علاج"
        />
        <KpiCard
          label="نسبة عودة المرضى"
          value={`${(kpis?.patientRetentionRate || 0).toFixed(1)}%`}
          share={kpis?.patientRetentionRate || 0}
          note="مرضى رجعوا للعيادة تاني"
        />
        <KpiCard
          label="نسبة استخدام المواعيد"
          value={`${(kpis?.appointmentUtilization || 0).toFixed(1)}%`}
          share={kpis?.appointmentUtilization || 0}
          note="المواعيد المحجوزة من المتاح"
        />
      </Box>

      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1,
          mt: 2.5,
          px: 1.5,
          py: 1.1,
          borderRadius: '11px',
          bgcolor: G.brand50,
          color: G.brand800,
          fontSize: 11.5,
        }}
      >
        <InfoOutlined sx={{ fontSize: 15 }} />
        تقارير مفصلة وتصدير للبيانات موجودين في قسم التقارير.
      </Box>
    </Box>
  );
};
