import type { SpaceRuntimeInteractionT } from '@kodax-space/space-ipc-schema';

/**
 * Interactions this renderer answered. A Runtime projection is read from the Host before it is
 * delivered, so one read before an answer can still list the answered interaction as pending;
 * prompting for it again would show a request the Host is already resolving.
 */
const answered = new Set<string>();
const LIMIT = 512;

export function rememberAnsweredInteraction(reqId: string): void {
  answered.delete(reqId);
  answered.add(reqId);
  if (answered.size <= LIMIT) return;
  const oldest = answered.keys().next();
  if (!oldest.done) answered.delete(oldest.value);
}

/** Another Host may restore a request the previous one left unsettled, under the same id. */
export function forgetAnsweredInteractions(): void {
  answered.clear();
}

/** The interactions a projection still has to show: pending, and not answered here. */
export function unansweredInteractions(
  interactions: readonly SpaceRuntimeInteractionT[],
): readonly SpaceRuntimeInteractionT[] {
  return interactions.filter(
    (interaction) => interaction.state === 'pending' && !answered.has(interaction.request.reqId),
  );
}
