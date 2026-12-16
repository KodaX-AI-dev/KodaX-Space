import { randomUUID } from 'node:crypto';
import type { WebContents } from 'electron';
import type { ChannelInput, ChannelOutput } from '@kodax-space/space-ipc-schema';
import type { SkillHost } from '../kodax/skill-host.js';
import { requireSkillSession, resolveSkill, visibleSkillCommands } from './skill-status.js';
import type { SpaceExtensionStore } from './store.js';

type Prepare = ChannelInput<'space.extensions.prepareSkill'>;
type Prepared = ChannelOutput<'space.extensions.prepareSkill'>;
type Draft = {
  input: Prepare;
  resolution: Extract<Awaited<ReturnType<typeof resolveSkill>>, { state: 'ready' }>;
  timer: NodeJS.Timeout;
};

// No evidence in the renderer, IPC diagnostics or extension registry.
const drafts = new WeakMap<WebContents, Map<string, Draft>>();

function remember(sender: WebContents, input: Prepare, resolution: Draft['resolution']) {
  const owned = drafts.get(sender) ?? new Map<string, Draft>();
  if (!drafts.has(sender)) {
    drafts.set(sender, owned);
    sender.once('destroyed', () => {
      for (const draft of owned.values()) clearTimeout(draft.timer);
      owned.clear();
    });
  }
  const draftId = randomUUID();
  const timer = setTimeout(() => owned.delete(draftId), resolution.expiresAt - Date.now());
  owned.set(draftId, { input, resolution, timer });
  return draftId;
}

export async function prepareSkill(
  store: SpaceExtensionStore,
  host: SkillHost | undefined,
  sender: WebContents,
  input: Prepare,
): Promise<Prepared> {
  const session = requireSkillSession(input);
  const permission = session.permissionMode;
  if (session.isRunning()) return { state: 'blocked' };
  const entries = await store.listUiCatalog();
  const revision = store.uiCatalogRevision;
  const entry = entries.find((row) => row.installationId === input.installationId);
  if (!entry) return { state: 'unavailable' };
  const command = visibleSkillCommands(entry, input.surface).find((c) => c.id === input.commandId);
  if (!command) return { state: 'unavailable' };
  const result = await resolveSkill(host, session.sessionId, command.action.target);
  if (result.state !== 'ready') return result;
  if (
    sender.isDestroyed() ||
    revision !== store.uiCatalogRevision ||
    session !== requireSkillSession(input) ||
    permission !== session.permissionMode ||
    result.expiresAt <= Date.now()
  )
    return { state: 'unavailable' };
  if (session.isRunning()) return { state: 'blocked' };
  return {
    state: 'ready',
    draftId: remember(sender, input, result),
    target: result.target,
    expiresAt: result.expiresAt,
    extensionId: entry.extensionId,
    extensionName: entry.extensionName,
    text: command.action.text,
  };
}

export function discardSkill(
  sender: WebContents,
  input: ChannelInput<'space.extensions.discardSkill'>,
) {
  const owned = drafts.get(sender);
  const draft = owned?.get(input.draftId);
  if (
    !owned ||
    !draft ||
    draft.input.sessionId !== input.sessionId ||
    draft.input.surface !== input.surface ||
    draft.input.projectRoot !== input.projectRoot
  )
    return { discarded: false };
  clearTimeout(draft.timer);
  return { discarded: owned.delete(input.draftId) };
}
