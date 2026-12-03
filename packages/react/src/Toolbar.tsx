import { Fragment, useEffect, useState, type ReactNode } from 'react';
import type { DetectionResult } from '@anypreview/core';
import { DownloadIcon, FileIcon, FullscreenIcon, PrintIcon, RotateIcon, ZoomInIcon, ZoomOutIcon } from './icons';
import type { EditMode, EditTool, Zoom } from './types';
import type { SaveStatus } from './viewer/editing';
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
  /** Present while the document is being edited (the edit items are skipped otherwise). */
  editing?: ToolbarEditing;
}

export interface ToolbarEditing {
  mode: EditMode;
  modes: EditMode[];
  onMode: (mode: EditMode) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  dirty: boolean;
  status: SaveStatus;
  onSave: () => void;
  /** Tooltips with the current shortcuts. */
  titles: { undo: string; redo: string; save: string };
  tools: EditTool[];
  tool: EditTool;
  onTool: (tool: EditTool) => void;
}

/** Outline icons for the editing tools (16px, stroke = currentColor). */
const TOOL_ICONS: Record<EditTool, string> = {
  select: 'M4 2.5v10l3-3 2 4.5 1.8-.8-2-4.5H13z',
  highlight: 'M3 13.5h10M5 11l1.5-4.5L11 2l3 3-4.5 4.5L5 11z',
  freeText: 'M3 3.5h10M8 3.5v10M6 13.5h4',
  ink: 'M2.5 12c2-4 4-1 5.5-3.5S10 3 13.5 4',
  stamp: 'M2.5 3.5h11v9h-11zM2.5 10.5l3-3 3 3 2-2 3 3M10.5 6.5a.5.5 0 1 0 0-.01',
  signature: 'M2.5 11c1.5-3 3-5 4-4s-1 4 1 3 2-3 3-2 1 2 3 1M2.5 13.5h11',
};

const PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];
const MODES: Array<[Zoom, keyof Messages]> = [
  ['auto', 'zoomAuto'],
  ['fit-width', 'zoomFitWidth'],
  ['fit-page', 'zoomFitPage'],
  ['actual', 'zoomActual'],
];

const isDigit = (cp: number) => /\p{Nd}/u.test(String.fromCodePoint(cp));

/** Any Unicode decimal digits → ASCII ("١٢" → "12"): digits come in runs of ten from zero. */
function asciiDigits(text: string): string {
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

/** Built-in toolbar items. */
export type ToolbarItemId =
  | 'sidebar'
  | 'fileName'
  | 'saveStatus'
  | 'pages'
  | 'search'
  | 'zoom'
  | 'rotate'
  | 'download'
  | 'print'
  | 'fullscreen'
  | 'tools'
  | 'undo'
  | 'redo'
  | 'mode'
  | 'save'
  | 'separator';

/** An item of the app's own, drawn in the toolbar's flow (and its arrow-key order). */
export interface CustomToolbarItem {
  id: string;
  render: () => ReactNode;
}

export type ToolbarItem = ToolbarItemId | CustomToolbarItem;

/** What the toolbar shows, in three regions. Items the document does not support are skipped. */
export interface ToolbarLayout {
  start?: ToolbarItem[];
  center?: ToolbarItem[];
  end?: ToolbarItem[];
}

export const DEFAULT_TOOLBAR: Required<ToolbarLayout> = {
  start: ['sidebar', 'fileName', 'saveStatus'],
  center: ['pages'],
  // Undo/redo, the mode and Save only appear while a document can be edited.
  end: ['tools', 'undo', 'redo', 'search', 'zoom', 'rotate', 'download', 'print', 'fullscreen', 'mode', 'save'],
};

export function Toolbar({ layout, ...p }: ToolbarProps & { layout?: ToolbarLayout }) {
  // Viewers without fit modes treat any mode as 100%.
  const zoomValue = typeof p.zoom === 'number' ? String(p.zoom) : p.canFit ? p.zoom : '1';
  const { m, pct } = useI18n();
  const presetMatch = typeof p.zoom === 'number' && PRESETS.some((v) => Math.abs(v - (p.zoom as number)) < 1e-6);

  const builtIn = (id: ToolbarItemId, key: string): ReactNode => {
    switch (id) {
      case 'sidebar':
        return p.canSidebar ? (
          <button key={key} type="button" className="dp-btn" onClick={p.onToggleSidebar} aria-label={m.toggleSidePanel} aria-pressed={p.sidebarOpen} title={m.sidePanelTitle}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
              <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
              <path d="M6 2.5v11" />
            </svg>
          </button>
        ) : (
          <FileIcon key={key} />
        );
      case 'fileName':
        return (
          <Fragment key={key}>
            <span className="dp-toolbar__name" title={p.fileName}>
              {p.fileName ?? m.untitled}
            </span>
            {p.detection && <span className="dp-badge">{p.detection.ext.toUpperCase()}</span>}
          </Fragment>
        );
      case 'pages':
        return p.page !== undefined && p.pageCount !== undefined && p.pageCount > 1 ? <PageBox key={key} page={p.page} pageCount={p.pageCount} label={p.pageLabel} onGoTo={p.onGoTo} /> : null;
      case 'search':
        return p.canSearch ? (
          <button key={key} type="button" className="dp-btn" onClick={p.onToggleSearch} aria-label={m.find} aria-pressed={p.searchOpen} title={m.findShortcut}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
              <circle cx="7" cy="7" r="4.5" />
              <path d="M10.5 10.5 14 14" strokeLinecap="round" />
            </svg>
          </button>
        ) : null;
      case 'zoom':
        return p.canZoom ? (
          <Fragment key={key}>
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
          </Fragment>
        ) : null;
      case 'rotate':
        return p.canRotate ? (
          <button key={key} type="button" className="dp-btn" onClick={p.onRotate} aria-label={m.rotate} title={m.rotate}>
            <RotateIcon />
          </button>
        ) : null;
      case 'download':
        return p.onDownload ? (
          <button key={key} type="button" className="dp-btn" onClick={p.onDownload} aria-label={m.download} title={m.download}>
            <DownloadIcon />
          </button>
        ) : null;
      case 'print':
        return p.onPrint ? (
          <button key={key} type="button" className="dp-btn" onClick={p.onPrint} disabled={p.printing} aria-busy={p.printing || undefined} aria-label={m.print} title={m.printShortcut}>
            <PrintIcon />
          </button>
        ) : null;
      case 'fullscreen':
        return (
          <button key={key} type="button" className="dp-btn" onClick={p.onFullscreen} aria-label={m.fullScreen} title={m.fullScreen}>
            <FullscreenIcon />
          </button>
        );
      case 'saveStatus': {
        const e = p.editing;
        if (!e) return null;
        const text = { clean: '', unsaved: m.saveStatusUnsaved, saving: m.saveStatusSaving, saved: m.saveStatusSaved, error: m.saveStatusError }[e.status];
        return (
          <span key={key} className="dp-toolbar__status" data-status={e.status} role="status" aria-live="polite">
            {text}
          </span>
        );
      }
      case 'tools': {
        const e = p.editing;
        if (!e || e.mode === 'view' || e.tools.length < 2) return null;
        const names: Record<EditTool, string> = { select: m.toolSelect, highlight: m.toolHighlight, freeText: m.toolFreeText, ink: m.toolInk, stamp: m.toolStamp, signature: m.toolSignature };
        return (
          <div key={key} className="dp-toolbar__tools" role="radiogroup" aria-label={m.editTools}>
            {e.tools.map((t) => (
              <button key={t} type="button" className="dp-btn" role="radio" aria-checked={e.tool === t} aria-label={names[t]} title={names[t]} onClick={() => e.onTool(t)}>
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d={TOOL_ICONS[t]} />
                </svg>
              </button>
            ))}
          </div>
        );
      }
      case 'undo':
      case 'redo': {
        const e = p.editing;
        if (!e || e.mode === 'view') return null;
        const undo = id === 'undo';
        return (
          <button key={key} type="button" className="dp-btn" onClick={undo ? e.onUndo : e.onRedo} disabled={undo ? !e.canUndo : !e.canRedo} aria-label={undo ? m.undo : m.redo} title={undo ? e.titles.undo : e.titles.redo}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={undo ? undefined : 'dp-flip-x'}>
              <path d="M5.5 3.5 2.5 6.5l3 3" />
              <path d="M2.5 6.5h7a4 4 0 0 1 0 8H7" />
            </svg>
          </button>
        );
      }
      case 'mode': {
        const e = p.editing;
        if (!e || e.modes.length < 2) return null;
        const label = { view: m.modeView, edit: m.modeEdit, suggest: m.modeSuggest };
        return (
          <select key={key} className="dp-select dp-toolbar__mode" aria-label={m.editMode} title={m.editMode} value={e.mode} onChange={(ev) => e.onMode(ev.target.value as EditMode)}>
            {e.modes.map((mode) => (
              <option key={mode} value={mode}>
                {label[mode]}
              </option>
            ))}
          </select>
        );
      }
      case 'save': {
        const e = p.editing;
        if (!e || (e.mode === 'view' && !e.dirty)) return null;
        return (
          <button key={key} type="button" className="dp-btn dp-btn--primary dp-toolbar__save" onClick={e.onSave} disabled={!e.dirty || e.status === 'saving'} title={e.titles.save}>
            {m.save}
          </button>
        );
      }
      case 'separator':
        return <span key={key} className="dp-toolbar__sep" role="separator" aria-orientation="vertical" />;
    }
  };
  const items = (list: ToolbarItem[]) => list.map((item, i) => (typeof item === 'string' ? builtIn(item, `${item}-${i}`) : <Fragment key={`${item.id}-${i}`}>{item.render()}</Fragment>));
  const { start, center, end } = { ...DEFAULT_TOOLBAR, ...layout };

  return (
    <div className="dp-toolbar" role="toolbar" aria-label={m.documentControls} onKeyDown={onToolbarKeyDown}>
      <div className="dp-toolbar__title">{items(start)}</div>
      {items(center)}
      <div className="dp-toolbar__actions">{items(end)}</div>
    </div>
  );
}
