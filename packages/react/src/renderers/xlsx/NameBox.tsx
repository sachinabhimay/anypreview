/**
 * Excel's name box (X6): shows the active cell (or the defined name the selection matches), and goes
 * where the reader types: `B3`, `A1:C4`, `C:E`, `Sheet2!A1`, `A1,C3` or a defined name. Its list
 * offers the workbook's names. A WAI-ARIA editable combobox with a listbox popup.
 */
import { useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useI18n } from '../../messages';

export interface NameBoxProps {
  /** What it shows when the reader is not typing. */
  value: string;
  /** Defined names the list offers. */
  names: string[];
  /** Go to what was typed; returns an error message when it isn't a place in the workbook. */
  onGo: (text: string) => string | undefined;
  /** Escape: back to the grid without going anywhere. */
  onDone: () => void;
}

export function NameBox({ value, names, onGo, onDone }: NameBoxProps) {
  const { m } = useI18n();
  const id = useId();
  const listId = `${id}-names`;
  const errorId = `${id}-error`;
  const inputRef = useRef<HTMLInputElement>(null);
  // What the reader typed; undefined while it shows `value`.
  const [text, setText] = useState<string>();
  const [open, setOpen] = useState(false);
  const [activeOption, setActiveOption] = useState(-1);
  const [error, setError] = useState<string>();

  const close = () => {
    setOpen(false);
    setActiveOption(-1);
  };
  const go = (target: string) => {
    const problem = onGo(target);
    if (problem) {
      setError(problem);
      setText(target);
      close();
      // Excel keeps the text so it can be corrected.
      requestAnimationFrame(() => inputRef.current?.select());
      return;
    }
    setText(undefined);
    setError(undefined);
    close();
  };
  const openList = (index: number) => {
    if (!names.length) return;
    setOpen(true);
    setActiveOption(index);
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    // The viewer's own shortcuts must not act on keys typed here.
    e.stopPropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      go(open && activeOption >= 0 ? names[activeOption]! : (text ?? value));
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (open) close();
      else {
        setText(undefined);
        setError(undefined);
        onDone();
      }
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!names.length) return;
      e.preventDefault();
      if (!open || e.altKey) {
        if (open) close();
        else openList(e.key === 'ArrowDown' ? 0 : names.length - 1);
      } else setActiveOption((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + names.length) % names.length);
    } else if (open && (e.key === 'Home' || e.key === 'End')) {
      e.preventDefault();
      setActiveOption(e.key === 'Home' ? 0 : names.length - 1);
    }
  };

  return (
    <div className="dp-xl__namebox">
      <input
        ref={inputRef}
        className="dp-xl__ref"
        role="combobox"
        aria-label={m.nameBox}
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="none"
        aria-activedescendant={open && activeOption >= 0 ? `${listId}-${activeOption}` : undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        spellCheck={false}
        autoComplete="off"
        value={text ?? value}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => {
          setText(e.target.value);
          setError(undefined);
        }}
        onKeyDown={onKeyDown}
        onBlur={() => {
          setText(undefined);
          setError(undefined);
          close();
        }}
      />
      {names.length > 0 && (
        <button
          type="button"
          className="dp-xl__namebtn"
          tabIndex={-1}
          aria-label={m.definedNames}
          aria-expanded={open}
          aria-controls={listId}
          // Keeps focus (and the typed text) in the input.
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => {
            inputRef.current?.focus();
            if (open) close();
            else openList(-1);
          }}
        >
          <span aria-hidden>▾</span>
        </button>
      )}
      <ul id={listId} className="dp-xl__names" role="listbox" aria-label={m.definedNames} hidden={!open}>
        {names.map((name, i) => (
          <li
            key={name}
            id={`${listId}-${i}`}
            role="option"
            aria-selected={i === activeOption}
            className="dp-xl__nameopt"
            onPointerDown={(e) => e.preventDefault()}
            onPointerEnter={() => setActiveOption(i)}
            onClick={() => go(name)}
          >
            {name}
          </li>
        ))}
      </ul>
      {error && (
        <div id={errorId} className="dp-xl__nameerror" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}
