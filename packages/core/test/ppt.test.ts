import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { zlibSync } from 'fflate';
import { extractText, parsePpt, PptUnsupportedError, type GroupElement, type PictureElement, type ShapeElement, type TableElement } from '../src';
import { childrenOf, Cursor, recordAt } from '../src/ppt/records';
import { readStyleRuns, buildParagraphs, readMasterStyle, TextType, type TextEnv } from '../src/ppt/text';
import { colorRef, flag, readProps } from '../src/ppt/escher';
import { decodeBlip } from '../src/ppt/parse';
import {
  anchor,
  cfbFile,
  cfBoldSize,
  cfColor,
  cfNone,
  childAnchor,
  clientTextbox,
  container,
  currentUser,
  documentStream,
  drawing,
  fopt,
  fsp,
  group,
  masterStyle,
  outlineRef,
  pfBulletAlign,
  pfNone,
  placeholder,
  rec,
  scheme,
  shape,
  slideAtom,
  slidePersist,
  slideShowInfo,
  styleRuns,
  textBytes,
  textChars,
  textHeader,
  u16,
  u32,
  utf16,
} from './ppt-builder';

const MASTER_ID = 0x80000000;
const SCHEME = ['#ffffff', '#000000', '#808080', '#1f3864', '#4472c4', '#ed7d31', '#0563c1', '#954f72'];

/** Persist ids: 1 document, 2 master, 3+ slides, 20+ notes. */
interface SlideSpec {
  title?: string;
  /** Extra shapes on the slide. */
  shapes?: Uint8Array[];
  hidden?: boolean;
  notes?: string;
  background?: Uint8Array[];
  flags?: number;
}

function documentContainer(slides: SlideSpec[], extra: Uint8Array[] = []): Uint8Array {
  const fonts = container(0x07d5, [rec(0x0fb7, [...utf16('Arial'), ...new Array(64 - 10).fill(0), 0, 0, 0, 0]), rec(0x0fb7, [...utf16('Georgia'), ...new Array(64 - 14).fill(0), 0, 0, 0, 0])]);
  const slideList = container(
    0x0ff0,
    slides.flatMap((s, i) => [slidePersist(3 + i, 256 + i), ...(s.title !== undefined ? [textHeader(TextType.title), textChars(s.title)] : [])]),
    0,
  );
  const masterList = container(0x0ff0, [slidePersist(2, MASTER_ID)], 1);
  const notesList = container(
    0x0ff0,
    slides.flatMap((s, i) => (s.notes ? [slidePersist(20 + i, 512 + i), textHeader(TextType.notes), textChars(s.notes)] : [])),
    2,
  );
  return container(0x03e8, [
    rec(0x03e9, [...u32(5760), ...u32(4320), ...u32(4320), ...u32(5760), ...u32(1), ...u32(2), ...u32(0), ...u32(0), ...u16(1), ...u16(0), 0, 0, 0, 0]),
    container(0x03f2, [fonts]),
    masterList,
    slideList,
    notesList,
    ...extra,
  ]);
}

function master(): Uint8Array {
  return container(0x03f8, [
    slideAtom(0, 0),
    scheme(SCHEME),
    masterStyle(TextType.title, pfBulletAlign(false, 1), cfBoldSize(true, 44)),
    masterStyle(TextType.body, pfBulletAlign(true, 0), cfBoldSize(false, 28)),
    drawing(
      [
        // A red bar on every slide, and the title placeholder (a template, not drawn).
        shape([fsp(1, 1025), fopt([[0x0181, 0x0000ff]]), anchor(0, 0, 5760, 100)]),
        shape([
          fsp(1, 1026),
          fopt([
            [0x01bf, 0x100000],
            [0x01ff, 0x80000],
          ]),
          anchor(288, 288, 5472, 1000),
          placeholder(1),
        ]),
      ],
      [fopt([[0x0181, 0x08000000 | 0]])],
    ),
  ]);
}

function slide(s: SlideSpec): Uint8Array {
  const title = s.title !== undefined ? [shape([fsp(1, 2049), anchor(288, 288, 5472, 1000), placeholder(13), clientTextbox([outlineRef(0)])])] : [];
  return container(0x03ee, [slideAtom(MASTER_ID, s.flags ?? 0x7), ...(s.hidden ? [slideShowInfo(true)] : []), drawing([...title, ...(s.shapes ?? [])], s.background)]);
}

/** A notes page; its text is in the notes slide list, reached through the placeholder's OutlineTextRefAtom. */
function notes(slideId: number): Uint8Array {
  return container(0x03f0, [rec(0x03f1, [...u32(slideId), ...u16(0), 0, 0]), drawing([shape([fsp(1, 3000), anchor(0, 0, 4000, 4000), placeholder(12), clientTextbox([outlineRef(0)])])])]);
}

function presentation(slides: SlideSpec[], opts: { pictures?: Uint8Array; extraDoc?: Uint8Array[]; currentUserToken?: number } = {}): Uint8Array {
  const objects: Record<number, Uint8Array> = { 1: documentContainer(slides, opts.extraDoc), 2: master() };
  slides.forEach((s, i) => {
    objects[3 + i] = slide(s);
    if (s.notes) objects[20 + i] = notes(256 + i);
  });
  const { stream, lastEdit } = documentStream([{ objects, docPersistId: 1 }]);
  return cfbFile({ 'Current User': currentUser(lastEdit, opts.currentUserToken), 'PowerPoint Document': stream, ...(opts.pictures ? { Pictures: opts.pictures } : {}) });
}

const text = (el: { text?: { paragraphs: Array<{ runs: Array<{ text: string }> }> } }) => el.text?.paragraphs.map((p) => p.runs.map((r) => r.text).join('')).join('\n');

describe('records', () => {
  it('reads headers and cuts a record that claims more than its parent holds', () => {
    const data = rec(0x1234, [1, 2, 3], 5).slice();
    const r = recordAt(data, 0)!;
    expect(r).toMatchObject({ type: 0x1234, instance: 5, version: 0, start: 8, end: 11 });
    data[4] = 0xff; // length 255
    expect(recordAt(data, 0)!.end).toBe(data.length);
    expect(recordAt(data, 5)).toBeUndefined();
  });

  it('walks a container without looping and reads past the end as zero', () => {
    const c = container(0x0001, [rec(2, [1]), rec(3, []), rec(4, [9, 9, 9, 9])]);
    const kids = childrenOf(recordAt(c, 0)!);
    expect(kids.map((k) => k.type)).toEqual([2, 3, 4]);
    const cur = Cursor.of(kids[0]!);
    expect([cur.u8(), cur.u32(), cur.left]).toEqual([1, 0, 0]);
  });
});

describe('text', () => {
  const env: TextEnv = {
    scheme: SCHEME,
    fonts: ['Arial', 'Georgia'],
    masterStyles: new Map([
      [TextType.title, readMasterStyle(recordAt(masterStyle(TextType.title, pfBulletAlign(false, 1), cfBoldSize(true, 44)), 0)!)],
      [TextType.body, readMasterStyle(recordAt(masterStyle(TextType.body, pfBulletAlign(true, 0), cfBoldSize(false, 28)), 0)!)],
    ]),
    defaultPara: {},
    defaultChar: { size: 18 },
    slideNumber: 1,
  };

  it('splits paragraphs and runs, and takes what a run does not set from the master', () => {
    const t = 'Hello world\rSecond\vline';
    const runs = readStyleRuns(
      recordAt(
        styleRuns(
          [
            [12, 0, pfNone()],
            [12, 1, pfBulletAlign(false, 2)],
          ],
          [
            [6, cfNone()],
            [6, cfColor(255, 0, 0)],
            [12, cfBoldSize(true, 20)],
          ],
        ),
        0,
      ),
      t.length,
    );
    const paras = buildParagraphs(t, runs, TextType.body, env);
    expect(paras).toHaveLength(2);
    expect(paras[0]!.runs.map((r) => [r.text, r.size, r.color, r.bold])).toEqual([
      ['Hello ', 28, undefined, undefined],
      ['world', 28, '#ff0000', undefined],
    ]);
    // Bullets come from the body style; the second paragraph turns them off and aligns right.
    expect(paras[0]!.bullet?.text).toBe('•');
    expect(paras[1]).toMatchObject({ align: 'right', level: 1, bullet: undefined });
    expect(paras[1]!.runs.map((r) => (r.isBreak ? '\n' : r.text))).toEqual(['Second', '\n', 'line']);
    expect(paras[1]!.runs[0]).toMatchObject({ bold: true, size: 20 });
  });

  it('uses the centre title style on top of the title style', () => {
    const p = buildParagraphs('T', { paras: [], chars: [] }, TextType.centerTitle, env)[0]!;
    expect(p).toMatchObject({ align: 'center' });
    expect(p.runs[0]).toMatchObject({ size: 44, bold: true });
  });

  it('decodes 8-bit text atoms as Latin-1', () => {
    const file = presentation([{ shapes: [shape([fsp(202, 3001), anchor(0, 0, 1000, 500), clientTextbox([textHeader(TextType.other), textBytes('café')])])] }]);
    expect(text(parsePpt(file).slides[0]!.elements.at(-1) as ShapeElement)).toBe('café');
  });
});

describe('escher', () => {
  it('reads simple and complex properties and boolean flags with and without their "use" bits', () => {
    const r = recordAt(
      fopt([
        [0x0181, 0x112233],
        [0x0380, new Uint8Array(utf16('Box\0'))],
        [0x01bf, 0x100000],
      ]),
      0,
    )!;
    const props = readProps(r);
    expect(props.get(0x0181)?.value).toBe(0x112233);
    expect(props.get(0x0380)?.complex?.length).toBe(8);
    expect(flag(props, 0x01bf, 4, true)).toBe(false);
    expect(flag(new Map([[0x1bf, { value: 0x10 }]]), 0x01bf, 4, false)).toBe(true);
  });

  it('resolves RGB, scheme and fill-relative colours', () => {
    expect(colorRef(0x332211, { scheme: SCHEME })).toBe('#112233');
    expect(colorRef(0x08000004, { scheme: SCHEME })).toBe('#4472c4');
    // The fill colour darkened by half.
    expect(colorRef(0x108001f0, { scheme: SCHEME, fill: '#ff8000' })).toBe('#804000');
  });
});

describe('parsePpt', () => {
  it('reads slides, the slide size, titles, master decorations and the master background', () => {
    const pres = parsePpt(presentation([{ title: 'First' }, { title: 'Second', flags: 0x6 }]));
    expect([pres.width, pres.height]).toEqual([960, 720]);
    expect(pres.slides.map((s) => s.title)).toEqual(['First', 'Second']);
    const [first, second] = pres.slides;
    // The master's red bar is drawn first; its title placeholder is not.
    expect(first!.elements[0]).toMatchObject({ type: 'shape', inherited: true, fill: { type: 'solid', color: '#ff0000' } });
    expect(first!.elements).toHaveLength(2);
    expect(first!.elements[1]).toMatchObject({ type: 'shape', x: 48, y: 48, shapeId: '2049' });
    // The slide's title takes the master's title style and its placeholder's (no) fill.
    const title = first!.elements[1] as ShapeElement;
    expect(title.text?.paragraphs[0]).toMatchObject({ align: 'center' });
    expect(title.text?.paragraphs[0]!.runs[0]).toMatchObject({ text: 'First', size: 44, bold: true });
    expect(title.fill).toEqual({ type: 'none' });
    expect(title.line).toBeUndefined();
    // Without master objects, no bar.
    expect(second!.elements).toHaveLength(1);
    expect(first!.background).toEqual({ type: 'solid', color: '#ffffff' });
  });

  it('marks hidden slides and attaches speaker notes', () => {
    const pres = parsePpt(
      presentation([
        { title: 'A', notes: 'Say hello' },
        { title: 'B', hidden: true },
      ]),
    );
    expect(pres.slides.map((s) => [s.hidden, s.notes])).toEqual([
      [false, 'Say hello'],
      [true, undefined],
    ]);
  });

  it('shows the newest edit of an incrementally saved file', () => {
    const objects = { 1: documentContainer([{ title: 'Old' }]), 2: master(), 3: slide({ title: 'Old' }) };
    const { stream, lastEdit } = documentStream([
      { objects, docPersistId: 1 },
      { objects: { 1: documentContainer([{ title: 'New' }]), 3: slide({ title: 'New' }) }, docPersistId: 1 },
    ]);
    const pres = parsePpt(cfbFile({ 'Current User': currentUser(lastEdit), 'PowerPoint Document': stream }));
    expect(pres.slides.map((s) => s.title)).toEqual(['New']);
    // Without a usable Current User stream, the last edit in the stream is used.
    expect(parsePpt(cfbFile({ 'Current User': new Uint8Array(4), 'PowerPoint Document': stream })).slides[0]!.title).toBe('New');
  });

  it('maps shapes: presets, fills, lines, rotation, flips, groups and freeforms', () => {
    const shapes = [
      shape([
        fsp(3, 3001, 0xa40),
        fopt([
          [0x0181, 0x00ff00],
          [0x01c0, 0x0000ff],
          [0x01cb, 19050],
          [0x0004, 90 << 16],
        ]),
        anchor(0, 0, 1200, 600),
      ]),
      group(
        [0, 0, 100, 100],
        [fsp(0, 3002, 0x201), anchor(600, 600, 1200, 1200)],
        [
          shape([
            fsp(1, 3003, 0x202),
            childAnchor(50, 0, 100, 50),
            fopt([
              [0x0180, 4],
              [0x0181, 0xffffff],
              [0x0183, 0x000000],
            ]),
          ]),
        ],
      ),
      shape([
        fsp(0, 3004),
        fopt([
          [0x0142, 100],
          [0x0143, 100],
          [0x0145, new Uint8Array([...u16(3), ...u16(3), ...u16(4), ...[0, 0, 100, 0, 100, 100].flatMap(u16)])],
          [0x0146, new Uint8Array([...u16(4), ...u16(4), ...u16(2), ...u16(0x4000), ...u16(0x0002), ...u16(0x6001), ...u16(0x8000)])],
        ]),
        anchor(0, 1200, 600, 1800),
      ]),
    ];
    const els = parsePpt(presentation([{ shapes }])).slides[0]!.elements.slice(1);
    const ellipse = els[0] as ShapeElement;
    // Turned 90°: the anchor is the box turned a quarter about its centre.
    expect(ellipse).toMatchObject({ x: 50, y: -50, w: 100, h: 200, rotation: 90, flipH: true, fill: { type: 'solid', color: '#00ff00' }, line: { color: '#ff0000', width: 2 } });
    expect(ellipse.path[0]!.d).toContain('A');
    const grp = els[1] as GroupElement;
    expect(grp).toMatchObject({ type: 'group', x: 100, y: 100, w: 100, h: 100 });
    expect(grp.children[0]).toMatchObject({ x: 50, y: 0, w: 50, h: 50, fill: { type: 'gradient' } });
    const free = els[2] as ShapeElement;
    expect(free.path[0]!.d).toBe('M0.00 0.00 L100.00 0.00 L100.00 100.00 Z');
  });

  it('reads pictures from the Pictures stream, with their crop', () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const blip = rec(0xf01e, [...new Array(16).fill(7), 0xff, ...png], 0x6e0);
    const bse = rec(0xf007, [6, 6, ...new Array(16).fill(7), ...u16(0xff), ...u32(blip.length), ...u32(1), ...u32(0), 0, 0, 0, 0], 6);
    const drawingGroup = container(0x040b, [container(0xf000, [rec(0xf006, new Array(16).fill(0)), container(0xf001, [bse], 1)])]);
    const pic = shape([
      fsp(75, 3001),
      fopt([
        [0x0104, 1],
        [0x0102, 0x4000],
        [0x0381, new Uint8Array(utf16('A cat\0'))],
      ]),
      anchor(0, 0, 600, 600),
    ]);
    const pres = parsePpt(presentation([{ shapes: [pic] }], { pictures: blip, extraDoc: [drawingGroup] }));
    const el = pres.slides[0]!.elements.at(-1) as PictureElement;
    expect(el).toMatchObject({ type: 'picture', alt: 'A cat', crop: { l: 0.25, t: 0, r: 0, b: 0 } });
    expect(pres.media.get(el.src)).toEqual({ bytes: png, mime: 'image/png' });
  });

  it('inflates metafile pictures and adds the WMF placeable header', () => {
    const wmf = new Uint8Array([1, 0, 9, 0, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const z = zlibSync(wmf);
    const header = [...u32(wmf.length), ...u32(0), ...u32(0), ...u32(100), ...u32(50), ...u32(0), ...u32(0), ...u32(z.length), 0, 0xfe];
    const blip = recordAt(rec(0xf01b, [...new Array(16).fill(1), ...header, ...z], 0x216), 0)!;
    const out = decodeBlip(blip)!;
    expect(out.mime).toBe('image/wmf');
    expect([...out.bytes.subarray(0, 4)]).toEqual([0xd7, 0xcd, 0xc6, 0x9a]);
    expect([...out.bytes.subarray(22)]).toEqual([...wmf]);
  });

  it('rebuilds a table from a group with table properties', () => {
    const cell = (l: number, t: number, r: number, b: number, s: string) =>
      shape([fsp(1, 4000 + l + t), childAnchor(l, t, r, b), fopt([[0x0181, 0xeeeeee]]), clientTextbox([textHeader(TextType.other), textChars(s)])]);
    const hline = (y: number) => shape([fsp(20, 4100 + y), childAnchor(0, y, 200, y), fopt([[0x01c0, 0x000000]])]);
    const table = group(
      [0, 0, 200, 100],
      [fsp(0, 3999, 0x201), anchor(0, 0, 1200, 600), fopt([[0x03a0, 1]])],
      [cell(0, 0, 100, 50, 'a'), cell(100, 0, 200, 50, 'b'), cell(0, 50, 200, 100, 'wide'), hline(50)],
    );
    const el = parsePpt(presentation([{ shapes: [table] }])).slides[0]!.elements.at(-1) as TableElement;
    expect(el.type).toBe('table');
    expect(el.columns).toEqual([100, 100]);
    expect(el.rows.map((r) => r.cells.map((c) => (c ? `${text({ text: c.text })}:${c.colSpan}` : null)))).toEqual([
      ['a:1', 'b:1'],
      ['wide:2', null],
    ]);
    expect(el.rows[0]!.cells[0]!.borders.b).toMatchObject({ color: '#000000' });
    expect(el.rows[1]!.cells[0]!.borders.t).toMatchObject({ color: '#000000' });
  });

  it('reads hyperlinks on shapes from the document’s hyperlink list, keeping only safe ones', () => {
    const exList = container(0x0409, [
      container(0x0fd7, [rec(0x0fd3, u32(1)), rec(0x0fba, utf16('https://example.com/'), 1)]),
      container(0x0fd7, [rec(0x0fd3, u32(2)), rec(0x0fba, utf16('javascript:alert(1)'), 1)]),
    ]);
    const linked = (id: number) => shape([fsp(1, 3000 + id), anchor(0, 0, 100, 100), container(0xf011, [container(0x0ff2, [rec(0x0ff3, [...u32(0), ...u32(id), 4, 0, 0, 0, 0, 0, 0, 0])])])]);
    const els = parsePpt(presentation([{ shapes: [linked(1), linked(2)] }], { extraDoc: [exList] })).slides[0]!.elements.slice(1) as ShapeElement[];
    expect(els.map((e) => e.link)).toEqual(['https://example.com/', undefined]);
  });

  it('gives the text of each slide to extractText', () => {
    const out = extractText(presentation([{ title: 'One' }, { title: 'Two' }]), { type: 'ppt' });
    expect(out.text).toBe('One\nTwo');
    expect(out.units.map((u) => u.kind)).toEqual(['slide', 'slide']);
  });

  it('says when a file is password-protected or older than PowerPoint 97', () => {
    const encrypted = presentation([{ title: 'x' }], { currentUserToken: 0xf3d1c4df });
    expect(() => parsePpt(encrypted)).toThrowError(PptUnsupportedError);
    try {
      parsePpt(encrypted);
    } catch (e) {
      expect((e as PptUnsupportedError).reason).toBe('encrypted');
    }
    const old = cfbFile({ 'PowerPoint Document': rec(0x03e8, [1, 2, 3]) });
    expect(() => parsePpt(old)).toThrowError(/PowerPoint 95/);
    expect(() => parsePpt(cfbFile({ PP40: new Uint8Array(8), 'PowerPoint Document': new Uint8Array(8) }))).toThrowError(/PowerPoint 4/);
  });
});

/** Files to fuzz: the hand-made one, and the corpus and demo .ppt files when they are there. */
function fuzzInputs(): Array<[string, Uint8Array]> {
  const out: Array<[string, Uint8Array]> = [['built', presentation([{ title: 'Fuzz', notes: 'n', shapes: [shape([fsp(3, 3001), anchor(0, 0, 600, 600)])] }])]];
  const root = join(import.meta.dirname, '../../..');
  for (const dir of [join(root, 'corpus/files/poi'), join(root, 'apps/demo/public/samples')]) {
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)
      .filter((f) => f.endsWith('.ppt'))
      .slice(0, 6))
      out.push([f, new Uint8Array(readFileSync(join(dir, f)))]);
  }
  return out;
}

describe('hostile .ppt files (N-1)', () => {
  // Deterministic pseudo-random positions, so a failure reproduces.
  const rand = (seed: number) => () => (seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32;

  for (const [name, file] of fuzzInputs()) {
    it(`${name}: truncated and bit-flipped copies parse or fail with an Error, quickly`, () => {
      const next = rand(file.length);
      const started = Date.now();
      const variants: Uint8Array[] = [];
      for (const frac of [0.1, 0.3, 0.5, 0.7, 0.9, 0.99]) variants.push(file.slice(0, Math.floor(file.length * frac)));
      for (let i = 0; i < 40; i++) {
        const v = file.slice();
        for (let k = 0; k < 1 + (i % 8); k++) v[Math.floor(next() * v.length)]! ^= 1 << Math.floor(next() * 8);
        variants.push(v);
      }
      for (const v of variants) {
        const t = Date.now();
        try {
          const pres = parsePpt(v);
          expect(Array.isArray(pres.slides)).toBe(true);
        } catch (e) {
          expect(e).toBeInstanceOf(Error);
          expect(e).not.toBeInstanceOf(RangeError);
        }
        expect(Date.now() - t).toBeLessThan(2000);
      }
      expect(Date.now() - started).toBeLessThan(20000);
    });
  }
});
