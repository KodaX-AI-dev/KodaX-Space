import { useEffect, useRef } from 'react';
import {
  BookOpenText,
  FileText,
  Presentation,
  Table2,
  Workflow,
  type LucideIcon,
} from 'lucide-react';
import { useI18n } from '../../i18n/I18nProvider.js';
import { useAppStore } from '../../store/appStore.js';
import { pointHomeKind } from './homeTopic.js';
import { PartnerStage } from './partnerParts.js';
import {
  PARTNER_OFFICE_TASKS,
  PARTNER_SMALL_TASKS,
  type PartnerOfficeTaskId,
} from './partnerOfficeTasks.js';
import type { PartnerStarter } from './usePartnerStarter.js';

const LINGER_MS = 500;
const TASK_ICONS: Readonly<Record<PartnerOfficeTaskId, LucideIcon>> = {
  slides: Presentation,
  document: FileText,
  spreadsheet: Table2,
  whiteboard: Workflow,
  review: BookOpenText,
};

export function PartnerHomeTitle(): JSX.Element {
  const { t } = useI18n();
  return (
    <h1 className="partner-home-title" data-testid="partner-welcome">
      {t('partner.home.title')}
    </h1>
  );
}

/** What to make, chosen inside the composer itself. Pointing at one shows it being made above. */
export function PartnerKindTabs({ starter }: { readonly starter: PartnerStarter }): JSX.Element {
  const { t } = useI18n();
  const leaving = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const point = ({ target }: { readonly target: EventTarget }): void => {
    const kind = (target as HTMLElement).closest<HTMLElement>('[data-kind]')?.dataset.kind;
    if (!kind) return;
    clearTimeout(leaving.current);
    pointHomeKind(kind as PartnerOfficeTaskId);
  };
  // Not at once, so that a slip of the pointer does not cut the demonstration short.
  const leave = (): void => {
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
  return (
    <div
      className="-mx-1.5 flex flex-wrap gap-1"
      role="group"
      aria-label={t('partner.welcome.starters')}
      data-testid="partner-kinds"
      onMouseOver={point}
      onMouseLeave={leave}
      onFocus={point}
      onBlur={leave}
    >
      {PARTNER_OFFICE_TASKS.map(({ id }) => {
        const Icon = TASK_ICONS[id];
        const available = starter.can(id);
        return (
          <button
            key={id}
            type="button"
            data-kind={id}
            disabled={starter.blocked || !available}
            aria-pressed={starter.task === id}
            title={
              available || starter.status === 'loading'
                ? t(`partner.office.${id}.description`)
                : t('partner.welcome.taskUnavailable')
            }
            onClick={() => starter.choose(id)}
            className="inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] text-fg-secondary transition-colors hover:bg-hover-bg hover:text-fg-primary disabled:opacity-50 aria-pressed:bg-accent-soft aria-pressed:font-medium aria-pressed:text-accent-ink"
          >
            <Icon className="h-4 w-4" strokeWidth={1.6} aria-hidden />
            {t(`partner.office.${id}.title`)}
          </button>
        );
      })}
    </div>
  );
}

function SmallTasks({ starter }: { readonly starter: PartnerStarter }): JSX.Element {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap justify-center gap-x-1 gap-y-1 text-[13px]">
      {PARTNER_SMALL_TASKS.map(({ id }) => (
        <button
          key={id}
          type="button"
          disabled={starter.blocked || !starter.can(id)}
          aria-pressed={starter.task === id}
          title={t(`partner.welcome.${id}.description`)}
          onClick={() => starter.choose(id)}
          className="rounded-full px-3 py-1.5 text-fg-muted transition-colors hover:bg-hover-bg hover:text-fg-primary disabled:opacity-50 aria-pressed:bg-accent-soft aria-pressed:font-medium aria-pressed:text-accent-ink"
        >
          {t(`partner.welcome.${id}.title`)}
        </button>
      ))}
    </div>
  );
}

/** The stage above the composer and the line below it; `partner.css` places them. */
export function PartnerHomeSections({
  starter,
}: {
  readonly starter: PartnerStarter;
}): JSX.Element {
  const { t } = useI18n();
  const project = useAppStore((state) => state.currentProjectPath);
  return (
    <>
      <PartnerStage task={starter.task} />
      <div className="partner-home-more" data-testid="partner-starter-tasks">
        <SmallTasks starter={starter} />
        {starter.error && (
          <p role="alert" className="mt-3 text-center text-xs text-danger">
            {starter.error}
          </p>
        )}
        {starter.status === 'preparing' && (
          <p role="status" className="sr-only">
            {t('partner.welcome.preparing')}
          </p>
        )}
        {!project && (
          <p className="mt-3 text-center text-xs text-fg-muted">
            {t('partner.welcome.openFolderFirst')}
          </p>
        )}
      </div>
    </>
  );
}
