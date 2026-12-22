import type { ConversationMessage } from './conversationMessage.js';
import type { MessageKey } from '../../i18n/messages.js';

type SystemNoticeMessage = Extract<ConversationMessage, { kind: 'system_notice' }>;
type Terminal = NonNullable<SystemNoticeMessage['terminal']>;

export const terminalNoticeTitles: Partial<Record<Terminal['code'], MessageKey>> = {
  stall_circuit_breaker: 'message.runtimeFailure.stalled',
  blocked: 'message.runtimeFailure.blocked',
  stall_wrapped_up: 'message.runtimeFailure.stallWrapUp',
  iteration_limit_wrapped_up: 'message.runtimeFailure.iterationWrapUp',
  time_limit: 'message.runtimeFailure.timeLimit',
  token_limit: 'message.runtimeFailure.tokenLimit',
  output_limit: 'message.runtimeFailure.outputLimit',
};

export function terminalNoticeTitle(terminal: Terminal | undefined): MessageKey {
  if (!terminal) return 'message.errorTitle';
  const title = terminalNoticeTitles[terminal.code];
  if (title) return title;
  if (terminal.kind === 'completed') return 'taskDock.runComplete';
  if (terminal.code === 'unknown' && terminal.kind === 'interrupted') return 'taskDock.runStopped';
  return 'message.errorTitle';
}

/** A run the user stopped surfaces through the error channel but is not a failure. */
export function isCancelledNotice(
  message: Pick<SystemNoticeMessage, 'failureKind' | 'failureDetail' | 'terminal'>,
): boolean {
  if (message.terminal?.code === 'time_limit' || message.terminal?.code === 'output_limit') {
    return false;
  }
  const failureKind =
    message.failureDetail?.failureKind ?? message.failureKind ?? message.terminal?.failureKind;
  return failureKind === 'cancelled' || message.terminal?.kind === 'cancelled';
}
