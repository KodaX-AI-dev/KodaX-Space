// F151: the project files this Session's Runs created or changed, re-read when a Run finishes.

import { useEffect, useState } from 'react';
import type { SessionOutputFileT } from '@kodax-space/space-ipc-schema';

export type SessionOutputFiles = {
  readonly files: readonly SessionOutputFileT[];
  /** A project snapshot hit the file cap, so some changes may be missing. */
  readonly incomplete: boolean;
};

const EMPTY: SessionOutputFiles = { files: [], incomplete: false };

export function useSessionOutputFiles(sessionId: string | null): SessionOutputFiles {
  const [state, setState] = useState<SessionOutputFiles>(EMPTY);

  useEffect(() => {
    setState(EMPTY);
    const bridge = window.kodaxSpace;
    if (!bridge || !sessionId) return;
    let alive = true;
    const load = (): void => {
      bridge
        .invoke('session.outputFiles.list', { sessionId })
        .then((res) => {
          if (!alive) return;
          if (res.ok) setState(res.data);
          // The list is supplementary: keep what is shown and leave the Artifacts usable.
          else console.warn('[session.outputFiles] list failed:', res.error.message);
        })
        .catch((err: unknown) => {
          if (alive) console.warn('[session.outputFiles] list failed:', err);
        });
    };
    load();
    const off = bridge.on('session.outputFiles.changed', (payload) => {
      if (payload.sessionId === sessionId) load();
    });
    return () => {
      alive = false;
      off();
    };
  }, [sessionId]);

  return state;
}
