import { useId, useState } from 'react';
import type { AskUserHandoffReply } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import type { HandoffPayload } from './askUserQuestionRules.js';

export function AskUserHandoffContent({
  handoff,
  busy,
  error,
  errorId,
  onReply,
}: {
  readonly handoff: HandoffPayload;
  readonly busy: boolean;
  readonly error: string | null;
  readonly errorId: string;
  readonly onReply: (reply: AskUserHandoffReply) => void;
}): JSX.Element {
  const { t } = useI18n();
  const noteId = useId();
  const [note, setNote] = useState('');

  const submit = (status: AskUserHandoffReply['status']): void => {
    const trimmed = note.trim();
    onReply({
      status,
      ...(trimmed.length > 0 ? { note: trimmed } : {}),
    });
  };

  return (
    <div className="space-y-3" data-testid="ask-user-handoff-content">
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded border border-warn/40 bg-warn/10 px-1.5 py-0.5 text-[11px] font-semibold text-warn">
            {t('askUser.handoff.badge')}
          </span>
          {handoff.category && (
            <span className="rounded border border-border-default bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] text-fg-secondary">
              {handoff.category}
            </span>
          )}
        </div>
        <div className="text-sm font-semibold text-fg-primary break-words">{handoff.reason}</div>
        {handoff.target && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-fg-secondary">
            <span className="text-fg-muted">{t('askUser.handoff.target')}</span>
            <code className="rounded border border-border-strong bg-surface-2 px-1.5 py-0.5 font-mono text-fg-primary break-all">
              {handoff.target}
            </code>
          </div>
        )}
      </div>

      {handoff.instructions && (
        <div className="rounded-lg border border-border-default bg-surface-2/80 px-3 py-2 text-xs text-fg-secondary">
          <div className="font-medium text-fg-primary">{t('askUser.handoff.instructions')}</div>
          <div className="mt-1 whitespace-pre-wrap break-words leading-relaxed">
            {handoff.instructions}
          </div>
        </div>
      )}

      <div className="space-y-1">
        <label htmlFor={noteId} className="block text-xs font-medium text-fg-secondary">
          {t('askUser.handoff.noteLabel')}
        </label>
        <textarea
          id={noteId}
          rows={2}
          value={note}
          disabled={busy}
          onChange={(event) => setNote(event.target.value)}
          placeholder={t('askUser.handoff.notePlaceholder')}
          className="w-full rounded-lg border border-border-strong bg-surface px-3 py-2 text-xs text-fg-primary placeholder:text-fg-muted focus:border-accent-ink focus:outline-none disabled:opacity-60"
        />
      </div>

      {error && (
        <div
          id={errorId}
          role="alert"
          className="rounded-md border border-danger/35 bg-danger/10 px-2.5 py-1.5 text-xs text-danger"
        >
          {error}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-default pt-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-ask-user-primary-focus
            data-testid="handoff-complete-btn"
            disabled={busy}
            onClick={() => submit('completed')}
            className="btn-accent rounded-lg px-3 py-1.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy ? t('askUser.handoff.submitting') : t('askUser.handoff.complete')}
          </button>
          <button
            type="button"
            data-testid="handoff-failed-btn"
            disabled={busy}
            onClick={() => submit('failed')}
            className="rounded-lg border border-danger/40 bg-surface px-3 py-1.5 text-xs font-medium text-danger hover:bg-danger/10 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {t('askUser.handoff.failed')}
          </button>
        </div>
        <button
          type="button"
          data-testid="handoff-cancel-btn"
          disabled={busy}
          onClick={() => submit('cancelled')}
          className="rounded-lg border border-border-strong bg-surface px-3 py-1.5 text-xs font-medium text-fg-secondary hover:bg-hover-bg disabled:cursor-not-allowed disabled:opacity-60"
        >
          {t('askUser.handoff.cancel')}
        </button>
      </div>
    </div>
  );
}
