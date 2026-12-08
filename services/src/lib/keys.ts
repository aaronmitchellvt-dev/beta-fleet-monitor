/**
 * The only place DynamoDB keys are built. Spec: docs/access-patterns.md.
 * Never build a key string inline anywhere else.
 */
import type { AlertType, Severity } from '@bfm/shared';

export interface PrimaryKey {
  PK: string;
  SK: string;
}

export interface Gsi1Key {
  GSI1PK: string;
  GSI1SK: string;
}

export const META_SK = 'META';
export const TELEMETRY_PREFIX = 'TELEMETRY#';
export const ALERT_PREFIX = 'ALERT#';
export const OPEN_ALERTS_PK = 'ALERTS#OPEN';

/**
 * Rank-prefixed so that a descending query on GSI1 returns the most severe first,
 * and begins_with('<key>#') filters to one severity.
 */
export const SEVERITY_KEY: Record<Severity, string> = {
  CRITICAL: '3-CRITICAL',
  WARNING: '2-WARNING',
  INFO: '1-INFO',
};

/**
 * Sort keys compare as strings, so every timestamp must use one exact format.
 * Normalizes any valid ISO-8601 input to UTC with millisecond precision:
 * 2026-12-07T14:00:00Z -> 2026-12-07T14:00:00.000Z
 */
export function normalizeTimestamp(ts: string): string {
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid timestamp: ${ts}`);
  }
  return date.toISOString();
}

/** IDs are embedded in '#'-delimited keys, so they must not contain '#'. */
function id(value: string, name: string): string {
  if (value.length === 0 || value.includes('#')) {
    throw new Error(`Invalid ${name}: ${JSON.stringify(value)}`);
  }
  return value;
}

export function aircraftPk(aircraftId: string): string {
  return `AIRCRAFT#${id(aircraftId, 'aircraftId')}`;
}

/** AP1: the aircraft's metadata + latest state. */
export function aircraftMetaKey(aircraftId: string): PrimaryKey {
  return { PK: aircraftPk(aircraftId), SK: META_SK };
}

/** AP7/AP9: aircraft membership in a base. */
export function aircraftBaseGsi1(baseId: string, aircraftId: string): Gsi1Key {
  return {
    GSI1PK: `BASE#${id(baseId, 'baseId')}`,
    GSI1SK: `AIRCRAFT#${id(aircraftId, 'aircraftId')}`,
  };
}

/** AP3/AP4: one telemetry reading. */
export function telemetryKey(aircraftId: string, ts: string): PrimaryKey {
  return { PK: aircraftPk(aircraftId), SK: `${TELEMETRY_PREFIX}${normalizeTimestamp(ts)}` };
}

/**
 * AP6: one alert. The alert type is part of the SK so two alerts raised by the
 * same reading (e.g. OVERTEMP and LOW_SOH) don't collide.
 */
export function alertKey(aircraftId: string, ts: string, alertType: AlertType): PrimaryKey {
  return {
    PK: aircraftPk(aircraftId),
    SK: `${ALERT_PREFIX}${normalizeTimestamp(ts)}#${alertType}`,
  };
}

/** AP11/AP12: sparse index entry, present only while the alert is open. */
export function openAlertGsi1(severity: Severity, ts: string, aircraftId: string): Gsi1Key {
  return {
    GSI1PK: OPEN_ALERTS_PK,
    GSI1SK: `${SEVERITY_KEY[severity]}#${normalizeTimestamp(ts)}#${id(aircraftId, 'aircraftId')}`,
  };
}
