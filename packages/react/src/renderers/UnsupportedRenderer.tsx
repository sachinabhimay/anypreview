import type { RendererProps } from '../types';
import { formatBytes } from '../util';

const PLANNED: Partial<Record<string, string>> = {
  pptx: 'PowerPoint presentations',
  xlsx: 'Excel binary workbooks (XLSB)',
  ods: 'OpenDocument spreadsheets',
  odt: 'OpenDocument text',
  odp: 'OpenDocument presentations',
  doc: 'legacy Word documents',
  xls: 'legacy Excel spreadsheets',
  ppt: 'legacy PowerPoint presentations',
  rtf: 'RTF documents',
  epub: 'EPUB books',
};

export default function UnsupportedRenderer({ data, detection, fileName }: RendererProps) {
  const planned = PLANNED[detection.kind];
  return (
    <div className="dp-message">
      <strong>
        {detection.encrypted
          ? 'This file is password-protected.'
          : planned
            ? `Previews for ${planned} are coming soon.`
            : 'No preview is available for this file type.'}
      </strong>
      <dl className="dp-facts">
        <dt>File</dt>
        <dd>{fileName ?? '—'}</dd>
        <dt>Detected</dt>
        <dd>
          {detection.ext.toUpperCase()} · {detection.mime}
        </dd>
        <dt>Size</dt>
        <dd>{formatBytes(data.length)}</dd>
      </dl>
      <span>Use the download button to open it in another app.</span>
    </div>
  );
}
