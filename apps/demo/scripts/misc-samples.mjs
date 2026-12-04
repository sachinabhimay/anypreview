// Builders for the notebook, archive and email samples (also used as parser test fixtures).
import { strToU8, zipSync } from 'fflate';

const b64 = (bytes) => Buffer.from(bytes).toString('base64');
const lines = (s) => s.split(/(?<=\n)/);

/** A Jupyter notebook with markdown, code, and every common output type. */
export function buildNotebook({ png }) {
  const nb = {
    nbformat: 4,
    nbformat_minor: 5,
    metadata: { kernelspec: { name: 'python3', display_name: 'Python 3', language: 'python' }, language_info: { name: 'python' } },
    cells: [
      { cell_type: 'markdown', id: 'intro', metadata: {}, source: lines('# Sales analysis\n\nA short notebook for the **AnyPreview** demo: markdown, code, tables, a chart, and an error.\n\n- Outputs are shown as saved; nothing runs.\n- HTML outputs are sanitised.') },
      { cell_type: 'code', id: 'load', metadata: {}, execution_count: 1, source: lines("import pandas as pd\n\nsales = pd.read_csv('sales.csv')\nprint(f'{len(sales)} rows loaded')"), outputs: [{ output_type: 'stream', name: 'stdout', text: ['6 rows loaded\n'] }] },
      {
        cell_type: 'code', id: 'table', metadata: {}, execution_count: 2, source: ['sales.groupby("region").sum()'],
        outputs: [{
          output_type: 'execute_result', execution_count: 2, metadata: {},
          data: {
            'text/plain': lines('        revenue  units\nregion\nEast    42000    310\nNorth   38500    280\nWest    27100    195'),
            'text/html': lines('<table class="dataframe" border="1"><thead><tr><th></th><th>revenue</th><th>units</th></tr><tr><th>region</th><th></th><th></th></tr></thead><tbody><tr><th>East</th><td>42000</td><td>310</td></tr><tr><th>North</th><td>38500</td><td>280</td></tr><tr><th>West</th><td>27100</td><td>195</td></tr></tbody></table><script>alert("scripts never run")</script>'),
          },
        }],
      },
      { cell_type: 'markdown', id: 'chart-md', metadata: {}, source: lines('## Revenue by month\n\nThe chart below is a saved `image/png` output.') },
      {
        cell_type: 'code', id: 'chart', metadata: {}, execution_count: 3, source: lines("ax = sales.plot.bar(x='month', y='revenue')\nax.set_title('Revenue')"),
        outputs: [
          { output_type: 'execute_result', execution_count: 3, metadata: {}, data: { 'text/plain': ["Text(0.5, 1.0, 'Revenue')"] } },
          { output_type: 'display_data', metadata: {}, data: { 'image/png': b64(png), 'text/plain': ['<Figure size 640x320 with 1 Axes>'] } },
        ],
      },
      {
        cell_type: 'code', id: 'error', metadata: {}, execution_count: 4, source: ["sales['profit'].mean()"],
        outputs: [
          { output_type: 'stream', name: 'stderr', text: ['/tmp/ipykernel_1234/1.py:1: FutureWarning: example warning on stderr\n'] }, // NOSONAR: sample output text, not a path
          {
            output_type: 'error', ename: 'KeyError', evalue: "'profit'",
            traceback: [
              '\u001b[0;31m---------------------------------------------------------------------------\u001b[0m',
              '\u001b[0;31mKeyError\u001b[0m                                  Traceback (most recent call last)',
              "Cell \u001b[0;32mIn[4], line 1\u001b[0m\n\u001b[0;32m----> 1\u001b[0m \u001b[43msales\u001b[49m\u001b[43m[\u001b[49m\u001b[38;5;124m'profit'\u001b[39m\u001b[43m]\u001b[49m",
              "\u001b[0;31mKeyError\u001b[0m: 'profit'",
            ],
          },
        ],
      },
      { cell_type: 'raw', id: 'raw', metadata: {}, source: ['Raw cells are shown as plain text.'] },
      { cell_type: 'code', id: 'empty', metadata: {}, execution_count: null, source: [], outputs: [] },
    ],
  };
  return JSON.stringify(nb, null, 1);
}

/** A ZIP of other samples, with a nested folder. */
export function buildArchive(files) {
  return zipSync(
    Object.fromEntries(Object.entries(files).map(([name, data]) => [name, typeof data === 'string' ? strToU8(data) : data])),
    // ZIP stores local wall-clock time.
    { level: 6, mtime: new Date(2026, 10, 20, 9, 30) },
  );
}

/** A MIME email: HTML + text alternatives, an inline image (cid:), and two attachments. */
export function buildEml({ png, csv }) {
  const wrap = (s) => s.replace(/.{76}/g, '$&\r\n');
  const B = 'mixed-0001';
  const R = 'related-0002';
  const A = 'alt-0003';
  return [
    'From: =?UTF-8?Q?Ren=C3=A9e_Analyst?= <renee@example.com>',
    'To: Sam Reviewer <sam@example.com>, team@example.com',
    'Cc: Dana <dana@example.com>',
    'Subject: =?UTF-8?B?UTIgcmVzdWx0cyDinJMgcmVhZHkgZm9yIHJldmlldw==?=',
    'Date: Fri, 20 Nov 2026 09:30:00 +0000',
    'Message-ID: <sample-0001@example.com>',
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${B}"`,
    '',
    'This is a multi-part message in MIME format.',
    `--${B}`,
    `Content-Type: multipart/related; boundary="${R}"`,
    '',
    `--${R}`,
    `Content-Type: multipart/alternative; boundary="${A}"`,
    '',
    `--${A}`,
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    'Hi Sam,',
    '',
    'The Q2 numbers are in: revenue is up 12% =E2=80=94 see the attached CSV.',
    '',
    'Ren=C3=A9e',
    `--${A}`,
    'Content-Type: text/html; charset=utf-8',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    '<html><body style=3D"font-family: Arial, sans-serif">',
    '<p>Hi Sam,</p>',
    '<p>The <b>Q2 numbers</b> are in: revenue is up <span style=3D"color:#107c41">12%</sp=',
    'an> =E2=80=94 see the attached CSV.</p>',
    '<p><img src=3D"cid:chart@example.com" alt=3D"Revenue chart" width=3D"360"></p>',
    '<p><img src=3D"https://tracker.example.com/pixel.gif" width=3D"1" height=3D"1" alt=3D""></p>',
    '<p>Ren=C3=A9e</p>',
    '</body></html>',
    `--${A}--`,
    `--${R}`,
    'Content-Type: image/png; name="chart.png"',
    'Content-Transfer-Encoding: base64',
    'Content-ID: <chart@example.com>',
    'Content-Disposition: inline; filename="chart.png"',
    '',
    wrap(b64(png)),
    `--${R}--`,
    `--${B}`,
    'Content-Type: text/csv; charset=utf-8; name="q2-sales.csv"',
    'Content-Transfer-Encoding: base64',
    "Content-Disposition: attachment; filename*=UTF-8''q2-sales%E2%80%93final.csv",
    '',
    wrap(b64(Buffer.from(csv))),
    `--${B}`,
    'Content-Type: text/plain; charset=utf-8; name="notes.txt"',
    'Content-Disposition: attachment; filename="notes.txt"',
    '',
    'Plain-text attachment without transfer encoding.',
    `--${B}--`,
    '',
  ].join('\r\n');
}
