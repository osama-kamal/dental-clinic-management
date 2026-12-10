/**
 * Adult / child dentition for the dental chart.
 *
 * The odontogram library keeps one 32-slot chart and draws a primary (milk) tooth in the
 * slot its permanent successor will occupy. A patient therefore has two charts: the
 * permanent one and the primary one, and the screen shows whichever dentition is selected.
 * Both live in the same stored record so a single save keeps them together.
 */

export type Dentition = 'permanent' | 'primary';

/** FDI slots that carry a primary tooth: 55-51, 61-65, 75-71, 85-81. */
export const PRIMARY_POSITIONS = new Set([
  11, 12, 13, 14, 15,
  21, 22, 23, 24, 25,
  31, 32, 33, 34, 35,
  41, 42, 43, 44, 45,
]);

export const DENTITIONS: Array<{ id: Dentition; label: string; count: number }> = [
  { id: 'permanent', label: 'أسنان دائمة', count: 32 },
  { id: 'primary', label: 'أسنان لبنية', count: 20 },
];

/** FDI number a primary tooth carries: 11 -> 51, 21 -> 61, 31 -> 71, 41 -> 81. */
export function milkNumber(slot: number): number {
  const quadrant = Math.floor(slot / 10);
  return (quadrant === 1 ? 5 : quadrant === 2 ? 6 : quadrant === 3 ? 7 : 8) * 10 + (slot % 10);
}

/** The number the chart shows for a slot: a primary tooth is numbered 51-85. */
export function displayedTooth(slot: number, dentition: Dentition = 'permanent'): number {
  return dentition === 'primary' && PRIMARY_POSITIONS.has(slot) ? milkNumber(slot) : slot;
}

export interface ChartBundle {
  version: 2;
  /** Which dentition the screen was showing, so reopening lands on the same one. */
  dentition: Dentition;
  charts: Record<Dentition, any | null>;
}

/** Reads a stored record: the current bundle, or a chart saved before the toggle existed. */
export function readChart(stored: any): ChartBundle {
  if (stored && typeof stored === 'object' && stored.charts && typeof stored.charts === 'object') {
    return {
      version: 2,
      dentition: stored.dentition === 'primary' ? 'primary' : 'permanent',
      charts: {
        permanent: stored.charts.permanent ?? null,
        primary: stored.charts.primary ?? null,
      },
    };
  }
  // A chart from before the toggle: it is a permanent chart.
  return { version: 2, dentition: 'permanent', charts: { permanent: stored ?? null, primary: null } };
}

/**
 * A child's chart: the 20 primary teeth, and nothing where only permanent teeth sit.
 *
 * Applied to a freshly mounted chart (the library's defaults), so every tooth it keeps is
 * an untouched one; only the base tooth type changes.
 */
export function asPrimaryChart(payload: any): any {
  const teeth: Record<string, any> = {};
  for (const [slot, tooth] of Object.entries(payload?.teeth ?? {})) {
    teeth[slot] = {
      ...(tooth as any),
      toothSelection: PRIMARY_POSITIONS.has(Number(slot)) ? 'milktooth' : 'none',
    };
  }
  return { ...payload, teeth };
}

const PRIMARY_POSITION_NAMES = ['', 'قاطع مركزي', 'قاطع جانبي', 'ناب', 'ضرس أول', 'ضرس ثانٍ'];
const PERMANENT_POSITION_NAMES = [
  '', 'قاطع مركزي', 'قاطع جانبي', 'ناب', 'ضاحك أول', 'ضاحك ثانٍ', 'ضرس أول', 'ضرس ثانٍ', 'ضرس العقل',
];

/**
 * Arabic name of a tooth from its displayed FDI number: position + jaw + side.
 * Primary teeth are numbered 51-85, permanent ones 11-48.
 */
export function toothName(fdi: number, dentition: Dentition = 'permanent'): string {
  const quadrant = Math.floor(fdi / 10);
  const position = fdi % 10;
  if (dentition === 'primary') {
    const jaw = quadrant === 5 || quadrant === 6 ? 'علوي' : 'سفلي';
    const side = quadrant === 5 || quadrant === 8 ? 'أيمن' : 'أيسر';
    return `${PRIMARY_POSITION_NAMES[position] || ''} ${jaw} ${side}`.trim();
  }
  const jaw = quadrant === 1 || quadrant === 2 ? 'علوي' : 'سفلي';
  const side = quadrant === 1 || quadrant === 4 ? 'أيمن' : 'أيسر';
  return `${PERMANENT_POSITION_NAMES[position] || ''} ${jaw} ${side}`.trim();
}
