import type { SessionMessage } from '@bfm/shared';
import { ingestSessionEvent } from '../src/lib/sessions';
import { FakeFleetRepo } from './fake-repo';

const startedAt = '2026-12-07T14:00:00Z';
const endedAt = '2026-12-07T14:40:00Z';

const start: SessionMessage = {
  type: 'session',
  event: 'START',
  aircraftId: 'A-101',
  chargerId: 'C-BTV-1',
  baseId: 'BASE-BTV',
  startedAt,
  timestamp: startedAt,
  powerKw: 150,
};
const end: SessionMessage = { ...start, event: 'END', timestamp: endedAt, endedAt, energyKwh: 92.5 };

const sessionOf = (repo: FakeFleetRepo) => repo.sessions.get('A-101|2026-12-07T14:00:00.000Z');

test('START opens a session and marks the charger in use', async () => {
  const repo = new FakeFleetRepo();
  await ingestSessionEvent(repo, start);

  expect(sessionOf(repo)).toMatchObject({
    status: 'ACTIVE',
    chargerId: 'C-BTV-1',
    startedAt: '2026-12-07T14:00:00.000Z',
  });
  expect(repo.chargers.get('C-BTV-1')).toMatchObject({ status: 'IN_USE', currentAircraftId: 'A-101' });
});

test('START then END completes the session and frees the charger', async () => {
  const repo = new FakeFleetRepo();
  await ingestSessionEvent(repo, start);
  await ingestSessionEvent(repo, end);

  expect(sessionOf(repo)).toMatchObject({
    status: 'COMPLETED',
    endedAt: '2026-12-07T14:40:00.000Z',
    energyKwh: 92.5,
  });
  expect(repo.chargers.get('C-BTV-1')).toMatchObject({ status: 'AVAILABLE', currentAircraftId: null });
});

test('END before START: session stays COMPLETED, late START leaves the charger alone', async () => {
  const repo = new FakeFleetRepo();
  await ingestSessionEvent(repo, end);
  const result = await ingestSessionEvent(repo, start);

  expect(sessionOf(repo)?.status).toBe('COMPLETED');
  expect(result.chargerOutcome).toBe('STALE');
  expect(repo.chargers.get('C-BTV-1')?.status).toBe('AVAILABLE');
});

test('a duplicate event is a no-op', async () => {
  const repo = new FakeFleetRepo();
  await ingestSessionEvent(repo, start);
  const result = await ingestSessionEvent(repo, start);

  expect(result.chargerOutcome).toBe('STALE');
  expect(repo.sessions.size).toBe(1);
  expect(sessionOf(repo)?.status).toBe('ACTIVE');
});

test('END without endedAt or energyKwh is rejected', async () => {
  const { energyKwh: _omit, ...noEnergy } = end;
  await expect(ingestSessionEvent(new FakeFleetRepo(), noEnergy)).rejects.toThrow(
    'requires endedAt and energyKwh',
  );
});
