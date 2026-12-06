import { getHealth } from '../lib/health';
import { json, type HttpResponse } from '../lib/http';

// GET /health
export const handler = async (): Promise<HttpResponse> => json(200, getHealth());
