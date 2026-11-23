'use client';
import { useState } from 'react';
import { DocumentSurface, useDocViewer } from '@openpreview/react';
import { sampleUrl } from '@/lib/samples';

function Val({ v }: { v: unknown }) {
  if (typeof v === 'boolean') return <span className={v ? 'text-emerald-700 dark:text-emerald-400' : 'text-fd-muted-foreground'}>{String(v)}</span>;
  if (v === undefined) return <span className="text-fd-muted-foreground">undefined</span>;
  return <span>{typeof v === 'string' ? `'${v}'` : String(v)}</span>;
}

/** The real controller on a sample, with its state shown live and buttons for its commands. */
export default function InspectorInner({ file, query = 'the' }: { file: string; query?: string }) {
  const viewer = useDocViewer({ source: sampleUrl(file), fileName: file, pdf: { assetsUrl: '/pdfjs/' } });
  const [found, setFound] = useState<number>();
  const v = viewer;
  const rows: [string, unknown][] = [
    ['status', v.status],
    ['detection.kind', v.detection?.kind],
    ['pageKind', v.pageKind],
    ['page', v.page],
    ['pageCount', v.pageCount],
    ['zoom', v.zoom],
    ['scale', Math.round(v.scale * 100) / 100],
    ['rotation', v.rotation],
    ['outline.length', v.outline.length],
    ['thumbnails?.count', v.thumbnails?.count],
    ['search.count', v.search.count],
    ['search.current', v.search.current],
    ['sidebar.open', v.sidebar.open],
  ];
  const commands: [string, () => void, boolean][] = [
    ['prev()', v.prev, v.pageCount > 1],
    ['next()', v.next, v.pageCount > 1],
    ['zoomOut()', v.zoomOut, v.can.zoom],
    ['zoomIn()', v.zoomIn, v.can.zoom],
    ["setZoom('fit-width')", () => v.setZoom('fit-width'), v.can.fit],
    ['rotate()', v.rotate, v.can.rotate],
    [`find('${query}')`, () => setFound(v.find(query)), v.can.search],
    ['findNext()', v.findNext, v.can.search && v.search.count > 0],
    ['clearSearch()', () => { v.clearSearch(); setFound(undefined); }, v.can.search],
    ['toggleSidebar()', () => v.toggleSidebar(), v.can.sidebar],
  ];
  return (
    <div className="grid overflow-hidden rounded-xl border md:grid-cols-[1fr_17rem]" style={{ height: 520 }}>
      <DocumentSurface viewer={viewer} className="min-h-0 min-w-0" />
      <aside className="flex min-h-0 flex-col gap-3 overflow-y-auto border-t bg-fd-card p-3 font-mono text-xs md:border-l md:border-t-0">
        <section>
          <h4 className="mb-1 font-sans text-sm font-semibold">State</h4>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
            {rows.map(([k, val]) => (
              <div key={k} className="contents">
                <dt className="text-fd-muted-foreground">{k}</dt>
                <dd className="truncate"><Val v={val} /></dd>
              </div>
            ))}
          </dl>
        </section>
        <section>
          <h4 className="mb-1 font-sans text-sm font-semibold">can</h4>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
            {Object.entries(v.can).map(([k, val]) => (
              <div key={k} className="contents">
                <dt className="text-fd-muted-foreground">{k}</dt>
                <dd><Val v={val} /></dd>
              </div>
            ))}
          </dl>
        </section>
        <section>
          <h4 className="mb-1 font-sans text-sm font-semibold">Commands</h4>
          <div className="flex flex-wrap gap-1">
            {commands.map(([label, run, enabled]) => (
              <button key={label} type="button" disabled={!enabled} onClick={run} className="rounded border px-1.5 py-0.5 hover:bg-fd-accent disabled:opacity-40">
                {label}
              </button>
            ))}
          </div>
          {found !== undefined && <p className="mt-1 text-fd-muted-foreground">find() returned {found}</p>}
        </section>
        {v.outline.length > 0 && (
          <section>
            <h4 className="mb-1 font-sans text-sm font-semibold">outline</h4>
            <ul>
              {v.outline.slice(0, 6).map((o, i) => (
                <li key={i} className="truncate">
                  <button type="button" className="hover:underline" onClick={() => v.goToOutline(o)}>
                    {o.title}
                  </button>
                  {o.page !== undefined && <span className="text-fd-muted-foreground"> p{o.page}</span>}
                </li>
              ))}
              {v.outline.length > 6 && <li className="text-fd-muted-foreground">… {v.outline.length - 6} more</li>}
            </ul>
          </section>
        )}
      </aside>
    </div>
  );
}
