/** The name box (X6): the names it offers, the one a selection matches, and what to say when Go To fails. */
import type { CellRange, Workbook } from '@anypreview/core';
import { definedNameLabel, type resolveGoTo } from '@anypreview/core/internal/xlsx/names';
import type { Messages } from '../../messages';

type DefinedName = Workbook['definedNames'][number];

/** Names that can be gone to from a sheet, sorted. */
export function namesFor(names: readonly DefinedName[], sheet: number): string[] {
  const labels = names.filter((n) => !n.hidden && n.areas.length > 0 && (n.scope === undefined || n.scope === sheet)).map((n) => definedNameLabel(n));
  return [...new Set(labels)].sort((a, b) => a.localeCompare(b));
}

/** The name of exactly this range, the sheet's own before the workbook's. */
export function nameOfRange(names: readonly DefinedName[], sheet: number, g: CellRange): string | undefined {
  const same = (n: DefinedName) => {
    const [area, ...others] = n.areas;
    if (n.hidden || !area || others.length || area.sheet !== sheet) return false;
    const { r1, c1, r2, c2 } = area.range;
    return r1 === g.r1 && c1 === g.c1 && r2 === g.r2 && c2 === g.c2;
  };
  const hit = names.find((n) => n.scope === sheet && same(n)) ?? names.find((n) => n.scope === undefined && same(n));
  return hit && definedNameLabel(hit);
}

type GoToError = Extract<ReturnType<typeof resolveGoTo>, { ok: false }>['error'];

export function goToError(m: Messages, error: GoToError, typed: string): string {
  switch (error) {
    case 'unknownName':
      return m.goToUnknownName(typed);
    case 'notAReference':
      return m.goToNotARange(typed);
    case 'unknownSheet':
      return m.goToUnknownSheet;
    case 'manySheets':
      return m.goToManySheets;
    default:
      return m.goToInvalid;
  }
}

/** A link inside the workbook, "#Sheet2!B4" or "#'Bob''s sheet'!A1" (a quote in a quoted name is doubled): its sheet's name and its cell. */
export function internalLink(href: string): { sheet: string; cell: string } | undefined {
  const m = /^#(?:'((?:[^']|'')+)'|(.+?))!\$?([A-Z]+\$?\d+)/i.exec(href);
  return m ? { sheet: m[1]?.replaceAll("''", "'") ?? m[2]!, cell: m[3]!.replace(/\$/g, '') } : undefined;
}
