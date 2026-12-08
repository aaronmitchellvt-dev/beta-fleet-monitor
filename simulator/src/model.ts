/**
 * Fleet simulation model. Pure: step() takes the current state, the wall-clock time
 * and a random source, and returns the next state plus the messages to publish.
 * No I/O, so tests can run thousands of ticks deterministically with a seeded rng.
 *
 * Each aircraft cycles: IN_FLIGHT -> WAITING (for a charger) -> CHARGING -> IDLE -> ...
 * Time is compressed (a flight or a charge takes ~10 minutes of wall-clock time) so
 * the dashboard has something to show. Values are illustrative, not physics-accurate.
 */
import type { AircraftStatus, IngestMessage, SessionMessage, TelemetryMessage } from '@bfm/shared';

export type Rng = () => number;

export type Phase = 'IN_FLIGHT' | 'WAITING' | 'CHARGING' | 'IDLE';

export interface Session {
  chargerId: string;
  startedAt: string;
  startSoc: number;
  /** This session runs hot (overtemp alerts). */
  hot: boolean;
}

export interface AircraftSim {
  aircraftId: string;
  baseId: string;
  phase: Phase;
  soc: number;
  soh: number;
  tempC: number;
  /** IN_FLIGHT: land when soc drops to this. IDLE: ticks left on the ground. */
  phaseTarget: number;
  /** Degraded pack: every charge runs hot. */
  degraded: boolean;
  session: Session | null;
}

export interface ChargerSim {
  chargerId: string;
  baseId: string;
  powerKw: number;
  aircraftId: string | null;
  /** Tick on which the charger was last freed; it can be reused from the next tick. */
  freedAtTick: number;
}

export interface FleetState {
  tick: number;
  aircraft: AircraftSim[];
  chargers: ChargerSim[];
}

export const PACK_CAPACITY_KWH = 200;
const AMBIENT_C = 20;
const CHARGE_TO_SOC = 95;
/** Chance that a healthy aircraft's charge runs hot. */
const HOT_SESSION_CHANCE = 0.1;
/** Chance that a flight runs deep (below the 15% LOW_SOC threshold). */
const DEEP_FLIGHT_CHANCE = 0.1;

const round1 = (n: number) => Math.round(n * 10) / 10;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const between = (rng: Rng, min: number, max: number) => min + rng() * (max - min);

export function initialFleet(rng: Rng): FleetState {
  const aircraft = (id: string, baseId: string, degraded = false): AircraftSim => {
    const flying = rng() < 0.5;
    return {
      aircraftId: id,
      baseId,
      phase: flying ? 'IN_FLIGHT' : 'IDLE',
      soc: round1(between(rng, 45, 90)),
      // A degraded pack has lost capacity: below the 80% LOW_SOH warning threshold.
      soh: degraded ? 78 : round1(between(rng, 90, 99)),
      tempC: AMBIENT_C,
      phaseTarget: flying ? landingSoc(rng) : Math.round(between(rng, 1, 8)),
      degraded,
      session: null,
    };
  };

  return {
    tick: 0,
    aircraft: [
      aircraft('A-101', 'BASE-PBG'),
      aircraft('A-102', 'BASE-PBG'),
      aircraft('A-103', 'BASE-BTV', true),
      aircraft('A-104', 'BASE-BTV'),
      aircraft('A-105', 'BASE-BTV'),
      aircraft('A-106', 'BASE-BTV'),
    ],
    chargers: [
      { chargerId: 'C-BTV-1', baseId: 'BASE-BTV', powerKw: 150, aircraftId: null, freedAtTick: -1 },
      { chargerId: 'C-BTV-2', baseId: 'BASE-BTV', powerKw: 150, aircraftId: null, freedAtTick: -1 },
      { chargerId: 'C-PBG-1', baseId: 'BASE-PBG', powerKw: 100, aircraftId: null, freedAtTick: -1 },
    ],
  };
}

function landingSoc(rng: Rng): number {
  return rng() < DEEP_FLIGHT_CHANCE ? between(rng, 10, 14) : between(rng, 25, 40);
}

/** Moves temperature part of the way toward a target, with a little noise. */
function approach(temp: number, target: number, rng: Rng): number {
  return temp + (target - temp) * 0.12 + between(rng, -0.3, 0.3);
}

const STATUS: Record<Phase, AircraftStatus> = {
  IN_FLIGHT: 'IN_FLIGHT',
  CHARGING: 'CHARGING',
  WAITING: 'IDLE',
  IDLE: 'IDLE',
};

function sessionEvent(
  a: AircraftSim,
  charger: ChargerSim,
  session: Session,
  event: 'START' | 'END',
  timestamp: string,
): SessionMessage {
  return {
    type: 'session',
    event,
    aircraftId: a.aircraftId,
    chargerId: charger.chargerId,
    baseId: a.baseId,
    startedAt: session.startedAt,
    timestamp,
    powerKw: charger.powerKw,
    ...(event === 'END' && {
      endedAt: timestamp,
      energyKwh: round1(((a.soc - session.startSoc) / 100) * PACK_CAPACITY_KWH),
    }),
  };
}

export function step(state: FleetState, now: Date, rng: Rng): { state: FleetState; messages: IngestMessage[] } {
  const timestamp = now.toISOString();
  const next: FleetState = structuredClone(state);
  next.tick = state.tick + 1;
  // Session events first, then telemetry, so a reading never refers to a session
  // the backend hasn't heard about yet (ordering isn't guaranteed, but it's typical).
  const sessionMessages: SessionMessage[] = [];
  const telemetry: TelemetryMessage[] = [];

  for (const a of next.aircraft) {
    let currentA = 0;

    switch (a.phase) {
      case 'IN_FLIGHT': {
        a.soc -= between(rng, 1.3, 1.9);
        a.tempC = approach(a.tempC, 38, rng);
        currentA = -round1(between(rng, 220, 280));
        if (a.soc <= a.phaseTarget) a.phase = 'WAITING';
        break;
      }

      case 'WAITING': {
        a.tempC = approach(a.tempC, AMBIENT_C, rng);
        // A charger freed on this tick isn't reused until the next one, so its END and
        // the next START never share a timestamp (the charger's ordering guard is strict).
        const charger = next.chargers.find(
          (c) => c.baseId === a.baseId && c.aircraftId === null && c.freedAtTick < next.tick,
        );
        if (charger) {
          charger.aircraftId = a.aircraftId;
          a.phase = 'CHARGING';
          a.session = {
            chargerId: charger.chargerId,
            startedAt: timestamp,
            startSoc: a.soc,
            hot: a.degraded || rng() < HOT_SESSION_CHANCE,
          };
          sessionMessages.push(sessionEvent(a, charger, a.session, 'START', timestamp));
        }
        break;
      }

      case 'CHARGING': {
        const session = a.session!;
        const charger = next.chargers.find((c) => c.chargerId === session.chargerId)!;
        a.soc += between(rng, 1.8, 2.4) * (charger.powerKw / 150);
        // A healthy charge settles around 35 C. A hot one climbs past both the 55 C
        // WARNING and 65 C CRITICAL thresholds.
        a.tempC = approach(a.tempC, session.hot ? 70 : 35, rng);
        currentA = round1(between(rng, 0.9, 1.1) * charger.powerKw * 2);
        if (a.soc >= CHARGE_TO_SOC) {
          a.soc = Math.min(a.soc, 100);
          sessionMessages.push(sessionEvent(a, charger, session, 'END', timestamp));
          charger.aircraftId = null;
          charger.freedAtTick = next.tick;
          a.session = null;
          a.phase = 'IDLE';
          a.phaseTarget = Math.round(between(rng, 8, 16));
        }
        break;
      }

      case 'IDLE': {
        a.tempC = approach(a.tempC, AMBIENT_C, rng);
        a.phaseTarget -= 1;
        if (a.phaseTarget <= 0) {
          a.phase = 'IN_FLIGHT';
          a.phaseTarget = landingSoc(rng);
        }
        break;
      }
    }

    a.soc = clamp(a.soc, 0, 100);
    telemetry.push({
      type: 'telemetry',
      aircraftId: a.aircraftId,
      baseId: a.baseId,
      timestamp,
      soc: round1(a.soc),
      soh: a.soh,
      cellTempMaxC: round1(a.tempC),
      // Pack voltage rises with state of charge (roughly 650 V empty to 800 V full).
      packVoltageV: round1(650 + a.soc * 1.5),
      packCurrentA: currentA,
      status: STATUS[a.phase],
    });
  }

  return { state: next, messages: [...sessionMessages, ...telemetry] };
}

/**
 * On shutdown (SIGTERM from ECS, or Ctrl-C locally), end every open session so no
 * charger is left IN_USE and no session ACTIVE forever. A crash can't do this; those
 * sessions stay ACTIVE (documented limitation).
 */
export function closeOpenSessions(state: FleetState, now: Date): SessionMessage[] {
  const timestamp = now.toISOString();
  return state.aircraft.flatMap((a) => {
    if (!a.session) return [];
    const session = a.session;
    const charger = state.chargers.find((c) => c.chargerId === session.chargerId)!;
    return [sessionEvent(a, charger, session, 'END', timestamp)];
  });
}

/** Small seeded PRNG (mulberry32) so tests are deterministic. */
export function seededRng(seed: number): Rng {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}
