import React, { useEffect, useState } from 'react';
import { Box, Typography, IconButton, Tooltip, useMediaQuery, Menu, MenuItem } from '@mui/material';
import {
  Dashboard,
  People,
  CalendarMonth,
  MedicalServices,
  Receipt,
  Inventory,
  Assessment,
  NotificationsActive,
  Logout,
  Menu as MenuIcon,
  Settings,
  Key,
  MoreVert,
} from '@mui/icons-material';
import { useAuth } from '../../context/AuthContext';
import { ipcClient } from '../../api/ipcClient';
import { G } from '../../theme/green';
import { ChangePasswordDialog } from '../settings/ChangePasswordDialog';
import { BackupReminderBanner, BackupStatusChip } from '../settings/BackupReminder';

const SIDEBAR_WIDTH = 220;

const ROLE_LABEL: Record<string, string> = {
  Administrator: 'مدير النظام',
  Dentist: 'طبيب أسنان',
  Receptionist: 'موظف استقبال',
};

interface AppShellProps {
  children: React.ReactNode;
  currentPage: string;
  onNavigate: (page: string) => void;
}

/**
 * Arabic-first shell: right-hand sidebar (RTL start edge), white top bar with the
 * current section, and the page content underneath.
 *
 * Under 900px the sidebar becomes an off-canvas drawer opened from the top bar, so the
 * same build works on a phone.
 */
export const AppShell: React.FC<AppShellProps> = ({ children, currentPage, onNavigate }) => {
  const { user, logout, hasPermission } = useAuth();
  const isMobile = useMediaQuery('(max-width:899px)');
  const [navOpen, setNavOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [userMenuAnchor, setUserMenuAnchor] = useState<HTMLElement | null>(null);
  const [clinicName, setClinicName] = useState('عيادة الأسنان');

  useEffect(() => {
    ipcClient.getClinicSettings().then((res) => {
      if (res.success && (res.data as any)?.name) setClinicName((res.data as any).name);
    });
  }, []);

  useEffect(() => {
    if (!isMobile) setNavOpen(false);
  }, [isMobile]);

  const navigationItems = [
    { id: 'dashboard', label: 'لوحة التحكم', icon: <Dashboard fontSize="small" />, permission: null },
    { id: 'patients', label: 'المرضى', icon: <People fontSize="small" />, permission: 'patients:read' },
    { id: 'appointments', label: 'المواعيد', icon: <CalendarMonth fontSize="small" />, permission: 'appointments:read' },
    { id: 'treatments', label: 'العلاجات', icon: <MedicalServices fontSize="small" />, permission: 'treatments:read' },
    { id: 'followups', label: 'المتابعة', icon: <NotificationsActive fontSize="small" />, permission: 'appointments:read' },
    { id: 'inventory', label: 'المخزون', icon: <Inventory fontSize="small" />, permission: null, roles: ['Administrator'] },
    { id: 'billing', label: 'الفواتير', icon: <Receipt fontSize="small" />, permission: 'billing:read' },
    // Analytics cover revenue and clinical activity, so they are not part of the front desk's job.
    { id: 'reports', label: 'التقارير', icon: <Assessment fontSize="small" />, permission: null, roles: ['Administrator', 'Dentist'] },
    { id: 'settings', label: 'الإعدادات', icon: <Settings fontSize="small" />, permission: null, roles: ['Administrator', 'Dentist'] },
  ];

  const visibleItems = navigationItems.filter(
    (item: any) =>
      (!item.permission || hasPermission(item.permission)) &&
      (!item.roles || item.roles.includes(user?.role || ''))
  );
  const current = navigationItems.find((item) => item.id === currentPage);
  const demo = (window as any).__DEMO__ as { username: string; password: string } | undefined;
  const fullName = `${user?.firstName || ''} ${user?.lastName || ''}`.trim();
  const initials = `${user?.firstName?.[0] || ''} ${user?.lastName?.[0] || ''}`.trim();
  const today = new Date().toLocaleDateString('ar-EG', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  const go = (page: string) => {
    onNavigate(page);
    setNavOpen(false);
  };

  return (
    <>
    <Box sx={{ display: 'flex', height: '100vh', bgcolor: G.page, overflow: 'hidden' }}>
      {isMobile && navOpen && (
        <Box
          onClick={() => setNavOpen(false)}
          sx={{ position: 'fixed', inset: 0, bgcolor: 'rgba(4,24,14,.45)', zIndex: 1299 }}
        />
      )}

      <Box
        component="aside"
        sx={{
          width: SIDEBAR_WIDTH,
          bgcolor: G.sidebar,
          color: G.sidebarText,
          display: 'flex',
          flexDirection: 'column',
          p: '16px 12px',
          ...(isMobile
            ? {
                position: 'fixed',
                top: 0,
                bottom: 0,
                right: 0,
                zIndex: 1300,
                transform: navOpen ? 'translateX(0)' : 'translateX(100%)',
                transition: 'transform .22s ease',
                boxShadow: navOpen ? '-18px 0 40px rgba(4,24,14,.32)' : 'none',
              }
            : { flex: `0 0 ${SIDEBAR_WIDTH}px` }),
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, px: 1, pt: 0.75, pb: 2.25 }}>
          <Box
            sx={{
              width: 34,
              height: 34,
              borderRadius: '10px',
              background: `linear-gradient(140deg,${G.brand400},${G.brand700})`,
              display: 'grid',
              placeItems: 'center',
              flex: '0 0 auto',
            }}
          >
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="1.9">
              <path d="M7 3.5c2 0 2.6 1.2 5 1.2s3-1.2 5-1.2c2.2 0 3.4 2 3 4.6-.3 2.2-1.4 3-1.8 5.6-.4 2.4-.7 6.3-2.3 6.3-1.4 0-1.5-4.4-3.9-4.4s-2.5 4.4-3.9 4.4c-1.6 0-1.9-3.9-2.3-6.3C5.4 11.1 4.3 10.3 4 8.1 3.6 5.5 4.8 3.5 7 3.5Z" />
            </svg>
          </Box>
          <Box>
            <Typography sx={{ color: '#fff', fontSize: 15, fontWeight: 700, lineHeight: 1.2 }}>
              {clinicName}
            </Typography>
            <Typography sx={{ fontSize: 11, color: G.sidebarMuted }}>نظام إدارة العيادة</Typography>
          </Box>
        </Box>

        <Box component="nav" sx={{ display: 'flex', flexDirection: 'column', gap: '2px', mt: 0.5 }}>
          {visibleItems.map((item) => {
            const active = currentPage === item.id;
            return (
              <Box
                key={item.id}
                component="button"
                type="button"
                onClick={() => go(item.id)}
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 1.25,
                  px: 1.25,
                  py: 1.1,
                  border: 0,
                  width: '100%',
                  textAlign: 'start',
                  borderRadius: '9px',
                  cursor: 'pointer',
                  font: 'inherit',
                  fontSize: 13.5,
                  fontWeight: 500,
                  color: active ? '#fff' : G.sidebarText,
                  bgcolor: active ? G.sidebarActive : 'transparent',
                  boxShadow: active ? `inset -3px 0 0 ${G.brand400}` : 'none',
                  '& svg': { opacity: active ? 1 : 0.85, color: active ? G.accent : 'inherit' },
                  '&:hover': { bgcolor: active ? G.sidebarActive : G.sidebarHover, color: '#fff' },
                }}
              >
                {item.icon}
                <span>{item.label}</span>
              </Box>
            );
          })}
        </Box>

        <Box sx={{ flex: 1 }} />

        {demo && (
          <Box sx={{ mb: 1, p: 1.1, borderRadius: '10px', bgcolor: 'rgba(255,255,255,0.06)' }}>
            <Typography sx={{ fontSize: 10.5, color: G.sidebarMuted, lineHeight: 1.5 }}>
              نسخة تجريبية ببيانات وهمية. كل ما تكتبه محفوظ في متصفحك لوحده.
            </Typography>
            <Box
              component="button"
              onClick={() => { void (window as any).__DEMO_RESET__?.(); }}
              sx={{
                mt: 0.75,
                p: 0,
                border: 0,
                background: 'none',
                color: G.accent,
                font: 'inherit',
                fontSize: 10.5,
                cursor: 'pointer',
                textDecoration: 'underline',
              }}
            >
              إعادة ضبط البيانات التجريبية
            </Box>
          </Box>
        )}

        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 1.1,
            p: 1.1,
            borderRadius: '10px',
            bgcolor: G.sidebarHover,
          }}
        >
          <Box
            sx={{
              width: 30,
              height: 30,
              borderRadius: '50%',
              bgcolor: G.sidebarActive,
              color: G.accent,
              display: 'grid',
              placeItems: 'center',
              fontSize: 12,
              fontWeight: 700,
              flex: '0 0 auto',
            }}
          >
            {initials}
          </Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography sx={{ color: '#fff', fontSize: 12.5, lineHeight: 1.3 }} noWrap>
              {fullName}
            </Typography>
            <Typography sx={{ fontSize: 10.5, color: G.sidebarMuted }}>
              {ROLE_LABEL[user?.role || ''] || user?.role}
            </Typography>
          </Box>
          <Tooltip title="حسابي">
            <IconButton
              size="small"
              onClick={(event) => setUserMenuAnchor(event.currentTarget)}
              sx={{ color: G.sidebarMuted, ms: 'auto' }}
              aria-label="حسابي"
            >
              <MoreVert fontSize="small" />
            </IconButton>
          </Tooltip>
          <Menu
            anchorEl={userMenuAnchor}
            open={!!userMenuAnchor}
            onClose={() => setUserMenuAnchor(null)}
            anchorOrigin={{ vertical: 'top', horizontal: 'right' }}
            transformOrigin={{ vertical: 'bottom', horizontal: 'right' }}
          >
            <MenuItem
              onClick={() => {
                setUserMenuAnchor(null);
                setPasswordOpen(true);
              }}
            >
              تغيير كلمة السر
            </MenuItem>
            <MenuItem
              onClick={() => {
                setUserMenuAnchor(null);
                void logout();
              }}
            >
              تسجيل الخروج
            </MenuItem>
          </Menu>
        </Box>
      </Box>

      <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
        <Box
          component="header"
          sx={{
            height: 56,
            flex: '0 0 56px',
            bgcolor: '#fff',
            borderBottom: `1px solid ${G.border}`,
            display: 'flex',
            alignItems: 'center',
            gap: { xs: 1, md: 1.75 },
            px: { xs: 1.5, md: 2.5 },
          }}
        >
          {isMobile && (
            <IconButton
              size="small"
              onClick={() => setNavOpen(true)}
              aria-label="القائمة"
              sx={{ color: G.text, ms: -0.5 }}
            >
              <MenuIcon fontSize="small" />
            </IconButton>
          )}
          <Typography sx={{ fontSize: 13.5, fontWeight: 700 }}>{current?.label || 'لوحة التحكم'}</Typography>
          <Box sx={{ marginInlineStart: 'auto', display: 'flex', alignItems: 'center', gap: 1 }}>
            <BackupStatusChip refreshKey={currentPage} />
          </Box>
          <Box
            sx={{
              fontSize: 12,
              color: G.textSecondary,
              bgcolor: G.pageAlt,
              border: `1px solid ${G.border}`,
              px: 1.4,
              py: 0.75,
              borderRadius: '8px',
              display: { xs: 'none', sm: 'block' },
              whiteSpace: 'nowrap',
            }}
          >
            {today}
          </Box>
        </Box>

        <Box component="main" sx={{ flex: 1, minHeight: 0, overflow: 'auto', p: { xs: '12px 12px 20px', md: '16px 20px' } }}>
          {!demo && (
            <BackupReminderBanner
              refreshKey={currentPage}
              canOpenSettings={user?.role === 'Administrator' || user?.role === 'Dentist'}
              onOpenSettings={() => onNavigate('settings')}
            />
          )}
          {children}
        </Box>
      </Box>
    </Box>

      {user && (
        <ChangePasswordDialog
          open={passwordOpen}
          userId={user.id}
          onClose={() => setPasswordOpen(false)}
        />
      )}
    </>
  );
};

