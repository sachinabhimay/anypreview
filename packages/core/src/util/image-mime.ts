/** Pictures browsers draw, by file extension. */
const WEB_IMAGES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  bmp: 'image/bmp',
  webp: 'image/webp',
  svg: 'image/svg+xml',
};
/** Pictures Office files also hold, which need converting or cannot be shown. */
const OTHER_IMAGES: Record<string, string> = { tif: 'image/tiff', tiff: 'image/tiff', emf: 'image/emf', wmf: 'image/wmf', avif: 'image/avif' };

export const extensionOfPath = (path: string) => path.split('.').pop()?.toLowerCase() ?? '';

/** The type of a picture part browsers draw as it is; undefined for any other. */
export const webImageMime = (path: string): string | undefined => WEB_IMAGES[extensionOfPath(path)];

/** The type of any picture part an Office file may hold. */
export const imageMime = (path: string): string | undefined => webImageMime(path) ?? OTHER_IMAGES[extensionOfPath(path)];
