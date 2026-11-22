import { createContext, useContext, useId, type CSSProperties, type ReactNode } from 'react';
import type {
  GeometryPath,
  Line,
  PictureElement,
  ShapeElement,
  ShapeFill,
  Slide,
  SlideElement,
  SlideTextRun,
  TableElement,
  TextBody,
  TextParagraph,
} from '@openpreview/core';
import { fontFamily } from '../../fonts';
import { CopyTab } from '../../CopyTab';
import { ChartView } from '../../chart/ChartView';
import { useI18n } from '../../messages';

export interface SlideRenderContext {
  media: Map<string, string>;
  onSlideLink: (slide: number) => void;
}

export const SlideContext = createContext<SlideRenderContext>({ media: new Map(), onSlideLink: () => {} });

// ---------- fills ----------

/** CSS background for a fill (slide backgrounds, table cells). */
export function fillCss(fill: ShapeFill | undefined, media: Map<string, string>): CSSProperties {
  if (!fill || fill.type === 'none') return {};
  if (fill.type === 'solid') return { backgroundColor: fill.color };
  if (fill.type === 'gradient') {
    const stops = fill.stops.map((s) => `${s.color} ${Math.round(s.pos * 100)}%`).join(', ');
    return { backgroundImage: fill.radial ? `radial-gradient(circle, ${stops})` : `linear-gradient(${fill.angle}deg, ${stops})` };
  }
  const url = media.get(fill.src);
  return url ? { backgroundImage: `url("${url}")`, backgroundSize: fill.mode === 'tile' ? 'auto' : '100% 100%' } : {};
}

/** SVG paint for a fill; gradients and images get a <defs> entry. */
function useSvgFill(fill: ShapeFill, id: string, w: number, h: number): { paint: string; defs: ReactNode } {
  const ctx = useContext(SlideContext);
  if (fill.type === 'none') return { paint: 'none', defs: null };
  if (fill.type === 'solid') return { paint: fill.color, defs: null };
  if (fill.type === 'gradient') {
    const stops = fill.stops.map((s, i) => <stop key={i} offset={s.pos} stopColor={s.color} />);
    if (fill.radial) return { paint: `url(#${id})`, defs: <radialGradient id={id}>{stops}</radialGradient> };
    const a = (fill.angle * Math.PI) / 180;
    const [dx, dy] = [Math.sin(a) / 2, -Math.cos(a) / 2];
    return {
      paint: `url(#${id})`,
      defs: (
        <linearGradient id={id} x1={0.5 - dx} y1={0.5 - dy} x2={0.5 + dx} y2={0.5 + dy}>
          {stops}
        </linearGradient>
      ),
    };
  }
  const url = ctx.media.get(fill.src);
  if (!url) return { paint: 'none', defs: null };
  return {
    paint: `url(#${id})`,
    defs: (
      <pattern id={id} patternUnits="userSpaceOnUse" width={w} height={h}>
        <image href={url} width={w} height={h} preserveAspectRatio="none" />
      </pattern>
    ),
  };
}

function markerFor(end: NonNullable<Line['head']>, id: string, color: string) {
  const s = end.size + 1;
  const shape =
    end.type === 'oval' ? <circle cx={s / 2} cy={s / 2} r={s / 2} fill={color} /> :
    end.type === 'diamond' ? <path d={`M0 ${s / 2} L${s / 2} 0 L${s} ${s / 2} L${s / 2} ${s} Z`} fill={color} /> :
    end.type === 'arrow' ? <path d={`M0 0 L${s} ${s / 2} L0 ${s}`} fill="none" stroke={color} strokeWidth={0.6} /> :
    end.type === 'stealth' ? <path d={`M0 0 L${s} ${s / 2} L0 ${s} L${s / 3} ${s / 2} Z`} fill={color} /> :
    <path d={`M0 0 L${s} ${s / 2} L0 ${s} Z`} fill={color} />;
  return (
    <marker id={id} viewBox={`0 0 ${s} ${s}`} refX={s / 2} refY={s / 2} markerWidth={s} markerHeight={s} orient="auto-start-reverse" markerUnits="strokeWidth">
      {shape}
    </marker>
  );
}

// ---------- text ----------

function runCss(r: SlideTextRun): CSSProperties {
  const css: CSSProperties = { fontSize: `${r.size}pt` };
  if (r.font) css.fontFamily = fontFamily(r.font);
  if (r.bold) css.fontWeight = 700;
  if (r.italic) css.fontStyle = 'italic';
  const deco = [r.underline && 'underline', r.strike && 'line-through'].filter(Boolean).join(' ');
  if (deco) css.textDecoration = deco;
  if (r.color) css.color = r.color;
  if (r.highlight) css.backgroundColor = r.highlight;
  if (r.baseline) {
    css.verticalAlign = `${r.baseline > 0 ? 'super' : 'sub'}`;
    css.fontSize = `${r.size * 0.7}pt`;
  }
  if (r.caps === 'all') css.textTransform = 'uppercase';
  if (r.caps === 'small') css.fontVariant = 'small-caps';
  if (r.spacing) css.letterSpacing = `${r.spacing}px`;
  return css;
}

function Run({ run }: { run: SlideTextRun }) {
  const ctx = useContext(SlideContext);
  if (run.isBreak) return <br />;
  const span = <span style={runCss(run)}>{run.text}</span>;
  if (!run.link) return span;
  const internal = run.link.startsWith('#slide-');
  return (
    <a
      className="dp-slide__link"
      href={internal ? undefined : run.link}
      target={internal ? undefined : '_blank'}
      rel={internal ? undefined : 'noopener noreferrer nofollow'}
      role={internal ? 'link' : undefined}
      tabIndex={internal ? 0 : undefined}
      onClick={(e) => {
        e.stopPropagation();
        if (internal) {
          e.preventDefault();
          ctx.onSlideLink(Number(run.link!.slice(7)));
        }
      }}
    >
      {span}
    </a>
  );
}

function Paragraph({ p, first }: { p: TextParagraph; first: boolean }) {
  const size = p.runs.find((r) => r.text)?.size ?? p.endSize;
  const css: CSSProperties = {
    margin: 0,
    paddingLeft: p.marginLeft,
    textIndent: p.indent,
    textAlign: p.align,
    paddingTop: first ? 0 : p.spaceBefore,
    paddingBottom: p.spaceAfter,
    fontSize: `${size}pt`,
    direction: p.rtl ? 'rtl' : undefined,
  };
  // PowerPoint's single line spacing is about 1.2 × the font size.
  if (p.lineSpacing && 'pct' in p.lineSpacing) css.lineHeight = 1.2 * p.lineSpacing.pct;
  else if (p.lineSpacing && 'pt' in p.lineSpacing) css.lineHeight = `${p.lineSpacing.pt}pt`;
  else css.lineHeight = 1.2;
  const first0 = p.runs.find((r) => r.text);
  return (
    <p className="dp-slide__p" style={css}>
      {p.bullet && (
        <span
          className="dp-slide__bullet"
          style={{
            minWidth: p.indent < 0 ? -p.indent : undefined,
            fontFamily: p.bullet.font ? fontFamily(p.bullet.font) : first0?.font ? fontFamily(first0.font) : undefined,
            color: p.bullet.color ?? first0?.color,
            fontSize: `${size * (p.bullet.sizePct ?? 1)}pt`,
          }}
        >
          {p.bullet.text}
          <CopyTab />
        </span>
      )}
      {p.runs.map((r, i) => (
        <Run key={i} run={r} />
      ))}
      {!p.runs.some((r) => r.text) && <span style={{ fontSize: `${p.endSize}pt` }}>{'​'}</span>}
    </p>
  );
}

export function TextBodyView({ body, style }: { body: TextBody; style?: CSSProperties }) {
  const css: CSSProperties = {
    position: 'absolute',
    inset: 0,
    padding: `${body.insets.t}px ${body.insets.r}px ${body.insets.b}px ${body.insets.l}px`,
    display: 'flex',
    flexDirection: 'column',
    justifyContent: body.anchor === 'middle' ? 'center' : body.anchor === 'bottom' ? 'flex-end' : 'flex-start',
    alignItems: body.anchorCenter ? 'center' : 'stretch',
    whiteSpace: body.wrap ? 'pre-wrap' : 'pre',
    columnCount: body.columns > 1 ? body.columns : undefined,
    writingMode: body.vertical ? 'vertical-rl' : undefined,
    transform: body.vertical === 'vert270' ? 'rotate(180deg)' : undefined,
    textOrientation: body.vertical === 'stacked' ? 'upright' : undefined,
    ...style,
  };
  return (
    <div className="dp-slide__text" style={css}>
      <div>
        {body.paragraphs.map((p, i) => (
          <Paragraph key={i} p={p} first={i === 0} />
        ))}
      </div>
    </div>
  );
}

// ---------- elements ----------

function boxCss(e: SlideElement): CSSProperties {
  return {
    position: 'absolute',
    left: e.x,
    top: e.y,
    width: e.w,
    height: e.h,
    transform: e.rotation ? `rotate(${e.rotation}deg)` : undefined,
  };
}

const flipTransform = (e: SlideElement) =>
  e.flipH || e.flipV ? `translate(${e.flipH ? e.w : 0} ${e.flipV ? e.h : 0}) scale(${e.flipH ? -1 : 1} ${e.flipV ? -1 : 1})` : undefined;

function ShapeView({ shape }: { shape: ShapeElement }) {
  const id = useId().replace(/:/g, '');
  const { paint, defs } = useSvgFill(shape.fill, `f${id}`, shape.w, shape.h);
  const line = shape.line;
  const ctx = useContext(SlideContext);
  const svgFilter = shape.shadow ? `drop-shadow(${shape.shadow.dx}px ${shape.shadow.dy}px ${shape.shadow.blur / 2}px ${shape.shadow.color})` : undefined;
  const content = (
    <div className="dp-slide__el" style={boxCss(shape)} data-name={shape.name}>
      <svg className="dp-slide__svg" width={Math.max(shape.w, 1)} height={Math.max(shape.h, 1)} style={{ filter: svgFilter }} aria-hidden>
        <defs>
          {defs}
          {line?.head && markerFor(line.head, `h${id}`, line.color)}
          {line?.tail && markerFor(line.tail, `t${id}`, line.color)}
        </defs>
        <g transform={flipTransform(shape)}>
          {shape.path.map((p: GeometryPath, i) => (
            <path
              key={i}
              d={p.d}
              fill={p.fill ? paint : 'none'}
              fillRule="evenodd"
              stroke={p.stroke && line ? line.color : 'none'}
              strokeWidth={line?.width}
              strokeDasharray={line?.dash?.map((d) => d * (line.width || 1)).join(' ')}
              strokeLinecap={line?.cap}
              strokeLinejoin="round"
              markerStart={line?.head ? `url(#h${id})` : undefined}
              markerEnd={line?.tail ? `url(#t${id})` : undefined}
            />
          ))}
        </g>
      </svg>
      {/* PowerPoint doesn't mirror text when a shape is flipped horizontally; a vertical flip turns it upside down. */}
      {shape.text && <TextBodyView body={shape.text} style={shape.flipV ? { transform: 'rotate(180deg)' } : undefined} />}
    </div>
  );
  if (!shape.link) return content;
  const internal = shape.link.startsWith('#slide-');
  return (
    <a
      className="dp-slide__shape-link"
      href={internal ? undefined : shape.link}
      target={internal ? undefined : '_blank'}
      rel="noopener noreferrer nofollow"
      onClick={(e) => {
        if (internal) {
          e.preventDefault();
          ctx.onSlideLink(Number(shape.link!.slice(7)));
        }
      }}
    >
      {content}
    </a>
  );
}

function PictureView({ pic }: { pic: PictureElement }) {
  const ctx = useContext(SlideContext);
  const url = ctx.media.get(pic.src);
  const visibleW = 1 - pic.crop.l - pic.crop.r || 1;
  const visibleH = 1 - pic.crop.t - pic.crop.b || 1;
  const imgW = pic.w / visibleW;
  const imgH = pic.h / visibleH;
  const clip = pic.path?.length ? `path('${pic.path.map((p) => p.d).join(' ')}')` : undefined;
  return (
    <div className="dp-slide__el" style={boxCss(pic)}>
      <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', clipPath: clip, transform: flipTransform(pic) ? `scale(${pic.flipH ? -1 : 1}, ${pic.flipV ? -1 : 1})` : undefined }}>
        {url && <img src={url} alt={pic.alt ?? ''} draggable={false} style={{ position: 'absolute', left: -pic.crop.l * imgW, top: -pic.crop.t * imgH, width: imgW, height: imgH, maxWidth: 'none' }} />}
      </div>
      {pic.line && (
        <svg className="dp-slide__svg" width={pic.w} height={pic.h} aria-hidden>
          <path d={pic.path?.map((p) => p.d).join(' ') ?? `M0 0 H${pic.w} V${pic.h} H0 Z`} fill="none" stroke={pic.line.color} strokeWidth={pic.line.width} />
        </svg>
      )}
      {pic.media && <MediaView media={pic.media} poster={url} label={pic.alt} />}
    </div>
  );
}

/**
 * Embedded video or sound. Video plays in the picture's box (the picture is its poster); sound
 * gets a compact player on top of its icon. Nothing autoplays.
 */
function MediaView({ media, poster, label }: { media: NonNullable<PictureElement['media']>; poster?: string; label?: string }) {
  const ctx = useContext(SlideContext);
  const { m } = useI18n();
  const src = media.src ? ctx.media.get(media.src) : media.url;
  if (!src) return null;
  // Clicks on the controls must not advance the slideshow.
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  if (media.kind === 'video') {
    return (
      <video className="dp-slide__video" src={src} poster={poster} controls preload="metadata" playsInline aria-label={label || m.video} onClick={stop} onKeyDown={stop} />
    );
  }
  return <audio className="dp-slide__audio" src={src} controls preload="metadata" aria-label={label || m.audio} onClick={stop} onKeyDown={stop} />;
}

function TableView({ table }: { table: TableElement }) {
  const ctx = useContext(SlideContext);
  const border = (b?: { color: string; width: number }) => (b && b.width ? `${b.width}px solid ${b.color}` : undefined);
  return (
    <div className="dp-slide__el" style={boxCss(table)}>
      <table className="dp-slide__table" style={{ width: table.columns.reduce((a, b) => a + b, 0) }}>
        <colgroup>
          {table.columns.map((w, i) => (
            <col key={i} style={{ width: w }} />
          ))}
        </colgroup>
        <tbody>
          {table.rows.map((row, ri) => (
            <tr key={ri} style={{ height: row.height }}>
              {row.cells.map((cell, ci) =>
                cell ? (
                  <td
                    key={ci}
                    colSpan={cell.colSpan > 1 ? cell.colSpan : undefined}
                    rowSpan={cell.rowSpan > 1 ? cell.rowSpan : undefined}
                    style={{
                      ...fillCss(cell.fill, ctx.media),
                      borderLeft: border(cell.borders.l),
                      borderRight: border(cell.borders.r),
                      borderTop: border(cell.borders.t),
                      borderBottom: border(cell.borders.b),
                    }}
                  >
                    <div className="dp-slide__cell">
                      <TextBodyView body={cell.text} style={{ position: 'relative', inset: undefined, minHeight: row.height }} />
                    </div>
                  </td>
                ) : null,
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ElementView({ el }: { el: SlideElement }): ReactNode {
  switch (el.type) {
    case 'shape':
      return <ShapeView shape={el} />;
    case 'picture':
      return <PictureView pic={el} />;
    case 'table':
      return <TableView table={el} />;
    case 'group':
      return (
        <div className="dp-slide__el" style={{ ...boxCss(el), transform: [el.rotation ? `rotate(${el.rotation}deg)` : '', el.flipH ? 'scaleX(-1)' : '', el.flipV ? 'scaleY(-1)' : ''].join(' ').trim() || undefined }}>
          {el.children.map((c, i) => (
            <ElementView key={i} el={c} />
          ))}
        </div>
      );
    case 'chart':
      return (
        <div className="dp-slide__el" style={boxCss(el)}>
          <ChartView chart={el.chart} width={Math.max(1, el.w)} height={Math.max(1, el.h)} />
        </div>
      );
    case 'placeholder':
      return (
        <div className="dp-slide__el dp-slide__placeholder" style={boxCss(el)}>
          {el.label}
        </div>
      );
  }
}

/** One slide at its natural size (px). Scale it with a transform from outside. */
export function SlideCanvas({ slide, width, height }: { slide: Slide; width: number; height: number }) {
  const ctx = useContext(SlideContext);
  return (
    <div className="dp-slide" style={{ width, height, ...fillCss(slide.background, ctx.media) }}>
      {slide.elements.map((el, i) => (
        <ElementView key={i} el={el} />
      ))}
    </div>
  );
}
