import { useEffect, useMemo } from 'react';
import { useAppStore } from '../../store/appStore.js';
import { useProductToolCalls } from '../session/productTools.js';
import { useSurfaceStore } from '../../store/surface.js';
import { requestTaskDockFocus } from '../../shell/taskDockControl.js';
import { decideAutoPromote, FILE_MUTATION_TOOLS, type SmartPopoutKind } from './rules.js';

const EMPTY_PROMOTED: ReadonlySet<SmartPopoutKind> = new Set<SmartPopoutKind>();

interface UseSmartPopoutDirectorArgs {
  readonly activePopout: string | null;
}

export function useSmartPopoutDirector({ activePopout }: UseSmartPopoutDirectorArgs): void {
  const enabled = useAppStore((s) => s.smartPopoutEnabled);
  const surfaceIsCode = useSurfaceStore((s) => s.currentSurface === 'code');
  const sessionId = useAppStore((s) => s.currentSessionId);
  const activeRunId = useAppStore((s) =>
    sessionId ? s.liveProjectionBySession[sessionId]?.activeRun?.runId : undefined,
  );
  const mutations = useProductToolCalls(sessionId, 'turn', FILE_MUTATION_TOOLS);
  // Only the Run in progress counts: an opened history Session never pops its old diff.
  const runToolCalls = useMemo(
    () => (activeRunId ? mutations.filter((call) => call.runId === activeRunId) : []),
    [activeRunId, mutations],
  );
  const hasPlan = useAppStore((s) =>
    sessionId ? (s.liveProjectionBySession[sessionId]?.todos.length ?? 0) > 0 : false,
  );
  const promoted = useAppStore((s) =>
    sessionId
      ? ((s.promotedPopoutsBySession[sessionId] ?? EMPTY_PROMOTED) as ReadonlySet<SmartPopoutKind>)
      : EMPTY_PROMOTED,
  );
  const markPromoted = useAppStore((s) => s.markPopoutPromoted);

  useEffect(() => {
    if (!enabled || !surfaceIsCode || sessionId === null) return;
    const decision = decideAutoPromote({ hasPlan, runToolCalls, activePopout, promoted });
    if (decision === null) return;

    markPromoted(sessionId, decision);
    requestTaskDockFocus(decision === 'plan' ? 'plan' : 'changes');
  }, [
    activePopout,
    enabled,
    hasPlan,
    markPromoted,
    promoted,
    runToolCalls,
    sessionId,
    surfaceIsCode,
  ]);
}
