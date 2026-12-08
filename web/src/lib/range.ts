/**
 * The aircraft detail page's time range lives in the URL (?range=6h, or
 * ?range=custom&from=...&to=...), so a view can be shared or bookmarked and the back
 * button works. validateRangeSearch is the route's validateSearch: it turns untrusted
 * query-string values into a typed object, falling back to the default.
 *
 * Plain TypeScript instead of zod, so the validator adds nothing to the browser bundle.
 */
export const RANGE_PRESETS = {
  '1h': 60 * 60 * 1000,
  '6h': 6 * 60 * 60 * 1000,
  '24h': 24 * 60 * 60 * 1000,
} as const;

export type RangePreset = keyof typeof RANGE_PRESETS;

export type RangeSearch =
  | { range: RangePreset }
  | { range: 'custom'; from: string; to: string };

export const DEFAULT_RANGE: RangeSearch = { range: '1h' };

const isPreset = (value: unknown): value is RangePreset =>
  typeof value === 'string' && Object.hasOwn(RANGE_PRESETS, value);

const isIsoDate = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && !Number.isNaN(Date.parse(value));

export function validateRangeSearch(search: Record<string, unknown>): RangeSearch {
  if (isPreset(search.range)) return { range: search.range };
  if (
    search.range === 'custom' &&
    isIsoDate(search.from) &&
    isIsoDate(search.to) &&
    Date.parse(search.from) < Date.parse(search.to)
  ) {
    return { range: 'custom', from: search.from, to: search.to };
  }
  return DEFAULT_RANGE;
}

/**
 * The concrete [from, to] window. For presets, `now` is rounded down to the minute
 * so re-renders within a minute reuse the same query key (and the cached data).
 */
export function resolveRange(search: RangeSearch, now: Date): { from: string; to: string } {
  if (search.range === 'custom') {
    return { from: new Date(search.from).toISOString(), to: new Date(search.to).toISOString() };
  }
  const to = Math.floor(now.getTime() / 60_000) * 60_000;
  return {
    from: new Date(to - RANGE_PRESETS[search.range]).toISOString(),
    to: new Date(to).toISOString(),
  };
}
