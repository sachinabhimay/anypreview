import { useEffect, useMemo, useRef, useState } from 'react';
import { isMetafileMime, metafileToSvg } from '@doc-preview/core';
import type { RendererProps } from '../types';
import { useObjectUrl } from '../useObjectUrl';
import { useFitScale } from '../fit';
import { decodeHeic } from './heic';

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
      return { error: err instanceof Error ? err.message : String(err) };
    }
  }, [data, detection.mime]);
  const mime = converted && 'bytes' in converted ? 'image/svg+xml' : detection.kind === 'svg' ? 'image/svg+xml' : detection.mime;
  // SVG goes through <img>, where scripts and external loads never run.
  const url = useObjectUrl(converted && 'bytes' in converted ? converted.bytes : data, mime);
  const containerRef = useRef<HTMLDivElement>(null);
  const [natural, setNatural] = useState<{ w: number; h: number }>();
  const [failed, setFailed] = useState(false);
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
      (err: unknown) => setHeic({ error: err instanceof Error ? err.message : String(err) }),
    );
  };
  const shownUrl = heic && typeof heic === 'object' && 'url' in heic ? heic.url : url;

  const sideways = rotation % 180 !== 0;
  const rotated = natural ? (sideways ? { w: natural.h, h: natural.w } : natural) : undefined;
  const scale = useFitScale(containerRef, zoom, rotated, onInfo, { x: 32, y: 32 }, 'page');

  if (converted && 'error' in converted) {
    return (
      <div className="dp-message dp-message--error" role="alert">
        <strong>This {detection.ext.toUpperCase()} picture can't be shown.</strong>
        <span>{converted.error}</span>
      </div>
    );
  }

  if (heic && typeof heic === 'object' && 'error' in heic) {
    return (
      <div className="dp-message dp-message--error" role="alert">
        <strong>This browser can't display HEIC images.</strong>
        <span>{heic.error} Safari shows them natively, as do Chrome and Edge on systems with HEVC support. You can also download the file.</span>
      </div>
    );
  }

  if (failed) {
    const name = PARTIAL_SUPPORT[detection.mime];
    return (
      <div className="dp-message dp-message--error" role="alert">
        <strong>{name ? `This browser can't display ${name} images.` : `This browser couldn't decode this ${detection.ext.toUpperCase()} image.`}</strong>
        <span>
          {name
            ? 'Safari supports it natively; a built-in decoder for other browsers is planned.'
            : 'It may use a variant of the format this browser does not support, or the file may be damaged. Try another browser or download it.'}
        </span>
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
          <span>Decoding HEIC…</span>
        </div>
      )}
      {shownUrl && heic !== 'decoding' && (
        <div className="dp-image__box" style={{ width: boxW, height: boxH }}>
          <img
            src={shownUrl}
            alt={fileName ?? 'Image'}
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
