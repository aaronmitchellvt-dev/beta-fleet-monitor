/**
 * Pagination cursors. DynamoDB returns LastEvaluatedKey when a Query stops early
 * (Limit reached or 1 MB read); passing it back as ExclusiveStartKey continues from
 * there. The API hands it to clients as an opaque base64url string.
 *
 * A cursor comes from the client, so it's untrusted: decodeCursor checks that it's
 * a key inside the partition and SK range being queried before it reaches DynamoDB.
 */
import { InvalidCursorError } from './read-repo';

export interface TableKey {
  PK: string;
  SK: string;
}

export function encodeCursor(lastEvaluatedKey: Record<string, unknown> | undefined): string | null {
  if (!lastEvaluatedKey) return null;
  return Buffer.from(JSON.stringify(lastEvaluatedKey), 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string, expectedPk: string, skPrefix: string): TableKey {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw new InvalidCursorError();
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    Object.keys(parsed).length !== 2 ||
    !('PK' in parsed) ||
    !('SK' in parsed) ||
    parsed.PK !== expectedPk ||
    typeof parsed.SK !== 'string' ||
    !parsed.SK.startsWith(skPrefix)
  ) {
    throw new InvalidCursorError();
  }
  return { PK: parsed.PK, SK: parsed.SK };
}
