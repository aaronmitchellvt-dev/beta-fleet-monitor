import type { AircraftStatus, ChargerStatus, Severity } from '@bfm/shared';

/** Mirrors the ingestion thresholds (services/src/lib/alerts.ts) for display colors. */
export const TEMP_WARNING_C = 55;
export const TEMP_CRITICAL_C = 65;

/** An aircraft with no reading for this long is shown as stale. */
export const STALE_AFTER_MS = 60_000;

/** Most severe first. Kept here (not imported from shared's zod enum) to keep zod out of the bundle. */
export const SEVERITIES = ['CRITICAL', 'WARNING', 'INFO'] as const satisfies readonly Severity[];

type Color = 'default' | 'primary' | 'secondary' | 'error' | 'info' | 'success' | 'warning';

export const SEVERITY_COLOR: Record<Severity, Color> = {
  CRITICAL: 'error',
  WARNING: 'warning',
  INFO: 'info',
};

export const STATUS_COLOR: Record<AircraftStatus, Color> = {
  IN_FLIGHT: 'primary',
  CHARGING: 'success',
  IDLE: 'default',
};

export const CHARGER_STATUS_COLOR: Record<ChargerStatus, Color> = {
  IN_USE: 'success',
  AVAILABLE: 'default',
};

export const STATUS_LABEL: Record<AircraftStatus, string> = {
  IN_FLIGHT: 'In flight',
  CHARGING: 'Charging',
  IDLE: 'Idle',
};

export function tempColor(tempC: number): 'error' | 'warning' | undefined {
  if (tempC >= TEMP_CRITICAL_C) return 'error';
  if (tempC >= TEMP_WARNING_C) return 'warning';
  return undefined;
}

/** "12 s ago", "5 min ago", "3 h ago", "2 d ago". */
export function timeAgo(iso: string, now: Date): string {
  const seconds = Math.max(0, Math.round((now.getTime() - Date.parse(iso)) / 1000));
  if (seconds < 60) return `${seconds} s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}

export function isStale(iso: string, now: Date): boolean {
  return now.getTime() - Date.parse(iso) > STALE_AFTER_MS;
}

/** "14:02:11" in the viewer's local time zone. */
export const formatTime = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** "Dec 8, 14:02" in the viewer's local time zone. */
export const formatDateTime = (iso: string) =>
  new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

export function formatDuration(fromIso: string, toIso: string): string {
  const minutes = Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 60_000);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}
