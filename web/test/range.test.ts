import { describe, expect, test } from 'vitest';
import { DEFAULT_RANGE, resolveRange, validateRangeSearch } from '../src/lib/range';

describe('validateRangeSearch', () => {
  test('accepts presets', () => {
    expect(validateRangeSearch({ range: '6h' })).toEqual({ range: '6h' });
  });

  test('accepts a valid custom range', () => {
    const search = { range: 'custom', from: '2026-12-08T10:00:00Z', to: '2026-12-08T12:00:00Z' };
    expect(validateRangeSearch(search)).toEqual(search);
  });

  test.each([
    [{}],
    [{ range: '7d' }],
    [{ range: 'toString' }],
    [{ range: 'custom', from: 'yesterday', to: '2026-12-08T12:00:00Z' }],
    [{ range: 'custom', from: '2026-12-08T12:00:00Z', to: '2026-12-08T10:00:00Z' }],
  ])('falls back to the default for %j', (search) => {
    expect(validateRangeSearch(search)).toEqual(DEFAULT_RANGE);
  });
});

describe('resolveRange', () => {
  test('a preset ends at now, rounded down to the minute', () => {
    expect(resolveRange({ range: '1h' }, new Date('2026-12-08T12:34:56.789Z'))).toEqual({
      from: '2026-12-08T11:34:00.000Z',
      to: '2026-12-08T12:34:00.000Z',
    });
  });

  test('a custom range is normalized to UTC', () => {
    expect(
      resolveRange(
        { range: 'custom', from: '2026-12-08T05:00:00-05:00', to: '2026-12-08T12:00:00Z' },
        new Date(),
      ),
    ).toEqual({ from: '2026-12-08T10:00:00.000Z', to: '2026-12-08T12:00:00.000Z' });
  });
});
