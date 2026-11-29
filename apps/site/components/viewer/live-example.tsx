'use client';
import Link from 'next/link';
import { Viewer } from './doc-viewer';
import { sampleUrl } from '@/lib/samples';

/** A sample file shown in the real viewer, inside a docs page. */
export function LiveExample({ file, height = 520, caption }: { file: string; height?: number; caption?: string }) {
  return (
    <figure className="not-prose my-6">
      <div className="overflow-hidden rounded-xl border" style={{ height }}>
        <Viewer source={sampleUrl(file)} fileName={file} />
      </div>
      <figcaption className="mt-2 flex flex-wrap justify-between gap-2 text-sm text-fd-muted-foreground">
        <span>{caption ?? <>Live: <span className="font-mono">{file}</span> rendered by the library in this page.</>}</span>
        <Link href={`/playground?sample=${encodeURIComponent(file)}`} className="font-medium text-fd-primary underline-offset-4 hover:underline">
          Open in the playground
        </Link>
      </figcaption>
    </figure>
  );
}
