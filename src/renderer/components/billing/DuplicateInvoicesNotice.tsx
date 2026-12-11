import React, { useEffect, useState } from 'react';
import { Alert, Box, Typography } from '@mui/material';
import { ipcClient } from '../../api/ipcClient';

/**
 * Only appears when the database already held two invoices billing the same treatment. Nothing is
 * changed here: the administrator sees which invoices they are and settles them.
 */
export const DuplicateInvoicesNotice: React.FC = () => {
  const [rows, setRows] = useState<any[]>([]);

  useEffect(() => {
    (async () => {
      const res = await ipcClient.duplicateTreatmentLinks();
      if (res.success) setRows(Array.isArray(res.data) ? res.data : []);
    })();
  }, []);

  if (rows.length === 0) return null;

  const grouped = rows.reduce<Record<string, any[]>>((acc, row) => {
    (acc[row.treatmentId] = acc[row.treatmentId] || []).push(row);
    return acc;
  }, {});

  return (
    <Alert severity="warning" sx={{ borderRadius: '12px', mb: '14px' }}>
      <Typography sx={{ fontSize: 13, fontWeight: 700, mb: 0.5 }}>
        علاجات مسجلة على أكثر من فاتورة ({Object.keys(grouped).length})
      </Typography>
      <Typography sx={{ fontSize: 12, mb: 1 }}>
        دي فواتير قديمة اتحفظت قبل قاعدة «العلاج على فاتورة واحدة». مفيش حاجة اتغيرت، راجعها وقرر.
      </Typography>
      {Object.entries(grouped).map(([treatmentId, list]) => (
        <Box key={treatmentId} sx={{ fontSize: 12, mb: 0.5 }}>
          {list[0].description}
          {list[0].toothNumber ? ` (سن ${list[0].toothNumber})` : ''}:{' '}
          {list.map((r) => `${r.invoiceNumber} ${r.totalPrice} (${r.invoiceStatus})`).join(' · ')}
        </Box>
      ))}
    </Alert>
  );
};
