'use client';
/**
 * Live pieces for the docs pages: the controller inspector, and the headless examples from
 * examples/headless running on a sample file. Both load only in the browser.
 */
import dynamic from 'next/dynamic';
import type { ComponentType } from 'react';
import type { DocSource } from '@openpreview/react';
import '@openpreview/react/styles.css';
import { sampleUrl } from '@/lib/samples';

const placeholder = (height: number) =>
  function Placeholder() {
    return <div className="animate-pulse rounded-xl border bg-fd-card" style={{ height }} aria-hidden="true" />;
  };

const Inspector = dynamic(() => import('./inspector-inner'), { ssr: false, loading: placeholder(520) });

export function ControllerInspector({ file, query }: { file: string; query?: string }) {
  return (
    <figure className="not-prose my-6">
      <Inspector file={file} query={query} />
      <figcaption className="mt-2 text-sm text-fd-muted-foreground">
        Live: <span className="font-mono">useDocViewer</span> on <span className="font-mono">{file}</span>. Press a command and watch the state change.
      </figcaption>
    </figure>
  );
}

type Example = ComponentType<{ source: DocSource }>;
const EXAMPLES: Record<string, Example> = {
  'pdf': dynamic(() => import('@/examples/headless/pdf'), { ssr: false, loading: placeholder(480) }) as Example,
  'word': dynamic(() => import('@/examples/headless/word'), { ssr: false, loading: placeholder(480) }) as Example,
  'powerpoint': dynamic(() => import('@/examples/headless/powerpoint'), { ssr: false, loading: placeholder(480) }) as Example,
  'excel': dynamic(() => import('@/examples/headless/excel'), { ssr: false, loading: placeholder(480) }) as Example,
  'data': dynamic(() => import('@/examples/headless/data'), { ssr: false, loading: placeholder(480) }) as Example,
  'text-and-code': dynamic(() => import('@/examples/headless/text-and-code'), { ssr: false, loading: placeholder(480) }) as Example,
  'images': dynamic(() => import('@/examples/headless/images'), { ssr: false, loading: placeholder(480) }) as Example,
  'email-and-archives': dynamic(() => import('@/examples/headless/email-and-archives'), { ssr: false, loading: placeholder(480) }) as Example,
  'web-and-media': dynamic(() => import('@/examples/headless/web-and-media'), { ssr: false, loading: placeholder(480) }) as Example,
  'adaptive': dynamic(() => import('@/examples/headless/adaptive'), { ssr: false, loading: placeholder(480) }) as Example,
  'states': dynamic(() => import('@/examples/headless/states'), { ssr: false, loading: placeholder(480) }) as Example,
};

export function HeadlessExample({ name, file, height = 480 }: { name: string; file: string; height?: number }) {
  const Example = EXAMPLES[name];
  if (!Example) throw new Error(`Unknown headless example: ${name}`);
  return (
    <figure className="not-prose my-6">
      <div className="overflow-hidden rounded-xl border bg-fd-background [&_button:disabled]:opacity-40 [&_button]:rounded [&_button]:px-1.5 [&_button:hover]:bg-fd-accent" style={{ height }}>
        <Example source={sampleUrl(file)} />
      </div>
      <figcaption className="mt-2 text-sm text-fd-muted-foreground">
        Live: the example above, built only with the public hooks, running on <span className="font-mono">{file}</span>.
      </figcaption>
    </figure>
  );
}
