import React, { useState } from 'react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import CssBaseline from '@mui/material/CssBaseline';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LoginScreen } from './components/auth/LoginScreen';
import { AppShell } from './components/layout/AppShell';
import { PatientList } from './components/patients/PatientList';
import { AppointmentCalendar } from './components/appointments/AppointmentCalendar';
import { AppointmentForm } from './components/appointments/AppointmentForm';
import { TreatmentList } from './components/treatments/TreatmentList';
import { ToothChartExample } from './components/treatments/ToothChartExample';
import { InvoiceList } from './components/billing/InvoiceList';
import { InvoiceForm } from './components/billing/InvoiceForm';
import { InvoicePreview } from './components/billing/InvoicePreview';
import { PaymentForm } from './components/billing/PaymentForm';
import { InventoryList } from './components/inventory/InventoryList';
import { InventoryForm } from './components/inventory/InventoryForm';
import { StockAdjustmentForm } from './components/inventory/StockAdjustmentForm';
import { InventoryTransactionHistory } from './components/inventory/InventoryTransactionHistory';
import { ReportDashboard } from './components/reports/ReportDashboard';
import { ReportGenerator } from './components/reports/ReportGenerator';
import { ReportViewer } from './components/reports/ReportViewer';
import { Box, Typography } from '@mui/material';

const theme = createTheme({
  direction: 'rtl',
  palette: {
    primary: {
      main: '#0f766e',
      dark: '#0b5f58',
      light: '#14b8a6',
    },
    secondary: {
      main: '#14b8a6',
    },
    background: {
      default: '#f5f7fa',
      paper: '#ffffff',
    },
    text: {
      primary: '#0f172a',
      secondary: '#64748b',
    },
    divider: '#e6eaf0',
    warning: { main: '#b45309' },
    error: { main: '#b91c1c' },
  },
  typography: {
    fontFamily:
      "'Segoe UI', Tahoma, 'Noto Sans Arabic', 'DejaVu Sans', Arial, sans-serif",
    button: { textTransform: 'none', fontWeight: 600 },
  },
  shape: { borderRadius: 10 },
  components: {
    MuiButton: {
      styleOverrides: {
        root: { textTransform: 'none', fontWeight: 600, boxShadow: 'none' },
      },
    },
    MuiPaper: {
      styleOverrides: { root: { backgroundImage: 'none' } },
    },
    MuiTab: {
      styleOverrides: { root: { textTransform: 'none' } },
    },
  },
});

// Placeholder components for other modules
const Dashboard = () => <ReportDashboard />;

const Appointments = () => {
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  if (formOpen) {
    return (
      <AppointmentForm
        appointment={editing}
        onClose={(saved) => {
          setFormOpen(false);
          setEditing(null);
          if (saved) setRefreshKey((k) => k + 1);
        }}
      />
    );
  }

  return (
    <AppointmentCalendar
      key={refreshKey}
      onAddAppointment={() => {
        setEditing(null);
        setFormOpen(true);
      }}
      onAppointmentClick={(apt) => {
        setEditing(apt);
        setFormOpen(true);
      }}
    />
  );
};

const Treatments = () => <ToothChartExample />;

const Billing = () => {
  const [showInvoiceForm, setShowInvoiceForm] = useState(false);
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(null);
  const [showInvoicePreview, setShowInvoicePreview] = useState(false);
  const [selectedInvoiceForPayment, setSelectedInvoiceForPayment] = useState<any>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const handleAddInvoice = () => {
    setShowInvoiceForm(true);
  };

  const handleCloseInvoiceForm = (saved: boolean) => {
    setShowInvoiceForm(false);
    if (saved) {
      setRefreshKey((k) => k + 1);
    }
  };

  const handleViewInvoice = (invoice: any) => {
    setSelectedInvoiceId(invoice.id);
    setShowInvoicePreview(true);
  };

  const handleCloseInvoicePreview = () => {
    setShowInvoicePreview(false);
    setSelectedInvoiceId(null);
  };

  const handleRecordPayment = (invoice: any) => {
    setSelectedInvoiceForPayment(invoice);
  };

  const handleClosePaymentForm = (updated: boolean) => {
    setSelectedInvoiceForPayment(null);
    if (updated) {
      setRefreshKey((k) => k + 1);
    }
  };

  if (showInvoiceForm) {
    return <InvoiceForm onClose={handleCloseInvoiceForm} />;
  }

  return (
    <>
      <InvoiceList
        key={refreshKey}
        onAddInvoice={handleAddInvoice}
        onViewInvoice={handleViewInvoice}
        onRecordPayment={handleRecordPayment}
      />
      <InvoicePreview
        invoiceId={selectedInvoiceId}
        open={showInvoicePreview}
        onClose={handleCloseInvoicePreview}
      />
      <PaymentForm
        invoice={selectedInvoiceForPayment}
        open={!!selectedInvoiceForPayment}
        onClose={handleClosePaymentForm}
      />
    </>
  );
};

const Inventory = () => {
  const [selectedItem, setSelectedItem] = useState<any>(null);
  const [showItemForm, setShowItemForm] = useState(false);
  const [showAdjustmentForm, setShowAdjustmentForm] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [itemForHistory, setItemForHistory] = useState<any>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const handleAddItem = () => {
    setSelectedItem(null);
    setShowItemForm(true);
  };

  const handleEditItem = (item: any) => {
    setSelectedItem(item);
    setShowItemForm(true);
  };

  const handleCloseItemForm = (saved: boolean) => {
    setShowItemForm(false);
    setSelectedItem(null);
    if (saved) {
      setRefreshKey((k) => k + 1);
    }
  };

  const handleAdjustStock = (item: any) => {
    setSelectedItem(item);
    setShowAdjustmentForm(true);
  };

  const handleCloseAdjustmentForm = (updated: boolean) => {
    setShowAdjustmentForm(false);
    setSelectedItem(null);
    if (updated) {
      setRefreshKey((k) => k + 1);
    }
  };

  const handleViewHistory = (item: any) => {
    setItemForHistory(item);
    setShowHistory(true);
  };

  const handleCloseHistory = () => {
    setShowHistory(false);
    setItemForHistory(null);
  };

  return (
    <>
      <InventoryList
        key={refreshKey}
        onAddItem={handleAddItem}
        onEditItem={handleEditItem}
        onAdjustStock={handleAdjustStock}
        onViewHistory={handleViewHistory}
      />
      <InventoryForm
        item={selectedItem}
        open={showItemForm}
        onClose={handleCloseItemForm}
      />
      <StockAdjustmentForm
        item={selectedItem}
        open={showAdjustmentForm}
        onClose={handleCloseAdjustmentForm}
      />
      <InventoryTransactionHistory
        item={itemForHistory}
        open={showHistory}
        onClose={handleCloseHistory}
      />
    </>
  );
};

const Reports = () => {
  const [generatedReport, setGeneratedReport] = useState<any>(null);
  const [reportType, setReportType] = useState<any>(null);

  const handleReportGenerated = (report: any, type: any) => {
    setGeneratedReport(report);
    setReportType(type);
  };

  return (
    <Box>
      <ReportGenerator onReportGenerated={handleReportGenerated} />
      {generatedReport && reportType && (
        <ReportViewer report={generatedReport} reportType={reportType} />
      )}
    </Box>
  );
};

function AppContent() {
  const { isAuthenticated, isLoading } = useAuth();
  const [currentPage, setCurrentPage] = useState('dashboard');

  if (isLoading) {
    return null;
  }

  if (!isAuthenticated) {
    return <LoginScreen />;
  }

  const renderPage = () => {
    switch (currentPage) {
      case 'dashboard':
        return <Dashboard />;
      case 'patients':
        return <PatientList />;
      case 'appointments':
        return <Appointments />;
      case 'treatments':
        return <Treatments />;
      case 'billing':
        return <Billing />;
      case 'inventory':
        return <Inventory />;
      case 'reports':
        return <Reports />;
      default:
        return <Dashboard />;
    }
  };

  return (
    <AppShell currentPage={currentPage} onNavigate={setCurrentPage}>
      {renderPage()}
    </AppShell>
  );
}

function App() {
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <AuthProvider>
        <AppContent />
      </AuthProvider>
    </ThemeProvider>
  );
}

export default App;
