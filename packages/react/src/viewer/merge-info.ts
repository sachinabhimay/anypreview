import type { RendererInfo } from '../types';

/**
 * Merges a renderer's partial report into what the viewer knows. When nothing changes (every value
 * in `next` is `Object.is`-equal to the one held; a missing key counts as `undefined`), the same
 * object comes back, so React skips the re-render: a renderer effect that reports on each render
 * can't start an update loop that way.
 */
export function mergeInfo(prev: RendererInfo, next: RendererInfo): RendererInfo {
  for (const key of Object.keys(next) as (keyof RendererInfo)[]) {
    if (!Object.is(prev[key], next[key])) return { ...prev, ...next };
  }
  return prev;
}
