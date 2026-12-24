import { useState } from 'react';
import { useI18n } from '../../i18n/I18nProvider.js';

/** Says where one is, and goes to where one wants to be. */
export function PlaceField({
  value,
  onGo,
  onLeave,
}: {
  readonly value: string;
  readonly onGo: (text: string) => void;
  readonly onLeave: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const [text, setText] = useState<string | null>(null);
  return (
    <input
      className="sheet-place"
      value={text ?? value}
      aria-label={t('sheets.place')}
      title={t('sheets.place')}
      onFocus={(event) => {
        setText(value);
        event.target.select();
      }}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => setText(null)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Escape') {
          event.currentTarget.blur();
          onLeave();
        }
        if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
        const wanted = event.currentTarget.value;
        event.currentTarget.blur();
        onGo(wanted);
      }}
    />
  );
}
