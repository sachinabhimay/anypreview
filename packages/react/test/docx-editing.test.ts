import { describe, expect, it } from 'vitest';
import type { DocxRevision } from '@anypreview/core';
import type { DocxPart, DocxRun } from '@anypreview/core/edit';
import type { EditableEntry } from '../src/renderers/docx/editing';
import { join } from '../src/renderers/docx/useParagraphEditing';
import { withMoveHalves } from '../src/renderers/docx/useReview';

const run = (text: string) => ({ items: [{ text }] }) as unknown as DocxRun;
const entry = (at: number, part: number) => ({ key: `${at}.${part}`, at, part }) as unknown as EditableEntry;

describe('joining paragraphs', () => {
  it('moves the later paragraph to the end of the earlier one, as one step over both', () => {
    const parts: Record<number, DocxPart[]> = { 1: [{ runs: [run('a')] }], 4: [{ runs: [run('b')] }, { runs: [run('c')] }] };
    const { ops, next } = join(entry(1, 0), entry(4, 0), (at) => [...parts[at]!], () => undefined);
    expect(ops).toEqual([
      { type: 'docx.setParagraph', at: 1, parts: [{ runs: [run('a'), run('b')] }] },
      { type: 'docx.setParagraph', at: 4, parts: [{ runs: [run('c')] }] },
    ]);
    expect(next.key).toBe('1.0');
  });

  it('joins two parts of one paragraph in one list, with the open editor’s text', () => {
    const { ops } = join(entry(2, 0), entry(2, 1), () => [{ runs: [run('a')] }, { runs: [run('old')] }, { runs: [run('c')] }], (e) => (e.part === 1 ? [run('typed')] : undefined));
    expect(ops).toEqual([{ type: 'docx.setParagraph', at: 2, parts: [{ runs: [run('a'), run('typed')] }, { runs: [run('c')] }] }]);
  });
});

describe('deciding a moved change', () => {
  const rev = (kind: string, move?: string) => ({ kind, move }) as unknown as DocxRevision;
  it('takes the other half of the move with it, and nothing else', () => {
    const all = [rev('moveFrom', 'm1'), rev('ins'), rev('moveTo', 'm1'), rev('moveTo', 'm2')];
    expect(withMoveHalves([all[0]!], all)).toEqual([all[0], all[2]]);
    expect(withMoveHalves([all[1]!], all)).toEqual([all[1]]);
  });
});
