import type { BaseLayoutProps } from 'fumadocs-ui/layouts/shared';
import { appName, repoUrl, version } from './shared';

export function Logo() {
  return (
    <span className="flex items-center gap-2 font-semibold tracking-tight">
      {/* A folded page with one highlighted line: the viewer finding something in a document. */}
      <svg width="20" height="22" viewBox="0 0 20 22" aria-hidden="true">
        <path d="M2 1.5h11l5 5V20.5H2z" fill="var(--sheet)" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M13 1.5v5h5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
        <rect x="4.5" y="10" width="11" height="3" rx="0.5" fill="var(--highlighter)" />
        <path d="M5 16.5h8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
      {appName}
      <span className="rounded-full border px-1.5 py-px text-[0.7rem] font-medium tabular-nums text-fd-muted-foreground" title={`Version ${version}`}>
        v{version}
      </span>
    </span>
  );
}

export function baseOptions(): BaseLayoutProps {
  return {
    nav: { title: <Logo /> },
    githubUrl: repoUrl,
    links: [
      { text: 'Docs', url: '/docs', active: 'nested-url' },
      { text: 'Playground', url: '/playground', active: 'url' },
    ],
  };
}
