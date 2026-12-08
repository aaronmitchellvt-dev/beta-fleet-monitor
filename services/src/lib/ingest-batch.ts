/**
 * Processes one SQS batch of telemetry messages and reports per-message failures
 * (SQS "partial batch response"): only failed messages are retried; the rest are
 * deleted from the queue. After 3 failed attempts a message moves to the DLQ.
 */
import { TelemetryMessage } from '@bfm/shared';
import type { SQSBatchItemFailure, SQSBatchResponse, SQSRecord } from 'aws-lambda';
import { type FleetRepo, ingestReading } from './ingest';

type Logger = Pick<Console, 'info' | 'error'>;

export class InvalidMessageError extends Error {
  constructor(detail: string) {
    super(`Invalid telemetry message: ${detail}`);
    this.name = 'InvalidMessageError';
  }
}

export function parseTelemetryMessage(body: string): TelemetryMessage {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    throw new InvalidMessageError('body is not valid JSON');
  }
  const result = TelemetryMessage.safeParse(json);
  if (!result.success) {
    throw new InvalidMessageError(result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  }
  return result.data;
}

export async function processTelemetryBatch(
  records: Pick<SQSRecord, 'messageId' | 'body'>[],
  repo: FleetRepo,
  log: Logger = console,
): Promise<SQSBatchResponse> {
  const batchItemFailures: SQSBatchItemFailure[] = [];

  // Sequential on purpose: messages for the same aircraft in one batch are applied
  // in order, which avoids needless optimistic-lock conflicts with ourselves.
  for (const record of records) {
    try {
      const message = parseTelemetryMessage(record.body);
      const result = await ingestReading(repo, message);
      log.info(
        JSON.stringify({
          messageId: record.messageId,
          aircraftId: message.aircraftId,
          outcome: result.outcome,
          alertsRaised: result.alertsRaised.map((a) => `${a.alertType}:${a.severity}`),
        }),
      );
    } catch (err) {
      log.error(
        JSON.stringify({
          messageId: record.messageId,
          error: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
        }),
      );
      batchItemFailures.push({ itemIdentifier: record.messageId });
    }
  }

  return { batchItemFailures };
}
