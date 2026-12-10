/**
 * What a save attempt actually told us.
 *
 * - `saved`: the host answered and the record is written.
 * - `failed`: the host answered and refused (validation, revision conflict). Nothing was written,
 *   so the edits on screen are still the only copy.
 * - `unknown`: no usable answer (connection dropped, request timed out). The save may or may not
 *   have landed; the screen must say so instead of claiming either.
 */
export type SaveOutcome = 'saved' | 'failed' | 'unknown';

export function classifySaveResult(result: any): SaveOutcome {
  if (result && result.success === true && result.data) return 'saved';
  if (result && result.success === false) return 'failed';
  return 'unknown';
}

/** Whether a reloaded chart already contains the edits that were on screen when the save was lost. */
export function sameChart(a: unknown, b: unknown): boolean {
  const normalise = (value: unknown): string => {
    if (value === null || value === undefined) return '';
    if (Array.isArray(value)) return `[${value.map(normalise).sort().join(',')}]`;
    if (typeof value === 'object') {
      const entries = Object.entries(value as Record<string, unknown>)
        .filter(([, v]) => v !== undefined && v !== null && v !== '')
        .sort(([x], [y]) => x.localeCompare(y));
      return `{${entries.map(([k, v]) => `${k}:${normalise(v)}`).join(',')}}`;
    }
    return String(value);
  };
  return normalise(a) === normalise(b);
}
