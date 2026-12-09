'use client';
import { Play } from 'lucide-react';
import { useEffect, useId, useState, type FormEvent } from 'react';
import type { Citation, CitationResult } from '@anypreview/react';
import type { AdapterResult } from '@anypreview/react/citations';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { CITATION_EXAMPLES, PROVIDER_EXAMPLES, parseCitations, type ProviderId } from '@/lib/citation-examples';
import { SAMPLES } from '@/lib/samples';

export type CiteTab = 'examples' | 'json' | 'provider';

/** Turns pasted provider output into citations with the matching adapter, loaded on demand. */
export async function runAdapter(provider: ProviderId, payload: unknown): Promise<AdapterResult> {
  const a = await import('@anypreview/react/citations');
  const p = payload as Record<string, unknown>;
  switch (provider) {
    case 'claude':
      return a.fromClaude(payload, { documentIndex: 0 });
    case 'openai':
      return a.fromOpenAI(payload);
    case 'gemini':
      return a.fromGemini(payload);
    case 'azure':
      return a.fromAzureLayout(p?.paragraphs ?? payload, { pages: Array.isArray(p?.pages) ? p.pages : undefined });
    case 'textract':
      return a.fromTextract(payload, { types: ['LINE'] });
  }
}

const SKIP_TEXT: Record<string, string> = {
  'other-document': 'cites another document',
  'unknown-source': 'points at a source the response does not contain',
  'no-text': 'has no text to quote',
  'unsupported-type': 'a kind the viewer does not show',
  'bad-value': 'missing or bad numbers',
};

const label = (file: string) => SAMPLES.find((s) => s.file === file)?.label ?? file;
const pretty = (v: unknown) => JSON.stringify(v, null, 2);

/** "4 found, 1 approximate": the statuses the viewer reported. */
function summary(results: CitationResult[] | undefined, count: number): string {
  if (!count) return 'No citations.';
  if (!results) return 'Looking for the citations…';
  const n = new Map<string, number>();
  for (const r of results) n.set(r.status, (n.get(r.status) ?? 0) + 1);
  return [...n].map(([s, k]) => `${k} ${s.replace('-', ' ')}`).join(', ');
}

export function CitationsControls({
  file,
  tab,
  onTab,
  provider,
  onProvider,
  citations,
  results,
  adapterResult,
  onApply,
  onRun,
  onPickSample,
}: {
  /** The open sample, if a sample is open. */
  file: string | undefined;
  tab: CiteTab;
  onTab: (tab: CiteTab) => void;
  provider: ProviderId;
  onProvider: (p: ProviderId) => void;
  citations: Citation[];
  results: CitationResult[] | undefined;
  adapterResult: AdapterResult | undefined;
  onApply: (list: Citation[]) => void;
  onRun: (provider: ProviderId, payload: unknown) => void;
  onPickSample: (file: string) => void;
}) {
  const ids = useId();
  const example = PROVIDER_EXAMPLES.find((p) => p.id === provider)!;
  const [json, setJson] = useState(() => pretty(citations));
  const [jsonError, setJsonError] = useState<string>();
  const [payload, setPayload] = useState(() => pretty(example.payload));
  const [payloadError, setPayloadError] = useState<string>();

  // Another sample, or the examples tab: the editor starts from the citations shown.
  useEffect(() => {
    if (tab !== 'json') return;
    setJson(pretty(citations));
    setJsonError(undefined);
    // Only when the document or the tab changes, not on each applied edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file, tab]);
  useEffect(() => {
    setPayload(pretty(PROVIDER_EXAMPLES.find((p) => p.id === provider)!.payload));
    setPayloadError(undefined);
  }, [provider]);

  const apply = (e: FormEvent) => {
    e.preventDefault();
    const r = parseCitations(json);
    setJsonError(r.error);
    if (r.citations) onApply(r.citations);
  };
  const run = (e: FormEvent) => {
    e.preventDefault();
    try {
      const value = JSON.parse(payload) as unknown;
      setPayloadError(undefined);
      onRun(provider, value);
    } catch (err) {
      setPayloadError(`Not valid JSON: ${(err as Error).message}`);
    }
  };

  const withExamples = Object.keys(CITATION_EXAMPLES);
  const kinds = file ? [...new Set((CITATION_EXAMPLES[file] ?? []).map((c) => c.target.type))] : [];

  return (
    <div className="flex flex-col gap-3">
      <Tabs value={tab} onValueChange={(v) => onTab(v as CiteTab)}>
        <TabsList className="w-full" aria-label="Where the citations come from">
          <TabsTrigger value="examples">Examples</TabsTrigger>
          <TabsTrigger value="json">JSON</TabsTrigger>
          <TabsTrigger value="provider">Provider</TabsTrigger>
        </TabsList>

        <TabsContent value="examples" className="flex flex-col gap-2 pt-1">
          {kinds.length ? (
            <p className="text-xs leading-relaxed text-muted-foreground">
              {CITATION_EXAMPLES[file!]!.length} example citations for this file: {kinds.join(', ')}. The viewer&apos;s side panel lists them with their status; click one to go to it, or press <kbd>]</kbd> and <kbd>[</kbd> in the document.
            </p>
          ) : (
            <p className="text-xs leading-relaxed text-muted-foreground">No examples for this file. Paste your own in JSON, or open one with examples.</p>
          )}
          <p className="text-xs leading-relaxed text-muted-foreground">
            Examples for{' '}
            {withExamples.map((f, i) => (
              <span key={f}>
                {i > 0 && (i === withExamples.length - 1 ? ' and ' : ', ')}
                <button type="button" aria-current={f === file || undefined} className="underline underline-offset-2 hover:text-foreground aria-[current]:font-medium aria-[current]:text-foreground" onClick={() => onPickSample(f)}>
                  {label(f)}
                </button>
              </span>
            ))}
            .
          </p>
        </TabsContent>

        <TabsContent value="json" className="pt-1">
          <form className="flex flex-col gap-2" onSubmit={apply}>
            <Label htmlFor={`${ids}-json`} className="font-normal text-foreground/90">
              Citations (JSON)
            </Label>
            <Textarea
              id={`${ids}-json`}
              value={json}
              onChange={(e) => setJson(e.target.value)}
              spellCheck={false}
              rows={12}
              className="field-sizing-fixed h-60 font-mono text-xs md:text-xs"
              aria-invalid={!!jsonError || undefined}
              aria-describedby={jsonError ? `${ids}-json-error` : undefined}
            />
            {jsonError && (
              <p id={`${ids}-json-error`} role="alert" className="text-xs text-destructive">
                {jsonError}
              </p>
            )}
            <Button type="submit" size="sm" className="self-start">
              Apply
            </Button>
          </form>
        </TabsContent>

        <TabsContent value="provider" className="pt-1">
          <form className="flex flex-col gap-2" onSubmit={run}>
            <Select value={provider} onValueChange={(v) => v && onProvider(v as ProviderId)}>
              <SelectTrigger className="w-full" aria-label="Provider">
                <SelectValue>{(v: string) => PROVIDER_EXAMPLES.find((p) => p.id === v)?.name ?? v}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {PROVIDER_EXAMPLES.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {example.hint} The example cites{' '}
              {file === example.sample ? (
                label(example.sample)
              ) : (
                <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={() => onPickSample(example.sample)}>
                  {label(example.sample)}
                </button>
              )}
              .
            </p>
            <code className="rounded bg-muted px-1.5 py-1 font-mono text-[11px] break-all">{example.call}</code>
            <Label htmlFor={`${ids}-payload`} className="font-normal text-foreground/90">
              {example.name} output (JSON)
            </Label>
            <Textarea
              id={`${ids}-payload`}
              value={payload}
              onChange={(e) => setPayload(e.target.value)}
              spellCheck={false}
              rows={12}
              className="field-sizing-fixed h-60 font-mono text-xs md:text-xs"
              aria-invalid={!!payloadError || undefined}
              aria-describedby={payloadError ? `${ids}-payload-error` : undefined}
            />
            {payloadError && (
              <p id={`${ids}-payload-error`} role="alert" className="text-xs text-destructive">
                {payloadError}
              </p>
            )}
            <Button type="submit" size="sm" className="self-start">
              <Play />
              Run adapter
            </Button>
            {adapterResult && (
              <div className="flex flex-col gap-1 text-xs" data-adapter-result>
                <p>
                  {adapterResult.citations.length} citation{adapterResult.citations.length === 1 ? '' : 's'}, {adapterResult.skipped.length} skipped
                </p>
                {adapterResult.skipped.length > 0 && (
                  <ul className="list-disc pl-4 text-muted-foreground" aria-label="Skipped items">
                    {adapterResult.skipped.map((s, i) => (
                      <li key={i}>
                        <code className="font-mono">{s.reason}</code>: {SKIP_TEXT[s.reason] ?? s.reason}
                        {s.detail ? ` (${s.detail})` : ''}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </form>
        </TabsContent>
      </Tabs>
      <p className="text-xs text-muted-foreground" aria-live="polite" data-citations-summary>
        {summary(results, citations.length)}
      </p>
    </div>
  );
}
