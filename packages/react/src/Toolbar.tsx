import { useEffect, useState } from 'react';
import type { DetectionResult } from '@openpreview/core';
import { DownloadIcon, FileIcon, FullscreenIcon, PrintIcon, RotateIcon, ZoomInIcon, ZoomOutIcon } from './icons';
import type { Zoom } from './types';
import { onToolbarKeyDown } from './a11y';
import { useI18n, type Messages } from './messages';

export interface ToolbarProps {
  fileName?: string;
  detection?: DetectionResult;
  page?: number;
  pageCount?: number;
  pageLabel: 'page' | 'slide' | 'sheet';
  onGoTo: (page: number) => void;
  zoom: Zoom;
  /** Effective scale (1 = 100%). */
  scale: number;
  canZoom: boolean;
  /** The renderer supports fit-width / fit-page / actual. */
  canFit: boolean;
  canRotate: boolean;
  canSearch: boolean;
  searchOpen: boolean;
  /** The document has thumbnails or an outline for the side panel. */
  canSidebar: boolean;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  onToggleSearch: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onZoom: (zoom: Zoom) => void;
  onRotate: () => void;
  onDownload?: () => void;
  onPrint?: () => void;
  /** A print job is being prepared. */
  printing?: boolean;
  onFullscreen: () => void;
}

const PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];
const MODES: Array<[Zoom, keyof Messages]> = [
  ['auto', 'zoomAuto'],
  ['fit-width', 'zoomFitWidth'],
  ['fit-page', 'zoomFitPage'],
  ['actual', 'zoomActual'],
];

const isDigit = (cp: number) => /\p{Nd}/u.test(String.fromCodePoint(cp));

/** Any Unicode decimal digits → ASCII ("١٢" → "12"): digits come in runs of ten from zero. */
export function asciiDigits(text: string): string {
  return text.replace(/\p{Nd}/gu, (d) => {
    const cp = d.codePointAt(0)!;
    let start = cp;
    while (isDigit(start - 1)) start--;
    return String((cp - start) % 10);
  });
}

function PageBox({ page, pageCount, label, onGoTo }: { page: number; pageCount: number; label: ToolbarProps['pageLabel']; onGoTo: (n: number) => void }) {
  const [draft, setDraft] = useState(String(page));
  useEffect(() => setDraft(String(page)), [page]);
  const { m, num } = useI18n();
  const name = m.pageName(label);
  const prevLabel = m.previousPage(label);
  const nextLabel = m.nextPage(label);
  const commit = () => {
    // Accept any script's digits (e.g. Arabic-Indic) typed into the box.
    const n = Number(asciiDigits(draft));
    if (Number.isFinite(n)) onGoTo(n);
    else setDraft(String(page));
  };
  return (
    <div className="dp-toolbar__pages" role="group" aria-label={m.pageNavigation(label)}>
      <button type="button" className="dp-btn" onClick={() => onGoTo(page - 1)} disabled={page <= 1} aria-label={prevLabel} title={`${prevLabel} (Page Up)`}>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
          <path d="M10 3.5 5.5 8l4.5 4.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <input
        className="dp-input dp-toolbar__page-input"
        inputMode="numeric"
        aria-label={m.pageNumber(label)}
        value={draft}
        onChange={(e) => setDraft(e.target.value.replace(/[^\p{Nd}]/gu, ''))}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') setDraft(String(page));
        }}
        onBlur={commit}
        onFocus={(e) => e.target.select()}
      />
      <span className="dp-toolbar__meta">{m.pageOf(num(pageCount))}</span>
      <button type="button" className="dp-btn" onClick={() => onGoTo(page + 1)} disabled={page >= pageCount} aria-label={nextLabel} title={`${nextLabel} (Page Down)`}>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
          <path d="M6 3.5 10.5 8 6 12.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
    </div>
  );
}

export function Toolbar(p: ToolbarProps) {
  // Viewers without fit modes treat any mode as 100%.
  const zoomValue = typeof p.zoom === 'number' ? String(p.zoom) : p.canFit ? p.zoom : '1';
  const { m, pct } = useI18n();
  const presetMatch = typeof p.zoom === 'number' && PRESETS.some((v) => Math.abs(v - (p.zoom as number)) < 1e-6);
  return (
    <div className="dp-toolbar" role="toolbar" aria-label={m.documentControls} onKeyDown={onToolbarKeyDown}>
      <div className="dp-toolbar__title">
        {p.canSidebar ? (
          <button type="button" className="dp-btn" onClick={p.onToggleSidebar} aria-label={m.toggleSidePanel} aria-pressed={p.sidebarOpen} title={m.sidePanelTitle}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
              <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
              <path d="M6 2.5v11" />
            </svg>
          </button>
        ) : (
          <FileIcon />
        )}
        <span className="dp-toolbar__name" title={p.fileName}>
          {p.fileName ?? m.untitled}
        </span>
        {p.detection && <span className="dp-badge">{p.detection.ext.toUpperCase()}</span>}
      </div>
      {p.page !== undefined && p.pageCount !== undefined && p.pageCount > 1 && <PageBox page={p.page} pageCount={p.pageCount} label={p.pageLabel} onGoTo={p.onGoTo} />}
      <div className="dp-toolbar__actions">
        {p.canSearch && (
          <button type="button" className="dp-btn" onClick={p.onToggleSearch} aria-label={m.find} aria-pressed={p.searchOpen} title={m.findShortcut}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
              <circle cx="7" cy="7" r="4.5" />
              <path d="M10.5 10.5 14 14" strokeLinecap="round" />
            </svg>
          </button>
        )}
        {p.canZoom && (
          <>
            <button type="button" className="dp-btn" onClick={p.onZoomOut} aria-label={m.zoomOut} title={`${m.zoomOut} (Ctrl −)`}>
              <ZoomOutIcon />
            </button>
            <select
              className="dp-select dp-toolbar__zoom"
              aria-label={m.zoom}
              title={m.zoomShortcut}
              value={zoomValue}
              onChange={(e) => {
                const v = e.target.value;
                p.onZoom(MODES.some(([m]) => m === v) ? (v as Zoom) : Number(v));
              }}
            >
              {p.canFit &&
                MODES.map(([mode, label]) => (
                  <option key={String(mode)} value={String(mode)}>
                    {p.zoom === mode ? `${m[label] as string} · ${pct(p.scale)}` : (m[label] as string)}
                  </option>
                ))}
              {typeof p.zoom === 'number' && !presetMatch && <option value={zoomValue}>{pct(p.zoom)}</option>}
              {PRESETS.map((v) => (
                <option key={v} value={String(v)}>
                  {pct(v)}
                </option>
              ))}
            </select>
            <button type="button" className="dp-btn" onClick={p.onZoomIn} aria-label={m.zoomIn} title={`${m.zoomIn} (Ctrl +)`}>
              <ZoomInIcon />
            </button>
          </>
        )}
        {p.canRotate && (
          <button type="button" className="dp-btn" onClick={p.onRotate} aria-label={m.rotate} title={m.rotate}>
            <RotateIcon />
          </button>
        )}
        {p.onDownload && (
          <button type="button" className="dp-btn" onClick={p.onDownload} aria-label={m.download} title={m.download}>
            <DownloadIcon />
          </button>
        )}
        {p.onPrint && (
          <button type="button" className="dp-btn" onClick={p.onPrint} disabled={p.printing} aria-busy={p.printing || undefined} aria-label={m.print} title={m.printShortcut}>
            <PrintIcon />
          </button>
        )}
        <button type="button" className="dp-btn" onClick={p.onFullscreen} aria-label={m.fullScreen} title={m.fullScreen}>
          <FullscreenIcon />
        </button>
      </div>
    </div>
  );
}
