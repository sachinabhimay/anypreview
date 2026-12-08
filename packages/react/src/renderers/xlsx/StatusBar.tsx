/**
 * Excel's status bar figures for the selection (X6): Average, Count, Numerical Count, Min, Max and
 * Sum, in Excel's order, with Average, Count and Sum shown by default. A menu (the ⋯ button, or a
 * right-click on the bar) picks which figures show, as Excel's "Customize Status Bar" does.
 *
 * Screen readers hear the figures once the selection settles, not on every Shift+Arrow step: the
 * visible figures are hidden from them and a polite live region repeats them after a pause.
 */
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { SelectionStats } from '@anypreview/core';
import { useI18n, type Messages } from '../../messages';

export type StatKey = 'average' | 'count' | 'numericCount' | 'min' | 'max' | 'sum';
const ORDER: readonly StatKey[] = ['average', 'count', 'numericCount', 'min', 'max', 'sum'];
const DEFAULT_SHOWN: readonly StatKey[] = ['average', 'count', 'sum'];
/** How long the selection must rest before the figures are announced. */
const ANNOUNCE_DELAY = 600;

const labelOf = (m: Messages, k: StatKey) =>
  ({ average: m.statAverage, count: m.statCount, numericCount: m.statNumericCount, min: m.statMin, max: m.statMax, sum: m.statSum })[k];

export interface StatusBarProps {
  /** Undefined when one cell is selected. */
  stats?: SelectionStats;
  /** A figure in the number format of the cell with that style. */
  format: (n: number, style: number | undefined) => string;
}

export function StatusBar({ stats, format }: StatusBarProps) {
  const { m } = useI18n();
  const [shown, setShown] = useState<ReadonlySet<StatKey>>(() => new Set(DEFAULT_SHOWN));
  const [menu, setMenu] = useState<{ x: number; y: number }>();
  const buttonRef = useRef<HTMLButtonElement>(null);

  // Excel shows figures once two or more cells hold something; with an error in the selection,
  // only Count. Text and booleans count but are not numbers.
  const items: Array<{ key: StatKey; text: string }> = [];
  if (stats && stats.count >= 2) {
    for (const key of ORDER) {
      if (!shown.has(key)) continue;
      if (key === 'count') items.push({ key, text: String(stats.count) });
      else if (stats.hasError || !stats.numericCount) continue;
      else if (key === 'numericCount') items.push({ key, text: String(stats.numericCount) });
      else {
        const n = key === 'sum' ? stats.sum : key === 'average' ? stats.average! : key === 'min' ? stats.min! : stats.max!;
        items.push({ key, text: format(n, stats.style) });
      }
    }
  }
  const spoken = items.map((it) => m.statValue(labelOf(m, it.key), it.text)).join(', ');
  const [announced, setAnnounced] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setAnnounced(spoken), ANNOUNCE_DELAY);
    return () => clearTimeout(t);
  }, [spoken]);

  const hasFigures = !!stats && stats.count >= 2;
  return (
    <div
      className="dp-xl__status"
      onContextMenu={
        hasFigures
          ? (e) => {
              e.preventDefault();
              setMenu({ x: e.clientX, y: e.clientY });
            }
          : undefined
      }
    >
      <span className="dp-sr" role="status" aria-live="polite">
        {announced}
      </span>
      {items.map((it) => (
        <span key={it.key} className="dp-xl__stat" data-stat={it.key} aria-hidden>
          {m.statValue(labelOf(m, it.key), it.text)}
        </span>
      ))}
      {hasFigures && (
        <button
          ref={buttonRef}
          type="button"
          className="dp-xl__statmenu"
          aria-label={m.customizeStatusBar}
          aria-haspopup="menu"
          aria-expanded={!!menu}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setMenu(menu ? undefined : { x: r.right, y: r.top });
          }}
        >
          <span aria-hidden>⋯</span>
        </button>
      )}
      {menu && (
        <StatMenu
          x={menu.x}
          y={menu.y}
          shown={shown}
          onToggle={(k) =>
            setShown((cur) => {
              const next = new Set(cur);
              if (next.has(k)) next.delete(k);
              else next.add(k);
              return next;
            })
          }
          onClose={(refocus) => {
            setMenu(undefined);
            if (refocus) buttonRef.current?.focus();
          }}
        />
      )}
    </div>
  );
}

/** A WAI-ARIA menu of checkable figures: arrows move, Enter or Space toggles, Escape closes. */
function StatMenu({ x, y, shown, onToggle, onClose }: { x: number; y: number; shown: ReadonlySet<StatKey>; onToggle: (k: StatKey) => void; onClose: (refocus: boolean) => void }) {
  const { m } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const items = () => [...(ref.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemcheckbox"]') ?? [])];
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Opens above the bar, kept inside the window.
    const r = el.getBoundingClientRect();
    el.style.left = `${Math.max(4, Math.min(x - r.width, window.innerWidth - r.width - 4))}px`;
    el.style.top = `${Math.max(4, Math.min(y - r.height - 4, window.innerHeight - r.height - 4))}px`;
    items()[0]?.focus();
  }, [x, y]);
  useEffect(() => {
    const close = (e: PointerEvent) => {
      const t = e.target as Element;
      if (!ref.current?.contains(t) && !t.closest?.('.dp-xl__statmenu')) onClose(false);
    };
    document.addEventListener('pointerdown', close, true);
    return () => document.removeEventListener('pointerdown', close, true);
  }, [onClose]);
  const onKeyDown = (e: ReactKeyboardEvent) => {
    const list = items();
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    const to = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : undefined;
    e.stopPropagation();
    if (to !== undefined) {
      e.preventDefault();
      list[(to + list.length) % list.length]?.focus();
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      onClose(true);
    }
  };
  return (
    <div ref={ref} className="dp-more__menu dp-xl__menu" role="menu" aria-label={m.customizeStatusBar} tabIndex={-1} onKeyDown={onKeyDown} style={{ left: x, top: y }}>
      {ORDER.map((k) => (
        // The viewer's menu style marks checked items.
        <button key={k} type="button" className="dp-more__item" role="menuitemcheckbox" aria-checked={shown.has(k)} tabIndex={-1} onClick={() => onToggle(k)}>
          {labelOf(m, k)}
        </button>
      ))}
    </div>
  );
}
