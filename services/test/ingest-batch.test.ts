import { processIngestBatch } from '../src/lib/ingest-batch';
import { FakeFleetRepo } from './fake-repo';

const silent = { info: () => {}, error: () => {} };

const valid = JSON.stringify({
  type: 'telemetry',
  aircraftId: 'A-101',
  baseId: 'BTV',
  timestamp: '2026-12-07T14:00:00Z',
  soc: 60,
  soh: 95,
  cellTempMaxC: 30,
  packVoltageV: 750,
  packCurrentA: -120,
  status: 'IN_FLIGHT',
});

test('reports only the failed messages (partial batch response)', async () => {
  const repo = new FakeFleetRepo();
  const response = await processIngestBatch(
    [
      { messageId: 'ok', body: valid },
      { messageId: 'not-json', body: '{oops' },
      { messageId: 'bad-schema', body: JSON.stringify({ type: 'telemetry', aircraftId: 'A-1' }) },
      { messageId: 'out-of-range', body: valid.replace('"soc":60', '"soc":160') },
    ],
    repo,
    silent,
  );

  expect(response.batchItemFailures).toEqual([
    { itemIdentifier: 'not-json' },
    { itemIdentifier: 'bad-schema' },
    { itemIdentifier: 'out-of-range' },
  ]);
  expect(repo.telemetry.size).toBe(1);
});

test('a repository error fails that message only', async () => {
  const repo = new FakeFleetRepo();
  repo.putTelemetry = async () => {
    throw new Error('DynamoDB unavailable');
  };

  const response = await processIngestBatch([{ messageId: 'm1', body: valid }], repo, silent);
  expect(response.batchItemFailures).toEqual([{ itemIdentifier: 'm1' }]);
});

test('logs a structured line per message', async () => {
  const lines: string[] = [];
  await processIngestBatch(
    [{ messageId: 'm1', body: valid.replace('"cellTempMaxC":30', '"cellTempMaxC":58') }],
    new FakeFleetRepo(),
    { info: (l: string) => lines.push(l), error: (l: string) => lines.push(l) },
  );
  expect(JSON.parse(lines[0])).toEqual({
    messageId: 'm1',
    type: 'telemetry',
    aircraftId: 'A-101',
    outcome: 'APPLIED',
    alertsRaised: ['OVERTEMP:WARNING'],
  });
});

test('routes session events by type', async () => {
  const repo = new FakeFleetRepo();
  const session = JSON.stringify({
    type: 'session',
    event: 'START',
    aircraftId: 'A-101',
    chargerId: 'C-BTV-1',
    baseId: 'BTV',
    startedAt: '2026-12-07T14:00:00Z',
    timestamp: '2026-12-07T14:00:00Z',
    powerKw: 150,
  });
  const response = await processIngestBatch(
    [
      { messageId: 't', body: valid },
      { messageId: 's', body: session },
      { messageId: 'unknown-type', body: JSON.stringify({ type: 'weather' }) },
    ],
    repo,
    silent,
  );

  expect(response.batchItemFailures).toEqual([{ itemIdentifier: 'unknown-type' }]);
  expect(repo.telemetry.size).toBe(1);
  expect(repo.sessions.size).toBe(1);
  expect(repo.chargers.get('C-BTV-1')?.status).toBe('IN_USE');
});
