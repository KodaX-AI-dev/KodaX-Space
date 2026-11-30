import { useLayoutEffect, useRef, useState } from 'react';
import { Settings } from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider.js';
import { ArchivedEntry } from './ArchivedEntry.js';

interface SidebarFooterProps {
  readonly onOpenSettings: () => void;
}

/**
 * Persistent application footer shared by every left-sidebar content mode: Archived at the
 * start, Settings at the end. The labels stay only while both entries fit beside each other
 * with them; otherwise the icons, the count and the attention mark remain and the accessible
 * names stay. How much width the labels need follows the platform fonts (the app ships none),
 * so the footer measures its own entries instead of assuming a sidebar width.
 */
export function SidebarFooter({ onOpenSettings }: SidebarFooterProps): JSX.Element {
  const { t } = useI18n();
  const footerRef = useRef<HTMLDivElement>(null);
  const [labelsHidden, setLabelsHidden] = useState(false);

  useLayoutEffect(() => {
    const footer = footerRef.current;
    if (!footer) return;
    const measure = () => {
      // Labels shown for this synchronous read only; nothing is painted before they go again.
      footer.classList.add('sidebar-footer--measure');
      const style = getComputedStyle(footer);
      const entries = [...footer.children].map((entry) => entry.getBoundingClientRect().width);
      const needed =
        entries.reduce((sum, width) => sum + width, 0) +
        (entries.length - 1) * parseFloat(style.columnGap);
      const available =
        footer.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      footer.classList.remove('sidebar-footer--measure');
      setLabelsHidden(needed > available);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    // The entries change width with the count, the attention mark and the locale.
    const observer = new ResizeObserver(measure);
    observer.observe(footer);
    for (const entry of footer.children) observer.observe(entry);
    return () => observer.disconnect();
  }, [t]);

  return (
    <div
      ref={footerRef}
      data-testid="left-sidebar-footer"
      data-labels={labelsHidden ? 'hidden' : 'shown'}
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
