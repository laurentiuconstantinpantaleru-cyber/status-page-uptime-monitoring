import type { Clock } from '../../shared/clock.js';
import { daysToRoll, firstHour, hourlyPruneBefore, hoursToRoll, rawDeleteBefore, type RollupProgress } from '../../shared/rollup.js';

// The roll-up job (D-011, D-045). It runs at start and every hour in the web process: it rolls the
// closed hours of raw checks, then the whole days from their hours, then deletes the raw checks
// older than 7 days whose days are rolled, and the hourly rows older than 60 days. Each roll moves
// the progress in the same transaction and only from where it found it, so a re-run, or a run
// beside another, rolls nothing twice; a failure moves nothing and deletes nothing.

export interface RollupStore {
  progress(): Promise<RollupProgress>;
  /** The oldest raw check; null when there is none. */
  firstCheckAt(): Promise<Date | null>;
  /** Sets both progress times to `start` when the job never ran; nothing otherwise. */
  start(start: Date): Promise<void>;
  /** Rolls the hours in [from, to) and moves `hourlyUntil` to `to`, in one transaction, only when it
   *  is still `from`; false when it was not. */
  rollHours(from: Date, to: Date): Promise<boolean>;
  /** The same for the days in [from, to), from the hourly rows. */
  rollDays(from: Date, to: Date): Promise<boolean>;
  /** Deletes at most `limit` raw checks older than `before`; how many it deleted. */
  deleteRaw(before: Date, limit: number): Promise<number>;
  /** Deletes the hourly rows of hours that started before `before`. */
  pruneHourly(before: Date): Promise<number>;
}

export interface RollupJobDeps {
  clock: Clock;
  store: RollupStore;
  log: (message: string, error?: unknown) => void;
}

export const ROLLUP_JOB_MS = 60 * 60 * 1000;
/** Raw checks deleted per statement, so no DELETE holds its locks for long. */
export const DELETE_BATCH = 5000;

/** One turn of the event loop between pieces, so requests waiting meanwhile are served (D-043). */
const yieldToEventLoop = () => new Promise<void>((resolve) => setImmediate(resolve));

export async function runRollups(deps: RollupJobDeps): Promise<void> {
  const { clock, store } = deps;
  const now = clock.now();
  let progress = await store.progress();
  if (progress.hourlyUntil === null) {
    const first = await store.firstCheckAt();
    if (first === null) return;
    await store.start(firstHour(first));
    progress = await store.progress();
  }

  for (const { from, to } of hoursToRoll(progress.hourlyUntil!, now)) {
    if (!(await store.rollHours(from, to))) break;
    await yieldToEventLoop();
  }
  progress = await store.progress();
  const days = daysToRoll(progress.dailyUntil!, progress.hourlyUntil!);
  if (days) await store.rollDays(days.from, days.to);

  // Read again: the limit comes from the days the database says are rolled.
  const before = rawDeleteBefore((await store.progress()).dailyUntil, now);
  if (before) {
    // Until a batch deletes nothing: a batch that also deletes confirmations by cascade can stop
    // short on MySQL, without an error, so a short batch does not mean none are left.
    while ((await store.deleteRaw(before, DELETE_BATCH)) > 0) await yieldToEventLoop();
  }
  await store.pruneHourly(hourlyPruneBefore(now));
}

export function startRollups(deps: RollupJobDeps): () => void {
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    runRollups(deps)
      .catch((error: unknown) => deps.log('check roll-ups failed', error))
      .finally(() => {
        running = false;
      });
  };
  tick();
  const timer = setInterval(tick, ROLLUP_JOB_MS);
  return () => clearInterval(timer);
}
