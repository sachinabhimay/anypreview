/**
 * A tab that is copied with the text but takes no space on screen, so pasted lists read
 * "1.<tab>Item" as they do when copied from Word or PowerPoint.
 */
export function CopyTab() {
  return <span className="dp-copytab">{'\t'}</span>;
}
