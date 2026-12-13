// What a renderer shows in place of its document: working on it, or why it cannot.
import type { ReactNode } from 'react';
import { useI18n, type Messages } from '../messages';

/** A spinner with what is going on ("Reading the file…" unless said otherwise). */
export function Loading({ children, className, live }: { children?: ReactNode; className?: string; live?: 'polite' }) {
  const { m } = useI18n();
  return (
    <div className={className ? `dp-message ${className}` : 'dp-message'} role="status" aria-live={live}>
      <div className="dp-spinner" aria-hidden />
      <span>{children ?? m.reading}</span>
    </div>
  );
}

/** A failure: what went wrong, then the reason. */
export function Failed({ title, reason }: { title: ReactNode; reason: ReactNode }) {
  return (
    <div className="dp-message dp-message--error" role="alert">
      <strong>{title}</strong>
      <span>{reason}</span>
    </div>
  );
}

/** A file its parser could not read. */
export function ReadFailed({ what, error }: { what: Parameters<Messages['readFailed']>[0]; error: Error | string }) {
  const { m } = useI18n();
  return <Failed title={m.readFailed(what)} reason={typeof error === 'string' ? error : error.message} />;
}
