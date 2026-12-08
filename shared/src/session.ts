import { z } from 'zod';

/**
 * A charging session event, sent to the same SQS queue as telemetry.
 * A session is identified by (aircraftId, startedAt): both START and END carry it,
 * so whichever event is processed first can create the full session item.
 */
export const SessionEvent = z.enum(['START', 'END']);
export type SessionEvent = z.infer<typeof SessionEvent>;

export const SessionMessage = z.object({
  type: z.literal('session'),
  event: SessionEvent,
  aircraftId: z.string().min(1),
  chargerId: z.string().min(1),
  baseId: z.string().min(1),
  /** ISO-8601 start of the session; identifies it. */
  startedAt: z.iso.datetime({ offset: true }),
  /** ISO-8601 time of this event (START: = startedAt; END: = endedAt). */
  timestamp: z.iso.datetime({ offset: true }),
  /** Charger power rating, kW. */
  powerKw: z.number().positive(),
  /** END only. */
  endedAt: z.iso.datetime({ offset: true }).optional(),
  /** END only: energy delivered, kWh. */
  energyKwh: z.number().min(0).optional(),
});
export type SessionMessage = z.infer<typeof SessionMessage>;
