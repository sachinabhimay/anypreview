import { describe, expect, it } from 'vitest';
import { commandForKey, matches, shortcutLabel, shortcutsFor, type Command } from '../src/viewer/commands';

const key = (k: string, m: Partial<{ ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }> = {}) => ({ key: k, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...m });

describe('commands', () => {
  it('matches Ctrl or ⌘ as the modifier, letters case-insensitively', () => {
    const s = { key: 'p', mod: true };
    expect(matches(key('p', { ctrlKey: true }), s)).toBe(true);
    expect(matches(key('P', { metaKey: true }), s)).toBe(true);
    expect(matches(key('p'), s)).toBe(false);
    expect(matches(key('p', { ctrlKey: true, shiftKey: true }), s)).toBe(false);
    expect(matches(key('p', { ctrlKey: true, altKey: true }), s)).toBe(false);
  });

  it('ignores Shift only when asked', () => {
    expect(matches(key('+', { ctrlKey: true, shiftKey: true }), { key: '+', mod: true, shift: 'any' })).toBe(true);
    expect(matches(key('F3', { shiftKey: true }), { key: 'F3' })).toBe(false);
    expect(matches(key('F3', { shiftKey: true }), { key: 'F3', shift: true })).toBe(true);
  });

  it('applies overrides and turns keys off', () => {
    expect(shortcutsFor('print')).toEqual([{ key: 'p', mod: true }]);
    expect(shortcutsFor('print', { print: false })).toEqual([]);
    expect(shortcutsFor('print', { print: [{ key: 'F9' }] })).toEqual([{ key: 'F9' }]);
  });

  it('skips disabled commands and those that do not run while typing', () => {
    const run = () => {};
    const list: Command[] = [
      { id: 'nextPage', run, enabled: true, shortcuts: [{ key: 'PageDown' }] },
      { id: 'zoomIn', run, enabled: false, shortcuts: [{ key: '=', mod: true }] },
      { id: 'find', run, enabled: true, whileTyping: true, shortcuts: [{ key: 'f', mod: true }] },
    ];
    expect(commandForKey(key('PageDown'), list, false)?.id).toBe('nextPage');
    expect(commandForKey(key('PageDown'), list, true)).toBeUndefined();
    expect(commandForKey(key('=', { ctrlKey: true }), list, false)).toBeUndefined();
    expect(commandForKey(key('f', { metaKey: true }), list, true)?.id).toBe('find');
  });

  it('labels shortcuts per platform', () => {
    expect(shortcutLabel({ key: 'p', mod: true }, false)).toBe('Ctrl+P');
    expect(shortcutLabel({ key: 'z', mod: true, shift: true }, true)).toBe('⇧⌘Z');
    expect(shortcutLabel({ key: 'F3', shift: true }, false)).toBe('Shift+F3');
  });
});
