import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useI18n } from '../../i18n/I18nProvider.js';

/** One thing of a Partner page, looked at up close. Escape or a press beside it closes it. */
export function PartnerDialog({
  label,
  testId,
  className,
  onClose,
  onKeyDown,
  children,
}: {
  readonly label: string;
  readonly testId: string;
  /** How wide it may get. */
  readonly className: string;
  readonly onClose: () => void;
  readonly onKeyDown?: (event: KeyboardEvent) => void;
  readonly children: ReactNode;
}): JSX.Element {
  const { t } = useI18n();
  const root = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    if (!root.current?.contains(before)) root.current?.focus();
    return () => before?.focus();
  }, []);
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 px-8 pb-8 pt-14"
      onPointerDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div
        ref={root}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        data-testid={testId}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return onKeyDown?.(event);
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }}
        className={`relative flex max-h-full w-full flex-col overflow-hidden rounded-3xl bg-surface-4 shadow-2xl outline-none ${className}`}
      >
        {children}
        <button
          type="button"
          onClick={onClose}
          aria-label={t('common.close')}
          className="absolute right-4 top-4 inline-flex h-9 w-9 items-center justify-center rounded-full bg-surface-4 text-fg-secondary hover:bg-hover-bg"
        >
          <X className="h-5 w-5" aria-hidden />
        </button>
      </div>
    </div>
  );
}
