import { useEffect, useRef, useState } from 'react';
import { BookPlus, Check, Loader2 } from 'lucide-react';
import { ViewportTooltip } from '../../components/ViewportTooltip.js';
import { useI18n } from '../../i18n/I18nProvider.js';
import { useAppStore } from '../../store/appStore.js';
import { pushToast } from '../../store/toastStore.js';
import { useProductBodyPreview } from '../session/messages/ProductItemBody.js';
import {
  useWritableProjectWikis,
  type WritableWikiTarget,
} from './wikiMountsStore.js';

export interface SaveToWikiButtonProps {
  readonly text: string;
  readonly messageId?: string;
  readonly className: string;
  /** Optional overrides for SSR/unit tests without Electron IPC. */
  readonly sessionIdOverride?: string | null;
  readonly writableWikisOverride?: readonly WritableWikiTarget[];
  readonly initialMenuOpen?: boolean;
}

export function SaveToWikiButton({
  text,
  messageId,
  className,
  sessionIdOverride,
  writableWikisOverride,
  initialMenuOpen = false,
}: SaveToWikiButtonProps): JSX.Element {
  const { t } = useI18n();
  const storeSessionId = useAppStore((s) => s.currentSessionId);
  const storeWritableWikis = useWritableProjectWikis();
  const preview = useProductBodyPreview();

  const sessionId = sessionIdOverride !== undefined ? sessionIdOverride : storeSessionId;
  const writableWikis = writableWikisOverride ?? storeWritableWikis;

  const [menuOpen, setMenuOpen] = useState(initialMenuOpen);
  const [saving, setSaving] = useState(false);
  const [savedOnce, setSavedOnce] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const hasWritable = writableWikis.length > 0;
  const disabled = !hasWritable || !sessionId || saving || (preview !== undefined && !preview.copyable);
  const label = hasWritable ? t('wiki.saveToKb') : t('wiki.saveToKbNoWritable');

  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (event: MouseEvent): void => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [menuOpen]);

  async function submitSave(target: WritableWikiTarget): Promise<void> {
    const bridge = window.kodaxSpace;
    if (!bridge || !sessionId) return;
    setMenuOpen(false);
    setSaving(true);
    try {
      const fullText = preview ? await preview.read() : text;
      const content = (fullText ?? text).trim();
      if (!content) return;
      const res = await bridge.invoke('wiki.saveFromMessage', {
        sessionId,
        wikiId: target.id,
        messageContent: content,
        ...(messageId ? { messageId } : {}),
      });
      if (!res.ok) {
        pushToast(t('wiki.saveToKbFailed', { reason: res.error.message }), 'error');
        return;
      }
      if (!res.data.accepted) {
        pushToast(
          t('wiki.saveToKbFailed', { reason: res.data.reason ?? 'not accepted' }),
          'error',
        );
        return;
      }
      setSavedOnce(true);
      setTimeout(() => setSavedOnce(false), 1800);
      pushToast(
        t(res.data.queued ? 'wiki.saveToKbQueued' : 'wiki.saveToKbStarted', {
          name: res.data.wikiName,
        }),
        'success',
      );
    } catch (err) {
      pushToast(
        t('wiki.saveToKbFailed', {
          reason: err instanceof Error ? err.message : String(err),
        }),
        'error',
      );
    } finally {
      setSaving(false);
    }
  }

  function handleClick(): void {
    if (disabled) return;
    if (writableWikis.length === 1 && writableWikis[0]) {
      void submitSave(writableWikis[0]);
      return;
    }
    setMenuOpen((open) => !open);
  }

  return (
    <div ref={containerRef} className="relative inline-flex">
      <ViewportTooltip content={label} className="inline-flex">
        <button
          type="button"
          data-testid="message-save-to-wiki"
          disabled={disabled}
          aria-expanded={writableWikis.length > 1 ? menuOpen : undefined}
          onClick={handleClick}
          className={`${className} disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-fg-muted`}
          aria-label={label}
        >
          {saving ? (
            <Loader2 className="h-3 w-3 animate-spin" strokeWidth={2} aria-hidden />
          ) : savedOnce ? (
            <Check className="h-3 w-3 text-ok" strokeWidth={2.5} aria-hidden />
          ) : (
            <BookPlus className="h-3 w-3" strokeWidth={2} aria-hidden />
          )}
        </button>
      </ViewportTooltip>

      {menuOpen && writableWikis.length > 1 && (
        <div
          role="menu"
          data-testid="message-save-to-wiki-menu"
          className="absolute bottom-full left-0 z-30 mb-1.5 min-w-[200px] max-w-[280px] rounded-lg border border-border-default bg-surface p-1 shadow-lg"
        >
          <div className="px-2 py-1 text-[10px] font-medium text-fg-muted">
            {t('wiki.saveToKbChooseWiki')}
          </div>
          {writableWikis.map((wiki) => (
            <button
              key={wiki.id}
              type="button"
              role="menuitem"
              data-testid={`message-save-to-wiki-option-${wiki.id}`}
              onClick={() => void submitSave(wiki)}
              className="flex w-full flex-col rounded-md px-2 py-1.5 text-left text-[11px] text-fg-primary hover:bg-hover-bg"
            >
              <span className="truncate font-medium">{wiki.name}</span>
              {wiki.description && (
                <span className="truncate text-[10px] text-fg-muted">{wiki.description}</span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
