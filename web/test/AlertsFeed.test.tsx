import type { AlertDto, Severity } from '@bfm/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createMemoryHistory, createRootRoute, createRouter } from '@tanstack/react-router';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Suspense, useState } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { AlertsFeed } from '../src/components/AlertsFeed';

const alert = (aircraftId: string, severity: Severity, raisedAt: string): AlertDto => ({
  aircraftId,
  baseId: 'BASE-BTV',
  alertType: 'OVERTEMP',
  severity,
  status: 'OPEN',
  raisedAt,
  resolvedAt: null,
  value: severity === 'CRITICAL' ? 66 : 56,
  message: `Cell temperature on ${aircraftId}`,
});

let openAlerts: AlertDto[];
let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;

/** A tiny fake of the REST API: GET /alerts[?severity=], POST .../alerts/resolve. */
beforeEach(() => {
  openAlerts = [
    alert('A-103', 'CRITICAL', '2026-12-08T12:00:00.000Z'),
    alert('A-104', 'WARNING', '2026-12-08T11:00:00.000Z'),
  ];
  fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input), 'http://api.test');
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { raisedAt: string };
      const aircraftId = url.pathname.split('/')[2];
      const match = openAlerts.find((a) => a.aircraftId === aircraftId && a.raisedAt === body.raisedAt);
      openAlerts = openAlerts.filter((a) => a !== match);
      return Response.json({ ...match, status: 'RESOLVED' });
    }
    const severity = url.searchParams.get('severity');
    return Response.json({ items: openAlerts.filter((a) => !severity || a.severity === severity) });
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Renders the feed with real Query + Router (the rows contain links). */
function renderFeed() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  function Harness() {
    const [severity, setSeverity] = useState<Severity | undefined>();
    return (
      <Suspense fallback="loading">
        <AlertsFeed severity={severity} onSeverityChange={setSeverity} />
      </Suspense>
    );
  }
  const router = createRouter({
    routeTree: createRootRoute({ component: Harness }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

test('lists open alerts, most severe first', async () => {
  renderFeed();
  const rows = await screen.findAllByRole('row');
  // Header row + 2 alerts, in the order the API returned them.
  expect(rows).toHaveLength(3);
  expect(rows[1].textContent).toContain('A-103');
  expect(rows[2].textContent).toContain('A-104');
});

test('the severity filter asks the API for one severity', async () => {
  renderFeed();
  await screen.findByText('A-104');

  fireEvent.click(screen.getByRole('button', { name: 'CRITICAL' }));

  await waitFor(() => expect(screen.queryByText('A-104')).toBeNull());
  expect(screen.getByText('A-103')).toBeTruthy();
  expect(fetchMock.mock.calls.some(([url]) => String(url).includes('severity=CRITICAL'))).toBe(true);
});

test('resolving removes the row and posts the alert identity', async () => {
  renderFeed();
  await screen.findByText('A-103');

  fireEvent.click(screen.getByRole('button', { name: 'Resolve OVERTEMP on A-103' }));

  await waitFor(() => expect(screen.queryByText('A-103')).toBeNull());
  const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST');
  expect(String(post?.[0])).toContain('/aircraft/A-103/alerts/resolve');
  expect(JSON.parse(String(post?.[1]?.body))).toEqual({
    raisedAt: '2026-12-08T12:00:00.000Z',
    alertType: 'OVERTEMP',
  });
  // Still gone after the refetch that follows the mutation.
  await waitFor(() => expect(fetchMock.mock.calls.filter(([, i]) => !i?.method).length).toBeGreaterThan(1));
  expect(screen.queryByText('A-103')).toBeNull();
});
