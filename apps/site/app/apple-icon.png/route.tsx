import { ImageResponse } from 'next/og';

export const dynamic = 'force-static';
const size = { width: 180, height: 180 };

/** The home-screen icon for iOS: the logo on a solid tile (iOS adds its own rounded corners). */
export function GET() {
  return new ImageResponse(
    <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#121826' }}>
      <svg width="120" height="132" viewBox="0 0 20 22">
        <path d="M2 1.5h11l5 5V20.5H2z" fill="#ffffff" stroke="#121826" strokeWidth="1.2" strokeLinejoin="round" />
        <path d="M13 1.5v5h5" fill="none" stroke="#121826" strokeWidth="1.2" strokeLinejoin="round" />
        <rect x="4.5" y="10" width="11" height="3" rx="0.5" fill="#ffd21f" />
        <path d="M5 16.5h8" stroke="#121826" strokeWidth="1.3" strokeLinecap="round" />
      </svg>
    </div>,
    size,
  );
}
