import { ogImage } from '@/lib/og-image';
import { tagline } from '@/lib/shared';

export const dynamic = 'force-static';

/** The social preview for pages without their own (the home page and the playground); docs pages have one each under /og/docs. */
export function GET() {
  return ogImage({ title: 'Show any document in your React app', description: tagline });
}
