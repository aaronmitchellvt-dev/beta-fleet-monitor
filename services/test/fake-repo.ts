import {
  type AircraftMeta,
  type CommitLatestInput,
  ConcurrentUpdateError,
  type FleetRepo,
  type TelemetryRecord,
} from '../src/lib/ingest';
import type { AlertToRaise } from '../src/lib/alerts';

/** In-memory FleetRepo that enforces the same optimistic-lock rule as db.ts. */
export class FakeFleetRepo implements FleetRepo {
  telemetry = new Map<string, TelemetryRecord>();
  meta = new Map<string, AircraftMeta>();
  alerts: (AlertToRaise & { aircraftId: string; raisedAt: string })[] = [];
  commits = 0;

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
}
