import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { handleApiRequest } from '../lib/api/routes';
import { createReadRepo } from '../lib/db-read';
import type { HttpResponse } from '../lib/http';

const tableName = process.env.TABLE_NAME;
if (!tableName) throw new Error('TABLE_NAME is not set');

// Created once per Lambda container, reused across warm invocations.
const repo = createReadRepo(tableName);

// Every REST route except /health (see lib/api/routes.ts for the route table).
export const handler = async (event: APIGatewayProxyEventV2): Promise<HttpResponse> =>
  handleApiRequest(event, repo);
