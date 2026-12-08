/**
 * Maps stored DynamoDB items to API response shapes (@bfm/shared api.ts).
 * Only listed fields are copied, so key attributes (PK, SK, GSI1PK, GSI1SK), `ttl`
 * and internal fields (latest.alertLevels) never leak into responses.
 */
import type {
  AircraftSummary,
  AlertDto,
  ChargerDto,
  ChargingSessionDto,
  LatestStateDto,
  TelemetryPoint,
} from '@bfm/shared';

/** A raw item as returned by the DocumentClient. */
export type Item = Record<string, unknown>;

// Items are written only by our own ingestion code (db.ts), so the casts below
// trust the stored shape rather than re-validating every field on each read.

export function toAircraftSummary(item: Item): AircraftSummary {
  const latest = item.latest as Record<string, unknown> | undefined;
  return {
    aircraftId: item.aircraftId as string,
    baseId: item.baseId as string,
    latest: latest
      ? {
          updatedAt: latest.updatedAt as string,
          soc: latest.soc as number,
          soh: latest.soh as number,
          cellTempMaxC: latest.cellTempMaxC as number,
          packVoltageV: latest.packVoltageV as number,
          packCurrentA: latest.packCurrentA as number,
          status: latest.status as LatestStateDto['status'],
        }
      : null,
  };
}

export function toTelemetryPoint(item: Item): TelemetryPoint {
  return {
    timestamp: item.timestamp as string,
    soc: item.soc as number,
    soh: item.soh as number,
    cellTempMaxC: item.cellTempMaxC as number,
    packVoltageV: item.packVoltageV as number,
    packCurrentA: item.packCurrentA as number,
    status: item.status as TelemetryPoint['status'],
  };
}

export function toAlert(item: Item): AlertDto {
  return {
    aircraftId: item.aircraftId as string,
    baseId: item.baseId as string,
    alertType: item.alertType as AlertDto['alertType'],
    severity: item.severity as AlertDto['severity'],
    status: item.status as AlertDto['status'],
    raisedAt: item.raisedAt as string,
    resolvedAt: (item.resolvedAt as string | undefined) ?? null,
    value: item.value as number,
    message: item.message as string,
  };
}

export function toCharger(item: Item): ChargerDto {
  return {
    chargerId: item.chargerId as string,
    baseId: item.baseId as string,
    powerKw: item.powerKw as number,
    status: item.status as ChargerDto['status'],
    currentAircraftId: (item.currentAircraftId as string | null | undefined) ?? null,
    lastEventAt: item.lastEventAt as string,
  };
}

export function toSession(item: Item): ChargingSessionDto {
  return {
    aircraftId: item.aircraftId as string,
    chargerId: item.chargerId as string,
    baseId: item.baseId as string,
    status: item.status as ChargingSessionDto['status'],
    startedAt: item.startedAt as string,
    endedAt: (item.endedAt as string | undefined) ?? null,
    energyKwh: (item.energyKwh as number | undefined) ?? null,
  };
}
