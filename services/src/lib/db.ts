/**
 * DynamoDB implementation of the ingestion ports (FleetRepo + SessionRepo).
 * db-read.ts is the read side; these two modules are the only ones that talk to DynamoDB.
 * All keys come from keys.ts.
 */
import {
  ConditionalCheckFailedException,
  DynamoDBClient,
  TransactionCanceledException,
} from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import {
  type AircraftMeta,
  type CommitLatestInput,
  ConcurrentUpdateError,
  type TelemetryRecord,
} from './ingest';
import type { IngestRepo } from './ingest-batch';
import {
  aircraftBaseGsi1,
  aircraftMetaKey,
  alertKey,
  chargerBaseGsi1,
  chargerMetaKey,
  chargerSessionGsi1,
  openAlertGsi1,
  sessionKey,
  telemetryKey,
} from './keys';
import type { ChargerUpdate, SessionUpsert } from './sessions';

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
): IngestRepo {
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
    async upsertSession(session: SessionUpsert): Promise<void> {
      const isEnd = session.event === 'END';
      // Both events write every identity field, so whichever arrives first creates a
      // complete item. START uses if_not_exists so it can't undo a COMPLETED status.
      const set = [
        '#type = :type',
        '#aircraftId = :aircraftId',
        '#chargerId = :chargerId',
        '#baseId = :baseId',
        '#powerKw = :powerKw',
        '#startedAt = :startedAt',
        '#gsi1pk = :gsi1pk',
        '#gsi1sk = :gsi1sk',
        isEnd ? '#status = :completed' : '#status = if_not_exists(#status, :active)',
        ...(isEnd ? ['#endedAt = :endedAt', '#energyKwh = :energyKwh'] : []),
      ];
      const gsi1 = chargerSessionGsi1(session.chargerId, session.startedAt);
      await client.send(
        new UpdateCommand({
          TableName: tableName,
          Key: sessionKey(session.aircraftId, session.startedAt),
          UpdateExpression: `SET ${set.join(', ')}`,
          ExpressionAttributeNames: {
            '#type': 'type',
            '#aircraftId': 'aircraftId',
            '#chargerId': 'chargerId',
            '#baseId': 'baseId',
            '#powerKw': 'powerKw',
            '#startedAt': 'startedAt',
            '#gsi1pk': 'GSI1PK',
            '#gsi1sk': 'GSI1SK',
            '#status': 'status',
            ...(isEnd && { '#endedAt': 'endedAt', '#energyKwh': 'energyKwh' }),
          },
          ExpressionAttributeValues: {
            ':type': 'ChargingSession',
            ':aircraftId': session.aircraftId,
            ':chargerId': session.chargerId,
            ':baseId': session.baseId,
            ':powerKw': session.powerKw,
            ':startedAt': session.startedAt,
            ':gsi1pk': gsi1.GSI1PK,
            ':gsi1sk': gsi1.GSI1SK,
            ...(isEnd
              ? { ':completed': 'COMPLETED', ':endedAt': session.endedAt, ':energyKwh': session.energyKwh }
              : { ':active': 'ACTIVE' }),
          },
        }),
      );
    },

    async updateCharger(update: ChargerUpdate): Promise<'APPLIED' | 'STALE'> {
      const gsi1 = chargerBaseGsi1(update.baseId, update.chargerId);
      try {
        await client.send(
          new UpdateCommand({
            TableName: tableName,
            Key: chargerMetaKey(update.chargerId),
            UpdateExpression:
              'SET #type = :type, #chargerId = :chargerId, #baseId = :baseId, #powerKw = :powerKw, ' +
              '#gsi1pk = :gsi1pk, #gsi1sk = :gsi1sk, #status = :status, ' +
              '#currentAircraftId = :currentAircraftId, #lastEventAt = :eventAt',
            // Ordering guard: only a strictly newer event changes the charger's status.
            ConditionExpression: 'attribute_not_exists(#lastEventAt) OR #lastEventAt < :eventAt',
            ExpressionAttributeNames: {
              '#type': 'type',
              '#chargerId': 'chargerId',
              '#baseId': 'baseId',
              '#powerKw': 'powerKw',
              '#gsi1pk': 'GSI1PK',
              '#gsi1sk': 'GSI1SK',
              '#status': 'status',
              '#currentAircraftId': 'currentAircraftId',
              '#lastEventAt': 'lastEventAt',
            },
            ExpressionAttributeValues: {
              ':type': 'Charger',
              ':chargerId': update.chargerId,
              ':baseId': update.baseId,
              ':powerKw': update.powerKw,
              ':gsi1pk': gsi1.GSI1PK,
              ':gsi1sk': gsi1.GSI1SK,
              ':status': update.status,
              ':currentAircraftId': update.currentAircraftId,
              ':eventAt': update.eventAt,
            },
          }),
        );
        return 'APPLIED';
      } catch (err) {
        if (err instanceof ConditionalCheckFailedException) return 'STALE';
        throw err;
      }
    },
  };
}
