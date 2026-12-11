/**
 * The document area for a controller (loading and error states, the password prompt for protected
 * Office files, the renderer) and the root element's attributes.
 */
import { Component, Suspense, useCallback, useEffect, useState, type ReactNode } from 'react';
import { decryptOffice, WrongPasswordError } from '@anypreview/core/internal/office/decrypt';
import { PasswordForm } from '../PasswordForm';
import { I18nContext, useI18n } from '../messages';
import { toError } from '../util';
import type { DocViewerController } from '../controller';

class RendererBoundary extends Component<{ children: ReactNode; onError?: (e: Error) => void }, { error?: Error }> {
  static override contextType = I18nContext;
  declare context: React.ContextType<typeof I18nContext>;
  override state: { error?: Error } = {};
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override componentDidCatch(error: Error) {
    this.props.onError?.(error);
  }
  override render() {
    if (this.state.error) {
      return (
        <div className="dp-message dp-message--error" role="alert">
          <strong>{this.context.m.displayFailed}</strong>
          <span>{this.state.error.message}</span>
        </div>
      );
    }
    return this.props.children;
  }
}

/** Slots for the states before a document shows; each gets the controller. */
export interface BodySlots {
  loading?: (viewer: DocViewerController) => ReactNode;
  error?: (viewer: DocViewerController) => ReactNode;
}

/**
 * The document area for a controller: loading and error states, the password prompt for protected
 * Office files, then the renderer. Also carries the screen-reader live region.
 */
export function ViewerBody({ viewer, slots }: { viewer: DocViewerController; slots?: BodySlots }) {
  const { m, bytes } = viewer.i18n;
  const { doc, locked, Renderer, rendererProps, zoomMode, sourceKey, password, unlock, onError, bodyRef, announcement } = viewer.internal;
  let body: ReactNode;
  if (doc.status === 'loading') {
    const pct = doc.total ? Math.round((doc.loaded / doc.total) * 100) : undefined;
    body = slots?.loading?.(viewer) ?? (
      <div className="dp-message" role="status" aria-live="polite">
        <div className="dp-spinner" aria-hidden />
        <span>{pct !== undefined ? m.loadingProgress(pct) : doc.loaded ? m.loadingBytes(bytes(doc.loaded)) : m.loading}</span>
      </div>
    );
  } else if (doc.status === 'error') {
    body = slots?.error?.(viewer) ?? (
      <div className="dp-message dp-message--error" role="alert">
        <strong>{m.openFailed}</strong>
        <span>{doc.error.message}</span>
      </div>
    );
  } else if (locked) {
    body = <OfficeUnlock data={doc.bytes} password={password} onUnlocked={unlock} />;
  } else if (Renderer && rendererProps) {
    const content = <Renderer {...rendererProps} />;
    const cssZoom = typeof viewer.zoom === 'number' ? viewer.zoom : 1;
    body = (
      <RendererBoundary key={String(sourceKey)} onError={onError}>
        <Suspense
          fallback={
            <div className="dp-message" role="status">
              <div className="dp-spinner" aria-hidden />
              <span>{m.preparing}</span>
            </div>
          }
        >
          {zoomMode === 'css' ? (
            // The wrapper fills the view (at any zoom), so views with their own scroll box (tables) keep it.
            <div className="dp-css-zoom" style={{ zoom: cssZoom, height: `${100 / cssZoom}%` }}>
              {content}
            </div>
          ) : (
            content
          )}
        </Suspense>
      </RendererBoundary>
    );
  }
  return (
    <>
      <div
        ref={bodyRef}
        className="dp-body"
        tabIndex={0} // NOSONAR: a scrollable region must be focusable so keyboard users can scroll it
        role="document"
        aria-label={m.documentContent}
        dir="ltr"
        onClick={viewer.internal.onBodyClick}
      >
        {body}
      </div>
      <div className="dp-sr" role="status" aria-live="polite">
        {announcement}
      </div>
      {/* Citations (CIT-21): "Citation 2 of 5", its label and quote. Polite, apart from page announcements. */}
      <div className="dp-sr" aria-live="polite" aria-atomic="true" data-citations-status="">
        {viewer.internal.citationAnnouncement}
      </div>
    </>
  );
}

/** Root element attributes shared by every viewer layout (theme, direction, label, shortcuts). */
export function rootProps(viewer: DocViewerController, className?: string) {
  const { m } = viewer.i18n;
  return {
    ref: viewer.internal.rootRef,
    className: ['dp-root', className].filter(Boolean).join(' '),
    'data-theme': viewer.theme,
    dir: viewer.i18n.dir,
    lang: viewer.i18n.locale,
    role: 'region' as const,
    'aria-label': viewer.fileName ? m.viewerFor(viewer.fileName) : m.viewer,
    onKeyDown: viewer.onKeyDown,
  };
}

/** Excel's default password: files saved "encrypted" without a user password open with it. */
const DEFAULT_PASSWORD = 'VelvetSweatshop'; // NOSONAR: public default from MS-OFFCRYPTO, not a secret

/** Unlocks a protected Office file: tries the host's password and Excel's default, then asks. */
function OfficeUnlock({ data, password, onUnlocked }: { data: Uint8Array; password?: string; onUnlocked: (plain: Uint8Array) => void }) {
  const { m } = useI18n();
  const [phase, setPhase] = useState<'auto' | 'ask' | 'busy'>('auto');
  const [incorrect, setIncorrect] = useState(false);
  const [error, setError] = useState<string>();

  const attempt = useCallback(
    async (pw: string): Promise<'ok' | 'wrong' | 'failed'> => {
      try {
        onUnlocked(await decryptOffice(data, pw));
        return 'ok';
      } catch (err) {
        if (err instanceof WrongPasswordError) return 'wrong';
        setError(toError(err).message);
        return 'failed';
      }
    },
    [data, onUnlocked],
  );

  useEffect(() => {
    let alive = true;
    void (async () => {
      for (const pw of [password, DEFAULT_PASSWORD]) {
        if (pw === undefined || !alive) continue;
        const result = await attempt(pw);
        if (result === 'ok') return;
        if (result === 'failed') break;
      }
      if (alive) {
        setIncorrect(password !== undefined);
        setPhase('ask');
      }
    })();
    return () => {
      alive = false;
    };
  }, [attempt, password]);

  if (phase === 'auto') {
    return (
      <div className="dp-message" role="status">
        <div className="dp-spinner" aria-hidden />
        <span>{m.unlocking}</span>
      </div>
    );
  }
  return (
    <PasswordForm
      title={m.protectedFile}
      incorrect={incorrect}
      busy={phase === 'busy'}
      error={error}
      onSubmit={async (pw) => {
        setPhase('busy');
        setError(undefined);
        const result = await attempt(pw);
        if (result !== 'ok') {
          setIncorrect(result === 'wrong');
          setPhase('ask');
        }
      }}
    />
  );
}
