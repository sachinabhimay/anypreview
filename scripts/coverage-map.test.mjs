import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkDoc, classify } from './coverage-map.mjs';
import { intersect } from './e2e-coverage.mjs';

const tests = [
  { kind: 'e2e', file: 'tests/visual/print.spec.ts', title: 'PDF: every page at its own size, rendered for print', tags: [] },
  { kind: 'unit', file: 'packages/core/test/csv.test.ts', title: 'parseCsv > reads quoted newlines', tags: [] },
];

test('classify tags formats and features from the file name and title', () => {
  const t = classify(tests[0]);
  assert.ok(t.formats.includes('pdf'));
  assert.ok(t.features.includes('print'));
  assert.ok(classify(tests[1]).formats.includes('excel'));
});

test('checkDoc accepts links to real tests and reports the rest', () => {
  const doc = [
    '[print.spec.ts › every page at its own size](../../tests/visual/print.spec.ts)',
    '[csv.test.ts › parseCsv > reads quoted](../../packages/core/test/csv.test.ts)',
    '[print.spec.ts › a title that is not there](../../tests/visual/print.spec.ts)',
    '[nope.spec.ts › anything](../../tests/visual/nope.spec.ts)',
    '[print.spec.ts › every page](../../tests/visual/other.spec.ts)',
  ].join('\n');
  const { count, problems } = checkDoc(tests, doc);
  assert.equal(count, 5);
  assert.deepEqual(problems, [
    'print.spec.ts: no test title contains "a title that is not there"',
    'no test file nope.spec.ts',
    'print.spec.ts: link points at ../../tests/visual/other.spec.ts',
  ]);
});

test('intersect keeps only the bytes no test ran', () => {
  assert.deepEqual(intersect([[0, 10], [20, 30]], [[5, 25]]), [[5, 10], [20, 25]]);
  assert.deepEqual(intersect([[0, 10]], []), []);
});
