import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import type {
  WikiMountEvaluationT,
  WikiProjectMountT,
  WikiSummaryT,
} from '@kodax-space/space-ipc-schema';
import { useAppStore } from '../../store/appStore.js';

export interface WritableWikiTarget {
  readonly id: string;
  readonly name: string;
  readonly description: string;
}

interface WikiMountsStoreState {
  readonly version: number;
  readonly loadedKey: string | null;
  readonly wikis: readonly WikiSummaryT[];
  readonly mounts: readonly WikiProjectMountT[];
  readonly evaluations: readonly WikiMountEvaluationT[];
  readonly bumpVersion: () => void;
  readonly setSnapshot: (
    key: string,
    wikis: readonly WikiSummaryT[],
    mounts: readonly WikiProjectMountT[],
    evaluations: readonly WikiMountEvaluationT[],
  ) => void;
}

export const useWikiMountsStore = create<WikiMountsStoreState>((set) => ({
  version: 0,
  loadedKey: null,
  wikis: [],
  mounts: [],
  evaluations: [],
  bumpVersion: () => set((state) => ({ version: state.version + 1, loadedKey: null })),
  setSnapshot: (loadedKey, wikis, mounts, evaluations) =>
    set({ loadedKey, wikis, mounts, evaluations }),
}));

export function notifyWikiMountsChanged(): void {
  useWikiMountsStore.getState().bumpVersion();
}

export function selectWritableWikis(
  wikis: readonly WikiSummaryT[],
  mounts: readonly WikiProjectMountT[],
  evaluations: readonly WikiMountEvaluationT[],
): WritableWikiTarget[] {
  const wikiById = new Map(wikis.map((item) => [item.id, item]));
  const evalById = new Map(evaluations.map((item) => [item.wikiId, item]));
  const targets: WritableWikiTarget[] = [];

  for (const mount of mounts) {
    const wiki = wikiById.get(mount.wikiId);
    if (!wiki || !wiki.exists) continue;
    const evaluation = evalById.get(mount.wikiId);
    const isWritable = evaluation
      ? evaluation.active && !evaluation.effectiveReadOnly
      : !mount.readOnly;
    if (!isWritable) continue;
    targets.push({
      id: wiki.id,
      name: wiki.name,
      description: wiki.description,
    });
  }
  return targets;
}

let inFlightKey: string | null = null;
let inFlightPromise: Promise<void> | null = null;

async function fetchWikiMountsForKey(
  key: string,
  projectRoot: string,
  activeProvider: string | undefined,
): Promise<void> {
  const bridge = typeof window === 'undefined' ? undefined : window.kodaxSpace;
  if (!bridge) return;
  if (inFlightKey === key && inFlightPromise) {
    return inFlightPromise;
  }

  inFlightKey = key;
  const task = (async () => {
    try {
      const [listRes, mountsRes] = await Promise.all([
        bridge.invoke('wiki.list', undefined),
        bridge.invoke('wiki.mounts.list', {
          projectRoot,
          ...(activeProvider ? { activeProvider } : {}),
        }),
      ]);
      if (inFlightKey !== key) return;
      if (listRes.ok && mountsRes.ok) {
        useWikiMountsStore
          .getState()
          .setSnapshot(
            key,
            listRes.data.wikis,
            mountsRes.data.mounts,
            mountsRes.data.evaluations ?? [],
          );
      }
    } catch {
      // Best-effort background refresh for chat message action state.
    } finally {
      if (inFlightKey === key) {
        inFlightKey = null;
        inFlightPromise = null;
      }
    }
  })();

  inFlightPromise = task;
  return task;
}

export function useActiveSessionProvider(): string | undefined {
  const currentSessionId = useAppStore((s) => s.currentSessionId);
  const sessions = useAppStore((s) => s.sessions);
  const defaultProviderId = useAppStore((s) => s.defaultProviderId);
  const currentSession = useMemo(
    () => sessions.find((item) => item.sessionId === currentSessionId),
    [sessions, currentSessionId],
  );
  return currentSession?.provider ?? defaultProviderId ?? undefined;
}

export function useWritableProjectWikis(): readonly WritableWikiTarget[] {
  const projectRoot = useAppStore((s) => s.currentProjectPath);
  const activeProvider = useActiveSessionProvider();
  const version = useWikiMountsStore((s) => s.version);
  const loadedKey = useWikiMountsStore((s) => s.loadedKey);
  const wikis = useWikiMountsStore((s) => s.wikis);
  const mounts = useWikiMountsStore((s) => s.mounts);
  const evaluations = useWikiMountsStore((s) => s.evaluations);

  const key = projectRoot ? `${version}\0${projectRoot}\0${activeProvider ?? ''}` : null;

  useEffect(() => {
    if (!projectRoot || !key || loadedKey === key) return;
    void fetchWikiMountsForKey(key, projectRoot, activeProvider);
  }, [projectRoot, activeProvider, key, loadedKey]);

  return useMemo(() => {
    if (!projectRoot || loadedKey !== key) return [];
    return selectWritableWikis(wikis, mounts, evaluations);
  }, [projectRoot, loadedKey, key, wikis, mounts, evaluations]);
}
