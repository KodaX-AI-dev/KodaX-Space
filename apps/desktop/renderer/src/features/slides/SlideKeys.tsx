// The keys that work in the editor, for whoever would rather not go looking for a button.

import { useI18n } from '../../i18n/I18nProvider.js';
import type { MessageKey } from '../../i18n/messages.js';
import { SlideCard } from './SlideCard.js';

const isMac = (): boolean => /mac/i.test(navigator.platform);
/** A key with Command, the way this computer writes it. */
export const command = (key: string): string => (isMac() ? `⌘${key}` : `Ctrl+${key}`);
export const shifted = (key: string): string => (isMac() ? `⇧⌘${key}` : `Ctrl+Shift+${key}`);
export const alted = (key: string): string => (isMac() ? `⌥⌘${key}` : `Ctrl+Alt+${key}`);

export type KeyGroups = readonly (readonly (readonly [MessageKey, string])[])[];
const keys = (): KeyGroups => [
  [
    ['slides.edit.addText', 'T'],
    ['slides.edit.rect', 'R'],
    ['slides.edit.ellipse', 'O'],
    ['slides.comment.add', alted('M')],
    ['slides.find.title', command('F')],
  ],
  [
    ['slides.edit.undo', command('Z')],
    ['slides.edit.redo', shifted('Z')],
    ['slides.menu.pickAll', command('A')],
    ['slides.edit.duplicate', command('D')],
    ['slides.menu.copyLooks', alted('C')],
    ['slides.menu.pasteLooks', alted('V')],
    ['slides.edit.group', command('G')],
    ['slides.edit.ungroup', shifted('G')],
    ['slides.edit.forward', command(']')],
    ['slides.edit.backward', command('[')],
  ],
  [
    ['slides.edit.bold', command('B')],
    ['slides.edit.italic', command('I')],
    ['slides.edit.underline', command('U')],
  ],
  [
    ['slides.keys.nudge', '← ↑ ↓ →'],
    ['slides.keys.nudgeMore', isMac() ? '⇧ + ← ↑ ↓ →' : 'Shift + ← ↑ ↓ →'],
    ['slides.edit.fits', command('0')],
    ['slides.play.here', command('↵')],
    ['slides.play.start', shifted('↵')],
  ],
];

export function SlideKeys({
  groups = keys(),
  onClose,
}: {
  readonly groups?: KeyGroups;
  readonly onClose: () => void;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <SlideCard title={t('slides.keys.title')} testId="slide-keys" onClose={onClose}>
      <div className="divide-y divide-border-default">
        {groups.map((group) => (
          <dl key={group[0]![0]} className="py-2 first:pt-0 last:pb-0">
            {group.map(([label, key]) => (
              <div key={label} className="flex h-7 items-center justify-between text-[13px]">
                <dt className="text-fg-primary">{t(label)}</dt>
                <dd className="text-xs tabular-nums text-fg-muted">{key}</dd>
              </div>
            ))}
          </dl>
        ))}
      </div>
    </SlideCard>
  );
}
