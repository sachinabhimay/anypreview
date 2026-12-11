import type { RendererProps } from '../types';
import { useI18n } from '../messages';

// .doc opens in the Word renderer; it lands here only when it's an older version or protected.
const PLANNED = { xlsx: 'xlsb', xls: 'xls', ppt: 'ppt', epub: 'epub' } as const;
const LEGACY = new Set(['doc', 'xls', 'ppt'] as const);
const isLegacy = (kind: string): kind is 'doc' | 'xls' | 'ppt' => LEGACY.has(kind as 'doc');

export default function UnsupportedRenderer({ data, detection, fileName }: RendererProps) {
  const { m, bytes } = useI18n();
  const planned = (PLANNED as Partial<Record<string, (typeof PLANNED)[keyof typeof PLANNED]>>)[detection.kind];
  const legacy = isLegacy(detection.kind) ? detection.kind : undefined;
  return (
    <div className="dp-message">
      <strong>
        {legacy && detection.unsupportedVersion
          ? m.oldVersion(detection.unsupportedVersion, legacy)
          : detection.encrypted
            ? legacy
              ? m.protectedLegacy(legacy)
              : m.protectedFile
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
