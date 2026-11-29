import type { TextRun } from '@anypreview/core';
import { fontCss } from './styles';

/** Rich text: runs with their own fonts. */
export function Runs({ runs }: { runs: TextRun[] }) {
  return (
    <>
      {runs.map((r, i) => (
        <span key={i} style={r.font ? fontCss(r.font) : undefined}>
          {r.text}
        </span>
      ))}
    </>
  );
}
