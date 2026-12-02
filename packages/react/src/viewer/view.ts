/** Zoom and rotation: the requested zoom, the scale actually shown, and zoom steps. */
import { useCallback, useEffect, useState } from 'react';
import type { Zoom } from '../types';

export const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];

export interface ViewState {
  zoom: Zoom;
  setZoom: (zoom: Zoom) => void;
  rotation: number;
  rotate: () => void;
  /** The scale actually shown (1 = 100%), after fit modes. */
  scale: number;
  stepZoom: (direction: 1 | -1) => void;
}

/**
 * @param resetKey  a new value (a new document) starts from `defaultZoom` and no rotation.
 * @param restored  a remembered view to apply once known.
 * @param reportedScale  the scale the renderer reports after resolving fit modes.
 */
export function useView(defaultZoom: Zoom, resetKey: unknown, restored: { zoom?: Zoom; rotation?: number } | undefined, reportedScale: number | undefined): ViewState {
  const [zoom, setZoom] = useState<Zoom>(defaultZoom);
  const [rotation, setRotation] = useState(0);

  useEffect(() => {
    setZoom(defaultZoom);
    setRotation(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);

  useEffect(() => {
    if (restored?.zoom !== undefined) setZoom(restored.zoom);
    if (restored?.rotation) setRotation(restored.rotation);
  }, [restored]);

  // Zoom steps start from the scale actually shown, so "zoom in" from fit-width is smooth.
  const scale = reportedScale ?? (typeof zoom === 'number' ? zoom : 1);
  const stepZoom = useCallback(
    (d: 1 | -1) => {
      const next = d > 0 ? ZOOM_STEPS.find((s) => s > scale + 1e-3) : [...ZOOM_STEPS].reverse().find((s) => s < scale - 1e-3);
      if (next !== undefined) setZoom(next);
    },
    [scale],
  );
  const rotate = useCallback(() => setRotation((r) => (r + 90) % 360), []);

  return { zoom, setZoom, rotation, rotate, scale, stepZoom };
}
