import { useEffect, useState } from 'react';
import { ipcClient } from '../../api/ipcClient';

/** Stored category values stay in English (existing data); only the label is Arabic. */
const CATEGORY_LABELS: Record<string, string> = {
  'Dental Materials': 'مواد أسنان',
  Instruments: 'أدوات',
  Medications: 'أدوية',
  Consumables: 'مستهلكات',
  Equipment: 'أجهزة',
  'Office Supplies': 'مستلزمات مكتبية',
};
export const categoryLabel = (c: string): string => CATEGORY_LABELS[c] || c;

const TYPE_LABELS: Record<string, string> = {
  Addition: 'إضافة',
  Purchase: 'شراء',
  Restock: 'تعبئة مخزون',
  Adjustment: 'تعديل',
  Usage: 'استهلاك',
  Damage: 'تالف',
  Expired: 'منتهي الصلاحية',
  Transfer: 'نقل',
};
export const transactionTypeLabel = (t: string): string => TYPE_LABELS[t] || t;

/** The clinic's own currency symbol from Settings (the same one invoices use). Numbers are never converted. */
export function useCurrencySymbol(): string {
  const [symbol, setSymbol] = useState('');
  useEffect(() => {
    let live = true;
    ipcClient.getClinicSettings().then((res) => {
      if (live && res.success && res.data) setSymbol((res.data as any).currencySymbol || '');
    });
    return () => {
      live = false;
    };
  }, []);
  return symbol;
}

export const formatMoney = (n: number, symbol: string): string =>
  `${(n || 0).toLocaleString('ar-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${symbol}`.trim();
