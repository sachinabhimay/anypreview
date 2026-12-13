import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { citationSpeech, documentOrder, SHOWN } from '../../citations/order';
import type { Citation, CitationResult, CitationText } from '../../citations/types';
import type { Messages, PageKind } from '../../messages';
import { revealRange } from '../../search';
import { useLatest } from '../../useLatest';
import type { CitationDrawing } from './drawing';
import type { Hosts } from './results';

interface Options {
  bodyRef: RefObject<HTMLDivElement | null>;
  list: Citation[];
  results: CitationResult[];
  active: string | undefined;
  setActive: (id: string) => void;
  hosts: Hosts;
  source: () => CitationText | null | undefined;
  drawing: CitationDrawing;
  pendingReveal: RefObject<string | undefined>;
  /** Draw again. */
  bump: () => void;
  goToPage: (page: number) => void;
  resetKey: unknown;
  m: Messages;
  pageKind: PageKind;
}

/** Going to a citation, and to the next and previous one, with what screen readers hear. */
export function useCitationNavigation(options: Options) {
  const { bodyRef, active, resetKey } = options;
  // Everything below reads the render of the moment, so the functions themselves never change.
  const now = useLatest(options);
  const activeRef = useLatest(active);
  // The sheet shown of the active cell citation over several sheets (C3D).
  const part = useRef(0);
  // What the polite live region says after going to a citation (CIT-21).
  const [announcement, setAnnouncement] = useState('');
  const saying = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => setAnnouncement(''), [resetKey]);

  const announce = useCallback(
    (citation: Citation, result: CitationResult) => {
      const { results, pageKind, m } = now.current;
      const ids = documentOrder(results);
      const at = ids.indexOf(citation.id);
      // Where it is among the shown ones, for "Citation 2 of 5".
      const speech = citationSpeech(citation, result, at < 0 ? undefined : { n: at + 1, count: ids.length }, pageKind, m);
      // A live region does not repeat text that did not change (C5B): clear it, and say it once the
      // cleared region is drawn (well after React's render), so a citation chosen again is announced again.
      setAnnouncement('');
      clearTimeout(saying.current);
      saying.current = setTimeout(() => setAnnouncement(speech), 100);
    },
    [now],
  );

  /** Bring a citation into view. One not drawn yet is left in `pendingReveal`, with its page on the way. `sheet`: see `goTo`. */
  const reveal = useCallback(
    (c: Citation, r: CitationResult, sheet: number) => {
      const { hosts, source, drawing, pendingReveal, bump, goToPage } = now.current;
      const { regions, cells, attachments } = hosts;
      const body = bodyRef.current;
      const src = source();
      pendingReveal.current = undefined;
      const once = (show: () => void) => {
        pendingReveal.current = c.id;
        show();
        // Pages may draw before the observer sees it (or without changing the DOM): look again.
        setTimeout(bump, 300);
        setTimeout(bump, 1000);
      };
      if (c.target.type === 'attachment' && attachments) {
        // Inside an attachment: the email opens it in its nested viewer and goes there (C6).
        attachments.show(c.target.attachment, { ...c, target: c.target.target });
      } else if (r.cells && cells) {
        // Cells: the renderer shows the sheet and scrolls them into view.
        const count = r.sheets?.length ?? 1;
        part.current = sheet < 0 ? count - 1 : Math.min(sheet, count - 1);
        cells.show(r, part.current);
      } else if (r.region && r.page) {
        // Where the page is shown now; none means it isn't drawn (or another slide is presented).
        const page = r.page;
        if (drawing.revealRegion(c.id, regions ? regions.element(page - 1) : undefined)) return;
        once(() => (regions ? regions.reveal(page - 1) : goToPage(page)));
      } else if (r.start !== undefined && r.end !== undefined && r.end > r.start && src && body) {
        const { start } = r;
        const [range] = src.ranges(start, r.end);
        if (range) revealRange(range, body);
        else once(() => src.reveal(start));
      } else if (r.page) goToPage(r.page);
    },
    [now, bodyRef],
  );

  /** `sheet`: the sheet to show of a cell citation over several, -1 for its last. */
  const goTo = useCallback(
    (cid: string, aloud = true, sheet = 0) => {
      const { list, results, setActive } = now.current;
      const r = results.find((x) => x.id === cid);
      const c = list.find((x) => x.id === cid);
      if (!r || !c) return;
      setActive(cid);
      activeRef.current = cid;
      if (aloud) announce(c, r);
      if (SHOWN.has(r.status)) reveal(c, r, sheet);
    },
    [now, activeRef, announce, reveal],
  );

  /** Go to the next or previous shown citation; returns its id. */
  const step = useCallback(
    (dir: 1 | -1) => {
      const { results, hosts } = now.current;
      const ids = documentOrder(results);
      if (!ids.length) return undefined;
      const at = activeRef.current ? ids.indexOf(activeRef.current) : -1;
      // A cell citation over several sheets: its other sheets first (C3D).
      const cur = at < 0 ? undefined : results.find((x) => x.id === ids[at]);
      const sheet = part.current + dir;
      if (cur?.sheets && sheet >= 0 && sheet < cur.sheets.length && hosts.cells) {
        part.current = sheet;
        hosts.cells.show(cur, sheet);
        return cur.id;
      }
      const next = at < 0 ? (dir > 0 ? 0 : ids.length - 1) : (at + dir + ids.length) % ids.length;
      goTo(ids[next]!, true, dir < 0 ? -1 : 0);
      return ids[next];
    },
    [now, activeRef, goTo],
  );

  /**
   * The next / previous citation keys: like `next()` and `prev()`, and when focus is in the
   * document it moves to the citation's mark, so Tab and Enter carry on from there.
   */
  const stepFromKeys = useCallback(
    (dir: 1 | -1) => {
      const inDocument = !!bodyRef.current?.contains(document.activeElement);
      const cid = step(dir);
      if (cid && inDocument) now.current.drawing.focusMark(cid);
    },
    [now, bodyRef, step],
  );

  return { goTo, step, stepFromKeys, announcement, activeRef };
}
