/**
 * Processes one SQS batch of ingest messages (telemetry and session events) and
 * reports per-message failures (SQS "partial batch response"): only failed messages
 * are retried; the rest are deleted from the queue. After 3 failed attempts a
 * message moves to the DLQ.
 */
import { IngestMessage } from '@bfm/shared';
import type { SQSBatchItemFailure, SQSBatchResponse, SQSRecord } from 'aws-lambda';
import { type FleetRepo, ingestReading } from './ingest';
import { type SessionRepo, ingestSessionEvent } from './sessions';

type Logger = Pick<Console, 'info' | 'error'>;

/** Everything the ingestion Lambda writes. db.ts implements both ports. */
export type IngestRepo = FleetRepo & SessionRepo;

export class InvalidMessageError extends Error {
  constructor(detail: string) {
    super(`Invalid ingest message: ${detail}`);
    this.name = 'InvalidMessageError';
  }
}

export function parseIngestMessage(body: string): IngestMessage {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    throw new InvalidMessageError('body is not valid JSON');
  }
  const result = IngestMessage.safeParse(json);
  if (!result.success) {
    throw new InvalidMessageError(result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  }
  return result.data;
}

/** Applies one message and returns the fields to log about it. */
async function apply(repo: IngestRepo, message: IngestMessage): Promise<Record<string, unknown>> {
  switch (message.type) {
    case 'telemetry': {
      const result = await ingestReading(repo, message);
      return {
        outcome: result.outcome,
        alertsRaised: result.alertsRaised.map((a) => `${a.alertType}:${a.severity}`),
      };
    }
    case 'session': {
      const result = await ingestSessionEvent(repo, message);
      return { event: message.event, chargerId: message.chargerId, chargerOutcome: result.chargerOutcome };
    }
  }
}

export async function processIngestBatch(
  records: Pick<SQSRecord, 'messageId' | 'body'>[],
  repo: IngestRepo,
  log: Logger = console,
): Promise<SQSBatchResponse> {
  const batchItemFailures: SQSBatchItemFailure[] = [];

  // Sequential on purpose: messages for the same aircraft in one batch are applied
  // in order, which avoids needless optimistic-lock conflicts with ourselves.
  for (const record of records) {
    try {
      const message = parseIngestMessage(record.body);
      const fields = await apply(repo, message);
      log.info(
        JSON.stringify({ messageId: record.messageId, type: message.type, aircraftId: message.aircraftId, ...fields }),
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
