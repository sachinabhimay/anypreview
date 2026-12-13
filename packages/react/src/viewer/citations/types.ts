import type { Citation, CitationResult } from '../../citations/types';

export interface CitationsState {
  /** The citations shown, from the `citations` prop or `set()`. */
  list: Citation[];
  /** Each citation's status and place, in list order (`pending` until the text is ready). */
  results: CitationResult[];
  /** The active citation's id. */
  active?: string;
  /** Show these citations instead (replaces the prop's list until the prop changes). */
  set: (list: Citation[]) => void;
  /** Go to a citation: its page comes into view, scrolled to the cited text, and it becomes active. */
  goTo: (id: string) => void;
  /** The next or previous citation in document order (skipping ones not found), wrapping around. */
  next: () => void;
  prev: () => void;
}

export interface CitationOptions {
  citations?: Citation[];
  onCitationsResolved?: (results: CitationResult[]) => void;
  onCitationClick?: (citation: Citation, result: CitationResult) => void;
  /** `false`: match large texts on the main thread too (the viewer's `workers` option). */
  workers?: boolean;
  /** The app's own matching worker (the viewer's `createMatchWorker` option, C1E). */
  createMatchWorker?: () => Worker;
}
