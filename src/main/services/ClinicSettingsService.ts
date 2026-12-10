import { DatabaseManager } from '../../database/DatabaseManager';
import { logger } from '../utils/logger';

export interface ClinicSettings {
  name: string;
  address?: string;
  phone?: string;
  /** Base64 image data for the clinic logo, or null when none is set. */
  logoData?: string | null;
  logoType?: string | null;
  /** ISO code such as EGP or USD. */
  currencyCode: string;
  /** What is printed next to an amount, such as ج.م. */
  currencySymbol: string;
  /** Percent, 0-100. Used as the default on a new invoice. */
  taxRate: number;
  updatedAt?: string;
}

const LOGO_TYPES = ['image/png', 'image/jpeg'];

/**
 * The clinic's own identity: what the invoice header says, which currency the clinic bills
 * in, and the tax it charges by default. One row, edited from the settings screen.
 */
export class ClinicSettingsService {
  constructor(private db: DatabaseManager) {}

  getSettings(): ClinicSettings {
    const row = this.db.executeQueryOne<any>("SELECT * FROM clinic_settings WHERE id = 'clinic'");
    if (!row) {
      // Migration 7 seeds the row; this keeps a hand-edited database working.
      return {
        name: 'عيادة الأسنان',
        currencyCode: 'EGP',
        currencySymbol: 'ج.م',
        taxRate: 0,
      };
    }
    return {
      name: row.name,
      address: row.address || undefined,
      phone: row.phone || undefined,
      logoData: row.logo_data || null,
      logoType: row.logo_type || null,
      currencyCode: row.currency_code,
      currencySymbol: row.currency_symbol,
      taxRate: Number(row.tax_rate || 0),
      updatedAt: row.updated_at,
    };
  }

  updateSettings(input: Partial<ClinicSettings>): ClinicSettings {
    const current = this.getSettings();
    const name = (input.name ?? current.name).trim();
    if (!name) throw new Error('Clinic name is required');

    const currencyCode = (input.currencyCode ?? current.currencyCode).trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(currencyCode)) {
      throw new Error('Currency code must be three letters, such as EGP or USD');
    }
    const currencySymbol = (input.currencySymbol ?? current.currencySymbol).trim();
    if (!currencySymbol) throw new Error('Currency symbol is required');

    const taxRate = Number(input.taxRate ?? current.taxRate);
    if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100) {
      throw new Error('Tax rate must be between 0 and 100');
    }

    const logoData = input.logoData === undefined ? current.logoData ?? null : input.logoData;
    const logoType = input.logoType === undefined ? current.logoType ?? null : input.logoType;
    if (logoData && logoType && !LOGO_TYPES.includes(logoType)) {
      throw new Error('Logo must be a PNG or JPEG image');
    }
    // The logo travels inside the settings row, so keep it small.
    if (logoData && logoData.length > 2_000_000) {
      throw new Error('Logo is too large. Use an image under about 1.5 MB.');
    }

    const now = new Date().toISOString();
    this.db.executeUpdate(
      `UPDATE clinic_settings SET
        name = ?, address = ?, phone = ?, logo_data = ?, logo_type = ?,
        currency_code = ?, currency_symbol = ?, tax_rate = ?, updated_at = ?
       WHERE id = 'clinic'`,
      [
        name,
        (input.address ?? current.address ?? '').trim() || null,
        (input.phone ?? current.phone ?? '').trim() || null,
        logoData,
        logoType,
        currencyCode,
        currencySymbol,
        taxRate,
        now,
      ]
    );
    logger.info('Clinic settings updated', { name, currencyCode, taxRate });
    return this.getSettings();
  }
}
