import {
  canonProjectRoot,
  type Project,
  type SessionSearchSummary,
} from '@kodax-space/space-ipc-schema';
import type { ListMergedItem } from '../kodax/host.js';

export function searchSummaries(
  items: readonly ListMergedItem[],
  projects: readonly Pick<Project, 'path' | 'archived'>[],
): SessionSearchSummary[] {
  const canon = (path: string): string => canonProjectRoot(path, process.platform === 'win32');
  const roots = new Set(projects.filter((p) => !p.archived).map((p) => canon(p.path)));
  const sessions: SessionSearchSummary[] = [];
  for (const item of items) {
    const { projectRoot, sessionId, title, surface } = item;
    // Never guess a working directory for older summaries without a project.
    if (!projectRoot || !roots.has(canon(projectRoot))) continue;
    const messageTime = Date.parse(item.lastMessageAt ?? '');
    const fallback =
      item.kind === 'in-flight' ? item.lastActivityAt : Date.parse(item.createdAt ?? '');
    const lastActivityAt = Math.max(0, Number.isFinite(messageTime) ? messageTime : fallback || 0);
    sessions.push({ sessionId, projectRoot, title, surface, lastActivityAt });
  }
  return sessions;
}
