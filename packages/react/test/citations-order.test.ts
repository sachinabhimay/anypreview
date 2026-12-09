import { describe, expect, it } from "vitest";
import type { TextContent } from "pdfjs-dist/types/src/display/api";
import { docxTextMap, parseDocx } from "@anypreview/core";
import { lineTops, topAt } from "../src/renderers/pdf/tops";
import { pageTop } from "../src/renderers/docx/tops";
import { paginate, type Measurements } from "../src/renderers/docx/paginate";
import {
  measureTops,
  remeasure,
  REMEASURE_TOLERANCE,
} from "../src/citations/resolve";
import { documentOrder } from "../src/citations/order";
import type { CitationResult } from "../src/citations/types";
// @ts-expect-error -- plain JS module without types
import { buildSampleDocx } from "../../../apps/demo/scripts/docx-sample.mjs";

/**
 * C5C: where text on pages that are not drawn sits, from the layout (pdf.js text items, Word's
 * page model), and the once-per-page re-measure when a page is drawn.
 */

/** A text item at baseline `y` (PDF user space, y up), `size` pt high, horizontal. */
const item = (
  str: string,
  x: number,
  y: number,
  size = 10,
  hasEOL = false,
) => ({
  str,
  dir: "ltr",
  transform: [size, 0, 0, size, x, y],
  width: str.length * size * 0.5,
  height: size,
  fontName: "F1",
  hasEOL,
});
const content = (items: unknown[]): TextContent =>
  ({
    items,
    styles: {
      F1: {
        ascent: 0.8,
        descent: -0.2,
        vertical: false,
        fontFamily: "sans-serif",
      },
    },
    lang: null,
  }) as unknown as TextContent;
const VIEW = [0, 0, 600, 800];

describe("PDF line tops (C5C)", () => {
  // A heading at the top, then two lines in the left column, and a caption low on the page that
  // comes first in the text.
  const c = content([
    item("Caption", 50, 100, 10, true),
    item("Heading", 50, 760, 20, true),
    item("Left one", 50, 700),
    item(" and more", 120, 700, 10, true),
    item("Left two", 50, 680, 10, true),
  ]);
  const text = "Caption\nHeading\nLeft one and more\nLeft two\n";

  it("keeps one entry per line, with the offset it starts at in the search text", () => {
    const t = lineTops(c, VIEW, 0);
    // Four lines: the two items of "Left one and more" share one.
    expect(t.length).toBe(8);
    expect([t[0], t[2], t[4], t[6]]).toEqual([
      0,
      text.indexOf("Heading"),
      text.indexOf("Left one"),
      text.indexOf("Left two"),
    ]);
  });

  it("places text by where it is drawn, not by its place in the text", () => {
    const t = lineTops(c, VIEW, 0);
    // Top of the box = baseline + ascent × size, from the top of the page.
    expect(topAt(t, text.indexOf("Caption"))).toBeCloseTo((800 - 108) / 800, 3);
    expect(topAt(t, text.indexOf("Heading"))).toBeCloseTo((800 - 776) / 800, 3);
    expect(topAt(t, text.indexOf("and more"))).toBeCloseTo(
      (800 - 708) / 800,
      3,
    );
    expect(topAt(t, text.indexOf("Left two") + 3)).toBeCloseTo(
      (800 - 688) / 800,
      3,
    );
    // The caption is first in the text but lowest on the page.
    expect(topAt(t, 0)!).toBeGreaterThan(topAt(t, text.indexOf("Left two"))!);
  });

  it("turns tops with the page’s /Rotate", () => {
    // /Rotate 90: the page's left edge becomes its top, so x decides how far down text is.
    const t = lineTops(
      content([
        item("Near left", 20, 400, 10, true),
        item("Far right", 500, 400, 10, true),
      ]),
      VIEW,
      90,
    );
    expect(topAt(t, 0)).toBeCloseTo(20 / 600, 3);
    expect(topAt(t, 10)).toBeCloseTo(500 / 600, 3);
    // 180: upside down, the bottom of the box is at the top.
    const u = lineTops(content([item("Low", 50, 100, 10, true)]), VIEW, 180);
    expect(topAt(u, 0)).toBeCloseTo(98 / 800, 3);
  });

  it("is empty without text, and clamps text off the page", () => {
    expect(topAt(lineTops(content([]), VIEW, 0), 0)).toBeUndefined();
    expect(
      topAt(lineTops(content([item("Below", 50, -40, 10, true)]), VIEW, 0), 0),
    ).toBe(1);
  });

  it("stays small for a long document: bytes per page of a dense page", () => {
    // 60 lines of 8 items each: one entry per line, 8 bytes.
    const items = Array.from({ length: 60 }, (_, l) =>
      Array.from({ length: 8 }, (_, k) =>
        item(`w${k} `, 50 + k * 40, 760 - l * 12, 10, k === 7),
      ),
    ).flat();
    const t = lineTops(content(items), VIEW, 0);
    expect(t.byteLength).toBe(60 * 8);
  });
});

describe("Word page tops (C5C)", () => {
  const doc = parseDocx(buildSampleDocx() as Uint8Array);
  const map = docxTextMap(doc);
  const rows = new Map<string, number[]>();
  const cuts = new Map<string, number[]>();
  doc.sections.forEach((s, si) =>
    s.blocks.forEach((b, bi) => {
      if (b.type === "table")
        rows.set(
          `${si}:${bi}`,
          b.rows.map(() => 60),
        );
      else cuts.set(`${si}:${bi}`, [20, 40, 60, 80]);
    }),
  );
  const m: Measurements = {
    blocks: doc.sections.map((s) =>
      s.blocks.map((b) => (b.type === "table" ? b.rows.length * 60 : 100)),
    ),
    rows,
    cuts,
    notes: new Map(),
    refs: new Map(),
  };
  const pages = paginate(doc, m);
  const edge = (key: string, y: number) => {
    const [si, bi] = key.split(":").map(Number) as [number, number];
    const b = map.blocks[si]![bi]!;
    return Math.round(((b.end - b.start) * y) / 100);
  };
  const l = { doc, pages, m, map, edge };
  const first = pages[0]!.regions[0]!.columns[0]!;
  const sec = doc.sections[pages[0]!.section]!.page;

  it("a block’s first line is at its place in the column, after the top margin", () => {
    const second = first.find(
      (it, i) =>
        i > 0 &&
        !it.rows &&
        !it.clip &&
        map.blocks[it.section]![it.block]!.end >
          map.blocks[it.section]![it.block]!.start,
    )!;
    const index = first.indexOf(second);
    const above = first
      .slice(0, index)
      .reduce(
        (y, it) =>
          y +
          (it.rows
            ? (m.rows.get(`${it.section}:${it.block}`) ?? [])
                .slice(it.rows[0], it.rows[1])
                .reduce((a, b) => a + b, 0)
            : (m.blocks[it.section]![it.block] ?? 0)),
        0,
      );
    const b = map.blocks[second.section]![second.block]!;
    expect(pageTop(l, 0, b.start)).toBeCloseTo(
      (sec.marginTop + above) / sec.height,
      4,
    );
    // Its last characters are on its last line (cut at 80 px of 100).
    expect(pageTop(l, 0, b.end - 1)).toBeCloseTo(
      (sec.marginTop + above + 80) / sec.height,
      4,
    );
  });

  it("text later in the flow is lower on its page, and other pages do not show it", () => {
    const b = map.blocks.flat().find((x) => x.end > x.start)!;
    expect(pageTop(l, 0, b.start)!).toBeLessThan(pageTop(l, 0, b.end - 1)!);
    expect(pageTop(l, pages.length - 1, b.start)).toBeUndefined();
    expect(pageTop(l, pages.length + 5, b.start)).toBeUndefined();
  });
});

/** A fake page and range for measuring without a browser: boxes in px. */
const box = (top: number, height: number, left = 0, width = 100) => ({
  getBoundingClientRect: () => ({
    top,
    height,
    left,
    width,
    right: left + width,
    bottom: top + height,
  }),
});

describe("re-measure on draw (C5C)", () => {
  const text = (
    id: string,
    page: number,
    top: number,
    start: number,
  ): CitationResult => ({
    id,
    status: "found",
    page,
    pageEnd: page,
    start,
    end: start + 5,
    top,
  });
  const region = (id: string, page: number, top: number): CitationResult => ({
    id,
    status: "found",
    page,
    pageEnd: page,
    region: [0.1, top, 0.9, top, 0.9, top + 0.05, 0.1, top + 0.05],
  });

  it("measures a page once it is drawn, once, and reorders against regions", () => {
    // From the layout: text at 0.9, under the region at 0.8. Drawn, it is really at 0.5.
    const results = [region("r", 3, 0.8), text("t", 3, 0.9, 100)];
    expect(documentOrder(results)).toEqual(["r", "t"]);
    let drawn = false;
    const page = () =>
      drawn ? (box(0, 1000) as unknown as HTMLElement) : null;
    const ranges = () => (drawn ? [box(500, 12) as unknown as Range] : []);
    const measured = new Set<number>();
    expect(remeasure(results, ranges, page, 0, measured)).toBeUndefined();
    expect(measured.size).toBe(0);
    drawn = true;
    const next = remeasure(results, ranges, page, 0, measured)!;
    expect(next.find((r) => r.id === "t")!.top).toBe(0.5);
    expect(documentOrder(next)).toEqual(["t", "r"]);
    expect([...measured]).toEqual([3]);
    // Drawn again (scrolled away and back, zoomed): not measured again.
    expect(
      remeasure(
        next,
        () => [box(900, 12) as unknown as Range],
        page,
        0,
        measured,
      ),
    ).toBeUndefined();
  });

  it("keeps tops the layout already had within the tolerance", () => {
    const results = [text("t", 1, 0.5, 0)];
    const page = () => box(0, 1000) as unknown as HTMLElement;
    const near = 0.5 + REMEASURE_TOLERANCE / 2;
    expect(
      remeasure(
        results,
        () => [box(near * 1000, 12) as unknown as Range],
        page,
        0,
        new Set(),
      ),
    ).toBeUndefined();
  });

  it("measures pages the viewer turns, back in the page’s own frame", () => {
    // Turned 90° clockwise: the page's top edge is on the right. Text whose box is near the right
    // edge of the turned page is near the top of the page itself.
    const page = () => box(0, 100, 0, 200) as unknown as HTMLElement;
    const [r] = measureTops(
      [text("t", 1, 0.9, 0)],
      () => [box(40, 20, 180, 10) as unknown as Range],
      page,
      90,
    );
    expect(r!.top).toBeCloseTo(0.05, 4);
    const [u] = measureTops(
      [text("t", 1, 0.9, 0)],
      () => [box(10, 20, 0, 50) as unknown as Range],
      page,
      180,
    );
    expect(u!.top).toBeCloseTo(0.7, 4);
  });
});
