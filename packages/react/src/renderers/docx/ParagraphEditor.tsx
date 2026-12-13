/**
 * The editor laid over a paragraph at its full height, with one span per run, so each run keeps its
 * formatting. On commit its content goes back into the session as the paragraph's parts, and the
 * pages reflow.
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type RefObject } from 'react';
import type { Paragraph } from '@anypreview/core';
import type { DocxRun } from '@anypreview/core/edit';
import { paragraphCss, runCss } from './blocks';
import { runStyleOf, type Originals } from './editing';
import { contentBeside, drawRuns, insertAtCaret, itemsLength, placeCaret, readRuns, selectItems, splitRuns, textAfter } from './editor-dom';

/** How the editor was left: done, split at the caret, or joined with the paragraph before / after. */
export type CommitAction = { kind: 'done' } | { kind: 'split'; left: DocxRun[]; right: DocxRun[] } | { kind: 'joinPrev' } | { kind: 'joinNext' };

export interface ParagraphEditorLabels {
  editor: string;
  formatting: string;
  bold: string;
  italic: string;
  underline: string;
}

export interface ParagraphEditorProps {
  paragraph: Paragraph;
  /** `source.start` of the paragraph (new text with no run of its own goes there). */
  at: number;
  runs: DocxRun[];
  originals: Originals;
  /** Where to draw the editor, in the pages' own (unscaled) pixels. */
  box: { top: number; left: number; width: number };
  caret?: number;
  canJoinPrev: boolean;
  canJoinNext: boolean;
  labels: ParagraphEditorLabels;
  onCommit: (runs: DocxRun[], action: CommitAction) => void;
  /** Set to a function that commits what was typed (when the editor is closed from outside). */
  flushRef?: RefObject<(() => void) | undefined>;
}

type FormatCommand = 'bold' | 'italic' | 'underline';

/** The editor laid over a paragraph: the paragraph's own look, one span per run, and a B/I/U bar. */
export function ParagraphEditor({ paragraph, at, runs, originals, box, caret, canJoinPrev, canJoinNext, labels, onCommit, flushRef }: ParagraphEditorProps) {
  const ref = useRef<HTMLDivElement>(null);
  const done = useRef(false);
  const first = runs[0] ? { at: runs[0].at, k: runs[0].k } : { at, k: -1 };
  // The content is built once; after that the browser owns it until commit.
  const [initial] = useState<DocxRun[]>(() => (runs.length ? runs : [{ at, k: -1, items: [] }]));
  const [active, setActive] = useState<Record<FormatCommand, boolean>>({ bold: false, italic: false, underline: false });

  const read = (root: Node) => readRuns(root, originals, first);
  const commit = (action: CommitAction) => {
    if (done.current || !ref.current) return;
    done.current = true;
    onCommit(read(ref.current), action);
  };
  if (flushRef) flushRef.current = () => commit({ kind: 'done' });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    placeCaret(el, caret);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Show whether the text at the caret is bold, italic or underlined.
  useEffect(() => {
    const doc = ref.current?.ownerDocument;
    if (!doc) return;
    const update = () => {
      const el = ref.current;
      const sel = doc.getSelection();
      if (!el || !sel?.rangeCount || !el.contains(sel.anchorNode)) return;
      setActive({ bold: doc.queryCommandState('bold'), italic: doc.queryCommandState('italic'), underline: doc.queryCommandState('underline') });
    };
    update();
    doc.addEventListener('selectionchange', update);
    return () => doc.removeEventListener('selectionchange', update);
  }, []);

  const format = (cmd: FormatCommand) => {
    const el = ref.current;
    if (!el) return;
    const doc = el.ownerDocument;
    el.focus({ preventScroll: true });
    const sel = doc.getSelection();
    const range = sel?.rangeCount ? sel.getRangeAt(0) : undefined;
    if (!range || range.collapsed || !el.contains(range.commonAncestorContainer)) {
      // No selection: the browser's command sets the formatting for what is typed next.
      doc.execCommand('styleWithCSS', false, 'true');
      doc.execCommand(cmd, false);
      setActive((a) => ({ ...a, [cmd]: doc.queryCommandState(cmd) }));
      return;
    }
    // A selection: switched on the runs themselves and the content drawn again, so it works the same
    // in every browser (they cannot all switch off formatting that comes from an enclosing element).
    const offsetOf = (node: Node, offset: number) => {
      const r = doc.createRange();
      r.selectNodeContents(el);
      r.setEnd(node, offset);
      return itemsLength(read(r.cloneContents()));
    };
    const start = offsetOf(range.startContainer, range.startOffset);
    const end = offsetOf(range.endContainer, range.endOffset);
    const [before, rest] = splitRuns(read(el), start);
    const [middle, after] = splitRuns(rest, end - start);
    const on = !middle.every((run) => run[cmd] ?? !!originals.style(run.at, run.k)[cmd]);
    for (const run of middle) {
      if (on === !!originals.style(run.at, run.k)[cmd]) delete run[cmd];
      else run[cmd] = on;
    }
    drawRuns(el, [...before, ...middle, ...after], originals);
    selectItems(el, start, end);
    setActive((a) => ({ ...a, [cmd]: on }));
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const el = ref.current!;
    const doc = el.ownerDocument;
    const mod = e.ctrlKey || e.metaKey;
    const sel = doc.getSelection();
    const key = e.key.toLowerCase();
    if (mod && !e.altKey && !e.shiftKey && (key === 'b' || key === 'i' || key === 'u')) {
      e.preventDefault();
      format(key === 'b' ? 'bold' : key === 'i' ? 'italic' : 'underline');
      return;
    }
    if (e.key === 'Enter' && e.shiftKey) {
      e.preventDefault();
      const br = doc.createElement('br');
      br.dataset.br = '';
      insertAtCaret(el, br);
      // At the very end a line break needs a filler after it, or the caret cannot sit on the new line.
      if (!textAfter(el, br)) {
        const filler = doc.createElement('br');
        br.after(filler);
        const r = doc.createRange();
        r.setStartBefore(filler);
        r.collapse(true);
        sel?.removeAllRanges();
        sel?.addRange(r);
      }
      return;
    }
    if (e.key === 'Enter' && !mod) {
      // Split at the caret: the text before stays, the text after becomes a new paragraph.
      e.preventDefault();
      if (!sel?.rangeCount || done.current) return;
      // Selected text goes, as in Word; then the runs are cut where the caret is.
      const r = sel.getRangeAt(0);
      if (!r.collapsed) r.deleteContents();
      const before = doc.createRange();
      before.selectNodeContents(el);
      before.setEnd(r.startContainer, r.startOffset);
      const all = read(el);
      const [left, right] = splitRuns(all, itemsLength(read(before.cloneContents())));
      // An empty new paragraph keeps the formatting at the caret.
      const tail = left[left.length - 1] ?? right[0] ?? { at: first.at, k: first.k, items: [] };
      done.current = true;
      onCommit(left, { kind: 'split', left, right: right.length ? right : [{ ...tail, items: [] }] });
      return;
    }
    if (e.key === 'Backspace' && sel?.isCollapsed && canJoinPrev && !contentBeside(el, 'before')) {
      e.preventDefault();
      commit({ kind: 'joinPrev' });
      return;
    }
    if (e.key === 'Delete' && sel?.isCollapsed && canJoinNext && !contentBeside(el, 'after')) {
      e.preventDefault();
      commit({ kind: 'joinNext' });
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      commit({ kind: 'done' });
      return;
    }
    if (e.key === 'Tab' && !mod) {
      e.preventDefault();
      const tab = doc.createElement('span');
      tab.dataset.tab = '';
      tab.contentEditable = 'false';
      tab.className = 'dp-docx__tab dp-docx__edit-tab';
      tab.textContent = '\t';
      insertAtCaret(el, tab);
      return;
    }
    // Saving while typing keeps what was typed: commit first, the viewer's save runs next.
    if (mod && key === 's') commit({ kind: 'done' });
  };

  const barButton = (cmd: FormatCommand, label: string, text: string, css: CSSProperties) => (
    <button
      type="button"
      className="dp-btn dp-docx__format"
      aria-label={label}
      aria-pressed={active[cmd]}
      title={label}
      // Pressing a button must not take the selection out of the editor.
      onMouseDown={(e) => {
        e.preventDefault();
        format(cmd);
      }}
      onClick={(e) => {
        // Keyboard activation (mouse presses were handled on mousedown).
        if (e.detail === 0) format(cmd);
      }}
    >
      <span aria-hidden style={css}>
        {text}
      </span>
    </button>
  );

  return (
    <>
      <div className="dp-docx__formatbar" role="toolbar" aria-label={labels.formatting} style={{ top: box.top, left: box.left }}>
        {barButton('bold', labels.bold, 'B', { fontWeight: 700 })}
        {barButton('italic', labels.italic, 'I', { fontStyle: 'italic', fontFamily: 'Georgia, serif' })}
        {barButton('underline', labels.underline, 'U', { textDecoration: 'underline' })}
      </div>
      <div
        ref={ref}
        className="dp-docx__p dp-docx__editor"
        role="textbox"
        aria-multiline="true"
        aria-label={labels.editor}
        tabIndex={0}
        contentEditable
        suppressContentEditableWarning
        spellCheck
        // Placed at the paragraph's own box, which already excludes its indents.
        style={{ ...paragraphCss(paragraph), margin: 0, position: 'absolute', top: box.top, left: box.left, width: box.width }}
        onKeyDown={onKeyDown}
        onBlur={(e) => {
          // Moving to the formatting bar is not leaving the editor.
          if ((e.relatedTarget as Element | null)?.closest?.('.dp-docx__formatbar')) return;
          commit({ kind: 'done' });
        }}
        onPaste={(e) => {
          // Plain text only: the run keeps its formatting.
          e.preventDefault();
          const doc = e.currentTarget.ownerDocument;
          const text = e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
          const frag = doc.createDocumentFragment();
          text.split('\n').forEach((line, i) => {
            if (i) {
              const br = doc.createElement('br');
              br.dataset.br = '';
              frag.append(br);
            }
            if (line) frag.append(line);
          });
          insertAtCaret(e.currentTarget, frag);
        }}
      >
        {paragraph.marker && (
          <span data-marker="" contentEditable={false} className="dp-docx__marker" style={{ ...runCss(paragraph.marker.style), paddingRight: paragraph.marker.suffix === 'tab' ? 4 : undefined }}>
            {paragraph.marker.text}
            {paragraph.marker.suffix === 'space' ? ' ' : paragraph.marker.suffix === 'tab' ? '\t' : null}
          </span>
        )}
        {initial.map((run, i) => (
          <span key={i} data-at={run.at} data-run={run.k} style={runCss(runStyleOf(originals, run))}>
            {run.items.map((item, j) =>
              item.t === 'text' ? (
                item.v
              ) : item.t === 'tab' ? (
                <span key={j} data-tab="" contentEditable={false} className="dp-docx__tab dp-docx__edit-tab">
                  {'\t'}
                </span>
              ) : (
                <br key={j} data-br="" />
              ),
            )}
          </span>
        ))}
      </div>
    </>
  );
}
