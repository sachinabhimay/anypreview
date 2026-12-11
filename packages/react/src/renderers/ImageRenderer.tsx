import { useEffect, useMemo, useRef, useState } from 'react';
import { isMetafileMime, metafileToSvg } from '@anypreview/core/internal/metafile/index';
import type { RendererProps } from '../types';
import { useObjectUrl } from '../useObjectUrl';
import { useFitScale } from '../fit';
import { decodeHeic } from './heic';
import { useI18n } from '../messages';
import type { PrintJob } from '../print';
import { toError } from '../util';
import { pictureDpi } from './picture-dpi';

/** Formats only some browsers decode natively. */
const PARTIAL_SUPPORT: Record<string, string> = {
  'image/jxl': 'JPEG XL',
};

export default function ImageRenderer({ data, detection, fileName, zoom, rotation, onInfo }: RendererProps) {
  // EMF / WMF are converted to SVG with our own metafile interpreter.
  const converted = useMemo((): { bytes: Uint8Array } | { error: string } | undefined => {
    if (!isMetafileMime(detection.mime)) return undefined;
    try {
      return { bytes: new TextEncoder().encode(metafileToSvg(data).svg) };
    } catch (err) {
      return { error: toError(err).message };
    }
  }, [data, detection.mime]);
  const mime = converted && 'bytes' in converted ? 'image/svg+xml' : detection.kind === 'svg' ? 'image/svg+xml' : detection.mime;
  // SVG goes through <img>, where scripts and external loads never run.
  const url = useObjectUrl(converted && 'bytes' in converted ? converted.bytes : data, mime);
  const containerRef = useRef<HTMLDivElement>(null);
  const [natural, setNatural] = useState<{ w: number; h: number }>();
  const [failed, setFailed] = useState(false);
  const { m } = useI18n();
  // HEIC outside Safari: decoded through WebCodecs into a PNG when <img> can't show it.
  const isHeic = detection.mime === 'image/heic' || detection.mime === 'image/heif';
  const [heic, setHeic] = useState<{ url: string } | { error: string } | 'decoding'>();

  useEffect(() => {
    setNatural(undefined);
    setFailed(false);
    setHeic(undefined);
  }, [url]);
  useEffect(() => () => {
    if (heic && typeof heic === 'object' && 'url' in heic) URL.revokeObjectURL(heic.url);
  }, [heic]);

  const onImageError = () => {
    if (!isHeic || heic) {
      setFailed(true);
      return;
    }
    setHeic('decoding');
    decodeHeic(data).then(
      (blob) => setHeic({ url: URL.createObjectURL(blob) }),
      (err: unknown) => setHeic({ error: toError(err).message }),
    );
  };
  const shownUrl = heic && typeof heic === 'object' && 'url' in heic ? heic.url : url;

  const sideways = rotation % 180 !== 0;
  const rotated = useMemo(() => (natural && sideways ? { w: natural.h, h: natural.w } : natural), [natural, sideways]);
  const scale = useFitScale(containerRef, zoom, rotated, onInfo, { x: 32, y: 32 }, 'page');

  // Region citations: the picture is page 1, in its own pixels; inches at its own resolution (C2B).
  const dpi = useMemo(() => (converted ? undefined : pictureDpi(data)), [data, converted]);
  useEffect(() => {
    const root = containerRef.current;
    if (!root || !natural) return;
    const element = () => root.querySelector<HTMLElement>('.dp-image__box');
    onInfo?.({
      regionPages: {
        count: 1,
        geometry: () => ({ width: natural.w, height: natural.h, unit: 'px', ...(dpi ? { dpi } : {}) }),
        element,
        reveal: () => element()?.scrollIntoView({ block: 'nearest', inline: 'nearest' }),
      },
    });
    return () => onInfo?.({ regionPages: undefined });
  }, [natural, dpi, onInfo]);

  // Prints as one picture fitted to the paper (landscape for wide pictures), never larger than life.
  useEffect(() => {
    if (!shownUrl || !natural) return;
    onInfo?.({
      print: (): PrintJob => {
        const img = document.createElement('img');
        img.src = shownUrl;
        img.alt = fileName ?? '';
        img.style.cssText = `display:block;margin:0 auto;max-width:min(100%, ${natural.w}px);max-height:calc(100vh - 2px);object-fit:contain`;
        return { flow: img, landscape: natural.w > natural.h };
      },
    });
  }, [shownUrl, natural, fileName, onInfo]);

  if (converted && 'error' in converted) {
    return (
      <div className="dp-message dp-message--error" role="alert">
        <strong>{m.pictureCantShow(detection.ext.toUpperCase())}</strong>
        <span>{converted.error}</span>
      </div>
    );
  }

  if (heic && typeof heic === 'object' && 'error' in heic) {
    return (
      <div className="dp-message dp-message--error" role="alert">
        <strong>{m.cantDisplay('HEIC')}</strong>
        <span>
          {heic.error} {m.heicUnavailable}
        </span>
      </div>
    );
  }

  if (failed) {
    const name = PARTIAL_SUPPORT[detection.mime];
    return (
      <div className="dp-message dp-message--error" role="alert">
        <strong>{name ? m.cantDisplay(name) : m.cantDecode(detection.ext.toUpperCase())}</strong>
        <span>{name ? m.heicHelp : m.decodeHelp}</span>
      </div>
    );
  }

  const w = natural ? natural.w * scale : undefined;
  const h = natural ? natural.h * scale : undefined;
  const boxW = natural ? (sideways ? h : w) : undefined;
  const boxH = natural ? (sideways ? w : h) : undefined;

  return (
    <div ref={containerRef} className="dp-image" data-checker={detection.mime === 'image/png' || detection.kind === 'svg' || undefined}>
      {heic === 'decoding' && (
        <div className="dp-message" role="status">
          <div className="dp-spinner" aria-hidden />
          <span>{m.decodingHeic}</span>
        </div>
      )}
      {shownUrl && heic !== 'decoding' && (
        <div className="dp-image__box" style={{ width: boxW, height: boxH }}>
          <img
            src={shownUrl}
            alt={fileName ?? m.image}
            draggable={false}
            onLoad={(e) => {
              const img = e.currentTarget;
              // SVGs without intrinsic size report 0; give them a sensible default.
              setNatural({ w: img.naturalWidth || 800, h: img.naturalHeight || 600 });
            }}
            onError={onImageError}
            style={{
              width: w,
              height: h,
              transform: `translate(-50%, -50%) rotate(${rotation}deg)`,
              visibility: natural ? 'visible' : 'hidden',
            }}
          />
        </div>
      )}
      {natural && (
        <div className="dp-image__info">
          {natural.w} × {natural.h}px
        </div>
      )}
    </div>
  );
}
