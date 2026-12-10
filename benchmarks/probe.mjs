// What the benchmark runners install in the page (run.mjs, efficiency.mjs). These functions are
// serialised into the page, so they use nothing from this module's scope.
//
// The probe, installed before any of the page's scripts: it checks the "first content" condition
// after every frame, samples the JS heap, and records long animation frames (Long Animation
// Frames API) and long tasks.
export const PROBE = ({ ready }) => {
  const isReady = new Function(ready);
  const b = (window.__bench = { firstContent: null, heapPeak: 0, loafs: [], longTasks: [], frames: null, error: null });
  const sampleHeap = () => {
    const m = performance.memory;
    if (m && m.usedJSHeapSize > b.heapPeak) b.heapPeak = m.usedJSHeapSize;
  };
  setInterval(sampleHeap, 25);
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) b.loafs.push({ start: e.startTime, duration: e.duration, blocking: e.blockingDuration });
    }).observe({ type: 'long-animation-frame', buffered: true });
  } catch {
    // Older Chromium: idle falls back to frame gaps only.
  }
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) b.longTasks.push({ start: e.startTime, duration: e.duration });
    }).observe({ type: 'longtask', buffered: true });
  } catch {
    // No Long Tasks API: the efficiency run reports no long tasks.
  }
  const tick = (t) => {
    sampleHeap();
    if (b.frames) b.frames.push(t);
    if (b.firstContent === null) {
      try {
        if (isReady()) b.firstContent = performance.now();
      } catch (e) {
        b.error = String(e);
      }
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};

/** In the page: wait until no long frame for QUIET_MS (or the cap); returns when that started. */
export const WAIT_IDLE = async ({ quiet, cap }) => {
  const b = window.__bench;
  const t0 = performance.now();
  let lastFrame = performance.now();
  let lastBusy = Math.max(b.firstContent ?? 0, ...b.loafs.map((l) => l.start + l.duration));
  for (;;) {
    await new Promise((r) => requestAnimationFrame(r));
    const now = performance.now();
    if (now - lastFrame > 50) lastBusy = now;
    lastFrame = now;
    for (const l of b.loafs) lastBusy = Math.max(lastBusy, l.start + l.duration);
    if (now - lastBusy >= quiet) return { idle: lastBusy, capped: false };
    if (now - t0 > cap) return { idle: now, capped: true };
  }
};
