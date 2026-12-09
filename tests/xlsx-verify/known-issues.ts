/**
 * Problems the checks find that are known and filed as plan items, so CI stays green while they are
 * fixed. Each entry names its plan item; remove it when the item is done (the run reports entries
 * that no longer match anything, so stale ones are noticed).
 */
import type { Problem } from './ooxml-check.ts';

export interface KnownIssue {
  /** The plan item that fixes it. */
  item: string;
  /** Matches the problem's message (and part, when given). */
  message: RegExp;
  part?: RegExp;
}

export const KNOWN_ISSUES: KnownIssue[] = [];

export function knownIssue(p: Problem): KnownIssue | undefined {
  return KNOWN_ISSUES.find((k) => k.message.test(p.message) && (!k.part || k.part.test(p.part)));
}
