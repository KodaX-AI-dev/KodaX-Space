// F149/F152: 置顶区与已归档必须显示全部相关任务。每个项目只加载最近 200 条，窗口外的任务
// 用 session.list { sessionIds } 按 id 补齐；结果留在调用方本地，不进 store.sessions
// （项目重新加载会整体替换该项目的 session，补进去的会被冲掉）。
// 每个 id 每个工作面只请求一次；找不到的 id（任务已在别处删除）不再重试。

import { useEffect, useMemo, useRef, useState } from 'react';
import type { SessionMeta, Surface } from '@kodax-space/space-ipc-schema';

export function useSessionsOutsideWindow(
  ids: readonly string[],
  loadedIds: ReadonlySet<string>,
  surface: Surface,
): readonly SessionMeta[] {
  const [fetched, setFetched] = useState<readonly SessionMeta[]>([]);
  const requested = useRef(new Set<string>());
  const requestKey = (id: string): string => `${surface}\n${id}`;
  const missingKey = ids
    .filter((id) => !loadedIds.has(id) && !requested.current.has(requestKey(id)))
    .sort()
    .join('\n');

  useEffect(() => {
    const bridge = window.kodaxSpace;
    if (!bridge || missingKey === '') return;
    const missing = missingKey.split('\n');
    const keys = missing.map((id) => `${surface}\n${id}`);
    for (const key of keys) requested.current.add(key);
    const forget = (reason: string): void => {
      for (const key of keys) requested.current.delete(key);
      console.warn('[SessionsOutsideWindow] task lookup failed:', reason);
    };
    bridge
      .invoke('session.list', { surface, sessionIds: missing })
      .then((result) => {
        if (!result.ok) return forget(result.error.message);
        setFetched((prev) => [
          ...prev.filter((s) => !missing.includes(s.sessionId)),
          ...result.data.sessions,
        ]);
      })
      .catch((err: unknown) => forget(err instanceof Error ? err.message : String(err)));
  }, [missingKey, surface]);

  return useMemo(
    () => fetched.filter((s) => (s.surface ?? 'code') === surface),
    [fetched, surface],
  );
}
