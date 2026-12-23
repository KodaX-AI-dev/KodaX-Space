import { useCallback, useEffect, useState } from 'react';
import type { SkillMeta } from '@kodax-space/space-ipc-schema';
import { readCatalog } from '../../shell/readCatalog.js';
import { useAppStore } from '../../store/appStore.js';

/** Every skill Partner can use here: the ones that come with Space and the user's own. */
export function usePartnerSkills(): {
  readonly skills: readonly SkillMeta[];
  readonly loading: boolean;
  readonly error: string | null;
  /** Looks again, after one was added. */
  readonly refresh: () => void;
} {
  const projectRoot = useAppStore((state) => state.currentProjectPath);
  const [state, setState] = useState<{
    skills: readonly SkillMeta[];
    loading: boolean;
    error: string | null;
  }>({ skills: [], loading: true, error: null });
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (!projectRoot) return setState({ skills: [], loading: false, error: null });
    let current = true;
    void readCatalog('skill.discover', { projectRoot, forceReload: turn > 0 }).then((result) => {
      if (!current) return;
      setState(
        result.ok
          ? { skills: result.data.skills, loading: false, error: null }
          : { skills: [], loading: false, error: result.error.message },
      );
    });
    return () => {
      current = false;
    };
  }, [projectRoot, turn]);
  return { ...state, refresh: useCallback(() => setTurn((value) => value + 1), []) };
}
