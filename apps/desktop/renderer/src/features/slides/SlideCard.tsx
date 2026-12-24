import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { useI18n } from '../../i18n/I18nProvider.js';
import { Tool } from './slideControls.js';

/** A card under the view bar that stays open while the pages behind it are looked at. */
export function SlideCard({
  title,
  testId,
  onClose,
  children,
}: {
  readonly title: string;
  readonly testId: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <section
      className="slides-card"
      aria-label={title}
      data-testid={testId}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
        event.stopPropagation();
        onClose();
      }}
    >
      <header className="flex items-center justify-between pb-2">
        <h2 className="text-[13px] font-medium text-fg-primary">{title}</h2>
        <Tool label={t('common.close')} Icon={X} onClick={onClose} />
      </header>
      <div className="min-h-0 overflow-y-auto">{children}</div>
    </section>
  );
}
