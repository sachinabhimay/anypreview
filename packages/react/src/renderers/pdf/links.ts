/**
 * The link service pdf.js's annotation layer calls for links inside PDFs. Web links go through
 * `safeHref` (anything else gets no href) and open in a new tab; links within the document jump
 * with the renderer's own destination code. Scripts, attachments and optional-content actions are
 * never run.
 */
import { safeHref } from '@anypreview/core/internal/links';

export interface ViewerLinkService {
  externalLinkEnabled: boolean;
  eventBus?: undefined;
  addLinkAttributes(link: HTMLAnchorElement, url: string, newWindow?: boolean): void;
  getDestinationHash(dest: unknown): string;
  getAnchorUrl(hash: string): string;
  goToDestination(dest: unknown): Promise<void>;
  executeNamedAction(action: string): void;
  executeSetOCGState(action: unknown): Promise<void>;
  getAttachmentContent(id: unknown): Promise<null>;
}

export function createLinkService(nav: { goToDestination: (dest: unknown) => void; goToPage: (page: number | ((current: number, count: number) => number)) => void }): ViewerLinkService {
  return {
    externalLinkEnabled: true,
    addLinkAttributes(link, url) {
      const href = safeHref(url);
      if (!href) {
        link.removeAttribute('href');
        return;
      }
      link.href = href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer nofollow';
      link.title ||= href;
    },
    getDestinationHash: () => '#',
    getAnchorUrl: (hash) => `#${hash}`,
    goToDestination: async (dest) => nav.goToDestination({ pdf: dest }),
    executeNamedAction(action) {
      const to = { NextPage: (c: number) => c + 1, PrevPage: (c: number) => c - 1, FirstPage: () => 1, LastPage: (_: number, n: number) => n }[action];
      if (to) nav.goToPage(to);
    },
    executeSetOCGState: async () => {},
    getAttachmentContent: async () => null,
  };
}

/**
 * pdf.js builds note and attachment icon URLs as `imageResourcesPath + "annotation-<name>.svg"`.
 * This prefix is a complete inline SVG ending in `#`, so the icon name lands in the URL fragment:
 * every icon draws this built-in note, and nothing is requested from the network.
 */
export const NOTE_ICON_PATH = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M3.5 3.5h17v13l-4 4h-13z" fill="rgb(255,213,79)" stroke="rgb(120,90,0)"/><path d="M7 8h10M7 11.5h10M7 15h6" stroke="rgb(120,90,0)" stroke-linecap="round"/></svg>',
)}#`;
