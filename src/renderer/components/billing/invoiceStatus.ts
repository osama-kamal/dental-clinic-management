/**
 * Arabic labels for invoice statuses.
 *
 * The stored values stay English (Paid, Partially Paid, Unpaid) because the services and the
 * database use them; only what a person reads is translated.
 */
export const INVOICE_STATUS_LABEL: Record<string, string> = {
  Paid: 'مدفوعة',
  'Partially Paid': 'مدفوعة جزئياً',
  Partial: 'مدفوعة جزئياً',
  Unpaid: 'غير مدفوعة',
  Cancelled: 'ملغي',
};

export const invoiceStatusLabel = (status?: string): string =>
  (status && INVOICE_STATUS_LABEL[status]) || status || '';
