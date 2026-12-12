'use client';
import { Check, CodeXml, Copy, Download, FileUp, FolderOpen, Link2, PanelLeftClose, PanelLeftOpen, PenLine, Quote, Settings2, SlidersHorizontal, Upload, type LucideIcon } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type DragEvent, type ReactNode } from 'react';
import { DynamicCodeBlock } from 'fumadocs-ui/components/dynamic-codeblock';
import { pseudoMessages, type Citation, type CitationResult, type DocSource, type DocViewerHandle, type EditOptions, type Messages } from '@anypreview/react';
import type { AdapterResult } from '@anypreview/react/citations';
import { indexedDbDraftStore } from '@anypreview/react/drafts-indexeddb';
import { Viewer } from '@/components/viewer/doc-viewer';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { CITATION_EXAMPLES, PROVIDER_EXAMPLES, type ProviderId } from '@/lib/citation-examples';
import { SAMPLES, sampleUrl } from '@/lib/samples';
import { CitationsControls, runAdapter, type CiteTab } from './citations-controls';
import { SampleGallery } from './sample-gallery';
import { pkg } from '@/lib/shared';
import { cn } from 'cn';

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

/** Citations mode in the URL: `?citations=examples`, `json`, or a provider id. */
type CiteQuery = { tab: CiteTab; provider?: ProviderId } | undefined;

/** The settings tabs, each one click away. */
type Panel = 'document' | 'options' | 'editing' | 'citations' | 'code';
const PANELS: { id: Panel; label: string; icon: LucideIcon }[] = [
  { id: 'document', label: 'Document', icon: FolderOpen },
  { id: 'options', label: 'Options', icon: SlidersHorizontal },
  { id: 'editing', label: 'Editing', icon: PenLine },
  { id: 'citations', label: 'Citations', icon: Quote },
  { id: 'code', label: 'Code', icon: CodeXml },
];
/** A link with citations opens on the Citations tab, any other on the Document tab. */
const defaultPanel = (cite: CiteQuery): Panel => (cite ? 'citations' : 'document');

interface Query {
  file: string | undefined;
  cite: CiteQuery;
  panel: Panel;
}

function readQuery(): { picked: Picked } & Omit<Query, 'file'> {
  const q = new URLSearchParams(window.location.search);
  const c = q.get('citations');
  const example = PROVIDER_EXAMPLES.find((p) => p.id === c);
  const provider = example?.id;
  const sample = q.get('sample');
  // A provider link with no sample opens the one its example cites.
  const picked: Picked = { kind: 'sample', file: sample && SAMPLES.some((s) => s.file === sample) ? sample : (example?.sample ?? SAMPLES[0]!.file) };
  const cite: CiteQuery = provider ? { tab: 'provider', provider } : c === 'json' ? { tab: 'json' } : c !== null ? { tab: 'examples' } : undefined;
  const p = q.get('panel');
  const panel = PANELS.find((x) => x.id === p)?.id ?? defaultPanel(cite);
  return { picked, cite, panel };
}

/** Keep the open sample, the citations mode and the open tab in the URL, so a link opens the same view. */
function writeQuery({ file, cite, panel }: Query) {
  const q = new URLSearchParams();
  if (file) q.set('sample', file);
  if (cite) q.set('citations', cite.tab === 'provider' ? (cite.provider ?? 'claude') : cite.tab);
  if (panel !== defaultPanel(cite)) q.set('panel', panel);
  const s = q.toString();
  window.history.replaceState(null, '', s ? `?${s}` : window.location.pathname);
}

/** Wide screens show the settings beside the viewer; narrow ones in a sheet. Prerendered as wide. */
const WIDE = '(min-width: 1024px)';
const subscribeWide = (onChange: () => void) => {
  const m = window.matchMedia(WIDE);
  m.addEventListener('change', onChange);
  return () => m.removeEventListener('change', onChange);
};
const useWide = () =>
  useSyncExternalStore(
    subscribeWide,
    () => window.matchMedia(WIDE).matches,
    () => true,
  );

/** Whether the settings column is hidden, remembered in this browser. */
const COLLAPSED_KEY = 'anypreview-playground-settings';
const readCollapsed = () => {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === 'hidden';
  } catch {
    return false;
  }
};
const storeCollapsed = (hidden: boolean) => {
  try {
    if (hidden) localStorage.setItem(COLLAPSED_KEY, 'hidden');
    else localStorage.removeItem(COLLAPSED_KEY);
  } catch {
    // Storage is off: the choice lasts for this visit.
  }
};

/** A short name for what is open, for the bar above the viewer on small screens. */
function pickedName(picked: Picked): string {
  if (picked.kind === 'file') return picked.file.name;
  if (picked.kind === 'url') return picked.url.split(/[?#]/)[0]!.split('/').filter(Boolean).pop() ?? picked.url;
  return SAMPLES.find((s) => s.file === picked.file)?.label ?? picked.file;
}

/** Where the snippet's citations come from. */
type CiteCode = { kind: 'list'; list: Citation[] } | { kind: 'provider'; provider: ProviderId } | undefined;

/** A citation as a TypeScript object literal on one line. */
const literal = (c: Citation) =>
  JSON.stringify({ id: c.id, label: c.label, target: c.target })
    .replace(/"(\w+)":/g, '$1: ')
    .replace(/,(?=\S)/g, ', ')
    .replace(/\{(?=\S)/g, '{ ')
    .replace(/(?<=\S)\}/g, ' }');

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

  // Layout: the settings tab, the column on wide screens, the sheet on narrow ones.
  const [panel, setPanel] = useState<Panel>('document');
  const wide = useWide();
  const [collapsed, setCollapsed] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const showButton = useRef<HTMLButtonElement>(null);
  const hideButton = useRef<HTMLButtonElement>(null);
  /** Which button takes focus after the column is shown or hidden from the keyboard or mouse. */
  const focusAfterToggle = useRef<'show' | 'hide'>(undefined);

  useEffect(() => {
    const q = readQuery();
    setPicked(q.picked);
    setPanel(q.panel);
    setCollapsed(readCollapsed());
    if (q.cite) {
      setCite(q.cite);
      if (q.cite.provider) setProvider(q.cite.provider);
      if (q.picked.kind === 'sample') setJsonList(CITATION_EXAMPLES[q.picked.file] ?? []);
    }
  }, []);

  useEffect(() => {
    const target = focusAfterToggle.current === 'show' ? showButton.current : focusAfterToggle.current === 'hide' ? hideButton.current : undefined;
    focusAfterToggle.current = undefined;
    target?.focus();
  }, [collapsed]);

  const toggleColumn = (hidden: boolean) => {
    focusAfterToggle.current = hidden ? 'show' : 'hide';
    setCollapsed(hidden);
    storeCollapsed(hidden);
  };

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

  const write = (next: Partial<Query>) => writeQuery({ file: sampleFile, cite, panel, ...next });
  const changePanel = (next: Panel) => {
    setPanel(next);
    write({ panel: next });
  };
  const pickSample = (file: string) => {
    setPicked({ kind: 'sample', file });
    // A new document: the JSON editor starts from its examples.
    setJsonList(CITATION_EXAMPLES[file] ?? []);
    write({ file });
    // On a phone, show what was picked.
    setSheetOpen(false);
  };
  const openFile = (file: File | undefined) => {
    if (!file) return;
    setPicked({ kind: 'file', file });
    setJsonList([]);
    write({ file: undefined });
    setSheetOpen(false);
  };
  const openUrl = () => {
    if (!url.trim()) return;
    setPicked({ kind: 'url', url: url.trim() });
    write({ file: undefined });
    setSheetOpen(false);
  };
  const changeCite = (next: CiteQuery) => {
    setCite(next);
    write({ cite: next });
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
    write({ file: picked.kind === 'sample' ? file : undefined, cite: next });
  };
  useEffect(() => {
    if (cite?.tab !== 'provider' || adapterResult || runExample.current === provider) return;
    runExample.current = provider;
    void runProvider(provider, PROVIDER_EXAMPLES.find((p) => p.id === provider)!.payload);
  });

  const onDragOver = (e: DragEvent<HTMLElement>) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    setDragging(true);
  };
  const onDragLeave = (e: DragEvent<HTMLElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false);
  };
  const onDrop = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    setDragging(false);
    openFile(e.dataTransfer.files[0]);
  };

  /** Tabs whose feature is turned on carry a dot. */
  const on: Partial<Record<Panel, boolean>> = { editing: options.edit, citations: !!cite };
  const dot = (id: Panel) =>
    on[id] ? (
      <>
        <span className="size-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />
        <span className="sr-only">(on)</span>
      </>
    ) : null;
  const panelClass = 'flex min-h-0 flex-col gap-4 overflow-y-auto p-5';

  const controls = (
    <Tabs value={panel} onValueChange={(v) => changePanel(v as Panel)} className="min-h-0 flex-1 gap-0">
      <div className="flex shrink-0 items-center gap-1 border-b pr-2 pl-3">
        <TabsList variant="line" aria-label="Settings" className="min-w-0 flex-1 justify-start gap-0 overflow-x-auto group-data-horizontal/tabs:h-11">
          {PANELS.map((p) => (
            <TabsTrigger key={p.id} value={p.id} className="flex-none px-1.5 text-[13px]">
              {p.label}
              {dot(p.id)}
            </TabsTrigger>
          ))}
        </TabsList>
        {wide && (
          <Button ref={hideButton} variant="ghost" size="icon-sm" aria-label="Hide settings" title="Hide settings" onClick={() => toggleColumn(true)}>
            <PanelLeftClose />
          </Button>
        )}
      </div>

      <TabsContent value="document" className={panelClass}>
        <div className="flex flex-col gap-2">
          <Button variant="outline" className="w-full justify-start" onClick={() => fileInput.current?.click()}>
            <FileUp />
            Open a file from your computer
          </Button>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              openUrl();
            }}
          >
            <Input type="url" placeholder="https://example.com/file.pdf" aria-label="File URL" value={url} onChange={(e) => setUrl(e.target.value)} />
            <Button type="submit" variant="secondary" aria-label="Open URL">
              <Link2 />
            </Button>
          </form>
          <p className="text-xs leading-relaxed text-muted-foreground">Your file is read in this tab and never uploaded. URLs must allow cross-origin requests (CORS).</p>
        </div>
        <SampleGallery value={sampleFile} onPick={pickSample} />
      </TabsContent>

      <TabsContent value="options" className={panelClass}>
        <Field label="Theme">
          <ToggleGroup value={[options.theme]} onValueChange={(v) => v[0] && set('theme', v[0] as Theme)} variant="outline" size="sm" aria-label="Theme">
            <ToggleGroupItem value="auto">Auto</ToggleGroupItem>
            <ToggleGroupItem value="light">Light</ToggleGroupItem>
            <ToggleGroupItem value="dark">Dark</ToggleGroupItem>
          </ToggleGroup>
        </Field>
        <Field label="Zoom on open">
          <Choice
            label="Zoom on open"
            value={options.zoom}
            onChange={(v) => set('zoom', v)}
            items={[
              ['auto', 'Automatic'],
              ['fit-width', 'Fit width'],
              ['fit-page', 'Fit page'],
              ['actual', 'Actual size'],
            ]}
          />
        </Field>
        <Field label="Side panel">
          <Choice
            label="Side panel"
            value={options.sidebar}
            onChange={(v) => set('sidebar', v)}
            items={[
              ['closed', 'Closed'],
              ['pages', 'Thumbnails'],
              ['outline', 'Outline'],
            ]}
          />
        </Field>
        <Field label="Interface language">
          <Choice
            label="Interface language"
            value={options.lang}
            onChange={(v) => set('lang', v)}
            items={[
              ['en', 'English'],
              ['pseudo', 'Pseudo'],
              ['pseudo-rtl', 'Pseudo, right to left'],
            ]}
          />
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
        <Button
          variant="ghost"
          size="sm"
          className="self-start px-0 text-muted-foreground hover:bg-transparent hover:text-foreground"
          onClick={() => setOptions((o) => ({ ...DEFAULTS, edit: o.edit, editMode: o.editMode, autoSave: o.autoSave, drafts: o.drafts, enterBehavior: o.enterBehavior }))}
        >
          Reset options
        </Button>
      </TabsContent>

      <TabsContent value="editing" className={panelClass}>
        <div className="flex items-center justify-between gap-3">
          <h2 id="pg-editing" className="text-sm font-semibold">
            Editing <span className="ml-1 rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">Experimental</span>
          </h2>
          <Switch id="pg-edit" aria-label="Turn editing on" checked={options.edit} onCheckedChange={(v) => set('edit', v)} />
        </div>
        {options.edit ? (
          <>
            <Field label="Open in">
              <Choice
                label="Open in"
                value={options.editMode}
                onChange={(v) => set('editMode', v)}
                items={[
                  ['edit', 'Editing mode'],
                  ['view', 'Viewing mode'],
                ]}
              />
            </Field>
            <Field label="Autosave">
              <Choice
                label="Autosave"
                value={options.autoSave}
                onChange={(v) => set('autoSave', v)}
                items={[
                  ['off', 'Off'],
                  ['debounced', 'After a pause'],
                ]}
              />
            </Field>
            <Field label="Enter in tables">
              <Choice
                label="Enter in tables"
                value={options.enterBehavior}
                onChange={(v) => set('enterBehavior', v)}
                items={[
                  ['edit', 'Edits the cell'],
                  ['moveDown', 'Moves down'],
                ]}
              />
            </Field>
            <Field label="Keep drafts in this browser" htmlFor="pg-drafts">
              <Switch id="pg-drafts" checked={options.drafts} onCheckedChange={(v) => set('drafts', v)} />
            </Field>
            <Button variant="outline" size="sm" className="w-full justify-start" disabled={!lastSaved} onClick={downloadSaved}>
              <Download />
              {lastSaved ? `Download what was saved (${lastSaved.name})` : 'Save to download the edited file'}
            </Button>
          </>
        ) : (
          <p className="text-xs leading-relaxed text-muted-foreground">
            Annotate and fill in PDFs, edit Word paragraphs (text, splitting and joining, bold, italic and underline), Excel cells and formulas, and CSV and TSV tables, saving back to the same format.
          </p>
        )}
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
      </TabsContent>

      <TabsContent value="citations" className={panelClass}>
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
            Show where an AI answer came from: quotes, character ranges, pages, boxes on a page, spreadsheet cells and slides, found and highlighted in the document, with a panel to step through them.
            Try the examples, paste your own, or run a provider&apos;s output through its adapter.{' '}
            <a href="/docs/guides/citations" className="underline underline-offset-2 hover:text-foreground">
              Read the guide
            </a>
            .
          </p>
        )}
      </TabsContent>

      <TabsContent value="code" className={panelClass}>
        <section className="flex flex-col gap-3" aria-labelledby="pg-code">
          <div className="flex items-center justify-between">
            <h2 id="pg-code" className="text-sm font-semibold">
              Your settings as code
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
        <Separator />
        <section className="flex flex-col gap-2" aria-labelledby="pg-events">
          <h2 id="pg-events" className="text-sm font-semibold">
            Events
          </h2>
          <ol className="max-h-60 overflow-y-auto font-mono text-xs leading-relaxed text-muted-foreground" aria-live="polite">
            {log.length ? log.map((l, i) => <li key={log.length - i}>{l}</li>) : <li>Events from the viewer appear here.</li>}
          </ol>
        </section>
      </TabsContent>
    </Tabs>
  );

  return (
    <div
      className={cn('grid min-h-0 flex-1 grid-rows-[auto_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)]', collapsed ? 'lg:grid-cols-[3rem_minmax(0,1fr)]' : 'lg:grid-cols-[25rem_minmax(0,1fr)]')}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <input ref={fileInput} type="file" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => openFile(e.target.files?.[0])} />

      {/* Narrow screens: the document first, the settings in a sheet. */}
      <div className="flex items-center gap-2 border-b px-3 py-2 lg:hidden" data-playground-bar>
        <p className="min-w-0 flex-1 truncate text-sm">
          <span className="font-medium">{pickedName(picked)}</span>
          {picked.kind === 'sample' && <span className="ml-2 font-mono text-xs text-muted-foreground">{picked.file}</span>}
        </p>
        <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
          <SheetTrigger render={<Button variant="outline" size="sm" />}>
            <Settings2 />
            Settings
          </SheetTrigger>
          <SheetContent
            side="bottom"
            // A bottom sheet on phones; from the right on tablets, where a full-width sheet would be too wide.
            className="h-[88dvh] sm:inset-x-auto sm:inset-y-0 sm:right-0 sm:h-full sm:max-h-none sm:w-[26rem] sm:rounded-none sm:border-t-0 sm:border-l sm:data-[ending-style]:translate-x-full sm:data-[ending-style]:translate-y-0 sm:data-[starting-style]:translate-x-full sm:data-[starting-style]:translate-y-0"
          >
            <SheetHeader className="pr-12">
              <SheetTitle>Settings</SheetTitle>
              <SheetDescription className="sr-only">Pick a document, change the viewer&apos;s options, try editing and citations, and copy the code.</SheetDescription>
            </SheetHeader>
            <aside aria-label="Playground controls" className="flex min-h-0 flex-1 flex-col">
              {!wide && controls}
            </aside>
          </SheetContent>
        </Sheet>
      </div>

      {/* Wide screens: a column beside the viewer, or a rail when it is hidden. */}
      {collapsed ? (
        <nav aria-label="Settings" className="hidden flex-col items-center gap-1 border-r py-2 lg:flex">
          <Button ref={showButton} variant="ghost" size="icon-sm" aria-label="Show settings" title="Show settings" onClick={() => toggleColumn(false)}>
            <PanelLeftOpen />
          </Button>
          <Separator className="my-1 data-horizontal:w-6" />
          {PANELS.map((p) => {
            const Icon = p.icon;
            return (
              <Button
                key={p.id}
                variant="ghost"
                size="icon-sm"
                className="relative"
                aria-label={`Show ${p.label}`}
                title={p.label}
                onClick={() => {
                  changePanel(p.id);
                  toggleColumn(false);
                }}
              >
                <Icon />
                {on[p.id] && <span className="absolute top-1 right-1 size-1.5 rounded-full bg-primary" aria-hidden="true" />}
              </Button>
            );
          })}
        </nav>
      ) : (
        <aside className="hidden min-h-0 flex-col border-r lg:flex" aria-label="Playground controls">
          {wide && controls}
        </aside>
      )}

      <section className="relative flex min-h-0 flex-col gap-2 p-2 sm:p-3 lg:p-5" aria-label="Viewer">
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
        <p className="hidden items-center gap-1.5 text-xs text-muted-foreground sm:pointer-fine:flex" data-drop-hint>
          <Upload className="size-3.5 shrink-0" aria-hidden="true" />
          <span>
            Drop a file to preview it, or{' '}
            <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={() => fileInput.current?.click()}>
              open one from your computer
            </button>
            . It is read in this tab and never uploaded.
          </span>
        </p>
        {dragging && (
          <div className="pointer-events-none absolute inset-2 z-10 grid place-items-center rounded-xl border-2 border-dashed border-primary bg-background/90 sm:inset-3 lg:inset-5" data-drop-overlay>
            <div className="flex flex-col items-center gap-2 px-6 text-center">
              <Upload className="size-8 text-primary" aria-hidden="true" />
              <p className="text-lg font-medium">Drop to preview</p>
              <p className="text-sm text-muted-foreground">The file is read in this tab and never uploaded.</p>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
