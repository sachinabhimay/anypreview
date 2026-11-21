/**
 * Office fonts mapped to metric-compatible open fonts (Carlito, Caladea, Liberation/Croscore),
 * so documents keep their line breaks when the Microsoft fonts aren't installed.
 */
const FONT_FALLBACKS: Record<string, string> = {
  calibri: 'Carlito, "Segoe UI", system-ui, sans-serif',
  'calibri light': 'Carlito, "Segoe UI Light", system-ui, sans-serif',
  cambria: 'Caladea, Georgia, serif',
  arial: 'Arimo, "Liberation Sans", Helvetica, sans-serif',
  helvetica: 'Arimo, "Liberation Sans", Arial, sans-serif',
  'times new roman': 'Tinos, "Liberation Serif", Times, serif',
  times: '"Times New Roman", Tinos, "Liberation Serif", serif',
  'courier new': 'Cousine, "Liberation Mono", Courier, monospace',
  georgia: 'Georgia, Gelasio, serif',
  aptos: '"Aptos", "Segoe UI", system-ui, sans-serif',
  'aptos narrow': '"Aptos Narrow", "Arial Narrow", "Segoe UI", system-ui, sans-serif',
  symbol: '"Segoe UI Symbol", system-ui, sans-serif',
  wingdings: '"Segoe UI Symbol", system-ui, sans-serif',
};

export function fontFamily(name: string): string {
  return `"${name}", ${FONT_FALLBACKS[name.toLowerCase()] ?? 'system-ui, sans-serif'}`;
}

/** Word's "single" line height as a multiple of the font size, per font family. */
export function singleLineFactor(name: string | undefined): number {
  const n = (name ?? '').toLowerCase();
  if (n.startsWith('calibri')) return 1.22;
  if (n.startsWith('aptos')) return 1.2;
  if (n === 'cambria') return 1.17;
  return 1.15;
}
