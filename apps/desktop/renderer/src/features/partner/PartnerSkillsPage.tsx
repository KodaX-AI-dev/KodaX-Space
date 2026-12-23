// Ways of working the agent can be told to follow. Choosing one names it in the composer.

import { useState, type ReactNode } from 'react';
import { Plus, Puzzle } from 'lucide-react';
import type { SkillMeta } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { useAppStore } from '../../store/appStore.js';
import { pushToast } from '../../store/toastStore.js';
import { skillSlashInsertText } from '../../shell/skillSlash.js';
import { MenuItem, SlidePopover } from '../slides/SlidePopover.js';
import { PartnerDialog } from './PartnerDialog.js';
import { PartnerPage } from './PartnerPage.js';
import { skillText } from './partnerSkillText.js';
import { usePartnerSkills } from './usePartnerSkills.js';

const MAKES_SKILLS = 'skill-creator';

function SkillCard({
  skill,
  onOpen,
}: {
  readonly skill: SkillMeta;
  readonly onOpen: () => void;
}): JSX.Element {
  const { effectiveLocale } = useI18n();
  const words = skillText(skill.name, effectiveLocale);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex min-w-0 gap-3 rounded-xl border border-border-default bg-surface-4 p-4 text-left transition-colors hover:border-accent-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-border"
      data-testid="partner-skill"
    >
      <Puzzle className="mt-0.5 h-5 w-5 shrink-0 text-accent-ink" strokeWidth={1.6} aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-fg-primary">
          {words?.name ?? skill.name}
        </span>
        <span className="mt-1 line-clamp-2 text-xs leading-5 text-fg-muted">
          {words?.about ?? skill.description}
        </span>
      </span>
    </button>
  );
}

function SkillDialog({
  skill,
  onUse,
  onOpenFolder,
  onClose,
}: {
  readonly skill: SkillMeta;
  readonly onUse: () => void;
  readonly onOpenFolder: () => void;
  readonly onClose: () => void;
}): JSX.Element {
  const { t, effectiveLocale } = useI18n();
  const words = skillText(skill.name, effectiveLocale);
  const name = words?.name ?? skill.name;
  return (
    <PartnerDialog
      label={name}
      testId="partner-skill-dialog"
      className="max-w-[560px]"
      onClose={onClose}
    >
      <div className="min-h-0 flex-1 overflow-y-auto p-8">
        <h2 className="pr-8 text-2xl font-semibold tracking-tight text-fg-primary">{name}</h2>
        <p className="mt-3 text-sm leading-6 text-fg-secondary">
          {words?.about ?? skill.description}
        </p>
        <dl className="mt-6 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-[13px] leading-6">
          <dt className="text-fg-muted">{t('partner.skills.callName')}</dt>
          <dd className="break-all text-fg-secondary">{skill.name}</dd>
          <dt className="text-fg-muted">{t('partner.skills.from')}</dt>
          <dd className="text-fg-secondary">{t(`partner.skills.source.${skill.source}`)}</dd>
        </dl>
      </div>
      <div className="flex items-center border-t border-border-default px-8 py-4">
        {(skill.source === 'user' || skill.source === 'project') && (
          <button
            type="button"
            onClick={onOpenFolder}
            className="h-9 rounded-full px-3 text-[13px] text-fg-secondary hover:bg-hover-bg hover:text-fg-primary"
          >
            {t('settings.skills.openFolder')}
          </button>
        )}
        <button
          type="button"
          onClick={onUse}
          className="btn-accent ml-auto h-10 rounded-full px-6 text-sm font-medium"
        >
          {t('partner.skills.use')}
        </button>
      </div>
    </PartnerDialog>
  );
}

export function PartnerSkillsPage({
  title,
  leftSidebarOpen,
  onToggleLeftSidebar,
  onUsed,
}: {
  readonly title: ReactNode;
  readonly leftSidebarOpen: boolean;
  readonly onToggleLeftSidebar: () => void;
  /** The skill is named in the composer; the page steps aside. */
  readonly onUsed: () => void;
}): JSX.Element {
  const { t, effectiveLocale } = useI18n();
  const projectRoot = useAppStore((state) => state.currentProjectPath);
  const { skills, loading, error, refresh } = usePartnerSkills();
  const [open, setOpen] = useState<SkillMeta | null>(null);
  const [adding, setAdding] = useState(false);
  const known = (skill: SkillMeta): boolean => skillText(skill.name, effectiveLocale) !== undefined;
  const builtin = skills.filter((skill) => skill.source === 'builtin');
  const groups = [
    ['partner.skills.mine', skills.filter((skill) => skill.source !== 'builtin')],
    ['partner.skills.office', builtin.filter(known)],
    ['partner.skills.others', builtin.filter((skill) => !known(skill))],
  ] as const;

  const use = (name: string): void => {
    const compose = (text: string): string =>
      `${text.trimEnd()}${text.trim() === '' ? '' : ' '}${skillSlashInsertText(name)}`;
    window.dispatchEvent(new CustomEvent('kodax-space.compose-prefill', { detail: { compose } }));
    onUsed();
  };
  const install = async (source: 'directory' | 'archive'): Promise<void> => {
    if (!window.kodaxSpace) return;
    setAdding(true);
    const result = await window.kodaxSpace.invoke('skill.install', { target: 'user', source });
    setAdding(false);
    if (!result.ok) return pushToast(result.error.message, 'error');
    if (result.data.cancelled) return;
    pushToast(t('settings.skills.installed', { name: result.data.name ?? '' }), 'success');
    refresh();
  };
  const openFolder = async (target: 'user' | 'project'): Promise<void> => {
    const result = await window.kodaxSpace?.invoke('skill.openDirectory', {
      target,
      ...(target === 'project' && projectRoot ? { projectRoot } : {}),
    });
    if (result && !result.ok) pushToast(result.error.message, 'error');
  };
  return (
    <PartnerPage
      title={title}
      description={t('partner.skills.description')}
      testId="partner-skills"
      leftSidebarOpen={leftSidebarOpen}
      onToggleLeftSidebar={onToggleLeftSidebar}
      action={
        <SlidePopover
          label={t('partner.skills.add')}
          testId="partner-skill-add"
          className="min-w-[200px] !p-1.5"
          buttonClass="btn-accent inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-[13px]"
          button={
            <>
              <Plus className="h-4 w-4" aria-hidden />
              {t(adding ? 'partner.skills.adding' : 'partner.skills.add')}
            </>
          }
        >
          {(close) =>
            (
              [
                ['settings.skills.installZip', () => void install('archive')],
                ['settings.skills.installFolder', () => void install('directory')],
                ['partner.skills.make', () => use(MAKES_SKILLS)],
                ['settings.skills.openFolder', () => void openFolder('user')],
              ] as const
            ).map(([label, run]) => (
              <MenuItem
                key={label}
                label={t(label)}
                onClick={() => {
                  close();
                  run();
                }}
              />
            ))
          }
        </SlidePopover>
      }
    >
      {error && (
        <p role="alert" className="mt-6 text-xs text-danger">
          {error}
        </p>
      )}
      {skills.length === 0 && !error && (
        <p role="status" className="mt-10 text-sm text-fg-muted">
          {t(
            loading
              ? 'attach.loading'
              : projectRoot
                ? 'attach.noSkills'
                : 'attach.openProjectForSkills',
          )}
        </p>
      )}
      {groups.map(
        ([label, items]) =>
          items.length > 0 && (
            <section key={label}>
              <h2 className="mb-3 mt-9 text-base font-semibold text-fg-primary">{t(label)}</h2>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-3">
                {items.map((skill) => (
                  <SkillCard key={skill.path} skill={skill} onOpen={() => setOpen(skill)} />
                ))}
              </div>
            </section>
          ),
      )}
      {open && (
        <SkillDialog
          skill={open}
          onClose={() => setOpen(null)}
          onUse={() => use(open.name)}
          onOpenFolder={() => void openFolder(open.source === 'project' ? 'project' : 'user')}
        />
      )}
    </PartnerPage>
  );
}
