import type { ReactNode } from 'react';
import { SidebarToggleButton } from '../../shell/SidebarToggleButton.js';

/** The frame of a full Partner page that takes the place of the conversation. */
export function PartnerPage({
  title,
  description,
  action,
  testId,
  leftSidebarOpen,
  onToggleLeftSidebar,
  children,
}: {
  /** A name, or the tabs that name it. */
  readonly title: ReactNode;
  readonly description?: string;
  /** The one thing to do on this page, beside its title. */
  readonly action?: ReactNode;
  readonly testId: string;
  readonly leftSidebarOpen: boolean;
  readonly onToggleLeftSidebar: () => void;
  readonly children: ReactNode;
}): JSX.Element {
  return (
    <main
      className="center-pane flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto bg-surface"
      data-testid={testId}
    >
      <div className="flex h-12 shrink-0 items-center px-4">
        <SidebarToggleButton
          side="left"
          open={leftSidebarOpen}
          onClick={onToggleLeftSidebar}
          testId={`${testId}-sidebar-toggle`}
        />
      </div>
      <div className="mx-auto w-full max-w-[1120px] px-8 pb-16 pt-3">
        <div className="flex items-start justify-between gap-6">
          <div className="min-w-0">
            {typeof title === 'string' ? (
              <h1 className="text-2xl font-semibold tracking-tight text-fg-primary">{title}</h1>
            ) : (
              title
            )}
            {description && <p className="mt-2 text-sm text-fg-muted">{description}</p>}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </div>
        {children}
      </div>
    </main>
  );
}

/** The parts of a page that name it, in the place of its title. */
export function PartnerPageTabs<T extends string>({
  label,
  tabs,
  tab,
  onTab,
}: {
  readonly label: string;
  readonly tabs: readonly (readonly [T, string])[];
  readonly tab: T;
  readonly onTab: (tab: T) => void;
}): JSX.Element {
  return (
    <div role="tablist" aria-label={label} className="flex items-baseline gap-6">
      {tabs.map(([id, name]) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={tab === id}
          onClick={() => onTab(id)}
          className="text-2xl font-semibold tracking-tight text-fg-faint transition-colors hover:text-fg-secondary aria-selected:text-fg-primary"
        >
          {name}
        </button>
      ))}
    </div>
  );
}

/** Narrows a page down to one kind of what is on it. */
export function PartnerFilter<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  readonly label: string;
  /** Null is everything. */
  readonly options: readonly (readonly [T | null, string])[];
  readonly value: T | null;
  readonly onChange: (value: T | null) => void;
}): JSX.Element {
  return (
    <div className="mt-5 flex flex-wrap gap-1.5" role="group" aria-label={label}>
      {options.map(([id, name]) => (
        <button
          key={id ?? ''}
          type="button"
          aria-pressed={value === id}
          onClick={() => onChange(id)}
          className="rounded-full px-3 py-1.5 text-xs text-fg-secondary hover:bg-hover-bg aria-pressed:bg-surface-3 aria-pressed:text-fg-primary"
        >
          {name}
        </button>
      ))}
    </div>
  );
}
