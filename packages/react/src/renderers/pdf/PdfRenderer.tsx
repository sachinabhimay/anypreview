/** PDF files, with pdf.js: opening the file, whole or in pieces, and asking for its password. */
import { useEffect, useState } from 'react';
import { getDocument, PasswordResponses, type PDFDocumentProxy } from 'pdfjs-dist';
import { useI18n } from '../../messages';
import { PasswordForm } from '../../PasswordForm';
import type { RendererProps } from '../../types';
import { toError } from '../../util';
import { Loading, ReadFailed } from '../Message';
import { PdfDocumentView } from './PdfDocumentView';
import { RemoteRangeTransport } from './remote';
import { assetUrls, getWorker } from './worker';

interface PasswordRequest {
  submit: (password: string) => void;
  incorrect: boolean;
}

/** Remote PDFs are read in chunks of this size (pdf.js's default). */
const RANGE_CHUNK = 64 * 1024;

export default function PdfRenderer({ data, remote, zoom, rotation, options, onInfo, registerNavigation, editing }: RendererProps) {
  const [doc, setDoc] = useState<PDFDocumentProxy>();
  const [error, setError] = useState<Error>();
  const [passwordRequest, setPasswordRequest] = useState<PasswordRequest>();
  const { m } = useI18n();
  const assetsUrl = options.pdf?.assetsUrl;

  useEffect(() => {
    setDoc(undefined);
    setError(undefined);
    const common = { worker: getWorker(options.pdf), password: options.password, ...assetUrls(assetsUrl) };
    // pdf.js transfers the buffer to its worker; copy so the caller's bytes stay usable (e.g. for download).
    // A remote file is read in pieces: pdf.js asks for byte ranges as pages need them, starting
    // from the bytes already fetched, with no background download of the rest.
    const task = remote
      ? getDocument({
          ...common,
          range: new RemoteRangeTransport(remote, data.slice()),
          rangeChunkSize: RANGE_CHUNK,
          disableStream: true,
          disableAutoFetch: true,
        })
      : getDocument({ ...common, data: data.slice() });
    let active = true;
    task.onPassword = (submit: (pw: string) => void, reason: number) => {
      if (active) setPasswordRequest({ submit, incorrect: reason === PasswordResponses.INCORRECT_PASSWORD });
    };
    task.promise.then(
      (d) => {
        if (!active) return;
        setPasswordRequest(undefined);
        setDoc(d);
      },
      (err: unknown) => {
        // A destroyed task rejects with "Loading aborted"; that is expected after cleanup.
        if (active) setError(toError(err));
      },
    );
    return () => {
      active = false;
      void task.destroy();
    };
    // options.pdf.createWorker is only read once per page load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, remote, assetsUrl]);

  if (passwordRequest && !doc) return <PasswordForm title={m.pdfProtected} incorrect={passwordRequest.incorrect} onSubmit={passwordRequest.submit} />;
  if (error) return <ReadFailed what="pdf" error={error} />;
  if (!doc) return <Loading>{m.openingPdf}</Loading>;
  return <PdfDocumentView doc={doc} data={data} remote={!!remote} zoom={zoom} rotation={rotation} onInfo={onInfo} registerNavigation={registerNavigation} editing={editing} />;
}
