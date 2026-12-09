/**
 * Citations inside an email's attachments (C6): `{ type: 'attachment', attachment, target }`. The
 * email resolves the inner target from the attachment's text; the result keeps the status and says
 * where in the attachment it is (`location`), but has no offsets, page or box in the email itself.
 * A chunk of its own, loaded by documents that cite an attachment.
 */
import type { CitationAttachments } from './hosts';
import type { AttachmentTarget, Citation, CitationResult } from './types';

/** The attachment a target names: by name (case-insensitive) or 0-based place. */
export function attachmentIndex(names: readonly string[], which: unknown): number {
  if (typeof which === 'number') return Number.isInteger(which) && which >= 0 && which < names.length ? which : -1;
  if (typeof which !== 'string') return -1;
  const want = which.toLowerCase();
  return names.findIndex((n) => n.toLowerCase() === want);
}

export async function resolveAttachment(c: Citation, t: AttachmentTarget, host: CitationAttachments | undefined): Promise<CitationResult> {
  const id = c.id;
  if (!host) return { id, status: 'unsupported', reason: 'target' };
  if (!t.target || typeof t.target !== 'object' || (t.target as { type?: string }).type === 'attachment') return { id, status: 'not-found', reason: 'invalid' };
  const index = attachmentIndex(host.names, t.attachment);
  if (index < 0) return { id, status: 'not-found', reason: 'out-of-range' };
  const name = host.names[index]!;
  const inner = await host.resolve(index, { id, target: t.target });
  const { status, reason, alsoOn, distance, via, page, location } = inner;
  return {
    id,
    status,
    ...(reason ? { reason } : {}),
    ...(alsoOn ? { alsoOn } : {}),
    ...(distance !== undefined ? { distance } : {}),
    ...(via ? { via } : {}),
    location: { kind: 'attachment', name, ...(page !== undefined ? { page } : {}), ...(location ? { location } : {}) },
  };
}
