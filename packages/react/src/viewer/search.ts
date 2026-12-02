/** The search slice of the controller: the bar's open state and the search over the document. */
import { useCallback, useEffect, useState, type RefObject } from 'react';
import { useSearch } from '../SearchBar';
import type { SearchOptions } from '../search';
import type { SearchIndex } from '../types';

export function useSearchState(
  bodyRef: RefObject<HTMLDivElement | null>,
  canSearch: boolean,
  searchIndex: SearchIndex | undefined,
  resetKey: unknown,
  onResults: (count: number, current: number, query: string) => void,
) {
  const searchApi = useSearch(bodyRef, canSearch, searchIndex);
  const [open, setOpenState] = useState(false);

  const clearSearch = useCallback(() => {
    setOpenState(false);
    searchApi.clear();
    bodyRef.current?.focus();
  }, [searchApi, bodyRef]);

  // A new document starts with search closed.
  useEffect(() => {
    setOpenState(false);
    searchApi.clear();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);

  useEffect(() => {
    if (searchApi.state.query) onResults(searchApi.state.count, searchApi.state.current, searchApi.state.query);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchApi.state]);

  const setSearchOpen = useCallback(
    (next: boolean) => {
      if (next) setOpenState(canSearch);
      else clearSearch();
    },
    [canSearch, clearSearch],
  );
  const find = useCallback((query: string, opts?: SearchOptions) => (canSearch ? searchApi.search(query, opts) : 0), [canSearch, searchApi]);

  return { searchApi, open: open && canSearch, rawOpen: open, setSearchOpen, clearSearch, find };
}
