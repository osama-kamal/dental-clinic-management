import fs from 'fs';
import os from 'os';
import path from 'path';
import { BrowserWindow } from 'electron';
import { DatabaseManager } from '../../database/DatabaseManager';
import { BillingService } from './BillingService';
import { ClinicSettingsService } from './ClinicSettingsService';
import { logger } from '../utils/logger';

const STATUS_LABEL: Record<string, string> = {
  Unpaid: 'غير مدفوعة',
  Partial: 'مدفوعة جزئياً',
  Paid: 'مدفوعة',
  Cancelled: 'ملغاة',
};

const escapeHtml = (value: unknown): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/**
 * The receipt as a PDF.
 *
 * It is drawn by Chromium, not by PDFKit: Chromium shapes and orders Arabic correctly and uses
 * the same font the screen uses, so the PDF is the same document the clinic prints. PDFKit stays
 * behind it as a fallback for the case where no window can be opened.
 */
export class InvoicePrintService {
  constructor(private db: DatabaseManager, private billing: BillingService) {}

  /** The receipt as one A4 page of HTML. */
  buildHtml(invoiceId: string): string {
    const invoice: any = this.billing.getInvoice(invoiceId);
    if (!invoice) throw new Error('Invoice not found');

    const patient = this.db.executeQueryOne<any>('SELECT * FROM patients WHERE id = ?', [invoice.patientId]);
    const settings = new ClinicSettingsService(this.db).getSettings();
    const money = (amount: number) => `${Number(amount || 0).toFixed(2)} ${settings.currencySymbol}`;
    const date = new Date(invoice.createdAt);
    const printedDate = `${String(date.getDate()).padStart(2, '0')}/${String(date.getMonth() + 1).padStart(2, '0')}/${date.getFullYear()}`;

    const rows = (invoice.items || [])
      .map(
        (item: any) => `<tr>
          <td>${escapeHtml(item.description)}</td>
          <td class="num">${escapeHtml(item.quantity)}</td>
          <td class="num">${money(item.unitPrice)}</td>
          <td class="num">${money(item.totalPrice ?? item.unitPrice * item.quantity)}</td>
        </tr>`
      )
      .join('');

    const logo = settings.logoData
      ? `<img class="logo" alt="" src="data:${settings.logoType || 'image/png'};base64,${settings.logoData}" />`
      : '';

    return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<style>
  @page { size: A4; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: 'Segoe UI', Tahoma, 'Noto Naskh Arabic', Arial, sans-serif; color: #111; font-size: 13px; }
  .sheet { padding: 6mm 2mm; }
  .top { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; border-bottom: 1px solid #ccc; padding-bottom: 12px; }
  .clinic { display: flex; gap: 10px; align-items: flex-start; }
  .logo { max-height: 64px; max-width: 90px; }
  .clinic-name { font-size: 19px; font-weight: 700; color: #14532d; }
  .muted { color: #555; font-size: 12px; }
  h1 { font-size: 24px; margin: 0 0 4px; }
  .meta { text-align: left; font-size: 12.5px; line-height: 1.7; }
  .to { margin: 16px 0 6px; }
  .to .label { font-size: 12px; color: #555; }
  .to .name { font-size: 15px; font-weight: 700; }
  table { width: 100%; border-collapse: collapse; margin-top: 14px; }
  th { text-align: right; font-size: 12px; color: #333; border-bottom: 1.5px solid #14532d; padding: 6px 4px; }
  td { padding: 7px 4px; border-bottom: 1px solid #e5e5e5; }
  .num { text-align: left; white-space: nowrap; }
  .totals { margin-top: 14px; margin-inline-start: auto; width: 46%; }
  .totals div { display: flex; justify-content: space-between; padding: 4px 0; }
  .totals .grand { border-top: 1.5px solid #14532d; margin-top: 4px; padding-top: 6px; font-weight: 700; font-size: 15px; color: #14532d; }
  .thanks { margin-top: 22px; text-align: center; color: #555; font-size: 12px; }
</style>
</head>
<body>
  <div class="sheet">
    <div class="top">
      <div class="clinic">
        ${logo}
        <div>
          <div class="clinic-name">${escapeHtml(settings.name || 'عيادة الأسنان')}</div>
          ${settings.address ? `<div class="muted">${escapeHtml(settings.address)}</div>` : ''}
          ${settings.phone ? `<div class="muted">${escapeHtml(settings.phone)}</div>` : ''}
        </div>
      </div>
      <div>
        <h1>فاتورة</h1>
        <div class="meta">
          <div>رقم الفاتورة: ${escapeHtml(invoice.invoiceNumber)}</div>
          <div>التاريخ: ${escapeHtml(printedDate)}</div>
          <div>الحالة: ${escapeHtml(STATUS_LABEL[invoice.status] || invoice.status)}</div>
        </div>
      </div>
    </div>

    <div class="to">
      <div class="label">إلى:</div>
      <div class="name">${escapeHtml(`${patient?.first_name || ''} ${patient?.last_name || ''}`.trim())}</div>
      ${patient?.phone ? `<div class="muted">${escapeHtml(patient.phone)}</div>` : ''}
    </div>

    <table>
      <thead>
        <tr><th>الوصف</th><th class="num">الكمية</th><th class="num">سعر الوحدة</th><th class="num">الإجمالي</th></tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>

    <div class="totals">
      <div><span>المجموع الفرعي</span><span>${money(invoice.subtotal)}</span></div>
      ${Number(invoice.discountAmount) > 0 ? `<div><span>الخصم</span><span>- ${money(invoice.discountAmount)}</span></div>` : ''}
      <div><span>الضريبة (${(Number(invoice.taxRate || 0) * 100).toFixed(2)}%)</span><span>${money(invoice.taxAmount)}</span></div>
      <div class="grand"><span>الإجمالي</span><span>${money(invoice.totalAmount)}</span></div>
      <div><span>المدفوع</span><span>${money(invoice.amountPaid)}</span></div>
      <div><span>المتبقي</span><span>${money(invoice.balance)}</span></div>
    </div>

    <div class="thanks">شكراً لتعاملكم معنا</div>
  </div>
</body>
</html>`;
  }

  /** Draw the receipt to an A4 PDF with Chromium's own print engine. */
  async renderPdf(invoiceId: string): Promise<Buffer> {
    const html = this.buildHtml(invoiceId);
    const file = path.join(os.tmpdir(), `invoice-${Date.now()}-${Math.random().toString(36).slice(2)}.html`);
    fs.writeFileSync(file, html, 'utf8');

    const window = new BrowserWindow({
      show: false,
      width: 794,
      height: 1123,
      webPreferences: { javascript: false, sandbox: true },
    });

    try {
      await window.loadFile(file);
      const pdf = await window.webContents.printToPDF({
        pageSize: 'A4',
        printBackground: true,
        margins: { top: 0.55, bottom: 0.55, left: 0.55, right: 0.55 },
      });
      logger.info('Invoice PDF rendered', { invoiceId, bytes: pdf.length });
      return pdf;
    } finally {
      window.destroy();
      try {
        fs.unlinkSync(file);
      } catch {
        /* a leftover temp file is not a reason to fail the receipt */
      }
    }
  }
}
