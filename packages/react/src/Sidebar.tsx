import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { OutlineItem, ThumbnailProvider } from './types';
import { onTabKeyDown } from './a11y';
import { useI18n, type PageKind } from './messages';

export type SidebarTab = 'pages' | 'outline' | 'citations';

const THUMB_WIDTH = 136;

export interface SidebarProps {
  tab: SidebarTab;
  onTab: (tab: SidebarTab) => void;
  thumbnails?: ThumbnailProvider;
  outline?: OutlineItem[];
  currentPage?: number;
  pageLabel: 'page' | 'slide' | 'sheet';
  onGoTo: (page: number) => void;
  onOutline: (item: OutlineItem) => void;
  /** The Citations tab's content, when the panel has one. */
  citations?: ReactNode;
}

export function Sidebar({ tab, onTab, thumbnails, outline, currentPage, pageLabel, onGoTo, onOutline, citations }: SidebarProps) {
  const { m } = useI18n();
  const hasOutline = !!outline?.length;
  const tabs: Array<[SidebarTab, string]> = [];
  if (thumbnails) tabs.push(['pages', m.pagesTab(pageLabel)]);
  if (hasOutline) tabs.push(['outline', m.outlineTab]);
  if (citations) tabs.push(['citations', m.citationsTab]);
  const shown: SidebarTab =
    tab === 'citations' && citations ? 'citations' : tab === 'outline' && hasOutline ? 'outline' : thumbnails ? 'pages' : hasOutline || !citations ? 'outline' : 'citations';

  return (
    <aside className="dp-sidebar" aria-label={m.sideNavigation} data-search-skip data-tab={shown}>
      {tabs.length > 1 && (
        <div className="dp-segmented dp-sidebar__tabs" role="tablist" aria-label={m.sidePanelTabs}>
          {tabs.map(([id, label]) => (
            <button key={id} type="button" role="tab" onKeyDown={onTabKeyDown} aria-selected={shown === id} tabIndex={shown === id ? 0 : -1} className="dp-segmented__item" onClick={() => onTab(id)}>
              {label}
            </button>
          ))}
        </div>
      )}
      {shown === 'citations' ? (
        citations
      ) : shown === 'pages' && thumbnails ? (
        <ThumbnailList provider={thumbnails} current={currentPage} label={pageLabel} onGoTo={onGoTo} />
      ) : (
        <OutlineTree items={outline ?? []} currentPage={currentPage} onSelect={onOutline} />
      )}
    </aside>
  );
}

function ThumbnailList({ provider, current, label, onGoTo }: { provider: ThumbnailProvider; current?: number; label: PageKind; onGoTo: (n: number) => void }) {
  const { m, num } = useI18n();
  const listRef = useRef<HTMLOListElement>(null);

  // Draw each thumbnail when it scrolls near the view; keep it once drawn.
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const cleanups = new Map<Element, () => void>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting || cleanups.has(e.target)) continue;
          const box = e.target as HTMLElement;
          const done = provider.render(Number(box.dataset.index), box, THUMB_WIDTH);
          cleanups.set(box, done ?? (() => {}));
          io.unobserve(box);
        }
      },
      { root: list, rootMargin: '300px 0px' },
    );
    list.querySelectorAll('.dp-thumb__box').forEach((b) => io.observe(b));
    return () => {
      io.disconnect();
      cleanups.forEach((c) => c());
    };
  }, [provider]);

  // Keep the current page's thumbnail in view as the document scrolls.
  useEffect(() => {
    const list = listRef.current;
    const item = current ? list?.querySelector<HTMLElement>(`[data-thumb="${current}"]`) : undefined;
    if (!list || !item) return;
    const a = item.getBoundingClientRect();
    const b = list.getBoundingClientRect();
    if (a.top < b.top || a.bottom > b.bottom) list.scrollTop += a.top - b.top - (b.height - a.height) / 2;
  }, [current, provider]);

  return (
    <ol ref={listRef} className="dp-thumbs" aria-label={m.thumbnailsList(label)}>
      {Array.from({ length: provider.count }, (_, i) => (
        <li key={i} data-thumb={i + 1}>
          <button
            type="button"
            className="dp-thumb"
            aria-current={current === i + 1 ? 'page' : undefined}
            aria-label={m.thumbnail(label, i + 1)}
            onClick={() => onGoTo(i + 1)}
          >
            <span className="dp-thumb__box" data-index={i} aria-hidden inert style={{ width: THUMB_WIDTH, height: Math.round(THUMB_WIDTH * provider.aspect(i)) }} />
            <span className="dp-thumb__label">{num(i + 1)}</span>
          </button>
        </li>
      ))}
    </ol>
  );
}

function countItems(items: OutlineItem[]): number {
  return items.reduce((n, i) => n + 1 + countItems(i.items ?? []), 0);
}

function OutlineTree({ items, currentPage, onSelect }: { items: OutlineItem[]; currentPage?: number; onSelect: (i: OutlineItem) => void }) {
  // Small outlines open fully; long ones show the top level first.
  const { m } = useI18n();
  const [expandAll] = useState(() => countItems(items) <= 60);
  if (!items.length) return <p className="dp-sidebar__empty">{m.noOutline}</p>;
  return (
    <nav className="dp-outline" aria-label={m.outline}>
      <OutlineLevel items={items} depth={0} expandAll={expandAll} currentPage={currentPage} onSelect={onSelect} />
    </nav>
  );
}

function OutlineLevel({ items, depth, expandAll, currentPage, onSelect }: { items: OutlineItem[]; depth: number; expandAll: boolean; currentPage?: number; onSelect: (i: OutlineItem) => void }) {
  return (
    <ul className="dp-outline__list" role={depth === 0 ? undefined : 'group'}>
      {items.map((item, i) => (
        <OutlineNode key={i} item={item} depth={depth} expandAll={expandAll} currentPage={currentPage} onSelect={onSelect} />
      ))}
    </ul>
  );
}

function OutlineNode({ item, depth, expandAll, currentPage, onSelect }: { item: OutlineItem; depth: number; expandAll: boolean; currentPage?: number; onSelect: (i: OutlineItem) => void }) {
  const { m } = useI18n();
  const kids = item.items?.length ? item.items : undefined;
  const [open, setOpen] = useState(expandAll || depth === 0);
  return (
    <li className="dp-outline__item">
      <div className="dp-outline__row" style={{ paddingInlineStart: depth * 12 }}>
        {kids ? (
          <button type="button" className="dp-outline__toggle" aria-expanded={open} aria-label={open ? m.collapse : m.expand} onClick={() => setOpen(!open)}>
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden style={{ transform: open ? 'rotate(90deg)' : undefined }}>
              <path d="M3 1.5 7 5l-4 3.5z" fill="currentColor" />
            </svg>
          </button>
        ) : (
          <span className="dp-outline__toggle" aria-hidden />
        )}
        <button type="button" className="dp-outline__link" title={item.title} onClick={() => onSelect(item)}>
          <span className="dp-outline__title">{item.title}</span>
          {item.page !== undefined && <span className="dp-outline__page" data-current={item.page === currentPage || undefined}>{item.page}</span>}
        </button>
      </div>
      {kids && open && <OutlineLevel items={kids} depth={depth + 1} expandAll={expandAll} currentPage={currentPage} onSelect={onSelect} />}
    </li>
  );
}
