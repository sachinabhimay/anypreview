// A minimal editable renderer on the public editing API, used by the browser tests: a plain-text
// file as one text field per line. It shows what a format's renderer does when editing is on:
// create the session from its model, report it as `editor`, draw the session's model, and
// dispatch operations.
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { createEditSession, type BaseOp, type EditSession, type FormatDriver } from '@anypreview/core/edit';
import type { RendererDefinition, RendererProps } from '@anypreview/react';

type SetLine = BaseOp & { type: 'lines.set'; line: number; text: string };

const linesDriver: FormatDriver<string[], SetLine> = {
  format: 'lines',
  apply(model, op) {
    if (op.line < 0 || op.line >= model.length) throw new Error(`No line ${op.line + 1}`);
    const next = model.slice();
    next[op.line] = op.text;
    return { model: next, inverse: { type: 'lines.set', line: op.line, text: model[op.line]! } };
  },
  serialize: (_original, model) => new TextEncoder().encode(model.join('\n')),
  groupKey: (op) => `line:${op.line}`,
};

function LinesEditor({ data, editing, onInfo }: RendererProps) {
  const lines = useMemo(() => new TextDecoder().decode(data).split('\n'), [data]);
  // One session per document while editing is on.
  const session = useMemo(
    () => (editing ? (createEditSession(linesDriver, data, lines, editing.sessionOptions) as EditSession<string[], SetLine>) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, lines, !!editing, editing?.sessionOptions],
  );
  useEffect(() => {
    onInfo?.({ editor: session ? { session: session as unknown as EditSession<unknown, BaseOp> } : undefined });
    return () => onInfo?.({ editor: undefined });
  }, [session, onInfo]);
  const state = useSyncExternalStore(
    (cb) => session?.subscribe(cb) ?? (() => {}),
    () => session?.getState(),
  );
  const shown = state?.model ?? lines;
  const writable = !!editing && editing.mode !== 'view';
  return (
    <ol className="lines-editor" style={{ fontFamily: 'monospace', padding: '12px 12px 12px 48px', margin: 0 }}>
      {shown.map((text, i) => (
        <li key={i}>
          {writable ? (
            <input aria-label={`Line ${i + 1}`} value={text} style={{ width: '100%', font: 'inherit' }} onChange={(e) => session!.dispatch({ type: 'lines.set', line: i, text: e.target.value })} />
          ) : (
            <span>{text}</span>
          )}
        </li>
      ))}
    </ol>
  );
}

export const linesRenderer: RendererDefinition = {
  id: 'lines-editor',
  kinds: ['text'],
  test: (d) => d.ext === 'txt',
  priority: 2,
  load: async () => ({ default: LinesEditor }),
  zoom: 'none',
  search: false,
};
