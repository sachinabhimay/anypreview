import { ImageResponse } from 'next/og';
import { appName } from './shared';

const NAVY = '#121826';
const INK = '#f6f7f9';
const MUTED = '#a3acbd';
const HIGHLIGHT = '#ffd21f';

/** Shortens text to whole words so it fits its lines; social cards are read at a glance. */
function clip(text: string, max: number) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  return `${cut.slice(0, cut.lastIndexOf(' ')).replace(/[,;:.]$/, '')}…`;
}

/**
 * The site's social preview (1200×630): the logo, the page title with a highlighter stroke, the
 * description and the site's address. Laid out in flex columns, so long text never overlaps.
 */
export function ogImage({ title, description, section }: { title: string; description?: string; section?: string }) {
  return new ImageResponse(
    <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: '64px 72px', background: NAVY, color: INK }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
        <svg width="44" height="48" viewBox="0 0 20 22">
          <path d="M2 1.5h11l5 5V20.5H2z" fill="#ffffff" stroke={NAVY} strokeWidth="1.2" strokeLinejoin="round" />
          <path d="M13 1.5v5h5" fill="none" stroke={NAVY} strokeWidth="1.2" strokeLinejoin="round" />
          <rect x="4.5" y="10" width="11" height="3" rx="0.5" fill={HIGHLIGHT} />
          <path d="M5 16.5h8" stroke={NAVY} strokeWidth="1.3" strokeLinecap="round" />
        </svg>
        <div style={{ display: 'flex', fontSize: 34, fontWeight: 700 }}>{appName}</div>
        {section ? <div style={{ display: 'flex', fontSize: 28, color: MUTED }}>{`· ${section}`}</div> : null}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 26 }}>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start' }}>
          <div style={{ display: 'flex', fontSize: title.length > 40 ? 64 : 76, fontWeight: 700, lineHeight: 1.08, letterSpacing: -1.5 }}>{clip(title, 70)}</div>
          <div style={{ display: 'flex', width: 220, height: 12, marginTop: 18, borderRadius: 3, background: HIGHLIGHT }} />
        </div>
        {description ? <div style={{ display: 'flex', fontSize: 32, lineHeight: 1.35, color: MUTED, maxWidth: 1000 }}>{clip(description, 150)}</div> : null}
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 26, color: MUTED }}>
        <div style={{ display: 'flex' }}>React document viewer and editor · MIT</div>
        <div style={{ display: 'flex' }}>anypreview.pages.dev</div>
      </div>
    </div>,
    { width: 1200, height: 630 },
  );
}
