/** Reading `data-citation-part` into a location (C6); its own module so the resolve and email chunks share only this. */
import type { CitationLocation } from './types';

/**
 * A part a renderer marks with `data-citation-part` (C6): `cell:3`, `output:3` (notebook cells,
 * 1-based), `subject` or `body` (email).
 */
export function partLocation(value: string | null | undefined): CitationLocation | undefined {
  if (!value) return undefined;
  if (value === 'subject' || value === 'body') return { kind: 'email', part: value };
  const [kind, n] = value.split(':');
  const cell = Number(n);
  if ((kind === 'cell' || kind === 'output') && Number.isInteger(cell) && cell > 0) return { kind: 'cell', cell, ...(kind === 'output' ? { output: true } : {}) };
  return undefined;
}
