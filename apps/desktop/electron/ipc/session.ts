// Session IPC handlers — F003
//
// 5 个 invoke channel 全部委托给 kodaxHost 单例处理。
// 所有 handler 在 registerChannel 内被 zod 包装（入参/出参/异常三路 envelope）。

import { registerChannel, registerChannelWithEvent } from './register.js';
import { validateProjectRoot } from './validate.js';
import {
  kodaxHost,
  modelBelongsToProvider,
  providerDescriptor,
  providerIsConfigured,
} from '../kodax/host.js';
import { projectStore } from '../projects/store.js';
import { sessionFlagStore } from '../projects/session-flag-store.js';
import { SessionOutputTracker, sessionOutputFileStore } from '../projects/session-output-files.js';
import { settingsStore } from '../settings/store.js';

// v0.1.5: canonProjectRoot 抽到 schema 包共享 util（renderer + main 同一实现），
// 修 F040/F041 review MED-3 的 normalize 不一致。
// IS_WIN 在 main 侧用 process.platform；renderer 同名函数用 navigator.userAgent。
import { canonProjectRoot as canonProjectRootShared } from '@kodax-space/space-ipc-schema';
const IS_WIN_MAIN = process.platform === 'win32';
function canonProjectRoot(p: string): string {
  return canonProjectRootShared(p, IS_WIN_MAIN);
}

export function assertSessionSendScope(
  session: {
    readonly sessionId: string;
    readonly projectRoot: string;
    readonly surface?: SessionMeta['surface'];
  },
  expected: {
    readonly expectedProjectRoot?: string;
    readonly expectedSurface?: SessionMeta['surface'];
  },
): void {
  if (
    expected.expectedProjectRoot !== undefined &&
    canonProjectRoot(session.projectRoot) !== canonProjectRoot(expected.expectedProjectRoot)
  ) {
    throw new Error(
      `session/project mismatch: session ${session.sessionId} is scoped to ${session.projectRoot}, not ${expected.expectedProjectRoot}`,
    );
  }

  const actualSurface = session.surface ?? 'code';
  if (expected.expectedSurface !== undefined && actualSurface !== expected.expectedSurface) {
    throw new Error(
      `session/surface mismatch: session ${session.sessionId} is scoped to ${actualSurface}, not ${expected.expectedSurface}`,
    );
  }
}
import { agentsMdEditTargets, loadAgentsMd, type AgentsFile } from '../kodax/agents-md-loader.js';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { getKodaxDir } from '../kodax/data-paths.js';
import {
  loadKodaxCustomProviders,
  loadKodaxUserDefaults,
  registerKodaxCustomProviders,
  type KodaxConfigCustomProvider,
} from '../kodax/user-config.js';
import { isBuiltinId } from '../providers/catalog.js';
import { providerConfigStore } from '../providers/config.js';
import { runtimeHostAdapter } from '../kodax/runtime-host-adapter.js';
import { runtimeProjectionController } from '../kodax/runtime/runtime-projection-controller.js';
import { runWithCoderAdmission } from '../kodax/coder-admission.js';
import { partnerSourceStore } from '../kodax/partner-source-store.js';
import { limitSessionHistoryWithLocalNotices } from './history-window.js';
import { resolveRuntimeDefaults } from '../kodax/runtime-defaults.js';
import { getSessionRuntimeStore } from '../kodax/session-runtime-store.js';
import { getSkillRegistry } from '../skill/registry.js';
import { getSpaceExpertCatalog } from '../space-extensions/runtime.js';
import type { SpaceExpertCatalog } from '../space-extensions/experts.js';
import type { ManagedSession } from '../kodax/session-adapter.js';
import { assertSpaceExtensionSender } from './space-extensions.js';
import { observeLiveChanges, pushToRenderer } from './push.js';
import { getSessionLocalNoticeStore } from '../kodax/session-local-notice-store.js';
import {
  assertArtifactPathInClipboardSandbox,
  finalizePendingClipboardArtifacts,
  prepareClipboardArtifactsForSend,
} from './clipboard.js';
import { ensureProviderKeyInjected } from './provider.js';
import { buildAttachmentPathOverlay } from '../kodax/attachment-path-overlay.js';
import { issueSessionImageAttachment } from '../window/session-attachment-protocol.js';
import { getDiagnosticsLogger } from '../diagnostics/runtime.js';
import { sessionHistoryChannel } from '@kodax-space/space-ipc-schema';
import type {
  AgentsFileMeta,
  ChannelInput,
  ChannelOutput,
  InputArtifact,
  PartnerExpertSnapshotT,
  PartnerExpertStateT,
  PartnerConnectorSelectionT,
  PartnerConnectorSnapshotT,
  PartnerConnectorStateT,
  SessionMeta,
} from '@kodax-space/space-ipc-schema';
import { notAdmitted, SendNotAdmittedError } from '../kodax/send-admission.js';

interface SessionSendOperationRecord {
  readonly fingerprint: string;
  readonly result: Promise<unknown>;
  state: 'pending' | 'settled';
}

const MAX_SESSION_SEND_OPERATIONS = 256;
const sessionSendOperations = new Map<string, SessionSendOperationRecord>();

/** Keep admission idempotency ahead of attachment validation and draft cleanup. */
export function runIdempotentSessionSend<T>(
  operationId: string | undefined,
  fingerprint: string,
  operation: () => Promise<T>,
): Promise<T> {
  if (operationId === undefined) return operation();
  const existing = sessionSendOperations.get(operationId);
  if (existing) {
    if (existing.fingerprint !== fingerprint) {
      return Promise.reject(
        new Error(`session.send operation ${operationId} reused for a different request`),
      );
    }
    sessionSendOperations.delete(operationId);
    sessionSendOperations.set(operationId, existing);
    return existing.result as Promise<T>;
  }

  while (sessionSendOperations.size >= MAX_SESSION_SEND_OPERATIONS) {
    const settled = [...sessionSendOperations].find(([, record]) => record.state === 'settled');
    if (!settled) {
      return Promise.reject(new Error('session.send in-flight capacity reached'));
    }
    sessionSendOperations.delete(settled[0]);
  }
  const result = Promise.resolve().then(operation);
  const record: SessionSendOperationRecord = { fingerprint, result, state: 'pending' };
  sessionSendOperations.set(operationId, record);
  void result.then(
    () => {
      record.state = 'settled';
    },
    (error: unknown) => {
      record.state = 'settled';
      // Nothing reached the Runtime, so an exact retry must run again rather than replay this.
      if (
        error instanceof SendNotAdmittedError &&
        sessionSendOperations.get(operationId) === record
      )
        sessionSendOperations.delete(operationId);
    },
  );
  return result;
}

const sessionHistoryOperationTails = new Map<string, Promise<void>>();

/**
 * The Runtime browsing window is mutable presentation state. Keep the complete history handler
 * single-writer per Session so an older continuation cannot resume after a newer request and
 * reinstall its window. Different Sessions remain fully parallel.
 */
export async function runSerializedSessionHistoryOperation<T>(
  sessionId: string,
  operation: () => Promise<T>,
): Promise<T> {
  const previous = sessionHistoryOperationTails.get(sessionId) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.catch(() => undefined).then(() => current);
  sessionHistoryOperationTails.set(sessionId, tail);
  await previous.catch(() => undefined);
  try {
    return await operation();
  } finally {
    release();
    if (sessionHistoryOperationTails.get(sessionId) === tail) {
      sessionHistoryOperationTails.delete(sessionId);
    }
  }
}

function assertSafePagedHistoryMutation(sessionId: string, hasExactTarget: boolean): void {
  const session = kodaxHost.get(sessionId);
  if (session !== undefined && !hasExactTarget) {
    throw new Error(
      'An exact persisted history boundary is required for a Runtime-backed Session mutation.',
    );
  }
}

export async function truncateLocalNoticesAfterSuccessfulRewind(
  input: { readonly sessionId: string; readonly localNoticeCutoffSentAt?: number },
  result: { readonly ok: boolean; readonly diskRewound?: boolean },
  store: Pick<
    ReturnType<typeof getSessionLocalNoticeStore>,
    'truncateBefore'
  > = getSessionLocalNoticeStore(),
): Promise<void> {
  if (result.ok && result.diskRewound === true && input.localNoticeCutoffSentAt !== undefined) {
    await store.truncateBefore(input.sessionId, input.localNoticeCutoffSentAt);
  }
}

export function resolveHistoricalRuntimeIdentity(input: {
  readonly persisted?: { readonly provider?: string; readonly model?: string };
  readonly fallbackProvider?: string;
  readonly fallbackModel?: string;
  readonly kodaxCustomProviders?: readonly KodaxConfigCustomProvider[];
}): {
  readonly provider?: string;
  readonly model?: string;
  readonly runtimeMetadataSource: 'persisted' | 'current-default-fallback';
} {
  const customProviders = input.kodaxCustomProviders ?? [];
  const persistedProvider = input.persisted?.provider;
  const providerIsValid =
    persistedProvider !== undefined && providerIsConfigured(persistedProvider, customProviders);
  const provider = providerIsValid
    ? persistedProvider
    : (input.fallbackProvider ?? persistedProvider);
  if (provider === undefined) return { runtimeMetadataSource: 'current-default-fallback' };
  const requestedModel = providerIsValid
    ? (input.persisted?.model ?? providerDescriptor(provider, customProviders)?.defaultModel)
    : input.fallbackModel;
  const model =
    requestedModel && modelBelongsToProvider(provider, requestedModel, customProviders)
      ? requestedModel
      : undefined;
  const exact =
    providerIsValid && input.persisted?.model !== undefined && model === input.persisted.model;
  return {
    provider,
    ...(model !== undefined ? { model } : {}),
    runtimeMetadataSource: exact ? 'persisted' : 'current-default-fallback',
  };
}

export interface SessionDeleteOperations {
  readonly deleteSession: (sessionId: string) => Promise<boolean>;
  readonly deleteRuntime: (sessionId: string) => Promise<void>;
  readonly deleteLocalNotices: (sessionId: string) => Promise<void>;
  readonly deleteFlags: (sessionId: string) => Promise<void>;
  readonly deleteOutputFiles: (sessionId: string) => Promise<void>;
}

export async function deleteSessionForIpc(
  sessionId: string,
  operations: SessionDeleteOperations = {
    deleteSession: (id) => kodaxHost.delete(id),
    deleteRuntime: (id) => getSessionRuntimeStore().delete(id),
    deleteLocalNotices: (id) => getSessionLocalNoticeStore().delete(id),
    deleteFlags: (id) => sessionFlagStore.remove(id),
    deleteOutputFiles: (id) => sessionOutputFileStore.remove(id),
  },
): Promise<{ deleted: boolean; reason?: 'session_running' }> {
  const deleted = await operations.deleteSession(sessionId);
  if (!deleted) return { deleted: false, reason: 'session_running' };
  await operations.deleteRuntime(sessionId);
  await operations.deleteLocalNotices(sessionId);
  await operations.deleteFlags(sessionId);
  await operations.deleteOutputFiles(sessionId);
  return { deleted: true };
}

async function commitRuntimeMutationForIpc(
  sessionId: string,
  mutate: () => boolean,
): Promise<boolean> {
  const result = await kodaxHost.commitRuntimeMutation(sessionId, mutate);
  if (result === 'persist-failed') {
    throw new Error(
      `session runtime metadata could not be persisted; change was rolled back: ${sessionId}`,
    );
  }
  return result === 'ok';
}

// SDK lazy + cached import — 跟其他 SDK 接入点 (agent.ts, queue.ts, catalog.ts) 同模式。
// listRunningSessions handler 用; main 是 CJS,SDK subpath 是 ESM-only,必须动态 import 一次,
// 之后 module cache 直接返回 (审查 Batch 4 M1 consistency)。
type SdkSessionModule = typeof import('@kodax-ai/kodax/session');
let sdkSessionCache: SdkSessionModule | null = null;
async function loadSdkSessionCached(): Promise<SdkSessionModule> {
  if (sdkSessionCache === null) {
    sdkSessionCache = await import('@kodax-ai/kodax/session');
  }
  return sdkSessionCache;
}

type SdkMediaModule = Pick<
  typeof import('@kodax-ai/kodax/media'),
  'inferVideoMediaType' | 'validateInputArtifactsForModel'
>;
let sdkMediaCache: SdkMediaModule | null = null;
async function loadSdkMediaCached(): Promise<SdkMediaModule> {
  if (sdkMediaCache === null) {
    sdkMediaCache = await import('@kodax-ai/kodax/media');
  }
  return sdkMediaCache;
}

const VIDEO_SNIFF_BYTES = 4096;

/**
 * Local video attachments are passed by Host path instead of copying 20+ MiB over IPC.
 * Enforce absolute path, supported video extension (never .ts/.mts/.cts), regular file,
 * and container magic-byte verification so arbitrary host files cannot be read as video.
 */
async function assertValidLocalVideoArtifact(
  artifact: Extract<InputArtifact, { readonly kind: 'video' }>,
): Promise<void> {
  if (!path.isAbsolute(artifact.path)) {
    throw new Error(`video artifact path must be absolute: ${artifact.path}`);
  }
  const sdkMedia = await loadSdkMediaCached();
  if (!sdkMedia.inferVideoMediaType(artifact.path)) {
    throw new Error(`unsupported video file extension: ${path.basename(artifact.path)}`);
  }
  const stats = await fsp.stat(artifact.path);
  if (!stats.isFile() || stats.size <= 0) {
    throw new Error(`video artifact is not a readable non-empty file: ${path.basename(artifact.path)}`);
  }
  const handle = await fsp.open(artifact.path, 'r');
  try {
    const header = Buffer.alloc(Math.min(VIDEO_SNIFF_BYTES, stats.size));
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    const { detectVideoMediaType } = await import('@kodax-ai/kodax/llm');
    if (!detectVideoMediaType(header.subarray(0, bytesRead))) {
      throw new Error(`invalid video container header: ${path.basename(artifact.path)}`);
    }
  } finally {
    await handle.close();
  }
}

async function validateInputArtifactsForSession(
  artifacts: readonly InputArtifact[] | undefined,
  session: { readonly provider: string; readonly model?: string },
): Promise<void> {
  if (!artifacts || artifacts.length === 0) return;
  const sdk = await loadSdkMediaCached();
  try {
    sdk.validateInputArtifactsForModel(artifacts, {
      provider: session.provider,
      ...(session.model ? { model: session.model } : {}),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`input artifact preflight failed: ${message}`);
  }
}

// Keep SDK source fields compatible with IPC; Main adds optional edit-target metadata.
// (双向 assignability：a→b 和 b→a 都必须成立，等同于结构等价。)
// 用 export 让 tsc noUnusedLocals 不报错（type-only export 不影响 runtime）
export type _AssertAgentsFileShapeEqual = AgentsFile extends AgentsFileMeta
  ? AgentsFileMeta extends AgentsFile
    ? true
    : never
  : never;

export interface SessionChannelsOptions {
  readonly beginCoderAdmission?: () => () => void;
}

type PartnerExpertCatalogAccess = Pick<SpaceExpertCatalog, 'resolve' | 'requireAvailable'>;
type PartnerExpertChannelRegistrar = <
  C extends 'session.partnerExpert.get' | 'session.partnerExpert.set',
>(
  name: C,
  handler: Parameters<typeof registerChannelWithEvent<C>>[1],
) => void;
const partnerExpertMutationTails = new Map<string, Promise<void>>();
const partnerConnectorMutationTails = new Map<string, Promise<void>>();

export interface PartnerConnectorSessionAccess {
  resolveSelections(
    selections: readonly PartnerConnectorSelectionT[],
  ): Promise<PartnerConnectorSnapshotT[]>;
  describeBindings(bindings: readonly PartnerConnectorSnapshotT[]): Promise<PartnerConnectorStateT>;
}

async function connectorSessionService(): Promise<PartnerConnectorSessionAccess> {
  return (await import('../partner-connectors/runtime.js')).getPartnerConnectorService();
}

/**
 * 校验 providerId 实际存在于 catalog / custom-providers。
 * review F008 C1-sec：schema 只验格式，不验存在性——必须 main 端再过一层。
 */
async function assertProviderExists(providerId: string): Promise<void> {
  if (isBuiltinId(providerId)) return;
  await providerConfigStore.load();
  if (providerConfigStore.getCustom(providerId)) return;
  if ((await loadKodaxCustomProviders()).some((p) => p.id === providerId)) return;
  throw new Error('unknown providerId');
}

async function ensureCustomProviderRegistered(providerId: string): Promise<void> {
  if (isBuiltinId(providerId)) return;
  await providerConfigStore.load();
  await registerKodaxCustomProviders(providerConfigStore.listCustom());
}

/** Writes one exact allowed AGENTS.md path atomically; never infers a path from SDK scope. */
export async function saveAgentsMdForIpc(
  input: ChannelInput<'session.agentsMd.save'>,
  kodaxGlobalDir = getKodaxDir(),
): Promise<ChannelOutput<'session.agentsMd.save'>> {
  const session = kodaxHost.get(input.sessionId);
  if (!session) {
    throw new Error(`session not found: ${input.sessionId}`);
  }
  const fs = await import('node:fs/promises');
  const path = await import('node:path');
  const crypto = await import('node:crypto');

  const allowed = Object.values(agentsMdEditTargets(session.projectRoot, kodaxGlobalDir));
  const targetPath = allowed.find((candidate) => candidate === path.resolve(input.path));
  if (targetPath === undefined) {
    throw new Error(`AGENTS.md path is not editable: ${input.path}`);
  }
  // ~/.kodax 与 <project>/.kodax 可能尚不存在；失败留给下面写入时统一报错
  await fs.mkdir(path.dirname(targetPath), { mode: 0o700, recursive: true }).catch(() => {});

  // 原子写: 同目录 tmp 文件 → rename。tmp 名带随机后缀防并发覆盖。
  const tmpSuffix = crypto.randomBytes(4).toString('hex');
  const tmpPath = `${targetPath}.tmp-${tmpSuffix}`;
  try {
    await fs.writeFile(tmpPath, input.content, { mode: 0o600 });
    await fs.rename(tmpPath, targetPath);
  } catch (err) {
    // 清理 tmp (best-effort, 不影响 error 抛出)
    await fs.unlink(tmpPath).catch(() => {});
    throw new Error(
      `failed to write AGENTS.md: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  return { ok: true, path: targetPath };
}

export async function forkSessionForIpc(
  input: ChannelInput<'session.fork'>,
): Promise<ChannelOutput<'session.fork'>> {
  if (!kodaxHost.get(input.sessionId)) {
    await kodaxHost.tryResume(input.sessionId);
  }
  assertSafePagedHistoryMutation(
    input.sessionId,
    input.historyBoundary !== undefined || input.turn !== undefined,
  );
  const result = await kodaxHost.fork(
    input.sessionId,
    input.forkPointTurnIdx,
    input.historyBoundary,
    input.turn,
  );
  if (!result) {
    throw new Error(`session not found: ${input.sessionId}`);
  }
  return result;
}

export async function recoverSessionForIpc(
  input: ChannelInput<'session.recover'>,
): Promise<ChannelOutput<'session.recover'>> {
  if (!kodaxHost.get(input.sessionId)) {
    await kodaxHost.tryResume(input.sessionId);
  }
  const result = await kodaxHost.recover(input.sessionId);
  if (!result) {
    throw new Error(`session not found: ${input.sessionId}`);
  }
  return result;
}

export async function rewindSessionForIpc(
  input: ChannelInput<'session.rewind'>,
): Promise<ChannelOutput<'session.rewind'>> {
  if (!kodaxHost.get(input.sessionId)) {
    await kodaxHost.tryResume(input.sessionId);
  }
  assertSafePagedHistoryMutation(
    input.sessionId,
    input.historyBoundary !== undefined || input.confirmedTurn !== undefined,
  );
  const result = await kodaxHost.rewind(
    input.sessionId,
    input.rewindPastTurnIdx,
    input.historyBoundary,
    input.confirmedTurn,
  );
  await truncateLocalNoticesAfterSuccessfulRewind(input, result);
  return result;
}

export async function createSessionForIpc(
  input: ChannelInput<'session.create'>,
  options: SessionChannelsOptions = {},
  expertCatalog: PartnerExpertCatalogAccess = getSpaceExpertCatalog(),
  connectorService?: PartnerConnectorSessionAccess,
): Promise<ChannelOutput<'session.create'>> {
  const releaseModeSwitchAdmission = options.beginCoderAdmission?.() ?? (() => undefined);
  try {
    const projectRoot = validateProjectRoot(input.projectRoot);
    if (input.partnerExpert && input.surface !== 'partner') {
      throw new Error('Experts are only available in Partner sessions');
    }
    if (input.partnerExpert && input.ephemeral) {
      throw new Error('Partner experts require a persistent session');
    }
    if (input.partnerConnectors?.length && input.surface !== 'partner') {
      throw new Error('Connectors are only available in Partner sessions');
    }
    if (input.partnerConnectors?.length && input.ephemeral) {
      throw new Error('Partner connectors require a persistent session');
    }
    const partnerConnectors = input.partnerConnectors?.length
      ? await (connectorService ?? (await connectorSessionService())).resolveSelections(
          input.partnerConnectors,
        )
      : undefined;
    // Renderer supplies identity only. The trusted, enabled package owns the prompt.
    const partnerExpert = input.partnerExpert
      ? await expertCatalog.resolve(input.partnerExpert)
      : undefined;
    await assertPartnerExpertSkillAvailable(partnerExpert, projectRoot, true);
    await assertProviderExists(input.provider);
    await ensureCustomProviderRegistered(input.provider);
    await ensureProviderKeyInjected(input.provider);
    const kodaxCustomProviders = !isBuiltinId(input.provider)
      ? await loadKodaxCustomProviders()
      : [];
    const effectiveModel =
      input.model ?? providerDescriptor(input.provider, kodaxCustomProviders)?.defaultModel;
    const runtimeDefaults = await resolveRuntimeDefaults({
      explicit: {
        reasoningMode: input.reasoningMode,
        permissionMode: input.permissionMode,
        agentMode: input.agentMode,
      },
    });
    const savedRuntimeDefaults =
      input.surface !== 'partner' && !input.ephemeral
        ? (await settingsStore.load()).runtimeDefaults
        : undefined;
    const allocatedSessionId = await runtimeHostAdapter.createSession(
      {
        projectRoot,
        surface: input.surface ?? 'code',
        ephemeral: input.ephemeral ?? false,
      },
      savedRuntimeDefaults?.workMode,
      savedRuntimeDefaults?.toolMode,
    );
    const { sessionId, createdAt } = kodaxHost.createSession({
      sessionId: allocatedSessionId,
      projectRoot,
      provider: input.provider,
      // Renderer usually supplies resolveActiveModel(), but main must still
      // materialize the provider default when callers omit an explicit override.
      ...(effectiveModel !== undefined ? { model: effectiveModel } : {}),
      reasoningMode: runtimeDefaults.reasoningMode,
      permissionMode: runtimeDefaults.permissionMode,
      agentMode: runtimeDefaults.agentMode,
      // F045: 工作面（Coder / Partner）。缺省 'code'。host 落盘成 SDK session tag。
      surface: input.surface,
      ephemeral: input.ephemeral,
      partnerExpert,
      partnerConnectors,
    });
    // v0.1.6 cleanup: 用 ~/.kodax/config.json 的 thinking 默认值初始化新 session。
    // 不传 schema 改动——renderer 没必要知道 thinking 默认值，main 直接 fill 即可。
    // model 不在这里 fill：跨 provider 切换时 KodaX config 里的 model 名通常对不上
    // 用户在 Space 选的 provider；要正确填要做 provider×model 映射，留 v0.1.7+。
    try {
      const kodaxDefaults = await loadKodaxUserDefaults();
      if (kodaxDefaults.thinking !== undefined) {
        kodaxHost.setThinking(sessionId, kodaxDefaults.thinking);
      }
    } catch (err) {
      console.warn(
        '[session.create] kodax defaults fill failed:',
        err instanceof Error ? err.message : err,
      );
    }
    if (input.ephemeral !== true && !(await kodaxHost.persistRuntime(sessionId))) {
      await kodaxHost.delete(sessionId);
      throw new Error('session runtime metadata could not be persisted');
    }
    await runtimeHostAdapter
      .syncWikiMountsForSession(sessionId, { projectRoot, activeProvider: input.provider })
      .catch((error: unknown) => {
        console.warn(
          `[session.create] wiki mount sync failed for ${sessionId}:`,
          error instanceof Error ? error.message : String(error),
        );
      });
    return {
      sessionId,
      createdAt,
      reasoningMode: runtimeDefaults.reasoningMode,
      permissionMode: runtimeDefaults.permissionMode,
      agentMode: runtimeDefaults.agentMode,
      ...(input.surface === 'partner' ? { partnerExpert: partnerExpert ?? null } : {}),
      ...(input.surface === 'partner' ? { partnerConnectors: partnerConnectors ?? [] } : {}),
    };
  } finally {
    releaseModeSwitchAdmission();
  }
}

async function requirePartnerSession(sessionId: string): Promise<ManagedSession> {
  if (!kodaxHost.get(sessionId)) await kodaxHost.tryResume(sessionId);
  const session = kodaxHost.get(sessionId);
  if (!session) throw new Error(`session not found: ${sessionId}`);
  if (session.surface !== 'partner')
    throw new Error('Experts are only available in Partner sessions');
  return session;
}

async function assertPartnerExpertSkillAvailable(
  snapshot: PartnerExpertSnapshotT | null | undefined,
  projectRoot: string,
  refresh = false,
): Promise<void> {
  const name = snapshot?.useSkill === false ? undefined : snapshot?.expert.skillRef;
  if (!name) return;
  const unavailable = `Partner expert Skill '${name}' is unavailable. Choose prompt-only or repair the configured Skill.`;
  const registry = await getSkillRegistry(projectRoot);
  // Binding/re-enabling is an explicit user action: refresh the existing registry,
  // then read metadata only. Never expand dynamic context or run hooks on selection.
  if (refresh) await registry.reload();
  if (!registry.get(name)) throw new Error(unavailable);
  let skill;
  try {
    skill = await registry.loadFull(name);
  } catch {
    throw new Error(unavailable);
  }
  if (skill.context === 'fork') {
    throw new Error(
      'Partner expert Skill requires unsupported fork execution. Choose prompt-only or configure an inline Skill.',
    );
  }
}

async function readPartnerExpertState(
  session: ManagedSession,
  expertCatalog: PartnerExpertCatalogAccess,
  publish = false,
): Promise<PartnerExpertStateT> {
  for (;;) {
    const bound = session.partnerExpert;
    const state: PartnerExpertStateT = {
      expert: bound ? structuredClone(bound) : null,
      available: true,
    };
    if (bound) {
      try {
        await expertCatalog.requireAvailable(bound);
        await assertPartnerExpertSkillAvailable(bound, session.projectRoot);
      } catch (error) {
        state.available = false;
        state.unavailableReason = (
          error instanceof Error ? error.message : 'Extension unavailable'
        ).slice(0, 280);
      }
    }
    if (kodaxHost.get(session.sessionId) !== session) {
      throw new Error(`session no longer attached: ${session.sessionId}`);
    }
    // Availability is asynchronous: a later committed selection must not be overwritten
    // by an earlier slow get/set result or changed push. Pending writes are still invisible.
    if (session.partnerExpert !== bound) continue;
    if (publish)
      pushToRenderer('session.partnerExpert.changed', { sessionId: session.sessionId, state });
    return state;
  }
}

export async function getPartnerExpertForIpc(
  input: ChannelInput<'session.partnerExpert.get'>,
  expertCatalog: PartnerExpertCatalogAccess = getSpaceExpertCatalog(),
): Promise<PartnerExpertStateT> {
  return readPartnerExpertState(await requirePartnerSession(input.sessionId), expertCatalog);
}

export async function setPartnerExpertForIpc(
  input: ChannelInput<'session.partnerExpert.set'>,
  expertCatalog: PartnerExpertCatalogAccess = getSpaceExpertCatalog(),
): Promise<PartnerExpertStateT> {
  // Reserve inbound order before any asynchronous resume/catalog/Skill validation.
  // Host serialization alone starts too late: an older slow selection could otherwise
  // commit after a later removal has already been acknowledged.
  const previous = partnerExpertMutationTails.get(input.sessionId) ?? Promise.resolve();
  const mutation = previous.then(async () => {
    const session = await requirePartnerSession(input.sessionId);
    if (session.ephemeral) throw new Error('Partner experts require a persistent session');
    let snapshot: PartnerExpertSnapshotT | null = null;
    const current = session.partnerExpert;
    if (
      input.expert &&
      current &&
      input.expert.extensionId === current.extensionId &&
      input.expert.expertId === current.expert.id &&
      input.expert.revision === current.expert.revision
    ) {
      // A preference toggle does not consent to upgrading the bound prompt/revision.
      // An enabled newer package may still serve this previous, immutable snapshot.
      snapshot = structuredClone(current);
      await expertCatalog.requireAvailable(snapshot);
      delete snapshot.useSkill;
      if (input.expert.useSkill !== undefined) snapshot.useSkill = input.expert.useSkill;
    } else if (input.expert) {
      snapshot = await expertCatalog.resolve(input.expert);
    }
    await assertPartnerExpertSkillAvailable(snapshot, session.projectRoot, true);
    const outcome = await kodaxHost.setPartnerExpert(input.sessionId, snapshot);
    if (outcome === 'persist-failed') {
      throw new Error('Partner expert could not be persisted; the previous expert is unchanged');
    }
    if (outcome === 'session-not-found') throw new Error(`session not found: ${input.sessionId}`);
    return session;
  });
  const tail = mutation.then(
    () => undefined,
    () => undefined,
  );
  partnerExpertMutationTails.set(input.sessionId, tail);
  void tail.then(() => {
    if (partnerExpertMutationTails.get(input.sessionId) === tail) {
      partnerExpertMutationTails.delete(input.sessionId);
    }
  });
  const session = await mutation;
  // Slow availability reporting is outside the mutation queue. A later clear can
  // commit, and readPartnerExpertState will then report that latest committed state.
  return readPartnerExpertState(session, expertCatalog, true);
}

/** Extension frames cannot directly mutate Session authority or inspect another host view. */
export function registerPartnerExpertChannels(
  register: PartnerExpertChannelRegistrar = registerChannelWithEvent,
): void {
  register('session.partnerExpert.get', (input, event) => {
    assertSpaceExtensionSender(event);
    return getPartnerExpertForIpc(input);
  });
  register('session.partnerExpert.set', (input, event) => {
    assertSpaceExtensionSender(event);
    return setPartnerExpertForIpc(input);
  });
}

async function readPartnerConnectorState(
  session: ManagedSession,
  service?: PartnerConnectorSessionAccess,
  publish = false,
): Promise<PartnerConnectorStateT> {
  for (;;) {
    const bindings = session.partnerConnectors;
    const state = bindings?.length
      ? await (service ?? (await connectorSessionService())).describeBindings(bindings)
      : { connectors: [] };
    if (session.partnerConnectors !== bindings) continue;
    if (publish)
      pushToRenderer('session.partnerConnectors.changed', { sessionId: session.sessionId, state });
    return state;
  }
}

export async function getPartnerConnectorsForIpc(
  input: ChannelInput<'session.partnerConnectors.get'>,
  service?: PartnerConnectorSessionAccess,
): Promise<PartnerConnectorStateT> {
  return readPartnerConnectorState(await requirePartnerSession(input.sessionId), service);
}

/** Removing a chip revokes authority even when the remaining packages/accounts are offline. */
function retainedConnectorBindings(
  current: readonly PartnerConnectorSnapshotT[],
  selections: readonly PartnerConnectorSelectionT[],
): readonly PartnerConnectorSnapshotT[] | undefined {
  if (selections.length >= current.length) return undefined;
  const retained: PartnerConnectorSnapshotT[] = [];
  for (const selection of selections) {
    const binding = current.find((item) => item.connectionId === selection.connectionId);
    if (
      !binding ||
      retained.includes(binding) ||
      binding.extensionId !== selection.extensionId ||
      binding.connectorId !== selection.connectorId ||
      binding.connectionRevision !== selection.connectionRevision ||
      binding.adapter !== selection.adapter ||
      binding.mailbox !== selection.mailbox ||
      binding.allowCreateDocument !== selection.allowCreateDocument ||
      binding.createFolderUrl !== selection.createFolderUrl ||
      binding.createBaseFolderUrl !== selection.createBaseFolderUrl ||
      binding.documents.length !== selection.documents.length ||
      binding.documents.some(
        (document, index) =>
          document.url !== selection.documents[index]?.url ||
          document.access !== selection.documents[index]?.access,
      )
    )
      return undefined;
    retained.push(binding);
  }
  return retained;
}

export async function setPartnerConnectorsForIpc(
  input: ChannelInput<'session.partnerConnectors.set'>,
  service?: PartnerConnectorSessionAccess,
): Promise<PartnerConnectorStateT> {
  const previous = partnerConnectorMutationTails.get(input.sessionId) ?? Promise.resolve();
  const mutation = previous.then(async () => {
    const session = await requirePartnerSession(input.sessionId);
    if (session.ephemeral) throw new Error('Partner connectors require a persistent session');
    const retained = retainedConnectorBindings(session.partnerConnectors ?? [], input.connectors);
    const bindings =
      retained ??
      (input.connectors.length
        ? await (service ?? (await connectorSessionService())).resolveSelections(input.connectors)
        : []);
    const outcome = await kodaxHost.setPartnerConnectors(input.sessionId, bindings);
    if (outcome === 'persist-failed')
      throw new Error(
        'Connector selection could not be persisted; the previous scope is unchanged',
      );
    if (outcome === 'session-not-found') throw new Error(`session not found: ${input.sessionId}`);
    return session;
  });
  const tail = mutation.then(
    () => undefined,
    () => undefined,
  );
  partnerConnectorMutationTails.set(input.sessionId, tail);
  void tail.then(() => {
    if (partnerConnectorMutationTails.get(input.sessionId) === tail)
      partnerConnectorMutationTails.delete(input.sessionId);
  });
  return readPartnerConnectorState(await mutation, service, true);
}

type PartnerConnectorChannelRegistrar = <
  C extends 'session.partnerConnectors.get' | 'session.partnerConnectors.set',
>(
  name: C,
  handler: Parameters<typeof registerChannelWithEvent<C>>[1],
) => void;

export function registerPartnerConnectorChannels(
  register: PartnerConnectorChannelRegistrar = registerChannelWithEvent,
): void {
  register('session.partnerConnectors.get', (input, event) => {
    assertSpaceExtensionSender(event);
    return getPartnerConnectorsForIpc(input);
  });
  register('session.partnerConnectors.set', (input, event) => {
    assertSpaceExtensionSender(event);
    return setPartnerConnectorsForIpc(input);
  });
}

export function registerSessionChannels(options: SessionChannelsOptions = {}): void {
  registerPartnerExpertChannels();
  registerPartnerConnectorChannels();
  registerChannelWithEvent('session.create', (input, event) => {
    if (input.partnerExpert || input.partnerConnectors) assertSpaceExtensionSender(event);
    return createSessionForIpc(input, options);
  });

  registerChannel('session.promoteEphemeral', (input) =>
    runWithCoderAdmission(options, async () => {
      const promoted = await kodaxHost.promoteEphemeral(input.sessionId);
      return { promoted };
    }),
  );

  // session.send
  registerChannel('session.send', (input) =>
    runIdempotentSessionSend(input.operationId, JSON.stringify(input), async () => {
      const existingSession = kodaxHost.get(input.sessionId);
      const releaseModeSwitchAdmission = options.beginCoderAdmission?.() ?? (() => undefined);
      let admissionStarted = false;
      try {
        let session = existingSession;
        if (!session) {
          // Lazy resume：sessionId 不在 in-flight，但磁盘上可能 persisted —— 重启 Space
          // 后从 Recents 点击的 session 走这条路。tryResume 内部走 createSession 接管
          // 原 sessionId，SDK 按 id 自动 resume lineage。
          const resumed = await kodaxHost.tryResume(input.sessionId);
          if (!resumed) {
            throw new Error(`session not found: ${input.sessionId}`);
          }
          session = kodaxHost.get(input.sessionId);
          if (!session) {
            throw new Error(`session resume failed: ${input.sessionId}`);
          }
        }
        // 第一次 send 时自动给 session 起个临时标题（基于 prompt 头部）。
        // ensureTitle 已经在 host 里做"title === undefined 才填"的判断，重复调用安全。
        assertSessionSendScope(session, {
          expectedProjectRoot: input.expectedProjectRoot,
          expectedSurface: input.expectedSurface,
        });
        if (input.partnerPromptOverlay !== undefined && session.surface !== 'partner') {
          throw new Error('partnerPromptOverlay is only accepted for Partner sessions');
        }
        if (input.partnerRetrievalScope !== undefined) {
          if (session.surface !== 'partner') {
            throw new Error('partnerRetrievalScope is only accepted for Partner sessions');
          }
          await partnerSourceStore.setScope(
            input.sessionId,
            session.projectRoot,
            input.partnerRetrievalScope,
          );
        }
        kodaxHost.ensureTitle(input.sessionId, input.prompt);
        // send 是 fire-and-forget——立刻 ACK，事件流通过 push 推
        // send() returns a factual admission result. If the turn is running,
        // Real adapter accepts the prompt into the requested queue mode so the UI
        // can show a queued acknowledgement instead of a HANDLER_ERROR.
        // OC-31 v0.1.9: input.artifacts (image paste / drag-drop) 透传给 session.send，
        // real-session 把它塞进 KodaXOptions.context.inputArtifacts → SDK 拼 multimodal content。
        //
        // review HIGH-2 fix: renderer 可能传任意 path 进 artifacts (eg /etc/passwd) 让 SDK
        // 把任意文件读进 multimodal content 发给 LLM。这里在调 session.send 前对每个 artifact
        // path 做沙箱校验——必须落在持久 Session attachment 目录或兼容的旧版临时
        // clipboard 目录之内，且 sid 等于本次 send 的 sessionId (不许跨 session 引用图)。
        const imageArtifacts =
          input.artifacts?.filter(
            (a): a is Extract<InputArtifact, { readonly kind: 'image' }> => a.kind === 'image',
          ) ?? [];
        const videoArtifacts =
          input.artifacts?.filter(
            (a): a is Extract<InputArtifact, { readonly kind: 'video' }> => a.kind === 'video',
          ) ?? [];
        for (const a of imageArtifacts) {
          await assertArtifactPathInClipboardSandbox(input.sessionId, a.path);
        }
        for (const a of videoArtifacts) {
          await assertValidLocalVideoArtifact(a);
        }
        if (input.attachmentPaths) {
          for (const attachment of input.attachmentPaths) {
            if (!path.isAbsolute(attachment.path)) {
              throw new Error(`attachment path must be absolute: ${attachment.path}`);
            }
          }
        }
        await ensureProviderKeyInjected(session.provider);
        const modelMedia = await import('../providers/model-images.js');
        if (await modelMedia.modelRejectsImageInput(input.artifacts, session.provider, session.model)) {
          return {
            accepted: false as const,
            reason: 'image_input_unsupported' as const,
            queueMode: input.queueMode,
          };
        }
        if (await modelMedia.modelRejectsVideoInput(input.artifacts, session.provider, session.model)) {
          return {
            accepted: false as const,
            reason: 'video_input_unsupported' as const,
            queueMode: input.queueMode,
          };
        }
        await validateInputArtifactsForSession(input.artifacts, session);
        const preparedImageArtifacts =
          imageArtifacts.length > 0
            ? await prepareClipboardArtifactsForSend(input.sessionId, imageArtifacts)
            : [];
        const preparedArtifacts: InputArtifact[] | undefined =
          preparedImageArtifacts.length > 0 || videoArtifacts.length > 0
            ? [...preparedImageArtifacts, ...videoArtifacts]
            : undefined;
        const attachmentPathOverlay = buildAttachmentPathOverlay(input.attachmentPaths);
        const promptOverlay = [input.partnerPromptOverlay, attachmentPathOverlay]
          .filter((part): part is string => part !== undefined)
          .join('\n\n');
        admissionStarted = true;
        const result = await session.send(input.prompt, preparedArtifacts, {
          queueMode: input.queueMode,
          ...(promptOverlay ? { promptOverlay } : {}),
          ...(input.operationId !== undefined ? { operationId: input.operationId } : {}),
        });
        if (!result.accepted) {
          return {
            accepted: false as const,
            reason: result.reason,
            queueMode: result.queueMode,
          };
        }
        if (imageArtifacts.length > 0) {
          await finalizePendingClipboardArtifacts(input.sessionId, imageArtifacts).catch(
            (error: unknown) => {
              console.warn(
                `[session.send] accepted prompt but failed to remove draft attachments: ${
                  error instanceof Error ? error.message : String(error)
                }`,
              );
            },
          );
        }
        const attachments =
          preparedImageArtifacts.length > 0
            ? await Promise.all(
                preparedImageArtifacts.map((artifact, ordinal) =>
                  issueSessionImageAttachment({
                    sessionId: input.sessionId,
                    artifactPath: artifact.path,
                    declaredMediaType: artifact.mediaType,
                    ordinal,
                  }),
                ),
              )
            : undefined;
        return {
          accepted: true as const,
          ...(result.queued
            ? { queued: true, queueId: result.queueId, queueMode: result.queueMode }
            : {}),
          ...(result.runId !== undefined ? { runId: result.runId } : {}),
          ...(attachments !== undefined ? { attachments } : {}),
        };
      } catch (error: unknown) {
        // Checks before session.send() submit nothing; session.send() tags its own early failures.
        throw admissionStarted ? error : notAdmitted(error);
      } finally {
        releaseModeSwitchAdmission();
      }
    }),
  );

  // session.cancel
  registerChannel('session.cancel', async (input) => {
    return kodaxHost.cancel(input.sessionId, input.runId, input.requestId, input.retry);
  });

  // session.list
  // 可选 projectRoot 过滤——左抽屉切项目时只拉本项目下的 session。
  // 按 lastActivityAt 倒序，最近活动的在最前。
  //
  // 安全：
  //   - filter 同样过 validateProjectRoot——schema 只检字符串长度，
  //     不验证 abs path / no NUL / no ..
  //   - 用 path.normalize 后比较——避免 trailing slash / 大小写差异导致 filter miss
  //     （比如 session 存了 /Users/foo/proj，renderer 传 /Users/foo/proj/ 应该匹配）
  // Read-only hydration deliberately stays outside executable Coder admission. Navigation must
  // not delay a mode switch or complete exit after all real work has stopped.
  const SESSION_LIST_SCAN_LIMIT = 50_000;
  registerChannel('session.list', async (input) => {
    // reviewer MEDIUM-3: projectFilter 必须在传给 listMerged 前 normalize，
    // 让 SDK 层和 IPC 层比较同一形态（避免 Windows 路径 / 大小写 / trailing
    // slash 不一致让 persisted session 静默丢失）。
    // F005 v0.1.5：filter 必须是 allowlist 项目；保留 unfiltered（全部 session）路径。
    let projectFilter: string | undefined;
    if (input?.projectRoot !== undefined) {
      projectFilter = canonProjectRoot(await projectStore.assertAllowed(input.projectRoot));
    }
    // FEATURE_038: 合并视图 — in-flight (in-memory) ∪ SDK persisted
    // 传给 host.listMerged 的 projectRoot 是 canonical 形态（SDK listSessions 内部
    // 自己 normalize；当前 SDK 版本 projectRoot filter 不严格——本层再过一道 canon
    // 比较兜底）。
    // F045: surface 过滤透传给 host.listMerged（在合并 in-flight ∪ persisted 后统一 filter）。
    // 不传 = 全部（含历史无 tag 的，向后兼容）。Coder = surface!=='partner'，Partner = 'partner'。
    // F149: sessionIds 按 id 取（置顶任务可能在最近窗口外），扫描到 schema 上限再过滤。
    const wantedIds = input?.sessionIds === undefined ? undefined : new Set(input.sessionIds);
    const merged = await kodaxHost.listMerged({
      projectRoot: projectFilter,
      surface: input?.surface,
      limit: wantedIds === undefined ? input?.limit : SESSION_LIST_SCAN_LIMIT,
    });

    // Persisted session 没有真运行时设置——磁盘上只 SDK lineage + gitRoot。先准备一份
    // user-defaults 兜底，给 sidebar UI 占位用。
    // loadKodaxUserDefaults 模块级缓存命中后零成本; providerConfigStore.load 自己缓存。
    // 并行 await 两个 promise——它们彼此无依赖，并行版省一个 turn 调度 ms。
    // tryResume 路径走相同 resolution，两边对齐，避免 UI 一闪即变。
    let persistedProviderFallback: string | undefined;
    let persistedModelFallback: string | undefined;
    const [[udResult, providerLoadResult], baseRuntimeDefaults, kodaxCustomProviders] =
      await Promise.all([
        Promise.allSettled([loadKodaxUserDefaults(), providerConfigStore.load()]),
        resolveRuntimeDefaults(),
        loadKodaxCustomProviders().catch(() => []),
      ]);
    if (udResult.status === 'fulfilled') {
      const ud = udResult.value;
      if (ud.provider) persistedProviderFallback = ud.provider;
      if (ud.model) persistedModelFallback = ud.model;
    }
    // Space defaultProviderId 优先级高于 KodaX user defaults——用户在 Space 设过默认 provider
    // 应该胜出；providerConfigStore.load 失败时保留 user-defaults。
    if (providerLoadResult.status === 'fulfilled') {
      const defaultId = providerConfigStore.getDefaultProviderId();
      if (defaultId) persistedProviderFallback = defaultId;
    }
    // SDK summaries own genuine message time; retain Runtime activity for live work
    // and older summaries that only expose creation time.
    // The renderer repeats this overlay because session.list can race Runtime startup.
    const runtimeProfile = runtimeProjectionController.profileSnapshot();
    const runtimeSessions = new Map(
      runtimeProfile.sessions.map((session) => [session.sessionId, session] as const),
    );
    const runtimeActivity = new Map(
      runtimeProfile.sessionActivity?.map((activity) => [
        activity.sessionId,
        activity.lastActivityAt,
      ]),
    );
    const withTs = merged
      .filter((m) => {
        if (wantedIds !== undefined && !wantedIds.has(m.sessionId)) return false;
        if (projectFilter === undefined) return true;
        if (m.kind === 'in-flight') {
          return canonProjectRoot(m.projectRoot) === projectFilter;
        }
        // persisted 的 projectRoot 来自 SDK runtimeInfo.workspaceRoot ?? gitRoot。
        // 当 SDK summary 缺这俩字段（fast path / 早期版本），projectRoot=undefined——
        // 此时无法本地 filter；保守地保留它，让用户看得到（宁可串项目，也比"以前的
        // session 全消失"体验好）。新版 SDK slow path 一旦填满 runtimeInfo 就走精确匹配。
        if (m.projectRoot === undefined) return true;
        return canonProjectRoot(m.projectRoot) === projectFilter;
      })
      .map((m) => {
        const runtimeSession = runtimeSessions.get(m.sessionId);
        const runtimeActivityAt = runtimeActivity.get(m.sessionId) ?? 0;
        const messageAt = m.lastMessageAt !== undefined ? Date.parse(m.lastMessageAt) : NaN;
        const lastMessageAt =
          Number.isFinite(messageAt) && messageAt >= 0
            ? Math.max(messageAt, runtimeSession?.lastMessageAt ?? 0)
            : runtimeSession?.lastMessageAt;
        if (m.kind === 'in-flight') {
          const lastActivityAt =
            lastMessageAt ??
            Math.max(m.lastActivityAt, runtimeSession?.lastActivityAt ?? 0, runtimeActivityAt);
          return {
            item: m,
            createdAt: m.createdAt,
            lastActivityAt,
            lastMessageAt,
            sortKey: lastActivityAt,
          };
        }
        const parsedCreatedAt = m.createdAt !== undefined ? Date.parse(m.createdAt) : 0;
        const sdkCreatedAt = Number.isFinite(parsedCreatedAt) ? parsedCreatedAt : 0;
        const createdAt = sdkCreatedAt > 0 ? sdkCreatedAt : (runtimeSession?.createdAt ?? 0);
        const lastActivityAt =
          lastMessageAt ??
          Math.max(createdAt, runtimeSession?.lastActivityAt ?? 0, runtimeActivityAt);
        return { item: m, createdAt, lastActivityAt, lastMessageAt, sortKey: lastActivityAt };
      })
      .sort((a, b) => b.sortKey - a.sortKey);
    const sessions: SessionMeta[] = await Promise.all(
      withTs.map(async ({ item, createdAt, lastActivityAt, lastMessageAt }) => {
        if (item.kind === 'in-flight') {
          // in-flight 没有 msgCount 字段（ManagedSession 不跟用户消息计数），dashboard
          // 用 sessions[].msgCount ?? userMessagesBuffer.length 双源 fallback。
          // model 是用户 /model 设的值（undefined = provider 默认），透出去让 dashboard
          // 能按真 model 维度做 Favorite model 统计。
          return {
            sessionId: item.sessionId,
            projectRoot: item.projectRoot,
            provider: item.provider,
            reasoningMode: item.reasoningMode,
            permissionMode: item.permissionMode,
            agentMode: item.agentMode,
            surface: item.surface,
            ...(item.surface === 'partner' ? { partnerExpert: item.partnerExpert ?? null } : {}),
            ...(item.surface === 'partner'
              ? { partnerConnectors: item.partnerConnectors ? [...item.partnerConnectors] : [] }
              : {}),
            title: item.title,
            createdAt: item.createdAt,
            lastActivityAt,
            ...(lastMessageAt !== undefined ? { lastMessageAt } : {}),
            parentSessionId: item.parentSessionId,
            forkPointTurnIdx: item.forkPointTurnIdx,
            model: item.model,
          };
        }
        // persisted: 运行时设置用 user-default 占位（Space defaultProviderId →
        // ~/.kodax/config.json）。tryResume 用同样链路 resolve，保证 sidebar 显示和
        // 真激活后的运行时设置一致。
        //
        // msgCount 直接透传 SDK summary 给的值——这是 dashboard 重启后 Messages 数
        // 正确的关键（无需扫 jsonl 内容，SDK 已经 fast-path 缓存了 summary）。
        // Read the per-session sidecar once. Previously resolveRuntimeDefaults()
        // read it internally while this mapper read the same file again for the
        // provider/model identity. The global defaults are identical for every
        // row in this response, so resolve them once above and overlay the one
        // session-specific layer here.
        const persistedRuntime = await getSessionRuntimeStore().read(item.sessionId);
        const identity = resolveHistoricalRuntimeIdentity({
          ...(persistedRuntime !== null ? { persisted: persistedRuntime } : {}),
          ...(persistedProviderFallback !== undefined
            ? { fallbackProvider: persistedProviderFallback }
            : {}),
          ...(persistedModelFallback !== undefined
            ? { fallbackModel: persistedModelFallback }
            : {}),
          kodaxCustomProviders,
        });
        return {
          sessionId: item.sessionId,
          // A project-scoped query is authoritative even when an SDK summary omits
          // runtimeInfo.workspaceRoot/gitRoot (observed on the Linux slow path).
          // Falling back directly to '/' makes the renderer group valid sessions
          // outside their project and display that project as empty.
          projectRoot: item.projectRoot ?? projectFilter ?? '/',
          ...(identity.provider !== undefined ? { provider: identity.provider } : {}),
          reasoningMode: persistedRuntime?.reasoningMode ?? baseRuntimeDefaults.reasoningMode,
          permissionMode: persistedRuntime?.permissionMode ?? baseRuntimeDefaults.permissionMode,
          agentMode: persistedRuntime?.agentMode ?? baseRuntimeDefaults.agentMode,
          // F045: 真值——来自 SDK summary.tag 反推（host.listMerged 已派生），非占位。
          surface: item.surface,
          ...(item.surface === 'partner'
            ? { partnerExpert: persistedRuntime?.partnerExpert ?? null }
            : {}),
          ...(item.surface === 'partner'
            ? {
                partnerConnectors: persistedRuntime?.partnerConnectors
                  ? [...persistedRuntime.partnerConnectors]
                  : [],
              }
            : {}),
          title: item.title,
          createdAt,
          lastActivityAt,
          ...(lastMessageAt !== undefined ? { lastMessageAt } : {}),
          msgCount: item.msgCount,
          model: identity.model,
          runtimeMetadataSource: identity.runtimeMetadataSource,
        };
      }),
    );
    return { sessions };
  });

  // session.delete
  registerChannel('session.delete', (input) =>
    runWithCoderAdmission(options, () => deleteSessionForIpc(input.sessionId)),
  );

  // F149: 任务置顶 / 归档标记——Space 自己的侧栏状态，不触碰会话本身，故不走 Coder admission。
  registerChannel('session.flags.list', async () => ({ flags: await sessionFlagStore.list() }));
  registerChannel('session.flags.set', async (input) => ({
    flags: await sessionFlagStore.set(input.sessionId, input),
  }));

  // F151: files the Session's Runs created or changed, for the Results view. Read-only.
  registerChannel('session.outputFiles.list', (input) =>
    sessionOutputFileStore.list(input.sessionId),
  );
  const outputTracker = new SessionOutputTracker({
    resolveProjectRoot: (id) => {
      const session = kodaxHost.get(id);
      return session && session.surface !== 'partner' ? session.projectRoot : null;
    },
    store: sessionOutputFileStore,
    notify: (sessionId) => pushToRenderer('session.outputFiles.changed', { sessionId }),
  });
  observeLiveChanges((update) => void outputTracker.observe(update));

  // session.setTitle
  registerChannel('session.setTitle', (input) =>
    runWithCoderAdmission(options, async () => {
      const ok = await kodaxHost.setTitle(input.sessionId, input.title);
      if (ok) {
        void runtimeHostAdapter.renameSession(input.sessionId, input.title);
      }
      return { ok };
    }),
  );

  // session.setReasoningMode — F008
  registerChannel('session.setReasoningMode', (input) =>
    runWithCoderAdmission(options, async () => {
      const ok = await commitRuntimeMutationForIpc(input.sessionId, () =>
        kodaxHost.setReasoningMode(input.sessionId, input.mode),
      );
      return { ok };
    }),
  );

  // session.setProvider — F008
  // 必须先验 providerId 真实存在——schema 只验格式，不验 catalog（review C1-sec）
  registerChannel('session.setProvider', (input) =>
    runWithCoderAdmission(options, async () => {
      await assertProviderExists(input.providerId);
      await ensureCustomProviderRegistered(input.providerId);
      await ensureProviderKeyInjected(input.providerId);
      const kodaxCustomProviders = !isBuiltinId(input.providerId)
        ? await loadKodaxCustomProviders()
        : [];
      const defaultModel = providerDescriptor(input.providerId, kodaxCustomProviders)?.defaultModel;
      const ok = await commitRuntimeMutationForIpc(input.sessionId, () => {
        const providerOk = kodaxHost.setProvider(input.sessionId, input.providerId);
        return providerOk && kodaxHost.setModel(input.sessionId, defaultModel);
      });
      return { ok };
    }),
  );

  // session.setPermissionMode — FEATURE_029 canonical 3 mode
  // Daemon Coder 会把设置提交给 Runtime，下一次具体 tool call 即按新 mode 决策；
  // embedded / Partner / legacy 的 run-scoped guardrail 从下一轮 send 生效。
  registerChannel('session.setPermissionMode', (input) =>
    runWithCoderAdmission(options, async () => {
      const ok = await commitRuntimeMutationForIpc(input.sessionId, () =>
        kodaxHost.setPermissionMode(input.sessionId, input.mode),
      );
      return { ok };
    }),
  );

  registerChannel('session.setWorkMode', (input) =>
    runWithCoderAdmission(options, () => runtimeHostAdapter.updateWorkMode(input)),
  );

  registerChannel('session.setToolMode', (input) =>
    runWithCoderAdmission(options, () => runtimeHostAdapter.updateToolMode(input)),
  );

  // session.setAgentMode — 切 KodaX agent 形态 (AMA / SA)。
  // AMA = 多 agent 协作（KodaX 默认）；SA = 单 agent 降级路径，接口并发受限时使用。
  // 切换不重启 in-flight session，下一条 prompt 走新形态。
  registerChannel('session.setAgentMode', (input) =>
    runWithCoderAdmission(options, async () => {
      const ok = await commitRuntimeMutationForIpc(input.sessionId, () =>
        kodaxHost.setAgentMode(input.sessionId, input.agentMode),
      );
      return { ok };
    }),
  );

  // session.fork — FEATURE_038 (持久化)
  // v0.1.6: SDK forkSession 写盘出新 sessionId；host 用 source 运行时设置实例化
  // 新 ManagedSession 入 in-memory map。events 复制仍由 renderer 完成（重启后从
  // SDK loadSession 重放是 v0.1.7+ 优化）。
  registerChannel('session.fork', (input) =>
    runWithCoderAdmission(options, () => forkSessionForIpc(input)),
  );

  // session.recover — SDK rc.5 failureDetail.historyRejected 的恢复入口：
  // Runtime 从源会话的确定性摘要派生新会话（不调用模型），源会话不变。
  registerChannel('session.recover', (input) =>
    runWithCoderAdmission(options, () => recoverSessionForIpc(input)),
  );

  // session.rewind — FEATURE_038 (持久化)
  // v0.1.6: main 端 cancel in-flight (await)，然后 SDK rewindSession 写盘截断；
  // renderer 截断 events 数组。
  registerChannel('session.rewind', (input) =>
    runWithCoderAdmission(options, () => rewindSessionForIpc(input)),
  );

  // session.agentsMd — FEATURE_034
  // 拉取 session.projectRoot 下当前的 AGENTS.md 列表 (global + project)。
  // 每次都重 load（disk stat + read）—— 不缓存，让 AGENTS.md 修改后下次 popout 打开即生效。
  // 安全：projectRoot 在 session.create 已经 validateProjectRoot 过，这里复用 session 持有的值，
  // 不让 renderer 直接传任意路径。
  // **async**：v0.1.6 后 loadAgentsMd 走 SDK loadAgentsFiles (同步 I/O)，保留 async
  // 包装兼容 handler 签名；SDK 抛任何异常都被 loader try/catch 转空数组 (reviewer HIGH-2)。
  registerChannel('session.agentsMd', async (input) => {
    const session = kodaxHost.get(input.sessionId);
    if (!session) {
      throw new Error(`session not found: ${input.sessionId}`);
    }
    const kodaxGlobalDir = getKodaxDir();
    const files = await loadAgentsMd({ projectRoot: session.projectRoot, kodaxGlobalDir });
    return { files, targets: agentsMdEditTargets(session.projectRoot, kodaxGlobalDir) };
  });

  // session.agentsMd.save — REPL /memory inline edit 等价
  //
  // 安全设计:
  //   - renderer 传精确路径，但只能是 agentsMdEditTargets 的三个 AGENTS.md 之一；
  //     SDK scope 是优先级而非位置，按 scope 推路径会覆盖另一个文件
  //   - 原子写: tmp 文件 → fs.rename,避免半写状态被 SDK loadAgentsFiles 读到
  //   - 文件权限 0o600 (与 ~/.kodax/auto-rules.jsonc 等 sensitive config 一致)
  //   - content 256KB schema 上限已经在 envelope 校验
  registerChannel('session.agentsMd.save', (input) => saveAgentsMdForIpc(input));

  // session.listRunning — FEATURE_125 Team Mode peer 列表
  //
  // 调 SDK listRunningSessions(): 全系统活的 KodaX peer 实例 (含别的 Space 窗口 / CLI),
  // 排除自己。Renderer 用来:
  //   - /status slash command 输出
  //   - LeftSidebar 顶部 badge "N other peers" (让用户知道多窗口在跑)
  // SDK 走 file-based discovery (~/.kodax/instances 目录),NEVER throws,no instances dir →
  // [],不阻塞 UI。
  registerChannel('session.listRunning', async () => {
    const sdkSession = await loadSdkSessionCached();
    const list = await sdkSession.listRunningSessions();
    // SDK 返回包括自己 — 用 pid 过滤掉自己; 其他 peer 也限到 64 防 schema 上限
    const myPid = process.pid;
    const peers = list
      .filter((p) => p.pid !== myPid)
      .slice(0, 64)
      .map((p) => ({
        pid: p.pid,
        startedAt: p.startedAt,
        cwd: p.cwd,
        ...(p.sessionId !== undefined ? { sessionId: p.sessionId } : {}),
      }));
    return { peers };
  });

  registerChannel('session.localNotice.append', (input) =>
    runWithCoderAdmission(options, async () => {
      // The durable Space receipt is the single owner. Host appendNotice also publishes a
      // display item, so writing an audit copy there duplicates commands in the conversation.
      await getSessionLocalNoticeStore().append(input.sessionId, input.notice);
      return { ok: true };
    }),
  );

  registerChannel('session.localNotice.replace', async (input) => {
    await getSessionLocalNoticeStore().replace(input.sessionId, input.notices);
    return { ok: true };
  });

  // session.history reads the shared Host's Product history pages plus Space's local notices.
  // History keeps its own per-Session writer queue and Runtime revision/cursor fences. It is a
  // read-only projection and therefore must not participate in executable Coder admission.
  registerChannel('session.history', (input) =>
    runSerializedSessionHistoryOperation(input.sessionId, async () => {
      const localItems = async () =>
        limitSessionHistoryWithLocalNotices(
          [],
          await getSessionLocalNoticeStore().list(input.sessionId),
        );
      const unavailable = async (
        page: { readonly outcome: 'data_changed' } | { readonly outcome: 'runtime_unavailable' },
      ) => ({
        sessionId: input.sessionId,
        requestId: input.requestId,
        items: await localItems(),
        page,
      });
      // History never falls back to a persisted reader while the shared Host is starting.
      if (!runtimeHostAdapter.hasReadyRuntime()) {
        return unavailable({ outcome: 'runtime_unavailable' });
      }
      const startedAt = performance.now();
      const result = await runtimeHostAdapter.readProductHistory(
        input.sessionId,
        input.cursor,
        input.around,
      );
      if (result.outcome === 'data_changed') return unavailable(result);
      const page = result.page;
      if (page === null) {
        return sessionHistoryChannel.output.parse({
          sessionId: input.sessionId,
          requestId: input.requestId,
          items: await localItems(),
          productItems: [],
          page: { outcome: 'ready' as const },
        });
      }
      const output = sessionHistoryChannel.output.parse({
        sessionId: input.sessionId,
        requestId: input.requestId,
        items: await localItems(),
        productItems: page.items,
        conversation: {
          status: page.status,
          issues: page.issues.map(({ code, entryCount }) => ({ code, entryCount })),
        },
        page: {
          outcome: 'ready' as const,
          ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
          ...(page.newerCursor ? { newerCursor: page.newerCursor } : {}),
          ...(page.locatedItemId ? { locatedItemId: page.locatedItemId } : {}),
        },
      });
      // F144 baseline: main-side share of the renderer's history IPC round trip.
      getDiagnosticsLogger()?.debug('session-history', 'handler', undefined, {
        items: page.items.length,
        handlerMs: Math.round(performance.now() - startedAt),
      });
      return output;
    }),
  );
}
