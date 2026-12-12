/**
 * A viewer UI built only from the public headless API (`useDocViewer` and its building blocks),
 * to show that apps can bring their own toolbar, search, outline, thumbnails and citations list.
 */
import { useState } from 'react';
import './CustomViewer.css';
import {
  DocumentSurface,
  Thumbnail,
  useCitations,
  useDocViewer,
  useDocumentSearch,
  useOutline,
  useThumbnails,
  type DocViewerController,
  type DocViewerOptions,
  type OutlineItem,
} from '@anypreview/react';

// `fresh=1` passes a new `pdf` object on every render, as apps that write `pdf: { assetsUrl }` inline do;
// `window.__renders` counts renders so tests can check the viewer settles (no update loop).
const fresh = new URLSearchParams(window.location.search).get('fresh') === '1';

export function CustomViewer(props: DocViewerOptions) {
  window.__renders = (window.__renders ?? 0) + 1;
  const viewer = useDocViewer(fresh ? { ...props, pdf: { ...props.pdf } } : props);
  const [query, setQuery] = useState('');
  const results = useDocumentSearch(viewer, query);
  const outline = useOutline(viewer);
  const thumbs = useThumbnails(viewer);
  const [panel, setPanel] = useState<'thumbs' | 'outline' | 'citations'>('thumbs');
  const cited = viewer.citations.list.length > 0;

  return (
    <div className="custom" data-theme={viewer.theme}>
      <header className="custom__bar" role="toolbar" aria-label="Custom controls">
        <strong className="custom__name" title={viewer.fileName}>
          {viewer.status === 'loading' ? `Loading ${Math.round(viewer.progress.loaded / 1024)} KB…` : (viewer.fileName ?? 'Document')}
        </strong>
        {viewer.pageCount > 1 && (
          <span className="custom__group">
            <button type="button" onClick={viewer.prev} disabled={(viewer.page ?? 1) <= 1}>
              ◀
            </button>
            <span>
              {viewer.pageKind} {viewer.page} / {viewer.pageCount}
            </span>
            <button type="button" onClick={viewer.next} disabled={(viewer.page ?? 1) >= viewer.pageCount}>
              ▶
            </button>
          </span>
        )}
        {viewer.can.zoom && (
          <span className="custom__group">
            <button type="button" onClick={viewer.zoomOut} aria-label="Zoom out">
              −
            </button>
            <span className="custom__zoom">{Math.round(viewer.scale * 100)}%</span>
            <button type="button" onClick={viewer.zoomIn} aria-label="Zoom in">
              +
            </button>
            {viewer.can.fit && (
              <button type="button" onClick={() => viewer.setZoom('fit-width')}>
                Fit width
              </button>
            )}
          </span>
        )}
        {viewer.can.search && (
          <span className="custom__group">
            <input
              type="search"
              placeholder="Search…"
              aria-label="Search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && (e.shiftKey ? results.prev() : results.next())}
            />
            {query && <span className="custom__count">{results.count ? `${results.current + 1}/${results.count}` : '0'}</span>}
          </span>
        )}
        <span className="custom__group custom__end">
          {viewer.can.rotate && (
            <button type="button" onClick={viewer.rotate}>
              Rotate
            </button>
          )}
          {viewer.can.print && (
            <button type="button" onClick={() => void viewer.print()} disabled={viewer.printing}>
              Print
            </button>
          )}
          {viewer.can.download && (
            <button type="button" onClick={viewer.download}>
              Download
            </button>
          )}
        </span>
      </header>
      <div className="custom__main">
        {(thumbs || outline.length > 0 || cited) && (
          <nav className="custom__side" aria-label="Pages and outline">
            <div className="custom__tabs">
              {thumbs && (
                <button type="button" aria-pressed={panel === 'thumbs'} onClick={() => setPanel('thumbs')}>
                  Pages
                </button>
              )}
              {outline.length > 0 && (
                <button type="button" aria-pressed={panel === 'outline' || !thumbs} onClick={() => setPanel('outline')}>
                  Outline
                </button>
              )}
              {cited && (
                <button type="button" aria-pressed={panel === 'citations'} onClick={() => setPanel('citations')}>
                  Citations
                </button>
              )}
            </div>
            {panel === 'citations' && cited ? (
              <Citations viewer={viewer} />
            ) : panel === 'thumbs' && thumbs ? (
              <ol className="custom__thumbs">
                {Array.from({ length: thumbs.count }, (_, i) => (
                  <li key={i}>
                    <button type="button" aria-current={viewer.page === i + 1 || undefined} onClick={() => viewer.goTo(i + 1)}>
                      <Thumbnail viewer={viewer} index={i} width={96} />
                      <span>{i + 1}</span>
                    </button>
                  </li>
                ))}
              </ol>
            ) : (
              <Outline items={outline} onPick={viewer.goToOutline} />
            )}
          </nav>
        )}
        <DocumentSurface viewer={viewer} className="custom__surface" />
      </div>
    </div>
  );
}

function Outline({ items, onPick }: { items: OutlineItem[]; onPick: (i: OutlineItem) => void }) {
  return (
    <ul className="custom__outline">
      {items.map((item, i) => (
        <li key={i}>
          <button type="button" onClick={() => onPick(item)}>
            {item.title}
          </button>
          {item.items?.length ? <Outline items={item.items} onPick={onPick} /> : null}
        </li>
      ))}
    </ul>
  );
}

/** A citations list of our own, from `useCitations`: the same state and actions as the built-in panel. */
function Citations({ viewer }: { viewer: DocViewerController }) {
  const { entries, active, count, next, prev, goTo } = useCitations(viewer);
  return (
    <div className="custom__cites">
      <div className="custom__group">
        <button type="button" onClick={prev} disabled={!count} aria-label="Previous citation">
          ◀
        </button>
        <span>{active?.place ? `${active.place.n} / ${count}` : `${count} found`}</span>
        <button type="button" onClick={next} disabled={!count} aria-label="Next citation">
          ▶
        </button>
      </div>
      <ul className="custom__outline">
        {entries.map((e) => (
          <li key={e.citation.id}>
            <button type="button" aria-current={e.active || undefined} title={e.text} onClick={() => goTo(e.citation.id)}>
              {e.citation.label ?? e.citation.id} · {e.statusText}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
