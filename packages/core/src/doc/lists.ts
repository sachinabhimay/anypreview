/**
 * Lists: the list definitions (PlfLst, MS-DOC 2.9.183) with their levels (LVL), and the list
 * overrides (PlfLfo) that paragraphs name through sprmPIlfo. Numbers are counted per list as the
 * paragraphs come, the way Word numbers them.
 */
import { formatNumber, mapSymbolChar } from '../docx/numbering';
import { ByteReader } from '../legacy/reader';
import { decodeUtf16le } from '../legacy/strings';

export interface Level {
  start: number;
  nfc: number;
  /** 0 tab, 1 space, 2 nothing. */
  follow: number;
  /** Number text: characters 0–8 stand for the numbers of those levels. */
  text: string;
  papx: { start: number; end: number };
  chpx: { start: number; end: number };
}

interface ListDef {
  lsid: number;
  levels: Level[];
}

interface Lfo {
  lsid: number;
  /** Start-at overrides by level. */
  startAt: Map<number, number>;
}

const NFC: Record<number, string> = { 0: 'decimal', 1: 'upperRoman', 2: 'lowerRoman', 3: 'upperLetter', 4: 'lowerLetter', 5: 'ordinal', 22: 'decimalZero', 23: 'bullet', 255: 'none' };

function readLvl(r: ByteReader): Level {
  const start = r.i32();
  const nfc = r.u8();
  r.skip(1); // jc and flags
  r.skip(9); // rgbxchNums
  const follow = r.u8();
  r.skip(8); // dxaIndentSav, unused
  const cbChpx = r.u8();
  const cbPapx = r.u8();
  r.skip(2); // ilvlRestartLim, grfhic
  const papx = { start: r.pos, end: r.pos + cbPapx };
  r.skip(cbPapx);
  const chpx = { start: r.pos, end: r.pos + cbChpx };
  r.skip(cbChpx);
  const cch = r.u16();
  const text = decodeUtf16le(r.read(cch * 2));
  return { start, nfc, follow, text, papx, chpx };
}

export class Lists {
  private readonly defs = new Map<number, ListDef>();
  private readonly lfos: Lfo[] = [];
  /** Counters by list (lsid), one per level. */
  private readonly counters = new Map<number, Array<number | undefined>>();
  /** Lists (by LFO) whose start-at override has been used. */
  private readonly started = new Set<number>();

  constructor(lst: ByteReader | undefined, lfo: ByteReader | undefined) {
    if (lst && lst.remaining >= 2) {
      const count = lst.i16();
      const heads: Array<{ lsid: number; simple: boolean }> = [];
      for (let i = 0; i < count && lst.remaining >= 28; i++) {
        const at = lst.pos;
        heads.push({ lsid: lst.i32At(at), simple: (lst.u8At(at + 26) & 1) === 1 });
        lst.skip(28);
      }
      for (const h of heads) {
        const levels: Level[] = [];
        for (let l = 0; l < (h.simple ? 1 : 9); l++) levels.push(readLvl(lst));
        this.defs.set(h.lsid, { lsid: h.lsid, levels });
      }
    }
    if (lfo && lfo.remaining >= 4) {
      const count = lfo.i32();
      const counts: number[] = [];
      for (let i = 0; i < count && lfo.remaining >= 16; i++) {
        const at = lfo.pos;
        this.lfos.push({ lsid: lfo.i32At(at), startAt: new Map() });
        counts.push(lfo.u8At(at + 12));
        lfo.skip(16);
      }
      // LFOData: a CP, then each LFOLVL (with an LVL when it overrides the formatting).
      for (let i = 0; i < this.lfos.length && lfo.remaining >= 4; i++) {
        lfo.skip(4);
        for (let k = 0; k < counts[i]!; k++) {
          const startAt = lfo.i32();
          const flags = lfo.u32();
          const ilvl = flags & 0xf;
          if (flags & 0x10) this.lfos[i]!.startAt.set(ilvl, startAt);
          if (flags & 0x20) {
            const lvl = readLvl(lfo);
            this.lfos[i]!.startAt.set(ilvl, lvl.start);
          }
        }
      }
    }
  }

  /** The level a paragraph's list (1-based LFO index) and level use. */
  level(ilfo: number, ilvl: number): Level | undefined {
    const lfo = this.lfos[ilfo - 1];
    return lfo && this.defs.get(lfo.lsid)?.levels[Math.min(ilvl, 8)];
  }

  /** Count a paragraph and return its marker text and suffix. */
  next(ilfo: number, ilvl: number): { text: string; follow: number; level: Level } | undefined {
    const lfo = this.lfos[ilfo - 1];
    const def = lfo && this.defs.get(lfo.lsid);
    if (!lfo || !def) return undefined;
    const lv = Math.min(ilvl, def.levels.length - 1);
    const level = def.levels[lv]!;
    const startOf = (l: number) => (this.started.has(ilfo * 16 + l) ? undefined : lfo.startAt.get(l)) ?? def.levels[l]?.start ?? 1;
    let counts = this.counters.get(def.lsid);
    if (!counts) {
      counts = new Array<number | undefined>(9).fill(undefined);
      this.counters.set(def.lsid, counts);
    }
    // An override's start-at applies the first time the override is used.
    const restart = lfo.startAt.has(lv) && !this.started.has(ilfo * 16 + lv);
    const current: number | undefined = counts[lv];
    counts[lv] = current === undefined || restart ? startOf(lv) : current + 1;
    if (restart) this.started.add(ilfo * 16 + lv);
    for (let l = lv + 1; l < 9; l++) counts[l] = undefined;
    const nfc = NFC[level.nfc] ?? 'decimal';
    let text = '';
    if (nfc === 'bullet') text = mapSymbolChar(level.text);
    else
      for (const ch of level.text) {
        const code = ch.charCodeAt(0);
        if (code < 9) {
          const lvl = def.levels[code];
          const n = counts[code] ?? startOf(code);
          text += formatNumber(n, (lvl && NFC[lvl.nfc]) ?? 'decimal');
        } else text += ch;
      }
    return { text, follow: level.follow, level };
  }
}
