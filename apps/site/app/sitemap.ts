import type { MetadataRoute } from 'next';
import { source } from '@/lib/source';
import { siteUrl } from '@/lib/shared';

export const dynamic = 'force-static';

export default function sitemap(): MetadataRoute.Sitemap {
  const pages = source.getPages().map((page) => ({ url: `${siteUrl}${page.url}`, changeFrequency: 'weekly' as const, priority: page.slugs.length ? 0.7 : 0.9 }));
  return [{ url: siteUrl, priority: 1 }, { url: `${siteUrl}/playground`, priority: 0.9 }, ...pages];
}
