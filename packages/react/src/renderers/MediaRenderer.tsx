import { useState } from 'react';
import type { RendererProps } from '../types';
import { useObjectUrl } from '../useObjectUrl';

export default function MediaRenderer({ data, detection }: RendererProps) {
  const url = useObjectUrl(data, detection.mime);
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <div className="dp-message dp-message--error" role="alert">
        <strong>This browser can't play {detection.ext.toUpperCase()} files.</strong>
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
