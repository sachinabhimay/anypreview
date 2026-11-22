import MarkdownIt, { type MarkdownIt as MarkdownItInstance, type StateCore } from 'markdown-it';
import DOMPurify from 'dompurify';

/** Shared Markdown rendering and HTML sanitising (Markdown files, notebook cells, email). */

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
      // Labelled so screen readers say what the box means, not just "checkbox".
      box.content = match[1] === ' ' ? '<input type="checkbox" disabled aria-label="Task, not done"> ' : '<input type="checkbox" disabled checked aria-label="Task, done"> ';
      inline.children!.unshift(box);
      tokens[i - 2]!.attrJoin('class', 'task-list-item');
    }
  });
}

// Raw HTML in Markdown is disabled; everything is still sanitized as defence in depth.
export function createMarkdown(highlight?: (code: string, info: string) => string): MarkdownItInstance {
  const md = new MarkdownIt({ html: false, linkify: true, typographer: true, highlight });
  md.use(taskLists);
  return md;
}

export const md = createMarkdown();

export const purifier = DOMPurify(window);
purifier.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A' && node.getAttribute('href')) {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer nofollow');
  }
});

export function fenceLanguages(src: string): string[] {
  const langs = new Set<string>();
  for (const t of md.parse(src, {})) {
    if (t.type === 'fence' && t.info) langs.add(t.info.trim().split(/\s+/)[0]!);
  }
  return [...langs];
}

/**
 * Sanitise HTML from a document for inline display: no scripts, no <style>/<link> (they would
 * restyle the page), no forms.
 */
export function sanitizeFragment(html: string): string {
  return purifier.sanitize(html, { FORBID_TAGS: ['style', 'link', 'form', 'input', 'button', 'textarea', 'select'] });
}
