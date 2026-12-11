/**
 * What every editable renderer that keeps its edits in an `EditSession` does: load the editing
 * code only when editing is on, open the file with it, report the session to the controller, and
 * re-render on every change.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { BaseOp, EditSession } from '@anypreview/core/edit';
import type { RendererEditing, RendererProps } from '../types';
import { warn } from '../util';

type EditModule = typeof import('@anypreview/core/edit');

/**
 * Open `data` for editing with `open` while `enabled` and editing is on. `open` should be a stable
 * (module-level) function: it runs again only when the data or the session options change.
 */
export function useEditingSession<T extends { session: object }>(
  enabled: boolean,
  data: Uint8Array,
  editing: RendererEditing | undefined,
  onInfo: RendererProps['onInfo'],
  open: (edit: EditModule, data: Uint8Array, options: RendererEditing['sessionOptions']) => T,
): T | undefined {
  const [state, setState] = useState<T>();
  const options = editing?.sessionOptions;
  useEffect(() => {
    if (!options || !enabled) return;
    let alive = true;
    // oxlint-disable-next-line no-restricted-imports -- loaded on demand, so it stays out of base
    import('@anypreview/core/edit')
      .then((edit) => {
        if (alive) setState(open(edit, data, options));
      })
      .catch((err: unknown) => warn('this file cannot be edited', err));
    return () => {
      alive = false;
      setState(undefined);
    };
  }, [data, enabled, options, open]);
  useEffect(() => {
    if (!state) return;
    onInfo?.({ editor: { session: state.session as unknown as EditSession<unknown, BaseOp> } });
    return () => onInfo?.({ editor: undefined });
  }, [state, onInfo]);
  return state;
}

const noSubscribe = () => () => {};

/** A session's model, re-rendering on every change; `empty` while there is no session. */
export function useSessionModel<M>(session: Pick<EditSession<M, BaseOp>, 'subscribe' | 'getState'> | undefined, empty: M): M {
  return useSyncExternalStore(session?.subscribe ?? noSubscribe, () => (session ? session.getState().model : empty));
}
