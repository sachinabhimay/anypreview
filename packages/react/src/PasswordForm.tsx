import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useI18n } from './messages';

/** Password prompt shared by protected PDFs and Office files. */
export function PasswordForm({
  title,
  incorrect,
  busy,
  error,
  onSubmit,
}: {
  title: string;
  incorrect?: boolean;
  busy?: boolean;
  error?: string;
  onSubmit: (password: string) => void;
}) {
  const { m } = useI18n();
  const [value, setValue] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  // After a wrong password, select it so the next attempt replaces it.
  useEffect(() => {
    if (incorrect) inputRef.current?.select();
  }, [incorrect]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!busy) onSubmit(value);
  };
  return (
    <form className="dp-message" onSubmit={submit}>
      <strong>{title}</strong>
      {incorrect && !busy && (
        <span className="dp-text-error" role="alert">
          {m.wrongPassword}
        </span>
      )}
      {error && (
        <span className="dp-text-error" role="alert">
          {error}
        </span>
      )}
      <div className="dp-row">
        <input
          ref={inputRef}
          className="dp-input"
          type="password"
          autoFocus // NOSONAR: the only control shown for a locked file the user just opened
          autoComplete="off"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-label={m.password}
          placeholder={m.password}
          disabled={busy}
        />
        <button className="dp-btn dp-btn--primary" type="submit" disabled={busy}>
          {busy ? m.opening : m.open}
        </button>
      </div>
      <span className="dp-muted">{m.decryptedLocally}</span>
    </form>
  );
}
