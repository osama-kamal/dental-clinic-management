/** Dates in the app are shown in Arabic (Egyptian month names), never in the US mm/dd/yyyy form. */
const DATE_LOCALE = 'ar-EG';

export function formatArabicDate(value?: string | Date | null): string {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(DATE_LOCALE, { day: 'numeric', month: 'long', year: 'numeric' });
}

export function formatArabicTime(value?: string | Date | null): string {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString(DATE_LOCALE, { hour: '2-digit', minute: '2-digit' });
}

/** Age in whole years at today's date. */
export function ageFrom(value?: string | Date | null): number | null {
  if (!value) return null;
  const birth = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(birth.getTime())) return null;
  const today = new Date();
  let age = today.getFullYear() - birth.getFullYear();
  const monthDiff = today.getMonth() - birth.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birth.getDate())) age--;
  return age;
}

/** "38 سنة (14 مارس 1988)" — Arabic age + date, with a singular/plural-safe year word. */
export function formatAgeAndDate(value?: string | Date | null): string {
  const age = ageFrom(value);
  const date = formatArabicDate(value);
  if (age === null || !date) return date || '';
  const years = age === 1 ? 'سنة' : age === 2 ? 'سنتان' : age <= 10 ? 'سنوات' : 'سنة';
  return `${age} ${years} (${date})`;
}
