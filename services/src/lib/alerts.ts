/**
 * Alert rules. Pure functions: no I/O, so they're trivial to unit test.
 *
 * Alerts are edge-triggered: a reading raises an alert only when an alert type's
 * severity goes UP compared to the previous reading (none -> WARNING, WARNING -> CRITICAL).
 * A battery that stays hot for an hour produces one alert, not 3,600.
 */
import type { AlertType, Severity, TelemetryMessage } from '@bfm/shared';

/** Current severity per alert type. A missing key means "no alert condition". */
export type AlertLevels = Partial<Record<AlertType, Severity>>;

export interface AlertToRaise {
  alertType: AlertType;
  severity: Severity;
  /** The reading value that crossed the threshold. */
  value: number;
  message: string;
}

// Illustrative thresholds for a lithium-ion aviation pack. Kept in one place so
// they're easy to explain and tune.
export const THRESHOLDS = {
  overtempWarningC: 55,
  overtempCriticalC: 65,
  sohWarningPct: 80,
  sohCriticalPct: 70,
  socWarningPct: 15,
} as const;

const SEVERITY_RANK: Record<Severity, number> = { INFO: 1, WARNING: 2, CRITICAL: 3 };

type Reading = Pick<TelemetryMessage, 'cellTempMaxC' | 'soh' | 'soc'>;

/** Which alert conditions does this one reading satisfy, and how severe? */
export function alertLevels(reading: Reading): AlertLevels {
  const levels: AlertLevels = {};

  if (reading.cellTempMaxC >= THRESHOLDS.overtempCriticalC) levels.OVERTEMP = 'CRITICAL';
  else if (reading.cellTempMaxC >= THRESHOLDS.overtempWarningC) levels.OVERTEMP = 'WARNING';

  if (reading.soh < THRESHOLDS.sohCriticalPct) levels.LOW_SOH = 'CRITICAL';
  else if (reading.soh < THRESHOLDS.sohWarningPct) levels.LOW_SOH = 'WARNING';

  if (reading.soc < THRESHOLDS.socWarningPct) levels.LOW_SOC = 'WARNING';

  return levels;
}

function describe(alertType: AlertType, reading: Reading): { value: number; message: string } {
  switch (alertType) {
    case 'OVERTEMP':
      return { value: reading.cellTempMaxC, message: `Cell temperature ${reading.cellTempMaxC} °C` };
    case 'LOW_SOH':
      return { value: reading.soh, message: `State of health ${reading.soh}%` };
    case 'LOW_SOC':
      return { value: reading.soc, message: `State of charge ${reading.soc}%` };
  }
}

/** Edge trigger: only alert types whose severity increased since the previous reading. */
export function alertsToRaise(previous: AlertLevels, reading: Reading): AlertToRaise[] {
  const next = alertLevels(reading);
  const raised: AlertToRaise[] = [];

  for (const [alertType, severity] of Object.entries(next) as [AlertType, Severity][]) {
    const before = previous[alertType];
    if (before === undefined || SEVERITY_RANK[severity] > SEVERITY_RANK[before]) {
      raised.push({ alertType, severity, ...describe(alertType, reading) });
    }
  }
  return raised;
}
