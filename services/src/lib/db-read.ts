/**
 * DynamoDB implementation of ReadRepo (the REST API's queries and the resolve write).
 * db.ts is the ingestion side; these two modules are the only ones that talk to
 * DynamoDB. All keys come from keys.ts. Every read is a GetItem or a Query: no scans.
 */
import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import {
  type DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
  type QueryCommandInput,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import type { Severity } from '@bfm/shared';
import { decodeCursor, encodeCursor } from './api/cursor';
import { type Item, toAircraftSummary, toAlert, toCharger, toSession, toTelemetryPoint } from './api/dto';
import type { ReadRepo, ResolveAlertInput, ResolveAlertResult, TelemetryQuery } from './api/read-repo';
import { createDocumentClient } from './db';
import {
  AIRCRAFT_PREFIX,
  ALERT_PREFIX,
  CHARGER_PREFIX,
  OPEN_ALERTS_PK,
  SESSION_PREFIX,
  TELEMETRY_PREFIX,
  aircraftMetaKey,
  aircraftPk,
  alertKey,
  basePk,
  chargerSessionsGsi1Pk,
  openAlertSeverityPrefix,
  telemetryRange,
} from './keys';

const GSI1 = 'GSI1';

export function createReadRepo(
  tableName: string,
  client: DynamoDBDocumentClient = createDocumentClient(),
): ReadRepo {
  /** Follows LastEvaluatedKey until the result set is complete. Only for small sets. */
  async function queryAll(input: Omit<QueryCommandInput, 'TableName'>): Promise<Item[]> {
    const items: Item[] = [];
    let startKey: Record<string, unknown> | undefined;
    do {
      const page = await client.send(
        new QueryCommand({ TableName: tableName, ...input, ExclusiveStartKey: startKey }),
      );
      items.push(...(page.Items ?? []));
      startKey = page.LastEvaluatedKey;
    } while (startKey);
    return items;
  }

  /** One page, newest first: for history lists capped at `limit`. */
  async function queryNewest(input: Omit<QueryCommandInput, 'TableName'>, limit: number): Promise<Item[]> {
    const page = await client.send(
      new QueryCommand({ TableName: tableName, ...input, ScanIndexForward: false, Limit: limit }),
    );
    return page.Items ?? [];
  }

  /** GSI1 partition, optionally narrowed to an SK prefix. */
  function gsi1(pk: string, skPrefix?: string): Omit<QueryCommandInput, 'TableName'> {
    return {
      IndexName: GSI1,
      KeyConditionExpression: skPrefix
        ? 'GSI1PK = :pk AND begins_with(GSI1SK, :prefix)'
        : 'GSI1PK = :pk',
      ExpressionAttributeValues: { ':pk': pk, ...(skPrefix && { ':prefix': skPrefix }) },
    };
  }

  /** Main-table partition narrowed to an SK prefix. */
  function partition(pk: string, skPrefix: string): Omit<QueryCommandInput, 'TableName'> {
    return {
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
      ExpressionAttributeValues: { ':pk': pk, ':prefix': skPrefix },
    };
  }

  return {
    async getAircraft(aircraftId) {
      const { Item } = await client.send(
        new GetCommand({ TableName: tableName, Key: aircraftMetaKey(aircraftId) }),
      );
      return Item ? toAircraftSummary(Item) : undefined;
    },

    async listAircraftAtBase(baseId) {
      return (await queryAll(gsi1(basePk(baseId), AIRCRAFT_PREFIX))).map(toAircraftSummary);
    },

    async listChargersAtBase(baseId) {
      return (await queryAll(gsi1(basePk(baseId), CHARGER_PREFIX))).map(toCharger);
    },

    async getTelemetry(query: TelemetryQuery) {
      const range = telemetryRange(query.aircraftId, query.from, query.to);
      const page = await client.send(
        new QueryCommand({
          TableName: tableName,
          KeyConditionExpression: 'PK = :pk AND SK BETWEEN :from AND :to',
          // TTL deletion runs in the background (can lag by days), so expired
          // readings are filtered out here. Filters run after Limit is applied.
          FilterExpression: '#ttl > :now',
          ExpressionAttributeNames: { '#ttl': 'ttl' },
          ExpressionAttributeValues: {
            ':pk': range.PK,
            ':from': range.fromSK,
            ':to': range.toSK,
            ':now': query.nowEpochSeconds,
          },
          Limit: query.limit,
          ExclusiveStartKey: query.cursor
            ? decodeCursor(query.cursor, range.PK, TELEMETRY_PREFIX)
            : undefined,
        }),
      );
      return {
        items: (page.Items ?? []).map(toTelemetryPoint),
        nextCursor: encodeCursor(page.LastEvaluatedKey),
      };
    },

    async listAircraftSessions(aircraftId, limit) {
      return (await queryNewest(partition(aircraftPk(aircraftId), SESSION_PREFIX), limit)).map(toSession);
    },

    async listAircraftAlerts(aircraftId, limit) {
      return (await queryNewest(partition(aircraftPk(aircraftId), ALERT_PREFIX), limit)).map(toAlert);
    },

    async listChargerSessions(chargerId, limit) {
      return (await queryNewest(gsi1(chargerSessionsGsi1Pk(chargerId), SESSION_PREFIX), limit)).map(
        toSession,
      );
    },

    async listOpenAlerts(severity?: Severity) {
      const items = await queryAll({
        ...gsi1(OPEN_ALERTS_PK, severity && openAlertSeverityPrefix(severity)),
        // Descending GSI1SK = highest severity rank first, then newest first.
        ScanIndexForward: false,
      });
      return items.map(toAlert);
    },

    async resolveAlert(input: ResolveAlertInput): Promise<ResolveAlertResult> {
      try {
        const { Attributes } = await client.send(
          new UpdateCommand({
            TableName: tableName,
            Key: alertKey(input.aircraftId, input.raisedAt, input.alertType),
            // Removing the GSI1 keys drops the alert out of the sparse open-alerts index.
            UpdateExpression: 'SET #status = :resolved, #resolvedAt = :resolvedAt REMOVE GSI1PK, GSI1SK',
            ConditionExpression: 'attribute_exists(PK) AND #status = :open',
            ExpressionAttributeNames: { '#status': 'status', '#resolvedAt': 'resolvedAt' },
            ExpressionAttributeValues: {
              ':resolved': 'RESOLVED',
              ':open': 'OPEN',
              ':resolvedAt': input.resolvedAt,
            },
            ReturnValues: 'ALL_NEW',
            // On a failed condition, return the item as it was, so we can tell
            // "doesn't exist" (no item) from "already resolved" (item present).
            ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
          }),
        );
        return { outcome: 'RESOLVED', alert: toAlert(Attributes ?? {}) };
      } catch (err) {
        if (err instanceof ConditionalCheckFailedException) {
          return err.Item ? { outcome: 'ALREADY_RESOLVED' } : { outcome: 'NOT_FOUND' };
        }
        throw err;
      }
    },
  };
}
