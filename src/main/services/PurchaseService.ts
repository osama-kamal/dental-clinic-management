import { DatabaseManager } from '../../database/DatabaseManager';
import { logger } from '../utils/logger';
import { randomUUID } from 'crypto';

export interface PurchaseInput {
  itemId: string;
  quantity: number;
  /** Price paid for one unit of the item's own unit of measure. */
  unitCost: number;
  supplierName?: string;
  /** YYYY-MM-DD; defaults to today. */
  purchasedOn?: string;
  reference?: string;
  notes?: string;
  createdBy?: string;
}

export interface PurchaseEntry {
  id: string;
  itemId: string;
  itemName: string;
  unit: string;
  supplierName: string;
  quantity: number;
  unitCost: number;
  totalCost: number;
  purchasedOn: string;
  reference?: string;
  notes?: string;
}

export interface PurchaseSummary {
  stockValue: number;
  spentThisMonth: number;
  spentTotal: number;
  purchaseCountThisMonth: number;
  bySupplier: Array<{ supplierName: string; total: number }>;
}

const dateKey = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const round2 = (n: number): number => Math.round(n * 100) / 100;

/**
 * Buying stock from a supplier.
 *
 * A purchase adds to the item's quantity, logs an Addition in the item's history and keeps its
 * own price. The item's unit cost becomes the weighted average of what is on the shelf and what
 * was just bought, so "قيمة المخزون" follows what the clinic actually paid.
 */
export class PurchaseService {
  constructor(private db: DatabaseManager) {}

  recordPurchase(input: PurchaseInput): PurchaseEntry {
    const quantity = Number(input.quantity);
    const unitCost = Number(input.unitCost);
    if (!Number.isFinite(quantity) || quantity <= 0) throw new Error('الكمية لازم تكون أكبر من صفر');
    if (!Number.isFinite(unitCost) || unitCost < 0) throw new Error('سعر الوحدة غير صحيح');
    if (!input.createdBy) throw new Error('لازم يتسجل مين اللي دخّل الشراء');

    const purchasedOn = (input.purchasedOn || dateKey(new Date())).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(purchasedOn)) throw new Error('تاريخ الشراء غير مفهوم');

    const item = this.db.executeQueryOne<any>('SELECT * FROM inventory_items WHERE id = ?', [input.itemId]);
    if (!item) throw new Error('الصنف غير موجود');

    const id = randomUUID();
    const now = new Date().toISOString();
    const supplierName = (input.supplierName || '').trim();
    const totalCost = round2(quantity * unitCost);

    this.db.executeTransaction(() => {
      let supplierId: string | null = null;
      if (supplierName) {
        const existing = this.db.executeQueryOne<any>('SELECT id FROM suppliers WHERE name = ?', [supplierName]);
        supplierId = existing ? existing.id : randomUUID();
        if (!existing) {
          this.db.executeUpdate('INSERT INTO suppliers (id, name, created_at) VALUES (?, ?, ?)', [
            supplierId,
            supplierName,
            now,
          ]);
        }
      }

      this.db.executeUpdate(
        `INSERT INTO stock_purchases (id, item_id, supplier_id, quantity, unit_cost, total_cost,
           purchased_on, reference, notes, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          input.itemId,
          supplierId,
          quantity,
          unitCost,
          totalCost,
          purchasedOn,
          input.reference?.trim() || null,
          input.notes?.trim() || null,
          input.createdBy,
          now,
        ]
      );

      const onHand = Number(item.current_quantity);
      const newQuantity = onHand + quantity;
      const averageCost = round2((onHand * Number(item.unit_cost) + quantity * unitCost) / newQuantity);

      this.db.executeUpdate(
        'UPDATE inventory_items SET current_quantity = ?, unit_cost = ?, updated_at = ? WHERE id = ?',
        [newQuantity, averageCost, now, input.itemId]
      );

      this.db.executeUpdate(
        `INSERT INTO inventory_transactions (id, item_id, transaction_type, quantity_change, quantity_after,
           reason, reference_id, performed_by, created_at)
         VALUES (?, ?, 'Addition', ?, ?, ?, ?, ?, ?)`,
        [
          randomUUID(),
          input.itemId,
          quantity,
          newQuantity,
          `شراء${supplierName ? ' من ' + supplierName : ''}`,
          id,
          input.createdBy,
          now,
        ]
      );
    });

    logger.info('Stock purchase recorded', { itemId: input.itemId, quantity, unitCost, totalCost });
    return this.listPurchases().find((entry) => entry.id === id) as PurchaseEntry;
  }

  listPurchases(limit = 100): PurchaseEntry[] {
    const rows = this.db.executeQuery<any>(
      `SELECT sp.*, i.name AS item_name, i.unit_of_measure, s.name AS supplier_name
       FROM stock_purchases sp
       JOIN inventory_items i ON i.id = sp.item_id
       LEFT JOIN suppliers s ON s.id = sp.supplier_id
       ORDER BY sp.purchased_on DESC, sp.created_at DESC
       LIMIT ?`,
      [limit]
    );
    return rows.map((row) => ({
      id: row.id,
      itemId: row.item_id,
      itemName: row.item_name,
      unit: row.unit_of_measure,
      supplierName: row.supplier_name || '',
      quantity: row.quantity,
      unitCost: row.unit_cost,
      totalCost: row.total_cost,
      purchasedOn: row.purchased_on,
      reference: row.reference || undefined,
      notes: row.notes || undefined,
    }));
  }

  listSuppliers(): string[] {
    return this.db.executeQuery<any>('SELECT name FROM suppliers ORDER BY name').map((row) => row.name);
  }

  getSummary(now: Date = new Date()): PurchaseSummary {
    const monthStart = dateKey(new Date(now.getFullYear(), now.getMonth(), 1));
    const value = this.db.executeQueryOne<any>(
      'SELECT SUM(current_quantity * unit_cost) AS total FROM inventory_items'
    );
    const month = this.db.executeQueryOne<any>(
      'SELECT COALESCE(SUM(total_cost), 0) AS total, COUNT(*) AS count FROM stock_purchases WHERE purchased_on >= ?',
      [monthStart]
    );
    const all = this.db.executeQueryOne<any>('SELECT COALESCE(SUM(total_cost), 0) AS total FROM stock_purchases');
    const bySupplier = this.db
      .executeQuery<any>(
        `SELECT COALESCE(s.name, 'بدون مورد') AS supplier_name, SUM(sp.total_cost) AS total
         FROM stock_purchases sp LEFT JOIN suppliers s ON s.id = sp.supplier_id
         WHERE sp.purchased_on >= ?
         GROUP BY supplier_name ORDER BY total DESC`,
        [monthStart]
      )
      .map((row) => ({ supplierName: row.supplier_name, total: round2(row.total) }));

    return {
      stockValue: round2(value?.total || 0),
      spentThisMonth: round2(month?.total || 0),
      spentTotal: round2(all?.total || 0),
      purchaseCountThisMonth: Number(month?.count || 0),
      bySupplier,
    };
  }
}
