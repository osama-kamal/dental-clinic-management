import fs from 'fs';
import os from 'os';
import path from 'path';
import { DatabaseManager } from '../../database/DatabaseManager';
import { PurchaseService } from './PurchaseService';

describe('stock purchases with a real database', () => {
  let dir: string;
  let db: DatabaseManager;
  let service: PurchaseService;
  let userId: string;
  let itemId: string;

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'purch-'));
    db = new DatabaseManager(path.join(dir, 'test.db'));
    await db.initialize();
    service = new PurchaseService(db);
    userId = 'u1';
    db.executeUpdate(
      "INSERT INTO users (id, username, password_hash, first_name, last_name, role, created_at, updated_at) VALUES ('u1','u','x','A','B','Administrator',?,?)",
      [new Date().toISOString(), new Date().toISOString()]
    );
    itemId = 'item1';
    db.executeUpdate(
      "INSERT INTO inventory_items (id,name,category,unit_of_measure,current_quantity,minimum_threshold,unit_cost,created_at,updated_at) VALUES ('item1','Gloves','Consumables','box',10,2,100,?,?)",
      [new Date().toISOString(), new Date().toISOString()]
    );
  });

  afterEach(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('adds stock, keeps the price paid and averages the unit cost', () => {
    const entry = service.recordPurchase({ itemId, quantity: 10, unitCost: 120, supplierName: 'Nile Dental', createdBy: userId });
    expect(entry.totalCost).toBe(1200);
    const item = db.executeQueryOne<any>('SELECT current_quantity, unit_cost FROM inventory_items WHERE id = ?', [itemId]);
    expect(item.current_quantity).toBe(20);
    expect(item.unit_cost).toBe(110);
    const tx = db.executeQueryOne<any>("SELECT quantity_change, transaction_type FROM inventory_transactions WHERE reference_id = ?", [entry.id]);
    expect(tx.transaction_type).toBe('Addition');
    expect(tx.quantity_change).toBe(10);
  });

  it('summarises spend and stock value, and reuses a supplier by name', () => {
    service.recordPurchase({ itemId, quantity: 5, unitCost: 100, supplierName: 'Nile Dental', createdBy: userId });
    service.recordPurchase({ itemId, quantity: 5, unitCost: 100, supplierName: 'Nile Dental', createdBy: userId });
    const summary = service.getSummary();
    expect(summary.spentThisMonth).toBe(1000);
    expect(summary.stockValue).toBe(2000);
    expect(summary.bySupplier).toEqual([{ supplierName: 'Nile Dental', total: 1000 }]);
    expect(service.listSuppliers()).toEqual(['Nile Dental']);
  });

  it('rejects bad input and changes nothing', () => {
    expect(() => service.recordPurchase({ itemId, quantity: 0, unitCost: 5, createdBy: userId })).toThrow();
    expect(() => service.recordPurchase({ itemId, quantity: 1, unitCost: -1, createdBy: userId })).toThrow();
    expect(() => service.recordPurchase({ itemId: 'nope', quantity: 1, unitCost: 1, createdBy: userId })).toThrow('الصنف');
    expect(service.listPurchases()).toHaveLength(0);
  });
});
