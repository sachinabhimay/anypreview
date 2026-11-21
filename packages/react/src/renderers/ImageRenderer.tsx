import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { RendererProps } from '../types';
import { useObjectUrl } from '../useObjectUrl';

/** Formats only some browsers decode natively. */
const PARTIAL_SUPPORT: Record<string, string> = {
  'image/heic': 'HEIC',
  'image/heif': 'HEIF',
  'image/tiff': 'TIFF',
  'image/jxl': 'JPEG XL',
};

export default function ImageRenderer({ data, detection, fileName, zoom, rotation }: RendererProps) {
  const mime = detection.kind === 'svg' ? 'image/svg+xml' : detection.mime;
  // SVG goes through <img>, where scripts and external loads never run.
  const url = useObjectUrl(data, mime);
  const containerRef = useRef<HTMLDivElement>(null);
  const [natural, setNatural] = useState<{ w: number; h: number }>();
  const [fit, setFit] = useState(1);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setNatural(undefined);
    setFailed(false);
  }, [url]);

  const sideways = rotation % 180 !== 0;

  // Fit large images to the container at 100% zoom; never upscale small ones.
  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el || !natural) return;
    const update = () => {
      const w = sideways ? natural.h : natural.w;
      const h = sideways ? natural.w : natural.h;
      const availW = el.clientWidth - 32;
      const availH = el.clientHeight - 32;
      setFit(Math.min(1, availW / w, availH > 100 ? availH / h : Infinity));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [natural, sideways]);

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

  const scale = fit * zoom;
  const w = natural ? natural.w * scale : undefined;
  const h = natural ? natural.h * scale : undefined;
  const boxW = natural ? (sideways ? h : w) : undefined;
  const boxH = natural ? (sideways ? w : h) : undefined;

  return (
    <div ref={containerRef} className="dp-image" data-checker={detection.mime === 'image/png' || detection.kind === 'svg' || undefined}>
      {url && (
        <div className="dp-image__box" style={{ width: boxW, height: boxH }}>
          <img
            src={url}
            alt={fileName ?? 'Image'}
            draggable={false}
            onLoad={(e) => {
              const img = e.currentTarget;
              // SVGs without intrinsic size report 0; give them a sensible default.
              setNatural({ w: img.naturalWidth || 800, h: img.naturalHeight || 600 });
            }}
            onError={() => setFailed(true)}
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
