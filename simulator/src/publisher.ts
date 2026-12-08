/**
 * Publishes ingest messages to the telemetry queue. SendMessageBatch takes at most
 * 10 messages per call, and can partially fail: failed entries are reported in the
 * response (not thrown), so they're counted and logged.
 */
import { SQSClient, SendMessageBatchCommand } from '@aws-sdk/client-sqs';
import type { IngestMessage } from '@bfm/shared';

export const SQS_MAX_BATCH = 10;

export function toBatches<T>(items: T[], size = SQS_MAX_BATCH): T[][] {
  const batches: T[][] = [];
  for (let i = 0; i < items.length; i += size) batches.push(items.slice(i, i + size));
  return batches;
}

export interface PublishResult {
  sent: number;
  failed: number;
}

export type Publish = (messages: IngestMessage[]) => Promise<PublishResult>;

export function createSqsPublisher(queueUrl: string, client = new SQSClient({})): Publish {
  return async (messages) => {
    let sent = 0;
    let failed = 0;
    for (const batch of toBatches(messages)) {
      const response = await client.send(
        new SendMessageBatchCommand({
          QueueUrl: queueUrl,
          Entries: batch.map((message, i) => ({ Id: String(i), MessageBody: JSON.stringify(message) })),
        }),
      );
      sent += response.Successful?.length ?? 0;
      failed += response.Failed?.length ?? 0;
    }
    return { sent, failed };
  };
}
