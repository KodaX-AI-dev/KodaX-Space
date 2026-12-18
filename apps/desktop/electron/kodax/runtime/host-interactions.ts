/**
 * Answers to v2 Host interactions. A v1 permission or question id is the v2
 * interaction id, so Space answers what it already shows by that id.
 */
import type { HostCallParams, HostCallResult } from '@kodax-ai/kodax/client';
import type { AskUserHandoffReply } from '@kodax-space/space-ipc-schema';

export type HostPendingInteraction = HostCallResult<'interaction.list', 'local'>['items'][number];
type HostResponse = HostCallParams<'interaction.respond'>['response'];
type HostAnswer = Extract<HostResponse, { kind: 'question' }>['answer'];
type HostAnswers = Extract<HostResponse, { kind: 'question_multi' }>['answers'];
type HostHandoffResponse = Extract<HostResponse, { kind: 'handoff' }>;

export type SpacePermissionDecision = 'allow_once' | 'allow_always' | 'deny';

export interface SpaceQuestionReply {
  readonly cancelled?: true;
  readonly reason?: 'skipped' | 'non_interactive';
  readonly value?: unknown;
  readonly handoff?: AskUserHandoffReply;
}

/** Undefined when the interaction is no permission, or `allow_always` has no persistent grant to give. */
export function permissionResponse(
  interaction: HostPendingInteraction,
  decision: SpacePermissionDecision,
): HostResponse | undefined {
  if (interaction.kind !== 'permission') return undefined;
  if (decision === 'allow_once') return { kind: 'permission', decision: { type: 'allow_once' } };
  if (decision === 'deny') return { kind: 'permission', decision: { type: 'reject' } };
  const persistent = interaction.request.grantSuggestions?.find(
    (suggestion) => suggestion.kind === 'persistent',
  );
  return persistent === undefined
    ? undefined
    : { kind: 'permission', decision: { type: 'allow_always', suggestionId: persistent.id } };
}

/** Undefined when the interaction is no question/handoff. The Host checks the answer's shape. */
export function questionResponse(
  interaction: HostPendingInteraction,
  reply: SpaceQuestionReply,
): HostResponse | undefined {
  if (interaction.kind === 'handoff') {
    if (!reply.handoff) return undefined;
    const response: HostHandoffResponse = {
      kind: 'handoff',
      status: reply.handoff.status,
      ...(reply.handoff.note !== undefined && reply.handoff.note.length > 0
        ? { note: reply.handoff.note }
        : {}),
      ...(reply.handoff.localAttachments !== undefined && reply.handoff.localAttachments.length > 0
        ? {
            localAttachments: reply.handoff.localAttachments.map((item) => ({
              kind: item.kind,
              path: item.path,
              ...(item.mediaType !== undefined ? { mediaType: item.mediaType } : {}),
              ...(item.name !== undefined ? { name: item.name } : {}),
              ...(item.source !== undefined ? { source: item.source } : {}),
              ...(item.description !== undefined ? { description: item.description } : {}),
            })),
          }
        : {}),
    };
    return response;
  }
  if (
    interaction.kind !== 'question' &&
    interaction.kind !== 'question_input' &&
    interaction.kind !== 'question_multi'
  ) {
    return undefined;
  }
  if (reply.cancelled)
    return reply.reason === 'non_interactive'
      ? { kind: 'skip', reason: 'non_interactive' }
      : { kind: 'skip' };
  if (interaction.kind === 'question_input') {
    if (typeof reply.value !== 'string') throw new Error('This question takes typed text.');
    return { kind: 'question_input', text: reply.value };
  }
  if (interaction.kind === 'question_multi') {
    if (typeof reply.value !== 'object' || reply.value === null || Array.isArray(reply.value))
      throw new Error('This question takes answers named by question.');
    return { kind: 'question_multi', answers: reply.value as HostAnswers };
  }
  return { kind: 'question', answer: reply.value as HostAnswer };
}

/** `already_resolved`: another answer, a timeout or a missing interaction settled it first. */
export function answeredInteraction(
  status: HostCallResult<'interaction.respond', 'local'>['status'],
): boolean {
  return status !== 'already_resolved';
}
