import type { TelemetryMessage } from '@bfm/shared';
import { ConcurrentUpdateError, ingestReading } from '../src/lib/ingest';
import { FakeFleetRepo } from './fake-repo';

function reading(overrides: Partial<TelemetryMessage> = {}): TelemetryMessage {
  return {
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
    ...overrides,
  };
}

let repo: FakeFleetRepo;
beforeEach(() => {
  repo = new FakeFleetRepo();
});

test('first reading stores telemetry with a 7-day TTL and creates latest state', async () => {
  const result = await ingestReading(repo, reading());

  expect(result.outcome).toBe('APPLIED');
  const stored = repo.telemetry.get('A-101|2026-12-07T14:00:00.000Z');
  expect(stored?.ttl).toBe(Date.parse('2026-12-14T14:00:00Z') / 1000);
  expect(repo.meta.get('A-101')?.latest).toMatchObject({
    updatedAt: '2026-12-07T14:00:00.000Z',
    soc: 60,
    status: 'IN_FLIGHT',
    alertLevels: {},
  });
});

test('a duplicate delivery is a no-op for latest state and alerts', async () => {
  const hot = reading({ cellTempMaxC: 58 });
  await ingestReading(repo, hot);
  const second = await ingestReading(repo, hot);

  expect(second.outcome).toBe('STALE');
  expect(repo.commits).toBe(1);
  expect(repo.alerts).toHaveLength(1);
});

test('an out-of-order (older) reading is stored but does not overwrite latest', async () => {
  await ingestReading(repo, reading({ timestamp: '2026-12-07T14:00:10Z', soc: 59 }));
  const late = await ingestReading(repo, reading({ timestamp: '2026-12-07T14:00:00Z', soc: 60 }));

  expect(late.outcome).toBe('STALE');
  expect(repo.telemetry.size).toBe(2);
  expect(repo.meta.get('A-101')?.latest?.soc).toBe(59);
});

test('a sustained hot battery raises one alert, then one more on escalation', async () => {
  await ingestReading(repo, reading({ timestamp: '2026-12-07T14:00:00Z', cellTempMaxC: 30 }));
  await ingestReading(repo, reading({ timestamp: '2026-12-07T14:00:10Z', cellTempMaxC: 58 }));
  await ingestReading(repo, reading({ timestamp: '2026-12-07T14:00:20Z', cellTempMaxC: 59 }));
  await ingestReading(repo, reading({ timestamp: '2026-12-07T14:00:30Z', cellTempMaxC: 67 }));

  expect(repo.alerts.map((a) => `${a.alertType}:${a.severity}@${a.raisedAt}`)).toEqual([
    'OVERTEMP:WARNING@2026-12-07T14:00:10.000Z',
    'OVERTEMP:CRITICAL@2026-12-07T14:00:30.000Z',
  ]);
});

test('a concurrent update makes the commit fail so SQS retries', async () => {
  await ingestReading(repo, reading({ timestamp: '2026-12-07T14:00:00Z' }));

  // Another invocation commits a newer reading between our read and our commit.
  const realGet = repo.getAircraftMeta.bind(repo);
  repo.getAircraftMeta = async (id) => {
    const snapshot = await realGet(id); // we read 14:00:00 ...
    repo.getAircraftMeta = realGet;
    await ingestReading(repo, reading({ timestamp: '2026-12-07T14:00:20Z' })); // ... someone commits 14:00:20
    return snapshot;
  };

  await expect(
    ingestReading(repo, reading({ timestamp: '2026-12-07T14:00:10Z' })),
  ).rejects.toBeInstanceOf(ConcurrentUpdateError);
  expect(repo.meta.get('A-101')?.latest?.updatedAt).toBe('2026-12-07T14:00:20.000Z');
});
