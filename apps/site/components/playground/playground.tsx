'use client';
import { Check, Copy, FileUp, Link2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { DynamicCodeBlock } from 'fumadocs-ui/components/dynamic-codeblock';
import { pseudoMessages, type DocSource, type DocViewerHandle, type Messages } from '@openpreview/react';
import { Viewer } from '@/components/viewer/doc-viewer';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { SAMPLES, sampleUrl } from '@/lib/samples';
import { pkg } from '@/lib/shared';

type Theme = 'auto' | 'light' | 'dark';
type ZoomPick = 'auto' | 'fit-width' | 'fit-page' | 'actual';
type SidebarPick = 'closed' | 'pages' | 'outline';
type Lang = 'en' | 'pseudo' | 'pseudo-rtl';

interface Options {
  theme: Theme;
  toolbar: boolean;
  zoom: ZoomPick;
  sidebar: SidebarPick;
  lang: Lang;
  rememberPosition: boolean;
  workers: boolean;
  htmlScripts: boolean;
}

const DEFAULTS: Options = { theme: 'auto', toolbar: true, zoom: 'auto', sidebar: 'closed', lang: 'en', rememberPosition: false, workers: true, htmlScripts: false };

type Picked = { kind: 'sample'; file: string } | { kind: 'file'; file: File } | { kind: 'url'; url: string };

const GROUPS = [...new Set(SAMPLES.map((s) => s.group))];

function readQuery(): Picked {
  if (typeof window === 'undefined') return { kind: 'sample', file: SAMPLES[0]!.file };
  const q = new URLSearchParams(window.location.search);
  const sample = q.get('sample');
  if (sample && SAMPLES.some((s) => s.file === sample)) return { kind: 'sample', file: sample };
  return { kind: 'sample', file: SAMPLES[0]!.file };
}

/** Generated JSX for the current options: what a developer would paste into their app. */
function codeFor(o: Options, picked: Picked): string {
  const props: string[] = [];
  props.push(picked.kind === 'url' ? `source="${picked.url}"` : picked.kind === 'sample' ? `source="/files/${picked.file}"` : 'source={file}');
  if (o.theme !== 'auto') props.push(`theme="${o.theme}"`);
  if (!o.toolbar) props.push('toolbar={false}');
  if (o.zoom !== 'auto') props.push(`defaultZoom="${o.zoom}"`);
  if (o.sidebar !== 'closed') props.push(o.sidebar === 'pages' ? 'defaultSidebar' : `defaultSidebar="outline"`);
  if (o.lang !== 'en') props.push(o.lang === 'pseudo-rtl' ? 'messages={pseudoMessages({ rtl: true })} locale="ar"' : 'messages={pseudoMessages()}');
  if (o.rememberPosition) props.push('rememberPosition');
  if (!o.workers) props.push('workers={false}');
  if (o.htmlScripts) props.push('html={{ allowScripts: true }}');
  const attrs = props.length > 2 ? `\n      ${props.join('\n      ')}\n    ` : ` ${props.join(' ')} `;
  const arg = picked.kind === 'file' ? '{ file }: { file: File }' : '';
  const names = o.lang === 'en' ? 'DocViewer' : 'DocViewer, pseudoMessages';
  return `import { ${names} } from '${pkg.react}';
import '${pkg.react}/styles.css';

export function Preview(${arg}) {
  return (
    <div style={{ height: 600 }}>
      <DocViewer${attrs}/>
    </div>
  );
}`;
}

function Field({ label, htmlFor, children }: { label: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <Label htmlFor={htmlFor} className="font-normal text-foreground/90">
        {label}
      </Label>
      {children}
    </div>
  );
}


/** A compact select whose trigger shows the chosen option's label. */
function Choice<T extends string>({ label, value, onChange, items }: { label: string; value: T; onChange: (v: T) => void; items: [T, string][] }) {
  return (
    <Select value={value} onValueChange={(v) => v && onChange(v as T)}>
      <SelectTrigger size="sm" className="w-40" aria-label={label}>
        <SelectValue>{(v: string) => items.find(([k]) => k === v)?.[1] ?? v}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {items.map(([k, text]) => (
          <SelectItem key={k} value={k}>
            {text}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function Playground() {
  const [picked, setPicked] = useState<Picked>({ kind: 'sample', file: SAMPLES[0]!.file });
  const [options, setOptions] = useState<Options>(DEFAULTS);
  const [url, setUrl] = useState('');
  const [log, setLog] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);
  const [copied, setCopied] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const viewer = useRef<DocViewerHandle>(null);

  useEffect(() => setPicked(readQuery()), []);

  const set = <K extends keyof Options>(key: K, value: Options[K]) => setOptions((o) => ({ ...o, [key]: value }));
  const note = useCallback((line: string) => setLog((l) => [line, ...l].slice(0, 30)), []);

  const source: DocSource = useMemo(() => (picked.kind === 'file' ? picked.file : picked.kind === 'url' ? picked.url : sampleUrl(picked.file)), [picked]);
  const fileName = picked.kind === 'file' ? picked.file.name : picked.kind === 'sample' ? picked.file : undefined;
  const messages = useMemo<Partial<Messages> | undefined>(() => (options.lang === 'en' ? undefined : pseudoMessages({ rtl: options.lang === 'pseudo-rtl' })), [options.lang]);
  const html = useMemo(() => ({ allowScripts: options.htmlScripts }), [options.htmlScripts]);
  const code = codeFor(options, picked);

  const pickSample = (file: string) => {
    setPicked({ kind: 'sample', file });
    window.history.replaceState(null, '', `?sample=${encodeURIComponent(file)}`);
  };
  const openFile = (file: File | undefined) => {
    if (!file) return;
    setPicked({ kind: 'file', file });
    window.history.replaceState(null, '', window.location.pathname);
  };

  return (
    <div className="grid min-h-0 flex-1 lg:grid-cols-[22rem_1fr]">
      <aside className="flex min-h-0 flex-col gap-6 overflow-y-auto border-b p-5 lg:border-b-0 lg:border-r" aria-label="Playground controls">
        <section className="flex flex-col gap-3" aria-labelledby="pg-source">
          <h2 id="pg-source" className="text-sm font-semibold">
            Document
          </h2>
          <Select value={picked.kind === 'sample' ? picked.file : ''} onValueChange={(v) => v && pickSample(v as string)}>
            <SelectTrigger className="w-full" aria-label="Sample file">
              <SelectValue placeholder="Pick a sample">{(v: string) => SAMPLES.find((s) => s.file === v)?.label ?? 'Pick a sample'}</SelectValue>
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false} className="max-h-96">
              {GROUPS.map((g) => (
                <SelectGroup key={g}>
                  <SelectLabel>{g}</SelectLabel>
                  {SAMPLES.filter((s) => s.group === g).map((s) => (
                    <SelectItem key={s.file} value={s.file}>
                      {s.label}
                      {s.note && <span className="ml-auto pl-3 text-xs text-muted-foreground">{s.note}</span>}
                    </SelectItem>
                  ))}
                </SelectGroup>
              ))}
            </SelectContent>
          </Select>
          <Button variant="outline" className="w-full justify-start" onClick={() => fileInput.current?.click()}>
            <FileUp />
            Open a file from your computer
          </Button>
          <input ref={fileInput} type="file" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => openFile(e.target.files?.[0])} />
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (url.trim()) setPicked({ kind: 'url', url: url.trim() });
            }}
          >
            <Input type="url" placeholder="https://example.com/file.pdf" aria-label="File URL" value={url} onChange={(e) => setUrl(e.target.value)} />
            <Button type="submit" variant="secondary" aria-label="Open URL">
              <Link2 />
            </Button>
          </form>
          <p className="text-xs leading-relaxed text-muted-foreground">Your file is read in this tab and never uploaded. URLs must allow cross-origin requests (CORS).</p>
        </section>

        <Separator />

        <section className="flex flex-col gap-4" aria-labelledby="pg-options">
          <h2 id="pg-options" className="text-sm font-semibold">
            Options
          </h2>
          <Field label="Theme">
            <ToggleGroup value={[options.theme]} onValueChange={(v) => v[0] && set('theme', v[0] as Theme)} variant="outline" size="sm" aria-label="Theme">
              <ToggleGroupItem value="auto">Auto</ToggleGroupItem>
              <ToggleGroupItem value="light">Light</ToggleGroupItem>
              <ToggleGroupItem value="dark">Dark</ToggleGroupItem>
            </ToggleGroup>
          </Field>
          <Field label="Zoom on open">
            <Choice label="Zoom on open" value={options.zoom} onChange={(v) => set('zoom', v)} items={[['auto', 'Automatic'], ['fit-width', 'Fit width'], ['fit-page', 'Fit page'], ['actual', 'Actual size']]} />
          </Field>
          <Field label="Side panel">
            <Choice label="Side panel" value={options.sidebar} onChange={(v) => set('sidebar', v)} items={[['closed', 'Closed'], ['pages', 'Thumbnails'], ['outline', 'Outline']]} />
          </Field>
          <Field label="Interface language">
            <Choice label="Interface language" value={options.lang} onChange={(v) => set('lang', v)} items={[['en', 'English'], ['pseudo', 'Pseudo'], ['pseudo-rtl', 'Pseudo, right to left']]} />
          </Field>
          <Field label="Toolbar" htmlFor="pg-toolbar">
            <Switch id="pg-toolbar" checked={options.toolbar} onCheckedChange={(v) => set('toolbar', v)} />
          </Field>
          <Field label="Remember reading position" htmlFor="pg-remember">
            <Switch id="pg-remember" checked={options.rememberPosition} onCheckedChange={(v) => set('rememberPosition', v)} />
          </Field>
          <Field label="Parse large files in a worker" htmlFor="pg-workers">
            <Switch id="pg-workers" checked={options.workers} onCheckedChange={(v) => set('workers', v)} />
          </Field>
          <Field label="Run scripts in HTML files" htmlFor="pg-scripts">
            <Switch id="pg-scripts" checked={options.htmlScripts} onCheckedChange={(v) => set('htmlScripts', v)} />
          </Field>
          <Button variant="ghost" size="sm" className="self-start px-0 text-muted-foreground hover:bg-transparent hover:text-foreground" onClick={() => setOptions(DEFAULTS)}>
            Reset options
          </Button>
        </section>

        <Separator />

        <section className="flex flex-col gap-3" aria-labelledby="pg-code">
          <div className="flex items-center justify-between">
            <h2 id="pg-code" className="text-sm font-semibold">
              Code
            </h2>
            <Button
              variant="ghost"
              size="xs"
              onClick={() => {
                void navigator.clipboard.writeText(code).then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1600);
                });
              }}
            >
              {copied ? <Check /> : <Copy />}
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
          <div className="text-xs [&_figure]:my-0">
            <DynamicCodeBlock lang="tsx" code={code} codeblock={{ allowCopy: false }} />
          </div>
        </section>

        <section className="flex flex-col gap-2" aria-labelledby="pg-events">
          <h2 id="pg-events" className="text-sm font-semibold">
            Events
          </h2>
          <ol className="max-h-40 overflow-y-auto font-mono text-xs leading-relaxed text-muted-foreground" aria-live="polite">
            {log.length ? log.map((l, i) => <li key={log.length - i}>{l}</li>) : <li>Events from the viewer appear here.</li>}
          </ol>
        </section>
      </aside>

      <section
        className="relative flex min-h-[70vh] flex-col p-3 lg:min-h-0 lg:p-5"
        aria-label="Viewer"
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault();
            setDragging(true);
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          openFile(e.dataTransfer.files[0]);
        }}
      >
        <div className="min-h-0 flex-1">
          <Viewer
            ref={viewer}
            key={picked.kind === 'file' ? `${picked.file.name}:${picked.file.size}:${picked.file.lastModified}` : String(source)}
            source={source}
            fileName={fileName}
            theme={options.theme}
            toolbar={options.toolbar}
            defaultZoom={options.zoom}
            defaultSidebar={options.sidebar === 'closed' ? false : options.sidebar}
            messages={messages}
            locale={options.lang === 'pseudo-rtl' ? 'ar' : undefined}
            rememberPosition={options.rememberPosition}
            workers={options.workers}
            html={html}
            onLoad={(i) => note(`load: ${i.detection.ext || i.detection.kind} (${i.detection.mime}), ${Math.round(i.byteLength / 1024)} KB, ${i.detection.confidence}`)}
            onError={(e) => note(`error: ${e.message}`)}
            onPageChange={(p, n) => note(`page: ${p} of ${n}`)}
            onZoomChange={(_z, s) => note(`zoom: ${Math.round(s * 100)}%`)}
            onSearchResults={(count, current, query) => query && note(`search “${query}”: ${count ? `${current + 1} of ${count}` : 'no matches'}`)}
          />
        </div>
        {dragging && (
          <div className="pointer-events-none absolute inset-3 grid place-items-center rounded-xl border-2 border-dashed border-primary bg-background/85 text-lg font-medium lg:inset-5">
            Drop to open the file here
          </div>
        )}
      </section>
    </div>
  );
}
