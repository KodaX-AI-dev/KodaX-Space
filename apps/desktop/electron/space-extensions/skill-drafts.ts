import { randomUUID } from 'node:crypto';
import type { WebContents } from 'electron';
import type { ChannelInput, ChannelOutput } from '@kodax-space/space-ipc-schema';
import type { SkillHost } from '../kodax/skill-host.js';
import { kodaxHost } from '../kodax/host.js';
import { loadPersistedSessionFresh } from '../kodax/session-store.js';
import { getSessionRuntimeStore } from '../kodax/session-runtime-store.js';
import { sessionFlagStore } from '../projects/session-flag-store.js';
import { requireSkillSession, resolveSkill, visibleSkillCommands } from './skill-status.js';
import type { SpaceExtensionStore } from './store.js';

type Prepare = ChannelInput<'space.extensions.prepareSkill'>;
type Prepared = ChannelOutput<'space.extensions.prepareSkill'>;
type Draft = {
  input: Prepare;
  resolution: Extract<Awaited<ReturnType<typeof resolveSkill>>, { state: 'ready' }>;
  release: () => void;
};

// Only the primary application document can own a preparation, even during navigation.
let owner:
  | {
      sender: WebContents;
      scope: ChannelInput<'space.extensions.skillStatus'>;
      session: ReturnType<typeof kodaxHost.get>;
      permission?: string;
      drafts: Map<string, Draft>;
      clear: () => void;
    }
  | undefined;

export function observeSkillScope(
  sender: WebContents,
  scope: ChannelInput<'space.extensions.skillStatus'>,
) {
  const session = kodaxHost.get(scope.sessionId);
  const permission = session?.permissionMode;
  if (
    owner?.sender === sender &&
    owner.session === session &&
    owner.permission === permission &&
    owner.scope.sessionId === scope.sessionId &&
    owner.scope.surface === scope.surface &&
    owner.scope.projectRoot === scope.projectRoot
  )
    return owner;
  owner?.clear();
  const drafts = new Map<string, Draft>();
  const clear = () => {
    sender.off('destroyed', clear);
    sender.off('did-navigate', clear);
    for (const draft of drafts.values()) draft.release();
    owner = undefined;
  };
  sender.once('destroyed', clear);
  sender.once('did-navigate', clear);
  owner = { sender, session, permission, drafts, clear, scope };
  return owner;
}

function remember(
  owned: Map<string, Draft>,
  input: Prepare,
  resolution: Draft['resolution'],
  activation: AbortSignal,
) {
  const draftId = randomUUID();
  const release = () => {
    clearTimeout(timer);
    activation.removeEventListener('abort', release);
    owned.delete(draftId);
  };
  const timer = setTimeout(release, resolution.expiresAt - Date.now());
  activation.addEventListener('abort', release);
  owned.set(draftId, { input, resolution, release });
  return draftId;
}

export async function prepareSkill(
  store: SpaceExtensionStore,
  host: SkillHost | undefined,
  sender: WebContents,
  input: Prepare,
): Promise<Prepared> {
  const current = observeSkillScope(sender, input);
  const { session, managed, permission } = await requireSkillSession(input);
  if (session.isRunning()) return { state: 'blocked' };
  const entries = await store.listUiCatalog();
  const entry = entries.find((row) => row.installationId === input.installationId);
  if (!entry) return { state: 'unavailable' };
  const command = visibleSkillCommands(entry, input.surface).find((c) => c.id === input.commandId);
  if (!command) return { state: 'unavailable' };
  const activation = store.activationSignal(entry.installationId);
  const result = await resolveSkill(host, session.sessionId, command.action.target);
  if (result.state !== 'ready') return result;
  const unsavedSession = !!managed && (await loadPersistedSessionFresh(input.sessionId)) === null;
  const checked = await requireSkillSession(input);
  if (
    owner !== current ||
    sender.isDestroyed() ||
    activation.aborted ||
    managed !== checked.managed ||
    permission !== checked.permission ||
    result.expiresAt <= Date.now()
  )
    return { state: 'unavailable' };
  if (session.isRunning()) return { state: 'blocked' };
  return {
    state: 'ready',
    draftId: remember(current.drafts, input, result, activation),
    unsavedSession,
    target: result.target,
    expiresAt: result.expiresAt,
    extensionId: entry.extensionId,
    extensionName: entry.extensionName,
    text: command.action.text,
  };
}

// An empty session disappears at exit. An explicit deletion also removes its Space metadata.
export async function recoverSkillText(sessionId: string) {
  const allowed =
    !(await sessionFlagStore.list())[sessionId]?.archivedAt &&
    !!(await getSessionRuntimeStore().read(sessionId)) &&
    !(await kodaxHost.hasSession(sessionId));
  return { allowed };
}

export function discardSkill(
  sender: WebContents,
  input: ChannelInput<'space.extensions.discardSkill'>,
) {
  const owned = owner?.sender === sender ? owner.drafts : undefined;
  const draft = owned?.get(input.draftId);
  if (
    !owned ||
    !draft ||
    draft.input.sessionId !== input.sessionId ||
    draft.input.surface !== input.surface ||
    draft.input.projectRoot !== input.projectRoot
  )
    return { discarded: false };
  draft.release();
  return { discarded: draft.resolution.expiresAt > Date.now() };
}
