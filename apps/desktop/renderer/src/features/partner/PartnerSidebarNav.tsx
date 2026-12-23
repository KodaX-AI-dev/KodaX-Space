import { Blocks, Code2, Layers, LayoutTemplate, Plus, type LucideIcon } from 'lucide-react';
import { useI18n } from '../../i18n/I18nProvider.js';
import { setSpaceSurface } from '../../space-control/semanticActions.js';

export type PartnerPageId = 'works' | 'templates' | 'plugins';

function NavItem({
  Icon,
  label,
  active,
  iconOnly,
  primary = false,
  testId,
  onClick,
}: {
  readonly Icon: LucideIcon;
  readonly label: string;
  /** Omit for an action that is not a place, such as starting something new. */
  readonly active?: boolean;
  readonly iconOnly: boolean;
  readonly primary?: boolean;
  readonly testId: string;
  readonly onClick?: () => void;
}): JSX.Element {
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      title={label}
      aria-pressed={active}
      className={`sidebar-nav-action flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm text-fg-primary hover:bg-hover-bg ${
        active ? 'bg-surface-3' : ''
      } ${primary ? 'partner-nav-primary' : ''}`}
    >
      <Icon className="h-4 w-4 flex-shrink-0" strokeWidth={1.75} aria-hidden />
      <span className={iconOnly ? 'sr-only' : undefined}>{label}</span>
    </button>
  );
}

/** Partner is laid out around work: starting something, everything made, and what it can use. */
export function PartnerSidebarNav({
  rail,
  page,
  onNew,
  onOpenPage,
}: {
  /** Icons only: navigation steps aside while a work is open. */
  readonly rail: boolean;
  readonly page: PartnerPageId | null;
  /** Also the way to the home page, which explains how to pick a folder. */
  readonly onNew: () => void;
  readonly onOpenPage?: (page: PartnerPageId) => void;
}): JSX.Element {
  const { t } = useI18n();
  const place = (id: PartnerPageId, Icon: LucideIcon, label: string): JSX.Element => (
    <NavItem
      testId={`partner-${id}-nav`}
      iconOnly={rail}
      Icon={Icon}
      label={label}
      active={page === id}
      onClick={() => onOpenPage?.(id)}
    />
  );
  return (
    <div
      className={`partner-nav ${rail ? 'flex flex-1 flex-col items-center gap-1 pt-3' : 'space-y-1 p-2'}`}
    >
      <NavItem
        primary
        iconOnly={rail}
        Icon={Plus}
        testId="partner-new-nav"
        label={t('partner.nav.new')}
        onClick={onNew}
      />
      {place('works', Layers, t('partner.works.title'))}
      {place('templates', LayoutTemplate, t('templates.title'))}
      {place('plugins', Blocks, t('extensions.plugins'))}
      {rail && (
        <div className="mt-auto pb-1">
          <NavItem
            testId="partner-to-coder"
            iconOnly
            Icon={Code2}
            label={t('partner.nav.toCoder')}
            onClick={() => setSpaceSurface('code')}
          />
        </div>
      )}
    </div>
  );
}
