/**
 * A `test` that fails when React reports a bug in the console: an update loop ("Maximum update
 * depth exceeded"), a render-phase update, a missing or duplicate key, invalid DOM nesting and the
 * like. These are logged, not thrown, so a test that only checks the page would pass with them.
 *
 *   import { test, expect } from './fixtures/react-errors';
 *
 * The check runs after the test body, so a failure names every message seen. A test that expects
 * one of these can read and clear `reactErrors` itself.
 */
import { test as base, expect } from '@playwright/test';

/** Console messages React logs for bugs in the app or the library (React 18 and 19 wording). */
export const REACT_ERROR_PATTERNS: RegExp[] = [
  /Maximum update depth exceeded/,
  /Too many re-renders/,
  /Cannot update a component .* while rendering a different component/,
  /Cannot update during an existing state transition/,
  /Each child in a list should have a unique "key"/,
  /Encountered two children with the same key/,
  /validateDOMNesting|cannot be a (child|descendant) of|cannot contain a nested/,
  /A component is changing an? (un)?controlled input/,
  /Can't perform a React state update on (an|a component that hasn't been) unmounted/,
  /The result of getSnapshot should be cached/,
  /Received `(true|false)` for a non-boolean attribute/,
  /Invalid DOM property/,
];

export const test = base.extend<{ reactErrors: string[] }>({
  reactErrors: [
    async ({ page }, use) => {
      const seen: string[] = [];
      page.on('console', (msg) => {
        if (msg.type() !== 'error' && msg.type() !== 'warning') return;
        const text = msg.text();
        if (REACT_ERROR_PATTERNS.some((p) => p.test(text))) seen.push(text.split('\n')[0]!.slice(0, 300));
      });
      page.on('pageerror', (e) => {
        if (REACT_ERROR_PATTERNS.some((p) => p.test(e.message))) seen.push(e.message.split('\n')[0]!.slice(0, 300));
      });
      await use(seen);
      expect(seen, 'React logged errors').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
