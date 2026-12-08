import type { TelemetryPoint } from '@bfm/shared';
import { expect, test, vi } from 'vitest';
import { ApiError, createApi } from '../src/api/client';

const point = (timestamp: string): TelemetryPoint => ({
  timestamp,
  soc: 50,
  soh: 95,
  cellTempMaxC: 30,
  packVoltageV: 725,
  packCurrentA: 0,
  status: 'IDLE',
});

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('follows nextCursor until the last page', async () => {
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(jsonResponse({ items: [point('a')], nextCursor: 'c1' }))
    .mockResolvedValueOnce(jsonResponse({ items: [point('b')], nextCursor: null }));
  const api = createApi('https://api.test', fetchMock);

  const series = await api.getTelemetrySeries('A-101', '2026-12-08T10:00:00Z', '2026-12-08T11:00:00Z');

  expect(series).toEqual({ points: [point('a'), point('b')], truncated: false });
  expect(String(fetchMock.mock.calls[1][0])).toContain('cursor=c1');
});

test('stops at the page cap and reports truncation', async () => {
  const fetchMock = vi.fn<typeof fetch>(async () => jsonResponse({ items: [point('x')], nextCursor: 'more' }));
  const api = createApi('https://api.test', fetchMock);

  const series = await api.getTelemetrySeries('A-101', 'f', 't', 3);

  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(series.truncated).toBe(true);
});

test('maps error responses to ApiError with the API message', async () => {
  const api = createApi('https://api.test', async () => jsonResponse({ error: 'Aircraft A-9 not found' }, 404));
  await expect(api.getAircraft('A-9')).rejects.toEqual(new ApiError(404, 'Aircraft A-9 not found'));
});

test('encodes path segments', async () => {
  const fetchMock = vi.fn<typeof fetch>(async () => jsonResponse({ items: [] }));
  await createApi('https://api.test', fetchMock).listChargerSessions('C/1');
  expect(fetchMock.mock.calls[0][0]).toBe('https://api.test/chargers/C%2F1/sessions');
});
