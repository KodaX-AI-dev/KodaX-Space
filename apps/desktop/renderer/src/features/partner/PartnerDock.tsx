// What to make, as a row of small things above the line. Like the row at the foot of a Mac's
// screen, they grow as the pointer comes near, and the one under it moves. Left alone, the one that
// the large letters speak of moves. The last one holds everything else.

import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { useI18n } from '../../i18n/I18nProvider.js';
import type { MessageKey } from '../../i18n/messages.js';
import { FloatingPanel, MenuItem } from '../slides/SlidePopover.js';
import { DockObject, type DockObjectId } from './DockObjects.js';
import { pointHomeKind, useAppliedKind, useHomeStage } from './homeTopic.js';
import {
  PARTNER_SMALL_TASKS,
  type PartnerOfficeTaskId,
  type PartnerTaskId,
} from './partnerOfficeTasks.js';
import type { PartnerStarter } from './usePartnerStarter.js';

const LINGER_MS = 500;
/** How much larger something becomes with the pointer this far from its middle. */
const swell = (distance: number): number => 1 + 0.72 * Math.exp(-((distance / 62) ** 2));
const WORKS = ['slides', 'document', 'spreadsheet', 'whiteboard'] as const;
const OTHERS: readonly (readonly [PartnerTaskId, MessageKey])[] = [
  ['review', 'partner.office.review.title'],
  ...PARTNER_SMALL_TASKS.map(({ id }) => [id, `partner.welcome.${id}.title`] as const),
];

export function PartnerDock({ starter }: { readonly starter: PartnerStarter }): JSX.Element {
  const { t } = useI18n();
  const row = useRef<HTMLDivElement | null>(null);
  const more = useRef<HTMLButtonElement | null>(null);
  const [under, setUnder] = useState<DockObjectId | null>(null);
  const meant = useAppliedKind();
  const spokenOf = useHomeStage((state) => state.example?.kind ?? null);
  const live = under ?? meant ?? spokenOf;
  const [isOpen, setOpen] = useState(false);
  const leaving = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const point = (id: DockObjectId): void => {
    clearTimeout(leaving.current);
    setUnder(id);
    pointHomeKind(id === 'more' ? null : id);
  };
  /** Sizes are written to the page directly; the pointer moves too often to draw it all anew. */
  const reach = (x: number | null): void => {
    for (const button of row.current?.querySelectorAll<HTMLElement>('button') ?? []) {
      const { left, width } = button.getBoundingClientRect();
      const size = x === null ? 1 : swell(x - (left + width / 2));
      button.style.setProperty('--swell', size.toFixed(3));
    }
  };
  // Not at once, so that a slip of the pointer does not cut the demonstration short.
  const leave = (): void => {
    reach(null);
    setUnder(null);
    clearTimeout(leaving.current);
    leaving.current = setTimeout(() => pointHomeKind(null), LINGER_MS);
  };
  useEffect(
    () => () => {
      clearTimeout(leaving.current);
      pointHomeKind(null);
    },
    [],
  );
  const other = OTHERS.find(([id]) => id === starter.task);
  const move = (event: PointerEvent): void => {
    if (event.pointerType === 'mouse') reach(event.clientX);
  };
  const face = (id: DockObjectId, label: string): JSX.Element => (
    <>
      <DockObject id={id} />
      <span>{label}</span>
    </>
  );
  const common = (id: DockObjectId) => ({
    type: 'button' as const,
    className: 'partner-dock-item no-ix',
    'data-live': live === id,
    onPointerEnter: () => point(id),
    onFocus: () => point(id),
    onBlur: leave,
  });
  return (
    <div
      ref={row}
      className="partner-dock"
      role="group"
      aria-label={t('partner.welcome.starters')}
      data-testid="partner-kinds"
      data-away={under === null}
      data-chosen={starter.task !== null}
      onPointerMove={move}
      onPointerLeave={leave}
      style={{ '--swell': 1 } as CSSProperties}
    >
      {WORKS.map((id: PartnerOfficeTaskId & DockObjectId) => {
        const isOffered = starter.can(id);
        return (
          <button
            key={id}
            {...common(id)}
            data-kind={id}
            disabled={starter.blocked || !isOffered}
            aria-pressed={starter.task === id}
            aria-label={t(`partner.office.${id}.title`)}
            title={
              isOffered || starter.status === 'loading'
                ? t(`partner.office.${id}.description`)
                : t('partner.welcome.taskUnavailable')
            }
            onClick={() => starter.choose(id)}
          >
            {face(id, t(`partner.works.${id}`))}
          </button>
        );
      })}
      <button
        ref={more}
        {...common('more')}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-pressed={other !== undefined}
        onClick={() => setOpen(!isOpen)}
        data-testid="partner-dock-more"
      >
        {face('more', other ? t(other[1]) : t('partner.home.more'))}
      </button>
      {isOpen && (
        <FloatingPanel
          near={() => more.current!.getBoundingClientRect()}
          side="right"
          owner={more}
          onClose={() => setOpen(false)}
          testId="partner-starter-tasks"
          className="w-52 !p-1.5"
        >
          {OTHERS.map(([id, label]) => (
            <MenuItem
              key={id}
              label={t(label)}
              disabled={starter.blocked || !starter.can(id)}
              onClick={() => {
                setOpen(false);
                starter.choose(id);
              }}
            />
          ))}
        </FloatingPanel>
      )}
    </div>
  );
}
