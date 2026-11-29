import React from 'react';

export type RegionState = 'loading' | 'empty' | 'error' | 'full';

interface DataRegionProps {
  state: RegionState;
  skeleton?: React.ReactNode;
  emptyMedia?: React.ReactNode;
  emptyTitle: string;
  emptyDescription?: string;
  emptyAction?: React.ReactNode;
  errorMessage?: string;
  onRetry?: () => void;
  children: React.ReactNode;
}

export function DataRegion({
  state,
  skeleton,
  emptyMedia,
  emptyTitle,
  emptyDescription,
  emptyAction,
  errorMessage,
  onRetry,
  children
}: DataRegionProps): React.JSX.Element {
  if (state === 'loading') {
    return (
      <div aria-busy="true" aria-live="polite">
        {skeleton ?? (
          <div className="space-y-3 py-2">
            <div className="rubi-skeleton h-14 w-full" />
            <div className="rubi-skeleton h-14 w-full" />
            <div className="rubi-skeleton h-14 w-4/5" />
          </div>
        )}
      </div>
    );
  }

  if (state === 'error') {
    return (
      <div
        role="alert"
        className="rubi-surface p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
      >
        <div className="space-y-1">
          <p className="text-sm font-medium text-error">{errorMessage || 'Could not load data.'}</p>
        </div>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="rubi-btn-secondary h-10 px-4 text-sm self-start sm:self-auto"
          >
            Try again
          </button>
        )}
      </div>
    );
  }

  if (state === 'empty') {
    return (
      <div className="rubi-surface p-8 text-center flex flex-col items-center justify-center gap-3">
        {emptyMedia && <div className="mb-1">{emptyMedia}</div>}
        <p className="text-token-base font-medium text-ink">{emptyTitle}</p>
        {emptyDescription && <p className="text-token-sm text-muted max-w-md">{emptyDescription}</p>}
        {emptyAction && <div className="pt-1">{emptyAction}</div>}
      </div>
    );
  }

  return <>{children}</>;
}
