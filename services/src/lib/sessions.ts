/**
 * Ingestion of charging session events (write pattern W2 in docs/access-patterns.md).
 *
 * Two independent writes, each safe to retry and to apply out of order, so no
 * transaction is needed (unlike W1, where an alert depends on the state it was
 * computed from):
 *   - Session item: an upsert keyed by (aircraftId, startedAt). START never moves a
 *     session back from COMPLETED to ACTIVE, so END-before-START still ends COMPLETED.
 *   - Charger META: status/currentAircraftId, applied only if this event is newer than
 *     the last one applied (lastEventAt). An older event is STALE and skipped.
 */
import type { ChargerStatus, SessionEvent, SessionMessage } from '@bfm/shared';
import { normalizeTimestamp } from './keys';

export interface SessionUpsert {
  event: SessionEvent;
  aircraftId: string;
  chargerId: string;
  baseId: string;
  powerKw: number;
  /** Normalized ISO-8601. */
  startedAt: string;
  /** END only, normalized. */
  endedAt?: string;
  /** END only. */
  energyKwh?: number;
}

export interface ChargerUpdate {
  chargerId: string;
  baseId: string;
  powerKw: number;
  status: ChargerStatus;
  currentAircraftId: string | null;
  /** Normalized ISO-8601 time of the event; the ordering guard. */
  eventAt: string;
}

/** Persistence port for W2. db.ts implements it; tests use an in-memory fake. */
export interface SessionRepo {
  upsertSession(session: SessionUpsert): Promise<void>;
  /** Returns STALE (and writes nothing) if a newer or equal event was already applied. */
  updateCharger(update: ChargerUpdate): Promise<'APPLIED' | 'STALE'>;
}

export interface SessionResult {
  chargerOutcome: 'APPLIED' | 'STALE';
}

export async function ingestSessionEvent(repo: SessionRepo, message: SessionMessage): Promise<SessionResult> {
  const startedAt = normalizeTimestamp(message.startedAt);
  const eventAt = normalizeTimestamp(message.timestamp);
  const isEnd = message.event === 'END';

  let end: { endedAt: string; energyKwh: number } | undefined;
  if (isEnd) {
    if (message.endedAt === undefined || message.energyKwh === undefined) {
      throw new Error('END session event requires endedAt and energyKwh');
    }
    end = { endedAt: normalizeTimestamp(message.endedAt), energyKwh: message.energyKwh };
  }

  await repo.upsertSession({
    event: message.event,
    aircraftId: message.aircraftId,
    chargerId: message.chargerId,
    baseId: message.baseId,
    powerKw: message.powerKw,
    startedAt,
    ...end,
  });

  const chargerOutcome = await repo.updateCharger({
    chargerId: message.chargerId,
    baseId: message.baseId,
    powerKw: message.powerKw,
    status: isEnd ? 'AVAILABLE' : 'IN_USE',
    currentAircraftId: isEnd ? null : message.aircraftId,
    eventAt,
  });

  return { chargerOutcome };
}
