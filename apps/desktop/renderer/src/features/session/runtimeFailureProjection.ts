import type { SpaceRuntimeFailureDetailT } from '@kodax-space/space-ipc-schema';

import type { ConversationMessage } from './conversationMessage.js';

type SystemNotice = Extract<ConversationMessage, { kind: 'system_notice' }>;

function failureDetailsMatch(
  previous: SpaceRuntimeFailureDetailT | undefined,
  next: SpaceRuntimeFailureDetailT | undefined,
): boolean {
  if (previous === next) return true;
  if (previous === undefined || next === undefined) return false;
  return (
    previous.failureKind === next.failureKind &&
    previous.stage === next.stage &&
    previous.providerErrorCode === next.providerErrorCode &&
    previous.safeMessage === next.safeMessage &&
    previous.detail === next.detail &&
    previous.httpStatus === next.httpStatus &&
    previous.upstreamErrorCode === next.upstreamErrorCode &&
    previous.requestId === next.requestId &&
    previous.retryAfterMs === next.retryAfterMs &&
    previous.historyRejected === next.historyRejected &&
    previous.contextTokens?.required === next.contextTokens?.required &&
    previous.contextTokens?.available === next.contextTokens?.available
  );
}

export function runtimeFailureProjectionMatches(
  previous: SystemNotice,
  next: SystemNotice,
): boolean {
  return (
    previous.failureKind === next.failureKind &&
    previous.runtimeRunId === next.runtimeRunId &&
    previous.terminal?.revision === next.terminal?.revision &&
    previous.terminal?.kind === next.terminal?.kind &&
    previous.terminal?.code === next.terminal?.code &&
    previous.terminal?.signal === next.terminal?.signal &&
    previous.terminal?.signalReason === next.terminal?.signalReason &&
    previous.terminal?.effectOutcome === next.terminal?.effectOutcome &&
    previous.terminal?.failureKind === next.terminal?.failureKind &&
    failureDetailsMatch(previous.failureDetail, next.failureDetail)
  );
}
