import { useEffect, useMemo, useRef, useState } from 'react';
import MarkdownIt, { type MarkdownIt as MarkdownItInstance, type StateCore } from 'markdown-it';
import DOMPurify from 'dompurify';
import { decodeText } from '@doc-preview/core';
import type { RendererProps } from '../types';
import { domOutline } from '../outline';
import { ensureLanguage, getHighlighter, highlightToHtml } from './highlighter';

/** GitHub-style task lists: `- [ ] todo` / `- [x] done` become disabled checkboxes. */
function taskLists(md: MarkdownItInstance) {
  md.core.ruler.after('inline', 'dp-task-lists', (state: StateCore) => {
    const tokens = state.tokens;
    for (let i = 2; i < tokens.length; i++) {
      const inline = tokens[i]!;
      if (inline.type !== 'inline' || tokens[i - 1]!.type !== 'paragraph_open' || tokens[i - 2]!.type !== 'list_item_open') continue;
      const match = /^\[([ xX])\]\s+/.exec(inline.content);
      const first = inline.children?.[0];
      if (!match || !first || first.type !== 'text') continue;
      first.content = first.content.slice(match[0].length);
      const box = new state.Token('html_inline', '', 0);
      box.content = `<input type="checkbox" disabled${match[1] === ' ' ? '' : ' checked'}> `;
      inline.children!.unshift(box);
      tokens[i - 2]!.attrJoin('class', 'task-list-item');
    }
  });
}

// Raw HTML in Markdown is disabled; everything is still sanitized as defence in depth.
function createMarkdown(highlight?: (code: string, info: string) => string): MarkdownItInstance {
  const md = new MarkdownIt({ html: false, linkify: true, typographer: true, highlight });
  md.use(taskLists);
  return md;
}

const md = createMarkdown();

const purifier = DOMPurify(window);
purifier.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A' && node.getAttribute('href')) {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer nofollow');
  }
});

function fenceLanguages(src: string): string[] {
  const langs = new Set<string>();
  for (const t of md.parse(src, {})) {
    if (t.type === 'fence' && t.info) langs.add(t.info.trim().split(/\s+/)[0]!);
  }
  return [...langs];
}

export default function MarkdownRenderer({ data, detection, onInfo }: RendererProps) {
  const source = useMemo(() => decodeText(data, detection.encoding).text, [data, detection.encoding]);
  const [html, setHtml] = useState(() => purifier.sanitize(md.render(source)));
  const [view, setView] = useState<'rendered' | 'source'>('rendered');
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
    })().catch((err: unknown) => console.warn('[doc-preview] code block highlighting failed', err));
    return () => {
      cancelled = true;
    };
  }, [source]);

  return (
    <div className="dp-markdown-wrap">
      <div className="dp-subbar">
        <div className="dp-segmented" role="tablist">
          {(['rendered', 'source'] as const).map((v) => (
            <button key={v} type="button" role="tab" aria-selected={view === v} className="dp-segmented__item" onClick={() => setView(v)}>
              {v === 'rendered' ? 'Preview' : 'Source'}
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
