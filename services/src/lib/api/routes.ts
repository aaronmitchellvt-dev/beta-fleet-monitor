/**
 * REST API routing. An HTTP API (API Gateway v2) matches the route itself and passes
 * it as event.routeKey, e.g. "GET /aircraft/{aircraftId}", so routing is a plain
 * lookup in this table: no router library. Each route validates its input, calls one
 * ReadRepo method (one access pattern), and returns JSON.
 */
import { AlertType, Severity } from '@bfm/shared';
import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { z } from 'zod';
import { type HttpResponse, json } from '../http';
import { normalizeTimestamp } from '../keys';
import { InvalidCursorError, type ReadRepo } from './read-repo';

const DEFAULT_TELEMETRY_WINDOW_MS = 60 * 60 * 1000;
const DEFAULT_TELEMETRY_LIMIT = 500;
const MAX_TELEMETRY_LIMIT = 1000;
const HISTORY_LIMIT = 50;

/** An error with an HTTP status, turned into a JSON error response. */
export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export interface ApiRequest {
  pathParameters: Record<string, string | undefined>;
  queryStringParameters: Record<string, string | undefined>;
  body: string | undefined;
  now: Date;
}

type Route = (req: ApiRequest, repo: ReadRepo) => Promise<HttpResponse>;

type Logger = Pick<Console, 'error'>;

// IDs end up inside '#'-delimited keys, so only a safe character set is accepted.
const Id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, 'must be 1-64 letters, digits, - or _');
const IsoTime = z.iso.datetime({ offset: true });

const TelemetryParams = z.object({
  from: IsoTime.optional(),
  to: IsoTime.optional(),
  limit: z.coerce.number().int().min(1).max(MAX_TELEMETRY_LIMIT).default(DEFAULT_TELEMETRY_LIMIT),
  cursor: z.string().max(2048).optional(),
});

const AlertsParams = z.object({ severity: Severity.optional() });

const ResolveBody = z.object({ raisedAt: IsoTime, alertType: AlertType });

function parse<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    const detail = result.error.issues
      .map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message))
      .join('; ');
    throw new HttpError(400, `Invalid ${what}: ${detail}`);
  }
  return result.data;
}

function pathId(req: ApiRequest, name: string): string {
  return parse(Id, req.pathParameters[name], name);
}

function parseJsonBody(body: string | undefined): unknown {
  try {
    return JSON.parse(body ?? '');
  } catch {
    throw new HttpError(400, 'Request body must be JSON');
  }
}

export const routes: Record<string, Route> = {
  // AP7: fleet overview
  'GET /bases/{baseId}/aircraft': async (req, repo) =>
    json(200, { items: await repo.listAircraftAtBase(pathId(req, 'baseId')) }),

  // AP8
  'GET /bases/{baseId}/chargers': async (req, repo) =>
    json(200, { items: await repo.listChargersAtBase(pathId(req, 'baseId')) }),

  // AP1
  'GET /aircraft/{aircraftId}': async (req, repo) => {
    const aircraftId = pathId(req, 'aircraftId');
    const aircraft = await repo.getAircraft(aircraftId);
    if (!aircraft) throw new HttpError(404, `Aircraft ${aircraftId} not found`);
    return json(200, aircraft);
  },

  // AP4: defaults to the last hour
  'GET /aircraft/{aircraftId}/telemetry': async (req, repo) => {
    const aircraftId = pathId(req, 'aircraftId');
    const params = parse(TelemetryParams, req.queryStringParameters, 'query parameters');
    const to = normalizeTimestamp(params.to ?? req.now.toISOString());
    const from = normalizeTimestamp(
      params.from ?? new Date(Date.parse(to) - DEFAULT_TELEMETRY_WINDOW_MS).toISOString(),
    );
    if (from > to) throw new HttpError(400, '`from` must not be after `to`');

    const page = await repo.getTelemetry({
      aircraftId,
      from,
      to,
      limit: params.limit,
      cursor: params.cursor,
      nowEpochSeconds: Math.floor(req.now.getTime() / 1000),
    });
    return json(200, page);
  },

  // AP5
  'GET /aircraft/{aircraftId}/sessions': async (req, repo) =>
    json(200, { items: await repo.listAircraftSessions(pathId(req, 'aircraftId'), HISTORY_LIMIT) }),

  // AP6
  'GET /aircraft/{aircraftId}/alerts': async (req, repo) =>
    json(200, { items: await repo.listAircraftAlerts(pathId(req, 'aircraftId'), HISTORY_LIMIT) }),

  // AP10
  'GET /chargers/{chargerId}/sessions': async (req, repo) =>
    json(200, { items: await repo.listChargerSessions(pathId(req, 'chargerId'), HISTORY_LIMIT) }),

  // AP11 / AP12
  'GET /alerts': async (req, repo) => {
    const { severity } = parse(AlertsParams, req.queryStringParameters, 'query parameters');
    return json(200, { items: await repo.listOpenAlerts(severity) });
  },

  // W4
  'POST /aircraft/{aircraftId}/alerts/resolve': async (req, repo) => {
    const aircraftId = pathId(req, 'aircraftId');
    const body = parse(ResolveBody, parseJsonBody(req.body), 'body');
    const result = await repo.resolveAlert({
      aircraftId,
      raisedAt: body.raisedAt,
      alertType: body.alertType,
      resolvedAt: req.now.toISOString(),
    });
    switch (result.outcome) {
      case 'RESOLVED':
        return json(200, result.alert);
      case 'NOT_FOUND':
        throw new HttpError(404, 'Alert not found');
      case 'ALREADY_RESOLVED':
        throw new HttpError(409, 'Alert is already resolved');
    }
  },
};

export async function handleApiRequest(
  event: Pick<
    APIGatewayProxyEventV2,
    'routeKey' | 'pathParameters' | 'queryStringParameters' | 'body' | 'isBase64Encoded'
  >,
  repo: ReadRepo,
  now: Date = new Date(),
  log: Logger = console,
): Promise<HttpResponse> {
  const route = routes[event.routeKey];
  if (!route) return json(404, { error: 'Not found' });

  try {
    return await route(
      {
        pathParameters: event.pathParameters ?? {},
        queryStringParameters: event.queryStringParameters ?? {},
        body:
          event.body !== undefined && event.isBase64Encoded
            ? Buffer.from(event.body, 'base64').toString('utf8')
            : event.body,
        now,
      },
      repo,
    );
  } catch (err) {
    if (err instanceof HttpError) return json(err.statusCode, { error: err.message });
    if (err instanceof InvalidCursorError) return json(400, { error: err.message });
    // Unexpected: log the detail, but don't leak internals to the client.
    log.error(
      JSON.stringify({
        routeKey: event.routeKey,
        error: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
      }),
    );
    return json(500, { error: 'Internal error' });
  }
}
