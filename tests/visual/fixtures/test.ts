/**
 * The `test` every spec in tests/visual uses: Playwright's own, plus a console guard.
 *
 * The guard fails a test when, while it runs, any page in its browser context:
 * - throws an uncaught error (`pageerror`);
 * - logs a React error or warning (invalid DOM nesting, missing keys, "Maximum update depth
 *   exceeded", setState during render, …).
 *
 * Messages already known go on ALLOWED below, each with the plan item that fixes it: remove the
 * entry in that item's PR. A test that provokes an error on purpose lists it with
 * `test.use({ allowConsole: [/…/] })`.
 *
 *   import { expect, test, type Page } from './fixtures/test';
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test as base, type Page } from '@playwright/test';

export * from '@playwright/test';

export interface AllowedMessage {
  /** Matched against the message text (`pageerror`: the error's message). */
  message: RegExp;
  /** The plan item that removes the cause. */
  item: string;
  /** Only in these spec files (file names), when the message is specific to them. */
  files?: string[];
}

/** Known messages, each with the plan item that fixes it. Keep this list short and dated in the item. */
export const ALLOWED: AllowedMessage[] = [
  // Drawings (text boxes, SmartArt) inside a Word paragraph render a <div> inside a <p>.
  { message: /cannot (contain a nested|be a descendant of) <p>|<div> cannot be a descendant of <p>|<p> cannot contain a nested <div>/, item: 'W-PDIV' },
  // pdf.js's ink drawing session leaves a window pointerdown listener behind (WebKit, under load).
  { message: /DrawingEditor\.#currentDraw\.isCancellable/, item: 'PDF-INK1', files: ['pdf-annotations.spec.ts'] },
  // WebKit applies worker-src to a blob module worker's import, so the harness's app worker can't load.
  { message: /^: Importing a module script failed\.$/, item: 'C1G', files: ['citations-quality.spec.ts'] },
];

/** React's development messages: by text, for builds that log them without a React frame. */
const REACT_TEXT = [
  /Maximum update depth exceeded/,
  /cannot be a (child|descendant) of|cannot contain a nested|validateDOMNesting|will cause a hydration error/,
  /Each child in a list should have a unique "key" prop|Encountered two children with the same key/,
  /Cannot update a component .* while rendering a different component|Cannot update during an existing state transition/,
  /changing an? (un)?controlled input to be (un)?controlled|A component is changing/,
  /React does not recognize the .* prop|Invalid DOM property|Received `?(true|false)`? for a non-boolean attribute|Unknown event handler property/,
  /is an invalid value for the .* css style property|NaN` is an invalid value/,
  /flushSync was called from inside a lifecycle method/,
  /The above error occurred in the|An error occurred in the <\w+> component|Uncaught error in a React tree/,
  /Can't perform a React state update on/,
  /Functions are not valid as a React child|Objects are not valid as a React child/,
];

/** A message logged from React's own code (Vite serves it from the optimised deps). */
const REACT_SOURCE = /\/(react-dom|react)(_[\w-]+)?\.js|\/node_modules\/react(-dom)?\//;

export interface Problem {
  kind: 'pageerror' | 'console';
  text: string;
  url?: string;
}

export function isReactMessage(msg: { type: string; text: string; url?: string }): boolean {
  if (msg.type !== 'error' && msg.type !== 'warning') return false;
  if (msg.url && REACT_SOURCE.test(msg.url)) return true;
  return REACT_TEXT.some((re) => re.test(msg.text));
}

/** printf-style console arguments as the browser's console shows them. */
export function formatConsole(args: unknown[]): string {
  const [first, ...rest] = args;
  if (typeof first !== 'string') return args.map(String).join(' ');
  const text = first.replace(/%[sdifoOc]/g, (spec) => (spec === '%c' ? (rest.shift(), '') : rest.length ? String(rest.shift()) : spec));
  return [text, ...rest.map((a) => (typeof a === 'string' ? a : JSON.stringify(a)))].join(' ');
}

export function allowedBy(problem: Problem, file: string, extra: RegExp[] = []): string | undefined {
  if (extra.some((re) => re.test(problem.text))) return 'test';
  const name = file.split(/[\\/]/).pop()!;
  return ALLOWED.find((a) => a.message.test(problem.text) && (!a.files || a.files.includes(name)))?.item;
}

/**
 * Unrun byte ranges of each library module in one test's V8 coverage, keyed by source path.
 * V8 reports nested ranges after the ones that hold them; painting them in that order leaves each
 * byte with the count of the innermost range around it.
 */
export function unrunRanges(entries: Array<{ url: string; source?: string; functions: Array<{ ranges: Array<{ startOffset: number; endOffset: number; count: number }> }> }>) {
  const out: Record<string, { length: number; unrun: Array<[number, number]> }> = {};
  for (const e of entries) {
    const m = /\/packages\/(core|react)\/src\/([^?#]+)/.exec(e.url);
    if (!m || !e.source) continue;
    const ran = new Uint8Array(e.source.length);
    const ranges = e.functions.flatMap((f) => f.ranges).sort((a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset);
    for (const r of ranges) ran.fill(r.count > 0 ? 1 : 0, r.startOffset, r.endOffset);
    const unrun: Array<[number, number]> = [];
    for (let i = 0; i < ran.length; i++) {
      if (ran[i]) continue;
      const start = i;
      while (i < ran.length && !ran[i]) i++;
      unrun.push([start, i]);
    }
    out[`packages/${m[1]}/src/${m[2]}`] = { length: ran.length, unrun };
  }
  return out;
}

export const test = base.extend<{ allowConsole: RegExp[]; consoleGuard: void; jsCoverage: void }>({
  /**
   * PW_COVERAGE=1 (Chromium only): writes the unrun ranges of each library module this test loaded
   * to coverage/e2e/ (Playwright empties test-results/ on each run); scripts/e2e-coverage.mjs merges them. Code in workers is not seen.
   */
  jsCoverage: [
    async ({ page, browserName }, use, info) => {
      const on = !!process.env.PW_COVERAGE && browserName === 'chromium';
      if (on) await page.coverage.startJSCoverage({ resetOnNavigation: false });
      await use();
      if (!on) return;
      // A test that closed its page has nothing to report.
      const entries = await page.coverage.stopJSCoverage().catch(() => []);
      const result = unrunRanges(entries);
      const dir = join(process.cwd(), 'coverage', 'e2e');
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `${info.testId}.json`), JSON.stringify(result));
    },
    { auto: true },
  ],
  allowConsole: [[], { option: true }],
  consoleGuard: [
    async ({ context, allowConsole }, use, info) => {
      const problems: Problem[] = [];
      const pending: Promise<unknown>[] = [];
      const watch = (page: Page) => {
        page.on('pageerror', (e) => problems.push({ kind: 'pageerror', text: `${e.name}: ${e.message}` }));
        page.on('console', (m) => {
          const url = m.location().url;
          if (!isReactMessage({ type: m.type(), text: m.text(), url })) return;
          // React logs a format string ("In HTML, %s cannot be …") with the values as arguments.
          pending.push(
            Promise.all(m.args().map((a) => a.jsonValue().catch(() => '?')))
              .then((args) => problems.push({ kind: 'console', text: formatConsole(args), url }))
              .catch(() => problems.push({ kind: 'console', text: m.text(), url })),
          );
        });
      };
      context.pages().forEach(watch);
      context.on('page', watch);
      await use();
      await Promise.all(pending);
      const allowed = problems.map((p) => ({ ...p, allowedBy: allowedBy(p, info.file, allowConsole) }));
      const failing = allowed.filter((p) => !p.allowedBy);
      if (allowed.length) await info.attach('console-guard.json', { body: JSON.stringify(allowed, null, 2), contentType: 'application/json' });
      // Known messages are reported (for the plan items) but don't fail the run.
      for (const p of allowed.filter((p) => p.allowedBy && p.allowedBy !== 'test')) info.annotations.push({ type: 'console-allowed', description: `${p.allowedBy}: ${p.text.slice(0, 200)}` });
      if (failing.length) {
        const unique = [...new Set(failing.map((p) => `${p.kind}: ${(p.text.split('\n')[0] ?? '').slice(0, 300)}`))];
        throw new Error(`Console guard: ${failing.length} React error(s)/warning(s) or uncaught page error(s):\n  ${unique.join('\n  ')}\nFix the cause, or add it to ALLOWED in tests/visual/fixtures/test.ts with its plan item.`);
      }
    },
    { auto: true },
  ],
});
