/** The side panel's open state and tab. */
import { useCallback, useState } from 'react';
import type { SidebarTab } from '../Sidebar';

export function useSidebarState(defaultSidebar: boolean | SidebarTab) {
  const [open, setOpen] = useState(!!defaultSidebar);
  const [tab, setTab] = useState<SidebarTab>(typeof defaultSidebar === 'string' ? defaultSidebar : 'pages');
  const toggle = useCallback((next?: boolean, nextTab?: SidebarTab) => {
    setOpen((o) => next ?? !o);
    if (nextTab) setTab(nextTab);
  }, []);
  return { open, tab, toggle, setTab };
}
