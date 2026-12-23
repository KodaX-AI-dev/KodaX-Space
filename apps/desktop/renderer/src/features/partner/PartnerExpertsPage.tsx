// The people to hand a task to: who they are, what they need, what they hand back. Choosing one
// starts a new conversation with them in it.

import { useState, type ReactNode } from 'react';
import { ArrowUpRight, Plus } from 'lucide-react';
import type { SpaceExtensionT } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { useAppStore } from '../../store/appStore.js';
import { requestConfirm } from '../../store/confirmStore.js';
import { startNewConversation } from '../../store/newConversation.js';
import { pushToast } from '../../store/toastStore.js';
import { expertVisual, PartnerExpertAvatar } from '../extensions/PartnerExpertAvatar.js';
import { usePartnerExpert } from '../extensions/PartnerExpertProvider.js';
import {
  recordPartnerExpertUsage,
  type PartnerExpertMenuItem,
} from '../extensions/partnerExpertMenu.js';
import { invokeExtensionHost } from '../extensions/SpaceExtensionsProvider.js';
import { usePartnerExpertCatalog } from '../extensions/usePartnerExpertCatalog.js';
import { useSlideTemplate } from '../slides/slideTemplateChoice.js';
import { PartnerDialog } from './PartnerDialog.js';
import { PartnerExpertEditor } from './PartnerExpertEditor.js';
import { PartnerFilter, PartnerPage } from './PartnerPage.js';
import { fillStarter } from './partnerExpertStarter.js';

/** The library that comes with Space. This page shows what is in it; others may have their own. */
export const BUNDLED_LIBRARY = 'kodax.partner-library';
const MINE = 'mine';
const isMine = ({ expert }: PartnerExpertMenuItem): boolean => expert.id.startsWith('user.');
const keyOf = ({ extensionId, expert }: PartnerExpertMenuItem): string =>
  `${extensionId}:${expert.id}`;

function ExpertCard({
  item,
  onOpen,
}: {
  readonly item: PartnerExpertMenuItem;
  readonly onOpen: () => void;
}): JSX.Element {
  const tags = expertVisual(item)?.tags ?? [];
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex min-w-0 gap-3.5 rounded-2xl border border-border-default bg-surface-4 p-4 text-left transition-colors hover:border-accent-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-border"
      data-testid="partner-expert"
    >
      <PartnerExpertAvatar {...item} className="h-12 w-12 text-lg" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-semibold text-fg-primary">
          {item.expert.name}
        </span>
        <span className="mt-1 line-clamp-2 text-[13px] leading-5 text-fg-secondary">
          {item.expert.description}
        </span>
        {tags.length > 0 && (
          <span className="mt-2 block truncate text-xs text-fg-muted">{tags.join(' · ')}</span>
        )}
      </span>
    </button>
  );
}

function Points({
  title,
  items,
}: {
  readonly title: string;
  readonly items: readonly string[];
}): JSX.Element {
  return (
    <section>
      <h3 className="text-[13px] font-semibold text-fg-primary">{title}</h3>
      <ul className="mt-2 space-y-1.5 text-[13px] leading-5 text-fg-secondary">
        {items.map((item) => (
          <li key={item} className="flex gap-2">
            <span className="text-fg-faint" aria-hidden>
              •
            </span>
            {item}
          </li>
        ))}
      </ul>
    </section>
  );
}

function ExpertDialog({
  item,
  actions,
  onUse,
  onClose,
}: {
  readonly item: PartnerExpertMenuItem;
  readonly actions: ReactNode;
  /** With one of the tasks on offer, or none to say it oneself. */
  readonly onUse: (task?: string) => void;
  readonly onClose: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const { name, description, workflow, starterTasks, prompt } = item.expert;
  return (
    <PartnerDialog
      label={name}
      testId="partner-expert-dialog"
      className="max-w-[720px]"
      onClose={onClose}
    >
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-8">
        <div className="flex items-center gap-5 pr-8">
          <PartnerExpertAvatar {...item} className="h-[72px] w-[72px] text-3xl" />
          <div className="min-w-0">
            <h2 className="text-2xl font-semibold tracking-tight text-fg-primary">{name}</h2>
            <p className="mt-1.5 text-sm leading-6 text-fg-secondary">{description}</p>
          </div>
        </div>
        {workflow ? (
          <div className="grid grid-cols-2 gap-x-8 gap-y-6">
            <Points title={t('partner.experts.needs')} items={workflow.inputs} />
            <Points title={t('partner.experts.gives')} items={workflow.deliverables} />
          </div>
        ) : (
          <section>
            <h3 className="text-[13px] font-semibold text-fg-primary">
              {t('partner.experts.how')}
            </h3>
            <p className="mt-2 line-clamp-6 whitespace-pre-wrap text-[13px] leading-6 text-fg-secondary">
              {prompt}
            </p>
          </section>
        )}
        {starterTasks.length > 0 && (
          <section>
            <h3 className="text-[13px] font-semibold text-fg-primary">
              {t('partner.experts.tries')}
            </h3>
            <div className="mt-2 space-y-2">
              {starterTasks.map((task) => (
                <button
                  key={task}
                  type="button"
                  onClick={() => onUse(task)}
                  className="group flex w-full items-start gap-3 rounded-xl bg-surface-2 px-4 py-3 text-left text-[13px] leading-6 text-fg-secondary hover:bg-surface-3 hover:text-fg-primary"
                >
                  <span className="min-w-0 flex-1">{task}</span>
                  <ArrowUpRight
                    className="mt-1 h-4 w-4 shrink-0 text-fg-faint group-hover:text-fg-primary"
                    aria-hidden
                  />
                </button>
              ))}
            </div>
          </section>
        )}
      </div>
      <div className="flex items-center gap-2 border-t border-border-default px-8 py-4">
        {actions}
        <button
          type="button"
          onClick={() => onUse()}
          className="btn-accent ml-auto h-10 rounded-full px-6 text-sm font-medium"
        >
          {t('partner.experts.use')}
        </button>
      </div>
    </PartnerDialog>
  );
}

export function PartnerExpertsPage({
  title,
  leftSidebarOpen,
  onToggleLeftSidebar,
  onManageLibrary,
  libraries,
  onOpenLibrary,
}: {
  readonly title: ReactNode;
  readonly leftSidebarOpen: boolean;
  readonly onToggleLeftSidebar: () => void;
  readonly onManageLibrary: () => void;
  /** Other libraries, each with a page of its own. */
  readonly libraries: readonly SpaceExtensionT[];
  readonly onOpenLibrary: (library: SpaceExtensionT) => void;
}): JSX.Element {
  const { t } = useI18n();
  const { experts, loading, error, refresh } = usePartnerExpertCatalog();
  const binding = usePartnerExpert()?.binding;
  const [category, setCategory] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ from?: PartnerExpertMenuItem; copy: boolean } | null>(
    null,
  );
  const mine = experts.filter(isMine);
  const kinds = [...new Set(experts.flatMap(({ expert }) => expert.category ?? []))];
  const chosen = category === MINE ? mine.length > 0 : kinds.includes(category ?? '');
  const active = chosen ? category : null;
  const shown =
    active === null
      ? [...mine, ...experts.filter((item) => !isMine(item))]
      : active === MINE
        ? mine
        : experts.filter(({ expert }) => expert.category === active);
  const opened = experts.find((item) => keyOf(item) === open);

  const use = async (item: PartnerExpertMenuItem, task?: string): Promise<void> => {
    if (!binding) return;
    const { extensionId, expert } = item;
    startNewConversation();
    useSlideTemplate.getState().choose(null);
    recordPartnerExpertUsage(localStorage, item);
    const projectRoot = useAppStore.getState().currentProjectPath;
    // The expert goes into the new conversation, not into the one that was open until now.
    await binding.setContext({ surface: 'partner', projectRoot, sessionId: null });
    await binding
      .select({
        ...{ extensionId, expertId: expert.id, revision: expert.revision },
        useSkill: Boolean(expert.skillRef),
      })
      .catch(() => {
        // The binding keeps the error, and the composer shows it where the expert would be.
      });
    // By now the composer belongs to the new conversation.
    fillStarter(task ?? '');
  };
  const remove = async ({ extensionId, expert }: PartnerExpertMenuItem): Promise<void> => {
    const sure = await requestConfirm({
      title: t('extensions.expertDeleteTitle'),
      message: t('extensions.expertDeleteConfirm', { name: expert.name }),
      confirmLabel: t('common.delete'),
      danger: true,
    });
    if (!sure) return;
    try {
      await invokeExtensionHost('space.extensions.expert.delete', {
        ...{ extensionId, expertId: expert.id, revision: expert.revision },
      });
      setOpen(null);
      refresh();
    } catch (reason) {
      pushToast(reason instanceof Error ? reason.message : String(reason), 'error');
    }
  };
  const small =
    'h-9 rounded-full px-3 text-[13px] text-fg-secondary hover:bg-hover-bg hover:text-fg-primary';
  // The library that comes with Space keeps what the user writes, or else the first one there is.
  const home = experts.find((item) => item.extensionId === BUNDLED_LIBRARY) ?? experts[0];
  return (
    <PartnerPage
      title={title}
      description={t('partner.experts.description')}
      testId="partner-experts"
      leftSidebarOpen={leftSidebarOpen}
      onToggleLeftSidebar={onToggleLeftSidebar}
      action={
        home && (
          <button
            type="button"
            onClick={() => setEditing({ copy: false })}
            className="btn-accent inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-[13px]"
          >
            <Plus className="h-4 w-4" aria-hidden />
            {t('partner.experts.create')}
          </button>
        )
      }
    >
      {error && (
        <p role="alert" className="mt-6 text-xs text-danger">
          {error}
        </p>
      )}
      {experts.length === 0 && !error && (
        <p role="status" className="mt-10 text-sm text-fg-muted">
          {t(loading ? 'attach.loading' : 'partner.experts.libraryOff')}{' '}
          {!loading && (
            <button
              type="button"
              onClick={onManageLibrary}
              className="text-accent-ink hover:underline"
            >
              {t('extensions.manage')}
            </button>
          )}
        </p>
      )}
      {experts.length > 0 && (
        <PartnerFilter
          label={t('partner.experts.filter')}
          options={[
            [null, t('partner.works.all')],
            ...(mine.length > 0 ? [[MINE, t('partner.experts.mine')] as const] : []),
            ...kinds.map((kind) => [kind, kind] as const),
          ]}
          value={active}
          onChange={setCategory}
        />
      )}
      <div className="mt-6 grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-3">
        {shown.map((item) => (
          <ExpertCard key={keyOf(item)} item={item} onOpen={() => setOpen(keyOf(item))} />
        ))}
      </div>
      {libraries.length > 0 && (
        <p className="mt-8 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-fg-muted">
          {t('partner.experts.otherLibraries')}
          {libraries.map((library) => (
            <button
              key={library.id}
              type="button"
              onClick={() => onOpenLibrary(library)}
              className="text-accent-ink hover:underline"
            >
              {library.name}
            </button>
          ))}
        </p>
      )}
      {opened && !editing && (
        <ExpertDialog
          item={opened}
          onClose={() => setOpen(null)}
          onUse={(task) => void use(opened, task)}
          actions={
            isMine(opened) ? (
              <>
                <button
                  type="button"
                  className={small}
                  onClick={() => setEditing({ from: opened, copy: false })}
                >
                  {t('partner.experts.edit')}
                </button>
                <button type="button" className={small} onClick={() => void remove(opened)}>
                  {t('common.delete')}
                </button>
              </>
            ) : (
              <button
                type="button"
                className={small}
                onClick={() => setEditing({ from: opened, copy: true })}
              >
                {t('partner.experts.copy')}
              </button>
            )
          }
        />
      )}
      {editing && home && (
        <PartnerExpertEditor
          extensionId={editing.from?.extensionId ?? home.extensionId}
          {...(editing.from ? { from: editing.from.expert } : {})}
          copy={editing.copy}
          categories={kinds}
          onClose={() => setEditing(null)}
          onSaved={(expert) => {
            setEditing(null);
            setOpen(null);
            refresh();
            pushToast(t('partner.experts.saved', { name: expert.name }), 'success');
          }}
        />
      )}
    </PartnerPage>
  );
}
