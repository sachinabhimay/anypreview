import { useCallback, useEffect, useRef, useState } from 'react';
import { detect, loadSource, type DetectionResult, type DocKind, type DocSource } from '@openpreview/core';

export interface UseDocumentOptions {
  /** Helps detection when the source has no name (Blob, ArrayBuffer). */
  fileName?: string;
  mimeType?: string;
  /** Skip detection and force a document kind. */
  type?: DocKind;
  /** Refuse files bigger than this (bytes). */
  maxBytes?: number;
  onLoad?: (info: { detection: DetectionResult; byteLength: number; fileName?: string }) => void;
  onError?: (error: Error) => void;
}

/** A document being loaded, loaded and detected, or failed. */
export type DocumentState =
  | { status: 'loading'; loaded: number; total?: number }
  | {
      status: 'ready';
      bytes: Uint8Array;
      detection: DetectionResult;
      fileName?: string;
      /** The encrypted original when the file was unlocked with a password (used for download). */
      original?: Uint8Array;
    }
  | { status: 'error'; error: Error };

export interface UseDocumentResult {
  state: DocumentState;
  /** Replace the bytes with a decrypted copy, keeping the original for download. */
  unlock: (plain: Uint8Array) => void;
  /** Changes whenever a different source starts loading. */
  sourceKey: unknown;
}

function keyOf(source: DocSource): unknown {
  if (typeof source === 'string') return source;
  if (source instanceof URL) return source.href;
  return source;
}

/**
 * Load and detect a document: URL (with headers), File, Blob, ArrayBuffer or bytes. The bottom
 * building block of the viewer, usable on its own (e.g. to show what a file is before previewing).
 */
export function useDocument(source: DocSource, options: UseDocumentOptions = {}): UseDocumentResult {
  const { fileName, mimeType, type, maxBytes } = options;
  const [state, setState] = useState<DocumentState>({ status: 'loading', loaded: 0 });
  const callbacks = useRef(options);
  callbacks.current = options;
  const key = keyOf(source);

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: 'loading', loaded: 0 });
    (async () => {
      const file = await loadSource(source, {
        signal: controller.signal,
        maxBytes,
        onProgress: (loaded, total) => {
          if (!controller.signal.aborted) setState({ status: 'loading', loaded, total });
        },
      });
      const name = fileName ?? file.fileName;
      const detection = detect({ bytes: file.bytes, fileName: name, mimeType: mimeType ?? file.mimeType, override: type });
      if (controller.signal.aborted) return;
      setState({ status: 'ready', bytes: file.bytes, detection, fileName: name });
      callbacks.current.onLoad?.({ detection, byteLength: file.bytes.length, fileName: name });
    })().catch((err: unknown) => {
      if (controller.signal.aborted) return;
      const error = err instanceof Error ? err : new Error(String(err));
      setState({ status: 'error', error });
      callbacks.current.onError?.(error);
    });
    return () => controller.abort();
    // `source` is tracked through `key`, so equal URL strings don't refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, fileName, mimeType, type, maxBytes]);

  const unlock = useCallback(
    (plain: Uint8Array) =>
      setState((s) => {
        if (s.status !== 'ready') return s;
        const detection = detect({ bytes: plain, fileName: s.fileName });
        return { status: 'ready', bytes: plain, detection, fileName: s.fileName, original: s.bytes };
      }),
    [],
  );

  return { state, unlock, sourceKey: key };
}
