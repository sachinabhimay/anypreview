/** Printing, downloading and full screen. */
import { useCallback, useState, type RefObject } from 'react';
import type { DocSource } from '@anypreview/core';
import { loadSource } from '@anypreview/core/internal/load';
import type { I18n } from '../messages';
import { cloneForPrint, printJob, type PrintJob } from '../print';
import type { RendererInfo } from '../types';
import type { DocumentState } from '../useDocument';
import { downloadBytes, toError, warn } from '../util';

/** Layout for printing a copy of the document area: scroll boxes open up, sticky bits stay put. */
const FLOW_PRINT_CSS = `
.dp-print :is(.dp-body, .dp-table-wrap, .dp-table-scroll, .dp-code, .dp-markdown-wrap, .dp-markdown, .dp-json, .dp-nb, .dp-zip, .dp-zip__main, .dp-zip__preview, .dp-email, .dp-media, .dp-html, .dp-message) {
  overflow: visible !important; height: auto !important; max-height: none !important; min-height: 0 !important;
}
.dp-print :is(th, .dp-subbar) { position: static !important; }
.dp-print .dp-table thead { display: table-header-group; }
.dp-print .dp-table tr { break-inside: avoid; }
.dp-print .dp-code pre, .dp-print .dp-code code, .dp-print .dp-markdown-source { white-space: pre-wrap !important; overflow-wrap: anywhere; }
.dp-print :is(pre, figure, img, .dp-nb__cell) { break-inside: avoid; }
.dp-print img { max-width: 100%; }
`;

export interface OutputDeps {
  doc: DocumentState;
  locked: boolean;
  source: DocSource;
  info: RendererInfo;
  rootRef: RefObject<HTMLDivElement | null>;
  bodyRef: RefObject<HTMLDivElement | null>;
  i18n: I18n;
  announce: (text: string) => void;
  onError: (error: Error) => void;
}

export function useOutput({ doc, locked, source, info, rootRef, bodyRef, i18n, announce, onError }: OutputDeps) {
  const { m } = i18n;
  // Printing: the renderer says what to print; otherwise a copy of the document area flows onto paper.
  const [printing, setPrinting] = useState(false);
  const print = useCallback(async () => {
    if (doc.status !== 'ready' || locked || printing) return;
    setPrinting(true);
    announce(m.preparingPrint);
    try {
      let job: PrintJob;
      if (info.print) job = await info.print();
      else {
        const body = bodyRef.current;
        if (!body) return;
        const flow = cloneForPrint(body);
        flow.querySelectorAll('.dp-toolbar, .dp-search, .dp-sidebar, .dp-zip__tree, [role="status"]').forEach((n) => n.remove());
        job = { flow, css: FLOW_PRINT_CSS };
      }
      await printJob(job, { title: doc.fileName, lang: i18n.locale, dir: i18n.dir });
      announce('');
    } catch (err) {
      warn('printing failed', err);
      announce(m.printFailed);
    } finally {
      setPrinting(false);
    }
  }, [doc, locked, printing, info, m, i18n.locale, i18n.dir, announce, bodyRef]);

  const download = useCallback(() => {
    if (doc.status !== 'ready') return;
    const save = (bytes: Uint8Array, type: string) => downloadBytes(bytes, doc.fileName ?? `document.${doc.detection.ext}`, type);
    // A file read in pieces is fetched whole only when someone asks to keep it.
    if (doc.remote) {
      loadSource(source).then(
        (file) => save(file.bytes, doc.detection.mime),
        (err: unknown) => onError(toError(err)),
      );
      return;
    }
    // A file that was unlocked downloads as the protected original, never decrypted.
    save(doc.original ?? doc.bytes, doc.original ? 'application/octet-stream' : doc.detection.mime);
    // `source` changes with `doc` (a new source loads a new document).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc]);

  const toggleFullscreen = useCallback(() => {
    const el = rootRef.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void el.requestFullscreen?.();
  }, [rootRef]);

  return { printing, print, download, toggleFullscreen };
}
