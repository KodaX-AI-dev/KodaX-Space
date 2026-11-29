import { Settings } from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider.js';
import { ArchivedEntry } from './ArchivedEntry.js';

interface SidebarFooterProps {
  readonly onOpenSettings: () => void;
}

/**
 * Persistent application footer shared by every left-sidebar content mode: Archived at the
 * start, Settings at the end. Narrow sidebars drop the labels (styles.css `.sidebar-footer`)
 * instead of clipping them; the accessible names stay.
 */
export function SidebarFooter({ onOpenSettings }: SidebarFooterProps): JSX.Element {
  const { t } = useI18n();

  return (
    <div
      data-testid="left-sidebar-footer"
      className="sidebar-footer flex flex-shrink-0 items-center justify-between gap-1 border-t border-border-default px-2 py-2 text-xs text-fg-muted"
    >
      <ArchivedEntry />
      <button
        type="button"
        onClick={onOpenSettings}
        data-testid="settings-button"
        className="ix-pop inline-flex min-h-8 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-2 py-1 text-sm text-fg-secondary hover:bg-hover-bg hover:text-fg-primary"
        aria-label={t('common.settings')}
        title={t('common.settings')}
      >
        <Settings className="h-4 w-4" strokeWidth={1.75} aria-hidden />
        <span className="sidebar-footer-label">{t('common.settings')}</span>
      </button>
    </div>
  );
}
