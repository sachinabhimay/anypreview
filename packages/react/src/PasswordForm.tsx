import { useEffect, useRef, useState, type FormEvent } from 'react';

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
          Incorrect password, try again.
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
          autoFocus
          autoComplete="off"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-label="Password"
          placeholder="Password"
          disabled={busy}
        />
        <button className="dp-btn dp-btn--primary" type="submit" disabled={busy}>
          {busy ? 'Opening…' : 'Open'}
        </button>
      </div>
      <span className="dp-muted">The file is decrypted on this device; the password is not sent anywhere.</span>
    </form>
  );
}
