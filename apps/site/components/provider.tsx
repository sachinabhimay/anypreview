'use client';
import SearchDialog from '@/components/search';
import { TooltipProvider } from '@/components/ui/tooltip';
import { RootProvider } from 'fumadocs-ui/provider/next';
import { type ReactNode } from 'react';

export function Provider({ children }: { children: ReactNode }) {
  return (
    <RootProvider search={{ SearchDialog }}>
      <TooltipProvider>{children}</TooltipProvider>
    </RootProvider>
  );
}
