import type { ConversationMessage } from './conversationMessage.js';

type SystemNoticeMessage = Extract<ConversationMessage, { kind: 'system_notice' }>;

/** A run the user stopped surfaces through the error channel but is not a failure. */
export function isCancelledNotice(
  message: Pick<SystemNoticeMessage, 'failureKind' | 'failureDetail' | 'terminal'>,
): boolean {
  const failureKind =
    message.failureDetail?.failureKind ?? message.failureKind ?? message.terminal?.failureKind;
  return failureKind === 'cancelled' || message.terminal?.kind === 'cancelled';
}
