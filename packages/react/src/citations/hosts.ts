/**
 * What spreadsheet and slide renderers report so cell and slide citations (C3) can be resolved and
 * drawn: `RendererInfo.citationCells` and `RendererInfo.citationSlides`. Types only.
 */
import type { DefinedName } from '@anypreview/core';
import type { Citation, CitationCellRange, CitationResult } from './types';

/** A sheet's grid, once the sheet has been read. */
export interface CitationSheetGrid {
  /** Rows and columns in the used range (0-based exclusive bounds). */
  rows: number;
  cols: number;
  merges: readonly CitationCellRange[];
}

/** A citation's cells on one sheet, to draw. */
export interface CellShape {
  id: string;
  /** Index into `CitationCells.sheets`. */
  sheet: number;
  ranges: readonly CitationCellRange[];
  active: boolean;
}

/** The sheets of a spreadsheet (Excel, ODS) or the one sheet of a CSV/TSV file. */
export interface CitationCells {
  /** Every sheet in workbook order; hidden sheets are not pages and can't be cited. */
  sheets: Array<{ name: string; hidden?: boolean }>;
  /** Defined names (Excel), workbook- and sheet-scoped. */
  names?: readonly DefinedName[];
  /** One unnamed sheet (CSV): any sheet name or sheet prefix means it. */
  anySheetName?: boolean;
  /** A sheet's grid, reading the sheet first if needed. Undefined when it can't be read. */
  sheet: (index: number) => CitationSheetGrid | undefined | Promise<CitationSheetGrid | undefined>;
  /** Draw the cells of the shown citations (results in list order; `[]` clears). Cells that are not drawn get the highlight when they mount. */
  paint: (results: readonly CitationResult[], active: string | undefined) => void;
  /**
   * Show the citation's sheet and scroll its cells into view (rows and columns not drawn yet
   * included). `part` picks a sheet of a citation over several (`result.sheets`, C3D); 0 by default.
   */
  show: (result: CitationResult, part?: number) => void;
  /** Where a citation's drawn cells are on screen (client px), if any are drawn. */
  rect: (id: string) => DOMRect | undefined;
}

/** A shape on a slide, in the slide's px (before rotation). */
export interface CitationSlideShape {
  id?: string;
  name?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Clockwise degrees about the box's centre. */
  rotation: number;
  /** 0 for the slide's own shapes; group members are deeper. */
  depth: number;
}

/** A deck's slides and their shapes (PowerPoint, ODP). */
export interface CitationSlides {
  count: number;
  /** Slide size in px. */
  width: number;
  height: number;
  /** The slide's own shapes (0-based slide), depth first: master and layout decorations are left out. */
  shapes: (slide: number) => readonly CitationSlideShape[] | undefined;
}

/**
 * An email's attachments (C6), for `attachment` targets. The email resolves a target inside an
 * attachment from the attachment's text, without drawing it, and shows it in its nested viewer.
 */
export interface CitationAttachments {
  /** The attachments listed, in order. */
  names: readonly string[];
  /** Resolve a citation of attachment `index` (its target is the target inside the attachment). */
  resolve: (index: number, citation: Citation) => Promise<CitationResult>;
  /** Open the attachment a target names (name or 0-based place) in the nested viewer and go to the citation there. */
  show: (which: string | number, citation: Citation) => void;
}
