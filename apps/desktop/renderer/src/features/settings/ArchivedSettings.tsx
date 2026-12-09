// F152: 设置「已归档」页——已归档的项目（连同它的任务）和被单独归档的任务，按项目分组。
// 可搜索、按类型 / 项目筛选，逐项取消归档、删除（先确认），点任务标题在中间打开。

import { useMemo, useState } from 'react';
import { Folder, Search } from 'lucide-react';
import type { Project, SessionMeta } from '@kodax-space/space-ipc-schema';

import { useI18n } from '../../i18n/I18nProvider.js';
import { confirmDeleteSession } from '../../lib/deleteSession.js';
import { confirmRemoveProject, setProjectArchived } from '../../shell/projectActions.js';
import { useAppStore } from '../../store/appStore.js';
import { toggleSessionFlagPersisted } from '../../store/sessionFlagSync.js';
import { pushToast } from '../../store/toastStore.js';
import { filterArchivedGroups, type ArchivedGroup, type ArchivedKind } from './archivedItems.js';
import { useArchivedGroups } from './useArchivedGroups.js';

const FIELD_CLASS =
  'min-h-9 rounded-lg border border-border-default bg-surface px-3 py-2 text-xs text-fg-primary outline-none focus:border-info';
const BUTTON_CLASS =
  'inline-flex min-h-7 items-center rounded-md px-2.5 text-xs font-medium hover:bg-hover-bg';
const KINDS: readonly ArchivedKind[] = ['all', 'projects', 'tasks'];

export function ArchivedSettings({ onOpenTask }: { readonly onOpenTask: () => void }): JSX.Element {
  const { t } = useI18n();
  const groups = useArchivedGroups();
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<ArchivedKind>('all');
  const [projectPath, setProjectPath] = useState<string | null>(null);
  const visible = useMemo(
    () => filterArchivedGroups(groups, { query, kind, projectPath }),
    [groups, query, kind, projectPath],
  );

  return (
    <div data-testid="archived-settings" className="mx-auto max-w-3xl space-y-5 px-6 py-6">
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-[220px] flex-1">
          <span className="sr-only">{t('archived.search')}</span>
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted"
            aria-hidden
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('archived.search')}
            className={`${FIELD_CLASS} w-full pl-8`}
          />
        </label>
        <select
          aria-label={t('archived.kind')}
          value={kind}
          onChange={(e) => setKind(e.target.value as ArchivedKind)}
          className={FIELD_CLASS}
        >
          {KINDS.map((k) => (
            <option key={k} value={k}>
              {t(`archived.kind.${k}`)}
            </option>
          ))}
        </select>
        <select
          aria-label={t('archived.project')}
          value={projectPath ?? ''}
          onChange={(e) => setProjectPath(e.target.value === '' ? null : e.target.value)}
          className={`${FIELD_CLASS} max-w-[220px]`}
        >
          <option value="">{t('archived.allProjects')}</option>
          {groups.map((g) => (
            <option key={g.project.path} value={g.project.path}>
              {g.project.name}
            </option>
          ))}
        </select>
      </div>
      {visible.length === 0 ? (
        <p className="py-10 text-center text-sm text-fg-muted">
          {t(groups.length === 0 ? 'archived.empty' : 'archived.noMatch')}
        </p>
      ) : (
        visible.map((group) => (
          <ArchivedGroupView key={group.project.path} group={group} onOpenTask={onOpenTask} />
        ))
      )}
    </div>
  );
}

/** 项目归档 / 移除后重新读取项目列表，侧栏与本页一起更新。 */
async function reloadProjects(): Promise<void> {
  const result = await window.kodaxSpace?.invoke('project.list', undefined);
  if (result?.ok) useAppStore.getState().setProjects(result.data.projects);
  else if (result) pushToast(result.error.message, 'error');
}

function ArchivedGroupView({
  group,
  onOpenTask,
}: {
  readonly group: ArchivedGroup;
  readonly onOpenTask: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const { project, projectArchived, sessions } = group;
  return (
    <section
      data-testid="archived-group"
      data-project-path={project.path}
      aria-label={project.name}
    >
      <header className="flex items-center gap-2 border-b border-border-default pb-2">
        <Folder className="h-4 w-4 shrink-0 text-fg-muted" strokeWidth={1.75} aria-hidden />
        <span className="min-w-0 truncate text-sm font-medium" title={project.path}>
          {project.name}
        </span>
        {projectArchived && (
          <span className="shrink-0 rounded bg-surface-3 px-1.5 py-0.5 text-[11px] text-fg-muted">
            {t('archived.projectBadge')}
          </span>
        )}
        <span className="ml-auto shrink-0 text-xs text-fg-muted">
          {t('archived.taskCount', { count: sessions.length })}
        </span>
        {projectArchived && <ProjectActions project={project} />}
      </header>
      {sessions.length === 0 ? (
        <p className="py-3 text-xs text-fg-muted">{t('archived.projectNoTasks')}</p>
      ) : (
        <ul>
          {sessions.map((s) => (
            <ArchivedTaskRow key={s.sessionId} session={s} onOpenTask={onOpenTask} />
          ))}
        </ul>
      )}
    </section>
  );
}

function ProjectActions({ project }: { readonly project: Project }): JSX.Element {
  const { t } = useI18n();
  return (
    <span className="flex shrink-0 items-center gap-1">
      <button
        type="button"
        className={`${BUTTON_CLASS} text-fg-secondary`}
        aria-label={`${t('menu.project.unarchive')}: ${project.name}`}
        onClick={() =>
          void setProjectArchived(project, false, t).then((ok) =>
            ok ? reloadProjects() : undefined,
          )
        }
      >
        {t('menu.project.unarchive')}
      </button>
      <button
        type="button"
        className={`${BUTTON_CLASS} text-danger hover:bg-danger/10`}
        aria-label={`${t('menu.project.remove')}: ${project.name}`}
        onClick={() =>
          void confirmRemoveProject(project, t).then((ok) => (ok ? reloadProjects() : undefined))
        }
      >
        {t('menu.project.remove')}
      </button>
    </span>
  );
}

function ArchivedTaskRow({
  session,
  onOpenTask,
}: {
  readonly session: SessionMeta;
  readonly onOpenTask: () => void;
}): JSX.Element {
  const { t, effectiveLocale } = useI18n();
  const archivedAt = useAppStore((s) => s.sessionFlags[session.sessionId]?.archivedAt);
  const title = session.title?.trim() || t('sidebar.session.untitled');
  const time = new Date(archivedAt ?? session.lastActivityAt).toLocaleString(effectiveLocale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  const open = (): void => {
    const store = useAppStore.getState();
    // 不在 store 里的任务（窗口外补齐的）先切到它的项目，同置顶区。
    if (!store.sessions.some((s) => s.sessionId === session.sessionId)) {
      store.setCurrentProject(session.projectRoot);
    }
    store.setCurrentSession(session.sessionId);
    onOpenTask();
  };

  return (
    <li
      data-session-id={session.sessionId}
      className="flex items-center gap-3 border-b border-border-default/60 py-2.5"
    >
      <button
        type="button"
        onClick={open}
        title={t('archived.openTask')}
        className="min-w-0 flex-1 text-left hover:text-accent-ink"
      >
        <span className="block truncate text-sm">{title}</span>
        <span className="block text-xs text-fg-muted">
          {archivedAt !== undefined ? t('archived.archivedAt', { time }) : time}
        </span>
      </button>
      {archivedAt !== undefined && (
        <button
          type="button"
          className={`${BUTTON_CLASS} bg-surface-3 text-fg-secondary`}
          aria-label={`${t('menu.session.unarchive')}: ${title}`}
          onClick={() =>
            void toggleSessionFlagPersisted(
              session.sessionId,
              'archived',
              t('sidebar.sessionFlagSaveFailed'),
            )
          }
        >
          {t('menu.session.unarchive')}
        </button>
      )}
      <button
        type="button"
        className={`${BUTTON_CLASS} text-danger hover:bg-danger/10`}
        aria-label={`${t('menu.session.delete')}: ${title}`}
        onClick={() => void confirmDeleteSession(session.sessionId, title, t)}
      >
        {t('menu.session.delete')}
      </button>
    </li>
  );
}
