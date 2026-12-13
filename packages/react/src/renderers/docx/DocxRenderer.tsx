/** Word documents: .docx, .doc, .odt and .rtf, all read into one document model. */
import { useMemo } from 'react';
import type { DocKind } from '@anypreview/core';
import { isRtf } from '@anypreview/core/internal/rtf/signature';
import { useParsed } from '../../parse';
import type { RendererProps } from '../../types';
import { Loading, ReadFailed } from '../Message';
import { DocxView } from './DocxView';
import { applyEdits, originalsOf, useDocxDecisions, useDocxEditing, useDocxEdits } from './editing';

/** The parser for a document in the Word renderer. Between DOCX and RTF the bytes decide, whichever of the two it was named or forced to. */
const wordKind = (kind: DocKind, data: Uint8Array) => (kind === 'odt' || kind === 'doc' ? kind : isRtf(data) ? 'rtf' : 'docx');

export default function DocxRenderer({ data, detection, zoom, options, onInfo, registerNavigation, editing }: RendererProps) {
  // Editing (E4): DOCX is read with sources, so editable paragraphs know where they are in the file.
  const sources = !!editing && detection.kind === 'docx';
  const result = useParsed(wordKind(detection.kind, data), data, options, sources ? { sources } : undefined);
  const dx = useDocxEditing(data, detection.kind, editing, onInfo);
  const edits = useDocxEdits(dx?.session);
  const decisions = useDocxDecisions(dx?.session);
  const parsed = result.status === 'ready' ? result.model : undefined;
  const originals = useMemo(() => (parsed && sources ? originalsOf(parsed) : undefined), [parsed, sources]);
  const shown = useMemo(() => (parsed && originals ? applyEdits(parsed, originals, edits) : parsed), [parsed, originals, edits]);
  if (result.status === 'error') return <ReadFailed what="document" error={result.error} />;
  if (!shown) return <Loading />;
  const edit = dx && editing && originals ? { dx, edits, originals, writable: editing.mode !== 'view' } : undefined;
  return <DocxView doc={shown} decisions={decisions} zoom={zoom} onInfo={onInfo} registerNavigation={registerNavigation} edit={edit} />;
}
