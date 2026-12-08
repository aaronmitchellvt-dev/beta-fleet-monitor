/**
 * REST API response shapes. The API Lambda produces them and the dashboard
 * imports them, so both sides compile against one contract.
 * Plain types (not zod): responses come from our own backend.
 */
import type { AlertStatus, AlertType, Severity } from './alert';
import type { AircraftStatus } from './telemetry';

export interface LatestStateDto {
  updatedAt: string;
  soc: number;
  soh: number;
  cellTempMaxC: number;
  packVoltageV: number;
  packCurrentA: number;
  status: AircraftStatus;
}

export interface AircraftSummary {
  aircraftId: string;
  baseId: string;
  latest: LatestStateDto | null;
}

export interface TelemetryPoint {
  timestamp: string;
  soc: number;
  soh: number;
  cellTempMaxC: number;
  packVoltageV: number;
  packCurrentA: number;
  status: AircraftStatus;
}

export interface AlertDto {
  aircraftId: string;
  baseId: string;
  alertType: AlertType;
  severity: Severity;
  status: AlertStatus;
  raisedAt: string;
  resolvedAt: string | null;
  value: number;
  message: string;
}

export type ChargerStatus = 'IN_USE' | 'AVAILABLE';

export interface ChargerDto {
  chargerId: string;
  baseId: string;
  powerKw: number;
  status: ChargerStatus;
  currentAircraftId: string | null;
  lastEventAt: string;
}

export type SessionStatus = 'ACTIVE' | 'COMPLETED';

export interface ChargingSessionDto {
  aircraftId: string;
  chargerId: string;
  baseId: string;
  status: SessionStatus;
  startedAt: string;
  endedAt: string | null;
  energyKwh: number | null;
}

/** A page of results; pass nextCursor back as ?cursor= for the next page. */
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface ApiError {
  error: string;
}
