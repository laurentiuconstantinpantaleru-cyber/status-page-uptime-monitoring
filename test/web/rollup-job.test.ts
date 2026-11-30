import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../src/shared/clock.js';
import type { RollupProgress } from '../../src/shared/rollup.js';
import { DELETE_BATCH, runRollups, startRollups, type RollupStore } from '../../src/web/rollups/job.js';

// The roll-up job (D-011, D-045) against a fake store, driven by a FakeClock: never a sleep (D-004).
// The SQL itself is tested on MySQL in test/db/schema.test.ts.

const at = (iso: string) => new Date(`${iso}Z`);
const span = (from: Date, to: Date) => `${from.toISOString()} → ${to.toISOString()}`;

function fakeStore(opts: { firstCheckAt?: Date | null; rawRows?: number; failHours?: boolean } = {}) {
  const progress: RollupProgress = { hourlyUntil: null, dailyUntil: null };
  let rawRows = opts.rawRows ?? 0;
  const calls: string[] = [];
  const store: RollupStore & { calls: string[]; state: RollupProgress } = {
    calls,
    state: progress,
    async progress() {
      return { ...progress };
    },
    async firstCheckAt() {
      return opts.firstCheckAt === undefined ? at('2026-11-25T17:42:00') : opts.firstCheckAt;
    },
    async start(start) {
      calls.push(`start ${start.toISOString()}`);
      if (progress.hourlyUntil === null) {
        progress.hourlyUntil = start;
        progress.dailyUntil = start;
      }
    },
    async rollHours(from, to) {
      if (opts.failHours) throw new Error('lost the connection');
      calls.push(`hours ${span(from, to)}`);
      if (progress.hourlyUntil?.getTime() !== from.getTime()) return false;
      progress.hourlyUntil = to;
      return true;
    },
    async rollDays(from, to) {
      calls.push(`days ${span(from, to)}`);
      if (progress.dailyUntil?.getTime() !== from.getTime()) return false;
      progress.dailyUntil = to;
      return true;
    },
    async deleteRaw(before, limit) {
      calls.push(`delete raw before ${before.toISOString()}`);
      const deleted = Math.min(rawRows, limit);
      rawRows -= deleted;
      return deleted;
    },
    async pruneHourly(before) {
      calls.push(`prune hourly before ${before.toISOString()}`);
      return 0;
    },
  };
  return store;
}

const deps = (store: RollupStore, now: Date) => ({ clock: new FakeClock(now), store, log: () => {} });

describe('runRollups', () => {
  it('first run: starts at the first check\'s day, rolls the closed hours by day, then the whole days, then deletes and prunes', async () => {
    const store = fakeStore();

    await runRollups(deps(store, at('2026-12-03T00:10:00')));

    expect(store.calls).toEqual([
      'start 2026-11-25T00:00:00.000Z',
      ...['25', '26', '27', '28', '29', '30'].map((d) =>
        `hours 2026-11-${d}T00:00:00.000Z → ${new Date(at(`2026-11-${d}T00:00:00`).getTime() + 86_400_000).toISOString()}`),
      'hours 2026-12-01T00:00:00.000Z → 2026-12-02T00:00:00.000Z',
      'hours 2026-12-02T00:00:00.000Z → 2026-12-03T00:00:00.000Z',
      'days 2026-11-25T00:00:00.000Z → 2026-12-03T00:00:00.000Z',
      // 7 days back is 2026-11-26T00:10, before every unrolled day.
      'delete raw before 2026-11-26T00:10:00.000Z',
      'prune hourly before 2026-10-04T00:00:00.000Z',
    ]);
    expect(store.state).toEqual({ hourlyUntil: at('2026-12-03T00:00:00'), dailyUntil: at('2026-12-03T00:00:00') });
  });

  it('a second run in the same hour rolls nothing again', async () => {
    const store = fakeStore();
    await runRollups(deps(store, at('2026-12-03T00:10:00')));
    store.calls.length = 0;

    await runRollups(deps(store, at('2026-12-03T00:11:00')));

    expect(store.calls.filter((c) => c.startsWith('hours') || c.startsWith('days') || c.startsWith('start'))).toEqual([]);
    expect(store.state).toEqual({ hourlyUntil: at('2026-12-03T00:00:00'), dailyUntil: at('2026-12-03T00:00:00') });
  });

  it('does nothing while there are no checks', async () => {
    const store = fakeStore({ firstCheckAt: null });

    await runRollups(deps(store, at('2026-12-03T00:10:00')));

    expect(store.calls).toEqual([]);
  });

  it('a failed roll-up moves nothing and deletes nothing', async () => {
    const store = fakeStore({ failHours: true, rawRows: 10 });

    await expect(runRollups(deps(store, at('2026-12-03T00:10:00')))).rejects.toThrow('lost the connection');

    expect(store.calls.filter((c) => c.startsWith('delete') || c.startsWith('prune') || c.startsWith('days'))).toEqual([]);
    expect(store.state).toEqual({ hourlyUntil: at('2026-11-25T00:00:00'), dailyUntil: at('2026-11-25T00:00:00') });
  });

  it('deletes raw checks only before the rolled days, even when another run moved the hours', async () => {
    const store = fakeStore();
    await store.start(at('2026-11-01T00:00:00'));
    // Another run already moved the hours: this run's first piece is refused and the days stay behind.
    store.rollHours = async (from, to) => {
      store.calls.push(`hours ${span(from, to)}`);
      return false;
    };
    store.calls.length = 0;

    await runRollups(deps(store, at('2026-12-20T00:10:00')));

    expect(store.calls.filter((c) => c.startsWith('delete'))).toEqual(['delete raw before 2026-11-01T00:00:00.000Z']);
  });

  it('deletes in batches until a batch deletes nothing', async () => {
    const store = fakeStore({ rawRows: 2 * DELETE_BATCH + 1 });

    await runRollups(deps(store, at('2026-12-03T00:10:00')));

    expect(store.calls.filter((c) => c.startsWith('delete'))).toHaveLength(4);
  });
});

describe('startRollups', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('runs at start and every hour, and skips a tick while the previous run still works', async () => {
    vi.useFakeTimers();
    let release = () => {};
    let runs = 0;
    const store = fakeStore();
    const rolled = { hourlyUntil: at('2026-12-03T00:00:00'), dailyUntil: at('2026-12-03T00:00:00') };
    // A run reads the Clock once, at its start; its first read of the progress waits for release().
    let held = false;
    const clock = { now: () => { runs++; held = true; return at('2026-12-03T00:10:00'); } };
    store.progress = () => {
      if (!held) return Promise.resolve({ ...rolled });
      held = false;
      return new Promise((resolve) => {
        release = () => resolve({ ...rolled });
      });
    };

    const stop = startRollups({ clock, store, log: () => {} });
    expect(runs).toBe(1);
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    expect(runs).toBe(1);
    release();
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    expect(runs).toBe(2);
    stop();
    release();
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    expect(runs).toBe(2);
  });
});
