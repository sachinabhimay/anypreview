// The benchmark cases: one file per format and size, and what "first content" means for each format.
//
// `ready` is the body of a function run in the page after every frame; it returns true once the
// first real content (not a spinner, toolbar or placeholder) is on screen.

const text = (sel) => `return [...document.querySelectorAll(${JSON.stringify(sel)})].some((e) => e.textContent.trim().length > 0);`;

const FORMATS = {
  pdf: {
    label: 'PDF',
    builder: 'pdf',
    ext: 'pdf',
    ready: `return [...document.querySelectorAll('.dp-pdf__page canvas')].some((c) => c.width > 0);`,
    sizes: { small: [5, '5 pages'], medium: [100, '100 pages'], large: [1000, '1,000 pages'] },
  },
  docx: {
    label: 'Word',
    builder: 'docx',
    ext: 'docx',
    ready: text('.dp-docx__page'),
    sizes: { small: [3, '3 pages'], medium: [50, '43 pages'], large: [400, '343 pages'] },
  },
  pptx: {
    label: 'PowerPoint',
    builder: 'pptx',
    ext: 'pptx',
    ready: text('.dp-slide'),
    sizes: { small: [5, '5 slides'], medium: [50, '50 slides'], large: [300, '300 slides'] },
  },
  xlsx: {
    label: 'Excel',
    builder: 'xlsx',
    ext: 'xlsx',
    ready: text('.dp-xl__grid td'),
    sizes: { small: [1_000, '1,000 rows'], medium: [20_000, '20,000 rows'], large: [200_000, '200,000 rows'] },
  },
  csv: {
    label: 'CSV',
    builder: 'csv',
    ext: 'csv',
    ready: text('.dp-table td'),
    sizes: { small: [1_000, '1,000 rows'], medium: [100_000, '100,000 rows'], large: [1_000_000, '1,000,000 rows'] },
  },
  log: {
    label: 'Text / log',
    builder: 'log',
    ext: 'log',
    ready: text('.dp-code__body'),
    sizes: { small: [1_000, '1,000 lines'], medium: [100_000, '100,000 lines'], large: [1_000_000, '1,000,000 lines'] },
  },
  png: {
    label: 'Image (PNG)',
    builder: 'png',
    ext: 'png',
    ready: `return [...document.querySelectorAll('.dp-image img')].some((i) => i.complete && i.naturalWidth > 0);`,
    sizes: { small: [[800, 600], '800 × 600'], medium: [[4000, 3000], '4000 × 3000'], large: [[8000, 6000], '8000 × 6000'] },
  },
};

export const SIZES = ['small', 'medium', 'large'];

export const CASES = Object.entries(FORMATS).flatMap(([format, f]) =>
  SIZES.map((size) => {
    const [param, description] = f.sizes[size];
    return { id: `${format}-${size}`, format, label: f.label, size, description, file: `${format}-${size}.${f.ext}`, builder: f.builder, param, ready: f.ready };
  }),
);
