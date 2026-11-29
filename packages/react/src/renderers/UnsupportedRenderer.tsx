import type { RendererProps } from '../types';
import { useI18n } from '../messages';

const PLANNED = { xlsx: 'xlsb', doc: 'doc', xls: 'xls', ppt: 'ppt', rtf: 'rtf', epub: 'epub' } as const;

export default function UnsupportedRenderer({ data, detection, fileName }: RendererProps) {
  const { m, bytes } = useI18n();
  const planned = (PLANNED as Partial<Record<string, (typeof PLANNED)[keyof typeof PLANNED]>>)[detection.kind];
  return (
    <div className="dp-message">
      <strong>
        {detection.encrypted
          ? m.protectedFile
          : planned
            ? m.comingSoon(planned)
            : m.noPreview}
      </strong>
      <dl className="dp-facts">
        <dt>{m.fileLabel}</dt>
        <dd>{fileName ?? '—'}</dd>
        <dt>{m.detectedLabel}</dt>
        <dd>
          {detection.ext.toUpperCase()} · {detection.mime}
        </dd>
        <dt>{m.sizeLabel}</dt>
        <dd>{bytes(data.length)}</dd>
      </dl>
      <span>{m.useDownload}</span>
    </div>
  );
}
