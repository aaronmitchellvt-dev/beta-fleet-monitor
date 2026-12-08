import type { SQSBatchResponse, SQSEvent } from 'aws-lambda';
import { createFleetRepo } from '../lib/db';
import { processIngestBatch } from '../lib/ingest-batch';

const tableName = process.env.TABLE_NAME;
if (!tableName) throw new Error('TABLE_NAME is not set');

// Module scope: created once per Lambda container and reused across warm invocations,
// like creating a DB engine at Flask app startup rather than per request.
const repo = createFleetRepo(tableName);

// Triggered by the telemetry SQS queue (event source mapping): telemetry + session events.
export const handler = async (event: SQSEvent): Promise<SQSBatchResponse> =>
  processIngestBatch(event.Records, repo);
