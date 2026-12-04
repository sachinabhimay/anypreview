import { describe, expect, it } from 'vitest';
import { DRAFT_SCHEMA, draftKey, memoryDraftStore, usableDraft, type Draft } from '../src/edit';

const draft = (over: Partial<Draft> = {}): Draft => ({ schema: DRAFT_SCHEMA, fingerprint: 'abc', format: 'csv', ops: [{ type: 'csv.setCells' }], savedAt: 1, expiresAt: 10_000, ...over });

describe('drafts', () => {
  it('memory store keeps copies, deletes and clears', async () => {
    const store = memoryDraftStore();
    const d = draft();
    await store.put('k', d);
    d.ops.push({ type: 'changed later' });
    expect((await store.get('k'))!.ops).toHaveLength(1);
    await store.delete('k');
    expect(await store.get('k')).toBeUndefined();
    await store.put('a', draft());
    await store.clear?.();
    expect(store.size()).toBe(0);
  });

  it('offers a draft only for the same file, format and schema, with changes, before it expires', () => {
    expect(usableDraft(draft(), 'abc', 'csv', 5)).toBe(true);
    expect(usableDraft(draft(), 'other', 'csv', 5)).toBe(false);
    expect(usableDraft(draft(), 'abc', 'pdf', 5)).toBe(false);
    expect(usableDraft(draft({ schema: 0 }), 'abc', 'csv', 5)).toBe(false);
    expect(usableDraft(draft({ ops: [] }), 'abc', 'csv', 5)).toBe(false);
    expect(usableDraft(draft(), 'abc', 'csv', 20_000)).toBe(false);
    expect(usableDraft({ nonsense: true }, 'abc', 'csv', 5)).toBe(false);
    expect(usableDraft(undefined, 'abc', 'csv', 5)).toBe(false);
  });

  it('keys drafts by document id and fingerprint', () => {
    expect(draftKey('invoice-7', 'f00')).toBe('invoice-7#f00');
  });
});
