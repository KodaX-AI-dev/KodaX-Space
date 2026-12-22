import { randomUUID } from 'node:crypto';
import { runIdempotentSessionSend, SendNotAdmittedError } from '../kodax/send-admission.js';
import { SkillRejected } from '../kodax/skill-admission.js';
import {
  reserveSkillOperation,
  saveSkillReceipt,
  skillFingerprint,
  skillOperation,
} from '../kodax/skill-receipts.js';
import { runtimeHostAdapter } from '../kodax/runtime-host-adapter.js';
import { ensureProviderKeyInjected } from '../providers/credentials.js';
import type { WebContents } from 'electron';
import type { ChannelInput, ChannelOutput } from '@kodax-space/space-ipc-schema';
import {
  canReadSkillReceipt,
  isSkillHost,
  type SkillAccess,
  type SkillHost,
} from '../kodax/skill-host.js';
import { kodaxHost } from '../kodax/host.js';
import { loadPersistedSessionFresh } from '../kodax/session-store.js';
import { getSessionRuntimeStore } from '../kodax/session-runtime-store.js';
import { sessionFlagStore } from '../projects/session-flag-store.js';
import {
  MissingSkillSession,
  requireSkillSession,
  resolveSkill,
  visibleSkillCommands,
} from './skill-status.js';
import type { SpaceExtensionStore } from './store.js';

type Prepare = ChannelInput<'space.extensions.prepareSkill'>;
type Scope = ChannelInput<'space.extensions.skillStatus'>;
type Prepared = ChannelOutput<'space.extensions.prepareSkill'>;
type Draft = {
  input: Prepare;
  digest: string;
  permission?: string;
  resolution: Extract<Awaited<ReturnType<typeof resolveSkill>>, { state: 'ready' }> & {
    connection: SkillHost['connection'];
  };
  release: () => void;
};

// Only the primary application document can own a preparation, even during navigation.
let owner:
  | {
      sender: WebContents;
      scope: Scope;
      session: ReturnType<typeof kodaxHost.get>;
      permission?: string;
      drafts: Map<string, Draft>;
      clear: () => void;
    }
  | undefined;

function sameScope(a: Scope, b: Scope) {
  return a.sessionId === b.sessionId && a.surface === b.surface && a.projectRoot === b.projectRoot;
}

export function observeSkillScope(sender: WebContents, scope: Scope) {
  const session = kodaxHost.get(scope.sessionId);
  const permission = session?.permissionMode;
  if (
    owner?.sender === sender &&
    owner.session === session &&
    owner.permission === permission &&
    sameScope(owner.scope, scope)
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
  digest: string,
  permission: string | undefined,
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
  owned.set(draftId, { input, digest, permission, resolution, release });
  return draftId;
}

export async function prepareSkill(
  store: SpaceExtensionStore,
  host: SkillAccess,
  sender: WebContents,
  input: Prepare,
): Promise<Prepared> {
  const current = observeSkillScope(sender, input);
  const { session, managed, permission } = await requireSkillSession(input);
  if (session.isRunning()) return { state: 'blocked' };
  const entry = await store.withSkillInstallation(
    input.installationId,
    (active) => active && { ...active, activation: store.activationSignal(input.installationId) },
  );
  if (!entry) return { state: 'unavailable' };
  const command = visibleSkillCommands(entry.manifest, input.surface).find(
    (c) => c.id === input.commandId,
  );
  if (!command) return { state: 'unavailable' };
  if (!isSkillHost(host)) return { state: host };
  const { connection } = host;
  const { activation } = entry;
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
  const resolution = { ...result, connection };
  return {
    state: 'ready',
    draftId: remember(current.drafts, input, entry.digest, permission, resolution, activation),
    unsavedSession,
    target: result.target,
    expiresAt: result.expiresAt,
    extensionId: entry.manifest.id,
    extensionName: entry.manifest.name,
    text: command.action.text,
  };
}

type Send = ChannelInput<'space.extensions.sendSkill'>;
type Receipt = ChannelOutput<'space.extensions.sendSkill'>;

export async function sendSkill(
  store: SpaceExtensionStore,
  host: SkillAccess,
  sender: WebContents,
  input: Send,
): Promise<Receipt> {
  const { managed, session, permission } = await requireSkillSession(input);
  const fingerprint = skillFingerprint(sender.id, input);
  const saved = await skillOperation(input, fingerprint);
  if (saved && saved.receipt.state !== 'unknown') return saved.receipt;
  const register = (draft?: Draft, denied = false) =>
    runIdempotentSessionSend<Receipt>(input.operationId, fingerprint, async () => {
      if (saved) return saved.receipt;
      const reserve = reserveSkillOperation.bind(null, input, fingerprint);
      if (!draft) return reserve('stale');
      draft.release();
      if (denied) return reserve('denied');
      if (session.isRunning()) return reserve('busy');
      if (!isSkillHost(host)) return reserve(host);
      if (host.connection !== draft.resolution.connection) return reserve('stale');
      const reserved = await reserve();
      if (reserved.state === 'rejected') return reserved;
      const receipt = await admitSkill(host, input, draft.resolution, managed, permission);
      return saveSkillReceipt(input, fingerprint, receipt);
    });
  const current = owner;
  const draft = current?.drafts.get(input.draftId);
  if (!current || !draft) return register();
  const { result } = await store.withSkillInstallation(draft.input.installationId, (active) => {
    const valid =
      active?.digest === draft.digest &&
      current === owner &&
      current.sender === sender &&
      !sender.isDestroyed() &&
      current.drafts.get(input.draftId) === draft &&
      draft.resolution.expiresAt > Date.now() &&
      current.session === managed &&
      kodaxHost.get(input.sessionId) === managed &&
      sameScope(draft.input, input) &&
      visibleSkillCommands(active.manifest, input.surface).some(
        (c) => c.id === draft.input.commandId,
      );
    // Never return the admission promise itself to the installation queue.
    const denied = draft.permission !== permission || session.permissionMode !== permission;
    return { result: register(valid ? draft : undefined, denied) };
  });
  return result;
}

async function readScopedOperation(input: ChannelInput<'space.extensions.recoverSkill'>) {
  try {
    await requireSkillSession(input);
  } catch (error) {
    // A receipt outlives a deleted Session and its Space metadata. Only its saved
    // owner may query it. A read error or a different live scope never qualifies.
    if (
      !(error instanceof MissingSkillSession) ||
      (await sessionFlagStore.list())[input.sessionId]?.archivedAt
    )
      throw error;
    const saved = await skillOperation(input);
    if (!saved) throw error;
    return saved;
  }
  return skillOperation(input);
}

export async function recoverSkill(
  input: ChannelInput<'space.extensions.recoverSkill'>,
): Promise<Receipt> {
  const saved = await readScopedOperation(input);
  if (!saved) return { state: 'unknown' };
  if (saved.receipt.state !== 'unknown' || !canReadSkillReceipt()) return saved.receipt;
  const runId = await runtimeHostAdapter
    .recoverSkillRun(input.sessionId, input.operationId)
    .catch(() => undefined); // A missing or inaccessible receipt never proves rejection.
  if (!runId) return { state: 'unknown' };
  await readScopedOperation(input);
  return saveSkillReceipt(input, saved.fingerprint, { state: 'accepted', runId });
}

async function admitSkill(
  host: SkillHost,
  input: Send,
  resolution: Draft['resolution'],
  expected: ReturnType<typeof kodaxHost.get>,
  permission: string | undefined,
): Promise<Receipt> {
  let started = false;
  try {
    if (!expected) await kodaxHost.tryResume(input.sessionId);
    const { managed } = await requireSkillSession(input);
    if (expected && expected !== managed) return { state: 'rejected', reason: 'stale' };
    if (!managed?.sendSkill) return { state: 'rejected', reason: 'unsupported' };
    const allowed = permission ?? managed.permissionMode;
    const current = () =>
      kodaxHost.get(input.sessionId) === managed &&
      managed.permissionMode === allowed &&
      resolution.expiresAt > Date.now();
    await ensureProviderKeyInjected(managed.provider);
    if (!current()) return { state: 'rejected', reason: 'stale' };
    const { target, evidence } = resolution;
    const origin = target.provider === 'kodax.builtin' ? 'builtin' : 'extension';
    started = true;
    const result = await managed.sendSkill(input.text, input.operationId, {
      host,
      current,
      skill: { target: { ...target, origin }, evidence },
    });
    if (!result.accepted)
      return {
        state: 'rejected',
        reason: result.reason === 'skill_requires_idle' ? 'busy' : 'unavailable',
      };
    if (!result.runId || result.queued) return { state: 'unknown' };
    return { state: 'accepted', runId: result.runId };
  } catch (error) {
    // Never propagate adapter diagnostics to the renderer.
    if (error instanceof SkillRejected) return { state: 'rejected', reason: error.reason };
    if (started && !(error instanceof SendNotAdmittedError)) return { state: 'unknown' };
    return { state: 'rejected', reason: 'unavailable' };
  }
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
  if (!draft || !sameScope(draft.input, input)) return { discarded: false };
  draft.release();
  return { discarded: draft.resolution.expiresAt > Date.now() };
}
