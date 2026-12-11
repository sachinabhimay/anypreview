import { useEffect, useMemo, useRef, useState } from 'react';
import { decodeText } from '@anypreview/core/internal/text/decode';
import type { RendererProps } from '../types';
import { domOutline } from '../outline';
import { ensureLanguage, getHighlighter, highlightToHtml } from './highlighter';
import { createMarkdown, fenceLanguages, md, purifier } from './markdown';
import { onTabKeyDown } from '../a11y';
import { useI18n } from '../messages';
import { warn } from '../util';

export default function MarkdownRenderer({ data, detection, onInfo }: RendererProps) {
  const source = useMemo(() => decodeText(data, detection.encoding).text, [data, detection.encoding]);
  const [html, setHtml] = useState(() => purifier.sanitize(md.render(source)));
  const [view, setView] = useState<'rendered' | 'source'>('rendered');
  const { m } = useI18n();
  // Task checkboxes are labelled in the viewer's language.
  useEffect(() => {
    articleRef.current?.querySelectorAll<HTMLInputElement>('.task-list-item > input[type="checkbox"]').forEach((box) => box.setAttribute('aria-label', box.checked ? m.taskDone : m.taskNotDone));
  }, [html, view, m]);
  const articleRef = useRef<HTMLElement>(null);

  // Headings make the outline.
  useEffect(() => {
    const article = articleRef.current;
    const heads = view === 'rendered' && article ? [...article.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')] : [];
    onInfo?.({ outline: domOutline(heads, (el) => Number(el.tagName[1])) });
  }, [html, view, onInfo]);

  // Render immediately, then again with highlighted code blocks once grammars load.
  useEffect(() => {
    setHtml(purifier.sanitize(md.render(source)));
    const langs = fenceLanguages(source);
    if (!langs.length) return;
    let cancelled = false;
    (async () => {
      const hl = await getHighlighter();
      const resolved = new Map<string, string>();
      for (const l of langs) resolved.set(l, await ensureLanguage(hl, l));
      const highlighted = createMarkdown((code, info) => {
        const id = resolved.get(info.trim().split(/\s+/)[0] ?? '');
        return id && id !== 'text' ? highlightToHtml(hl, code, id) : '';
      }).render(source);
      if (!cancelled) setHtml(purifier.sanitize(highlighted));
    })().catch((err: unknown) => warn('code block highlighting failed', err));
    return () => {
      cancelled = true;
    };
  }, [source]);

  return (
    <div className="dp-markdown-wrap">
      <div className="dp-subbar">
        <div className="dp-segmented" role="tablist" aria-label={m.view}>
          {(['rendered', 'source'] as const).map((v) => (
            <button key={v} type="button" role="tab" onKeyDown={onTabKeyDown} aria-selected={view === v} tabIndex={view === v ? 0 : -1} className="dp-segmented__item" onClick={() => setView(v)}>
              {v === 'rendered' ? m.preview : m.source}
            </button>
          ))}
        </div>
      </div>
      {view === 'rendered' ? (
        <article ref={articleRef} className="dp-markdown" dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <pre className="dp-markdown-source">{source}</pre>
      )}
    </div>
  );
}
