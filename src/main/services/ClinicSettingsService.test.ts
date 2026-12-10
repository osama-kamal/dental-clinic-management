import { randomUUID } from 'crypto';
import fs from 'fs';
import path from 'path';
import { DatabaseManager } from '../../database/DatabaseManager';
import { ClinicSettingsService } from './ClinicSettingsService';

describe('ClinicSettingsService', () => {
  let db: DatabaseManager;
  let service: ClinicSettingsService;
  const testDbPath = path.join(__dirname, '../../test-data/clinic-settings-test.db');

  beforeEach(async () => {
    for (const suffix of ['', '-shm', '-wal']) {
      if (fs.existsSync(`${testDbPath}${suffix}`)) fs.unlinkSync(`${testDbPath}${suffix}`);
    }
    db = new DatabaseManager(testDbPath);
    await db.initialize();
    service = new ClinicSettingsService(db);
  });

  afterEach(() => db.close());

  it('seeds a clinic row the invoice can use', () => {
    const settings = service.getSettings();
    expect(settings.name).toBeTruthy();
    expect(settings.currencyCode).toMatch(/^[A-Z]{3}$/);
    expect(settings.currencySymbol).toBeTruthy();
    expect(settings.taxRate).toBe(0);
  });

  it('saves name, address, currency and tax', () => {
    const saved = service.updateSettings({
      name: 'عيادة النور',
      address: '١٥ شارع الجمهورية، القاهرة',
      phone: '0100 111 2222',
      currencyCode: 'egp',
      currencySymbol: 'ج.م',
      taxRate: 14,
    });

    expect(saved.name).toBe('عيادة النور');
    expect(saved.address).toContain('القاهرة');
    expect(saved.currencyCode).toBe('EGP');
    expect(saved.taxRate).toBe(14);
    expect(service.getSettings().name).toBe('عيادة النور');
  });

  it('keeps a logo and rejects a bad one', () => {
    const logo = Buffer.from('fake-png').toString('base64');
    const saved = service.updateSettings({ logoData: logo, logoType: 'image/png' });
    expect(saved.logoData).toBe(logo);
    expect(saved.logoType).toBe('image/png');

    expect(() => service.updateSettings({ logoData: logo, logoType: 'image/gif' })).toThrow(/PNG or JPEG/i);
  });

  it('rejects an empty name, a bad currency and a bad tax rate', () => {
    expect(() => service.updateSettings({ name: '   ' })).toThrow(/name/i);
    expect(() => service.updateSettings({ currencyCode: 'EG' })).toThrow(/three letters/i);
    expect(() => service.updateSettings({ taxRate: 140 })).toThrow(/tax/i);
  });

  it('leaves fields alone when they are not sent', () => {
    service.updateSettings({ name: 'عيادة النور', currencySymbol: 'ج.م', taxRate: 10 });
    const after = service.updateSettings({ address: 'الجيزة' });
    expect(after.name).toBe('عيادة النور');
    expect(after.taxRate).toBe(10);
    expect(after.address).toBe('الجيزة');
  });
});
