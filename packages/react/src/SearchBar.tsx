import { useCallback, useEffect, useId, useRef, useState, type RefObject } from 'react';
import { buildMatcher, clearHighlights, countMatches, findMatches, paintHighlights, revealRange, type SearchOptions } from './search';
import type { SearchIndex } from './types';
import { useI18n } from './messages';

export interface SearchState {
  query: string;
  options: SearchOptions;
  count: number;
  /** 0-based index of the current match, or -1. */
  current: number;
}

/**
 * Search controller for one viewer: runs the search over the viewer body, keeps results current
 * when the document re-renders, and moves between matches.
 *
 * With a `SearchIndex` (renderers that keep only part of the document drawn, like long PDFs) the
 * matches are counted from the index across the whole document; the drawn ones are highlighted,
 * and stepping to a match elsewhere brings its page into view first.
 */
export function useSearch(bodyRef: RefObject<HTMLElement | null>, enabled: boolean, index?: SearchIndex) {
  const id = useId();
  const [state, setReactState] = useState<SearchState>({ query: '', options: {}, count: 0, current: -1 });
  /** DOM mode: every match. Index mode: the drawn match for each entry of `virtual` (or a hole). */
  const ranges = useRef<Array<Range | undefined>>([]);
  /** Index mode: every match as (unit, k-th in unit). */
  const virtual = useRef<Array<{ unit: number; k: number; reveal?: () => void }>>([]);
  const pendingReveal = useRef(false);
  const pendingTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // The latest search, updated as soon as a search runs. Delayed re-runs (after pages draw) read it,
  // so they must never see an older query just because React has not re-rendered yet.
  const stateRef = useRef(state);
  const setState = (next: SearchState) => {
    stateRef.current = next;
    setReactState(next);
  };
  const indexRef = useRef(index);
  indexRef.current = index;
  /** Per-unit counts for the last query, reused while the index and query are unchanged. */
  const counts = useRef<{ key: string; index?: SearchIndex; perUnit: number[] }>({ key: '', perUnit: [] });

  const paint = (current: number) => {
    const drawn: Range[] = [];
    let cur = -1;
    ranges.current.forEach((r, i) => {
      if (!r) return;
      if (i === current) cur = drawn.length;
      drawn.push(r);
    });
    paintHighlights(id, drawn, cur);
  };

  /** Index mode: count per unit, then line up the drawn units' DOM matches with the count. */
  const runIndexed = (idx: SearchIndex, query: string, options: SearchOptions) => {
    const key = `${options.matchCase ? 1 : 0}${options.wholeWord ? 1 : 0}${query}`;
    if (counts.current.key !== key || counts.current.index !== idx) {
      const re = buildMatcher(query, options);
      const perUnit: number[] = [];
      for (let u = 0; u < idx.units; u++) {
        const t = idx.text(u);
        perUnit.push(t ? countMatches(t, re) : 0);
      }
      counts.current = { key, index: idx, perUnit };
    }
    const list: Array<{ unit: number; k: number; reveal?: () => void }> = [];
    const drawn: Array<Range | undefined> = [];
    const re = idx.parts ? buildMatcher(query, options) : undefined;
    counts.current.perUnit.forEach((n, unit) => {
      if (!n) return;
      if (idx.parts && re) {
        // Match by match, part by part: drawn parts give their ranges, others a way to reveal them.
        let k = 0;
        for (const part of idx.parts(unit)) {
          const m = countMatches(part.text, re);
          if (!m) continue;
          const el = part.element();
          const found = el ? findMatches(el, query, options) : [];
          for (let j = 0; j < m; j++, k++) {
            list.push({ unit, k, reveal: part.reveal });
            drawn.push(found[j]);
          }
        }
        return;
      }
      const el = idx.element(unit);
      const found = el ? findMatches(el, query, options) : [];
      for (let k = 0; k < n; k++) {
        list.push({ unit, k });
        drawn.push(found[k]);
      }
    });
    virtual.current = list;
    ranges.current = drawn;
    return list.length;
  };

  const reveal = (current: number) => {
    const root = bodyRef.current;
    const r = ranges.current[current];
    if (r && root) {
      revealRange(r, root);
      pendingReveal.current = false;
    } else if (indexRef.current && virtual.current[current]) {
      // Not drawn yet: bring its page into view; the re-run after it draws reveals the match.
      const v = virtual.current[current]!;
      if (v.reveal) v.reveal();
      else indexRef.current.reveal(v.unit);
      pendingReveal.current = true;
      // The re-run on redraw watches for DOM changes from the next render on; the unit may be drawn
      // before that (WebKit often is), so look again shortly in any case.
      clearTimeout(pendingTimer.current);
      pendingTimer.current = setTimeout(() => {
        if (pendingReveal.current) runRef.current(stateRef.current.query, stateRef.current.options, true, false);
      }, 300);
    }
  };

  const run = useCallback(
    (query: string, options: SearchOptions, keepIndex: boolean, doReveal: boolean) => {
      const root = bodyRef.current;
      const idx = indexRef.current;
      if (!root || !enabled || !query) {
        ranges.current = [];
        virtual.current = [];
        clearHighlights(id);
        setState({ query, options, count: 0, current: -1 });
        return 0;
      }
      let count: number;
      if (idx) count = runIndexed(idx, query, options);
      else {
        ranges.current = findMatches(root, query, options);
        count = ranges.current.length;
      }
      // A re-run that finds the first matches (text still arriving) starts like a fresh search.
      const fresh = !keepIndex || (stateRef.current.current < 0 && count > 0);
      if (fresh && keepIndex) doReveal = true;
      let current = fresh ? 0 : Math.min(stateRef.current.current, count - 1);
      if (fresh && count) {
        // Start from the first match at or after the top of the view, like browser find.
        const top = root.getBoundingClientRect().top;
        if (idx) {
          let topUnit = 0;
          for (let u = 0; u < idx.units; u++) {
            const el = idx.element(u);
            if (el && el.getBoundingClientRect().bottom >= top) {
              topUnit = u;
              break;
            }
          }
          const i = virtual.current.findIndex((v) => v.unit >= topUnit);
          current = i >= 0 ? i : 0;
        } else {
          const i = ranges.current.findIndex((r) => r!.getBoundingClientRect().bottom >= top);
          current = i >= 0 ? i : 0;
        }
      }
      if (!count) current = -1;
      paint(current);
      if (current >= 0 && (doReveal || (pendingReveal.current && ranges.current[current]))) reveal(current);
      setState({ query, options, count, current });
      return count;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bodyRef, enabled, id],
  );

  const runRef = useRef(run);
  runRef.current = run;
  useEffect(() => () => clearTimeout(pendingTimer.current), []);

  const search = useCallback((query: string, options: SearchOptions = stateRef.current.options) => run(query, options, false, true), [run]);

  const step = useCallback(
    (dir: 1 | -1) => {
      const { count, current } = stateRef.current;
      if (!count) return;
      const next = (current + dir + count) % count;
      paint(next);
      reveal(next);
      setState({ ...stateRef.current, current: next });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bodyRef, id],
  );

  const clear = useCallback(() => {
    ranges.current = [];
    virtual.current = [];
    pendingReveal.current = false;
    clearHighlights(id);
    setState({ query: '', options: stateRef.current.options, count: 0, current: -1 });
  }, [id]);

  // The document may re-render (pages drawn, sheets switched, fonts re-laid out): search again.
  useEffect(() => {
    const root = bodyRef.current;
    if (!root || !state.query) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(() => run(stateRef.current.query, stateRef.current.options, true, false), 250);
    });
    observer.observe(root, { subtree: true, childList: true, characterData: true });
    return () => {
      observer.disconnect();
      clearTimeout(timer);
    };
  }, [bodyRef, state.query, run]);

  // More of the index became available (text still being read): count again.
  useEffect(() => {
    if (index && stateRef.current.query) run(stateRef.current.query, stateRef.current.options, true, false);
  }, [index, run]);

  useEffect(() => () => clearHighlights(id), [id]);

  return { state, search, next: () => step(1), prev: () => step(-1), clear };
}

export interface SearchBarProps {
  state: SearchState;
  onSearch: (query: string, options: SearchOptions) => void;
  onNext: () => void;
  onPrev: () => void;
  onClose: () => void;
}

export function SearchBar({ state, onSearch, onNext, onPrev, onClose }: SearchBarProps) {
  const [text, setText] = useState(state.query);
  const inputRef = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const update = (value: string, options = state.options) => {
    setText(value);
    clearTimeout(timer.current);
    // Short debounce so typing stays responsive on long documents.
    timer.current = setTimeout(() => onSearch(value, options), 120);
  };

  const { m } = useI18n();
  const status = !state.query ? '' : state.count ? m.searchStatus(state.current + 1, state.count) : m.noResults;

  return (
    <div className="dp-search" role="search">
      <input
        ref={inputRef}
        className="dp-input dp-search__input"
        type="search"
        placeholder={m.searchPlaceholder}
        aria-label={m.find}
        value={text}
        onChange={(e) => update(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            if (text !== state.query) onSearch(text, state.options);
            else if (e.shiftKey) onPrev();
            else onNext();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            onClose();
          }
        }}
      />
      <span className="dp-search__status" aria-live="polite">
        {status}
      </span>
      <button type="button" className="dp-btn" onClick={onPrev} disabled={!state.count} aria-label={m.previousMatch} title={`${m.previousMatch} (Shift+Enter)`}>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
          <path d="M3.5 10 8 5.5l4.5 4.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <button type="button" className="dp-btn" onClick={onNext} disabled={!state.count} aria-label={m.nextMatch} title={`${m.nextMatch} (Enter)`}>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
          <path d="M3.5 6 8 10.5 12.5 6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <button
        type="button"
        className="dp-btn dp-btn--text dp-search__toggle"
        aria-pressed={!!state.options.matchCase}
        title={m.matchCase}
        aria-label={m.matchCase}
        onClick={() => onSearch(text, { ...state.options, matchCase: !state.options.matchCase })}
      >
        Aa
      </button>
      <button
        type="button"
        className="dp-btn dp-btn--text dp-search__toggle"
        aria-pressed={!!state.options.wholeWord}
        title={m.wholeWords}
        aria-label={m.wholeWords}
        onClick={() => onSearch(text, { ...state.options, wholeWord: !state.options.wholeWord })}
      >
        <u>ab</u>
      </button>
      <button type="button" className="dp-btn" onClick={onClose} aria-label={m.closeSearch} title={`${m.closeSearch} (Esc)`}>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
          <path d="M4 4l8 8M12 4l-8 8" strokeLinecap="round" />
        </svg>
      </button>
    </div>
  );
}
