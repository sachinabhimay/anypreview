'use client';
import { Check, Copy, Download, FileUp, Link2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { DynamicCodeBlock } from 'fumadocs-ui/components/dynamic-codeblock';
import { pseudoMessages, type Citation, type CitationResult, type DocSource, type DocViewerHandle, type EditOptions, type Messages } from '@anypreview/react';
import type { AdapterResult } from '@anypreview/react/citations';
import { indexedDbDraftStore } from '@anypreview/react/drafts-indexeddb';
import { Viewer } from '@/components/viewer/doc-viewer';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { CITATION_EXAMPLES, PROVIDER_EXAMPLES, type ProviderId } from '@/lib/citation-examples';
import { SAMPLES, sampleUrl } from '@/lib/samples';
import { CitationsControls, runAdapter, type CiteTab } from './citations-controls';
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
  edit: boolean;
  editMode: 'view' | 'edit';
  autoSave: 'off' | 'debounced';
  drafts: boolean;
  enterBehavior: 'edit' | 'moveDown';
}

const DEFAULTS: Options = {
  theme: 'auto',
  toolbar: true,
  zoom: 'auto',
  sidebar: 'closed',
  lang: 'en',
  rememberPosition: false,
  workers: true,
  htmlScripts: false,
  edit: false,
  editMode: 'edit',
  autoSave: 'off',
  drafts: false,
  enterBehavior: 'edit',
};

/** Drafts in this browser, for the playground only. */
const draftStore = typeof indexedDB === 'undefined' ? undefined : indexedDbDraftStore({ name: 'anypreview-playground' });

/** Samples that show editing best. */
const EDITABLE = ['form.pdf', 'report.docx', 'budget.xlsx', 'people.csv'];

type Picked = { kind: 'sample'; file: string } | { kind: 'file'; file: File } | { kind: 'url'; url: string };

const GROUPS = [...new Set(SAMPLES.map((s) => s.group))];

/** Citations mode in the URL: `?citations=examples`, `json`, or a provider id. */
type CiteQuery = { tab: CiteTab; provider?: ProviderId } | undefined;

function readQuery(): { picked: Picked; cite: CiteQuery } {
  const q = new URLSearchParams(window.location.search);
  const c = q.get('citations');
  const example = PROVIDER_EXAMPLES.find((p) => p.id === c);
  const provider = example?.id;
  const sample = q.get('sample');
  // A provider link with no sample opens the one its example cites.
  const picked: Picked = { kind: 'sample', file: sample && SAMPLES.some((s) => s.file === sample) ? sample : (example?.sample ?? SAMPLES[0]!.file) };
  const cite: CiteQuery = provider ? { tab: 'provider', provider } : c === 'json' ? { tab: 'json' } : c !== null ? { tab: 'examples' } : undefined;
  return { picked, cite };
}

/** Keep the open sample and the citations mode in the URL, so a link opens the same view. */
function writeQuery(file: string | undefined, cite: CiteQuery) {
  const q = new URLSearchParams();
  if (file) q.set('sample', file);
  if (cite) q.set('citations', cite.tab === 'provider' ? (cite.provider ?? 'claude') : cite.tab);
  const s = q.toString();
  window.history.replaceState(null, '', s ? `?${s}` : window.location.pathname);
}

/** Where the snippet's citations come from. */
type CiteCode = { kind: 'list'; list: Citation[] } | { kind: 'provider'; provider: ProviderId } | undefined;

/** A citation as a TypeScript object literal on one line. */
const literal = (c: Citation) => JSON.stringify({ id: c.id, label: c.label, target: c.target }).replace(/"(\w+)":/g, '$1: ').replace(/,(?=\S)/g, ', ').replace(/\{(?=\S)/g, '{ ').replace(/(?<=\S)\}/g, ' }');

/** Generated JSX for the current options: what a developer would paste into their app. */
function codeFor(o: Options, picked: Picked, cite: CiteCode): string {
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
  if (o.edit) {
    const edit: string[] = [];
    if (o.editMode === 'edit') edit.push("initialMode: 'edit'");
    if (o.autoSave !== 'off') edit.push(`autoSave: '${o.autoSave}'`);
    if (o.drafts) edit.push('drafts: { store: drafts, documentId: id }');
    if (o.enterBehavior !== 'edit') edit.push(`enterBehavior: '${o.enterBehavior}'`);
    props.push(edit.length ? `edit={{ ${edit.join(', ')} }}` : 'edit');
    props.push('onSave={(bytes) => upload(bytes)}');
  }
  if (cite) props.push('citations={citations}', 'showCitations');
  const attrs = props.length > 2 ? `\n      ${props.join('\n      ')}\n    ` : ` ${props.join(' ')} `;
  const provider = cite?.kind === 'provider' ? PROVIDER_EXAMPLES.find((p) => p.id === cite.provider) : undefined;
  // The adapter's input (message, response…) is a prop, like the file.
  const input = provider?.call.match(/\((\w+)/)?.[1];
  const args = [picked.kind === 'file' ? ['file', 'File'] : undefined, input ? [input, 'unknown'] : undefined].filter((a): a is string[] => !!a);
  const arg = args.length ? `{ ${args.map((a) => a[0]).join(', ')} }: { ${args.map((a) => `${a[0]}: ${a[1]}`).join('; ')} }` : '';
  const names = ['DocViewer', o.lang === 'en' ? '' : 'pseudoMessages', cite?.kind === 'list' ? 'type Citation' : ''].filter(Boolean).join(', ');
  let extra = o.edit && o.drafts ? `import { indexedDbDraftStore } from '${pkg.react}/drafts-indexeddb';\n\nconst drafts = indexedDbDraftStore();\n` : '';
  if (provider) extra = `import { ${provider.call.split('(')[0]} } from '${pkg.react}/citations';\n${extra}`;
  if (cite?.kind === 'list') extra += `\nconst citations: Citation[] = [${cite.list.map((c) => `\n  ${literal(c)},`).join('')}${cite.list.length ? '\n' : ''}];\n`;
  const body = provider ? `  const { citations } = ${provider.call};\n` : '';
  return `import { ${names} } from '${pkg.react}';
import '${pkg.react}/styles.css';
${extra}
export function Preview(${arg}) {
${body}  return (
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
  const [lastSaved, setLastSaved] = useState<{ bytes: Uint8Array; name: string; mime: string }>();

  // Citations mode.
  const [cite, setCite] = useState<CiteQuery>();
  const [provider, setProvider] = useState<ProviderId>('claude');
  const [jsonList, setJsonList] = useState<Citation[]>([]);
  const [adapterResult, setAdapterResult] = useState<AdapterResult>();
  const [citeResults, setCiteResults] = useState<CitationResult[]>();
  /** The provider whose example payload last ran on its own (on opening the tab or a shared link). */
  const runExample = useRef<string>(undefined);

  useEffect(() => {
    const q = readQuery();
    setPicked(q.picked);
    if (q.cite) {
      setCite(q.cite);
      if (q.cite.provider) setProvider(q.cite.provider);
      if (q.picked.kind === 'sample') setJsonList(CITATION_EXAMPLES[q.picked.file] ?? []);
    }
  }, []);

  const set = <K extends keyof Options>(key: K, value: Options[K]) => setOptions((o) => ({ ...o, [key]: value }));
  const note = useCallback((line: string) => setLog((l) => [line, ...l].slice(0, 30)), []);

  const source: DocSource = useMemo(() => (picked.kind === 'file' ? picked.file : picked.kind === 'url' ? picked.url : sampleUrl(picked.file)), [picked]);
  const fileName = picked.kind === 'file' ? picked.file.name : picked.kind === 'sample' ? picked.file : undefined;
  const messages = useMemo<Partial<Messages> | undefined>(() => (options.lang === 'en' ? undefined : pseudoMessages({ rtl: options.lang === 'pseudo-rtl' })), [options.lang]);
  const html = useMemo(() => ({ allowScripts: options.htmlScripts }), [options.htmlScripts]);
  const sampleFile = picked.kind === 'sample' ? picked.file : undefined;
  const citations = useMemo<Citation[] | undefined>(() => {
    if (!cite) return undefined;
    if (cite.tab === 'json') return jsonList;
    if (cite.tab === 'provider') return adapterResult?.citations ?? [];
    return (sampleFile && CITATION_EXAMPLES[sampleFile]) || [];
  }, [cite, jsonList, adapterResult, sampleFile]);
  useEffect(() => setCiteResults(undefined), [citations]);
  const code = codeFor(options, picked, cite ? (cite.tab === 'provider' ? { kind: 'provider', provider } : { kind: 'list', list: citations ?? [] }) : undefined);
  const edit = useMemo<EditOptions | undefined>(
    () =>
      options.edit
        ? {
            initialMode: options.editMode,
            autoSave: options.autoSave,
            drafts: options.drafts && draftStore ? { store: draftStore, documentId: fileName } : undefined,
            enterBehavior: options.enterBehavior,
          }
        : undefined,
    [options.edit, options.editMode, options.autoSave, options.drafts, options.enterBehavior, fileName],
  );
  const onSave = useCallback(
    (bytes: Uint8Array, info: { fileName?: string; mime: string }) => {
      setLastSaved({ bytes, name: info.fileName ?? 'document', mime: info.mime });
      note(`save: ${info.fileName ?? 'document'}, ${(bytes.length / 1024).toFixed(1)} KB`);
    },
    [note],
  );
  const downloadSaved = () => {
    if (!lastSaved) return;
    const url = URL.createObjectURL(new Blob([lastSaved.bytes as BlobPart], { type: lastSaved.mime }));
    const a = Object.assign(document.createElement('a'), { href: url, download: lastSaved.name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const pickSample = (file: string) => {
    setPicked({ kind: 'sample', file });
    // A new document: the JSON editor starts from its examples.
    setJsonList(CITATION_EXAMPLES[file] ?? []);
    writeQuery(file, cite);
  };
  const openFile = (file: File | undefined) => {
    if (!file) return;
    setPicked({ kind: 'file', file });
    setJsonList([]);
    writeQuery(undefined, cite);
  };
  const changeCite = (next: CiteQuery) => {
    setCite(next);
    writeQuery(sampleFile, next);
  };
  const runProvider = async (id: ProviderId, payload: unknown) => {
    const example = PROVIDER_EXAMPLES.find((p) => p.id === id)!;
    const result = await runAdapter(id, payload);
    setAdapterResult(result);
    note(`${example.name} adapter: ${result.citations.length} citations, ${result.skipped.length} skipped`);
  };
  // Picking a provider opens the sample its example cites, and runs the example.
  const pickProvider = (id: ProviderId) => {
    const file = PROVIDER_EXAMPLES.find((p) => p.id === id)!.sample;
    const next: CiteQuery = { tab: 'provider', provider: id };
    setProvider(id);
    setAdapterResult(undefined);
    runExample.current = undefined;
    setCite(next);
    if (picked.kind === 'sample' && picked.file !== file) setPicked({ kind: 'sample', file });
    writeQuery(picked.kind === 'sample' ? file : undefined, next);
  };
  useEffect(() => {
    if (cite?.tab !== 'provider' || adapterResult || runExample.current === provider) return;
    runExample.current = provider;
    void runProvider(provider, PROVIDER_EXAMPLES.find((p) => p.id === provider)!.payload);
  });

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

        <section className="flex flex-col gap-4" aria-labelledby="pg-editing">
          <div className="flex items-center justify-between gap-3">
            <h2 id="pg-editing" className="text-sm font-semibold">
              Editing <span className="ml-1 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Experimental</span>
            </h2>
            <Switch id="pg-edit" aria-label="Turn editing on" checked={options.edit} onCheckedChange={(v) => set('edit', v)} />
          </div>
          {options.edit ? (
            <>
              <Field label="Open in">
                <Choice label="Open in" value={options.editMode} onChange={(v) => set('editMode', v)} items={[['edit', 'Editing mode'], ['view', 'Viewing mode']]} />
              </Field>
              <Field label="Autosave">
                <Choice label="Autosave" value={options.autoSave} onChange={(v) => set('autoSave', v)} items={[['off', 'Off'], ['debounced', 'After a pause']]} />
              </Field>
              <Field label="Enter in tables">
                <Choice label="Enter in tables" value={options.enterBehavior} onChange={(v) => set('enterBehavior', v)} items={[['edit', 'Edits the cell'], ['moveDown', 'Moves down']]} />
              </Field>
              <Field label="Keep drafts in this browser" htmlFor="pg-drafts">
                <Switch id="pg-drafts" checked={options.drafts} onCheckedChange={(v) => set('drafts', v)} />
              </Field>
              <Button variant="outline" size="sm" className="w-full justify-start" disabled={!lastSaved} onClick={downloadSaved}>
                <Download />
                {lastSaved ? `Download what was saved (${lastSaved.name})` : 'Save to download the edited file'}
              </Button>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Try{' '}
                {EDITABLE.map((f, i) => (
                  <span key={f}>
                    {i > 0 && (i === EDITABLE.length - 1 ? ' or ' : ', ')}
                    <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={() => pickSample(f)}>
                      {SAMPLES.find((x) => x.file === f)?.label ?? f}
                      {f.endsWith('.csv') ? ' (CSV)' : f.endsWith('.xlsx') ? ' (Excel)' : f.endsWith('.docx') ? ' (Word)' : ' (PDF)'}
                    </button>
                  </span>
                ))}
                : fill in fields and annotate, split, join and bold paragraphs, or edit cells. Saved files stay in this tab.
              </p>
            </>
          ) : (
            <p className="text-xs leading-relaxed text-muted-foreground">Annotate and fill in PDFs, edit Word paragraphs (text, splitting and joining, bold, italic and underline), Excel cells and formulas, and CSV and TSV tables, saving back to the same format.</p>
          )}
        </section>

        <Separator />

        <section className="flex flex-col gap-4" aria-labelledby="pg-citations">
          <div className="flex items-center justify-between gap-3">
            <h2 id="pg-citations" className="text-sm font-semibold">
              Citations
            </h2>
            <Switch
              id="pg-cite"
              aria-label="Turn citations on"
              checked={!!cite}
              onCheckedChange={(v) => {
                if (v && sampleFile) setJsonList(CITATION_EXAMPLES[sampleFile] ?? []);
                changeCite(v ? { tab: 'examples' } : undefined);
              }}
            />
          </div>
          {cite ? (
            <CitationsControls
              file={sampleFile}
              tab={cite.tab}
              onTab={(tab) => {
                // The editor starts from what is shown.
                if (tab === 'json' && cite.tab !== 'json' && citations) setJsonList(citations);
                if (tab === 'provider') pickProvider(provider);
                else changeCite({ tab });
              }}
              provider={provider}
              onProvider={pickProvider}
              citations={citations ?? []}
              results={citeResults}
              adapterResult={adapterResult}
              onApply={setJsonList}
              onRun={(id, payload) => void runProvider(id, payload)}
              onPickSample={pickSample}
            />
          ) : (
            <p className="text-xs leading-relaxed text-muted-foreground">
              Show where an AI answer came from: quotes, character ranges, pages, boxes on a page, spreadsheet cells and slides, found and highlighted in the document, with a panel to step through them. Try the examples, paste your own, or run a provider&apos;s output through its adapter.{' '}
              <a href="/docs/guides/citations" className="underline underline-offset-2 hover:text-foreground">
                Read the guide
              </a>
              .
            </p>
          )}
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
            edit={edit}
            onSave={onSave}
            onChange={(c) => note(`${c.source}: ${c.ops.map((o) => o.type).join(', ') || 'change'}`)}
            onSaveStateChange={(st) => note(`save status: ${st}`)}
            citations={citations}
            showCitations={!!cite}
            onCitationsResolved={(r) => {
              setCiteResults(r);
              if (r.length) note(`citations: ${r.map((x) => x.status).join(', ')}`);
            }}
            onCitationClick={(c) => note(`citation click: ${c.label ?? c.id}`)}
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
