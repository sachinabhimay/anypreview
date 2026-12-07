import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useI18n } from '../../messages';

/** A signature ready to place: a PNG, its description and shape. */
export interface SignatureResult {
  file: File;
  description: string;
  /** Height / width. */
  aspect: number;
}

type Tab = 'draw' | 'type' | 'upload';
const TABS: Tab[] = ['draw', 'type', 'upload'];

/** Handwriting-style fonts found on most systems, then the generic family. */
export const SIGNATURE_FONT = "'Snell Roundhand', 'Segoe Script', 'Brush Script MT', 'Apple Chancery', 'URW Chancery L', 'Z003', cursive";
const INK = '#1a1a1a';
const STROKE = 2.5;
/** Signatures are drawn at this multiple of their CSS size, so they stay sharp when zoomed. */
const EXPORT_SCALE = 3;
/** Raster images only: they are decoded and redrawn as a PNG before use. */
const UPLOAD_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
/** Longest side of an uploaded signature after redrawing; plenty for a signature on a page. */
const UPLOAD_MAX = 1600;

type Point = [number, number];

/**
 * The signature dialog (E1b): Draw, Type or Upload, and a description that becomes the image's
 * alt text. The result is a picture; placing it is up to the caller (as a stamp).
 */
export function SignatureDialog({ onDone, onCancel }: { onDone: (s: SignatureResult) => void; onCancel: () => void }) {
  const { m } = useI18n();
  const id = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<Tab>('draw');
  const [strokes, setStrokes] = useState<Point[][]>([]);
  const [name, setName] = useState('');
  const [upload, setUpload] = useState<{ file: File; preview: string; aspect: number }>();
  const [description, setDescription] = useState('');
  const tabRefs = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({});
  const done = useRef(false);

  useEffect(() => {
    const d = dialogRef.current;
    if (d && !d.open) d.showModal();
    return () => d?.close();
  }, []);

  const labels: Record<Tab, string> = { draw: m.signatureDraw, type: m.signatureType, upload: m.signatureUpload };
  const ready = tab === 'draw' ? strokes.length > 0 : tab === 'type' ? name.trim() !== '' : !!upload;

  const onTabKey = (e: KeyboardEvent) => {
    const i = TABS.indexOf(tab);
    const rtl = getComputedStyle(e.currentTarget).direction === 'rtl';
    const next = { ArrowRight: rtl ? i - 1 : i + 1, ArrowLeft: rtl ? i + 1 : i - 1, Home: 0, End: TABS.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    const t = TABS[(next + TABS.length) % TABS.length]!;
    setTab(t);
    tabRefs.current[t]?.focus();
  };

  const submit = async () => {
    if (!ready) return;
    let made: { file: File; aspect: number } | undefined;
    if (tab === 'draw') made = await drawnImage(strokes);
    else if (tab === 'type') made = await typedImage(name.trim());
    else made = upload;
    if (!made) return;
    done.current = true;
    const text = description.trim() || (tab === 'type' ? name.trim() : '') || m.signatureDefaultDescription;
    onDone({ file: made.file, aspect: made.aspect, description: text });
  };

  return (
    // Escape and the Cancel button close the dialog; closing without adding cancels.
    <dialog
      ref={dialogRef}
      className="dp-sigdialog"
      aria-labelledby={`${id}-title`}
      onClose={() => {
        if (!done.current) onCancel();
      }}
    >
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <h2 id={`${id}-title`} className="dp-sigdialog__title">
          {m.signatureTitle}
        </h2>
        <div className="dp-sigdialog__tabs" role="tablist" aria-label={m.signatureTitle} onKeyDown={onTabKey}>
          {TABS.map((t) => (
            <button
              key={t}
              ref={(el) => {
                tabRefs.current[t] = el;
              }}
              type="button"
              role="tab"
              id={`${id}-tab-${t}`}
              aria-controls={`${id}-panel-${t}`}
              aria-selected={tab === t}
              tabIndex={tab === t ? 0 : -1}
              className="dp-sigdialog__tab"
              onClick={() => setTab(t)}
            >
              {labels[t]}
            </button>
          ))}
        </div>
        <div className="dp-sigdialog__panel" role="tabpanel" id={`${id}-panel-${tab}`} aria-labelledby={`${id}-tab-${tab}`}>
          {tab === 'draw' && <DrawPad strokes={strokes} onChange={setStrokes} />}
          {tab === 'type' && (
            <>
              <label className="dp-sigdialog__field">
                <span>{m.signatureName}</span>
                <input className="dp-input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
              </label>
              <div className="dp-sigdialog__paper dp-sigdialog__typed" style={{ fontFamily: SIGNATURE_FONT }} aria-hidden>
                {name}
              </div>
            </>
          )}
          {tab === 'upload' && (
            <>
              <label className="dp-sigdialog__field">
                <span>{m.signatureChooseImage}</span>
                <input
                  type="file"
                  accept={UPLOAD_TYPES.join(',')}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    setUpload(undefined);
                    if (file) void uploadedImage(file).then(setUpload);
                  }}
                />
              </label>
              <div className="dp-sigdialog__paper">{upload && <img src={upload.preview} alt="" />}</div>
            </>
          )}
        </div>
        <label className="dp-sigdialog__field">
          <span>{m.signatureDescription}</span>
          <input className="dp-input" value={description} onChange={(e) => setDescription(e.target.value)} placeholder={tab === 'type' && name.trim() ? name.trim() : m.signatureDefaultDescription} aria-describedby={`${id}-hint`} />
          <span id={`${id}-hint`} className="dp-muted">
            {m.signatureDescriptionHint}
          </span>
        </label>
        <div className="dp-sigdialog__actions">
          <button type="button" className="dp-btn" onClick={() => dialogRef.current?.close()}>
            {m.cancel}
          </button>
          <button type="submit" className="dp-btn dp-btn--primary" disabled={!ready}>
            {m.signatureAdd}
          </button>
        </div>
      </form>
    </dialog>
  );
}

/** A pad to sign on with a mouse, pen or finger. (Type is the keyboard way to sign.) */
function DrawPad({ strokes, onChange }: { strokes: Point[][]; onChange: (s: Point[][]) => void }) {
  const { m } = useI18n();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const current = useRef<Point[] | null>(null);
  const live = useRef(strokes);
  live.current = strokes;

  const paint = (all: Point[][]) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const { width, height } = canvas.getBoundingClientRect();
    if (canvas.width !== Math.round(width * dpr)) canvas.width = Math.round(width * dpr);
    if (canvas.height !== Math.round(height * dpr)) canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    strokePaths(ctx, all);
  };
  useEffect(() => paint(strokes), [strokes]);

  const at = (e: PointerEvent<HTMLCanvasElement>): Point => {
    const r = e.currentTarget.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  return (
    <div className="dp-sigdialog__draw">
      <canvas
        ref={canvasRef}
        className="dp-sigdialog__paper dp-sigdialog__pad"
        role="img"
        aria-label={m.signatureDrawArea}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          current.current = [at(e)];
          paint([...live.current, current.current]);
        }}
        onPointerMove={(e) => {
          if (!current.current) return;
          current.current.push(at(e));
          paint([...live.current, current.current]);
        }}
        onPointerUp={() => {
          if (current.current) onChange([...live.current, current.current]);
          current.current = null;
        }}
        onPointerCancel={() => {
          current.current = null;
          paint(live.current);
        }}
      />
      <button type="button" className="dp-btn dp-sigdialog__clear" onClick={() => onChange([])} disabled={!strokes.length}>
        {m.signatureClear}
      </button>
    </div>
  );
}

function strokePaths(ctx: CanvasRenderingContext2D, strokes: Point[][]) {
  ctx.strokeStyle = INK;
  ctx.fillStyle = INK;
  ctx.lineWidth = STROKE;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const s of strokes) {
    const [first] = s;
    if (!first) continue;
    if (s.length === 1) {
      ctx.beginPath();
      ctx.arc(first[0], first[1], STROKE / 2, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }
    // Smooth through the midpoints between samples.
    ctx.beginPath();
    ctx.moveTo(first[0], first[1]);
    for (let i = 1; i < s.length - 1; i++) {
      const [x, y] = s[i]!;
      const [nx, ny] = s[i + 1]!;
      ctx.quadraticCurveTo(x, y, (x + nx) / 2, (y + ny) / 2);
    }
    const last = s.at(-1)!;
    ctx.lineTo(last[0], last[1]);
    ctx.stroke();
  }
}

/**
 * Encoded right away: Chromium's `toBlob` encodes in idle time, which a busy page may not get for
 * seconds, and a signature is small.
 */
function toPng(canvas: HTMLCanvasElement, name: string, cssWidth: number, cssHeight: number) {
  const dataUrl = canvas.toDataURL('image/png');
  const bytes = Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(',') + 1)), (c) => c.charCodeAt(0));
  return { file: new File([bytes], name, { type: 'image/png' }), aspect: cssHeight / cssWidth, dataUrl };
}

/**
 * An uploaded image, decoded (never loaded from a URL) and redrawn as a PNG no larger than
 * UPLOAD_MAX: the same PNG is the preview and the stamp. Undefined if it is not a supported image.
 */
async function uploadedImage(file: File) {
  if (!UPLOAD_TYPES.includes(file.type)) return undefined;
  const bitmap = await createImageBitmap(file).catch(() => undefined);
  if (!bitmap?.width || !bitmap.height) return undefined;
  const scale = Math.min(1, UPLOAD_MAX / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const { file: png, aspect, dataUrl } = toPng(canvas, 'signature.png', canvas.width, canvas.height);
  return { file: png, aspect, preview: dataUrl };
}

/** The drawing, cropped to its strokes, on a transparent background. */
async function drawnImage(strokes: Point[][]) {
  const pts = strokes.flat();
  const pad = STROKE * 2;
  const minX = Math.min(...pts.map((p) => p[0])) - pad;
  const minY = Math.min(...pts.map((p) => p[1])) - pad;
  const w = Math.max(...pts.map((p) => p[0])) + pad - minX;
  const h = Math.max(...pts.map((p) => p[1])) + pad - minY;
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(w * EXPORT_SCALE);
  canvas.height = Math.ceil(h * EXPORT_SCALE);
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;
  ctx.setTransform(EXPORT_SCALE, 0, 0, EXPORT_SCALE, -minX * EXPORT_SCALE, -minY * EXPORT_SCALE);
  strokePaths(ctx, strokes);
  return toPng(canvas, 'signature.png', w, h);
}

/** The typed name in a handwriting font, on a transparent background. */
async function typedImage(text: string) {
  const size = 48;
  const font = `${size}px ${SIGNATURE_FONT}`;
  // Matters only if the page loads one of these as a web font; never wait long for it.
  await Promise.race([document.fonts?.load(font, text).catch(() => undefined), new Promise((r) => setTimeout(r, 1000))]);
  const canvas = document.createElement('canvas');
  let ctx = canvas.getContext('2d');
  if (!ctx) return undefined;
  ctx.font = font;
  const metrics = ctx.measureText(text);
  const pad = size * 0.25;
  const ascent = Math.max(metrics.actualBoundingBoxAscent || size * 0.8, size * 0.6);
  const descent = Math.max(metrics.actualBoundingBoxDescent || size * 0.25, size * 0.2);
  const left = metrics.actualBoundingBoxLeft || 0;
  const w = left + (metrics.actualBoundingBoxRight || metrics.width) + pad * 2;
  const h = ascent + descent + pad * 2;
  canvas.width = Math.ceil(w * EXPORT_SCALE);
  canvas.height = Math.ceil(h * EXPORT_SCALE);
  ctx = canvas.getContext('2d')!; // resizing resets the context's state
  ctx.setTransform(EXPORT_SCALE, 0, 0, EXPORT_SCALE, 0, 0);
  ctx.font = font;
  ctx.fillStyle = INK;
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(text, pad + left, pad + ascent);
  return toPng(canvas, 'signature.png', w, h);
}
