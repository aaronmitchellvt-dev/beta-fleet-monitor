import type { AircraftSummary, AlertDto } from '@bfm/shared';
import { handleApiRequest } from '../src/lib/api/routes';
import type { ReadRepo, ResolveAlertResult, TelemetryQuery } from '../src/lib/api/read-repo';
import { InvalidCursorError } from '../src/lib/api/read-repo';

const NOW = new Date('2026-12-08T12:00:00.000Z');
const silent = { error: () => {} };

const aircraft: AircraftSummary = { aircraftId: 'A-101', baseId: 'BASE-BTV', latest: null };
const alert: AlertDto = {
  aircraftId: 'A-101',
  baseId: 'BASE-BTV',
  alertType: 'OVERTEMP',
  severity: 'CRITICAL',
  status: 'RESOLVED',
  raisedAt: '2026-12-08T11:00:00.000Z',
  resolvedAt: NOW.toISOString(),
  value: 67,
  message: 'hot',
};

/** Records calls; every method returns empty/benign data unless overridden. */
function fakeRepo(overrides: Partial<ReadRepo> = {}): ReadRepo & { calls: unknown[][] } {
  const calls: unknown[][] = [];
  const record =
    <T>(name: string, result: T) =>
    async (...args: unknown[]) => {
      calls.push([name, ...args]);
      return result;
    };
  return {
    calls,
    getAircraft: record('getAircraft', aircraft),
    listAircraftAtBase: record('listAircraftAtBase', [aircraft]),
    listChargersAtBase: record('listChargersAtBase', []),
    getTelemetry: record('getTelemetry', { items: [], nextCursor: null }),
    listAircraftSessions: record('listAircraftSessions', []),
    listAircraftAlerts: record('listAircraftAlerts', []),
    listChargerSessions: record('listChargerSessions', []),
    listOpenAlerts: record('listOpenAlerts', [alert]),
    resolveAlert: record<ResolveAlertResult>('resolveAlert', { outcome: 'RESOLVED', alert }),
    ...overrides,
  };
}

function request(
  routeKey: string,
  opts: {
    path?: Record<string, string>;
    query?: Record<string, string>;
    body?: string;
  } = {},
) {
  return {
    routeKey,
    pathParameters: opts.path,
    queryStringParameters: opts.query,
    body: opts.body,
    isBase64Encoded: false,
  };
}

const call = (repo: ReadRepo, req: ReturnType<typeof request>) => handleApiRequest(req, repo, NOW, silent);
const bodyOf = (res: { body?: string }) => JSON.parse(res.body ?? 'null');

test('dispatches by routeKey and wraps lists in { items }', async () => {
  const repo = fakeRepo();
  const res = await call(repo, request('GET /bases/{baseId}/aircraft', { path: { baseId: 'BASE-BTV' } }));

  expect(res.statusCode).toBe(200);
  expect(bodyOf(res)).toEqual({ items: [aircraft] });
  expect(repo.calls).toEqual([['listAircraftAtBase', 'BASE-BTV']]);
});

test('unknown route is 404', async () => {
  expect((await call(fakeRepo(), request('GET /nope'))).statusCode).toBe(404);
});

test('unknown aircraft is 404', async () => {
  const repo = fakeRepo({ getAircraft: async () => undefined });
  const res = await call(repo, request('GET /aircraft/{aircraftId}', { path: { aircraftId: 'A-999' } }));
  expect(res.statusCode).toBe(404);
  expect(bodyOf(res)).toEqual({ error: 'Aircraft A-999 not found' });
});

test('ids with key delimiters are rejected with 400, before reaching the repo', async () => {
  const repo = fakeRepo();
  const res = await call(repo, request('GET /aircraft/{aircraftId}', { path: { aircraftId: 'A#1' } }));
  expect(res.statusCode).toBe(400);
  expect(repo.calls).toEqual([]);
});

describe('telemetry', () => {
  const route = 'GET /aircraft/{aircraftId}/telemetry';
  const path = { aircraftId: 'A-101' };

  test('defaults to the last hour, limit 500', async () => {
    const repo = fakeRepo();
    await call(repo, request(route, { path }));
    const query = repo.calls[0][1] as TelemetryQuery;
    expect(query).toEqual({
      aircraftId: 'A-101',
      from: '2026-12-08T11:00:00.000Z',
      to: '2026-12-08T12:00:00.000Z',
      limit: 500,
      cursor: undefined,
      nowEpochSeconds: NOW.getTime() / 1000,
    });
  });

  test('normalizes from/to and passes limit and cursor through', async () => {
    const repo = fakeRepo();
    await call(
      repo,
      request(route, {
        path,
        query: { from: '2026-12-08T05:00:00-05:00', to: '2026-12-08T11:30:00Z', limit: '10', cursor: 'abc' },
      }),
    );
    expect(repo.calls[0][1]).toMatchObject({
      from: '2026-12-08T10:00:00.000Z',
      to: '2026-12-08T11:30:00.000Z',
      limit: 10,
      cursor: 'abc',
    });
  });

  test.each([
    [{ from: 'yesterday' }],
    [{ limit: '0' }],
    [{ limit: '5000' }],
    [{ from: '2026-12-08T11:00:00Z', to: '2026-12-08T10:00:00Z' }],
  ])('invalid query %j is 400', async (query) => {
    const res = await call(fakeRepo(), request(route, { path, query }));
    expect(res.statusCode).toBe(400);
  });

  test('a bad cursor is 400', async () => {
    const repo = fakeRepo({
      getTelemetry: async () => {
        throw new InvalidCursorError();
      },
    });
    const res = await call(repo, request(route, { path, query: { cursor: 'junk' } }));
    expect(res.statusCode).toBe(400);
  });
});

describe('open alerts', () => {
  test('optional severity filter', async () => {
    const repo = fakeRepo();
    await call(repo, request('GET /alerts'));
    await call(repo, request('GET /alerts', { query: { severity: 'CRITICAL' } }));
    expect(repo.calls).toEqual([
      ['listOpenAlerts', undefined],
      ['listOpenAlerts', 'CRITICAL'],
    ]);
  });

  test('unknown severity is 400', async () => {
    const res = await call(fakeRepo(), request('GET /alerts', { query: { severity: 'PANIC' } }));
    expect(res.statusCode).toBe(400);
  });
});

describe('resolve alert', () => {
  const route = 'POST /aircraft/{aircraftId}/alerts/resolve';
  const path = { aircraftId: 'A-101' };
  const body = JSON.stringify({ raisedAt: '2026-12-08T11:00:00Z', alertType: 'OVERTEMP' });

  test('200 with the resolved alert, stamped with the request time', async () => {
    const repo = fakeRepo();
    const res = await call(repo, request(route, { path, body }));
    expect(res.statusCode).toBe(200);
    expect(bodyOf(res)).toEqual(alert);
    expect(repo.calls[0][1]).toEqual({
      aircraftId: 'A-101',
      raisedAt: '2026-12-08T11:00:00Z',
      alertType: 'OVERTEMP',
      resolvedAt: NOW.toISOString(),
    });
  });

  test.each([
    ['NOT_FOUND', 404],
    ['ALREADY_RESOLVED', 409],
  ] as const)('%s is %i', async (outcome, status) => {
    const repo = fakeRepo({ resolveAlert: async () => ({ outcome }) });
    expect((await call(repo, request(route, { path, body }))).statusCode).toBe(status);
  });

  test.each([['not json'], [JSON.stringify({ raisedAt: 'x', alertType: 'OVERTEMP' })], [JSON.stringify({})]])(
    'bad body %s is 400',
    async (bad) => {
      expect((await call(fakeRepo(), request(route, { path, body: bad }))).statusCode).toBe(400);
    },
  );

  test('decodes a base64-encoded body', async () => {
    const res = await handleApiRequest(
      { ...request(route, { path, body: Buffer.from(body).toString('base64') }), isBase64Encoded: true },
      fakeRepo(),
      NOW,
      silent,
    );
    expect(res.statusCode).toBe(200);
  });
});

test('unexpected errors are 500 without leaking details, and are logged', async () => {
  const logged: string[] = [];
  const repo = fakeRepo({
    listOpenAlerts: async () => {
      throw new Error('secret internal detail');
    },
  });
  const res = await handleApiRequest(request('GET /alerts'), repo, NOW, { error: (l: string) => logged.push(l) });

  expect(res.statusCode).toBe(500);
  expect(res.body).not.toContain('secret');
  expect(logged[0]).toContain('secret internal detail');
});
