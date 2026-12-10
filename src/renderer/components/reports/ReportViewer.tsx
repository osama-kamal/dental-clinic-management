import React from 'react';
import {
  Box,
  Paper,
  Typography,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Chip,
  Divider,
  Grid,
} from '@mui/material';

type ReportType = 'daily-appointments' | 'revenue' | 'visit-history' | 'inventory';

interface ReportViewerProps {
  report: any;
  reportType: ReportType;
}

/**
 * Report Viewer Component
 * Display generated reports
 * Add export to PDF and CSV buttons
 * Requirements: 7.6
 */
export const ReportViewer: React.FC<ReportViewerProps> = ({ report, reportType }) => {
  if (!report) {
    return (
      <Paper sx={{ p: 3 }}>
        <Typography color="text.secondary" align="center">
          لا يوجد تقرير لعرضه. أنشئ تقريراً ليظهر هنا.
        </Typography>
      </Paper>
    );
  }

  const renderDailyAppointmentsReport = () => {
    return (
      <Box>
        <Typography variant="h6" gutterBottom>
          Daily Appointments Report - {new Date(report.date).toLocaleDateString()}
        </Typography>
        <Grid container spacing={2} sx={{ mb: 3 }}>
          <Grid item xs={12} sm={3}>
            <Paper sx={{ p: 2, textAlign: 'center' }}>
              <Typography variant="body2" color="text.secondary">الإجمالي</Typography>
              <Typography variant="h4">{report.total || 0}</Typography>
            </Paper>
          </Grid>
          <Grid item xs={12} sm={3}>
            <Paper sx={{ p: 2, textAlign: 'center', bgcolor: 'success.light' }}>
              <Typography variant="body2">Completed</Typography>
              <Typography variant="h4">{report.completed || 0}</Typography>
            </Paper>
          </Grid>
          <Grid item xs={12} sm={3}>
            <Paper sx={{ p: 2, textAlign: 'center', bgcolor: 'info.light' }}>
              <Typography variant="body2">Scheduled</Typography>
              <Typography variant="h4">{report.scheduled || 0}</Typography>
            </Paper>
          </Grid>
          <Grid item xs={12} sm={3}>
            <Paper sx={{ p: 2, textAlign: 'center', bgcolor: 'error.light' }}>
              <Typography variant="body2">Cancelled</Typography>
              <Typography variant="h4">{report.cancelled || 0}</Typography>
            </Paper>
          </Grid>
        </Grid>

        {report.appointments && report.appointments.length > 0 && (
          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>الوقت</TableCell>
                  <TableCell>المريض</TableCell>
                  <TableCell>الطبيب</TableCell>
                  <TableCell>النوع</TableCell>
                  <TableCell>Status</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {report.appointments.map((apt: any, index: number) => (
                  <TableRow key={index}>
                    <TableCell>{new Date(apt.startTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</TableCell>
                    <TableCell>{apt.patientName}</TableCell>
                    <TableCell>{apt.dentistName}</TableCell>
                    <TableCell>{apt.appointmentType}</TableCell>
                    <TableCell>
                      <Chip label={apt.status} size="small" />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </Box>
    );
  };

  const renderRevenueReport = () => {
    return (
      <Box>
        <Typography variant="h6" gutterBottom>
          تقرير الإيرادات
        </Typography>
        <Typography variant="body2" color="text.secondary" gutterBottom>
          {new Date(report.dateRange?.start ?? report.startDate).toLocaleDateString()} - {new Date(report.dateRange?.end ?? report.endDate).toLocaleDateString()}
        </Typography>

        <Paper sx={{ p: 3, mb: 3, bgcolor: 'primary.light' }}>
          <Typography variant="body2">إجمالي الإيراد</Typography>
          <Typography variant="h3" color="primary.contrastText">
            ${report.totalRevenue?.toFixed(2) || '0.00'}
          </Typography>
        </Paper>

        {report.groups && report.groups.length > 0 && (
          <TableContainer>
            <Table>
              <TableHead>
                <TableRow>
                  <TableCell>{report.groupBy && report.groupBy !== 'none' ? report.groupBy : 'Group'}</TableCell>
                  <TableCell align="right">الإيراد</TableCell>
                  <TableCell align="right">الفواتير</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {report.groups.map((item: any, index: number) => (
                  <TableRow key={index}>
                    <TableCell>{item.groupName}</TableCell>
                    <TableCell align="right">${item.revenue?.toFixed(2) || '0.00'}</TableCell>
                    <TableCell align="right">{item.invoiceCount || 0}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </Box>
    );
  };

  const renderVisitHistoryReport = () => {
    return (
      <Box>
        <Typography variant="h6" gutterBottom>
          سجل زيارات المريض
        </Typography>
        <Typography variant="body2" color="text.secondary" gutterBottom>
          Patient: {report.patientName}
        </Typography>

        {report.visits && report.visits.length > 0 ? (
          <TableContainer>
            <Table>
              <TableHead>
                <TableRow>
                  <TableCell>التاريخ</TableCell>
                  <TableCell>النوع</TableCell>
                  <TableCell>الطبيب</TableCell>
                  <TableCell>العلاج</TableCell>
                  <TableCell>Status</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {report.visits.map((visit: any, index: number) => (
                  <TableRow key={index}>
                    <TableCell>{new Date(visit.date).toLocaleDateString()}</TableCell>
                    <TableCell>{visit.appointmentType}</TableCell>
                    <TableCell>{visit.dentistName}</TableCell>
                    <TableCell>{Array.isArray(visit.treatments) && visit.treatments.length > 0 ? visit.treatments.join(', ') : '-'}</TableCell>
                    <TableCell>
                      <Chip label={visit.status} size="small" />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        ) : (
          <Typography color="text.secondary">لا يوجد سجل زيارات</Typography>
        )}
      </Box>
    );
  };

  const renderInventoryReport = () => {
    return (
      <Box>
        <Typography variant="h6" gutterBottom>
          تقرير المخزون
        </Typography>

        {report.items && (
          <Grid container spacing={2} sx={{ mb: 3 }}>
            <Grid item xs={12} sm={4}>
              <Paper sx={{ p: 2, textAlign: 'center' }}>
                <Typography variant="body2" color="text.secondary">عدد الأصناف</Typography>
                <Typography variant="h4">{report.items.length}</Typography>
              </Paper>
            </Grid>
            <Grid item xs={12} sm={4}>
              <Paper sx={{ p: 2, textAlign: 'center', bgcolor: 'warning.light' }}>
                <Typography variant="body2">مخزون منخفض</Typography>
                <Typography variant="h4">{report.lowStockCount || 0}</Typography>
              </Paper>
            </Grid>
            <Grid item xs={12} sm={4}>
              <Paper sx={{ p: 2, textAlign: 'center', bgcolor: 'success.light' }}>
                <Typography variant="body2">القيمة الإجمالية</Typography>
                <Typography variant="h4">${report.totalValue?.toFixed(2) || '0.00'}</Typography>
              </Paper>
            </Grid>
          </Grid>
        )}

        {report.items && report.items.length > 0 && (
          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>اسم الصنف</TableCell>
                  <TableCell>التصنيف</TableCell>
                  <TableCell align="right">الكمية</TableCell>
                  <TableCell align="right">سعر الوحدة</TableCell>
                  <TableCell align="right">القيمة الإجمالية</TableCell>
                  <TableCell>Status</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {report.items.map((item: any, index: number) => (
                  <TableRow key={index}>
                    <TableCell>{item.name}</TableCell>
                    <TableCell>{item.category}</TableCell>
                    <TableCell align="right">{item.currentQuantity}</TableCell>
                    <TableCell align="right">${item.unitCost?.toFixed(2)}</TableCell>
                    <TableCell align="right">${item.totalValue?.toFixed(2)}</TableCell>
                    <TableCell>
                      <Chip 
                        label={item.isLowStock ? 'مخزون منخفض' : 'متوفر'} 
                        size="small" 
                        color={item.isLowStock ? 'warning' : 'success'}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </Box>
    );
  };

  const renderReport = () => {
    switch (reportType) {
      case 'daily-appointments':
        return renderDailyAppointmentsReport();
      case 'revenue':
        return renderRevenueReport();
      case 'visit-history':
        return renderVisitHistoryReport();
      case 'inventory':
        return renderInventoryReport();
      default:
        return <Typography>نوع تقرير غير معروف</Typography>;
    }
  };

  return (
    <Paper sx={{ p: 3, mt: 3 }}>
      {renderReport()}
    </Paper>
  );
};
