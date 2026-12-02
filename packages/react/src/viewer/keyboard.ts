/** The viewer's keyboard handling while focus is inside it: arrow-key scrolling, then commands. */
import type { KeyboardEvent, RefObject } from 'react';
import { commandForKey, type Command } from './commands';

export function handleViewerKey(e: KeyboardEvent, bodyRef: RefObject<HTMLDivElement | null>, commands: readonly Command[]): void {
  // A viewer nested inside this one (a file in a ZIP, an email attachment) already handled it.
  if (e.defaultPrevented) return;
  const target = e.target as HTMLElement;
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable;
  // Arrow keys scroll the focused document area. Most browsers do this on their own, but not all
  // (WebKit on Linux leaves a focused scroll box still), so do it here the same way everywhere.
  const body = bodyRef.current;
  if (body && target === body && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
    const step = 40;
    const dy = e.key === 'ArrowDown' ? step : e.key === 'ArrowUp' ? -step : 0;
    const dx = e.key === 'ArrowRight' ? step : e.key === 'ArrowLeft' ? -step : 0;
    const canScroll = dy ? body.scrollHeight > body.clientHeight : dx ? body.scrollWidth > body.clientWidth : false;
    if (canScroll) {
      e.preventDefault();
      body.scrollBy({ top: dy, left: dx });
      return;
    }
  }
  const command = commandForKey(e, commands, typing);
  if (!command) return;
  e.preventDefault();
  command.run();
}
