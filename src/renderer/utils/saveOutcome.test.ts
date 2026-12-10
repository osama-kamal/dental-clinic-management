/** @jest-environment jsdom */
import { classifySaveResult, reconcileChart, sameChart } from './saveOutcome';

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

  test('a lost save is reconciled as landed, safe to resend, or a conflict', () => {
    const base = { adult: { 11: { status: 'Healthy' } }, child: {} };
    const pending = { adult: { 11: { status: 'Filled' } }, child: {} };
    // The host already holds our pending edits: the save landed.
    expect(reconcileChart(pending, base, pending)).toBe('saved');
    // The host still holds what we last saw saved: nobody else wrote, resending is safe.
    expect(reconcileChart(base, base, pending)).toBe('resend');
    // The host holds something neither of us wrote: another edit. Never write over it.
    const otherEdit = { adult: { 11: { status: 'Healthy' }, 12: { status: 'Filled' } }, child: {} };
    expect(reconcileChart(otherEdit, base, pending)).toBe('conflict');
  });

  test('a reloaded chart is recognised when it already holds the pending edits', () => {
    const pending = { adult: { 11: { status: 'Filled', note: 'حشو' } }, child: {} };
    const reloaded = { child: {}, adult: { 11: { note: 'حشو', status: 'Filled' } } };
    expect(sameChart(pending, reloaded)).toBe(true);
    expect(sameChart(pending, { adult: { 11: { status: 'Filled' } }, child: {} })).toBe(false);
  });
});
