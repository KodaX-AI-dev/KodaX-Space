// F152: 当前工作面的已归档分组——设置「已归档」页与侧栏底部入口共用。
// 任务先取 store 里已加载的（每个项目最近 200 条），窗口外的已归档任务按 id 补齐。

import { useMemo } from 'react';

import { useSessionsOutsideWindow } from '../../shell/useSessionsOutsideWindow.js';
import { useAppStore } from '../../store/appStore.js';
import { useSurfaceStore } from '../../store/surface.js';
import { buildArchivedGroups, type ArchivedGroup } from './archivedItems.js';

export function useArchivedGroups(): readonly ArchivedGroup[] {
  const projects = useAppStore((s) => s.projects);
  const sessions = useAppStore((s) => s.sessions);
  const flags = useAppStore((s) => s.sessionFlags);
  const surface = useSurfaceStore((s) => s.currentSurface);

  const loadedIds = useMemo(() => new Set(sessions.map((s) => s.sessionId)), [sessions]);
  const archivedIds = useMemo(
    () => Object.keys(flags).filter((id) => flags[id]?.archivedAt !== undefined),
    [flags],
  );
  const outside = useSessionsOutsideWindow(archivedIds, loadedIds, surface);

  return useMemo(() => {
    const surfaceSessions = sessions.filter((s) => (s.surface ?? 'code') === surface);
    // 补齐的任务删除或取消归档后不再列出（它们不在 store 里，不会随删除一起消失）。
    const stillArchived = outside.filter((s) => flags[s.sessionId]?.archivedAt !== undefined);
    return buildArchivedGroups(projects, [...surfaceSessions, ...stillArchived], flags);
  }, [projects, sessions, outside, flags, surface]);
}
