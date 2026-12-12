import { Fragment, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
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

/**
 * The file name, shortened in the middle when space is short: the stem gives way (with an
 * ellipsis) and the extension stays, so "quarterly-report.docx" reads "quarterly-re….docx". The full
 * name is the title.
 */
function FileName({ name, untitled }: { name: string | undefined; untitled: string }) {
  if (!name) return <span className="dp-toolbar__name">{untitled}</span>;
  const dot = name.lastIndexOf('.');
  // A leading dot (".env") or a long tail after the last dot is not an extension worth keeping.
  const split = dot > 0 && name.length - dot <= 10;
  return (
    <span className="dp-toolbar__name" title={name} dir="auto">
      {split ? (
        <>
          <span className="dp-toolbar__stem">{name.slice(0, dot)}</span>
          <span className="dp-toolbar__ext">{name.slice(dot)}</span>
        </>
      ) : (
        <span className="dp-toolbar__stem">{name}</span>
      )}
    </span>
  );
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

/**
 * Items moved into the More menu when the toolbar is too narrow, first to last. The file name,
 * side panel button, mode menu, Save, separators and custom items always stay.
 */
const HIDE_ORDER: ToolbarItemId[] = ['fullscreen', 'rotate', 'download', 'print', 'search', 'zoom', 'pages', 'tools', 'redo', 'undo'];

interface MenuEntry {
  label: string;
  run: () => void;
  disabled?: boolean;
  /** A tool: shown as a radio item. */
  checked?: boolean;
}

/** The More button and its menu (WAI-ARIA menu button pattern). */
function MoreMenu({ label, groups }: { label: string; groups: MenuEntry[][] }) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const items = () => [...(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]:not([disabled])') ?? [])];
  useEffect(() => {
    if (!open) return;
    items()[0]?.focus();
    const close = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node) && e.target !== buttonRef.current) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);
  const onMenuKeyDown = (e: ReactKeyboardEvent) => {
    const list = items();
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    const to = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : undefined;
    if (to !== undefined) {
      e.preventDefault();
      e.stopPropagation();
      list[(to + list.length) % list.length]?.focus();
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      e.stopPropagation();
      if (e.key === 'Escape') e.preventDefault();
      setOpen(false);
      buttonRef.current?.focus();
    }
  };
  return (
    <div className="dp-more">
      <button
        ref={buttonRef}
        type="button"
        className="dp-btn"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden>
          <circle cx="3.5" cy="8" r="1.3" />
          <circle cx="8" cy="8" r="1.3" />
          <circle cx="12.5" cy="8" r="1.3" />
        </svg>
      </button>
      {open && (
        <div ref={menuRef} className="dp-more__menu" role="menu" aria-label={label} tabIndex={-1} onKeyDown={onMenuKeyDown}>
          {groups.map((group, g) => (
            <Fragment key={g}>
              {g > 0 && <div className="dp-more__sep" role="separator" />}
              {group.map((entry) => (
                <button
                  key={entry.label}
                  type="button"
                  className="dp-more__item"
                  role={entry.checked === undefined ? 'menuitem' : 'menuitemradio'}
                  aria-checked={entry.checked}
                  disabled={entry.disabled}
                  tabIndex={-1}
                  onClick={() => {
                    setOpen(false);
                    buttonRef.current?.focus();
                    entry.run();
                  }}
                >
                  {entry.label}
                </button>
              ))}
            </Fragment>
          ))}
        </div>
      )}
    </div>
  );
}

export function Toolbar({ layout, ...p }: ToolbarProps & { layout?: ToolbarLayout }) {
  // Viewers without fit modes treat any mode as 100%.
  const zoomValue = typeof p.zoom === 'number' ? String(p.zoom) : p.canFit ? p.zoom : '1';
  const { m, pct } = useI18n();
  const presetMatch = typeof p.zoom === 'number' && PRESETS.some((v) => Math.abs(v - (p.zoom as number)) < 1e-6);
  const toolNames: Record<EditTool, string> = { select: m.toolSelect, highlight: m.toolHighlight, freeText: m.toolFreeText, ink: m.toolInk, stamp: m.toolStamp, signature: m.toolSignature };
  const editingOn = !!p.editing && p.editing.mode !== 'view';
  /** Whether an item that can move into the More menu is shown at all now. */
  const hideableShown: Partial<Record<ToolbarItemId, boolean>> = {
    pages: p.page !== undefined && p.pageCount !== undefined && p.pageCount > 1,
    search: !!p.canSearch,
    zoom: !!p.canZoom,
    rotate: !!p.canRotate,
    download: !!p.onDownload,
    print: !!p.onPrint,
    fullscreen: true,
    tools: editingOn && p.editing!.tools.length >= 2,
    undo: editingOn,
    redo: editingOn,
  };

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
            <FileName name={p.fileName} untitled={m.untitled} />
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
        return (
          <div key={key} className="dp-toolbar__tools" role="radiogroup" aria-label={m.editTools}>
            {e.tools.map((t) => (
              <button key={t} type="button" className="dp-btn" role="radio" aria-checked={e.tool === t} aria-label={toolNames[t]} title={toolNames[t]} onClick={() => e.onTool(t)}>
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
  const { start, center, end } = { ...DEFAULT_TOOLBAR, ...layout };

  // ---- overflow: hide items in HIDE_ORDER until the toolbar fits on one line ----
  const present = [...start, ...center, ...end].filter((it): it is ToolbarItemId => typeof it === 'string' && HIDE_ORDER.includes(it) && !!hideableShown[it]);
  const hideable = HIDE_ORDER.filter((id) => present.includes(id));
  const barRef = useRef<HTMLDivElement>(null);
  const [hiddenCount, setHiddenCount] = useState(0);
  const hidden = new Set(hideable.slice(0, hiddenCount));
  const hideableKey = hideable.join(',');
  // Items came or went (a mode change): start again with everything shown.
  useLayoutEffect(() => setHiddenCount(0), [hideableKey]);
  // Before the browser paints: one more item into the menu while the toolbar overflows. Runs after
  // every render (content widths change: page numbers, the save status) and stops once nothing more
  // can be hidden.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (bar && bar.scrollWidth > bar.clientWidth + 1 && hiddenCount < hideable.length) setHiddenCount((n) => n + 1);
  });
  // Resized: start again with everything shown (the effect above hides what does not fit).
  useEffect(() => {
    const bar = barRef.current;
    if (!bar || typeof ResizeObserver === 'undefined') return;
    let width = bar.clientWidth;
    const ro = new ResizeObserver(() => {
      if (Math.abs(bar.clientWidth - width) < 1) return;
      width = bar.clientWidth;
      setHiddenCount(0);
    });
    ro.observe(bar);
    return () => ro.disconnect();
  }, []);

  const menuEntries = (id: ToolbarItemId): MenuEntry[] => {
    const e = p.editing;
    switch (id) {
      case 'fullscreen':
        return [{ label: m.fullScreen, run: p.onFullscreen }];
      case 'rotate':
        return [{ label: m.rotate, run: p.onRotate }];
      case 'download':
        return p.onDownload ? [{ label: m.download, run: p.onDownload }] : [];
      case 'print':
        return p.onPrint ? [{ label: m.print, run: p.onPrint, disabled: p.printing }] : [];
      case 'search':
        return [{ label: m.find, run: p.onToggleSearch }];
      case 'zoom':
        return [
          { label: m.zoomIn, run: p.onZoomIn },
          { label: m.zoomOut, run: p.onZoomOut },
        ];
      case 'pages':
        return p.page !== undefined && p.pageCount !== undefined
          ? [
              { label: m.previousPage(p.pageLabel), run: () => p.onGoTo(p.page! - 1), disabled: p.page <= 1 },
              { label: m.nextPage(p.pageLabel), run: () => p.onGoTo(p.page! + 1), disabled: p.page >= p.pageCount },
            ]
          : [];
      case 'tools':
        return e ? e.tools.map((t) => ({ label: toolNames[t], run: () => e.onTool(t), checked: e.tool === t })) : [];
      case 'undo':
        return e ? [{ label: m.undo, run: e.onUndo, disabled: !e.canUndo }] : [];
      case 'redo':
        return e ? [{ label: m.redo, run: e.onRedo, disabled: !e.canRedo }] : [];
      default:
        return [];
    }
  };
  // Menu groups in toolbar order.
  const menu = present.filter((id) => hidden.has(id)).map(menuEntries).filter((g) => g.length);

  const items = (list: ToolbarItem[]) =>
    list.map((item, i) => (typeof item === 'string' ? (hidden.has(item) ? null : builtIn(item, `${item}-${i}`)) : <Fragment key={`${item.id}-${i}`}>{item.render()}</Fragment>));
  // The More button goes before the mode menu and Save, which always stay at the end.
  const endItems = items(end);
  const keepAtEnd = end.reduce((n, it, i) => (typeof it === 'string' && (it === 'mode' || it === 'save') && i >= end.length - 2 ? n + 1 : n), 0);
  const more = menu.length ? <MoreMenu key="more" label={m.moreActions} groups={menu} /> : null;

  return (
    <div ref={barRef} className="dp-toolbar" role="toolbar" aria-label={m.documentControls} onKeyDown={onToolbarKeyDown}>
      <div className="dp-toolbar__title">{items(start)}</div>
      {items(center)}
      <div className="dp-toolbar__actions">
        {endItems.slice(0, endItems.length - keepAtEnd)}
        {more}
        {endItems.slice(endItems.length - keepAtEnd)}
      </div>
    </div>
  );
}
