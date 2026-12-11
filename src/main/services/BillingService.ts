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

/** Raised when a request id is reused for a different payment. */
export const REQUEST_ID_CONFLICT_MESSAGE =
  'رقم الطلب مستخدم بالفعل لدفعة مختلفة. حدّث الشاشة وتحقق من الدفعة قبل المحاولة مرة أخرى.';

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

export interface InvoiceUpdateInput {
  items?: Array<{ id: string; description: string; quantity: number; unitPrice: number }>;
  taxRate?: number;
  discountAmount?: number;
  dueDate?: string | null;
}

export interface AuditEntry {
  id: string;
  action: string;
  details: any;
  userId: string | null;
  userName: string | null;
  createdAt: Date;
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
            'SELECT invoice_id FROM invoice_items WHERE treatment_id = ? AND detached_at IS NULL',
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
  /**
   * The payment a request id already produced, if any. A client that never saw its answer asks
   * this before trying again, so a landed payment is never recorded twice.
   */
  findPaymentByRequest(requestId: string): { payment: any; invoice: Invoice | null } | null {
    const row = this.db.executeQueryOne<any>('SELECT * FROM payments WHERE request_id = ?', [requestId]);
    if (!row) return null;
    return { payment: row, invoice: this.getInvoice(row.invoice_id) };
  }

  recordPayment(invoiceId: string, payment: PaymentInput, recordedBy: string, requestId?: string): Invoice {
    // Validate payment
    if (payment.amount <= 0) {
      throw new Error('Payment amount must be positive');
    }
    if (!payment.method) {
      throw new Error('Payment method is required');
    }

    try {
      const now = new Date().toISOString();

      let replayed = false;
      this.db.executeTransaction(() => {
        // A retry carries the same request id: the payment already landed, so report the invoice
        // as it stands instead of taking the money twice.
        if (requestId) {
          const existing = this.db.executeQueryOne<any>(
            'SELECT id, invoice_id, amount, method FROM payments WHERE request_id = ?',
            [requestId]
          );
          if (existing) {
            // The same id must mean the same payment. A different invoice or amount is a different
            // payment wearing someone else's id: refuse it instead of returning a wrong invoice.
            const sameInvoice = existing.invoice_id === invoiceId;
            const sameAmount = Math.abs(Number(existing.amount) - Number(payment.amount)) < 0.005;
            const sameMethod = existing.method === payment.method;
            if (!sameInvoice || !sameAmount || !sameMethod) {
              throw new Error(REQUEST_ID_CONFLICT_MESSAGE);
            }
            replayed = true;
            return;
          }
        }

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
            id, invoice_id, amount, method, reference, payment_date, recorded_by, created_at, request_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            randomUUID(),
            invoiceId,
            payment.amount,
            payment.method,
            payment.reference || null,
            payment.date.toISOString(),
            recordedBy,
            now,
            requestId || null,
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

      logger.info(replayed ? 'Payment replay ignored' : 'Payment recorded', {
        invoiceId,
        amount: payment.amount,
        requestId,
      });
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

  /**
   * Record what changed on an invoice, so a correction can always be explained later.
   */
  private writeAudit(
    entityType: string,
    entityId: string,
    action: string,
    details: any,
    userId: string | null
  ): void {
    this.db.executeUpdate(
      `INSERT INTO audit_log (id, entity_type, entity_id, action, details, user_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [randomUUID(), entityType, entityId, action, JSON.stringify(details ?? {}), userId, new Date().toISOString()]
    );
  }

  /** Rebuild the paid amount, balance and status from the payments that still count. */
  private recalculateInvoice(invoiceId: string): void {
    const invoice = this.getInvoice(invoiceId);
    if (!invoice) {
      throw new Error('الفاتورة مش موجودة');
    }
    if (invoice.status === 'Cancelled') {
      return;
    }

    const paidRow = this.db.executeQueryOne<any>(
      `SELECT COALESCE(SUM(amount), 0) AS paid
         FROM payments
        WHERE invoice_id = ? AND reversed_at IS NULL`,
      [invoiceId]
    );
    const amountPaid = Number(paidRow?.paid || 0);
    const balance = Math.round((invoice.totalAmount - amountPaid) * 100) / 100;

    let status: InvoiceStatus = 'Partial';
    if (balance <= 0.01) status = 'Paid';
    else if (amountPaid === 0) status = 'Unpaid';

    this.db.executeUpdate(
      `UPDATE invoices SET amount_paid = ?, balance = ?, status = ?, updated_at = ? WHERE id = ?`,
      [amountPaid, balance, status, new Date().toISOString(), invoiceId]
    );
  }

  /**
   * Edit an invoice that has not been paid yet: the items, the tax rate, the discount or the
   * due date. Once money has been recorded the invoice is a financial record, so it has to be
   * corrected by reversing the payment first rather than by editing under it.
   */
  updateInvoice(invoiceId: string, input: InvoiceUpdateInput, userId: string): Invoice {
    const invoice = this.getInvoice(invoiceId);
    if (!invoice) {
      throw new Error('الفاتورة مش موجودة');
    }
    if (invoice.status === 'Cancelled') {
      throw new Error('الفاتورة ملغية، مينفعش تتعدل');
    }
    if (invoice.amountPaid > 0) {
      throw new Error('الفاتورة عليها دفعات. اعكس الدفعات الأول وبعدين عدّلها.');
    }

    const items = input.items ?? invoice.items.map((item) => ({
      id: item.id,
      description: item.description,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
    }));

    if (items.length === 0) {
      throw new Error('الفاتورة لازم يكون فيها بند واحد على الأقل');
    }
    for (const item of items) {
      if (!Number.isFinite(item.quantity) || item.quantity <= 0) {
        throw new Error('الكمية لازم تكون أكبر من صفر');
      }
      if (!Number.isFinite(item.unitPrice) || item.unitPrice < 0) {
        throw new Error('السعر مش صحيح');
      }
      if (!item.description || item.description.trim() === '') {
        throw new Error('وصف البند مطلوب');
      }
    }

    const taxRate = input.taxRate ?? invoice.taxRate;
    if (taxRate < 0 || taxRate > 1) {
      throw new Error('نسبة الضريبة لازم تكون بين 0 و 100');
    }
    const discountAmount = input.discountAmount ?? invoice.discountAmount;
    if (discountAmount < 0) {
      throw new Error('الخصم مش صحيح');
    }

    const before = {
      subtotal: invoice.subtotal,
      taxRate: invoice.taxRate,
      discountAmount: invoice.discountAmount,
      totalAmount: invoice.totalAmount,
      items: invoice.items.map((item) => ({
        description: item.description,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
      })),
    };

    const subtotal = Math.round(items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0) * 100) / 100;
    const taxAmount = Math.round(subtotal * taxRate * 100) / 100;
    const totalAmount = Math.round((subtotal + taxAmount - discountAmount) * 100) / 100;
    if (totalAmount < 0) {
      throw new Error('الخصم أكبر من إجمالي الفاتورة');
    }
    const balance = Math.round((totalAmount - invoice.amountPaid) * 100) / 100;
    const status: InvoiceStatus = balance <= 0.01 ? 'Paid' : invoice.amountPaid === 0 ? 'Unpaid' : 'Partial';

    const now = new Date().toISOString();
    this.db.executeTransaction(() => {
      const keepIds = new Set(items.map((item) => item.id));
      for (const existing of invoice.items) {
        if (!keepIds.has(existing.id)) {
          this.db.executeUpdate('DELETE FROM invoice_items WHERE id = ?', [existing.id]);
        }
      }
      for (const item of items) {
        const totalPrice = Math.round(item.quantity * item.unitPrice * 100) / 100;
        this.db.executeUpdate(
          `UPDATE invoice_items SET description = ?, quantity = ?, unit_price = ?, total_price = ? WHERE id = ?`,
          [item.description.trim(), item.quantity, item.unitPrice, totalPrice, item.id]
        );
      }
      this.db.executeUpdate(
        `UPDATE invoices
            SET subtotal = ?, tax_rate = ?, tax_amount = ?, discount_amount = ?,
                total_amount = ?, balance = ?, status = ?, due_date = ?, updated_at = ?
          WHERE id = ?`,
        [
          subtotal,
          taxRate,
          taxAmount,
          discountAmount,
          totalAmount,
          balance,
          status,
          input.dueDate === undefined ? (invoice.dueDate ? invoice.dueDate.toISOString() : null) : input.dueDate,
          now,
          invoiceId,
        ]
      );
    });

    this.writeAudit(
      'invoice',
      invoiceId,
      'invoice_updated',
      {
        before,
        after: {
          subtotal,
          taxRate,
          discountAmount,
          totalAmount,
          items: items.map((item) => ({
            description: item.description,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
          })),
        },
      },
      userId
    );

    const updated = this.getInvoice(invoiceId);
    if (!updated) {
      throw new Error('تعذر قراءة الفاتورة بعد التعديل');
    }
    logger.info('Invoice updated', { invoiceId, userId });
    return updated;
  }

  /**
   * Cancel an invoice. Only an invoice with no money on it can be cancelled: if a payment was
   * taken, it has to be reversed first, so the money trail stays correct.
   */
  cancelInvoice(invoiceId: string, reason: string, userId: string): Invoice {
    if (!reason || reason.trim() === '') {
      throw new Error('سبب الإلغاء مطلوب');
    }
    const invoice = this.getInvoice(invoiceId);
    if (!invoice) {
      throw new Error('الفاتورة مش موجودة');
    }
    if (invoice.status === 'Cancelled') {
      throw new Error('الفاتورة ملغية بالفعل');
    }
    if (invoice.amountPaid > 0) {
      throw new Error('الفاتورة عليها دفعات. اعكس الدفعات الأول وبعدين الغيها.');
    }

    const now = new Date().toISOString();
    let released = 0;
    this.db.executeTransaction(() => {
      // The cancelled invoice keeps its lines; they simply stop holding the treatments, so those
      // treatments can be billed again on a new invoice.
      this.db.executeUpdate(
        'UPDATE invoice_items SET detached_at = ? WHERE invoice_id = ? AND detached_at IS NULL',
        [now, invoiceId]
      );
      released = this.db.executeQueryOne<any>(
        'SELECT COUNT(*) AS n FROM invoice_items WHERE invoice_id = ? AND detached_at = ?',
        [invoiceId, now]
      )?.n ?? 0;
      this.db.executeUpdate(
        `UPDATE invoices
            SET status = 'Cancelled', cancel_reason = ?, cancelled_at = ?, cancelled_by = ?,
                balance = 0, updated_at = ?
          WHERE id = ?`,
        [reason.trim(), now, userId, now, invoiceId]
      );
    });

    this.writeAudit(
      'invoice',
      invoiceId,
      'invoice_cancelled',
      { reason: reason.trim(), totalAmount: invoice.totalAmount, status: invoice.status, releasedTreatments: Number(released) },
      userId
    );

    const updated = this.getInvoice(invoiceId);
    if (!updated) {
      throw new Error('تعذر قراءة الفاتورة بعد الإلغاء');
    }
    logger.info('Invoice cancelled', { invoiceId, userId });
    return updated;
  }

  /**
   * Take back a payment that was recorded by mistake.
   *
   * The payment row stays where it is and is marked reversed, so the history shows both the
   * mistake and the correction. The invoice's paid amount and status are rebuilt from the
   * payments that still count.
   */
  reversePayment(invoiceId: string, paymentId: string, reason: string, userId: string): Invoice {
    if (!reason || reason.trim() === '') {
      throw new Error('سبب عكس الدفعة مطلوب');
    }
    const invoice = this.getInvoice(invoiceId);
    if (!invoice) {
      throw new Error('الفاتورة مش موجودة');
    }

    const payment = this.db.executeQueryOne<any>(
      'SELECT * FROM payments WHERE id = ? AND invoice_id = ?',
      [paymentId, invoiceId]
    );
    if (!payment) {
      throw new Error('الدفعة مش موجودة');
    }
    if (payment.reversed_at) {
      throw new Error('الدفعة معكوسة بالفعل');
    }

    const now = new Date().toISOString();
    this.db.executeTransaction(() => {
      this.db.executeUpdate(
        'UPDATE payments SET reversed_at = ?, reversed_by = ?, reverse_reason = ? WHERE id = ?',
        [now, userId, reason.trim(), paymentId]
      );
      this.recalculateInvoice(invoiceId);
    });

    this.writeAudit(
      'invoice',
      invoiceId,
      'payment_reversed',
      { paymentId, amount: payment.amount, method: payment.method, reason: reason.trim() },
      userId
    );

    const updated = this.getInvoice(invoiceId);
    if (!updated) {
      throw new Error('تعذر قراءة الفاتورة بعد عكس الدفعة');
    }
    logger.info('Payment reversed', { invoiceId, paymentId, userId });
    return updated;
  }

  /** The change history of one invoice: what happened, who did it and when. */
  getAuditTrail(entityType: string, entityId: string): AuditEntry[] {
    const rows = this.db.executeQuery<any>(
      `SELECT a.*, u.first_name AS user_first, u.last_name AS user_last
         FROM audit_log a
         LEFT JOIN users u ON u.id = a.user_id
        WHERE a.entity_type = ? AND a.entity_id = ?
        ORDER BY a.created_at DESC`,
      [entityType, entityId]
    );

    return rows.map((row: any) => ({
      id: row.id,
      action: row.action,
      details: (() => {
        try {
          return row.details ? JSON.parse(row.details) : {};
        } catch {
          return {};
        }
      })(),
      userId: row.user_id || null,
      userName: row.user_first ? `${row.user_first} ${row.user_last || ''}`.trim() : null,
      createdAt: new Date(row.created_at),
    }));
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
      reversedAt: row.reversed_at ? new Date(row.reversed_at) : undefined,
      reversedBy: row.reversed_by || undefined,
      reverseReason: row.reverse_reason || undefined,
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
      payments,
      cancelReason: invoiceRow.cancel_reason || undefined,
      cancelledAt: invoiceRow.cancelled_at ? new Date(invoiceRow.cancelled_at) : undefined,
      cancelledBy: invoiceRow.cancelled_by || undefined,
    };
  }
}
