/** @jest-environment jsdom */
import { classifySaveResult, sameChart } from './saveOutcome';

describe('save outcome', () => {
  test('a host answer that wrote the record is a save', () => {
    expect(classifySaveResult({ success: true, data: { revision: 3 } })).toBe('saved');
  });

  test('a host answer that refused is a failure, not an unknown', () => {
    expect(classifySaveResult({ success: false, error: 'تعارض في النسخة' })).toBe('failed');
  });

  test('no answer at all is an unknown outcome', () => {
    expect(classifySaveResult(undefined)).toBe('unknown');
    expect(classifySaveResult({ success: true })).toBe('unknown');
    expect(classifySaveResult({ error: 'boom' })).toBe('unknown');
  });

  test('a reloaded chart is recognised when it already holds the pending edits', () => {
    const pending = { adult: { 11: { status: 'Filled', note: 'حشو' } }, child: {} };
    const reloaded = { child: {}, adult: { 11: { note: 'حشو', status: 'Filled' } } };
    expect(sameChart(pending, reloaded)).toBe(true);
    expect(sameChart(pending, { adult: { 11: { status: 'Filled' } }, child: {} })).toBe(false);
  });
});
