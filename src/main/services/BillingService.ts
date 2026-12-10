import { DatabaseManager } from '../../database/DatabaseManager';
import { Invoice, InvoiceItem, Payment, InvoiceStatus, PaymentMethod } from '../../shared/types';
import { logger } from '../utils/logger';
import { ClinicSettingsService } from './ClinicSettingsService';
import fs from 'fs';
import path from 'path';
import { app } from 'electron';
import { randomUUID } from 'crypto';
import PDFDocument from 'pdfkit';

export interface InvoiceInput {
  patientId: string;
  treatmentIds: string[];
  taxRate: number;
  dueDate?: Date;
}

export interface PaymentInput {
  amount: number;
  method: PaymentMethod;
  reference?: string;
  date: Date;
}

export interface DiscountInput {
  amount: number;
  percentage: number;
}

export class BillingService {
  constructor(private db: DatabaseManager) {}

  /**
   * Create a new invoice
   * Requirements: 5.1, 5.2, 5.3
   */
  createInvoice(data: InvoiceInput, createdBy: string): Invoice {
    // Validate required fields
    if (!data.patientId || data.patientId.trim() === '') {
      throw new Error('Patient ID is required');
    }
    if (!data.treatmentIds || data.treatmentIds.length === 0) {
      throw new Error('At least one treatment is required');
    }
    if (data.taxRate === undefined || data.taxRate < 0 || data.taxRate > 1) {
      throw new Error('Tax rate is required and must be between 0 and 1');
    }

    const id = randomUUID();
    const now = new Date().toISOString();

    try {
      let subtotal = 0;
      const items: InvoiceItem[] = [];

      this.db.executeTransaction(() => {
        // Generate unique invoice number
        const invoiceNumber = this.generateInvoiceNumber();

        // Get treatment details and create invoice items
        for (const treatmentId of data.treatmentIds) {
          const treatment = this.db.executeQueryOne<any>(
            'SELECT * FROM treatments WHERE id = ?',
            [treatmentId]
          );

          if (!treatment) {
            throw new Error(`Treatment not found: ${treatmentId}`);
          }

          const alreadyInvoiced = this.db.executeQueryOne<any>(
            'SELECT invoice_id FROM invoice_items WHERE treatment_id = ?',
            [treatmentId]
          );
          if (alreadyInvoiced) {
            throw new Error(`Treatment is already on an invoice: ${treatmentId}`);
          }

          const itemId = randomUUID();
          const totalPrice = treatment.estimated_cost;
          subtotal += totalPrice;

          items.push({
            id: itemId,
            invoiceId: id,
            treatmentId,
            description: treatment.description,
            quantity: 1,
            unitPrice: treatment.estimated_cost,
            totalPrice,
          });
        }

        // Calculate amounts
        const taxAmount = subtotal * data.taxRate;
        const totalAmount = subtotal + taxAmount;
        const balance = totalAmount;

        // Create invoice
        this.db.executeUpdate(
          `INSERT INTO invoices (
            id, invoice_number, patient_id, subtotal, tax_rate, tax_amount,
            discount_amount, total_amount, amount_paid, balance, status,
            due_date, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            id,
            invoiceNumber,
            data.patientId,
            subtotal,
            data.taxRate,
            taxAmount,
            0,
            totalAmount,
            0,
            balance,
            'Unpaid' as InvoiceStatus,
            data.dueDate?.toISOString() || null,
            createdBy,
            now,
            now,
          ]
        );

        // Items reference the invoice, so they go in after it (foreign keys are enforced)
        for (const item of items) {
          this.db.executeUpdate(
            `INSERT INTO invoice_items (
              id, invoice_id, treatment_id, description, quantity, unit_price, total_price
            ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [item.id, id, item.treatmentId, item.description, item.quantity, item.unitPrice, item.totalPrice]
          );
        }
      });

      const invoice = this.getInvoice(id);
      if (!invoice) {
        throw new Error('Failed to retrieve created invoice');
      }

      logger.info('Invoice created', { invoiceId: id, invoiceNumber: invoice.invoiceNumber });
      return invoice;
    } catch (error) {
      logger.error('Failed to create invoice', { error, data });
      throw error;
    }
  }

  /**
   * Generate unique invoice number
   * Requirements: 5.2
   */
  private generateInvoiceNumber(): string {
    const year = new Date().getFullYear();
    const result = this.db.executeQueryOne<any>(
      `SELECT COUNT(*) as count FROM invoices WHERE invoice_number LIKE ?`,
      [`INV-${year}-%`]
    );
    const count = (result?.count || 0) + 1;
    return `INV-${year}-${String(count).padStart(6, '0')}`;
  }

  /**
   * Get an invoice by ID
   * Requirements: 5.1
   */
  getInvoice(id: string): Invoice | null {
    try {
      const invoiceRow = this.db.executeQueryOne<any>(
        'SELECT * FROM invoices WHERE id = ?',
        [id]
      );

      if (!invoiceRow) {
        return null;
      }

      const itemRows = this.db.executeQuery<any>(
        'SELECT * FROM invoice_items WHERE invoice_id = ?',
        [id]
      );

      const paymentRows = this.db.executeQuery<any>(
        'SELECT * FROM payments WHERE invoice_id = ? ORDER BY payment_date DESC',
        [id]
      );

      return this.mapRowToInvoice(invoiceRow, itemRows, paymentRows);
    } catch (error) {
      logger.error('Failed to retrieve invoice', { error, id });
      throw error;
    }
  }

  /**
   * Record a payment on an invoice
   * Requirements: 5.4, 5.5, 5.6
   */
  recordPayment(invoiceId: string, payment: PaymentInput, recordedBy: string): Invoice {
    // Validate payment
    if (payment.amount <= 0) {
      throw new Error('Payment amount must be positive');
    }
    if (!payment.method) {
      throw new Error('Payment method is required');
    }

    try {
      const now = new Date().toISOString();

      this.db.executeTransaction(() => {
        // Get current invoice
        const invoice = this.getInvoice(invoiceId);
        if (!invoice) {
          throw new Error('Invoice not found');
        }

        if (invoice.status === 'Cancelled') {
          throw new Error('Cannot record payment on cancelled invoice');
        }

        // Check if payment exceeds balance
        if (payment.amount > invoice.balance) {
          throw new Error('Payment amount exceeds invoice balance');
        }

        // Record payment
        this.db.executeUpdate(
          `INSERT INTO payments (
            id, invoice_id, amount, method, reference, payment_date, recorded_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            randomUUID(),
            invoiceId,
            payment.amount,
            payment.method,
            payment.reference || null,
            payment.date.toISOString(),
            recordedBy,
            now,
          ]
        );

        // Update invoice
        const newAmountPaid = invoice.amountPaid + payment.amount;
        const newBalance = invoice.totalAmount - newAmountPaid;
        let newStatus: InvoiceStatus = 'Partial';

        if (newBalance <= 0.01) {
          newStatus = 'Paid';
        } else if (newAmountPaid === 0) {
          newStatus = 'Unpaid';
        }

        this.db.executeUpdate(
          `UPDATE invoices 
           SET amount_paid = ?, balance = ?, status = ?, updated_at = ?
           WHERE id = ?`,
          [newAmountPaid, newBalance, newStatus, now, invoiceId]
        );
      });

      const updatedInvoice = this.getInvoice(invoiceId);
      if (!updatedInvoice) {
        throw new Error('Failed to retrieve updated invoice');
      }

      logger.info('Payment recorded', { invoiceId, amount: payment.amount });
      return updatedInvoice;
    } catch (error) {
      logger.error('Failed to record payment', { error, invoiceId, payment });
      throw error;
    }
  }

  /**
   * Apply discount to an invoice
   * Requirements: 5.7
   */
  applyDiscount(invoiceId: string, discount: DiscountInput, userId: string, userRole: string): Invoice {
    // Validate discount
    if (discount.amount < 0) {
      throw new Error('Discount amount must be non-negative');
    }
    if (discount.percentage < 0 || discount.percentage > 100) {
      throw new Error('Discount percentage must be between 0 and 100');
    }

    // Check authorization based on role and discount percentage
    if (userRole === 'Receptionist' && discount.percentage > 10) {
      throw new Error('Receptionist cannot apply discounts over 10%');
    }
    if (userRole === 'Dentist' && discount.percentage > 20) {
      throw new Error('Dentist cannot apply discounts over 20%');
    }

    try {
      const now = new Date().toISOString();

      this.db.executeTransaction(() => {
        // Get current invoice
        const invoice = this.getInvoice(invoiceId);
        if (!invoice) {
          throw new Error('Invoice not found');
        }

        if (invoice.status === 'Paid' || invoice.status === 'Cancelled') {
          throw new Error('Cannot apply discount to paid or cancelled invoice');
        }

        // Calculate new amounts
        const newDiscountAmount = discount.amount;
        const newTotalAmount = invoice.subtotal + invoice.taxAmount - newDiscountAmount;
        const newBalance = newTotalAmount - invoice.amountPaid;

        // Update invoice
        this.db.executeUpdate(
          `UPDATE invoices 
           SET discount_amount = ?, total_amount = ?, balance = ?, updated_at = ?
           WHERE id = ?`,
          [newDiscountAmount, newTotalAmount, newBalance, now, invoiceId]
        );
      });

      const updatedInvoice = this.getInvoice(invoiceId);
      if (!updatedInvoice) {
        throw new Error('Failed to retrieve updated invoice');
      }

      logger.info('Discount applied', { invoiceId, discountAmount: discount.amount });
      return updatedInvoice;
    } catch (error) {
      logger.error('Failed to apply discount', { error, invoiceId, discount });
      throw error;
    }
  }

  /** Path to the bundled Arabic-capable font, or null when it is not on disk. */
  private resolveArabicFont(): string | null {
    const fileName = 'NotoNaskhArabic-Regular.ttf';
    const roots: string[] = [];
    try {
      if (process.resourcesPath) roots.push(process.resourcesPath);
    } catch {
      /* not packaged */
    }
    try {
      roots.push(app.getAppPath());
    } catch {
      /* running outside Electron, e.g. in a script */
    }
    roots.push(path.join(__dirname, '../../../'));
    for (const root of roots) {
      const candidate = path.join(root, 'resources', 'fonts', fileName);
      if (fs.existsSync(candidate)) return candidate;
    }
    return null;
  }

  /**
   * Generate PDF invoice
   * Requirements: 5.8
   */
  generateInvoicePDF(invoiceId: string): Promise<Buffer> {
    try {
      const invoice = this.getInvoice(invoiceId);
      if (!invoice) {
        throw new Error('Invoice not found');
      }

      // Get patient details
      const patient = this.db.executeQueryOne<any>(
        'SELECT * FROM patients WHERE id = ?',
        [invoice.patientId]
      );

      if (!patient) {
        throw new Error('Patient not found');
      }

      // The invoice header, currency and logo come from the clinic's own settings.
      const settings = new ClinicSettingsService(this.db).getSettings();
      const money = (amount: number) => `${amount.toFixed(2)} ${settings.currencySymbol}`;

      // Create PDF document
      const doc = new PDFDocument({ margin: 50 });
      const chunks: Buffer[] = [];

      doc.on('data', (chunk) => chunks.push(chunk));

      // Arabic has no glyphs in the PDF's built-in fonts, so the clinic's own name, address
      // and currency would print as noise. A bundled Noto Naskh Arabic covers both scripts.
      const arabicFont = this.resolveArabicFont();
      if (arabicFont) {
        try {
          doc.registerFont('clinic', arabicFont);
        } catch (error) {
          logger.warn('Could not load the Arabic font for the invoice PDF', { error });
        }
      }
      // The bundled Arabic font has no Latin letters, so every string picks the font that
      // can actually draw it.
      const hasArabic = (value: string) => /[\u0600-\u06FF]/.test(value);
      const useFont = (value: string) => {
        doc.font(hasArabic(value) && arabicFont ? 'clinic' : 'Helvetica');
      };
      const write = (value: string, xOrOptions?: any, y?: number) => {
        useFont(value);
        if (typeof xOrOptions === 'number') doc.text(value, xOrOptions, y as number);
        else doc.text(value, xOrOptions);
      };

      // Clinic header: logo on the left, name and address beside it
      if (settings.logoData) {
        try {
          doc.image(Buffer.from(settings.logoData, 'base64'), 50, 45, { fit: [70, 70] });
        } catch (error) {
          logger.warn('Could not draw the clinic logo on the invoice PDF', { error });
        }
      }
      const headerX = settings.logoData ? 135 : 50;
      doc.fontSize(16);
      write(settings.name, headerX, 50);
      if (settings.address) {
        doc.fontSize(10);
        write(settings.address, headerX, 70);
      }
      if (settings.phone) {
        doc.fontSize(10);
        write(settings.phone, headerX, 84);
      }

      doc.fontSize(20).font('Helvetica').text('INVOICE', { align: 'right' });
      doc.moveDown();
      doc.fontSize(12).font('Helvetica').text(`Invoice Number: ${invoice.invoiceNumber}`);
      doc.text(`Date: ${invoice.createdAt.toLocaleDateString()}`);
      if (invoice.dueDate) {
        doc.text(`Due Date: ${invoice.dueDate.toLocaleDateString()}`);
      }
      doc.moveDown();

      // Patient info
      doc.fontSize(14).font('Helvetica').text('Bill To:');
      doc.fontSize(12);
      write(`${patient.first_name} ${patient.last_name}`);
      if (patient.address) {
        write(patient.address);
      }
      doc.font('Helvetica').text(patient.phone);
      doc.moveDown();

      // Items table
      doc.fontSize(14).font('Helvetica').text('Items:');
      doc.moveDown(0.5);

      invoice.items.forEach((item) => {
        const y = doc.y;
        doc.fontSize(10);
        useFont(item.description);
        doc.text(item.description, 70, y, { width: 320 });
        useFont(money(item.totalPrice));
        doc.text(money(item.totalPrice), 400, y, { width: 145, align: 'right' });
        doc.y = y + 16;
      });

      doc.moveDown();

      // Totals
      // Two columns instead of one mixed line: the label can be either script and the amount
      // keeps its own font, without PDFKit's continued-text reflow.
      const totalLine = (label: string, amount: string, size = 12) => {
        const y = doc.y;
        doc.fontSize(size);
        useFont(label);
        doc.text(label, 50, y, { width: 320, align: 'right' });
        useFont(amount);
        doc.text(amount, 380, y, { width: 165, align: 'right' });
        doc.y = y + size + 4;
      };
      totalLine('Subtotal', money(invoice.subtotal));
      totalLine(`Tax (${(invoice.taxRate * 100).toFixed(1)}%)`, money(invoice.taxAmount));
      if (invoice.discountAmount > 0) {
        totalLine('Discount', `-${money(invoice.discountAmount)}`);
      }
      totalLine('Total', money(invoice.totalAmount), 14);
      totalLine('Amount Paid', money(invoice.amountPaid));
      totalLine('Balance Due', money(invoice.balance), 14);

      // PDFKit emits its data asynchronously: wait for 'end' before returning
      return new Promise<Buffer>((resolve, reject) => {
        doc.on('end', () => resolve(Buffer.concat(chunks)));
        doc.on('error', reject);
        doc.end();
      });
    } catch (error) {
      logger.error('Failed to generate invoice PDF', { error, invoiceId });
      throw error;
    }
  }

  /**
   * Search invoices with filters
   * Requirements: 5.9
   */
  searchInvoices(filters: {
    patientId?: string;
    dateRange?: { start: Date; end: Date };
    status?: InvoiceStatus;
    page?: number;
    pageSize?: number;
  }): Invoice[] {
    try {
      const { patientId, dateRange, status, page = 1, pageSize = 100 } = filters;

      let sql = 'SELECT * FROM invoices WHERE 1=1';
      const params: any[] = [];

      if (patientId) {
        sql += ' AND patient_id = ?';
        params.push(patientId);
      }

      if (dateRange) {
        sql += ' AND created_at >= ? AND created_at <= ?';
        params.push(dateRange.start.toISOString(), dateRange.end.toISOString());
      }

      if (status) {
        sql += ' AND status = ?';
        params.push(status);
      }

      sql += ' ORDER BY created_at DESC';

      // Add pagination
      const offset = (page - 1) * pageSize;
      sql += ' LIMIT ? OFFSET ?';
      params.push(pageSize, offset);

      const invoiceRows = this.db.executeQuery<any>(sql, params);

      return invoiceRows.map((invoiceRow) => {
        const itemRows = this.db.executeQuery<any>(
          'SELECT * FROM invoice_items WHERE invoice_id = ?',
          [invoiceRow.id]
        );

        const paymentRows = this.db.executeQuery<any>(
          'SELECT * FROM payments WHERE invoice_id = ? ORDER BY payment_date DESC',
          [invoiceRow.id]
        );

        return this.mapRowToInvoice(invoiceRow, itemRows, paymentRows);
      });
    } catch (error) {
      logger.error('Failed to search invoices', { error, filters });
      throw error;
    }
  }

  /**
   * Get invoices by patient
   */
  getInvoicesByPatient(patientId: string): Invoice[] {
    return this.searchInvoices({ patientId });
  }

  /**
   * Map database rows to Invoice object
   */
  private mapRowToInvoice(invoiceRow: any, itemRows: any[], paymentRows: any[]): Invoice {
    const items: InvoiceItem[] = itemRows.map((row) => ({
      id: row.id,
      invoiceId: row.invoice_id,
      treatmentId: row.treatment_id,
      description: row.description,
      quantity: row.quantity,
      unitPrice: row.unit_price,
      totalPrice: row.total_price,
    }));

    const payments: Payment[] = paymentRows.map((row) => ({
      id: row.id,
      invoiceId: row.invoice_id,
      amount: row.amount,
      method: row.method as PaymentMethod,
      reference: row.reference || undefined,
      paymentDate: new Date(row.payment_date),
      recordedBy: row.recorded_by,
      createdAt: new Date(row.created_at),
    }));

    return {
      id: invoiceRow.id,
      invoiceNumber: invoiceRow.invoice_number,
      patientId: invoiceRow.patient_id,
      items,
      subtotal: invoiceRow.subtotal,
      taxRate: invoiceRow.tax_rate,
      taxAmount: invoiceRow.tax_amount,
      discountAmount: invoiceRow.discount_amount,
      totalAmount: invoiceRow.total_amount,
      amountPaid: invoiceRow.amount_paid,
      balance: invoiceRow.balance,
      status: invoiceRow.status as InvoiceStatus,
      dueDate: invoiceRow.due_date ? new Date(invoiceRow.due_date) : undefined,
      createdBy: invoiceRow.created_by,
      createdAt: new Date(invoiceRow.created_at),
      updatedAt: new Date(invoiceRow.updated_at),
    };
  }
}
