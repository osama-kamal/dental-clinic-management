import React, { useState, useEffect } from 'react';
import {
  Box,
  Paper,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Button,
  IconButton,
  Typography,
  Chip,
  TablePagination,
  CircularProgress,
  Alert,
} from '@mui/material';
import { Add, Edit, Visibility, Search, CloudUpload, CallMerge, DeleteOutline } from '@mui/icons-material';
import { ipcClient } from '../../api/ipcClient';
import { formatArabicDate } from '../../utils/format';
import { PatientForm } from './PatientForm';
import { PatientImportDialog } from './PatientImportDialog';
import { PatientMergeDialog } from './PatientMergeDialog';
import { useAuth } from '../../context/AuthContext';
import { PatientDetail } from './PatientDetail';
import { G } from '../../theme/green';

interface Patient {
  id: string;
  fileNumber?: number;
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  phone: string;
  email?: string;
  allergies?: string | string[];
}

const hasAllergies = (a?: string | string[]): boolean =>
  Array.isArray(a) ? a.length > 0 : !!a && a.trim() !== '';

export const PatientList: React.FC = () => {
  const [patients, setPatients] = useState<Patient[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(10);
  const [showForm, setShowForm] = useState(false);
  const [showDetail, setShowDetail] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const { hasPermission } = useAuth();
  const canWrite = hasPermission('patients:delete');
  // The allergy column is clinical information the front desk is not given, so it is not shown.
  const canClinical = hasPermission('clinicalNotes:read');
  const [mergeTarget, setMergeTarget] = useState<Patient | null>(null);
  const [notice, setNotice] = useState('');

  const handleDelete = async (patient: Patient) => {
    setError('');
    setNotice('');
    if (!window.confirm(`حذف ملف ${patient.firstName} ${patient.lastName}؟`)) return;
    const res = await ipcClient.deletePatient(patient.id);
    if (!res.success) {
      setError(res.error || 'تعذر حذف المريض');
      return;
    }
    setNotice('اتحذف الملف');
    loadPatients();
  };
  const [selectedPatient, setSelectedPatient] = useState<Patient | null>(null);

  useEffect(() => {
    loadPatients();
  }, []);

  const loadPatients = async () => {
    setLoading(true);
    setError('');
    try {
      const response = await ipcClient.searchPatients({});
      if (response.success && response.data) {
        setPatients(response.data);
      } else {
        setError(response.error || 'تعذر تحميل قائمة المرضى');
      }
    } catch (err) {
      setError('تعذر الاتصال بقاعدة البيانات');
    } finally {
      setLoading(false);
    }
  };

  const handleSearch = async () => {
    if (!searchQuery.trim()) {
      loadPatients();
      return;
    }

    setLoading(true);
    setError('');
    try {
      const response = await ipcClient.searchPatients({ query: searchQuery });
      if (response.success && response.data) {
        setPatients(response.data);
      } else {
        setError(response.error || 'تعذر تنفيذ البحث');
      }
    } catch (err) {
      setError('تعذر الاتصال بقاعدة البيانات');
    } finally {
      setLoading(false);
    }
  };

  const handleAddPatient = () => {
    setSelectedPatient(null);
    setShowForm(true);
  };

  const handleEditPatient = (patient: Patient) => {
    setSelectedPatient(patient);
    setShowForm(true);
  };

  const handleViewPatient = (patient: Patient) => {
    setSelectedPatient(patient);
    setShowDetail(true);
  };

  const handleFormClose = (saved: boolean) => {
    setShowForm(false);
    setSelectedPatient(null);
    if (saved) {
      loadPatients();
    }
  };

  const handleDetailClose = () => {
    setShowDetail(false);
    setSelectedPatient(null);
    loadPatients();
  };

  const handleChangePage = (_event: unknown, newPage: number) => {
    setPage(newPage);
  };

  const handleChangeRowsPerPage = (event: React.ChangeEvent<HTMLInputElement>) => {
    setRowsPerPage(parseInt(event.target.value, 10));
    setPage(0);
  };

  if (showForm) {
    return <PatientForm patient={selectedPatient} onClose={handleFormClose} />;
  }

  if (showDetail && selectedPatient) {
    return <PatientDetail patient={selectedPatient} onClose={handleDetailClose} />;
  }

  return (
    <Box>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, flexWrap: 'wrap', mb: 1.75 }}>
        <Box>
          <Typography sx={{ fontSize: 20, fontWeight: 700, lineHeight: 1.25 }}>المرضى</Typography>
          <Typography sx={{ fontSize: 12, color: G.textSecondary, mt: '3px' }}>
            {patients.length} مريض مسجل في العيادة
          </Typography>
        </Box>
        <Box sx={{ marginInlineStart: 'auto', display: 'flex', gap: 1 }}>
          <Button
            variant="outlined"
            startIcon={<CloudUpload fontSize="small" />}
            onClick={() => setShowImport(true)}
          >
            استيراد من ملف
          </Button>
          <Button
            variant="contained"
            startIcon={<Add fontSize="small" />}
            onClick={handleAddPatient}
            sx={{ bgcolor: G.brand700, '&:hover': { bgcolor: G.brand800 } }}
          >
            مريض جديد
          </Button>
        </Box>
      </Box>

      {error && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>
          {error}
        </Alert>
      )}
      {notice && !error && (
        <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice('')}>
          {notice}
        </Alert>
      )}

      <Paper
        sx={{
          border: `1px solid ${G.border}`,
          borderRadius: '14px',
          boxShadow: '0 1px 2px rgba(15,23,42,.04)',
          p: 1.5,
          mb: 1.75,
        }}
      >
        <Box sx={{ display: 'flex', gap: 1 }}>
          <TextField
            fullWidth
            size="small"
            placeholder="ابحث بالاسم أو الهاتف أو رقم الملف..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyPress={(e) => e.key === 'Enter' && handleSearch()}
            sx={{ '& .MuiOutlinedInput-root': { bgcolor: G.pageAlt, borderRadius: '9px' } }}
          />
          <Button
            variant="contained"
            startIcon={<Search fontSize="small" />}
            onClick={handleSearch}
            sx={{ bgcolor: G.brand700, '&:hover': { bgcolor: G.brand800 }, px: 2 }}
          >
            بحث
          </Button>
        </Box>
      </Paper>

      {loading ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', p: 4 }}>
          <CircularProgress size={26} />
        </Box>
      ) : (
        <Paper sx={{ border: `1px solid ${G.border}`, borderRadius: '14px', boxShadow: '0 1px 2px rgba(15,23,42,.04)', overflow: 'hidden' }}>
          <TableContainer>
            <Table sx={{ '& .MuiTableCell-root': { px: 2, py: 1.1, fontSize: 12.5 } }}>
              <TableHead>
                <TableRow sx={{ '& th': { color: G.textSecondary, fontWeight: 600, fontSize: 11.5, borderBottom: `1px solid ${G.border}` } }}>
                  <TableCell>رقم الملف</TableCell>
                  <TableCell>الاسم</TableCell>
                  <TableCell>تاريخ الميلاد</TableCell>
                  <TableCell>الهاتف</TableCell>
                  <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>البريد الإلكتروني</TableCell>
                  {canClinical && (
                    <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>الحساسية</TableCell>
                  )}
                  <TableCell align="left">إجراءات</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {patients
                  .slice(page * rowsPerPage, page * rowsPerPage + rowsPerPage)
                  .map((patient) => (
                    <TableRow key={patient.id} hover>
                      <TableCell sx={{ color: G.textSecondary, fontVariantNumeric: 'tabular-nums' }}>
                        {patient.fileNumber ?? '—'}
                      </TableCell>
                      <TableCell sx={{ fontWeight: 600 }}>
                        {patient.firstName} {patient.lastName}
                      </TableCell>
                      <TableCell>{formatArabicDate(patient.dateOfBirth)}</TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }} dir="ltr">
                        {patient.phone}
                      </TableCell>
                      <TableCell sx={{ color: patient.email ? 'inherit' : G.textMuted, display: { xs: 'none', md: 'table-cell' } }}>
                        {patient.email || 'غير مسجل'}
                      </TableCell>
                      {canClinical && (
                        <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                          {hasAllergies(patient.allergies) ? (
                            <Chip label="لديه حساسية" color="warning" size="small" />
                          ) : (
                            <Typography component="span" sx={{ color: G.textMuted, fontSize: 12.5 }}>
                              لا يوجد
                            </Typography>
                          )}
                        </TableCell>
                      )}
                      <TableCell align="left">
                        <IconButton size="small" onClick={() => handleViewPatient(patient)} title="فتح ملف المريض">
                          <Visibility fontSize="small" />
                        </IconButton>
                        <IconButton size="small" onClick={() => handleEditPatient(patient)} title="تعديل بيانات المريض">
                          <Edit fontSize="small" />
                        </IconButton>
                        {canWrite && (
                          <>
                            <IconButton size="small" onClick={() => setMergeTarget(patient)} title="دمج كملف مكرر">
                              <CallMerge fontSize="small" />
                            </IconButton>
                            <IconButton size="small" onClick={() => handleDelete(patient)} title="حذف الملف">
                              <DeleteOutline fontSize="small" />
                            </IconButton>
                          </>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                {patients.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={canClinical ? 7 : 6} align="center" sx={{ py: 4 }}>
                      <Typography sx={{ color: G.textMuted, fontSize: 13 }}>لا يوجد مرضى مطابقون للبحث</Typography>
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
          <TablePagination
            rowsPerPageOptions={[10, 25, 50, 100]}
            component="div"
            count={patients.length}
            rowsPerPage={rowsPerPage}
            page={page}
            onPageChange={handleChangePage}
            onRowsPerPageChange={handleChangeRowsPerPage}
            labelRowsPerPage="عدد الصفوف في الصفحة"
            labelDisplayedRows={({ from, to, count }) => `${from}–${to} من ${count}`}
            sx={{ borderTop: `1px solid ${G.border}`, '& .MuiTablePagination-toolbar': { minHeight: 46 } }}
          />
        </Paper>
      )}

      <PatientMergeDialog
        duplicate={mergeTarget}
        patients={patients}
        onClose={(changed) => {
          setMergeTarget(null);
          if (changed) loadPatients();
        }}
      />

      <PatientImportDialog
        open={showImport}
        onClose={(imported) => {
          setShowImport(false);
          if (imported) loadPatients();
        }}
      />
    </Box>
  );
};
