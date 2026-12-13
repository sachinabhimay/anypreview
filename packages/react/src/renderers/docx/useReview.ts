/** Tracked changes: opening a change's card, and accepting or rejecting changes. */
import { useEffect, useLayoutEffect, useMemo, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type RefObject } from 'react';
import type { DocxDocument, DocxRevision, MarkupMode } from '@anypreview/core';
import type { DocxOp } from '@anypreview/core/edit';
import type { DocxEditing } from './editing';

export type Decision = 'accept' | 'reject';
export type Decisions = ReadonlyMap<number, Decision>;

/** The tracked change open in its card, and where the card goes (unscaled page coordinates). */
interface SelectedChange {
  rev: number;
  box: { top: number; left: number };
}

/** These changes, with the other half of every move among them. */
export function withMoveHalves(revs: DocxRevision[], all: readonly DocxRevision[]): readonly DocxRevision[] {
  const moves = new Set(revs.flatMap((r) => (r.move ? [r.move] : [])));
  if (!moves.size) return revs;
  return all.filter((r) => revs.includes(r) || (r.move && moves.has(r.move) && (r.kind === 'moveFrom' || r.kind === 'moveTo')));
}

interface Options {
  /** The document as the markup mode shows it. */
  doc: DocxDocument;
  revisions: DocxRevision[] | undefined;
  decisions: Decisions | undefined;
  markup: MarkupMode;
  setMarkup: (mode: MarkupMode) => void;
  dx: DocxEditing | undefined;
  pagesRef: RefObject<HTMLDivElement | null>;
  /** Change when the pages were laid out or drawn anew. */
  pages: unknown;
  near: unknown;
  scale: number;
  focusDocument: () => void;
}

export function useReview({ doc, revisions, decisions, markup, setMarkup, dx, pagesRef, pages, near, scale, focusDocument }: Options) {
  const hasRevisions = !!revisions?.length;
  const isPending = (r: DocxRevision) => r.at !== undefined && !decisions?.has(r.at);
  /** Changes still to accept or reject (those of the body; others cannot be decided here). */
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const pending = useMemo(() => (revisions ?? []).filter(isPending), [revisions, decisions]);
  const [selected, setSelected] = useState<SelectedChange>();
  useEffect(() => setSelected(undefined), [doc]);
  const select = (el: HTMLElement) => {
    const root = pagesRef.current;
    if (!root) return;
    const base = root.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    setSelected({ rev: Number(el.dataset.rev), box: { top: (r.bottom - base.top) / scale + 4, left: (r.left - base.left) / scale } });
  };
  // The selected change is highlighted wherever its pieces are.
  useLayoutEffect(() => {
    const root = pagesRef.current;
    if (!root || !selected) return;
    const els = root.querySelectorAll<HTMLElement>(`.dp-docx__page [data-rev="${selected.rev}"]`);
    for (const el of els) el.dataset.selected = '';
    return () => els.forEach((el) => delete el.dataset.selected);
  }, [pagesRef, selected, pages]);
  // All Markup: changes are in the tab order; Enter or Space opens one's card.
  useLayoutEffect(() => {
    const root = pagesRef.current;
    if (!root || markup !== 'all' || !hasRevisions) return;
    const els = [...root.querySelectorAll<HTMLElement>('.dp-docx__page [data-rev]')];
    for (const el of els) el.tabIndex = 0;
    return () => els.forEach((el) => el.removeAttribute('tabindex'));
  }, [pagesRef, markup, hasRevisions, pages, near]);

  const rev = selected && revisions?.[selected.rev];
  return {
    hasRevisions,
    pending,
    selected: rev && { rev, box: selected.box, isPending: isPending(rev) },
    close: () => setSelected(undefined),
    /** Accept or reject changes as one undo step (a move's two halves together). */
    resolve: (revs: DocxRevision[], decision: Decision) => {
      if (!dx) return;
      const ops = withMoveHalves(revs, revisions ?? [])
        .filter(isPending)
        .map((r): DocxOp => ({ type: 'docx.resolveRevision', at: r.at!, decision }));
      setSelected(undefined);
      if (ops.length) dx.session.dispatch(ops);
      focusDocument();
    },
    /** A change bar in Simple Markup shows All Markup; a change in All Markup opens its card. True when the click was one of these. */
    onClick: (e: ReactMouseEvent<HTMLDivElement>): boolean => {
      if (!hasRevisions) return false;
      const target = e.target as Element;
      const block = target.closest<HTMLElement>('.dp-docx__page .dp-docx__block[data-changed]');
      if (markup === 'simple' && block && e.clientX < block.getBoundingClientRect().left) {
        setMarkup('all');
        return true;
      }
      const change = target.closest<HTMLElement>('.dp-docx__page [data-rev]');
      if (markup !== 'all' || !change) return false;
      select(change);
      return true;
    },
    onKeyDown: (e: ReactKeyboardEvent<HTMLDivElement>): boolean => {
      if (e.key === 'Escape' && selected) {
        setSelected(undefined);
        return true;
      }
      const change = e.target as HTMLElement;
      if (markup !== 'all' || (e.key !== 'Enter' && e.key !== ' ') || !change.matches('.dp-docx__page [data-rev]')) return false;
      e.preventDefault();
      select(change);
      return true;
    },
  };
}
