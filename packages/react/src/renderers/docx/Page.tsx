import { Fragment, useContext, useRef, type CSSProperties } from 'react';
import type { Block, DocxComment, DocxDocument } from '@anypreview/core';
import { useI18n } from '../../messages';
import { BlockBox, Blocks, DocxContext, TableView } from './blocks';
import { CommentsMargin, EmptyCommentsMargin } from './CommentsMargin';
import { columnLayout, type PageItem, type PageModel } from './paginate';

/** The paper a laid-out page is drawn on. */
export const pageSize = (doc: DocxDocument, page: PageModel) => doc.sections[page.section]!.page;

/**
 * One page at its paper size. In long documents (`block` set) a page far from the view is not drawn
 * (`drawn` false): its frame keeps the page's size and label, and its comment margin's width.
 */
export function Page({ doc, page, comments, block, drawn = true }: { doc: DocxDocument; page: PageModel; comments?: Map<string, DocxComment>; block?: number; drawn?: boolean }) {
  const pageRef = useRef<HTMLDivElement>(null);
  const { pageNumber, pageCount } = useContext(DocxContext);
  const { m } = useI18n();
  const section = doc.sections[page.section]!;
  const { page: setup } = section;
  const useFirst = section.titlePage && page.indexInSection === 0;
  const header = useFirst ? section.headers.first : section.headers.default;
  const footer = useFirst ? section.footers.first : section.footers.default;
  const style: CSSProperties = {
    width: setup.width,
    minHeight: setup.height,
    padding: `${setup.marginTop}px ${setup.marginRight}px ${setup.marginBottom}px ${setup.marginLeft}px`,
    backgroundColor: doc.background,
  };
  const notes = page.footnotes.map((l) => doc.notes.find((n) => n.kind === 'footnote' && n.label === l)).filter((n) => !!n);
  const rowStyle: CSSProperties = { contentVisibility: 'auto', containIntrinsicSize: `auto ${setup.width}px auto ${setup.height}px` };
  const label = m.pageLabel(pageNumber, pageCount);
  if (!drawn) {
    return (
      <div className="dp-docx__pagerow" data-block={block} style={rowStyle}>
        <div className="dp-docx__page" style={style} role="region" aria-label={label} />
        {comments && <EmptyCommentsMargin />}
      </div>
    );
  }
  // Long documents search every page from text read at layout time, which leaves headers and
  // footers out (they repeat on every page); the drawn pages match it.
  const skip = block !== undefined || undefined;
  return (
    // Off-screen pages skip layout and paint (short documents keep them in the DOM for search, copy and print).
    <div className="dp-docx__pagerow" data-block={block} style={rowStyle}>
    <div ref={pageRef} className="dp-docx__page" style={style} role="region" aria-label={label} data-drawn={skip}>
      {header && (
        <div className="dp-docx__header" data-search-skip={skip} style={{ top: setup.headerDistance, left: setup.marginLeft, right: setup.marginRight }}>
          <Blocks blocks={header} />
        </div>
      )}
      {page.regions.map((region, ri) => {
        const { widths, gaps } = columnLayout(doc.sections[region.section]!);
        if (widths.length === 1) return <Fragment key={ri}>{region.columns.flat().map((item, i) => <PageItemView key={i} doc={doc} item={item} />)}</Fragment>;
        const sep = doc.sections[region.section]!.page.columnSeparator;
        return (
          <div key={ri} className="dp-docx__columns">
            {widths.map((w, ci) => (
              <Fragment key={ci}>
                {ci > 0 && <div className="dp-docx__colgap" data-sep={sep || undefined} style={{ width: gaps[ci - 1] }} />}
                <div className="dp-docx__column" style={{ width: w }}>
                  {(region.columns[ci] ?? []).map((item, i) => (
                    <PageItemView key={i} doc={doc} item={item} />
                  ))}
                </div>
              </Fragment>
            ))}
          </div>
        );
      })}
      {notes.length > 0 && (
        <div className="dp-docx__footnotes dp-docx__footnotes--page" style={{ left: setup.marginLeft, right: setup.marginRight, bottom: setup.marginBottom }}>
          {notes.map((n) => (
            <div key={n.label} id={`dp-note-footnote-${n.label}`}>
              <Blocks blocks={n.blocks} />
            </div>
          ))}
        </div>
      )}
      {footer && (
        <div className="dp-docx__footer" data-search-skip={skip} style={{ bottom: setup.footerDistance, left: setup.marginLeft, right: setup.marginRight }}>
          <Blocks blocks={footer} />
        </div>
      )}
    </div>
    {comments && <CommentsMargin pageRef={pageRef} comments={comments} />}
    </div>
  );
}

/** One placed piece: a block, some table rows, or a slice of a paragraph that continues elsewhere. */
function PageItemView({ doc, item }: { doc: DocxDocument; item: PageItem }) {
  const block = doc.sections[item.section]!.blocks[item.block] as Block;
  // Which block this is ("section:block"), for mapping text offsets to pages.
  const key = `${item.section}:${item.block}`;
  if ((item.rows || item.heights) && block.type === 'table') {
    return (
      <BlockBox block={block} data-key={key}>
        <TableView table={block} rowStart={item.rows?.[0]} rowEnd={item.rows?.[1]} repeatHeader={item.repeatHeader} heights={item.heights} cells={item.cells} />
      </BlockBox>
    );
  }
  if (item.clip) {
    return (
      <div className="dp-docx__slice" style={{ height: item.clip[1] - item.clip[0] }}>
        <div style={{ marginTop: -item.clip[0] }}>
          {item.wraps?.map((w, i) => (
            // An empty float where a picture on the earlier page stood (pushed down to its top by a zero-width one).
            <Fragment key={i}>
              <span className="dp-docx__wrap" style={{ float: w.side, width: 0, height: w.top }} />
              <span className="dp-docx__wrap" style={{ float: w.side, clear: w.side, width: w.width, height: w.height }} />
            </Fragment>
          ))}
          <BlockBox block={block} data-key={key} />
        </div>
      </div>
    );
  }
  return <BlockBox block={block} data-key={key} />;
}
