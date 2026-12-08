import {
  type AircraftMeta,
  type CommitLatestInput,
  ConcurrentUpdateError,
  type FleetRepo,
  type TelemetryRecord,
} from '../src/lib/ingest';
import type { AlertToRaise } from '../src/lib/alerts';
import type { ChargerUpdate, SessionRepo, SessionUpsert } from '../src/lib/sessions';

export interface FakeSession extends Omit<SessionUpsert, 'event'> {
  status: 'ACTIVE' | 'COMPLETED';
}

/**
 * In-memory implementation of both ingestion ports, enforcing the same rules as db.ts:
 * the optimistic lock on META.latest, START's if_not_exists(status), and the charger's
 * lastEventAt ordering guard.
 */
export class FakeFleetRepo implements FleetRepo, SessionRepo {
  telemetry = new Map<string, TelemetryRecord>();
  meta = new Map<string, AircraftMeta>();
  alerts: (AlertToRaise & { aircraftId: string; raisedAt: string })[] = [];
  commits = 0;
  sessions = new Map<string, FakeSession>();
  chargers = new Map<string, ChargerUpdate>();

  async putTelemetry(record: TelemetryRecord): Promise<void> {
    this.telemetry.set(`${record.aircraftId}|${record.timestamp}`, record);
  }

  async getAircraftMeta(aircraftId: string): Promise<AircraftMeta | undefined> {
    const meta = this.meta.get(aircraftId);
    return meta && structuredClone(meta);
  }

  async commitLatest(input: CommitLatestInput): Promise<void> {
    const current = this.meta.get(input.aircraftId)?.latest?.updatedAt;
    if (current !== input.expectedUpdatedAt) {
      throw new ConcurrentUpdateError(input.aircraftId);
    }
    this.meta.set(input.aircraftId, {
      aircraftId: input.aircraftId,
      baseId: input.baseId,
      latest: input.latest,
    });
    for (const alert of input.alerts) {
      this.alerts.push({ ...alert, aircraftId: input.aircraftId, raisedAt: input.latest.updatedAt });
    }
    this.commits++;
  }

  async upsertSession(session: SessionUpsert): Promise<void> {
    const key = `${session.aircraftId}|${session.startedAt}`;
    const existing = this.sessions.get(key);
    const { event, ...fields } = session;
    this.sessions.set(key, {
      ...existing,
      ...fields,
      status: event === 'END' ? 'COMPLETED' : (existing?.status ?? 'ACTIVE'),
    });
  }

  async updateCharger(update: ChargerUpdate): Promise<'APPLIED' | 'STALE'> {
    const existing = this.chargers.get(update.chargerId);
    if (existing && existing.eventAt >= update.eventAt) return 'STALE';
    this.chargers.set(update.chargerId, update);
    return 'APPLIED';
  }
}
