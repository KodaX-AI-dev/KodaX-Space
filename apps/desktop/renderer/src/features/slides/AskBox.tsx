// Asking the agent for a change right in the bar at the foot, the same way in every editor.

import { useState, type RefObject } from 'react';
import { ArrowUp, LoaderCircle, Sparkles } from 'lucide-react';
import { useI18n } from '../../i18n/I18nProvider.js';

/** Says it to the agent from here, for when the conversation is out of sight. */
export function AskField({
  field,
  placeholder,
  working,
  onAsk,
}: {
  readonly field: RefObject<HTMLInputElement | null>;
  readonly placeholder: string;
  readonly working: boolean;
  readonly onAsk: (text: string) => void;
}): JSX.Element {
  const { t } = useI18n();
  const [text, setText] = useState('');
  const send = (): void => {
    if (text.trim() === '' || working) return;
    onAsk(text.trim());
    setText('');
  };
  return (
    <span className="ask-field flex h-8 w-[300px] items-center gap-1 rounded-lg bg-surface-2 pl-3 pr-1 focus-within:ring-1 focus-within:ring-accent-border">
      <input
        ref={field}
        value={text}
        maxLength={4000}
        placeholder={working ? t('slides.edit.asking') : placeholder}
        aria-label={t('slides.edit.ask')}
        data-testid="slide-ask"
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) send();
          if (event.key === 'Escape') event.currentTarget.blur();
        }}
        className="min-w-0 flex-1 bg-transparent text-[13px] text-fg-primary outline-none placeholder:text-fg-muted"
      />
      {working ? (
        <LoaderCircle className="mr-1.5 h-4 w-4 animate-spin text-fg-muted" aria-hidden />
      ) : (
        <button
          type="button"
          disabled={text.trim() === ''}
          onClick={send}
          aria-label={t('slides.edit.askSend')}
          className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-accent text-accent-fg disabled:opacity-30"
        >
          <ArrowUp className="h-3.5 w-3.5" aria-hidden />
        </button>
      )}
    </span>
  );
}

/** A button that opens into a line to write in, right where it is. */
export function AskAgent({
  asking,
  onAsking,
  ...ask
}: Parameters<typeof AskField>[0] & {
  readonly asking: boolean;
  readonly onAsking: (on: boolean) => void;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <span
      className="ask-agent"
      data-open={asking}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget) && ask.field.current?.value === '')
          onAsking(false);
      }}
    >
      {asking ? (
        <AskField {...ask} />
      ) : (
        <button
          type="button"
          onClick={() => onAsking(true)}
          className="slide-tool slide-tool--ask"
          data-testid="ask-agent"
        >
          <Sparkles className="h-4 w-4" strokeWidth={1.75} aria-hidden />
          {t('slides.edit.askAgent')}
        </button>
      )}
    </span>
  );
}
