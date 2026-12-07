/**
 * DynamoDB implementation of FleetRepo. The only module that talks to DynamoDB.
 * All keys come from keys.ts.
 */
import { DynamoDBClient, TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import {
  type AircraftMeta,
  type CommitLatestInput,
  ConcurrentUpdateError,
  type FleetRepo,
  type TelemetryRecord,
} from './ingest';
import { aircraftBaseGsi1, aircraftMetaKey, alertKey, openAlertGsi1, telemetryKey } from './keys';

/**
 * The DocumentClient converts plain JS objects to DynamoDB's typed format
 * ({ S: '...' }, { N: '1' }) and back.
 */
export function createDocumentClient(): DynamoDBDocumentClient {
  return DynamoDBDocumentClient.from(new DynamoDBClient({}), {
    marshallOptions: { removeUndefinedValues: true },
  });
}

export function createFleetRepo(
  tableName: string,
  client: DynamoDBDocumentClient = createDocumentClient(),
): FleetRepo {
  return {
    async putTelemetry(record: TelemetryRecord): Promise<void> {
      const { type: _messageType, ...fields } = record;
      await client.send(
        new PutCommand({
          TableName: tableName,
          Item: {
            ...telemetryKey(record.aircraftId, record.timestamp),
            type: 'TelemetryReading',
            ...fields,
          },
        }),
      );
    },

    async getAircraftMeta(aircraftId: string): Promise<AircraftMeta | undefined> {
      const { Item } = await client.send(
        new GetCommand({
          TableName: tableName,
          Key: aircraftMetaKey(aircraftId),
          // Strongly consistent: we compare against this value in the optimistic lock,
          // so an eventually consistent (possibly stale) read would cause needless retries.
          ConsistentRead: true,
        }),
      );
      return Item as AircraftMeta | undefined;
    },

    async commitLatest(input: CommitLatestInput): Promise<void> {
      const { aircraftId, baseId, latest, expectedUpdatedAt, alerts } = input;

      const updateMeta = {
        Update: {
          TableName: tableName,
          Key: aircraftMetaKey(aircraftId),
          UpdateExpression:
            'SET #type = :type, #aircraftId = :aircraftId, #baseId = :baseId, ' +
            '#gsi1pk = :gsi1pk, #gsi1sk = :gsi1sk, #latest = :latest',
          // Optimistic lock: only apply if latest is exactly what we read.
          ConditionExpression:
            expectedUpdatedAt === undefined
              ? 'attribute_not_exists(#latest)'
              : '#latest.#updatedAt = :expectedUpdatedAt',
          ExpressionAttributeNames: {
            '#type': 'type',
            '#aircraftId': 'aircraftId',
            '#baseId': 'baseId',
            '#gsi1pk': 'GSI1PK',
            '#gsi1sk': 'GSI1SK',
            '#latest': 'latest',
            ...(expectedUpdatedAt === undefined ? {} : { '#updatedAt': 'updatedAt' }),
          },
          ExpressionAttributeValues: {
            ':type': 'Aircraft',
            ':aircraftId': aircraftId,
            ':baseId': baseId,
            ':gsi1pk': aircraftBaseGsi1(baseId, aircraftId).GSI1PK,
            ':gsi1sk': aircraftBaseGsi1(baseId, aircraftId).GSI1SK,
            ':latest': latest,
            ...(expectedUpdatedAt === undefined ? {} : { ':expectedUpdatedAt': expectedUpdatedAt }),
          },
        },
      };

      const putAlerts = alerts.map((alert) => ({
        Put: {
          TableName: tableName,
          Item: {
            ...alertKey(aircraftId, latest.updatedAt, alert.alertType),
            // Sparse index entry: removed when the alert is resolved.
            ...openAlertGsi1(alert.severity, latest.updatedAt, aircraftId),
            type: 'Alert',
            aircraftId,
            baseId,
            alertType: alert.alertType,
            severity: alert.severity,
            status: 'OPEN',
            raisedAt: latest.updatedAt,
            value: alert.value,
            message: alert.message,
          },
          ConditionExpression: 'attribute_not_exists(PK)',
        },
      }));

      try {
        await client.send(
          new TransactWriteCommand({ TransactItems: [updateMeta, ...putAlerts] }),
        );
      } catch (err) {
        // Reasons are in TransactItems order; index 0 is the META update. Any other
        // cancellation (throttling, alert already exists) is rethrown as-is.
        if (
          err instanceof TransactionCanceledException &&
          err.CancellationReasons?.[0]?.Code === 'ConditionalCheckFailed'
        ) {
          throw new ConcurrentUpdateError(aircraftId);
        }
        throw err;
      }
    },
  };
}
