import { z } from 'zod';

/**
 * The contract between the simulator (producer) and the ingestion Lambda (consumer).
 * One message = one battery snapshot for one aircraft, sent to the telemetry SQS queue.
 *
 * `type` is a discriminator so other event kinds (e.g. charging sessions) can be added
 * later as a z.discriminatedUnion without breaking existing consumers.
 */
export const AircraftStatus = z.enum(['IDLE', 'CHARGING', 'IN_FLIGHT']);
export type AircraftStatus = z.infer<typeof AircraftStatus>;

export const TelemetryMessage = z.object({
  type: z.literal('telemetry'),
  aircraftId: z.string().min(1),
  baseId: z.string().min(1),
  /** ISO-8601 with a UTC offset, e.g. 2026-12-07T14:00:00Z. */
  timestamp: z.iso.datetime({ offset: true }),
  /** State of charge, percent. */
  soc: z.number().min(0).max(100),
  /** State of health, percent of original capacity. */
  soh: z.number().min(0).max(100),
  /** Hottest cell in the pack, degrees Celsius. */
  cellTempMaxC: z.number().min(-60).max(200),
  packVoltageV: z.number().min(0),
  /** Positive while charging, negative while discharging. */
  packCurrentA: z.number(),
  status: AircraftStatus,
});
export type TelemetryMessage = z.infer<typeof TelemetryMessage>;
