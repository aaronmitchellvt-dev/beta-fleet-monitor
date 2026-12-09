/**
 * Typed client for the fleet REST API. One function per route.
 *
 * Response types come from @bfm/shared with `import type`: they exist only at compile
 * time, so the shared package's zod schemas never reach the browser bundle.
 */
import type {
  AircraftSummary,
  AlertDto,
  AlertType,
  ChargerDto,
  ChargingSessionDto,
  Page,
  Severity,
  TelemetryPoint,
} from '@bfm/shared';

/** A non-2xx response. `status` lets callers treat 404 or 409 specially. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

type Fetch = typeof fetch;

export interface TelemetrySeries {
  points: TelemetryPoint[];
  /** True if the page cap was hit before the range was exhausted. */
  truncated: boolean;
}

export function createApi(baseUrl: string, fetchImpl: Fetch = (...args) => fetch(...args)) {
  async function request<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await fetchImpl(`${baseUrl}${path}`, init);
    if (!response.ok) {
      let message = `${response.status} ${response.statusText}`;
      try {
        const body = (await response.json()) as { error?: string };
        if (body.error) message = body.error;
      } catch {
        // Not JSON: keep the status line.
      }
      throw new ApiError(response.status, message);
    }
    return (await response.json()) as T;
  }

  const enc = encodeURIComponent;
  const items = <T>(path: string) => request<{ items: T[] }>(path).then((r) => r.items);

  async function getTelemetryPage(
    aircraftId: string,
    from: string,
    to: string,
    cursor?: string,
  ): Promise<Page<TelemetryPoint>> {
    const params = new URLSearchParams({ from, to, limit: '1000' });
    if (cursor) params.set('cursor', cursor);
    return request(`/aircraft/${enc(aircraftId)}/telemetry?${params}`);
  }

  return {
    listAircraftAtBase: (baseId: string) => items<AircraftSummary>(`/bases/${enc(baseId)}/aircraft`),
    listChargersAtBase: (baseId: string) => items<ChargerDto>(`/bases/${enc(baseId)}/chargers`),
    getAircraft: (aircraftId: string) => request<AircraftSummary>(`/aircraft/${enc(aircraftId)}`),
    listAircraftSessions: (aircraftId: string) =>
      items<ChargingSessionDto>(`/aircraft/${enc(aircraftId)}/sessions`),
    listAircraftAlerts: (aircraftId: string) => items<AlertDto>(`/aircraft/${enc(aircraftId)}/alerts`),
    listChargerSessions: (chargerId: string) =>
      items<ChargingSessionDto>(`/chargers/${enc(chargerId)}/sessions`),
    listOpenAlerts: (severity?: Severity) =>
      items<AlertDto>(`/alerts${severity ? `?severity=${enc(severity)}` : ''}`),

    getTelemetryPage,

    /**
     * Every reading in [from, to], following nextCursor. The API returns at most 1,000
     * readings per page; 24 h at one reading per 15 s is ~5,800, so this usually takes
     * several requests. Capped so a huge range can't fire unbounded requests.
     */
    async getTelemetrySeries(
      aircraftId: string,
      from: string,
      to: string,
      maxPages = 10,
    ): Promise<TelemetrySeries> {
      const points: TelemetryPoint[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < maxPages; page++) {
        const result = await getTelemetryPage(aircraftId, from, to, cursor);
        points.push(...result.items);
        if (!result.nextCursor) return { points, truncated: false };
        cursor = result.nextCursor;
      }
      return { points, truncated: true };
    },

    resolveAlert: (alert: { aircraftId: string; raisedAt: string; alertType: AlertType }) =>
      request<AlertDto>(`/aircraft/${enc(alert.aircraftId)}/alerts/resolve`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ raisedAt: alert.raisedAt, alertType: alert.alertType }),
      }),
  };
}

export type Api = ReturnType<typeof createApi>;

const apiUrl = import.meta.env.VITE_API_URL as string | undefined;

/** The app's API client, configured from VITE_API_URL (see web/.env.example). */
export const api = createApi(apiUrl ?? '');
