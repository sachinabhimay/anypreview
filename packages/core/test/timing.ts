import { expect } from 'vitest';

/**
 * Time bounds in unit tests (T-PERF, C1F): a single wall-clock reading fails when the machine is busy
 * (parallel builds, other test workers), not because the code got slower. Run `fn` up to `tries` times
 * and pass on the first run within `ms`; only a run that misses is repeated, so a quiet machine pays
 * nothing extra, while code that really is too slow misses every time and still fails.
 *
 * `fn` may return the time it measured itself (for work whose cost is not the whole call), else the
 * whole call is timed. Returns the last result of `fn`'s work for further assertions.
 */
export async function expectWithin(ms: number, fn: () => unknown, tries = 3): Promise<number> {
  let best = Infinity;
  for (let i = 0; i < tries; i++) {
    const start = performance.now();
    const own = await fn();
    const took = typeof own === 'number' ? own : performance.now() - start;
    best = Math.min(best, took);
    if (took < ms) return took;
  }
  expect(best, `fastest of ${tries} runs`).toBeLessThan(ms);
  return best;
}

/** As expectWithin, for synchronous work. Assertions inside `fn` still fail the test. */
export function expectWithinSync(ms: number, fn: () => unknown, tries = 3): number {
  let best = Infinity;
  for (let i = 0; i < tries; i++) {
    const start = performance.now();
    fn();
    const took = performance.now() - start;
    best = Math.min(best, took);
    if (took < ms) return took;
  }
  expect(best, `fastest of ${tries} runs`).toBeLessThan(ms);
  return best;
}
