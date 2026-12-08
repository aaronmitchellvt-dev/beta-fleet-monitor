/**
 * Persistence port for the REST API. db-read.ts implements it with DynamoDB;
 * route tests use an in-memory fake. Each method is one access pattern from
 * docs/access-patterns.md.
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

export interface TelemetryQuery {
  aircraftId: string;
  /** Normalized ISO-8601, inclusive. */
  from: string;
  /** Normalized ISO-8601, inclusive. */
  to: string;
  limit: number;
  /** Opaque cursor from a previous page's nextCursor. */
  cursor?: string;
  /** Epoch seconds: readings whose ttl has passed are hidden (TTL deletion is eventual). */
  nowEpochSeconds: number;
}

export interface ResolveAlertInput {
  aircraftId: string;
  raisedAt: string;
  alertType: AlertType;
  resolvedAt: string;
}

export type ResolveAlertResult =
  | { outcome: 'RESOLVED'; alert: AlertDto }
  | { outcome: 'NOT_FOUND' }
  | { outcome: 'ALREADY_RESOLVED' };

export interface ReadRepo {
  /** AP1 */
  getAircraft(aircraftId: string): Promise<AircraftSummary | undefined>;
  /** AP7 */
  listAircraftAtBase(baseId: string): Promise<AircraftSummary[]>;
  /** AP8 */
  listChargersAtBase(baseId: string): Promise<ChargerDto[]>;
  /** AP4 */
  getTelemetry(query: TelemetryQuery): Promise<Page<TelemetryPoint>>;
  /** AP5, newest first */
  listAircraftSessions(aircraftId: string, limit: number): Promise<ChargingSessionDto[]>;
  /** AP6, newest first */
  listAircraftAlerts(aircraftId: string, limit: number): Promise<AlertDto[]>;
  /** AP10, newest first */
  listChargerSessions(chargerId: string, limit: number): Promise<ChargingSessionDto[]>;
  /** AP11 (all) / AP12 (one severity): most severe first, newest first within a severity */
  listOpenAlerts(severity?: Severity): Promise<AlertDto[]>;
  /** W4 */
  resolveAlert(input: ResolveAlertInput): Promise<ResolveAlertResult>;
}

/** Thrown when a client-supplied cursor can't be decoded or doesn't belong to the query. */
export class InvalidCursorError extends Error {
  constructor() {
    super('Invalid cursor');
    this.name = 'InvalidCursorError';
  }
}
