import { cn } from '@lib/utils';
import type { ReactNode } from 'react';

export default function Divider({ children, className }: { children?: ReactNode; className?: string }) {
  return (
    <div className={cn('section-divider my-3 flex items-center gap-3', className)}>
      {children ? (
        <>
          <h2 className="section-divider-title flex shrink-0 items-center gap-2 font-semibold text-muted-foreground text-sm tracking-widest">
            <span className="size-1.5 shrink-0 rotate-45 bg-primary/80" aria-hidden="true" />
            {children}
          </h2>
          <span className="section-divider-line h-px grow bg-border/80" />
        </>
      ) : (
        <span className="section-divider-line h-px grow bg-border/80" />
      )}
    </div>
  );
}
