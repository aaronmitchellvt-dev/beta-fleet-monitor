/**
 * Ingestion logic for one telemetry reading (write pattern W1 in docs/access-patterns.md).
 *
 * SQS delivers at least once and out of order, so this must be safe to run twice
 * and safe to run with an older reading after a newer one:
 *   1. Put the TELEMETRY item. Idempotent: same key + same data.
 *   2. Read META (previous latest). If it's as new or newer, stop here (STALE).
 *   3. Compute edge-triggered alerts against the previous alert levels.
 *   4. One transaction: update META.latest only if it hasn't changed since step 2
 *      (optimistic lock), and put the new alerts. All or nothing.
 * If step 4's condition fails, another invocation got there first: throw, let SQS
 * retry, and the retry recomputes against fresh state.
 */
import type { AircraftStatus, TelemetryMessage } from '@bfm/shared';
import { type AlertLevels, type AlertToRaise, alertLevels, alertsToRaise } from './alerts';
import { normalizeTimestamp } from './keys';

const TELEMETRY_TTL_SECONDS = 7 * 24 * 60 * 60;

export interface LatestState {
  updatedAt: string;
  soc: number;
  soh: number;
  cellTempMaxC: number;
  packVoltageV: number;
  packCurrentA: number;
  status: AircraftStatus;
  /** Stored so the next reading can detect threshold crossings. */
  alertLevels: AlertLevels;
}

export interface AircraftMeta {
  aircraftId: string;
  baseId: string;
  latest?: LatestState;
}

export interface TelemetryRecord extends TelemetryMessage {
  /** Normalized ISO-8601 (UTC, ms precision). */
  timestamp: string;
  /** Epoch seconds; DynamoDB TTL deletes the item after this. */
  ttl: number;
}

export interface CommitLatestInput {
  aircraftId: string;
  baseId: string;
  latest: LatestState;
  /** latest.updatedAt as read in step 2; undefined if the aircraft had no latest state. */
  expectedUpdatedAt: string | undefined;
  alerts: AlertToRaise[];
}

/** Persistence port. db.ts implements it with DynamoDB; tests use an in-memory fake. */
export interface FleetRepo {
  putTelemetry(record: TelemetryRecord): Promise<void>;
  getAircraftMeta(aircraftId: string): Promise<AircraftMeta | undefined>;
  /** Must throw ConcurrentUpdateError if META.latest changed since it was read. */
  commitLatest(input: CommitLatestInput): Promise<void>;
}

export class ConcurrentUpdateError extends Error {
  constructor(aircraftId: string) {
    super(`META for ${aircraftId} changed during ingestion; retry`);
    this.name = 'ConcurrentUpdateError';
  }
}

export type IngestResult =
  | { outcome: 'APPLIED'; alertsRaised: AlertToRaise[] }
  | { outcome: 'STALE'; alertsRaised: [] };

export async function ingestReading(repo: FleetRepo, message: TelemetryMessage): Promise<IngestResult> {
  const timestamp = normalizeTimestamp(message.timestamp);
  const ttl = Math.floor(Date.parse(timestamp) / 1000) + TELEMETRY_TTL_SECONDS;

  // 1. Raw reading, always stored (even if stale) so charts have every point.
  await repo.putTelemetry({ ...message, timestamp, ttl });

  // 2. Duplicate or out-of-order reading: don't touch latest state or alerts.
  const meta = await repo.getAircraftMeta(message.aircraftId);
  const previous = meta?.latest;
  if (previous && previous.updatedAt >= timestamp) {
    return { outcome: 'STALE', alertsRaised: [] };
  }

  // 3. Edge-triggered alerts.
  const alerts = alertsToRaise(previous?.alertLevels ?? {}, message);

  // 4. Atomic, conditional commit.
  await repo.commitLatest({
    aircraftId: message.aircraftId,
    baseId: message.baseId,
    expectedUpdatedAt: previous?.updatedAt,
    alerts,
    latest: {
      updatedAt: timestamp,
      soc: message.soc,
      soh: message.soh,
      cellTempMaxC: message.cellTempMaxC,
      packVoltageV: message.packVoltageV,
      packCurrentA: message.packCurrentA,
      status: message.status,
      alertLevels: alertLevels(message),
    },
  });

  return { outcome: 'APPLIED', alertsRaised: alerts };
}
