import type { DetectInput, DetectionResult, DocKind } from '../types';
import { EXTENSIONS, infoForFileName, infoForMime } from './extensions';
import { matchMagic } from './signatures';
import { inspectZip } from './zip';
import { inspectCfb } from './cfb';
import { classifyText } from './text';
import { decodeText, looksBinary } from '../text/decode';

/** Kinds whose content is text, where the extension may refine a content guess. */
const TEXT_KINDS = new Set<DocKind>(['csv', 'tsv', 'html', 'markdown', 'json', 'xml', 'text', 'code', 'svg', 'rtf', 'notebook', 'email']);
const OOXML_KINDS = new Set<DocKind>(['docx', 'xlsx', 'pptx']);

function defaultsFor(kind: DocKind): { mime: string; ext: string } {
  for (const [ext, info] of Object.entries(EXTENSIONS)) if (info.kind === kind) return { mime: info.mime, ext };
  if (kind === 'text') return { mime: 'text/plain', ext: 'txt' };
  return { mime: 'application/octet-stream', ext: 'bin' };
}

/**
 * Identify a document. Signals are applied strongest first:
 * caller override → magic bytes / container structure → specific MIME → extension → content heuristics.
 */
export function detect(input: DetectInput): DetectionResult {
  const { bytes, fileName, mimeType, override } = input;
  const byName = infoForFileName(fileName);
  const byMime = infoForMime(mimeType);

  if (override) {
    const base = byName?.kind === override ? byName : { ...defaultsFor(override), language: undefined };
    return { kind: override, mime: base.mime, ext: base.ext, language: base.language, source: 'override', confidence: 'certain' };
  }

  const magic = matchMagic(bytes);
  if (magic?.container === 'zip') {
    const hit = inspectZip(bytes);
    return {
      kind: hit.kind,
      mime: hit.mime,
      ext: hit.ext,
      macroEnabled: hit.macroEnabled,
      source: 'container',
      confidence: hit.notes ? 'high' : 'certain',
      notes: hit.notes,
    };
  }
  if (magic?.container === 'cfb') {
    const hit = inspectCfb(bytes);
    if (hit.encrypted && hit.kind === 'unknown') {
      const inner = byName && OOXML_KINDS.has(byName.kind) ? byName : undefined;
      return {
        kind: inner?.kind ?? 'unknown',
        mime: inner?.mime ?? hit.mime,
        ext: inner?.ext ?? hit.ext,
        encrypted: true,
        source: 'container',
        confidence: inner ? 'high' : 'low',
        notes: hit.notes,
      };
    }
    return {
      kind: hit.kind,
      mime: hit.mime,
      ext: hit.ext,
      source: 'container',
      confidence: 'certain',
      ...(hit.encrypted && { encrypted: true }),
      ...(hit.unsupportedVersion && { unsupportedVersion: hit.unsupportedVersion }),
      notes: hit.notes,
    };
  }
  if (magic) return { kind: magic.kind, mime: magic.mime, ext: magic.ext, source: 'magic', confidence: 'certain' };

  // No binary signature: either text, or a binary format we have no signature for.
  if (looksBinary(bytes)) {
    const hint = byMime ?? byName;
    if (hint && !TEXT_KINDS.has(hint.kind)) {
      return { kind: hint.kind, mime: hint.mime, ext: hint.ext, source: byMime ? 'mime' : 'extension', confidence: 'low', notes: ['No signature matched; trusting the hint'] };
    }
    return { kind: 'unknown', mime: 'application/octet-stream', ext: byName?.ext ?? 'bin', source: 'content', confidence: 'low' };
  }

  const sample = bytes.length > 1024 * 1024 ? bytes.subarray(0, 1024 * 1024) : bytes;
  const { text, encoding } = decodeText(sample);
  const content = classifyText(text);

  // A generic text/plain MIME is weaker than a specific extension such as .md or .ts.
  const mimeHint = byMime && byMime.kind !== 'text' && TEXT_KINDS.has(byMime.kind) ? byMime : undefined;
  const nameHint = byName && TEXT_KINDS.has(byName.kind) ? byName : undefined;
  const hint = mimeHint ?? nameHint;
  if (hint) {
    return {
      kind: hint.kind,
      mime: hint.mime,
      ext: hint.ext,
      language: hint.language,
      encoding,
      source: mimeHint ? 'mime' : 'extension',
      confidence: 'high',
      notes: content.kind !== hint.kind ? [`Content looks like ${content.kind}`] : undefined,
    };
  }

  const defaults = defaultsFor(content.kind);
  return {
    kind: content.kind,
    mime: defaults.mime,
    ext: defaults.ext,
    language: content.language,
    encoding,
    source: 'content',
    confidence: content.confidence,
  };
}

export { matchMagic } from './signatures';
export { inspectZip } from './zip';
export { inspectCfb, readCfbDirectory } from './cfb';
export { classifyText } from './text';
export { infoForFileName, infoForMime, extensionOf, EXTENSIONS } from './extensions';
