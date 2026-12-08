import { type IngestMessage, IngestMessage as IngestMessageSchema, type SessionMessage } from '@bfm/shared';
import { type FleetState, closeOpenSessions, initialFleet, seededRng, step } from '../src/model';
import { toBatches } from '../src/publisher';

const TICK_MS = 15_000;
const START = Date.parse('2026-12-08T12:00:00.000Z');

/** Runs the model for n ticks with a seeded rng, collecting every message. */
function simulate(ticks: number, seed = 42): { state: FleetState; messages: IngestMessage[] } {
  const rng = seededRng(seed);
  let state = initialFleet(rng);
  const messages: IngestMessage[] = [];
  for (let i = 1; i <= ticks; i++) {
    const result = step(state, new Date(START + i * TICK_MS), rng);
    state = result.state;
    messages.push(...result.messages);
  }
  return { state, messages };
}

// ~8 hours of simulated wall-clock time: many flight/charge cycles per aircraft.
const run = simulate(2000);
const sessions = run.messages.filter((m): m is SessionMessage => m.type === 'session');
const telemetry = run.messages.filter((m) => m.type === 'telemetry');

test('every message passes the ingest schema', () => {
  for (const message of run.messages) {
    expect(IngestMessageSchema.safeParse(message).success).toBe(true);
  }
});

test('one telemetry reading per aircraft per tick', () => {
  expect(telemetry).toHaveLength(2000 * 6);
});

test('state of charge stays within 0-100', () => {
  for (const t of telemetry) {
    expect(t.soc).toBeGreaterThanOrEqual(0);
    expect(t.soc).toBeLessThanOrEqual(100);
  }
});

test('every START is followed by exactly one END for the same session', () => {
  const open = new Map<string, SessionMessage>();
  let completed = 0;
  for (const s of sessions) {
    const key = `${s.aircraftId}|${s.startedAt}`;
    if (s.event === 'START') {
      expect(open.has(key)).toBe(false);
      open.set(key, s);
    } else {
      expect(open.get(key)?.chargerId).toBe(s.chargerId);
      expect(s.timestamp > s.startedAt).toBe(true);
      expect(s.energyKwh).toBeGreaterThan(0);
      open.delete(key);
      completed++;
    }
  }
  expect(completed).toBeGreaterThan(20);
  // Whatever is still open at the end is closed on shutdown.
  const closing = closeOpenSessions(run.state, new Date(START + 2001 * TICK_MS));
  expect(closing.map((s) => `${s.aircraftId}|${s.startedAt}`).sort()).toEqual([...open.keys()].sort());
});

test('a charger never serves two aircraft at once, and END/START never share a timestamp', () => {
  const inUse = new Map<string, string>();
  const lastEventAt = new Map<string, string>();
  for (const s of sessions) {
    if (s.event === 'START') {
      expect(inUse.has(s.chargerId)).toBe(false);
      inUse.set(s.chargerId, s.aircraftId);
    } else {
      expect(inUse.get(s.chargerId)).toBe(s.aircraftId);
      inUse.delete(s.chargerId);
    }
    // The backend's charger guard is strict (lastEventAt < event time).
    const previous = lastEventAt.get(s.chargerId);
    if (previous) expect(s.timestamp > previous).toBe(true);
    lastEventAt.set(s.chargerId, s.timestamp);
  }
});

test('aircraft only charge at their own base', () => {
  for (const s of sessions) {
    expect(s.chargerId.startsWith(`C-${s.baseId.replace('BASE-', '')}-`)).toBe(true);
  }
});

test('the degraded aircraft (A-103) crosses both overtemp thresholds and has low SoH', () => {
  const a103 = telemetry.filter((t) => t.aircraftId === 'A-103');
  const maxTemp = Math.max(...a103.map((t) => t.cellTempMaxC));
  expect(maxTemp).toBeGreaterThanOrEqual(65);
  expect(a103[0].soh).toBeLessThan(80);
});

test('healthy aircraft mostly stay below the overtemp warning', () => {
  const a104 = telemetry.filter((t) => t.aircraftId === 'A-104');
  const hotShare = a104.filter((t) => t.cellTempMaxC >= 55).length / a104.length;
  expect(hotShare).toBeLessThan(0.1);
});

test('same seed, same run', () => {
  expect(simulate(50, 7).messages).toEqual(simulate(50, 7).messages);
});

test('SQS batches hold at most 10 messages', () => {
  expect(toBatches([...Array(23).keys()]).map((b) => b.length)).toEqual([10, 10, 3]);
});
