import type { DetectionResult } from '@doc-preview/core';
import { DownloadIcon, FileIcon, FullscreenIcon, RotateIcon, ZoomInIcon, ZoomOutIcon } from './icons';

export interface ToolbarProps {
  fileName?: string;
  detection?: DetectionResult;
  pageCount?: number;
  zoom: number;
  canZoom: boolean;
  canRotate: boolean;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onZoomReset: () => void;
  onRotate: () => void;
  onDownload?: () => void;
  onFullscreen: () => void;
}

export function Toolbar(p: ToolbarProps) {
  return (
    <div className="dp-toolbar" role="toolbar" aria-label="Document controls">
      <div className="dp-toolbar__title">
        <FileIcon />
        <span className="dp-toolbar__name" title={p.fileName}>
          {p.fileName ?? 'Document'}
        </span>
        {p.detection && <span className="dp-badge">{p.detection.ext.toUpperCase()}</span>}
        {p.pageCount !== undefined && (
          <span className="dp-toolbar__meta">
            {p.pageCount} {p.pageCount === 1 ? 'page' : 'pages'}
          </span>
        )}
      </div>
      <div className="dp-toolbar__actions">
        {p.canZoom && (
          <>
            <button type="button" className="dp-btn" onClick={p.onZoomOut} aria-label="Zoom out" title="Zoom out (Ctrl −)">
              <ZoomOutIcon />
            </button>
            <button type="button" className="dp-btn dp-btn--text" onClick={p.onZoomReset} title="Reset zoom (Ctrl 0)">
              {Math.round(p.zoom * 100)}%
            </button>
            <button type="button" className="dp-btn" onClick={p.onZoomIn} aria-label="Zoom in" title="Zoom in (Ctrl +)">
              <ZoomInIcon />
            </button>
          </>
        )}
        {p.canRotate && (
          <button type="button" className="dp-btn" onClick={p.onRotate} aria-label="Rotate" title="Rotate">
            <RotateIcon />
          </button>
        )}
        {p.onDownload && (
          <button type="button" className="dp-btn" onClick={p.onDownload} aria-label="Download" title="Download">
            <DownloadIcon />
          </button>
        )}
        <button type="button" className="dp-btn" onClick={p.onFullscreen} aria-label="Full screen" title="Full screen">
          <FullscreenIcon />
        </button>
      </div>
    </div>
  );
}
