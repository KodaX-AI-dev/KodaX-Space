import type {
  SpaceCoderConnectionProjectionT,
  SpaceRuntimeProfileProjectionT,
  SpaceRuntimeRunProjectionT,
  SpaceSessionLiveProjectionT,
} from '@kodax-space/space-ipc-schema';

import type { ConversationMessage } from './conversationMessage.js';
import { terminalNoticeTitles } from './sessionError.js';
import {
  runtimeConnectionHasFreshLiveAuthority,
  runtimeProfileSessionActivityOutranksLive,
} from '../../store/runtimeProjectionState.js';

type RuntimeProfileSession = SpaceRuntimeProfileProjectionT['sessions'][number];

function projectedFailureAction(run: SpaceRuntimeRunProjectionT) {
  if (run.terminal?.effectOutcome === 'unknown') return {};
  return {
    ...(run.action !== undefined ? { action: run.action } : {}),
    ...(run.retriable !== undefined ? { retriable: run.retriable } : {}),
    ...(run.retryAvailableAt !== undefined ? { retryAvailableAt: run.retryAvailableAt } : {}),
  };
}

function terminalEffectNotices(
  messages: readonly ConversationMessage[],
  run: SpaceRuntimeRunProjectionT,
  existingOnly = false,
): readonly ConversationMessage[] {
  if (!run.terminal) return messages;
  const existing = messages.find(
    (message) => message.kind === 'system_notice' && message.runtimeRunId === run.runId,
  );
  const attach = (message: Extract<ConversationMessage, { kind: 'system_notice' }>) => {
    if (run.terminal?.effectOutcome !== 'unknown') return { ...message, terminal: run.terminal };
    const {
      action: _action,
      retriable: _retriable,
      retryAvailableAt: _retryAt,
      ...notice
    } = message;
    return { ...notice, terminal: run.terminal };
  };
  if (existing?.kind === 'system_notice')
    return messages.map((message) => (message === existing ? attach(existing) : message));
  if (existingOnly) return messages;
  const unknownEffects = run.terminal.effectOutcome === 'unknown';
  if (!unknownEffects && !terminalNoticeTitles[run.terminal.code]) return messages;
  return [
    ...messages,
    {
      kind: 'system_notice',
      id: `runtime_terminal_${run.runId}`,
      variant: run.terminal.kind === 'completed' && !unknownEffects ? 'info' : 'error',
      text: run.terminalReason === run.terminal.code ? '' : (run.terminalReason ?? ''),
      runtimeRunId: run.runId,
      terminal: run.terminal,
    },
  ];
}

function currentDiagnosticRun(
  live: SpaceSessionLiveProjectionT | undefined,
  profileSession: RuntimeProfileSession | undefined,
): SpaceRuntimeRunProjectionT | undefined {
  if (runtimeProfileSessionActivityOutranksLive(profileSession, live)) {
    const profileActiveRun = profileSession?.activeRun;
    return profileActiveRun?.runId === live?.lastTerminalRun?.runId ? undefined : profileActiveRun;
  }
  if (live !== undefined) {
    if (live.activeRun !== undefined) return live.activeRun;
    return live.queuedRuns.length > 0 ? undefined : live.lastTerminalRun;
  }
  if (profileSession?.activeRun !== undefined) return profileSession.activeRun;
  return (profileSession?.queuedRuns.length ?? 0) > 0 ? undefined : profileSession?.lastTerminalRun;
}

export function runtimeFailureProfileHasCurrentAuthority(
  connection: SpaceCoderConnectionProjectionT,
  profileCursor: SpaceRuntimeProfileProjectionT['cursor'] | undefined,
): boolean {
  return (
    runtimeConnectionHasFreshLiveAuthority(connection) &&
    connection.runtimeId !== undefined &&
    profileCursor?.runtimeId === connection.runtimeId
  );
}

export function appendRuntimeFailureNotices(
  messages: readonly ConversationMessage[],
  live: SpaceSessionLiveProjectionT | undefined,
  profileSession: RuntimeProfileSession | undefined,
): readonly ConversationMessage[] {
  const run = currentDiagnosticRun(live, profileSession);
  if (!run) return messages;
  messages = terminalEffectNotices(messages, run);
  if (run.failureDetail === undefined) return messages;
  const failureDetail = run.failureDetail;
  const failureAction = projectedFailureAction(run);
  const existingIndex = messages.findIndex(
    (message) => message.kind === 'system_notice' && message.runtimeRunId === run.runId,
  );
  if (existingIndex >= 0) {
    const existing = messages[existingIndex];
    if (existing?.kind !== 'system_notice' || existing.failureDetail !== undefined) return messages;
    const {
      action: _action,
      retriable: _retriable,
      retryAvailableAt: _retryAvailableAt,
      ...safeExisting
    } = existing;
    return messages.map((message, index) =>
      index === existingIndex
        ? {
            ...safeExisting,
            text: failureDetail.safeMessage,
            failureKind: failureDetail.failureKind,
            failureDetail,
            ...(run.terminal ? { terminal: run.terminal } : {}),
            ...failureAction,
          }
        : message,
    );
  }
  return [
    ...messages,
    {
      kind: 'system_notice',
      id: `runtime_failure_${run.runId}`,
      variant: 'error',
      text: failureDetail.safeMessage,
      failureKind: failureDetail.failureKind,
      failureDetail,
      runtimeRunId: run.runId,
      ...(run.terminal ? { terminal: run.terminal } : {}),
      ...failureAction,
    },
  ];
}

/** Decorate SDK errors; a failed Run without an error item gets a separate diagnostic notice. */
export function decorateProductFailureNotices(
  messages: readonly ConversationMessage[],
  live: SpaceSessionLiveProjectionT | undefined,
  profileSession: RuntimeProfileSession | undefined,
): readonly ConversationMessage[] {
  const run = currentDiagnosticRun(live, profileSession);
  // Keep a confirmed outcome on its own SDK row, never as a new successor diagnostic.
  const last = (live ?? profileSession)?.lastTerminalRun;
  if (last?.terminal && last.runId !== run?.runId) {
    messages = terminalEffectNotices(messages, last, true);
  }
  if (!run) return messages;
  messages = terminalEffectNotices(messages, run);
  if (!run.failureDetail) return messages;
  if (
    !messages.some(
      (message) =>
        message.kind === 'system_notice' &&
        message.variant === 'error' &&
        message.runtimeRunId === run.runId,
    )
  ) {
    // Some SDK views expose failure only in Run status, with no error display item.
    return appendRuntimeFailureNotices(messages, live, profileSession);
  }
  return messages.map((message) =>
    message.kind === 'system_notice' &&
    message.variant === 'error' &&
    message.runtimeRunId === run.runId
      ? {
          ...message,
          failureKind: run.failureDetail!.failureKind,
          failureDetail: run.failureDetail,
          ...(run.terminal ? { terminal: run.terminal } : {}),
          ...projectedFailureAction(run),
        }
      : message,
  );
}
