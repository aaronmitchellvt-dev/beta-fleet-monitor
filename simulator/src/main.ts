/**
 * Simulator entry point: one tick every TICK_SECONDS, publishing each tick's
 * messages to the telemetry queue. Runs until stopped.
 *
 * ECS stops a task by sending SIGTERM, then SIGKILL ~30 s later (Fargate Spot gives a
 * 2-minute warning, also as SIGTERM). On SIGTERM/SIGINT the loop finishes its current
 * tick, ends every open charging session, and exits cleanly.
 *
 * Env: QUEUE_URL (required), TICK_SECONDS (default 15). AWS credentials come from the
 * environment: your CLI profile locally, the ECS task role on Fargate.
 */
import { closeOpenSessions, initialFleet, step } from './model';
import { createSqsPublisher } from './publisher';

const queueUrl = process.env.QUEUE_URL;
if (!queueUrl) throw new Error('QUEUE_URL is not set');
const tickSeconds = Number(process.env.TICK_SECONDS ?? 15);
if (!(tickSeconds > 0)) throw new Error(`Invalid TICK_SECONDS: ${process.env.TICK_SECONDS}`);

const publish = createSqsPublisher(queueUrl);
const log = (fields: Record<string, unknown>) => console.log(JSON.stringify(fields));

let stopping = false;
let wake: () => void = () => {};
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    log({ msg: 'stopping', signal });
    stopping = true;
    wake(); // cut the sleep short
  });
}

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    wake = () => {
      clearTimeout(timer);
      resolve();
    };
  });

async function run(): Promise<void> {
  let state = initialFleet(Math.random);
  log({ msg: 'started', tickSeconds, aircraft: state.aircraft.length, chargers: state.chargers.length });

  while (!stopping) {
    const result = step(state, new Date(), Math.random);
    state = result.state;
    try {
      const { sent, failed } = await publish(result.messages);
      log({
        msg: 'tick',
        tick: state.tick,
        sent,
        failed,
        phases: Object.fromEntries(state.aircraft.map((a) => [a.aircraftId, a.phase])),
      });
    } catch (err) {
      // A network blip shouldn't kill the simulator; the next tick tries again.
      log({ msg: 'publish failed', tick: state.tick, error: String(err) });
    }
    if (!stopping) await sleep(tickSeconds * 1000);
  }

  const closing = closeOpenSessions(state, new Date());
  const { sent } = await publish(closing);
  log({ msg: 'stopped', sessionsClosed: sent });
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
