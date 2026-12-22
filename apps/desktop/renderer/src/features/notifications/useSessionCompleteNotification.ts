import { useEffect, useRef } from 'react';
import { useAppStore } from '../../store/appStore.js';
import { newlyEndedRuns } from '../../store/runtimeProjectionState.js';
import {
  completionStartedAt,
  formatElapsed,
  shouldNotifyForCompletion,
  type CompletionFocusSnapshot,
} from './sessionCompleteNotificationModel.js';
import { translateMessage } from '../../i18n/I18nProvider.js';

interface SessionLite {
  readonly sessionId: string;
  readonly title?: string;
}

/** Announces each Run the Runtime profile newly reports ended, unless the user cancelled it. */
export function useSessionCompleteNotification(): void {
  const nativeEnabled = useAppStore((s) => s.nativeCompletionNotificationsEnabled);
  const nativeEnabledRef = useRef(nativeEnabled);

  useEffect(() => {
    nativeEnabledRef.current = nativeEnabled;
  }, [nativeEnabled]);

  useEffect(() => {
    return useAppStore.subscribe((state, previousState) => {
      if (state.runtimeProfile === previousState.runtimeProfile) return;
      for (const run of newlyEndedRuns(previousState.runtimeProfile, state.runtimeProfile)) {
        if (state.sessionFlags[run.sessionId]?.archivedAt !== undefined) continue;
        const startedAt = completionStartedAt(
          run,
          state.runtimeProfile?.connection.runtimeId,
          state.liveProjectionBySession[run.sessionId],
        );
        if (startedAt === undefined) continue;
        void maybeNotify({
          sessionId: run.sessionId,
          outcome: run.phase === 'completed' ? 'complete' : 'error',
          startedAt,
          sessions: state.sessions,
          nativeEnabled: nativeEnabledRef.current,
        });
      }
    });
  }, []);
}

async function maybeNotify(input: {
  readonly sessionId: string;
  readonly outcome: 'complete' | 'error';
  readonly startedAt: number;
  readonly sessions: ReadonlyArray<SessionLite>;
  readonly nativeEnabled: boolean;
}): Promise<void> {
  const now = Date.now();
  if (!shouldNotifyForCompletion({ startedAt: input.startedAt, now, focus: getFocusSnapshot() })) {
    return;
  }

  const session = input.sessions.find((s) => s.sessionId === input.sessionId);
  const title = session?.title ?? 'KodaX Space';
  const elapsedLabel = formatElapsed(now - input.startedAt);
  // The in-app notice only shows inside its own Session, so the title would be redundant there;
  // the OS notification carries it as its title.
  const body = translateMessage(
    input.outcome === 'complete' ? 'notification.sessionDone' : 'notification.sessionFailed',
    { elapsed: elapsedLabel },
  );

  useAppStore.getState().pushNotification({
    id: `session-terminal:${input.sessionId}:${input.startedAt}:${input.outcome}`,
    severity: input.outcome === 'complete' ? 'success' : 'error',
    text: body,
    sessionId: input.sessionId,
    createdAt: now,
    dismissOnOutsideInteraction: true,
  });

  if (!input.nativeEnabled || !window.kodaxSpace) return;

  await window.kodaxSpace
    .invoke('notification.show', {
      title,
      body,
      sessionId: input.sessionId,
      silent: false,
    })
    .catch(() => {
      // The in-app notification above remains dismissible even if the OS toast fails.
    });
}

function getFocusSnapshot(): CompletionFocusSnapshot {
  if (typeof document === 'undefined') return { hidden: false, focused: true };
  return { hidden: document.hidden, focused: document.hasFocus() };
}
