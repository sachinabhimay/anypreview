import { createGetUrl } from 'fumadocs-core/source';

export const appName = 'AnyPreview';
export const tagline = 'Open Word, Excel, PowerPoint, PDF and dozens more file types inside your React app, and edit PDF, Word, Excel and CSV files. Nothing is uploaded.';
/** Where the site is served; set NEXT_PUBLIC_SITE_URL when deploying to a custom domain. */
export const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL ?? 'https://anypreview.pages.dev').replace(/\/$/, '');
export const docsRoute = '/docs';
export const docsImageRoute = '/og/docs';

/** npm package names, in one place so a rename touches one line. */
export const pkg = { react: '@anypreview/react', core: '@anypreview/core' } as const;

export const gitConfig = {
  user: 'sachinabhimay',
  repo: 'anypreview',
  branch: 'main',
};
export const repoUrl = `https://github.com/${gitConfig.user}/${gitConfig.repo}`;

const getImageUrl = createGetUrl(docsImageRoute);

export function getPageImageUrl(page: { slugs: string[]; locale?: string }) {
  const segments = [...page.slugs, 'image.png'];

  return { segments, url: getImageUrl(segments, page.locale) };
}
