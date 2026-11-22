import Link from 'next/link';
import { appName, pkg, repoUrl } from '@/lib/shared';

export function Footer() {
  return (
    <footer className="border-t">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-8 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <p>
          {appName} is free and open source under the MIT licence. <span className="font-mono">{pkg.react}</span>
        </p>
        <nav aria-label="Footer" className="flex flex-wrap gap-x-5 gap-y-2">
          <Link href="/docs" className="hover:text-foreground">Docs</Link>
          <Link href="/playground" className="hover:text-foreground">Playground</Link>
          <a href={repoUrl} className="hover:text-foreground">GitHub</a>
          <a href={`${repoUrl}/releases`} className="hover:text-foreground">Changelog</a>
          <Link href="/docs/support" className="hover:text-foreground">Support the project</Link>
        </nav>
      </div>
    </footer>
  );
}
