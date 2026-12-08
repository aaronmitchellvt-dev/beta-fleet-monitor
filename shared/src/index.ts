import { z } from 'zod';
import { SessionMessage } from './session';
import { TelemetryMessage } from './telemetry';

export * from './alert';
export * from './api';
export * from './fleet';
export * from './session';
export * from './telemetry';

/** Every message the telemetry queue accepts, told apart by `type`. */
export const IngestMessage = z.discriminatedUnion('type', [TelemetryMessage, SessionMessage]);
export type IngestMessage = z.infer<typeof IngestMessage>;
