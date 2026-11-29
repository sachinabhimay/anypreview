import { useState } from 'react';
import type { RendererProps } from '../types';
import { useObjectUrl } from '../useObjectUrl';
import { useI18n } from '../messages';

export default function MediaRenderer({ data, detection }: RendererProps) {
  const url = useObjectUrl(data, detection.mime);
  const [failed, setFailed] = useState(false);
  const { m } = useI18n();
  if (failed) {
    return (
      <div className="dp-message dp-message--error" role="alert">
        <strong>{m.cantPlay(detection.ext.toUpperCase())}</strong>
      </div>
    );
  }
  return (
    <div className="dp-media">
      {url &&
        (detection.kind === 'video' ? (
          <video src={url} controls playsInline onError={() => setFailed(true)} />
        ) : (
          <audio src={url} controls onError={() => setFailed(true)} />
        ))}
    </div>
  );
}
