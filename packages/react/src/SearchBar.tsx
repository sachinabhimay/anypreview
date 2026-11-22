import { useCallback, useEffect, useId, useRef, useState, type RefObject } from 'react';
import { clearHighlights, findMatches, paintHighlights, revealRange, type SearchOptions } from './search';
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
 */
export function useSearch(bodyRef: RefObject<HTMLElement | null>, enabled: boolean) {
  const id = useId();
  const [state, setState] = useState<SearchState>({ query: '', options: {}, count: 0, current: -1 });
  const ranges = useRef<Range[]>([]);
  const stateRef = useRef(state);
  stateRef.current = state;

  const run = useCallback(
    (query: string, options: SearchOptions, keepIndex: boolean, reveal: boolean) => {
      const root = bodyRef.current;
      if (!root || !enabled || !query) {
        ranges.current = [];
        clearHighlights(id);
        setState({ query, options, count: 0, current: -1 });
        return 0;
      }
      const found = findMatches(root, query, options);
      ranges.current = found;
      let current = keepIndex ? Math.min(stateRef.current.current, found.length - 1) : 0;
      if (!keepIndex && found.length) {
        // Start from the first match at or after the top of the view, like browser find.
        const top = root.getBoundingClientRect().top;
        const idx = found.findIndex((r) => r.getBoundingClientRect().bottom >= top);
        current = idx >= 0 ? idx : 0;
      }
      if (!found.length) current = -1;
      paintHighlights(id, found, current);
      if (reveal && current >= 0) revealRange(found[current]!, root);
      setState({ query, options, count: found.length, current });
      return found.length;
    },
    [bodyRef, enabled, id],
  );

  const search = useCallback((query: string, options: SearchOptions = stateRef.current.options) => run(query, options, false, true), [run]);

  const step = useCallback(
    (dir: 1 | -1) => {
      const { count, current } = stateRef.current;
      if (!count) return;
      const next = (current + dir + count) % count;
      paintHighlights(id, ranges.current, next);
      const root = bodyRef.current;
      if (root && ranges.current[next]) revealRange(ranges.current[next]!, root);
      setState((s) => ({ ...s, current: next }));
    },
    [bodyRef, id],
  );

  const clear = useCallback(() => {
    ranges.current = [];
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
