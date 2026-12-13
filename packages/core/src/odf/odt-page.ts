/** OpenDocument master pages → page setup, with the header and footer each one draws. */
import type { PageSetup } from '../docx/types';
import { attr, element, localName, type XmlElement } from '../xml/parse';
import { lengthPx, type OdfStyles } from './common';

export interface MasterPage {
  page: PageSetup;
  header?: XmlElement;
  footer?: XmlElement;
}

/** An element's attributes by local name. */
function attrsOf(el: XmlElement | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(el?.attrs ?? {})) out[localName(k)] = v;
  return out;
}

/** The named master page; without one, the default ("Standard", or the first). */
export function masterPage(st: OdfStyles, name: string | undefined): MasterPage {
  const master = (name && st.masterPages.get(name)) || st.masterPages.get('Standard') || [...st.masterPages.values()][0];
  const layout = master ? st.pageLayouts.get(attr(master, 'page-layout-name') ?? '') : undefined;
  const properties = element(layout, 'page-layout-properties');
  const pl = attrsOf(properties);
  const hp = attrsOf(element(element(layout, 'header-style'), 'header-footer-properties'));
  const fp = attrsOf(element(element(layout, 'footer-style'), 'header-footer-properties'));
  const header = element(master, 'header');
  const footer = element(master, 'footer');
  const top = lengthPx(pl['margin-top'], 76);
  const bottom = lengthPx(pl['margin-bottom'], 76);
  // ODF headers sit inside the top margin area: the body starts below them.
  const headerSpace = header && header.children.length ? lengthPx(hp['min-height'], 0) + lengthPx(hp['margin-bottom'], 0) : 0;
  const footerSpace = footer && footer.children.length ? lengthPx(fp['min-height'], 0) + lengthPx(fp['margin-top'], 0) : 0;
  const cols = element(properties, 'columns');
  const page: PageSetup = {
    width: lengthPx(pl['page-width'], 794),
    height: lengthPx(pl['page-height'], 1123),
    marginTop: top + headerSpace,
    marginBottom: bottom + footerSpace,
    marginLeft: lengthPx(pl['margin-left'], 76),
    marginRight: lengthPx(pl['margin-right'], 76),
    headerDistance: top,
    footerDistance: bottom,
    columns: Math.max(1, Number(attr(cols, 'column-count') ?? 1)),
    columnGap: lengthPx(attr(cols, 'column-gap'), 48),
    columnSeparator: !!element(cols, 'column-sep'),
  };
  return { page, header, footer };
}

/** The width of a page's text area. */
export const textWidth = ({ page }: MasterPage): number => page.width - page.marginLeft - page.marginRight;
