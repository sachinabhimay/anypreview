import type { KeyboardEvent } from 'react';

/**
 * Keyboard support for the tabs of a `role="tablist"` (WAI-ARIA tabs pattern, automatic activation),
 * set on each `role="tab"`:
 * Left/Right move to the previous/next tab and select it, Home/End go to the first/last.
 * Arrows follow the reading direction in right-to-left layouts.
 */
export function onTabKeyDown(e: KeyboardEvent<HTMLElement>) {
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
  const list = e.currentTarget.closest<HTMLElement>('[role="tablist"]');
  if (!list) return;
  const tabs = [...list.querySelectorAll<HTMLElement>('[role="tab"]:not([disabled])')];
  const i = tabs.indexOf(e.currentTarget);
  if (i < 0) return;
  const rtl = getComputedStyle(list).direction === 'rtl';
  let n: number;
  if (e.key === 'Home') n = 0;
  else if (e.key === 'End') n = tabs.length - 1;
  else if (e.key === 'ArrowRight') n = rtl ? i - 1 : i + 1;
  else if (e.key === 'ArrowLeft') n = rtl ? i + 1 : i - 1;
  else return;
  e.preventDefault();
  const tab = tabs[(n + tabs.length) % tabs.length]!;
  tab.focus();
  tab.click();
}

/**
 * Arrow keys move between a `role="toolbar"`'s controls (WAI-ARIA toolbar pattern). Text fields and
 * selects keep their own arrow keys; Tab still reaches every control.
 */
export function onToolbarKeyDown(e: KeyboardEvent<HTMLElement>) {
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
  const target = e.target as HTMLElement;
  if (/^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName)) return;
  const items = [...e.currentTarget.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled])')].filter(
    (el) => el.offsetParent !== null,
  );
  const i = items.indexOf(target);
  if (i < 0) return;
  const rtl = getComputedStyle(e.currentTarget).direction === 'rtl';
  const forward = e.key === 'ArrowRight' ? !rtl : e.key === 'ArrowLeft' ? rtl : undefined;
  const n = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : i + (forward ? 1 : -1);
  e.preventDefault();
  items[(n + items.length) % items.length]!.focus();
}
