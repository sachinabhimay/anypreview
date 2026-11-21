/**
 * Conditional-formatting icon sets, drawn as small SVGs. `index` 0 is the icon for the lowest values,
 * as in the file format.
 */

const RED = '#d9372b';
const YELLOW = '#f2b600';
const GREEN = '#24a148';
const GRAY = '#7f7f7f';
const BLACK = '#262626';
const PINK = '#f19c9c';
const LIGHTGRAY = '#bfbfbf';

type Shape =
  | { k: 'arrow'; dir: 'up' | 'down' | 'side' | 'upRight' | 'downRight'; color: string }
  | { k: 'circle'; color: string; rim?: boolean }
  | { k: 'diamond'; color: string }
  | { k: 'triangle'; color: string; dir: 'up' | 'down' }
  | { k: 'dash'; color: string }
  | { k: 'symbol'; sym: 'x' | '!' | 'check'; color: string; circled: boolean }
  | { k: 'flag'; color: string }
  | { k: 'bars'; filled: number }
  | { k: 'quarters'; filled: number }
  | { k: 'boxes'; filled: number }
  | { k: 'star'; fill: 0 | 0.5 | 1 };

function shapesFor(set: string): Shape[] {
  const arrows = (dirs: Array<Extract<Shape, { k: 'arrow' }>['dir']>, colors: string[]) => dirs.map((dir, i) => ({ k: 'arrow' as const, dir, color: colors[i]! }));
  switch (set) {
    case '3Arrows':
      return arrows(['down', 'side', 'up'], [RED, YELLOW, GREEN]);
    case '3ArrowsGray':
      return arrows(['down', 'side', 'up'], [GRAY, GRAY, GRAY]);
    case '4Arrows':
      return arrows(['down', 'downRight', 'upRight', 'up'], [RED, YELLOW, YELLOW, GREEN]);
    case '4ArrowsGray':
      return arrows(['down', 'downRight', 'upRight', 'up'], [GRAY, GRAY, GRAY, GRAY]);
    case '5Arrows':
      return arrows(['down', 'downRight', 'side', 'upRight', 'up'], [RED, YELLOW, YELLOW, YELLOW, GREEN]);
    case '5ArrowsGray':
      return arrows(['down', 'downRight', 'side', 'upRight', 'up'], [GRAY, GRAY, GRAY, GRAY, GRAY]);
    case '3TrafficLights2':
      return [RED, YELLOW, GREEN].map((color) => ({ k: 'circle', color, rim: true }));
    case '4TrafficLights':
      return [BLACK, RED, YELLOW, GREEN].map((color) => ({ k: 'circle', color }));
    case '4RedToBlack':
      return [BLACK, GRAY, PINK, RED].map((color) => ({ k: 'circle', color }));
    case '3Signs':
      return [{ k: 'diamond', color: RED }, { k: 'triangle', color: YELLOW, dir: 'up' }, { k: 'circle', color: GREEN }];
    case '3Symbols':
    case '3Symbols2': {
      const circled = set === '3Symbols';
      return [
        { k: 'symbol', sym: 'x', color: RED, circled },
        { k: 'symbol', sym: '!', color: YELLOW, circled },
        { k: 'symbol', sym: 'check', color: GREEN, circled },
      ];
    }
    case '3Flags':
      return [RED, YELLOW, GREEN].map((color) => ({ k: 'flag', color }));
    case '4Rating':
      return [1, 2, 3, 4].map((filled) => ({ k: 'bars', filled }));
    case '5Rating':
      return [0, 1, 2, 3, 4].map((filled) => ({ k: 'bars', filled }));
    case '5Quarters':
      return [0, 1, 2, 3, 4].map((filled) => ({ k: 'quarters', filled }));
    case '5Boxes':
      return [0, 1, 2, 3, 4].map((filled) => ({ k: 'boxes', filled }));
    case '3Stars':
      return [0, 0.5, 1].map((fill) => ({ k: 'star', fill: fill as 0 | 0.5 | 1 }));
    case '3Triangles':
      return [{ k: 'triangle', color: RED, dir: 'down' }, { k: 'dash', color: YELLOW }, { k: 'triangle', color: GREEN, dir: 'up' }];
    default:
      // 3TrafficLights1 and anything unknown.
      return [RED, YELLOW, GREEN].map((color) => ({ k: 'circle', color }));
  }
}

const ROTATION = { up: 0, upRight: 45, side: 90, downRight: 135, down: 180 } as const;

function draw(s: Shape) {
  switch (s.k) {
    case 'arrow':
      return (
        <path
          d="M8 2 13.5 8H10v6H6V8H2.5z"
          fill={s.color}
          transform={`rotate(${ROTATION[s.dir]} 8 8)`}
        />
      );
    case 'circle':
      return (
        <>
          {s.rim && <rect x="1" y="1" width="14" height="14" rx="3" fill={BLACK} />}
          <circle cx="8" cy="8" r={s.rim ? 5 : 6} fill={s.color} />
        </>
      );
    case 'diamond':
      return <path d="M8 1.5 14.5 8 8 14.5 1.5 8z" fill={s.color} />;
    case 'triangle':
      return <path d={s.dir === 'up' ? 'M8 2.5 14 13H2z' : 'M8 13.5 14 3H2z'} fill={s.color} />;
    case 'dash':
      return <rect x="3" y="6.5" width="10" height="3" fill={s.color} />;
    case 'symbol': {
      const mark =
        s.sym === 'x' ? <path d="M5.5 5.5l5 5M10.5 5.5l-5 5" stroke={s.circled ? '#fff' : s.color} strokeWidth="2" strokeLinecap="round" />
        : s.sym === '!' ? <path d="M8 4v5M8 11.5v.5" stroke={s.circled ? '#fff' : s.color} strokeWidth="2" strokeLinecap="round" />
        : <path d="M4.5 8.5 7 11l4.5-5.5" fill="none" stroke={s.circled ? '#fff' : s.color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />;
      return (
        <>
          {s.circled && <circle cx="8" cy="8" r="6.5" fill={s.color} />}
          {mark}
        </>
      );
    }
    case 'flag':
      return (
        <>
          <path d="M4 2v12" stroke={BLACK} strokeWidth="1.2" />
          <path d="M4.6 2.5h8l-2 3 2 3h-8z" fill={s.color} />
        </>
      );
    case 'bars':
      return (
        <>
          {[0, 1, 2, 3].map((i) => (
            <rect key={i} x={1.5 + i * 3.5} y={12 - (i + 1) * 2.5} width="2.5" height={(i + 1) * 2.5 + 1.5} fill={i < s.filled ? '#2f6fb5' : LIGHTGRAY} />
          ))}
        </>
      );
    case 'quarters': {
      const f = s.filled / 4;
      const a = f * 2 * Math.PI;
      const x = 8 + 6 * Math.sin(a);
      const y = 8 - 6 * Math.cos(a);
      return (
        <>
          <circle cx="8" cy="8" r="6" fill="#fff" stroke={BLACK} strokeWidth="1" />
          {f >= 1 ? <circle cx="8" cy="8" r="6" fill={BLACK} /> : f > 0 && <path d={`M8 8V2A6 6 0 ${f > 0.5 ? 1 : 0} 1 ${x} ${y}z`} fill={BLACK} />}
        </>
      );
    }
    case 'boxes':
      return (
        <>
          {[0, 1, 2, 3].map((i) => (
            <rect key={i} x={i % 2 ? 8.5 : 2} y={i < 2 ? 2 : 8.5} width="5.5" height="5.5" fill={[0, 1, 3, 2][i]! < s.filled ? '#2f6fb5' : LIGHTGRAY} />
          ))}
        </>
      );
    case 'star': {
      const d = 'M8 1.5l1.9 4.1 4.5.5-3.4 3 1 4.4L8 11.3l-3.9 2.2 1-4.4-3.4-3 4.5-.5z';
      return (
        <>
          <defs>
            <clipPath id="dp-star-half">
              <rect x="0" y="0" width="8" height="16" />
            </clipPath>
          </defs>
          <path d={d} fill="#fff" stroke={YELLOW} strokeWidth="1" />
          {s.fill > 0 && <path d={d} fill={YELLOW} clipPath={s.fill < 1 ? 'url(#dp-star-half)' : undefined} />}
        </>
      );
    }
  }
}

export function CfIcon({ set, index }: { set: string; index: number }) {
  const shapes = shapesFor(set);
  const shape = shapes[Math.min(Math.max(index, 0), shapes.length - 1)]!;
  return (
    <svg className="dp-xl__cficon" width="14" height="14" viewBox="0 0 16 16" aria-hidden>
      {draw(shape)}
    </svg>
  );
}
