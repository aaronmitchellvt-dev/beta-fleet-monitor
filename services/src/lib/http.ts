// Minimal shape of an API Gateway HTTP API (payload v2) Lambda proxy response.
// Defined locally to avoid adding @types/aws-lambda for now.
export interface HttpResponse {
  statusCode: number;
  headers?: Record<string, string>;
  body: string;
}

export function json(statusCode: number, data: unknown): HttpResponse {
  return {
    statusCode,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(data),
  };
}
