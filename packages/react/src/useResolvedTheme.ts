import { useEffect, useState } from 'react';
import type { ResolvedTheme, ThemeMode } from './types';

const query = '(prefers-color-scheme: dark)';

export function useResolvedTheme(mode: ThemeMode): ResolvedTheme {
  const [systemDark, setSystemDark] = useState(
    () => typeof matchMedia !== 'undefined' && matchMedia(query).matches,
  );
  useEffect(() => {
    if (mode !== 'auto' || typeof matchMedia === 'undefined') return;
    const mq = matchMedia(query);
    const onChange = () => setSystemDark(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [mode]);
  if (mode === 'auto') return systemDark ? 'dark' : 'light';
  return mode;
}
