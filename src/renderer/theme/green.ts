import { createTheme } from '@mui/material/styles';

/**
 * The clinic's palette: one green scale, warm off-white paper and a deep green sidebar.
 * Every screen reads its colours from here, so the app has a single place to retheme.
 */
export const G = {
  // brand greens
  brand50: '#eaf6ee',
  brand100: '#d9efdf',
  brand200: '#a9dcbd',
  brand400: '#4ade80',
  brand500: '#22a35a',
  brand600: '#1a8a4b',
  brand700: '#157a41',
  brand800: '#0f5c31',
  brand900: '#0a3a20',

  // shell
  sidebar: '#0b2f1d',
  sidebarHover: '#0f3a24',
  sidebarActive: '#14452a',
  sidebarText: '#b9cdc0',
  sidebarMuted: '#8aa294',
  accent: '#6ee7a0',

  // surfaces
  page: '#f2f7f3',
  pageAlt: '#f8fbf8',
  card: '#ffffff',
  border: '#e2ebe4',
  borderSoft: '#eef3ef',
  borderStrong: '#cfdcd4',

  // text
  text: '#0e1f16',
  textSecondary: '#5f7166',
  textMuted: '#93a49a',

  // states
  warn: '#b45309',
  warnBg: '#fdf3e3',
  error: '#b91c1c',
  errorBg: '#fdf4f4',
  info: '#1d4ed8',
  okBg: '#e9f7ef',
} as const;

export const SHADOW_CARD = '0 1px 2px rgba(11,47,29,.05)';

export const appTheme = createTheme({
  direction: 'rtl',
  palette: {
    primary: {
      main: G.brand700,
      dark: G.brand800,
      light: G.brand500,
      contrastText: '#ffffff',
    },
    secondary: {
      main: G.brand500,
      dark: G.brand700,
      light: G.brand400,
    },
    success: { main: G.brand600, dark: G.brand800, light: G.brand200 },
    background: {
      default: G.page,
      paper: G.card,
    },
    text: {
      primary: G.text,
      secondary: G.textSecondary,
      disabled: G.textMuted,
    },
    divider: G.border,
    warning: { main: G.warn },
    error: { main: G.error },
  },
  typography: {
    fontFamily: "'Segoe UI', Tahoma, 'Noto Sans Arabic', 'DejaVu Sans', Arial, sans-serif",
    button: { textTransform: 'none', fontWeight: 600 },
  },
  shape: { borderRadius: 10 },
  components: {
    MuiButton: {
      styleOverrides: {
        root: { textTransform: 'none', fontWeight: 600, boxShadow: 'none', borderRadius: 9 },
        containedPrimary: { '&:hover': { backgroundColor: G.brand800, boxShadow: 'none' } },
        // MUI spaces icons assuming LTR; in RTL the margin has to sit on the other side.
        startIcon: { marginInlineEnd: 8, marginInlineStart: -2 },
        endIcon: { marginInlineStart: 8, marginInlineEnd: -2 },
      },
    },
    MuiPaper: {
      styleOverrides: { root: { backgroundImage: 'none' } },
    },
    MuiCard: {
      styleOverrides: {
        root: { borderRadius: 14, border: `1px solid ${G.border}`, boxShadow: SHADOW_CARD },
      },
    },
    MuiOutlinedInput: {
      styleOverrides: {
        root: {
          borderRadius: 9,
          backgroundColor: G.pageAlt,
          '& .MuiOutlinedInput-notchedOutline': { borderColor: G.border },
          '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: G.borderStrong },
          '&.Mui-focused .MuiOutlinedInput-notchedOutline': { borderColor: G.brand600, borderWidth: 1.5 },
        },
      },
    },
    MuiTableCell: {
      styleOverrides: { root: { borderColor: G.borderSoft } },
    },
    MuiChip: {
      styleOverrides: { root: { borderRadius: 8, fontWeight: 600 } },
    },
    MuiTab: {
      styleOverrides: { root: { textTransform: 'none' } },
    },
    MuiDialog: {
      styleOverrides: { paper: { borderRadius: 16, border: `1px solid ${G.border}` } },
    },
    MuiAlert: {
      styleOverrides: { root: { borderRadius: 12 } },
    },
    MuiLinearProgress: {
      styleOverrides: { root: { borderRadius: 99, height: 7, backgroundColor: G.brand50 } },
    },
    MuiTooltip: {
      styleOverrides: {
        tooltip: { backgroundColor: G.brand900, fontSize: 11.5, borderRadius: 7 },
      },
    },
  },
});
