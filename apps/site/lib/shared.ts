import { createGetUrl } from 'fumadocs-core/source';
import reactPackage from '@anypreview/react/package.json';

export const appName = 'AnyPreview';
export const tagline = 'Open Word, Excel, PowerPoint, PDF and dozens more file types inside your React app, and edit PDF, Word, Excel and CSV files. Nothing is uploaded.';
/** Where the site is served; set NEXT_PUBLIC_SITE_URL when deploying to a custom domain. */
export const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL ?? 'https://anypreview.pages.dev').replace(/\/$/, '');
export const docsRoute = '/docs';
export const docsImageRoute = '/og/docs';
/** The social preview image of pages without their own (app/og/image.png). */
export const siteImage = { url: '/og/image.png', width: 1200, height: 630, alt: 'AnyPreview: document viewer and editor for React' };

/** npm package names, in one place so a rename touches one line. */
export const pkg = { react: '@anypreview/react', core: '@anypreview/core' } as const;

/** The library version this site was built with (core and react are released together). */
export const version: string = reactPackage.version;

export const gitConfig = {
  user: 'sachinabhimay',
  repo: 'anypreview',
  branch: 'main',
};
export const repoUrl = `https://github.com/${gitConfig.user}/${gitConfig.repo}`;
/** Release notes for this version. */
export const releaseUrl = `${repoUrl}/releases/tag/${encodeURIComponent(`${pkg.react}@${version}`)}`;

const getImageUrl = createGetUrl(docsImageRoute);

export function getPageImageUrl(page: { slugs: string[]; locale?: string }) {
  const segments = [...page.slugs, 'image.png'];

  return { segments, url: getImageUrl(segments, page.locale) };
}
