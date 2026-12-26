import { z } from 'zod';
import {
  canonProjectRoot,
  type ChannelInput,
  type ChannelOutput,
  type SpaceExtensionUiCatalogEntryT,
} from '@kodax-space/space-ipc-schema';
import { kodaxHost } from '../kodax/host.js';
import { runtimeHostAdapter } from '../kodax/runtime-host-adapter.js';
import { getSessionRuntimeStore } from '../kodax/session-runtime-store.js';
import {
  isEphemeralSessionTag,
  loadPersistedSessionFresh,
  sdkTagToSurface,
} from '../kodax/session-store.js';
import { isSkillHost, type SkillAccess, type SkillTarget } from '../kodax/skill-host.js';
import type { SpaceExtensionStore } from './store.js';

type Scope = ChannelInput<'space.extensions.skillStatus'>;
type Binding = ChannelOutput<'space.extensions.skillStatus'>['bindings'][number];
type Status = Binding['status'];

export class MissingSkillSession extends Error {}

// Opening saved history need not instantiate a managed session. Inspect its original scope
// without resuming it or bringing up the runtime for a catalog check.
async function savedScope(sessionId: string) {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(sessionId)) return;
  const saved = await loadPersistedSessionFresh(sessionId);
  if (saved === null) throw new MissingSkillSession('Skill session scope unavailable');
  if (isEphemeralSessionTag(saved.tag) || saved.runtimeInfo?.surface === 'acp') return;
  const projectRoot = saved.runtimeInfo?.workspaceRoot ?? saved.gitRoot;
  if (!projectRoot) return;
  const settings = await getSessionRuntimeStore().read(sessionId);
  return {
    sessionId,
    projectRoot,
    surface: sdkTagToSurface(saved.tag),
    ephemeral: false,
    permissionMode: settings?.permissionMode,
    isRunning: () => !!runtimeHostAdapter.activeRunId(sessionId),
  };
}

export async function requireSkillSession(scope: Scope) {
  const managed = kodaxHost.get(scope.sessionId);
  const session = managed ?? (await savedScope(scope.sessionId));
  const windows = process.platform === 'win32';
  if (
    !session ||
    session.ephemeral ||
    session.surface !== scope.surface ||
    canonProjectRoot(session.projectRoot, windows) !== canonProjectRoot(scope.projectRoot, windows)
  ) {
    throw new Error('Skill session scope unavailable');
  }
  return { session, managed, permission: session.permissionMode };
}

type Resolution =
  | Exclude<Status, { state: 'ready' }>
  | (Extract<Status, { state: 'ready' }> & { evidence: string });

export async function resolveSkill(
  host: SkillAccess,
  sessionId: string,
  target: SkillTarget,
): Promise<Resolution> {
  if (!isSkillHost(host)) return { state: host };
  const origin = target.provider === 'kodax.builtin' ? 'builtin' : 'extension';
  let result: unknown;
  try {
    result = await host.resolve({ sessionId, target: { ...target, origin } });
  } catch {
    // A Host error may include private paths and credentials. Report only the retryable state.
    return { state: 'unavailable' };
  }
  const response = z.object({ state: z.string(), scope: z.string() }).safeParse(result);
  if (!response.success) return { state: 'unavailable' };
  if (response.data.scope !== 'session') return { state: 'needs-context' };
  switch (response.data.state) {
    case 'not_found':
      return { state: 'missing' };
    case 'ambiguous':
      return { state: 'ambiguous' };
    case 'unverified':
      return { state: 'unverified' };
    case 'invocation_not_allowed':
    case 'policy_blocked':
    case 'unsupported_in_scope':
      return { state: 'blocked' };
    case 'ready':
      break;
    default:
      return { state: 'unavailable' };
  }
  return verifySkill(result, target, origin);
}

function verifySkill(
  result: unknown,
  target: SkillTarget,
  origin: 'extension' | 'builtin',
): Resolution {
  const ready = z
    .object({
      resolved: z.object({
        target: z.object({
          kind: z.literal('skill'),
          origin: z.literal(origin),
          provider: z.literal(target.provider),
          key: z.literal(target.key),
        }),
        provenance: z.object({
          verification: z.literal('verified'),
          origin: z.literal(origin),
          provider: z.literal(target.provider),
        }),
        revision: z.string().regex(/^sha256:[a-f0-9]{64}$/),
        eligibility: z.object({ explicit: z.boolean() }),
      }),
    })
    .safeParse(result);
  if (!ready.success) return { state: 'unverified' };
  if (!ready.data.resolved.eligibility.explicit) return { state: 'blocked' };
  const proof = z
    .object({
      evidence: z.string().regex(/\S/),
      expiresAt: z.number().int().gt(Date.now()),
    })
    .safeParse(result);
  if (!proof.success) return { state: 'unavailable' };
  return { state: 'ready', target, ...proof.data };
}

export function visibleSkillCommands(
  entry: Pick<SpaceExtensionUiCatalogEntryT, 'commands' | 'contributes'>,
  surface: Scope['surface'],
) {
  const {
    composerMenus,
    composerQuickActions,
    commandPalette,
    homeSections = [],
    applicationMenus = [],
  } = entry.contributes;
  const applies = (item: { surfaces?: Scope['surface'][] }) =>
    !item.surfaces || item.surfaces.includes(surface);
  const visible = new Set([
    ...[...composerQuickActions, ...commandPalette].filter(applies).map((item) => item.command),
    ...[...composerMenus, ...homeSections, ...applicationMenus]
      .filter(applies)
      .flatMap((group) => group.commands),
  ]);
  return entry.commands.flatMap(({ id, action, surfaces }) =>
    action.type === 'composer.prepareSkill' && applies({ surfaces }) && visible.has(id)
      ? [{ id, action }]
      : [],
  );
}

export async function readSkillStatus(store: SpaceExtensionStore, scope: Scope, host: SkillAccess) {
  const { session, managed, permission } = await requireSkillSession(scope);
  const entries = await store.listUiCatalog();
  const revision = store.uiCatalogRevision;
  const checks = new Map<string, Promise<Status>>();
  const bindings: Promise<Binding>[] = [];
  for (const entry of entries) {
    for (const command of visibleSkillCommands(entry, scope.surface)) {
      const { target } = command.action;
      const key = JSON.stringify([target.provider, target.key]);
      const check =
        checks.get(key) ??
        resolveSkill(host, session.sessionId, target).then(
          (result): Status =>
            result.state === 'ready'
              ? { state: 'ready', target: result.target, expiresAt: result.expiresAt }
              : result,
        );
      checks.set(key, check);
      bindings.push(
        check.then((status) => ({
          installationId: entry.installationId,
          commandId: command.id,
          status,
        })),
      );
    }
  }
  const results = await Promise.all(bindings);
  const current = await requireSkillSession(scope);
  if (revision !== store.uiCatalogRevision) return { bindings: [] };
  if (current.managed !== managed || current.permission !== permission)
    throw new Error('Skill session scope changed');
  for (const row of results) {
    if (row.status.state !== 'ready') continue;
    if (session.isRunning()) row.status = { state: 'blocked' };
    else if (row.status.expiresAt <= Date.now()) row.status = { state: 'unavailable' };
  }
  return { bindings: results };
}
