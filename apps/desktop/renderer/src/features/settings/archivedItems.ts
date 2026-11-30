// F152: 设置「已归档」页与侧栏底部入口共用的纯模型。
// 已归档项目整体算一项（组内列出它的全部任务）；未归档项目里被单独归档的任务各算一项。
// 置顶的任务留在置顶区，不列在这里（归档会取消置顶，两者同时存在只可能来自旧数据）。

import type { Project, SessionMeta } from '@kodax-space/space-ipc-schema';

import { canonProjectRootBrowser } from '../../lib/projectPath.js';

export type ArchivedFlags = Readonly<
  Record<string, { readonly pinnedAt?: number; readonly archivedAt?: number } | undefined>
>;

export interface ArchivedGroup {
  readonly project: Project;
  /** true：整个项目已归档，sessions 是它的全部任务；false：只有这些任务被单独归档。 */
  readonly projectArchived: boolean;
  readonly sessions: readonly SessionMeta[];
}

export type ArchivedKind = 'all' | 'projects' | 'tasks';

export interface ArchivedFilter {
  readonly query: string;
  readonly kind: ArchivedKind;
  /** null = 所有项目。 */
  readonly projectPath: string | null;
}

/** 按项目列表顺序分组；组内按最近活动从新到旧，同一任务只出现一次。 */
export function buildArchivedGroups(
  projects: readonly Project[],
  sessions: readonly SessionMeta[],
  flags: ArchivedFlags,
): ArchivedGroup[] {
  const byProject = new Map<string, Map<string, SessionMeta>>();
  for (const s of sessions) {
    const key = canonProjectRootBrowser(s.projectRoot);
    const bucket = byProject.get(key) ?? new Map<string, SessionMeta>();
    bucket.set(s.sessionId, s);
    byProject.set(key, bucket);
  }
  const isArchivedTask = (s: SessionMeta): boolean =>
    flags[s.sessionId]?.archivedAt !== undefined && flags[s.sessionId]?.pinnedAt === undefined;

  return projects.flatMap((project) => {
    const all = [...(byProject.get(canonProjectRootBrowser(project.path))?.values() ?? [])];
    const projectArchived = project.archived === true;
    const listed = projectArchived ? all : all.filter(isArchivedTask);
    if (!projectArchived && listed.length === 0) return [];
    listed.sort((a, b) => b.lastActivityAt - a.lastActivityAt);
    return [{ project, projectArchived, sessions: listed }];
  });
}

export function countArchived(groups: readonly ArchivedGroup[]): number {
  return groups.reduce((n, g) => n + (g.projectArchived ? 1 : g.sessions.length), 0);
}

/** 项目名命中保留整组；否则只保留标题命中的任务。忽略大小写与首尾空白。 */
export function filterArchivedGroups(
  groups: readonly ArchivedGroup[],
  filter: ArchivedFilter,
): ArchivedGroup[] {
  const query = filter.query.trim().toLowerCase();
  const matches = (text: string | undefined): boolean => (text ?? '').toLowerCase().includes(query);

  return groups.flatMap((group) => {
    if (filter.projectPath !== null && group.project.path !== filter.projectPath) return [];
    if (filter.kind === 'projects' && !group.projectArchived) return [];
    if (filter.kind === 'tasks' && group.projectArchived) return [];
    if (query === '' || matches(group.project.name)) return [group];
    const sessions = group.sessions.filter((s) => matches(s.title));
    return sessions.length === 0 ? [] : [{ ...group, sessions }];
  });
}
