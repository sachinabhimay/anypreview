import { describe, expect, it, vi } from 'vitest';
import { createEditSession, type BaseOp, type FormatDriver } from '../src/edit';

/** A list of lines; edits set one line. The file is the lines joined with "\n". */
type SetLine = BaseOp & { type: 'set'; line: number; text: string };
const driver: FormatDriver<string[], SetLine> = {
  format: 'lines',
  apply(model, op) {
    if (op.line < 0 || op.line >= model.length) throw new Error('no such line');
    const next = model.slice();
    next[op.line] = op.text;
    return { model: next, inverse: { type: 'set', line: op.line, text: model[op.line]! } };
  },
  serialize: (_original, model) => new TextEncoder().encode(model.join('\n')),
  groupKey: (op) => `line:${op.line}`,
};
const original = new TextEncoder().encode('a\nb\nc');
const text = (b: Uint8Array) => new TextDecoder().decode(b);

function session(opts: Parameters<typeof createEditSession>[3] = {}) {
  let t = 0;
  const clock = { tick: (ms: number) => (t += ms) };
  const s = createEditSession(driver, original, ['a', 'b', 'c'], { now: () => t, ...opts });
  return { s, clock };
}
const set = (line: number, text: string): SetLine => ({ type: 'set', line, text });

describe('EditSession', () => {
  it('applies edits, undoes and redoes them, and derives the unsaved state', () => {
    const { s, clock } = session();
    expect(s.getState()).toMatchObject({ dirty: false, canUndo: false, canRedo: false, revision: 0 });
    s.dispatch(set(0, 'A'));
    clock.tick(1000);
    s.dispatch(set(1, 'B'));
    expect(s.getState()).toMatchObject({ model: ['A', 'B', 'c'], dirty: true, canUndo: true, revision: 2 });
    expect(s.undo()).toBe(true);
    expect(s.getState().model).toEqual(['A', 'b', 'c']);
    expect(s.undo()).toBe(true);
    expect(s.getState()).toMatchObject({ model: ['a', 'b', 'c'], dirty: false, canUndo: false, canRedo: true });
    expect(s.undo()).toBe(false);
    s.redo();
    expect(s.getState()).toMatchObject({ model: ['A', 'b', 'c'], dirty: true });
  });

  it('groups quick edits to the same target into one undo step, but not across a save', async () => {
    const { s, clock } = session();
    s.dispatch(set(0, 'x'));
    clock.tick(100);
    s.dispatch(set(0, 'xy'));
    clock.tick(100);
    s.dispatch(set(0, 'xyz'));
    s.undo();
    expect(s.getState().model[0]).toBe('a');

    s.redo();
    await s.save();
    clock.tick(100);
    s.dispatch(set(0, 'xyz!'));
    s.undo();
    expect(s.getState()).toMatchObject({ dirty: false });
    expect(s.getState().model[0]).toBe('xyz');
  });

  it('does not group edits far apart in time, to different targets, or dispatched together', () => {
    const { s, clock } = session();
    s.dispatch(set(0, 'x'));
    clock.tick(600);
    s.dispatch(set(0, 'y'));
    s.dispatch(set(1, 'z'));
    s.undo();
    s.undo();
    expect(s.getState().model).toEqual(['x', 'b', 'c']);
    s.dispatch([set(0, '1'), set(2, '3')]);
    s.undo();
    expect(s.getState().model).toEqual(['x', 'b', 'c']);
  });

  it('returns the original bytes when nothing changed, and the edited file otherwise', async () => {
    const { s } = session();
    expect(await s.save()).toBe(original);
    s.dispatch(set(2, 'C'));
    expect(text(await s.save())).toBe('a\nb\nC');
    expect(s.getState().dirty).toBe(false);
    s.undo();
    expect(s.getState().dirty).toBe(true);
    s.redo();
    expect(s.getState().dirty).toBe(false);
  });

  it('keeps edits made while saving as unsaved', async () => {
    let release!: () => void;
    const slow: FormatDriver<string[], SetLine> = { ...driver, serialize: (o, m) => new Promise((r) => (release = () => r(driver.serialize(o, m, []) as Uint8Array))) };
    const s = createEditSession(slow, original, ['a', 'b', 'c']);
    s.dispatch(set(0, 'A'));
    const saving = s.save();
    s.dispatch(set(1, 'B'));
    release();
    expect(text(await saving)).toBe('A\nb\nc');
    expect(s.getState().dirty).toBe(true);
  });

  it('counts as saved only once persisting succeeds', async () => {
    const { s } = session();
    s.dispatch(set(0, 'A'));
    await expect(s.save(() => Promise.reject(new Error('offline')))).rejects.toThrow('offline');
    expect(s.getState().dirty).toBe(true);
    const sent: string[] = [];
    await s.save((b) => void sent.push(text(b)));
    expect(sent).toEqual(['A\nb\nc']);
    expect(s.getState().dirty).toBe(false);
  });

  it('refuses a bad edit without changing anything', () => {
    const { s } = session();
    s.dispatch(set(0, 'A'));
    expect(() => s.dispatch([set(1, 'B'), set(9, 'X')])).toThrow('no such line');
    expect(s.getState()).toMatchObject({ model: ['A', 'b', 'c'], revision: 1 });
    s.undo();
    expect(s.getState().model).toEqual(['a', 'b', 'c']);
  });

  it('keeps a limited history but still saves and exports every change', async () => {
    const { s, clock } = session({ historyLimit: 2 });
    for (const [i, t] of ['1', '2', '3'].entries()) {
      clock.tick(1000);
      s.dispatch(set(i, t));
    }
    expect(s.undo()).toBe(true);
    expect(s.undo()).toBe(true);
    expect(s.undo()).toBe(false);
    expect(s.getState().model).toEqual(['1', 'b', 'c']);
    // The dropped step is still a change: undoing everything left is not the original.
    expect(s.getState().dirty).toBe(true);
    expect(s.exportChanges().map((o) => o.text)).toEqual(['1']);
    expect(text(await s.save())).toBe('1\nb\nc');
    expect(s.getState().dirty).toBe(false);
    s.redo();
    s.undo();
    expect(s.getState().dirty).toBe(false);
  });

  it('exports changes and applies them to a fresh session (draft recovery)', () => {
    const { s, clock } = session({ author: 'Ada' });
    s.dispatch(set(0, 'A'));
    clock.tick(1000);
    s.dispatch(set(2, 'C'));
    const ops = s.exportChanges();
    expect(ops.every((o) => o.author === 'Ada' && typeof o.at === 'number')).toBe(true);
    const fresh = session().s;
    fresh.applyChanges(JSON.parse(JSON.stringify(ops)));
    expect(fresh.getState()).toMatchObject({ model: ['A', 'b', 'C'], dirty: true });
    fresh.undo();
    expect(fresh.getState().model).toEqual(['a', 'b', 'c']);
  });

  it('discards back to the original; after a save that counts as a change', async () => {
    const { s } = session();
    s.dispatch(set(0, 'A'));
    s.discard();
    expect(s.getState()).toMatchObject({ model: ['a', 'b', 'c'], dirty: false, canUndo: false });
    s.dispatch(set(0, 'A'));
    await s.save();
    s.discard();
    expect(s.getState()).toMatchObject({ model: ['a', 'b', 'c'], dirty: true });
  });

  it('notifies listeners with a new snapshot', async () => {
    const { s } = session();
    const seen: string[] = [];
    const off = s.subscribe((e) => seen.push(e.type === 'change' ? `${e.type}:${e.source}` : e.type));
    const before = s.getState();
    s.dispatch(set(0, 'A'));
    expect(s.getState()).not.toBe(before);
    s.undo();
    s.redo();
    await s.save();
    off();
    s.discard();
    expect(seen).toEqual(['change:edit', 'change:undo', 'change:redo', 'saved']);
    const listener = vi.fn();
    s.subscribe(listener);
    s.dispatch([]);
    expect(listener).not.toHaveBeenCalled();
  });
});
