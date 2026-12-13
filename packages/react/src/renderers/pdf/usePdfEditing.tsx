import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { useI18n } from '../../messages';
import type { EditTool, RendererProps } from '../../types';
import { warn } from '../../util';
import type { PdfEditing, PdfTool } from './editing';
import type { PdfEditors } from './editors';
import { SignatureDialog, type SignatureResult } from './SignatureDialog';

/** Tools offered in Editing mode. Image and Signature ask for their picture, then place it. */
const PDF_TOOL_LIST: EditTool[] = ['select', 'highlight', 'freeText', 'ink', 'stamp', 'signature'];
/** Images pdf.js can put in a stamp annotation. */
const IMAGE_TYPES = 'image/png,image/jpeg,image/webp,image/gif,image/bmp,image/svg+xml';

interface Options extends Pick<RendererProps, 'editing' | 'onInfo'> {
  doc: PDFDocumentProxy;
  data: Uint8Array;
  /** The file is read in pieces from a URL. */
  remote: boolean;
  rootRef: RefObject<HTMLDivElement | null>;
}

interface PdfEditingState {
  /** The annotation editors, while editing. */
  editors: PdfEditors | undefined;
  /** Changes when form values changed underneath the fields (undo, redo). */
  formsVersion: number;
  /** The file chooser and signature dialog, to draw with the pages. */
  dialogs: ReactNode;
}

/** Editing a PDF: the session, the active tool, and placing images and signatures. */
export function usePdfEditing({ doc, data, remote, rootRef, editing, onInfo }: Options): PdfEditingState {
  const { m } = useI18n();
  // Editing (E1a forms, E1b annotations): loaded only when editing is on. Every PDF can then be
  // annotated, and form fields are fillable in every mode, as in Acrobat and Preview. PDFs read in
  // pieces from a URL are not editable (the original bytes are not all here).
  const [pdfEditing, setPdfEditing] = useState<PdfEditing>();
  const [formsVersion, setFormsVersion] = useState(0);
  const [tool, setToolState] = useState<EditTool>('select');
  const editingOn = !!editing && !remote;
  useEffect(() => {
    const root = rootRef.current;
    const scroller = root?.closest<HTMLElement>('.dp-body');
    if (!editingOn || !root || !scroller) return;
    let alive = true;
    let made: PdfEditing | undefined;
    import('./editing')
      .then(({ createPdfEditing }) => {
        if (!alive) return;
        made = createPdfEditing(doc, data, root, scroller, () => setFormsVersion((v) => v + 1));
        setPdfEditing(made);
      })
      .catch((err: unknown) => warn('PDF editing could not start', err));
    return () => {
      alive = false;
      made?.destroy();
      setPdfEditing(undefined);
      setToolState('select');
    };
  }, [doc, data, editingOn, rootRef]);
  const writable = !!editing && editing.mode !== 'view';
  // Image and Signature first ask for the picture (a file, or the signature dialog), then place it
  // on the page in view as a stamp annotation; it stays selected to move, resize or delete.
  const [signing, setSigning] = useState(false);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const setTool = useCallback(
    (next: EditTool) => {
      if (!pdfEditing) return;
      setToolState(next);
      setSigning(next === 'signature');
      if (next === 'signature') return;
      if (next === 'stamp') imageInputRef.current?.click();
      else void pdfEditing.editors.setTool(next as PdfTool);
    },
    [pdfEditing],
  );
  const placeSignature = useCallback(
    (s: SignatureResult) => {
      setSigning(false);
      void pdfEditing?.editors.placeImage(s.file, { tool: 'signature', altText: s.description, aspect: s.aspect });
    },
    [pdfEditing],
  );
  // Closing the file chooser without a file goes back to selecting.
  useEffect(() => {
    const input = imageInputRef.current;
    if (!input) return;
    const cancel = () => setTool('select');
    input.addEventListener('cancel', cancel);
    return () => input.removeEventListener('cancel', cancel);
  }, [setTool]);
  // Leaving Editing mode goes back to selecting.
  useEffect(() => {
    if (!writable && tool !== 'select') setTool('select');
  }, [writable]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!pdfEditing) return;
    onInfo?.({ editor: { session: pdfEditing.session, modes: ['view', 'edit'], tools: PDF_TOOL_LIST, tool, setTool } });
  }, [pdfEditing, tool, setTool, onInfo]);
  useEffect(() => () => onInfo?.({ editor: undefined }), [pdfEditing, onInfo]);

  const dialogs = (
    <>
      {pdfEditing && (
        <input
          ref={imageInputRef}
          type="file"
          accept={IMAGE_TYPES}
          hidden
          aria-label={m.toolStamp}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = ''; // choosing the same file again still places it
            if (file) void pdfEditing.editors.placeImage(file);
            else setTool('select');
          }}
        />
      )}
      {pdfEditing && signing && (
        <SignatureDialog
          onDone={placeSignature}
          onCancel={() => {
            setSigning(false);
            setTool('select');
          }}
        />
      )}
    </>
  );
  return { editors: pdfEditing?.editors, formsVersion, dialogs };
}
