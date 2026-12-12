import { source } from '@/lib/source';
import { DocsBody, DocsDescription, DocsPage, DocsTitle, MarkdownCopyButton, ViewOptionsPopover } from 'fumadocs-ui/layouts/docs/page';
import { notFound } from 'next/navigation';
import { getMDXComponents } from '@/components/mdx';
import type { Metadata } from 'next';
import { createRelativeLink } from 'fumadocs-ui/mdx';
import { appName, getPageImageUrl, gitConfig, siteUrl } from '@/lib/shared';

export default async function Page(props: PageProps<'/docs/[[...slug]]'>) {
  const params = await props.params;
  const page = source.getPage(params.slug);
  if (!page) notFound();

  // fumadocs-mdx 16 compiles pages on demand: load() gives the page's body and table of contents.
  const { body: MDX, toc } = await page.data.load();
  const markdownUrl = `/llms.mdx${page.url}.md`;
  // Structured data for search engines and AI assistants: the article, and where it sits in the docs.
  const crumbs = [
    { name: 'Docs', url: '/docs' },
    ...page.slugs.map((_, i) => ({ name: source.getPage(page.slugs.slice(0, i + 1))?.data.title, url: `/docs/${page.slugs.slice(0, i + 1).join('/')}` })),
  ].filter((c): c is { name: string; url: string } => !!c.name);
  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'TechArticle',
      headline: page.data.title,
      description: page.data.description,
      url: `${siteUrl}${page.url}`,
      image: `${siteUrl}${getPageImageUrl(page).url}`,
      inLanguage: 'en',
      isPartOf: { '@type': 'WebSite', name: appName, url: siteUrl },
      about: { '@type': 'SoftwareSourceCode', name: appName, codeRepository: `https://github.com/${gitConfig.user}/${gitConfig.repo}`, programmingLanguage: 'TypeScript' },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: `${siteUrl}${c.url}` })),
    },
  ];

  return (
    <DocsPage toc={toc} full={page.data.full}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }} />
      <DocsTitle>{page.data.title}</DocsTitle>
      <DocsDescription className="mb-0">{page.data.description}</DocsDescription>
      <div className="flex flex-row gap-2 items-center border-b pb-6">
        <MarkdownCopyButton markdownUrl={markdownUrl} />
        <ViewOptionsPopover markdownUrl={markdownUrl} githubUrl={`https://github.com/${gitConfig.user}/${gitConfig.repo}/blob/${gitConfig.branch}/apps/site/content/docs/${encodeURI(page.path)}`} />
      </div>
      <DocsBody>
        <MDX
          components={getMDXComponents({
            // this allows you to link to other pages with relative file paths
            a: createRelativeLink(source, page),
          })}
        />
      </DocsBody>
    </DocsPage>
  );
}

export async function generateStaticParams() {
  return source.generateParams();
}

export async function generateMetadata(props: PageProps<'/docs/[[...slug]]'>): Promise<Metadata> {
  const params = await props.params;
  const page = source.getPage(params.slug);
  if (!page) notFound();

  return {
    title: page.data.title,
    description: page.data.description,
    // The page as Markdown, for AI assistants and tools that read docs (the same file "Copy Markdown" uses).
    alternates: { canonical: page.url, types: { 'text/markdown': `/llms.mdx${page.url}.md` } },
    openGraph: {
      type: 'article',
      siteName: appName,
      url: page.url,
      images: getPageImageUrl(page).url,
    },
    twitter: { card: 'summary_large_image', images: getPageImageUrl(page).url },
  };
}
