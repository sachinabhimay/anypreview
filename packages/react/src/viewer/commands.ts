/**
 * Commands: everything the viewer can be asked to do from a key or a button, with its shortcuts.
 * The keyboard handler, the toolbar and apps all go through this one list, so shortcuts can be
 * shown, rebound or turned off in one place (and editing can add its own without clashes).
 */

export type CommandId =
  | 'print'
  | 'find'
  | 'findNext'
  | 'findPrevious'
  | 'nextPage'
  | 'previousPage'
  | 'firstPage'
  | 'lastPage'
  | 'zoomIn'
  | 'zoomOut'
  | 'zoomReset'
  | 'undo'
  | 'redo'
  | 'save'
  | 'nextCitation'
  | 'previousCitation';

/** A key combination. `mod` is Ctrl, or ⌘ on Apple devices (either is accepted). */
export interface Shortcut {
  /** `KeyboardEvent.key`, case-insensitive for letters: `"p"`, `"F3"`, `"PageDown"`, `"="`. */
  key: string;
  mod?: boolean;
  /** `true` or `false` must match; `"any"` ignores Shift (for keys like `+` that need it). */
  shift?: boolean | 'any';
  alt?: boolean;
}

export interface Command {
  id: CommandId;
  run: () => void;
  /** The command can run now (the document supports it). */
  enabled: boolean;
  /** Its shortcuts, after the app's overrides. */
  shortcuts: Shortcut[];
  /** Also runs while focus is in a text field (search box, page box). */
  whileTyping?: boolean;
}

/** Shortcut overrides: new key combinations for a command, or `false` to turn its keys off. */
export type ShortcutOverrides = Partial<Record<CommandId, Shortcut[] | false>>;

export const DEFAULT_SHORTCUTS: Record<CommandId, Shortcut[]> = {
  print: [{ key: 'p', mod: true }],
  find: [{ key: 'f', mod: true, shift: 'any' }],
  findNext: [{ key: 'F3' }],
  findPrevious: [{ key: 'F3', shift: true }],
  nextPage: [{ key: 'PageDown' }],
  previousPage: [{ key: 'PageUp' }],
  firstPage: [{ key: 'Home' }],
  lastPage: [{ key: 'End' }],
  zoomIn: [
    { key: '=', mod: true, shift: 'any' },
    { key: '+', mod: true, shift: 'any' },
  ],
  zoomOut: [{ key: '-', mod: true }],
  zoomReset: [{ key: '0', mod: true }],
  undo: [{ key: 'z', mod: true }],
  // Both conventions: Ctrl+Y (Microsoft) and Ctrl/⌘+Shift+Z (Google, Apple).
  redo: [
    { key: 'y', mod: true },
    { key: 'z', mod: true, shift: true },
  ],
  save: [{ key: 's', mod: true }],
  // Unmodified brackets: free in every browser and screen reader's browse keys, and not text-field keys.
  nextCitation: [{ key: ']' }],
  previousCitation: [{ key: '[' }],
};

export function shortcutsFor(id: CommandId, overrides?: ShortcutOverrides): Shortcut[] {
  const o = overrides?.[id];
  return o === false ? [] : (o ?? DEFAULT_SHORTCUTS[id]);
}

interface KeyLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

export function matches(e: KeyLike, s: Shortcut): boolean {
  if (e.key.toLowerCase() !== s.key.toLowerCase()) return false;
  if (!!s.mod !== (e.ctrlKey || e.metaKey)) return false;
  if (!!s.alt !== e.altKey) return false;
  return s.shift === 'any' || !!s.shift === e.shiftKey;
}

/** The first enabled command with a shortcut for this key, honouring text fields. */
export function commandForKey(e: KeyLike, commands: readonly Command[], typing: boolean): Command | undefined {
  return commands.find((c) => c.enabled && (c.whileTyping || !typing) && c.shortcuts.some((s) => matches(e, s)));
}

const isApple = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** "Ctrl+P" or "⌘P", for tooltips. */
export function shortcutLabel(s: Shortcut, apple = isApple()): string {
  const key = s.key.length === 1 ? s.key.toUpperCase() : s.key;
  if (apple) return `${s.alt ? '⌥' : ''}${s.shift === true ? '⇧' : ''}${s.mod ? '⌘' : ''}${key}`;
  return [s.mod && 'Ctrl', s.alt && 'Alt', s.shift === true && 'Shift', key].filter(Boolean).join('+');
}
