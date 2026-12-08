/**
 * The aircraft detail page's time range lives in the URL (?range=6h, or
 * ?range=custom&from=...&to=...), so a view can be shared or bookmarked and the back
 * button works. parseRangeSearch turns untrusted query-string values into a typed object,
 * falling back to the default.
 *
 * Plain TypeScript instead of zod, so the validator adds nothing to the browser bundle.
 */
import type { SearchSchemaInput } from '@tanstack/react-router';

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

/** What a link may pass: every field optional, so links to the page need no search params. */
export interface RangeSearchInput {
  range?: unknown;
  from?: unknown;
  to?: unknown;
}

/** Untrusted query-string values in, a valid range out (or the default). */
export function parseRangeSearch(search: RangeSearchInput): RangeSearch {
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
 * The route's validateSearch. The SearchSchemaInput tag tells TanStack Router to use
 * RangeSearchInput (all optional) as what links must pass; without it the router
 * assumes input = output and every link would have to spell out ?range=.
 */
export const validateRangeSearch = (search: RangeSearchInput & SearchSchemaInput): RangeSearch =>
  parseRangeSearch(search);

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
