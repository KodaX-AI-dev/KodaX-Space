import type { RuntimeExitSettlement } from '../kodax/runtime-host-adapter.js';
import assert from 'node:assert/strict';
import { appendFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { afterEach, beforeEach } from 'node:test';

import type {
  KodaXRuntime,
  RuntimeDaemonManagementService,
  RuntimeDaemonRunService,
  RuntimeConnectionState,
  RuntimeDaemonManagementState,
  RuntimeIntegrationHealth,
  RuntimeRunHandle,
  RuntimeRunResult,
  RuntimeRunStatus,
  RuntimeScopedCredentialBroker,
  RuntimeSession,
  RuntimeSessionStatus,
} from '@kodax-ai/kodax/runtime';
import type { AgentEvent, AgentTreeSnapshot } from '@kodax-ai/kodax/agent';
import type {
  ClientExitReceipt,
  ClientSessionView,
  ClientViewItem,
  HostCredentialRequest,
  HostLeaseHandler,
  HostSessionObserver,
  HostSessionView,
  KodaXHostClient,
} from '@kodax-ai/kodax/client';
import { viewReader } from '../kodax/runtime/runtime-view-test-fixture.js';
import { isCoderOwnerRecoveryRestartRequired } from '../kodax/coder-owner-recovery-error.js';
import {
  RuntimeHostAdapter as ProductionRuntimeHostAdapter,
  type RuntimeHostAdapterOptions,
  type SpaceHostClientConnectOptions,
  withDarwinRuntimeDaemonTmpdir,
} from '../kodax/runtime-host-adapter.js';
import { kodaxHost } from '../kodax/host.js';
import { _setRepoIntelEntitlementForTesting } from '../kodax/repo-intel-gate.js';
import {
  SessionRuntimeStore,
  setSessionRuntimeStoreForTesting,
} from '../kodax/session-runtime-store.js';
import {
  invalidatePersistedSessionCache,
  loadPersistedTranscript,
  setSessionStoreImpl,
  type SessionStoreImpl,
} from '../kodax/session-store.js';
import {
  RuntimeProjectionController,
  RuntimeProjectionUnavailableError,
  createPendingSdkRuntimeProjection,
} from '../kodax/runtime/runtime-projection-controller.js';
import { encodeRuntimeActorTaskId } from '../kodax/runtime/runtime-agent-projection.js';

// The in-memory doubles back the v2 client fixture using the SDK's service types.
type FixtureRuntime = Omit<KodaXRuntime, 'runs'> & {
  readonly runs: RuntimeDaemonRunService;
  readonly daemon: RuntimeDaemonManagementService;
};
type FixtureConnectOptions = {
  readonly autoStart: boolean;
  readonly clientInfo: SpaceHostClientConnectOptions['client'];
  readonly daemonLifecycle?: 'interactive';
  readonly daemonStartupSignal?: AbortSignal;
  readonly homeDir?: string;
  readonly onStartupProgress?: SpaceHostClientConnectOptions['onStartupProgress'];
};
type V1BridgeParams = Readonly<Record<string, unknown>>;
type V1Sessions = FixtureRuntime['sessions'];
type HostView = HostSessionView<'local'>;

function definedFields<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, field]) => field !== undefined)) as T;
}

/** The v2 item the Host derives from a v1 view item; an image blob is named by item and ordinal. */
function toHostItem(item: ClientViewItem): HostView['items'][number] {
  const { tool } = item;
  return definedFields({
    id: item.id,
    type: item.type,
    state: item.outputState === 'draft' ? ('live' as const) : ('settled' as const),
    text: item.text,
    textTotal: item.totalTextLength,
    at: item.timestamp,
    runId: item.sourceRunId,
    inputIds: item.inputIds ?? (item.inputId !== undefined ? [item.inputId] : undefined),
    notice:
      item.icon === '⏳'
        ? { kind: 'retry' }
        : item.icon === '✨'
          ? { kind: 'compaction' }
          : undefined,
    attachments: item.attachments?.map((attachment, ordinal) =>
      definedFields({
        kind: attachment.kind,
        blobId: `${item.id}#${ordinal}`,
        path: attachment.path,
        mediaType: attachment.mediaType,
      }),
    ),
    tool:
      tool &&
      definedFields({
        callId: tool.callId,
        name: tool.name,
        status: tool.status,
        inputText: tool.inputText,
        inputTotal: tool.totalInputLength,
        outputSaved: tool.outputPath ? true : undefined,
        progress: tool.progress,
        startedAt: tool.startedAt,
        endedAt: tool.endedAt,
      }),
  }) as HostView['items'][number];
}

/** The v2 view the Host derives from a v1 view; a fixture may name its epoch. */
function toHostView(view: ClientSessionView): HostView {
  return {
    ...view,
    session: {
      ...view.session,
      archived: view.session.archived ?? false,
      messageCount: view.session.msgCount,
      lastRun: view.session.lastRun && {
        id: view.session.lastRun.runId,
        status: view.session.lastRun.status,
        endedAt:
          view.session.lastRun.endedAt === undefined
            ? undefined
            : Date.parse(view.session.lastRun.endedAt),
      },
    },
    items: view.items.map(toHostItem),
    runs: view.runs.map(({ runId, ...run }) => ({ id: runId, ...run })),
    queue: view.queue.map(({ inputId, ...input }) => ({ id: inputId, ...input })),
    workflows: (view as { readonly workflows?: unknown[] }).workflows ?? [],
  } as unknown as HostView;
}

/** v2 `observeSession` over the fake v1 `observeView`: epoch, reset and a final close. */
async function observeV1View(
  sessions: V1Sessions,
  sessionId: string,
  observer: HostSessionObserver<'local'>,
) {
  let epoch: string | undefined;
  return sessions.observeView(
    sessionId,
    (view) => {
      const next = (view as { readonly epoch?: string }).epoch ?? 'epoch-1';
      const reset = epoch !== undefined && epoch !== next;
      epoch = next;
      observer.onView(toHostView(view), { epoch: next, reset });
    },
    {
      onStatus: (status) => {
        if (status.state === 'live' || (status.state === 'closed' && status.reason === 'client'))
          return;
        observer.onClosed?.(status.message ?? status.state);
      },
    },
  );
}

type HostAnswer = (params: V1BridgeParams) => unknown;

/** v2 answers one test gives its fake Runtime; the v1 bridge answers every other method. */
const hostAnswers = new WeakMap<FixtureRuntime, Readonly<Record<string, HostAnswer>>>();

function answerHost(runtime: FixtureRuntime, answers: Readonly<Record<string, HostAnswer>>) {
  hostAnswers.set(runtime, { ...hostAnswers.get(runtime), ...answers });
}

/** A Host error as the v2 client raises it. */
function hostError(code: string, reason?: string): Error {
  return Object.assign(new Error(code), { kodaxCode: code, ...(reason ? { reason } : {}) });
}

function emptyClientView(sessionId: string): ClientSessionView {
  return {
    session: { id: sessionId, title: '' },
    items: [],
    queue: [],
    interactions: [],
    runs: [],
    settings: {},
  };
}

/**
 * Answers the v2 Session methods from the fake v1 Runtime the way the Host's
 * host-rpc does, so a test that only fakes v1 still drives the v2 Session calls.
 */
function v1SessionBridge(
  current: () => FixtureRuntime,
): Readonly<Record<string, (params: V1BridgeParams) => Promise<unknown>>> {
  const sessions = () => current().sessions;
  const sessionId = (params: V1BridgeParams) => params.sessionId as string;
  const fact = (session: RuntimeSession) => ({ ...session, revision: session.metadataRevision });
  // v2 settings are effective: a Session without its own provider has the Host's.
  const settings = (state: Awaited<ReturnType<V1Sessions['getSettingsVersioned']>>) => ({
    settings: { provider: 'anthropic', ...state.value },
    revision: String(state.revision),
    workModeLocked: state.workModeLocked === true,
  });
  const goal = (state: Awaited<ReturnType<V1Sessions['readGoal']>>) => {
    if (state === null) return {};
    const { tokenBudget, lastBlockerKind, ...rest } = state;
    return {
      goal: {
        ...rest,
        ...(tokenBudget == null ? {} : { tokenBudget }),
        ...(lastBlockerKind == null ? {} : { blocker: lastBlockerKind }),
      },
    };
  };
  return {
    'session.get': async (params) => {
      const [session, status] = await Promise.all([
        sessions().load(sessionId(params)),
        sessions().status(sessionId(params)),
      ]);
      return { session: fact(session), phase: status.phase, runId: status.runId };
    },
    'session.create': async ({ projectRoot, ...facts }) => ({
      session: fact(
        await sessions().create({
          ...facts,
          projectPath: projectRoot,
        } as Parameters<V1Sessions['create']>[0]),
      ),
    }),
    'session.recover': async (params) => ({
      session: fact(await sessions().recover({ sessionId: sessionId(params) })),
    }),
    'session.delete': async (params) => {
      try {
        await sessions().delete(sessionId(params));
      } catch (error: unknown) {
        if (!/Session not found/.test(String(error))) throw error;
      }
      return {};
    },
    'session.settings.get': async (params) =>
      settings(await sessions().getSettingsVersioned(sessionId(params))),
    'session.settings.update': async (params) => {
      try {
        return settings(
          await sessions().updateSettingsVersioned(
            sessionId(params),
            params.patch as Parameters<V1Sessions['updateSettingsVersioned']>[1],
            { expectedRevision: Number(params.ifRevision) },
          ),
        );
      } catch (error: unknown) {
        if (/revision/i.test(String(error))) throw hostError('conflict', 'revision_mismatch');
        throw error;
      }
    },
    'config.get': async () => ({
      config: await current().config.read(),
      revision: '1',
      effective: { persisted: 'loaded', entries: {}, credentials: {} },
    }),
    'config.update': async ({ patch }) => ({
      config: await current().config.patch(patch as Record<string, unknown>),
      revision: '2',
    }),
    'tool.list': async (params) => {
      const fromCatalog = await current().catalog.executionTools?.(sessionId(params));
      if (fromCatalog !== undefined) return { items: fromCatalog };
      const extensions = await current().catalog.extensions?.();
      return { items: extensions?.diagnostics?.tools ?? [] };
    },
    'session.goal.get': async (params) => goal(await sessions().readGoal(sessionId(params))),
    'session.goal.create': async ({ sessionId: id, objective, tokenBudget }) =>
      goal(
        await sessions().createGoal({
          sessionId: id as string,
          objective: objective as string,
          ...(tokenBudget === undefined ? {} : { tokenBudget: tokenBudget as number }),
        }),
      ),
    'session.goal.pause': async (params) => goal(await sessions().pauseGoal(sessionId(params))),
    'session.goal.resume': async (params) => goal(await sessions().resumeGoal(sessionId(params))),
    'session.goal.clear': async (params) => {
      await sessions().clearGoal(sessionId(params));
      return {};
    },
    'session.fork': async ({ sessionId: id, turn }) => ({
      session: fact(
        (await sessions().fork({ sessionId: id, turn } as unknown as Parameters<
          V1Sessions['fork']
        >[0])) as RuntimeSession,
      ),
    }),
    'session.rewind': async ({ sessionId: id, turn }) => ({
      session: fact(
        (await sessions().rewind({ sessionId: id, turn } as unknown as Parameters<
          V1Sessions['rewind']
        >[0])) as RuntimeSession,
      ),
    }),
    'history.read': async () => ({ items: [], status: 'resolved', issues: [] }),
    'run.get': async ({ runId }) => ({ run: v2Run(await current().runs.get(runId as string)) }),
    'run.wait': async ({ runId }) => {
      const result = await current().runs.await(runId as string);
      const message = result.error?.message ?? result.terminal?.message;
      return {
        run: {
          id: result.runId,
          sessionId: result.sessionId,
          phase: result.phase,
          provider: 'anthropic',
          outcome: {
            status: result.phase,
            effects: 'none',
            code: result.phase,
            ...(message === undefined ? {} : { message }),
          },
        },
      };
    },
    'lease.register': async ({ requestId, ...lease }) => {
      v2Leases.push({ id: requestId as string, ...lease });
      return { lease: { id: requestId, ...lease } };
    },
    'lease.resume': async ({ kind, leaseId }) => ({ lease: { id: leaseId, kind } }),
    'lease.revoke': async ({ leaseId }) => {
      v2Revoked.push(leaseId as string);
      return {};
    },
    'input.submit': async ({ requestId, localAttachments, leases, ...input }) => {
      const accepted = await current().runs.acceptInput({
        ...(input as { sessionId: string; text: string }),
        inputId: requestId as string,
        ...(localAttachments ? { inputArtifacts: localAttachments } : {}),
        authorization: v2Authorization(leases),
      } as Parameters<FixtureRuntime['runs']['acceptInput']>[0]);
      return {
        input: {
          id: accepted.inputId,
          state: accepted.state,
          ...(accepted.runId ? { runId: accepted.runId } : {}),
        },
      };
    },
    'input.get': async ({ sessionId: id, inputId }) => {
      const fact = await current().runs.getInput(id as string, inputId as string);
      if (!fact) throw hostError('not_found', 'input_not_found');
      return {
        input: {
          id: fact.inputId,
          state: fact.state,
          ...(fact.runId ? { runId: fact.runId } : {}),
        },
      };
    },
    'input.withdraw': async ({ sessionId: id, inputId }) => {
      const original = await current().runs.withdrawInput(id as string, inputId as string);
      return {
        input: {
          id: original.inputId,
          text: original.text,
          ...(original.inputArtifacts ? { localAttachments: original.inputArtifacts } : {}),
        },
      };
    },
    'run.startTool': async ({ requestId, sessionId: id, tool, input, text, leases }) => {
      const handle = await current().runs.start({
        sessionId: id as string,
        inputId: requestId as string,
        prompt: text as string,
        options: { toolInvocation: { name: tool as string, input } },
        authorization: v2Authorization(leases),
      } as Parameters<FixtureRuntime['runs']['start']>[0]);
      return {
        run: {
          id: handle.runId,
          sessionId: handle.sessionId,
          phase: 'running',
          provider: 'anthropic',
        },
      };
    },
    'command.execute': async (params) => {
      v2Commands.push({ method: 'command.execute', params });
      return { success: true, message: 'Done.' };
    },
    'review.start': async (params) => {
      v2Commands.push({ method: 'review.start', params });
      return {
        run: {
          id: 'run_review',
          sessionId: params.sessionId,
          phase: 'running',
          provider: 'anthropic',
        },
      };
    },
    'session.compact': async ({ sessionId: id, instructions, leases }) => {
      const result = await sessions().compact({
        sessionId: id as string,
        ...(instructions ? { customInstructions: instructions as string } : {}),
        ...(leases ? { credential: v2Authorization(leases).credential } : {}),
      });
      return {
        compacted: result.compacted,
        tokensBefore: result.tokensBefore,
        tokensAfter: result.tokensAfter,
      };
    },
    'run.list': async (params) => ({
      items: (await current().runs.list({ sessionId: sessionId(params) }))
        .slice()
        .sort((a, b) => (b.sessionOrder ?? 0) - (a.sessionOrder ?? 0))
        .map(v2Run),
    }),
    'run.stop': async ({ runId }) => {
      await current().runs.abort(runId as string);
      return {};
    },
    'session.policy.get': async ({ sessionId: id }) => {
      const latest = [...v2Policies].reverse().find((entry) => entry.sessionId === id);
      return { policy: latest?.policy ?? {} };
    },
    'session.policy.update': async ({ sessionId: id, policy, ifPrompt }) => {
      const incoming = (policy ?? {}) as Record<string, unknown>;
      const latest = [...v2Policies].reverse().find((entry) => entry.sessionId === id);
      const nextPolicy =
        ifPrompt !== undefined
          ? (() => {
              const base = { ...(latest?.policy ?? {}) };
              if (incoming.prompt !== undefined) base.prompt = incoming.prompt;
              else delete base.prompt;
              return base;
            })()
          : incoming;
      v2Policies.push({ sessionId: id as string, policy: nextPolicy });
      return { policy: nextPolicy };
    },
    'session.cancel': async ({ requestId, sessionId: id, ifRunId }) => {
      try {
        await sessions().cancel({
          sessionId: id as string,
          expectedRunId: ifRunId as string,
          requestId: requestId as string,
        });
      } catch (error: unknown) {
        // v2 names a Stop of an ended Run `stale_run`; other refusals keep the v1 code as reason.
        const v1 = error as {
          code?: unknown;
          denialSource?: unknown;
          data?: { denialSource?: unknown };
        };
        if (v1.code !== 'conflict') throw error;
        const stale = (v1.denialSource ?? v1.data?.denialSource) === 'stale_run';
        throw hostError('conflict', stale ? 'stale_run' : 'conflict');
      }
      return {};
    },
    'actor.tree': async ({ sessionId: id }) => {
      const toMs = (value: string | number | undefined): number => {
        if (typeof value === 'number') return value;
        if (typeof value !== 'string') return 0;
        const parsed = Date.parse(value);
        return Number.isFinite(parsed) ? parsed : 0;
      };
      const tree = await current().agents.tree(id as string);
      return {
        revision: tree.revision,
        activeNonRootTurns: tree.activeNonRootTurns,
        maxConcurrentThreads: tree.maxConcurrentThreads,
        items: tree.actors.map(({ latestTurn, createdAt, updatedAt, ...actor }) => ({
          ...actor,
          createdAt: toMs(createdAt),
          updatedAt: toMs(updatedAt),
          ...(latestTurn
            ? {
                latestTurn: {
                  ...latestTurn,
                  recentActivity: latestTurn.recentActivity.map((item) => ({
                    ...item,
                    createdAt: toMs(item.createdAt),
                  })),
                },
              }
            : {}),
        })),
      };
    },
    'actor.wait': async ({ sessionId: id, afterSequence, timeoutMs }) => {
      const toMs = (value: string | number | undefined): number => {
        if (typeof value === 'number') return value;
        if (typeof value !== 'string') return 0;
        const parsed = Date.parse(value);
        return Number.isFinite(parsed) ? parsed : 0;
      };
      const event = await current().agents.wait(
        id as string,
        afterSequence as number | undefined,
        timeoutMs as number | undefined,
      );
      if (!event) return {};
      return {
        event: {
          ...event,
          createdAt: toMs(event.createdAt),
          ...(event.progress
            ? {
                progress: {
                  ...event.progress,
                  createdAt: toMs(event.progress.createdAt),
                },
              }
            : {}),
        },
      };
    },
    'actor.get': async ({ sessionId: id, actorPath }) => {
      const toMs = (value: string | number | undefined): number => {
        if (typeof value === 'number') return value;
        if (typeof value !== 'string') return 0;
        const parsed = Date.parse(value);
        return Number.isFinite(parsed) ? parsed : 0;
      };
      const detail = await current().agents.detail(id as string, actorPath as string);
      return {
        actor: {
          ...detail.actor,
          createdAt: toMs(detail.actor.createdAt),
          updatedAt: toMs(detail.actor.updatedAt),
        },
        turns: detail.turns.map((turn) => ({
          ...turn,
          createdAt: toMs(turn.createdAt),
          ...(turn.startedAt !== undefined ? { startedAt: toMs(turn.startedAt) } : {}),
          ...(turn.completedAt !== undefined ? { completedAt: toMs(turn.completedAt) } : {}),
          ...(turn.progress
            ? {
                progress: turn.progress.map((item) => ({
                  ...item,
                  createdAt: toMs(item.createdAt),
                })),
              }
            : {}),
        })),
        mailbox: (detail.mailbox ?? []).map((item) => ({
          ...item,
          text: item.content,
          createdAt: toMs(item.createdAt),
        })),
      };
    },
    'actor.output': async ({ sessionId: id, actorPath, turnId }) => {
      const toMs = (value: string | number | undefined): number => {
        if (typeof value === 'number') return value;
        if (typeof value !== 'string') return 0;
        const parsed = Date.parse(value);
        return Number.isFinite(parsed) ? parsed : 0;
      };
      const output = await current().agents.output(
        id as string,
        actorPath as string,
        turnId as string | undefined,
      );
      return {
        ...output,
        progress: (output.progress ?? []).map((item) => ({
          ...item,
          createdAt: toMs(item.createdAt),
        })),
      };
    },
    'actor.spawn': async ({ sessionId: id, taskName, objective, agent }) => {
      const agentSpec = agent as
        | { readonly id: string; readonly readOnly?: boolean; readonly ifRevision?: string }
        | undefined;
      return current().agents.spawn(id as string, {
        taskName: taskName as string,
        objective: objective as string,
        ...(agentSpec
          ? {
              kind: 'external' as const,
              metadata: {
                agentId: agentSpec.id,
                readOnly: agentSpec.readOnly ?? true,
                ...(agentSpec.ifRevision
                  ? { expectedConfigurationRevision: agentSpec.ifRevision }
                  : {}),
              },
            }
          : {}),
      });
    },
    'actor.send': async ({ sessionId: id, actorPath, text, classification }) => {
      await current().agents.send(
        id as string,
        actorPath as string,
        text as string,
        classification as 'internal' | 'public' | 'sensitive' | undefined,
      );
      return {};
    },
    'actor.interrupt': async ({ sessionId: id, actorPath, reason }) => {
      await current().agents.interrupt(
        id as string,
        actorPath as string,
        reason as string | undefined,
      );
      return {};
    },
    'actor.agents': async ({ readOnly }) => {
      const items = await current().agents.listDispatchable({
        actorId: 'space:renderer',
        readOnly: (readOnly as boolean | undefined) ?? true,
      });
      return {
        items: items.map(({ descriptor, dispatchability }) => ({
          id: descriptor.agentId,
          name: descriptor.displayName,
          ...(descriptor.description ? { description: descriptor.description } : {}),
          protocol:
            descriptor.protocol === 'a2a' ||
            descriptor.protocol === 'mcp' ||
            descriptor.protocol === 'http'
              ? descriptor.protocol
              : 'a2a',
          configurationRevision: descriptor.configurationRevision,
          control: {
            followup: descriptor.capabilities.inputRequired !== 'unsupported',
            interrupt: descriptor.capabilities.cancellation !== 'unsupported',
            streaming: descriptor.capabilities.streaming !== 'unsupported',
            artifacts: descriptor.capabilities.artifacts !== 'unsupported',
          },
          effects: descriptor.effects,
          dispatch: {
            status: dispatchability.status,
            reasons: [...dispatchability.reasons],
            ...(dispatchability.retryAfterMs !== undefined
              ? { retryAfterMs: dispatchability.retryAfterMs }
              : {}),
          },
        })),
      };
    },
    'agent.registration.list': async () => ({
      items: (await current().admin.agentRegistrations.list?.()) ?? [],
    }),
    'session.list': async () => ({
      items: ((await sessions().list?.()) ?? []).map(fact),
    }),
    'workflow.list': async ({ sessionId: id }) => {
      const items = (await current().workflows.list({ limit: 500 })) as unknown as readonly Record<
        string,
        unknown
      >[];
      return {
        items: items
          .filter((item) => {
            const meta = item.hostMetadata as Record<string, unknown> | undefined;
            return meta?.sessionId === undefined || meta.sessionId === id;
          })
          .map((item) => ({
            id: item.runId as string,
            name: (item.workflowName as string | undefined) ?? 'workflow',
            ...(item.displayName !== undefined ? { displayName: item.displayName } : {}),
            status: (item.status as string | undefined) ?? 'running',
            spawnedAgents:
              (item.totalSpawned as number | undefined) ??
              (item.progress as { spawnedAgents?: number } | undefined)?.spawnedAgents ??
              0,
            startedAt:
              typeof item.startedAt === 'number'
                ? item.startedAt
                : Date.parse(String(item.startedAt ?? new Date().toISOString())),
            ...(item.updatedAt !== undefined
              ? {
                  updatedAt:
                    typeof item.updatedAt === 'number'
                      ? item.updatedAt
                      : Date.parse(String(item.updatedAt)),
                }
              : {}),
            ...(item.endedAt !== undefined
              ? {
                  endedAt:
                    typeof item.endedAt === 'number'
                      ? item.endedAt
                      : Date.parse(String(item.endedAt)),
                }
              : {}),
          })),
      };
    },
    'workflow.get': async ({ workflowId }) => {
      const snapshot = (await current().workflows.get(workflowId as string)) as
        | Record<string, unknown>
        | undefined;
      if (!snapshot) throw hostError('not_found', 'workflow_not_found');
      const toMs = (value: unknown, fallback?: number) =>
        typeof value === 'number'
          ? value
          : typeof value === 'string'
            ? Date.parse(value)
            : fallback;
      const startedAt = toMs(snapshot.startedAt, Date.now())!;
      const updatedAt = toMs(snapshot.updatedAt, startedAt);
      const rawItems = (snapshot.items as Array<Record<string, unknown>> | undefined) ?? [];
      return {
        workflow: {
          id: snapshot.runId as string,
          name: (snapshot.workflowName as string | undefined) ?? 'workflow',
          ...(snapshot.displayName !== undefined ? { displayName: snapshot.displayName } : {}),
          status: (snapshot.status as string | undefined) ?? 'running',
          spawnedAgents:
            (snapshot.progress as { spawnedAgents?: number } | undefined)?.spawnedAgents ?? 0,
          startedAt,
          updatedAt,
          ...(snapshot.endedAt !== undefined ? { endedAt: toMs(snapshot.endedAt) } : {}),
          ...(snapshot.goal !== undefined ? { goal: snapshot.goal } : {}),
          ...(snapshot.source !== undefined ? { source: snapshot.source } : {}),
          ...(snapshot.savedWorkflowName !== undefined
            ? { savedWorkflowName: snapshot.savedWorkflowName }
            : {}),
          ...(snapshot.latestMessage !== undefined
            ? { latestMessage: snapshot.latestMessage }
            : {}),
          ...(snapshot.resultSummary !== undefined ? { result: snapshot.resultSummary } : {}),
          ...(snapshot.error !== undefined ? { error: snapshot.error } : {}),
          ...(snapshot.runDir !== undefined ? { runDir: snapshot.runDir } : {}),
          items: rawItems.map((item) => ({
            ...item,
            ...(item.startedAt !== undefined ? { startedAt: toMs(item.startedAt) } : {}),
            ...(item.endedAt !== undefined ? { endedAt: toMs(item.endedAt) } : {}),
          })),
          counts: snapshot.counts ?? {
            pending: 0,
            running: 0,
            completed: 0,
            failed: 0,
            cancelled: 0,
            skipped: 0,
          },
          progress: snapshot.progress ?? {
            spawnedAgents: 0,
            finishedAgents: 0,
            activeAgents: 0,
            failedAgents: 0,
            stoppedAgents: 0,
          },
          ...(snapshot.artifacts !== undefined ? { artifacts: snapshot.artifacts } : {}),
        },
      };
    },
    'workflow.start': async ({
      sessionId: id,
      name,
      request,
      script,
      args,
      provider,
      model,
      leases,
    }) => {
      const source =
        name !== undefined
          ? { kind: 'name' as const, name: name as string }
          : request !== undefined
            ? { kind: 'request' as const, request: request as string }
            : {
                kind: 'inline' as const,
                ...(script as { manifest: Record<string, unknown>; source: string }),
              };
      const result = await current().workflows.start({
        sessionId: id as string,
        projectRoot: 'C:\\repo',
        source,
        ...(args !== undefined ? { args } : {}),
        ...(provider !== undefined ? { provider: provider as string } : {}),
        ...(model !== undefined ? { model: model as string } : {}),
        authorization: v2Authorization(leases),
      } as Parameters<FixtureRuntime['workflows']['start']>[0]);
      if (result.kind === 'declined') {
        throw Object.assign(new Error(result.reason), {
          kodaxCode: 'invalid_params',
          reason: 'workflow_declined',
        });
      }
      return { workflowId: result.runId, runId: result.runId };
    },
    'workflow.pause': async ({ workflowId }) => {
      const ok = await current().workflows.pause(workflowId as string);
      if (!ok) throw hostError('invalid_state', 'workflow_ended');
      return {};
    },
    'workflow.resume': async ({ workflowId }) => {
      const ok = await current().workflows.resume(workflowId as string);
      if (!ok) throw hostError('invalid_state', 'workflow_ended');
      return {};
    },
    'workflow.stop': async ({ workflowId }) => {
      const ok = await current().workflows.stop(workflowId as string);
      if (!ok) throw hostError('invalid_state', 'workflow_ended');
      return {};
    },
    'host.get': async () => {
      const rt = current();
      const toMs = (value: string | number | undefined): number => {
        if (typeof value === 'number' && Number.isFinite(value)) return value;
        if (typeof value !== 'string') return 0;
        const parsed = Date.parse(value);
        return Number.isFinite(parsed) ? parsed : 0;
      };
      let hostId = rt.identity.runtimeId;
      let integrations: RuntimeIntegrationHealth | undefined;
      if (typeof rt.daemon?.integrations === 'function') {
        integrations = await rt.daemon.integrations();
      } else if (typeof rt.daemon?.inspect === 'function') {
        const inspected = await rt.daemon.inspect();
        hostId = inspected.runtimeId;
        integrations = inspected.integrations;
      }
      return {
        host: {
          id: hostId,
          version: rt.identity.version,
          startedAt: toMs(rt.identity.startedAt),
        },
        ...(integrations
          ? {
              integrations: {
                state: integrations.state,
                domains: integrations.domains.map(({ lastReloadAt, diagnostic, ...domain }) => ({
                  ...domain,
                  ...(lastReloadAt !== undefined ? { lastReloadAt: toMs(lastReloadAt) } : {}),
                  ...(diagnostic
                    ? {
                        diagnostic: {
                          code: diagnostic.code,
                          message: diagnostic.message,
                          at: toMs(diagnostic.time),
                        },
                      }
                    : {}),
                })),
              },
            }
          : {}),
      };
    },
    'host.preflight': async () => {
      const state = await current().daemon.inspect();
      const { preflight, owner } = state;
      const clientCount =
        'clients' in preflight && Array.isArray(preflight.clients) ? preflight.clients.length : 1;
      return {
        canStop: preflight.canStop,
        owner: { pid: owner.pid },
        activeRunIds: (preflight.activeRuns ?? []).map((run) => run.runId),
        queuedRunIds: (preflight.queuedRuns ?? []).map((run) => run.runId),
        activeWorkflowIds: (preflight.activeWorkflows ?? []).map((workflow) => workflow.runId),
        activeAgentTurns: preflight.activeAgentTurns ?? 0,
        pendingInteractions:
          (preflight.pendingPermissions?.length ?? 0) + (preflight.pendingUserInputs?.length ?? 0),
        pendingBackgroundWork: preflight.pendingBackgroundWork ?? 0,
        clients: Array.from({ length: Math.max(0, clientCount) }, (_, idx) => ({
          id: `client-${idx}`,
          name: 'kodax-space',
          self: idx === 0,
        })),
      };
    },
    'extension.list': async () => {
      const catalog = await current().catalog.extensions();
      return {
        active: catalog.active !== false,
        extensions: (catalog.extensions ?? []).map((ext) => ({
          path: ext.path,
          label: ext.label ?? path.basename(ext.path),
          loadSource: ext.loadSource ?? 'config',
        })),
        failures: (catalog.diagnostics?.failures ?? []).map((failure) => ({
          stage: failure.stage,
          target: failure.target,
          message: failure.message,
          occurredAt: String(failure.occurredAt),
        })),
      };
    },
    'client.exit.request': async (params) => {
      const receipt = await current().lifecycle!.requestExit({
        requestId: params.requestId as string,
        shutdownHost: params.shutdownHost as boolean | undefined,
      });
      return { exit: v1ExitToHostExit(receipt) };
    },
    'client.exit.get': async (params) => {
      const receipt = await current().lifecycle!.readExit(params.exitId as string);
      if (!receipt) throw hostError('not_found', 'exit_not_found');
      return { exit: v1ExitToHostExit(receipt) };
    },
    'client.exit.list': async () => {
      const items = (await current().lifecycle?.listPendingExits?.()) ?? [];
      return { items: items.map(v1ExitToHostExit) };
    },
  };
}

function v1ExitToHostExit(receipt: ClientExitReceipt) {
  const toMs = (value: string | number | undefined): number => {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value !== 'string') return 0;
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  };
  return {
    id: receipt.requestId,
    runtimeId: receipt.runtimeId,
    requestedAt: toMs(receipt.requestedAt),
    updatedAt: toMs(receipt.updatedAt),
    cleanup: receipt.cleanup,
    host: {
      requested: receipt.host.requested,
      state: receipt.host.state,
      ...(receipt.host.cleanup !== undefined ? { cleanup: receipt.host.cleanup } : {}),
      ...(receipt.host.message !== undefined ? { message: receipt.host.message } : {}),
      ...(receipt.host.replacementRunning !== undefined
        ? { replacementRunning: receipt.host.replacementRunning }
        : {}),
    },
    ...(receipt.recovery
      ? {
          recovery: {
            state: receipt.recovery.state,
            checkedAt: toMs(receipt.recovery.checkedAt),
            reason: receipt.recovery.reason,
            nextAction: receipt.recovery.nextAction,
          },
        }
      : {}),
  };
}

async function v1ToHostDocument(runtime: FixtureRuntime) {
  const toMs = (value: string | number | undefined): number | undefined => {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value !== 'string') return undefined;
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  };
  const [status, userInputs, extraPermissions] = await Promise.all([
    runtime.status.snapshot(),
    runtime.userInputs?.listPending ? runtime.userInputs.listPending() : Promise.resolve([]),
    runtime.permissions?.listPending ? runtime.permissions.listPending() : Promise.resolve([]),
  ]);
  const lastTerminalBySession = new Map<
    string,
    { id: string; status: 'completed' | 'failed' | 'cancelled' | 'interrupted'; endedAt?: number }
  >();
  for (const run of status.runs) {
    if (TERMINAL_RUN_PHASES.has(run.phase)) {
      const endedAt = toMs(run.endedAt) ?? toMs(run.startedAt);
      const existing = lastTerminalBySession.get(run.sessionId);
      if (!existing || (endedAt ?? 0) >= (existing.endedAt ?? 0)) {
        lastTerminalBySession.set(run.sessionId, {
          id: run.runId,
          status: run.phase as 'completed' | 'failed' | 'cancelled' | 'interrupted',
          ...(endedAt !== undefined ? { endedAt } : {}),
        });
      }
    }
  }
  const sessions = status.sessions.map((session) => {
    const createdAt = toMs(session.createdAt) ?? 0;
    const lastMessageAt = toMs(session.lastMessageAt);
    const lastRun = lastTerminalBySession.get(session.id);
    return {
      ...session,
      archived: false,
      messageCount: session.msgCount ?? 0,
      createdAt,
      updatedAt: Math.max(createdAt, lastMessageAt ?? 0, lastRun?.endedAt ?? 0),
      ...(lastMessageAt !== undefined ? { lastMessageAt } : {}),
      ...(lastRun !== undefined ? { lastRun } : {}),
    };
  });
  const runs = status.runs
    .filter((run) => !TERMINAL_RUN_PHASES.has(run.phase))
    .map((run) => ({
      id: run.runId,
      sessionId: run.sessionId,
      phase: run.phase,
      provider: run.provider,
    }));
  const seenPermissions = new Set<string>();
  const interactions: Array<Record<string, unknown>> = [];
  for (const permission of [...(status.pendingPermissions ?? []), ...extraPermissions]) {
    if (seenPermissions.has(permission.id)) continue;
    seenPermissions.add(permission.id);
    const { id, sessionId, runId, createdAt, ...requestFields } = permission;
    interactions.push({
      kind: 'permission',
      id,
      sessionId,
      runId,
      createdAt: toMs(createdAt) ?? 0,
      request: requestFields,
    });
  }
  for (const input of userInputs) {
    const opts = (input.options ?? {}) as {
      readonly question?: string;
      readonly options?: readonly unknown[];
      readonly allowCustom?: boolean;
      readonly multiSelect?: boolean;
    };
    interactions.push({
      kind: 'question',
      id: input.id,
      sessionId: input.sessionId,
      runId: input.runId,
      createdAt: toMs(input.createdAt) ?? 0,
      ...(input.expiresAt !== undefined ? { expiresAt: toMs(input.expiresAt) } : {}),
      request: {
        question: opts.question ?? '',
        ...(opts.options !== undefined ? { options: opts.options } : {}),
        ...(opts.allowCustom !== undefined ? { allowCustom: opts.allowCustom } : {}),
        ...(opts.multiSelect !== undefined ? { multiSelect: opts.multiSelect } : {}),
      },
    });
  }
  return {
    items: [],
    sessions,
    runs,
    interactions,
    workflows: status.workflows ?? [],
  };
}

const V1_BRIDGE_METHODS = [
  'host.get',
  'host.preflight',
  'session.list',
  'session.get',
  'session.create',
  'session.delete',
  'session.recover',
  'session.fork',
  'session.rewind',
  'session.settings.get',
  'session.settings.update',
  'session.policy.get',
  'session.policy.update',
  'session.cancel',
  'session.goal.get',
  'session.goal.create',
  'session.goal.pause',
  'session.goal.resume',
  'session.goal.clear',
  'input.submit',
  'input.get',
  'input.withdraw',
  'run.get',
  'run.list',
  'run.wait',
  'run.stop',
  'run.startTool',
  'run.recover',
  'interaction.respond',
  'history.read',
  'history.list',
  'history.search',
  'history.resolveTurn',
  'config.get',
  'config.update',
  'config.reload',
  'extension.list',
  'skill.list',
  'command.list',
  'command.execute',
  'tool.list',
  'client.exit.request',
  'client.exit.get',
  'client.exit.list',
  'actor.tree',
  'actor.get',
  'actor.wait',
  'actor.output',
  'actor.spawn',
  'actor.send',
  'actor.interrupt',
  'actor.agents',
  'agent.registration.list',
  'workflow.list',
  'workflow.get',
  'workflow.start',
  'workflow.pause',
  'workflow.resume',
  'workflow.stop',
  'lease.register',
  'lease.resume',
  'lease.revoke',
  'mcp.server.list',
  'mcp.server.reload',
  'mcp.tool.list',
  'mcp.tool.refresh',
  'provider.custom.list',
  'provider.custom.upsert',
  'provider.custom.remove',
  'stats.get',
  'stats.requests',
  'stats.tools',
  'repo.intelligence.inspect',
  'review.start',
] as const;

const fakeHostClientHandlers = new WeakMap<object, Readonly<Record<string, FakeHostHandler>>>();

/** Leases the v2 client double registered, and the ones it gave back. */
const v2Leases: Array<Readonly<Record<string, unknown>>> = [];
const v2Revoked: string[] = [];
const v2Commands: Array<{ method: string; params: Readonly<Record<string, unknown>> }> = [];
/** Session policies the v2 client double was sent, in order. */
const v2Policies: Array<{ sessionId: string; policy: Readonly<Record<string, unknown>> }> = [];
const v2ConnectionListeners = new Set<
  Parameters<KodaXHostClient<'local'>['onConnectionChange']>[0]
>();
let v2CredentialAnswer: HostLeaseHandler | undefined;

/** Asks the v2 client double for a key the way v1 brokers were asked. */
function v2Broker(request: { readonly requestId: string } & Readonly<Record<string, unknown>>) {
  const { requestId, ...fields } = request;
  return v2CredentialAnswer!({
    kind: 'credential',
    callId: requestId,
    ...fields,
  } as HostCredentialRequest);
}

function lastV2Lease(kind: 'credential' | 'host_tool') {
  const lease = v2Leases.filter((candidate) => candidate.kind === kind).at(-1);
  assert.ok(lease, `a ${kind} lease was registered`);
  return lease as { id: string; providers?: string[]; tools?: Array<{ name: string }> };
}

/** v2 leases as the v1 authorization the Host builds from them. */
function v2Authorization(leases: unknown) {
  const { credential, hostTools } = (leases ?? {}) as { credential?: string; hostTools?: string };
  const lease = v2Leases.find((candidate) => candidate.id === credential);
  return {
    ...(credential
      ? {
          credential: {
            leaseId: credential,
            mode: 'scoped' as const,
            providers: (lease?.providers ?? []) as string[],
          },
        }
      : {}),
    ...(hostTools ? { hostTools: { leaseId: hostTools } } : {}),
  };
}

const TERMINAL_RUN_PHASES = new Set(['completed', 'failed', 'cancelled', 'interrupted']);

/** A v1 Run status as v2 `run.get` answers it: in progress until it has an outcome. */
function v2Run(status: RuntimeRunStatus) {
  return {
    id: status.runId,
    sessionId: status.sessionId,
    phase: status.phase,
    provider: status.provider,
    ...(TERMINAL_RUN_PHASES.has(status.phase)
      ? { outcome: { status: status.phase, effects: 'none', code: status.phase } }
      : {}),
  };
}

/** A v2 client double over {@link v1SessionBridge}, attached to whichever fake Runtime is current. */
function v1BridgeHostClient(current: () => FixtureRuntime): KodaXHostClient<'local'> {
  const bridge = v1SessionBridge(current);
  let activeHostObserver:
    | {
        onView: (doc: unknown, change: { epoch: string; reset: boolean }) => void;
        onClosed?: (reason: unknown) => void;
      }
    | undefined;
  let closedPromise: Promise<void> | undefined;
  let lastCloseFailed = false;
  let pendingClosedResolve: (() => void) | undefined;
  let pendingClosedReject: ((error: unknown) => void) | undefined;
  const initialClosed = new Promise<void>((resolve, reject) => {
    pendingClosedResolve = resolve;
    pendingClosedReject = reject;
  });
  initialClosed.catch(() => undefined);
  const client = {
    handshake: {
      host: {
        get id() {
          return current().identity.runtimeId;
        },
        get version() {
          return current().identity.version;
        },
      },
      methods: [...V1_BRIDGE_METHODS],
    },
    get closed() {
      return closedPromise ?? initialClosed;
    },
    close: () => {
      if (closedPromise && !lastCloseFailed) return;
      lastCloseFailed = false;
      const attempt = Promise.resolve(current().close());
      closedPromise = attempt;
      attempt.then(
        () => {
          pendingClosedResolve?.();
          pendingClosedResolve = undefined;
          pendingClosedReject = undefined;
        },
        (error: unknown) => {
          lastCloseFailed = true;
          pendingClosedReject?.(error);
          pendingClosedResolve = undefined;
          pendingClosedReject = undefined;
        },
      );
    },
    call: async (
      method: string,
      params: V1BridgeParams = {},
      options?: { signal?: AbortSignal },
    ) => {
      if (method === 'session.list' && !hostAnswers.get(current())?.[method]) {
        const doc = await v1ToHostDocument(current());
        activeHostObserver?.onView(doc, { epoch: 'epoch-1', reset: false });
        return { items: doc.sessions };
      }
      const handler = hostAnswers.get(current())?.[method] ?? bridge[method];
      if (!handler) throw new Error(`unexpected v2 call ${method}`);
      const answer = Promise.resolve(handler(params));
      const signal = options?.signal;
      if (!signal) return answer;
      // The v2 client gives up a call its caller aborts.
      return Promise.race([
        answer,
        new Promise<never>((_resolve, reject) => {
          if (signal.aborted) reject(hostError('cancelled'));
          signal.addEventListener('abort', () => reject(hostError('cancelled')), { once: true });
        }),
      ]);
    },
    observeHost: async (observer: {
      onView: (doc: unknown, change: { epoch: string; reset: boolean }) => void;
      onClosed?: (reason: unknown) => void;
    }) => {
      activeHostObserver = observer;
      observer.onView(
        { items: [], sessions: [], runs: [], interactions: [], workflows: [] },
        { epoch: 'epoch-1', reset: false },
      );
      return {
        close: () => {
          if (activeHostObserver === observer) activeHostObserver = undefined;
        },
      };
    },
    observeSession: (sessionId: string, observer: HostSessionObserver<'local'>) =>
      observeV1View(current().sessions, sessionId, observer),
    answerLeaseRequests: (handler: HostLeaseHandler | undefined) => {
      v2CredentialAnswer = handler;
    },
    answerToolCalls: () => undefined,
    onConnectionChange: (
      listener: Parameters<KodaXHostClient<'local'>['onConnectionChange']>[0],
    ) => {
      v2ConnectionListeners.add(listener);
      const rt = current();
      const sub = rt.connection?.subscribe?.((state) => {
        if (state.state === 'connected') {
          listener({
            state: 'connected',
            handshake: client.handshake as unknown as Extract<
              Parameters<Parameters<KodaXHostClient<'local'>['onConnectionChange']>[0]>[0],
              { state: 'connected' }
            >['handshake'],
          });
        } else {
          const error = Object.assign(new Error(state.reason ?? 'disconnected'), {
            kodaxCode: 'unavailable',
            retryable: state.reconnectable === true,
          }) as unknown as Extract<
            Parameters<Parameters<KodaXHostClient<'local'>['onConnectionChange']>[0]>[0],
            { state: 'closed' }
          >['error'];
          listener({ state: 'closed', error });
        }
      });
      return () => {
        v2ConnectionListeners.delete(listener);
        sub?.close?.();
      };
    },
  };
  return client as unknown as KodaXHostClient<'local'>;
}

type TestRuntimeHostAdapterOptions = RuntimeHostAdapterOptions & {
  readonly runtimeFactory?: (options: FixtureConnectOptions) => Promise<FixtureRuntime>;
};

/** The production adapter; a fake Runtime without its own v2 double gets the v1 bridge. */
class RuntimeHostAdapter extends ProductionRuntimeHostAdapter {
  constructor(options: TestRuntimeHostAdapterOptions = {}) {
    const { runtimeFactory, hostClientFactory, ...rest } = options;
    if (runtimeFactory === undefined) {
      super(options);
      return;
    }
    super({
      ...rest,
      hostClientFactory: async (connectOptions) => {
        const instance = await runtimeFactory({
          clientInfo: connectOptions.client,
          autoStart: connectOptions.autoStart,
          ...(connectOptions.exitWhenIdle ? { daemonLifecycle: 'interactive' as const } : {}),
          ...(connectOptions.homeDir !== undefined ? { homeDir: connectOptions.homeDir } : {}),
          ...(connectOptions.signal !== undefined
            ? { daemonStartupSignal: connectOptions.signal }
            : {}),
          ...(connectOptions.onStartupProgress !== undefined
            ? { onStartupProgress: connectOptions.onStartupProgress }
            : {}),
        });
        const bridged = v1BridgeHostClient(() => instance);
        if (hostClientFactory === undefined) return bridged;
        const custom = await hostClientFactory(connectOptions);
        const customHandlers = fakeHostClientHandlers.get(custom as object);
        return {
          ...bridged,
          handshake: {
            host: custom.handshake?.host ?? bridged.handshake.host,
            methods:
              (custom.handshake as { methods?: readonly string[] } | undefined)?.methods ??
              bridged.handshake.methods,
          },
          closed: Promise.allSettled([custom.closed, bridged.closed]).then(() => undefined),
          close: () => {
            custom.close();
            bridged.close();
          },
          call: (async (
            method: string,
            params?: unknown,
            callOptions?: { signal?: AbortSignal },
          ) => {
            if (customHandlers === undefined || method in customHandlers) {
              return custom.call(method as never, params as never, callOptions as never);
            }
            return bridged.call(method as never, params as never, callOptions as never);
          }) as KodaXHostClient<'local'>['call'],
          observeSession: (sessionId: string, observer: HostSessionObserver<'local'>) =>
            customHandlers !== undefined && 'observeSession' in custom
              ? custom.observeSession(sessionId, observer)
              : bridged.observeSession(sessionId, observer),
        } as unknown as KodaXHostClient<'local'>;
      },
    });
  }
}

test('work-mode changes invalidate idle UI only after a successful Host CAS', async (t) => {
  const fake = createFakeRuntime('rt_test', false);
  Object.assign(fake.runtime.capabilities!, {
    sharedSessionSettings: { version: 2, keys: ['workMode'] },
  });
  const invalidations: unknown[] = [];
  const adapter = new RuntimeHostAdapter({
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
    push: (channel, value) => {
      if (channel === 'session.liveInvalidated') invalidations.push(value);
    },
  });
  t.after(() => adapter.close());
  const id = await adapter.createSession({
    projectRoot: 'C:\\repo',
    surface: 'code',
    ephemeral: false,
  });
  const before = await adapter.readWorkMode(id);
  await adapter.readSessionLiveSnapshot(id);
  const observedBeforeChange = fake.calls.observed.length;
  const result = await adapter.updateWorkMode({
    sessionId: id,
    workMode: 'agent',
    expectedRevision: before.revision,
  });
  assert.equal(result.workMode, 'agent');
  assert.deepEqual(invalidations, [
    {
      sessionId: id,
      runtimeId: fake.runtime.identity.runtimeId,
      reason: 'settings_changed',
      message: 'Session work mode changed; refresh the Host settings.',
    },
  ]);
  await assert.rejects(
    adapter.updateWorkMode({
      sessionId: id,
      workMode: 'coding',
      expectedRevision: before.revision,
    }),
    { kodaxCode: 'conflict' },
  );
  assert.equal(invalidations.length, 1);
  assert.equal((await adapter.readWorkMode(id)).workMode, 'agent');
  assert.equal(fake.calls.observed.length, observedBeforeChange);
  assert.equal((await adapter.readSessionLiveSnapshot(id)).settings?.value.workMode, 'agent');
});

test('an unsent trusted Session reaches the Host goal API without bypassing its conversation requirement', async (t) => {
  installPersistedSessionLookup();
  const fake = createFakeRuntime();
  const adapter = new RuntimeHostAdapter({
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  const { sessionId } = kodaxHost.createSession({
    sessionId: await adapter.createSession({
      projectRoot: 'C:\\repo',
      surface: 'code',
      ephemeral: false,
    }),
    projectRoot: 'C:\\repo',
    provider: 'anthropic',
  });
  t.after(async () => {
    await kodaxHost.disposeAll();
    await adapter.close();
  });
  let created = 0;
  fake.runtime.sessions.createGoal = async (input) => {
    created += 1;
    assert.ok(fake.sessions.has(input.sessionId));
    throw Object.assign(
      new Error('Session has no conversation entries yet; send an input before setting a goal.'),
      { code: 'conflict' },
    );
  };
  await assert.rejects(
    adapter.sessionGoal(sessionId, { action: 'create', objective: 'Before first message' }),
    /send an input before setting a goal/,
  );
  assert.equal(created, 1);
});

test('shared Host admissions apply the current repo-intelligence entitlement and trace policy', async (t) => {
  installPersistedSessionLookup();
  const fake = createFakeRuntime();
  const adapter = new RuntimeHostAdapter({
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  t.after(async () => {
    _setRepoIntelEntitlementForTesting(null);
    await adapter.close();
  });
  fake.sessions.add('s_1');
  await adapter.ensureSession({
    sessionId: 's_1',
    projectRoot: 'C:\\repo',
    surface: 'code',
    ephemeral: false,
  });
  for (const entitled of [false, true, false]) {
    _setRepoIntelEntitlementForTesting(async () => entitled);
    const handle = await adapter.startManagedRun({
      sessionId: 's_1',
      prompt: 'Read repository',
      options: { provider: 'anthropic' },
    });
    const settings = (await fake.runtime.sessions.getSettingsVersioned('s_1')).value;
    assert.equal(settings.repoIntelligenceMode, entitled ? undefined : 'off');
    await adapter.abortSessionRun('s_1');
    await handle.result;
  }
});

test('an unpromoted Quick Ask streams its unchanged SDK items through the Product view', async () => {
  const fake = createFakeRuntime();
  const sessionId = 's_quick_view';
  fake.sessions.add(sessionId);
  const sdkView: ClientSessionView = {
    session: { id: sessionId, tag: 'space-ephemeral', title: 'Quick answer' },
    items: [{ id: 'quick-answer', type: 'assistant', text: 'Quick answer text' }],
    queue: [],
    interactions: [],
    runs: [],
    settings: {},
  };
  fake.runtime.sessions.observeView = async (_id, listener) => {
    listener(sdkView);
    return { close() {} };
  };
  const adapter = new RuntimeHostAdapter({
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  try {
    // Quick Ask reads its answer only from session.productChanged.
    const visible = await adapter.readSessionProductView(sessionId);
    assert.deepEqual(
      visible.items.map((item) => [item.id, item.text]),
      [['quick-answer', 'Quick answer text']],
    );
    assert.equal(sdkView.session.tag, 'space-ephemeral', 'Space does not rewrite the SDK frame');
  } finally {
    await adapter.close();
  }
});

test('a rejected cold identity request cannot poison the following Partner admission', async () => {
  const fake = createFakeRuntime();
  Object.assign(fake.runtime.capabilities!, {
    productExecutionProfile: { version: 2 },
    sessionAdmission: { version: 1, surfaces: ['space-desktop', 'partner'], partnerDenied: false },
  });
  const adapter = new RuntimeHostAdapter({
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  try {
    await adapter.initialize();
    const sessionId = 's_cold_partner_identity';
    fake.sessions.add(sessionId);
    const record = {
      id: sessionId,
      title: 'Original Partner',
      surface: 'partner',
      tag: 'partner',
      workspaceRoot: 'C:\\repo',
      gitRoot: 'C:\\repo',
    };
    installPersistedSessionLookup(new Map([[sessionId, record]]));
    fake.runtime.sessions.load = async () => record;
    await assert.rejects(
      adapter.ensureSession({
        sessionId,
        projectRoot: 'C:\\repo',
        surface: 'code',
        ephemeral: false,
      }),
      /surface|identity/i,
    );
    assert.equal(
      await adapter.ensureSession({
        sessionId,
        projectRoot: 'C:\\repo',
        surface: 'partner',
        ephemeral: false,
      }),
      false,
    );
    assert.equal(fake.calls.created.length, 0, 'a rejected identity never creates a replacement');
  } finally {
    await adapter.close();
  }
});

test('a workflow resolves an older Partner outside the initial profile before its first operation', async () => {
  const fake = createFakeRuntime('rt_test', true);
  fake.runtime.catalog.executionTools = async () => [
    { name: 'bash', sideEffect: 'mutates-shell', planModeAllowed: false },
  ];
  Object.assign(fake.runtime.capabilities!, {
    productExecutionProfile: { version: 2 },
    sessionAdmission: { version: 1, surfaces: ['space-desktop', 'partner'], partnerDenied: false },
    sharedSessionSettings: { version: 2, keys: ['workMode'] },
  });
  fake.runtime.workflows.start = async (input) => {
    const sent = v2Policies.at(-1);
    assert.equal(sent?.sessionId, input.sessionId);
    assert.equal((sent?.policy.agentProfile as { surface?: string }).surface, 'partner');
    assert.equal(
      (await fake.runtime.sessions.getSettingsVersioned(input.sessionId!)).value.workMode,
      'agent',
    );
    return { kind: 'started', runId: 'wf_cold_partner' };
  };
  const adapter = new RuntimeHostAdapter({
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  try {
    await adapter.initialize();
    const sessionId = 's_unlisted_partner_workflow';
    fake.sessions.add(sessionId);
    fake.settings.set(sessionId, { revision: 0, value: { workMode: 'agent' } });
    const record = {
      id: sessionId,
      title: 'Older Partner',
      surface: 'partner',
      tag: 'partner',
      workspaceRoot: 'C:\\repo',
      gitRoot: 'C:\\repo',
    };
    installPersistedSessionLookup(new Map([[sessionId, record]]));
    fake.runtime.sessions.load = async () => record;
    assert.deepEqual(
      await adapter.startWorkflow({
        sessionId,
        projectRoot: 'C:\\repo',
        source: { kind: 'name', name: 'fixture' },
      }),
      { runId: 'wf_cold_partner' },
    );
    assert.equal(
      await adapter.ensureSession({
        sessionId,
        projectRoot: 'C:\\repo',
        surface: 'partner',
        ephemeral: false,
      }),
      false,
    );
    assert.equal(fake.calls.created.length, 0);
  } finally {
    await adapter.close();
  }
});

for (const invalidate of [false, true])
  test(`cold queued Partner inputs rebind once using only the original owned complete intent (invalidate=${invalidate})`, async () => {
    const fake = createFakeRuntime('rt_cold_queue', true);
    Object.assign(fake.runtime.capabilities!, {
      sessionAdmission: { version: 1, surfaces: ['partner'], partnerDenied: false },
      sharedSessionSettings: { version: 2, keys: ['workMode'] },
    });
    const sessionId = 's_cold_owned_queue';
    fake.sessions.add(sessionId);
    fake.settings.set(sessionId, { revision: 0, value: { workMode: 'agent' } });
    const record = {
      id: sessionId,
      title: 'Queue',
      surface: 'partner',
      tag: 'partner',
      workspaceRoot: 'C:\\repo',
      gitRoot: 'C:\\repo',
    };
    installPersistedSessionLookup(new Map([[sessionId, record]]));
    fake.runtime.sessions.load = async () => record;
    const original = {
      sessionId,
      inputId: 'owned-queue',
      text: 'original '.repeat(700) + 'END',
      delivery: 'after_turn' as const,
      inputArtifacts: [
        { kind: 'file' as const, path: 'C:\\repo\\original.txt', name: 'original.txt' },
      ],
    };
    const { captureProductInput } = await import('../kodax/runtime/product-input-intents.js');
    await captureProductInput('space_instance_stable', original);
    await captureProductInput('space_instance_stable', { ...original, inputId: 'blocked-owned' });
    await captureProductInput('another-principal', {
      ...original,
      inputId: 'foreign-queue',
      text: 'Other account text',
    });
    fake.publishView(sessionId, {
      session: record,
      queue: [
        'owned-queue',
        'foreign-queue',
        'settled-queue',
        'blocked-owned',
        'blocked-missing',
      ].map((inputId) => ({
        inputId,
        text: 'bounded preview',
        enqueuedAt: 1,
        delivery: 'after_turn' as const,
        ...(inputId.startsWith('blocked')
          ? {
              admissionError: {
                code: 'default_skill_unavailable' as const,
                message: 'Unavailable method',
              },
            }
          : {}),
      })),
    });
    let releaseRead = () => {};
    let waiting = false;
    const readGate = new Promise<void>((resolve) => {
      releaseRead = resolve;
    });
    let reads = 0;
    fake.runtime.runs.getInput = async (_sid, inputId) => {
      if (invalidate && inputId === 'owned-queue' && reads++ === 0) {
        waiting = true;
        await readGate;
      }
      return {
        sessionId,
        inputId,
        state: inputId === 'settled-queue' ? 'submitted' : 'queued',
        ...(inputId === 'settled-queue' ? { runId: 'already-started' } : {}),
      };
    };
    const accepted: Parameters<FixtureRuntime['runs']['acceptInput']>[0][] = [];
    fake.runtime.runs.acceptInput = async (input) => {
      accepted.push(input);
      return { sessionId, inputId: input.inputId, state: 'queued' };
    };
    const adapter = new RuntimeHostAdapter({
      runtimeFactory: async () => fake.runtime,
      identityStore: testIdentityStore,
    });
    try {
      await adapter.readSessionProductView(sessionId);
      if (invalidate) {
        await waitForTest(() => waiting);
        fake.invalidateObservation(sessionId);
        await waitForTest(() => fake.calls.observed.length >= 2);
      }
      await waitForTest(() => accepted.length === 1);
      releaseRead();
      const { authorization, ...resent } = accepted[0]!;
      assert.deepEqual(resent, original);
      assert.match(authorization?.hostTools?.leaseId ?? '', /^partner-host-tools-/);
      assert.ok(v2Policies.some((sent) => sent.sessionId === sessionId));
      assert.equal(
        (await fake.runtime.sessions.getSettingsVersioned(sessionId)).value.workMode,
        'agent',
      );
      await adapter.readSessionProductView(sessionId);
      assert.equal(accepted.length, 1, 'view reads do not rebind or replay the same input again');
      let queue = (await adapter.readSessionLiveSnapshot(sessionId)).queuedInputs;
      for (
        let attempt = 0;
        attempt < 50 &&
        queue.find((item) => item.inputId === 'blocked-missing')?.recovery !== 'unavailable';
        attempt++
      ) {
        await new Promise((resolve) => setTimeout(resolve, 10));
        queue = (await adapter.readSessionLiveSnapshot(sessionId)).queuedInputs;
      }
      assert.equal(queue.find((item) => item.inputId === 'owned-queue')?.recovery, 'ready');
      assert.equal(queue.find((item) => item.inputId === 'foreign-queue')?.recovery, 'unavailable');
      assert.equal(queue.find((item) => item.inputId === 'blocked-owned')?.recovery, 'blocked');
      assert.equal(
        queue.find((item) => item.inputId === 'blocked-missing')?.recovery,
        'unavailable',
      );
    } finally {
      releaseRead();
      await adapter.close();
    }
  });

test('Partner drafts belong to the shared Host and select Agent without creating a private writer', async () => {
  const fake = createFakeRuntime();
  Object.assign(fake.runtime.capabilities!, {
    productExecutionProfile: { version: 2 },
    sessionAdmission: { version: 1, surfaces: ['space-desktop', 'partner'], partnerDenied: false },
    sharedSessionSettings: { version: 2, keys: ['workMode'] },
  });
  const adapter = new RuntimeHostAdapter({
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
    profileRoot: path.resolve('C:\\isolated-profile'),
  });
  try {
    await adapter.initialize();
    const id = await adapter.createSession({
      projectRoot: 'C:\\repo',
      surface: 'partner',
      ephemeral: false,
    });
    const session = await fake.runtime.sessions.load(id);
    assert.equal(session.surface, 'partner');
    assert.equal((await fake.runtime.sessions.getSettingsVersioned(id)).value.workMode, 'agent');
    const settings = await fake.runtime.sessions.getSettingsVersioned(id);
    await assert.rejects(
      adapter.updateWorkMode({
        sessionId: id,
        workMode: 'coding',
        expectedRevision: String(settings.revision),
      }),
      /Partner.*Agent/i,
    );
    assert.equal(
      await adapter.ensureSession({
        sessionId: id,
        projectRoot: 'C:\\repo',
        surface: 'partner',
        ephemeral: false,
      }),
      false,
    );
    await assert.rejects(
      adapter.ensureSession({
        sessionId: id,
        projectRoot: 'C:\\repo',
        surface: 'code',
        ephemeral: false,
      }),
      /surface|identity|Partner/i,
    );
  } finally {
    await adapter.close();
  }
});

for (const failAudit of [false, true])
  test(`a Partner Run starts under the Partner policy with Partner tools beside the Space tools (audit failure=${failAudit})`, async (t) => {
    const fake = createFakeRuntime();
    Object.assign(fake.runtime.capabilities!, {
      sessionAdmission: { version: 1, surfaces: ['space-desktop', 'partner'] },
    });
    const { RuntimeInputAuthorizationStore } =
      await import('../kodax/runtime/runtime-input-authorization-store.js');
    const inputAuthorizationStore = new RuntimeInputAuthorizationStore();
    if (failAudit)
      t.mock.method(inputAuthorizationStore, 'capture', async () => {
        throw new Error('Local audit disk unavailable');
      });
    const adapter = new RuntimeHostAdapter({
      inputAuthorizationStore,
      runtimeFactory: async () => fake.runtime,
      identityStore: testIdentityStore,
      credentialResolver: async () => 'test-key',
      credentialProvidersResolver: async () => ['anthropic'],
    });
    try {
      const sessionId = await adapter.createSession({
        projectRoot: 'C:\\repo',
        surface: 'partner',
        ephemeral: false,
      });
      if (failAudit) {
        // Leases not recorded could not be taken back after a restart, so nothing is sent.
        await assert.rejects(
          adapter.startManagedRun({ sessionId, prompt: 'research' }),
          /Local audit disk unavailable/,
        );
        assert.equal(fake.calls.started.length, 0);
        return;
      }
      const run = await adapter.startManagedRun({ sessionId, prompt: 'research' });
      const policy = v2Policies.at(-1);
      assert.equal(policy?.sessionId, sessionId);
      const profile = policy?.policy.agentProfile as { surface?: string; instructions?: string };
      assert.equal(profile.surface, 'partner');
      assert.ok(!profile.instructions?.includes('Do not request unrestricted shell'));
      assert.equal(policy?.policy.interactions, 'wait');
      const tools = lastV2Lease('host_tool');
      assert.match(tools.id, /^partner-host-tools-/);
      assert.ok(tools.tools?.some((tool) => tool.name === 'write_partner_deliverable'));
      assert.ok(tools.tools?.some((tool) => tool.name === 'create_artifact'));
      const started = fake.calls.started[0] as Parameters<FixtureRuntime['runs']['start']>[0];
      assert.deepEqual(started.authorization?.hostTools, { leaseId: tools.id });
      fake.pending.get(run.runId)?.resolve({ runId: run.runId, sessionId, phase: 'completed' });
      await run.result;
    } finally {
      await adapter.close();
    }
  });

test('Space creates Coder drafts when the SDK advertises draft admission', async () => {
  const fake = createFakeRuntime();
  assert.ok(fake.runtime.capabilities);
  Object.assign(fake.runtime.capabilities, { sessionDrafts: { version: 1 } });
  let draft: boolean | undefined;
  const create = fake.runtime.sessions.create.bind(fake.runtime.sessions);
  fake.runtime.sessions.create = async (input) => {
    draft = input?.draft;
    return create(input);
  };
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  try {
    const id = await adapter.createSession(
      { projectRoot: 'C:\\repo', surface: 'code', ephemeral: false },
      'coding',
      'direct',
    );
    assert.equal(draft, true);
    const createdSettings = (await fake.runtime.sessions.getSettingsVersioned(id)).value;
    assert.equal(createdSettings.workMode, 'coding');
    assert.equal(createdSettings.toolMode, 'direct');
  } finally {
    await adapter.close();
  }
});

test('SDK product snapshots replace live items, recover invalidation, and commit before observation retirement', async () => {
  const sessionId = 's_product_output';
  const fake = createFakeRuntime();
  fake.sessions.add(sessionId);
  const input: ClientViewItem = { id: 'input', type: 'user', inputId: 'accepted', text: 'prompt' };
  const output = (outputState: 'draft' | 'committed', text: string): ClientViewItem => ({
    id: 'output',
    type: 'assistant',
    outputId: 'answer',
    outputState,
    text,
  });
  fake.publishView(sessionId, {
    session: { id: sessionId, title: 'Product' },
    items: [input],
    runs: [{ runId: 'run_product', phase: 'running', provider: 'anthropic' }],
  });
  const pushed: { channel: string; value: unknown }[] = [];
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
    push: (channel, value) => {
      pushed.push({ channel, value });
    },
  });
  try {
    assert.deepEqual(
      (await adapter.readSessionProductView(sessionId)).items.map((item) => item.id),
      ['input'],
    );
    fake.publishView(sessionId, { items: [input, output('draft', 'partial')] });
    assert.deepEqual(
      (await adapter.readSessionProductView(sessionId)).items.map((item) => item.id),
      ['input', 'output'],
    );
    fake.invalidateObservation(sessionId);
    await waitForTest(() => fake.calls.observed.length >= 2);
    assert.deepEqual(
      (await adapter.readSessionProductView(sessionId)).items.map((item) => item.id),
      ['input', 'output'],
    );
    // The final view commits the output in the same frame that ends the Run.
    fake.publishView(sessionId, {
      session: {
        id: sessionId,
        title: 'Product',
        lastRun: { runId: 'run_product', status: 'completed' },
      },
      items: [input, output('committed', 'complete')],
      runs: [],
    });
    await waitForTest(() =>
      pushed.some(
        (push) =>
          push.channel === 'session.productChanged' &&
          (push.value as { items: ClientViewItem[] }).items.some(
            (item) => item.text === 'complete',
          ),
      ),
    );
    assert.equal((await adapter.readSessionProductView(sessionId)).items[1]?.text, 'complete');
  } finally {
    await adapter.close();
  }
});

test('Host history and item reads pass cursors and map resync to data_changed or changed', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_history');
  const historyReads: V1BridgeParams[] = [];
  const itemReads: V1BridgeParams[] = [];
  let historyFailure: Error | undefined;
  let itemFailure: Error | undefined;
  answerHost(fake.runtime, {
    'history.read': (params) => {
      historyReads.push(params);
      if (historyFailure) throw historyFailure;
      return {
        items: [{ id: 'saved', type: 'user', state: 'settled', text: 'Saved question' }],
        status: 'resolved',
        issues: [],
        nextCursor: 'older-page',
      };
    },
    'item.read': (params) => {
      itemReads.push(params);
      if (itemFailure) throw itemFailure;
      return params.cursor === undefined
        ? { text: 'head', total: 8, nextCursor: '4' }
        : { text: 'tail', total: 8 };
    },
  });
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  try {
    const newest = await adapter.readProductHistory('s_history');
    assert.ok(newest.outcome === 'ready' && newest.page);
    assert.equal(newest.page.items[0]?.text, 'Saved question');
    assert.equal(newest.page.nextCursor, 'older-page');
    await adapter.readProductHistory('s_history', 'older-page');
    await adapter.readProductHistory('s_history', undefined, { itemId: 'saved' });
    assert.deepEqual(historyReads, [
      { sessionId: 's_history', limit: 150 },
      { sessionId: 's_history', limit: 150, cursor: 'older-page' },
      { sessionId: 's_history', around: { itemId: 'saved' }, limit: 30 },
    ]);

    historyFailure = hostError('resync_required', 'source_changed');
    assert.deepEqual(await adapter.readProductHistory('s_history', 'older-page'), {
      outcome: 'data_changed',
    });
    historyFailure = hostError('not_found');
    assert.deepEqual(await adapter.readProductHistory('s_history'), {
      outcome: 'ready',
      page: null,
    });
    historyFailure = new Error('Transport unavailable');
    await assert.rejects(adapter.readProductHistory('s_history'), /Transport unavailable/);

    const item = { sessionId: 's_history', itemId: 'saved', part: 'text' as const };
    assert.deepEqual(await adapter.readProductItem(item), {
      text: 'head',
      total: 8,
      nextCursor: '4',
    });
    assert.deepEqual(await adapter.readProductItem({ ...item, cursor: '4' }), {
      text: 'tail',
      total: 8,
    });
    assert.deepEqual(itemReads, [item, { ...item, cursor: '4' }]);
    itemFailure = hostError('resync_required');
    assert.deepEqual(await adapter.readProductItem({ ...item, cursor: '4' }), { changed: true });
    itemFailure = hostError('not_found');
    assert.equal(await adapter.readProductItem(item), null);
  } finally {
    await adapter.close();
  }
});

test('an admitted unsent draft has no persisted history to retry, but saved empty sessions still read history', async (t) => {
  const fake = createFakeRuntime('rt_test', false);
  Object.assign(fake.runtime.capabilities!, {
    sharedSessionSettings: { version: 2, keys: ['workMode'] },
  });
  const adapter = new RuntimeHostAdapter({
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  t.after(() => adapter.close());
  const id = await adapter.createSession({
    projectRoot: 'C:\\repo',
    surface: 'code',
    ephemeral: false,
  });
  const mode = await adapter.readWorkMode(id);
  await adapter.updateWorkMode({
    sessionId: id,
    workMode: 'agent',
    expectedRevision: mode.revision,
  });
  let reads = 0;
  answerHost(fake.runtime, {
    'history.read': () => {
      reads++;
      throw hostError('resync_required', 'source_changed');
    },
  });
  for (let attempt = 0; attempt < 3; attempt++) {
    assert.deepEqual(await adapter.readProductHistory(id), { outcome: 'ready', page: null });
  }
  assert.equal(reads, 0, 'a known unsent draft must not enter persisted history');
  fake.sessions.add('saved-empty');
  assert.deepEqual(await adapter.readProductHistory('saved-empty'), { outcome: 'data_changed' });
  assert.equal(reads, 1, 'zero messages alone must never identify a Session as a draft');
  fake.runtime.sessions.observeView = async (sessionId, listener) =>
    viewReader(
      [{ id: 'first-input', type: 'user', text: 'First saved input', outputState: 'committed' }],
      sessionId,
    ).observeView(sessionId, listener);
  answerHost(fake.runtime, {
    'history.read': () => {
      reads++;
      return { items: [], status: 'resolved', issues: [] };
    },
  });
  await adapter.readSessionProductView(id);
  await adapter.readProductHistory(id);
  assert.equal(reads, 2, 'the first canonical user input must release draft history suppression');
});

test('an admitted first input releases draft history suppression before its observation arrives', async (t) => {
  const fake = createFakeRuntime('rt_test', false);
  Object.assign(fake.runtime.capabilities!, {
    sharedSessionSettings: { version: 2, keys: ['workMode'] },
  });
  // The observation shows no saved input: only the admission reply says the draft was sent.
  fake.runtime.sessions.observeView = async (sessionId, listener) =>
    viewReader([], sessionId).observeView(sessionId, listener);
  let reads = 0;
  answerHost(fake.runtime, {
    'history.read': () => {
      reads++;
      return { items: [], status: 'resolved', issues: [] };
    },
  });
  const adapter = new RuntimeHostAdapter({
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  t.after(() => adapter.close());
  const id = await adapter.createSession({
    projectRoot: 'C:\\repo',
    surface: 'code',
    ephemeral: false,
  });
  assert.deepEqual(await adapter.readProductHistory(id), { outcome: 'ready', page: null });
  assert.equal(reads, 0, 'a draft without an admitted input keeps its history suppressed');

  const handle = await adapter.startManagedRun({ sessionId: id, prompt: 'first' });

  assert.equal((await adapter.readProductHistory(id)).outcome, 'ready');
  assert.equal(reads, 1, 'the admission reply alone must release draft history suppression');
  await adapter.abortSessionRun(id);
  await handle.result;
});

test('history.resolveTurn names the turn by its Host ref and reports why none resolved', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('v2-host');
  const requests: V1BridgeParams[] = [];
  let answer: () => unknown = () => ({
    turn: { ref: 'turn-ref-3', index: 3, excerpt: 'Question 4', hasLaterTurn: false },
  });
  answerHost(fake.runtime, {
    'history.resolveTurn': (params) => {
      requests.push(params);
      return answer();
    },
  });
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:/isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  try {
    assert.deepEqual(await adapter.resolveHistoryTurn('v2-host', { kind: 'index', index: 3 }), {
      status: 'ready',
      turn: { sessionId: 'v2-host', ref: 'turn-ref-3' },
      activeRunId: null,
      turnIndex: 3,
      excerpt: 'Question 4',
      hasLaterTurn: false,
    });
    assert.deepEqual(requests, [{ sessionId: 'v2-host', turn: { kind: 'index', index: 3 } }]);
    answer = () => ({ unavailable: 'no_previous_turn' });
    assert.deepEqual(await adapter.resolveHistoryTurn('v2-host', { kind: 'previous' }), {
      status: 'unavailable',
      reason: 'no_previous_turn',
    });
    answer = () => ({});
    assert.deepEqual(await adapter.resolveHistoryTurn('v2-host', { kind: 'latest' }), {
      status: 'unavailable',
      reason: 'turn_not_found',
    });
    answer = () => {
      throw hostError('conflict');
    };
    await assert.rejects(adapter.resolveHistoryTurn('v2-host', { kind: 'latest' }), /conflict/);
  } finally {
    await adapter.close();
  }
});

test('a new view epoch republishes the view and a closed observation invalidates live state', async () => {
  const sessionId = 's_epoch';
  const fake = createFakeRuntime();
  fake.sessions.add(sessionId);
  let emit: ((view: ClientSessionView) => void) | undefined;
  let status:
    | ((status: { state: 'closed'; reason: 'unavailable'; message: string }) => void)
    | undefined;
  const view = (epoch: string) =>
    ({
      ...emptyClientView(sessionId),
      items: [{ id: 'kept', type: 'user', text: 'same text', outputState: 'committed' }],
      epoch,
    }) as ClientSessionView;
  fake.runtime.sessions.observeView = async (_id, listener, options) => {
    emit = listener;
    status = options?.onStatus;
    listener(view('epoch-1'));
    return { close() {} };
  };
  const pushed: { channel: string; value: unknown }[] = [];
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
    push: (channel, value) => {
      pushed.push({ channel, value });
    },
  });
  const epochs = () =>
    pushed
      .filter(({ channel }) => channel === 'session.productChanged')
      .map(({ value }) => (value as { epoch: string }).epoch);
  try {
    // A desired observation stays attached while idle, so later frames still reach it.
    await adapter.initialize();
    await adapter.ensureObserved(sessionId);
    await waitForTest(() => epochs().length === 1);
    emit?.(view('epoch-1'));
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(epochs(), ['epoch-1'], 'an unchanged frame publishes nothing');
    // Rewind and branch switches arrive as a new epoch, even with identical items.
    emit?.(view('epoch-2'));
    await waitForTest(() => epochs().length === 2);
    assert.deepEqual(epochs(), ['epoch-1', 'epoch-2']);

    status?.({ state: 'closed', reason: 'unavailable', message: 'Host view stream ended' });
    await waitForTest(() => pushed.some(({ channel }) => channel === 'session.liveInvalidated'));
    assert.equal(
      (
        pushed.find(({ channel }) => channel === 'session.liveInvalidated')?.value as {
          reason: string;
        }
      ).reason,
      'delivery_failed',
    );
  } finally {
    await adapter.close();
  }
});

test('terminal Stop retries delegate acceptance to the owner and never retarget the Run', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_1');
  fake.runtime.runs.get = async (runId) => ({
    runId,
    sessionId: 's_1',
    phase: 'completed',
    provider: 'anthropic',
    startedAt: '2026-09-12T00:00:00.000Z',
  });
  let calls = 0;
  fake.runtime.sessions.cancel = async (input) => {
    calls += 1;
    return {
      ...input,
      frontier: 1,
      receipts: [
        {
          sessionId: 's_1',
          runId: input.expectedRunId,
          accepted: false,
          state: 'confirmed',
          outcome: 'completed',
          phase: 'completed',
          revision: 1,
        },
      ],
    };
  };
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  await adapter.initialize();
  try {
    const replayed = await adapter.cancelSessionRuns(
      's_1',
      'old-run',
      'lost-response',
      'unconfirmed',
    );
    assert.equal(replayed?.state, 'confirmed');
    assert.equal(replayed?.outcome, 'completed');
    assert.equal(calls, 1);
    connectV2Clients(fake.runtime.identity.runtimeId, true);
    const repaired = await adapter.cancelSessionRuns(
      's_1',
      'old-run',
      'accepted-request',
      'accepted',
    );
    assert.equal(repaired?.sessionCancellation?.requestId, 'accepted-request');
    assert.equal(calls, 2);
    fake.runtime.sessions.cancel = async (input) => {
      assert.equal(input.expectedRunId, 'old-run');
      throw Object.assign(new Error('Expected Run is terminal'), {
        code: 'conflict',
        denialSource: 'stale_run',
        retryable: false,
      });
    };
    assert.equal(await adapter.cancelSessionRuns('s_1', 'old-run', 'fresh-request'), undefined);
    fake.runtime.sessions.cancel = async () => {
      throw Object.assign(new Error('Expected Run is terminal'), {
        code: 'conflict',
        data: { denialSource: 'stale_run', retryable: false },
      });
    };
    assert.equal(await adapter.cancelSessionRuns('s_1', 'old-run', 'daemon-request'), undefined);
    fake.runtime.sessions.cancel = async () => {
      throw Object.assign(new Error('Stop ledger busy'), { code: 'conflict' });
    };
    // Only a Stop of an ended Run is answered by refreshing; other conflicts reach the caller.
    await assert.rejects(adapter.cancelSessionRuns('s_1', 'old-run', 'busy-request'), {
      kodaxCode: 'conflict',
      reason: 'conflict',
    });
    fake.runtime.sessions.cancel = async () => {
      throw new Error('transport unavailable');
    };
    await assert.rejects(
      adapter.cancelSessionRuns('s_1', 'old-run', 'retry-request'),
      /transport unavailable/,
    );
  } finally {
    await adapter.close();
  }
});

for (const missingMethod of [
  'host.get',
  'host.preflight',
  'session.cancel',
  'session.create',
  'input.submit',
  'client.exit.request',
] as const) {
  test(`initialization requires v2 Host method ${missingMethod}`, async () => {
    const fake = createFakeRuntime();
    const host = createFakeHostClient({});
    const adapter = new ProductionRuntimeHostAdapter({
      profileRoot: path.resolve('C:/isolated-profile'),
      hostClientFactory: async () => {
        const client = await host.factory();
        return {
          ...client,
          handshake: {
            ...client.handshake,
            methods: V1_BRIDGE_METHODS.filter((method) => method !== missingMethod),
          },
        } as unknown as KodaXHostClient<'local'>;
      },
      identityStore: testIdentityStore,
    });
    await assert.rejects(adapter.initialize(), new RegExp(missingMethod.replace('.', '\\.')));
    assert.equal(adapter.snapshot().state, 'failed');
    assert.equal(host.closes(), 1);
    assert.deepEqual(fake.calls.started, []);
    assert.deepEqual(fake.calls.aborted, []);
  });
}

test('Session Stop uses one durable queue frontier and retries the same request after transport loss', async () => {
  const fake = createFakeRuntime();
  const requests: unknown[] = [];
  fake.sessions.add('s_1');
  fake.runtime.sessions.cancel = async (input) => {
    requests.push(input);
    if (requests.length === 1) throw new Error('transport disconnected after acceptance');
    return {
      ...input,
      frontier: 3,
      receipts: [
        {
          runId: 'queued-before',
          sessionId: 's_1',
          accepted: false,
          state: 'confirmed',
          outcome: 'cancelled',
          phase: 'cancelled',
          revision: 2,
        },
        {
          runId: input.expectedRunId,
          sessionId: 's_1',
          accepted: false,
          state: 'unknown',
          outcome: 'unknown',
          phase: 'unknown',
          revision: 2,
        },
      ],
    };
  };
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  await adapter.initialize();
  try {
    await assert.rejects(
      adapter.cancelSessionRuns('s_1', 'visible-run', 'stop-request'),
      /transport/,
    );
    const receipt = await adapter.cancelSessionRuns('s_1', 'visible-run', 'stop-request');
    assert.deepEqual(requests, [
      { sessionId: 's_1', expectedRunId: 'visible-run', requestId: 'stop-request' },
      { sessionId: 's_1', expectedRunId: 'visible-run', requestId: 'stop-request' },
    ]);
    // v2 answers the Stop with `{}`; the bound Run, still running, says it is not confirmed yet.
    assert.equal(receipt?.state, 'unknown');
    assert.equal(receipt?.runId, 'visible-run');
    assert.equal(receipt?.sessionCancellation?.requestId, 'stop-request');
    assert.deepEqual(fake.calls.aborted, []);
  } finally {
    await adapter.close();
  }
});

afterEach(() => {
  setSessionStoreImpl(null);
  setSessionRuntimeStoreForTesting(null);
});

const testIdentityStore = {
  openInstance: async ({ version }: { version: string }) => ({
    clientId: 'space_test',
    instanceId: 'space_instance_stable',
    instanceSecret: 'space_secret_stable_0123456789abcdef',
    name: 'kodax-space',
    title: 'KodaX Space',
    version,
  }),
};

function installPersistedSessionLookup(
  records: ReadonlyMap<string, Readonly<Record<string, unknown>>> = new Map(),
): void {
  setSessionStoreImpl({
    listSessions: async () => [],
    deleteSession: async () => ({ ok: true }),
    loadSession: async (sessionId) => (records.get(sessionId) as never) ?? null,
    watchSessions: () => ({ close() {} }),
  } as SessionStoreImpl);
}

beforeEach(() => {
  installPersistedSessionLookup();
  v2Policies.length = 0;
});

async function waitForTest(predicate: () => boolean, timeoutMs = 1_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error('condition timed out');
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

type FakeHostHandler = (params: unknown) => unknown;

/** A v2 Host client double: every call is recorded; an unhandled method fails the test. */
function createFakeHostClient(
  handlers: Readonly<Record<string, FakeHostHandler>>,
  runtimeId = 'rt_test',
) {
  const calls: Array<{ method: string; params: unknown }> = [];
  let closes = 0;
  let observationCloses = 0;
  const observers = new Map<string, HostSessionObserver<'local'>>();
  let closeClient!: () => void;
  const closed = new Promise<void>((resolve) => {
    closeClient = resolve;
  });
  const client = {
    handshake: { host: { id: runtimeId } },
    closed,
    close: () => {
      closes += 1;
      closeClient();
    },
    call: async (method: string, params?: unknown) => {
      calls.push({ method, params });
      const handler = handlers[method];
      if (!handler) throw new Error(`unexpected v2 call ${method}`);
      return handler(params);
    },
    observeSession: async (sessionId: string, observer: HostSessionObserver<'local'>) => {
      observers.set(sessionId, observer);
      observer.onView(toHostView(emptyClientView(sessionId)), { epoch: 'epoch-1', reset: false });
      return {
        close() {
          observationCloses += 1;
        },
      };
    },
    answerLeaseRequests: () => undefined,
    answerToolCalls: () => undefined,
    onConnectionChange: () => () => undefined,
  };
  fakeHostClientHandlers.set(client, handlers);
  return {
    calls,
    closes: () => closes,
    observationCloses: () => observationCloses,
    /** Shows the observed Session a new view on top of an empty one. */
    publishView(sessionId: string, view: Partial<ClientSessionView>) {
      observers.get(sessionId)?.onView(toHostView({ ...emptyClientView(sessionId), ...view }), {
        epoch: 'epoch-1',
        reset: false,
      });
    },
    factory: async () => client as unknown as KodaXHostClient<'local'>,
  };
}

function createFakeRuntime(runtimeId = 'rt_test', workModeLocked?: boolean) {
  const calls = {
    created: [] as unknown[],
    loaded: [] as string[],
    sessionStatuses: [] as string[],
    started: [] as unknown[],
    runGets: [] as string[],
    runAwaits: [] as string[],
    aborted: [] as string[],
    transcripts: [] as string[],
    compacted: [] as unknown[],
    forked: [] as unknown[],
    rewound: [] as unknown[],
    close: 0,
    observationCloses: 0,
    inputReads: 0,
    observed: [] as string[],
    settingsUpdates: [] as Array<{
      sessionId: string;
      patch: Record<string, unknown>;
      options: { expectedRevision: number };
    }>,
    credentialRegistrations: [] as unknown[],
    credentialBrokers: [] as Array<
      (request: {
        provider: string;
        sessionId: string;
        runId: string;
      }) => Promise<string | undefined>
    >,
    scopedCredentialRegistrations: [] as unknown[],
    scopedCredentialBrokers: [] as RuntimeScopedCredentialBroker[],
    scopedCredentialResumes: [] as string[],
    credentialRevokes: [] as string[],
    hostToolRegistrations: [] as unknown[],
    hostToolRevokes: [] as string[],
    submitted: [] as unknown[],
    daemonInspections: 0,
    integrationReads: 0,
    daemonStops: [] as unknown[],
    permissionGrantRevokes: [] as Array<{ grantId: string; expectedRevision: number }>,
    permissionResponses: [] as Array<{
      requestId: string;
      decision: unknown;
      options: unknown;
    }>,
    workflowControls: [] as Array<{ action: string; runId: string }>,
    agentTrees: [] as string[],
    agentEvents: [] as Array<{ sessionId: string; afterSequence: number }>,
    agentWaits: [] as Array<{ sessionId: string; afterSequence: number }>,
  };
  const sessions = new Set<string>();
  const sessionRecords = new Map<string, RuntimeSession>();
  const sessionStatuses = new Map<string, RuntimeSessionStatus>();
  const settings = new Map<string, { revision: number; value: Record<string, unknown> }>();
  const permissionRequests: import('@kodax-ai/kodax/runtime').RuntimePermissionRequest[] = [];
  /** The view each Session shows now; a test changes it with `publishView`. */
  const views = new Map<string, Partial<ClientSessionView>>();
  const currentView = (sessionId: string): ClientSessionView => ({
    ...emptyClientView(sessionId),
    settings: { provider: 'anthropic', ...settings.get(sessionId)?.value },
    ...views.get(sessionId),
  });
  const viewWatchers = new Map<
    string,
    {
      readonly listener: Parameters<FixtureRuntime['sessions']['observeView']>[1];
      readonly onStatus?: NonNullable<
        Parameters<FixtureRuntime['sessions']['observeView']>[2]
      >['onStatus'];
    }
  >();
  const pending = new Map<
    string,
    {
      readonly resolve: (result: RuntimeRunResult) => void;
      readonly reject: (error: Error) => void;
    }
  >();
  /** Each Run's one result, however often it is awaited. */
  const results = new Map<string, Promise<RuntimeRunResult>>();
  const connectionListeners = new Set<(state: RuntimeConnectionState) => void>();
  const actorEvents = new Map<string, AgentEvent[]>();
  const actorTrees = new Map<string, AgentTreeSnapshot>();
  let integrationHealth: RuntimeDaemonManagementState['integrations'] = {
    state: 'healthy',
    domains: [
      {
        domain: 'mcp',
        path: 'C:\\Users\\test\\.kodax\\integrations\\mcp.json',
        source: 'default',
        watching: true,
      },
      {
        domain: 'a2a',
        path: 'C:\\Users\\test\\.kodax\\integrations\\a2a.json',
        source: 'default',
        watching: true,
      },
      {
        domain: 'extensions',
        path: 'C:\\Users\\test\\.kodax\\integrations\\extensions.json',
        source: 'default',
        watching: true,
      },
    ],
  };
  const actorWaiters = new Set<{
    readonly sessionId: string;
    readonly afterSequence: number;
    readonly resolve: (event: AgentEvent | undefined) => void;
  }>();
  const makeRootActorTree = (revision = 0): AgentTreeSnapshot => ({
    rootPath: '/root',
    actors: [
      {
        path: '/root',
        taskName: 'root',
        kind: 'native',
        state: 'idle',
        capabilities: {
          tools: [],
          filesystem: 'write',
          network: true,
          providers: [],
          canAskUser: true,
        },
        turnIds: [],
        mailboxCursor: 0,
        createdAt: '2026-07-12T00:00:00.000Z',
        updatedAt: '2026-07-12T00:00:00.000Z',
        revision,
      },
    ],
    activeNonRootTurns: 0,
    maxConcurrentThreads: 4,
    revision,
  });
  const ensureActorState = (sessionId: string): void => {
    if (!sessions.has(sessionId)) throw new Error(`Session not found: ${sessionId}`);
    if (!actorTrees.has(sessionId)) actorTrees.set(sessionId, makeRootActorTree());
    if (!actorEvents.has(sessionId)) actorEvents.set(sessionId, []);
  };
  const resolveActorWaiters = (sessionId?: string): void => {
    for (const waiter of actorWaiters) {
      if (sessionId && waiter.sessionId !== sessionId) continue;
      actorWaiters.delete(waiter);
      const event = actorEvents
        .get(waiter.sessionId)
        ?.find((item) => item.sequence > waiter.afterSequence);
      waiter.resolve(event);
    }
  };
  let connectionState: RuntimeConnectionState = {
    state: 'connected',
    connectionId: 'connection_1',
    runtimeEpoch: 'runtime_epoch_1',
    reconnectable: true,
  };
  let runSeq = 0;
  const runtime = {
    identity: {
      runtimeId,
      mode: 'daemon',
      profile: 'coder',
      startedAt: '2026-07-12T00:00:00.000Z',
      version: '0.7.80',
      isolation: 'process',
    },
    capabilities: {
      productClient: { version: 1 },
      productInputRecovery: { version: 1 },
      productExecutionModeConstraint: { version: 1 },
      sessionDrafts: { version: 1 },
      productExecutionAuthorization: { version: 2 },
      productHistoryBoundaries: { version: 1 },
      productActorAuthorization: { version: 1 },
      productExitControl: { version: 1 },
      productExecutionFacts: { version: 1 },
      externalAgentAdmin: { version: 1 },
      actorControlPlane: { version: 1, methodNamespace: 'agents' },
      a2aConfigReconciler: { version: 1 },
      integrationConfigResilience: { version: 1, healthQuery: true },
      operationDeduplication: { version: 1, retentionMs: 900_000 },
      sessionObservation: { version: 1, maxBufferedEvents: 256 },
      afterTurnInput: { version: 1 },
      askUserTransport: { version: 1 },
      permissionCas: { version: 1 },
      providerCredentialBroker: { version: 2 },
      effectiveConfig: { version: 1 },
      runBoundHostTools: { version: 1 },
      coderOwnerFencing: { version: 1 },
      crashOutcomeModel: { version: 2 },
      coderFeatureMatrix: { version: 1, managedRun: true, todoProjection: true },
      sessionAdmission: { version: 1 },
      completeObservationSnapshot: { version: 1 },
      contextCompaction: { version: 3 },
      conversationHistory: {
        version: 2,
        immutablePaging: true,
        revisionedBoundaries: true,
        ambiguityReporting: true,
        topologyTransparentManagedContext: true,
        directCloneProvenance: true,
      },
      transcriptPaging: { version: 1 },
      transcriptSearch: { version: 1 },
      connectionLifecycle: { version: 1 },
      typedRuntimeEvents: { version: 1 },
      daemonSafeRunInput: { version: 1 },
      sharedSessionSettings: { version: 2 },
      durableRecoveryQueries: { version: 1 },
      daemonManagement: {
        version: 1,
        reverseBridgeDrainingFence: true,
        backgroundWorkPreflight: true,
      },
      daemonOrphanExit: {
        version: 1,
        idleOnly: true,
        bootstrapGrace: true,
      },
      managedRunDurability: { version: 1 },
      actorSettlementConvergence: { version: 3 },
      liveOutputSegments: { version: 1 },
      runtimeEventCoalescing: { version: 1 },
      sessionEventJournal: { version: 1 },
      sandboxRuntime: {
        version: 11,
        asrtVersion: '0.0.65',
        backend: 'unsupported',
      },
      runtimeAutoModeGuardrail: { version: 6, owner: 'session-runtime' },
      sessionCancellation: { version: 1, durableFrontier: true },
      toolInvocation: { version: 1 },
    },
    grantedScopes: [
      'session:observe',
      'session:write',
      'run:control',
      'agent:control',
      'interaction:respond',
      'permission:respond',
      'permission:grant-admin',
      'credential:register',
      'integration:admin',
      'host-tool:register',
      'owner:admin',
      'daemon:admin',
    ],
    sessions: {
      async observeView(
        sessionId: string,
        listener: Parameters<FixtureRuntime['sessions']['observeView']>[1],
        options?: Parameters<FixtureRuntime['sessions']['observeView']>[2],
      ) {
        calls.observed.push(sessionId);
        if (!sessions.has(sessionId)) throw new Error(`Session not found: ${sessionId}`);
        const watcher = { listener, onStatus: options?.onStatus };
        viewWatchers.set(sessionId, watcher);
        listener(currentView(sessionId));
        return {
          close() {
            if (viewWatchers.get(sessionId) === watcher) viewWatchers.delete(sessionId);
            calls.observationCloses += 1;
          },
        };
      },
      readViewItem: viewReader([]).readViewItem,
      async load(sessionId: string) {
        calls.loaded.push(sessionId);
        if (!sessions.has(sessionId)) throw new Error(`Session not found: ${sessionId}`);
        return (
          sessionRecords.get(sessionId) ?? {
            id: sessionId,
            title: '',
            workspaceRoot: 'C:\\repo',
            gitRoot: 'C:\\repo',
            surface: 'space-desktop',
          }
        );
      },
      async status(sessionId: string) {
        calls.sessionStatuses.push(sessionId);
        if (!sessions.has(sessionId)) throw new Error(`Session not found: ${sessionId}`);
        return (
          sessionStatuses.get(sessionId) ?? {
            sessionId,
            runtimeId,
            phase: 'idle',
            observedAt: '2026-07-12T00:00:00.000Z',
          }
        );
      },
      async create(input: {
        sessionId?: string;
        projectPath?: string;
        gitRoot?: string;
        surface?: string;
      }) {
        calls.created.push(input);
        const id = input.sessionId ?? `s_${sessions.size + 1}`;
        if (sessions.has(id)) {
          throw Object.assign(new Error(`Session already exists: ${id}`), { code: 'conflict' });
        }
        sessions.add(id);
        const session = {
          id,
          title: '',
          ...(input.projectPath !== undefined ? { workspaceRoot: input.projectPath } : {}),
          ...(input.gitRoot !== undefined ? { gitRoot: input.gitRoot } : {}),
          ...(input.surface !== undefined ? { surface: input.surface } : {}),
        } satisfies RuntimeSession;
        sessionRecords.set(id, session);
        settings.set(id, { revision: 0, value: {} });
        actorTrees.set(id, makeRootActorTree());
        actorEvents.set(id, []);
        return session;
      },
      async transcript(sessionId: string) {
        calls.transcripts.push(sessionId);
        return { title: '', messages: [] };
      },
      async transcriptPage() {
        return null;
      },
      async transcriptEntryChunk() {
        return null;
      },
      async conversation(sessionId: string) {
        if (!sessions.has(sessionId)) return null;
        return {
          revision: `conversation_${sessionId}_0`,
          sourceRevision: `source_${sessionId}_0`,
          status: 'resolved' as const,
          issues: [],
          entries: [],
        };
      },
      async conversationPage(input: { sessionId: string }) {
        if (!sessions.has(input.sessionId)) return null;
        return {
          revision: `conversation_${input.sessionId}_0`,
          sourceRevision: `source_${input.sessionId}_0`,
          status: 'resolved' as const,
          issues: [],
          entries: [],
          hasMore: false,
        };
      },
      async conversationEntryChunk() {
        return null;
      },
      async getSettings() {
        return {};
      },
      async getSettingsVersioned(sessionId: string) {
        const current = settings.get(sessionId) ?? { revision: 0, value: {} };
        return workModeLocked === undefined ? current : { ...current, workModeLocked };
      },
      async updateSettingsVersioned(
        sessionId: string,
        patch: Record<string, unknown>,
        options: { expectedRevision: number },
      ) {
        calls.settingsUpdates.push({ sessionId, patch, options });
        const current = settings.get(sessionId) ?? { revision: 0, value: {} };
        if (current.revision !== options.expectedRevision) throw new Error('revision conflict');
        const value = { ...current.value };
        for (const [key, item] of Object.entries(patch)) {
          if (item === null) delete value[key];
          else value[key] = item;
        }
        const updated = { revision: current.revision + 1, value };
        settings.set(sessionId, updated);
        return updated;
      },
      async compact(input: unknown) {
        calls.compacted.push(input);
        return { compacted: true, tokensBefore: 200, tokensAfter: 80, messages: [] };
      },
      async fork(input: { sessionId: string }) {
        calls.forked.push(input);
        return { id: `${input.sessionId}_fork`, title: 'fork' };
      },
      async rewind(input: { sessionId: string }) {
        calls.rewound.push(input);
        return { id: input.sessionId, title: 'rewound' };
      },
      async delete(sessionId: string) {
        sessions.delete(sessionId);
        sessionRecords.delete(sessionId);
        actorTrees.delete(sessionId);
        actorEvents.delete(sessionId);
        resolveActorWaiters(sessionId);
      },
    },
    runs: {
      async getInput() {
        calls.inputReads += 1;
        return null;
      },
      async acceptInput(input: Parameters<FixtureRuntime['runs']['acceptInput']>[0]) {
        if (input.delivery !== 'immediate') {
          calls.submitted.push(input);
          return { state: 'queued' as const, sessionId: input.sessionId, inputId: input.inputId };
        }
        const handle = await runtime.runs.start({
          sessionId: input.sessionId,
          prompt: input.text,
          inputId: input.inputId,
          authorization: input.authorization,
        });
        void handle.result.catch(() => undefined);
        return {
          state: 'submitted' as const,
          sessionId: input.sessionId,
          inputId: input.inputId,
          runId: handle.runId,
        };
      },
      async start(input: { sessionId: string }): Promise<RuntimeRunHandle> {
        calls.started.push(input);
        const runId = `run_${++runSeq}`;
        const result = new Promise<RuntimeRunResult>((resolve, reject) => {
          pending.set(runId, { resolve, reject });
        });
        results.set(runId, result);
        return { runId, sessionId: input.sessionId, result };
      },
      async abort(runId: string) {
        calls.aborted.push(runId);
        pending.get(runId)?.resolve({ runId, sessionId: 's_1', phase: 'cancelled' });
        pending.delete(runId);
        return {
          runId,
          sessionId: 's_1',
          accepted: true,
          state: 'confirmed',
          outcome: 'cancelled',
          phase: 'cancelled',
          revision: 1,
        } as const;
      },
      async list() {
        return [];
      },
      async get(runId: string) {
        calls.runGets.push(runId);
        // A Run a test shows in a Session view belongs to that Session and ends as it shows.
        const [sessionId, view] = [...views].find(
          ([, view]) =>
            view.runs?.some((run) => run.runId === runId) || view.session?.lastRun?.runId === runId,
        ) ?? ['s_1', undefined];
        const ended = view?.session?.lastRun?.runId === runId ? view.session.lastRun : undefined;
        return {
          runId,
          sessionId,
          phase: ended && ended.status !== 'unknown' ? ended.status : 'running',
          startedAt: '2026-07-12T00:00:00.000Z',
          provider: 'anthropic',
        } as RuntimeRunStatus;
      },
      async await(runId: string) {
        calls.runAwaits.push(runId);
        const started = results.get(runId);
        if (started) return started;
        const result = new Promise<RuntimeRunResult>((resolve, reject) => {
          pending.set(runId, { resolve, reject });
        });
        results.set(runId, result);
        return result;
      },
      async submitInput(input: unknown) {
        calls.submitted.push(input);
        return {
          accepted: true,
          runId: `run_${++runSeq}`,
          sessionId: 's_1',
          delivery: 'after_turn',
        };
      },
    },
    events: { subscribe: () => ({ close() {} }), replay: async () => [] },
    permissions: {
      listPending: async () => permissionRequests,
      respond: async (requestId: string, decision: unknown, options: unknown) => {
        calls.permissionResponses.push({ requestId, decision, options });
        return true;
      },
      listGrants: async () => ({
        revision: 3,
        value: [
          {
            id: 'grant_1',
            scope: { toolName: 'bash', sessionId: 's_1' },
            createdAt: '2026-07-12T00:00:00.000Z',
          },
        ],
      }),
      revokeGrant: async (grantId: string, expectedRevision: number) => {
        calls.permissionGrantRevokes.push({ grantId, expectedRevision });
        return true;
      },
    },
    userInputs: { listPending: async () => [] },
    credentials: {
      register: async (
        options: unknown,
        broker: (request: {
          provider: string;
          sessionId: string;
          runId: string;
        }) => Promise<string | undefined>,
      ) => {
        calls.credentialRegistrations.push(options);
        calls.credentialBrokers.push(broker);
        return { id: `credential_${calls.credentialRegistrations.length}`, providers: [] };
      },
      revoke: async (leaseId: string) => {
        calls.credentialRevokes.push(leaseId);
        return true;
      },
      resume: async (leaseId: string) => ({ id: leaseId, providers: [] }),
      registerScoped: async (options: unknown, broker: RuntimeScopedCredentialBroker) => {
        calls.scopedCredentialRegistrations.push(options);
        calls.scopedCredentialBrokers.push(broker);
        return {
          id: `scoped_credential_${calls.scopedCredentialRegistrations.length}`,
          providers: [],
          brokerVersion: 2 as const,
        };
      },
      resumeScoped: async (leaseId: string) => {
        calls.scopedCredentialResumes.push(leaseId);
        return { id: leaseId, providers: [], brokerVersion: 2 as const };
      },
    },
    hostTools: {
      register: async (descriptors: unknown, handlers: unknown) => {
        calls.hostToolRegistrations.push({ descriptors, handlers });
        return { id: 'tools_1', tools: [] };
      },
      revoke: async (leaseId: string) => {
        calls.hostToolRevokes.push(leaseId);
        return true;
      },
      resume: async (leaseId: string) => ({ id: leaseId, tools: [] }),
      getInvocation: async () => undefined,
    },
    operations: {
      get: async () => {
        throw new Error('operation not found');
      },
    },
    workflows: {
      list: async () => [],
      get: async () => undefined,
      subscribe: () => ({ ready: Promise.resolve(), close() {} }),
      pause: async (runId: string) => {
        calls.workflowControls.push({ action: 'pause', runId });
        return true;
      },
      resume: async (runId: string) => {
        calls.workflowControls.push({ action: 'resume', runId });
        return true;
      },
      stop: async (runId: string) => {
        calls.workflowControls.push({ action: 'stop', runId });
        return true;
      },
    },
    config: {
      read: async () => ({}),
      patch: async () => ({}),
    },
    catalog: {},
    mcp: {},
    artifacts: {},
    status: {
      snapshot: async () => ({
        runtimeId,
        mode: 'daemon',
        profile: 'coder',
        startedAt: '2026-07-12T00:00:00.000Z',
        sessions: [...sessions].map((id) => {
          const session = sessionRecords.get(id);
          return {
            id,
            title: session?.title ?? '',
            surface: session?.surface ?? 'code',
            msgCount: 0,
            ...(session !== undefined
              ? {
                  ...(session.workspaceRoot !== undefined
                    ? { workspaceRoot: session.workspaceRoot }
                    : {}),
                  ...(session.gitRoot !== undefined ? { gitRoot: session.gitRoot } : {}),
                }
              : { workspaceRoot: 'C:\\repo', gitRoot: 'C:\\repo' }),
          };
        }),
        runs: [],
        pendingPermissions: [],
        workflows: [],
      }),
      preflight: async () => ({
        runtimeId,
        clientCount: 1,
        activeRuns: [],
        queuedRuns: [],
        activeWorkflows: [],
        activeAgentTurns: [],
        pendingPermissions: [],
        pendingUserInputs: [],
        blockers: [],
        canStop: true,
      }),
    },
    daemon: {
      inspect: async (): Promise<RuntimeDaemonManagementState> => {
        calls.daemonInspections += 1;
        return {
          runtimeId,
          revision: 7,
          ownerPolicy: {
            mode: 'daemon',
            revision: 2,
            updatedAt: '2026-07-12T00:00:00.000Z',
          },
          owner: {
            runtimeId,
            pid: 123,
            createdAt: '2026-07-12T00:00:00.000Z',
            kind: 'daemon',
          },
          preflight: {
            runtimeId,
            clientCount: 1,
            activeRuns: [],
            queuedRuns: [],
            activeWorkflows: [],
            activeAgentTurns: [],
            activeAgentTasks: [],
            pendingPermissions: [],
            pendingUserInputs: [],
            blockers: [],
            canStop: true,
          },
          ...(integrationHealth ? { integrations: structuredClone(integrationHealth) } : {}),
        } as RuntimeDaemonManagementState;
      },
      integrations: async () => {
        calls.integrationReads += 1;
        if (!integrationHealth) throw new Error('fixture integration health is unset');
        return structuredClone(integrationHealth);
      },
      stopForInline: async (input: unknown) => {
        calls.daemonStops.push(input);
        return {
          accepted: true as const,
          runtimeId,
          revision: 8,
          ownerPolicy: {
            mode: 'inline' as const,
            revision: 3,
            updatedAt: '2026-07-12T00:00:01.000Z',
          },
        };
      },
    },
    connection: {
      current: () => connectionState,
      subscribe: (listener: (state: RuntimeConnectionState) => void) => {
        connectionListeners.add(listener);
        listener(connectionState);
        return { ready: Promise.resolve(), close: () => connectionListeners.delete(listener) };
      },
    },
    diagnostics: {},
    lifecycle: {
      async requestExit(input: { requestId: string; shutdownHost?: boolean }) {
        calls.daemonStops.push(input);
        return {
          requestId: input.requestId,
          runtimeId,
          clientId: 'client-fixture',
          accepted: true as const,
          requestedAt: '2026-10-11T00:00:00Z',
          updatedAt: '2026-10-11T00:00:00Z',
          cleanup: {
            state: 'succeeded' as const,
            runIds: [],
            operationIds: [],
            actorTurns: [],
            withdrawnInputs: [],
            issues: [],
          },
          host: {
            requested: input.shutdownHost ?? true,
            state: 'succeeded' as const,
            owner: { runtimeId, pid: 123 },
          },
        };
      },
      readExit: async () => null,
      listPendingExits: async () => [],
    },
    statistics: {
      read: async (sessionId: string) => ({
        sessionId,
        revision: 0,
        coverage: 'complete',
        issues: [],
        usage: {
          inputTokens: 0,
          outputTokens: 0,
          totalTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          thoughtTokens: 0,
        },
        requestCount: 0,
        requestsWithoutUsage: 0,
        physicalRequestCount: 0,
        operationCount: 0,
        contexts: [],
      }),
      readRequests: async () => ({ revision: 0, items: [] }),
      readTools: async () => ({ revision: 0, items: [] }),
    },
    admin: { agentRegistrations: {} },
    agents: {
      enabled: true,
      async tree(sessionId: string) {
        calls.agentTrees.push(sessionId);
        ensureActorState(sessionId);
        const tree = actorTrees.get(sessionId);
        if (!tree) throw new Error(`Agent tree unavailable: ${sessionId}`);
        return tree;
      },
      async events(sessionId: string, afterSequence = 0) {
        calls.agentEvents.push({ sessionId, afterSequence });
        ensureActorState(sessionId);
        return (actorEvents.get(sessionId) ?? []).filter((event) => event.sequence > afterSequence);
      },
      async wait(sessionId: string, afterSequence = 0, timeoutMs = 30_000) {
        calls.agentWaits.push({ sessionId, afterSequence });
        ensureActorState(sessionId);
        const available = actorEvents
          .get(sessionId)
          ?.find((event) => event.sequence > afterSequence);
        if (available) return available;
        if (timeoutMs === 0) return undefined;
        return new Promise<AgentEvent | undefined>((resolve) => {
          actorWaiters.add({ sessionId, afterSequence, resolve });
        });
      },
    },
    async close() {
      calls.close += 1;
      resolveActorWaiters();
    },
  } as unknown as FixtureRuntime;
  return {
    runtime,
    calls,
    sessions,
    sessionRecords,
    sessionStatuses,
    pending,
    settings,
    permissionRequests,
    setIntegrationHealth(value: RuntimeDaemonManagementState['integrations']) {
      integrationHealth = value;
    },
    /** Changes what the Session's view shows and delivers it to its observer. */
    publishView(sessionId: string, view: Partial<ClientSessionView>) {
      views.set(sessionId, { ...views.get(sessionId), ...view });
      viewWatchers.get(sessionId)?.listener(currentView(sessionId));
    },
    invalidateObservation(sessionId: string, reason = 'event_overflow') {
      viewWatchers
        .get(sessionId)
        ?.onStatus?.({ state: 'closed', reason: 'unavailable', message: `test ${reason}` });
    },
    emitActor(sessionId: string, event: AgentEvent, tree: AgentTreeSnapshot) {
      ensureActorState(sessionId);
      actorEvents.get(sessionId)?.push(event);
      actorTrees.set(sessionId, tree);
      resolveActorWaiters(sessionId);
    },
    disconnect(reconnectable = true) {
      connectionState = {
        ...connectionState,
        state: 'disconnected',
        reason: 'test transport loss',
        reconnectable,
      };
      for (const listener of connectionListeners) listener(connectionState);
      resolveActorWaiters();
    },
  };
}

test('Runtime config patch reports the committed result even when profile refresh fails', async () => {
  const fake = createFakeRuntime();
  const host = createFakeHostClient({
    'config.update': () => ({ config: { fallbackProviders: ['ark-coding'] } }),
  });
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    hostClientFactory: host.factory,
    identityStore: testIdentityStore,
  });
  await adapter.initialize();
  const privateAdapter = adapter as unknown as {
    refreshProfile(cursor: number): Promise<void>;
  };
  privateAdapter.refreshProfile = async () => {
    throw new Error('profile refresh unavailable');
  };

  const result = await adapter.patchRuntimeConfig({ fallbackProviders: ['ark-coding'] });

  assert.deepEqual(result, { fallbackProviders: ['ark-coding'] });
  assert.deepEqual(
    host.calls.map(({ method, params }) => ({
      method,
      patch: (params as { patch: unknown }).patch,
      hasRequestId: typeof (params as { requestId?: unknown }).requestId === 'string',
    })),
    [{ method: 'config.update', patch: { fallbackProviders: ['ark-coding'] }, hasRequestId: true }],
  );
  await adapter.close();
});

test('Runtime effective config preserves daemon source provenance without credential values', async () => {
  const fake = createFakeRuntime();
  const host = createFakeHostClient({
    'config.get': () => ({
      config: {},
      effective: {
        persisted: 'valid',
        entries: {
          fallbackProviders: {
            present: true,
            applied: true,
            source: 'environment',
            priority: 1,
            value: ['openai'],
          },
        },
        credentials: { OPENAI_API_KEY: { present: true, source: 'environment' } },
      },
    }),
  });
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    hostClientFactory: host.factory,
    identityStore: testIdentityStore,
  });

  const effective = await adapter.readEffectiveRuntimeConfig();

  assert.equal(effective.entries.fallbackProviders?.source, 'environment');
  assert.deepEqual(effective.entries.fallbackProviders?.value, ['openai']);
  assert.deepEqual(effective.credentials.OPENAI_API_KEY, {
    present: true,
    source: 'environment',
  });
  assert.equal('value' in (effective.credentials.OPENAI_API_KEY ?? {}), false);
  await adapter.close();
});

test('Darwin daemon startup uses a short TMPDIR and restores the host environment', async () => {
  const darwinEnv: NodeJS.ProcessEnv = {
    TMPDIR: '/var/folders/very/long/per-user/path/that-overflows-darwin-sockaddr-un',
  };
  const observed = await withDarwinRuntimeDaemonTmpdir(
    'darwin',
    async () => darwinEnv.TMPDIR,
    darwinEnv,
  );
  assert.equal(observed, '/tmp');
  assert.equal(
    darwinEnv.TMPDIR,
    '/var/folders/very/long/per-user/path/that-overflows-darwin-sockaddr-un',
  );

  const emptyEnv: NodeJS.ProcessEnv = {};
  await assert.rejects(
    withDarwinRuntimeDaemonTmpdir(
      'darwin',
      async () => {
        assert.equal(emptyEnv.TMPDIR, '/tmp');
        throw new Error('startup failed');
      },
      emptyEnv,
    ),
    /startup failed/,
  );
  assert.equal(emptyEnv.TMPDIR, undefined);

  const linuxEnv: NodeJS.ProcessEnv = { TMPDIR: '/var/tmp' };
  assert.equal(
    await withDarwinRuntimeDaemonTmpdir('linux', async () => linuxEnv.TMPDIR, linuxEnv),
    '/var/tmp',
  );
  assert.equal(linuxEnv.TMPDIR, '/var/tmp');
});

test('daemon startup reconciles an unowned inline policy before Runtime initialization', async () => {
  const calls: string[] = [];
  const timingEvents: Array<{
    scope: string;
    stage: string;
    phase: string;
    data?: Readonly<Record<string, unknown>>;
  }> = [];
  const fake = createFakeRuntime();
  const ownerTargets: object[] = [];
  const adapter = new RuntimeHostAdapter({
    profileRoot: 'C:\\isolated-profile',
    runtimeFactory: async () => {
      calls.push('runtime');
      return fake.runtime;
    },
    identityStore: testIdentityStore,
    ownerControl: {
      getState: async (target) => {
        ownerTargets.push(target);
        return {
          profile: 'coder',
          policy: {
            mode: 'inline',
            revision: 3,
            updatedAt: '2026-07-28T00:00:00.000Z',
          },
          ownerStatus: 'unowned',
          owner: null,
        };
      },
      enableDaemon: async (target) => {
        ownerTargets.push(target);
        calls.push('enable-daemon');
        return {
          mode: 'daemon',
          revision: 4,
          updatedAt: '2026-07-28T00:00:01.000Z',
        };
      },
    },
    startupTimingFactory: (scope) => ({
      enabled: true,
      mark: (stage, phase = 'complete', data) => {
        timingEvents.push({ scope, stage, phase, ...(data === undefined ? {} : { data }) });
      },
    }),
  });

  await adapter.reconcileStartupOwnerPolicy();
  await adapter.initialize('0.1.33');
  assert.deepEqual(calls, ['enable-daemon', 'runtime']);
  // The SDK rejects a Host profile; the data root alone names the Host (ADR-075).
  assert.deepEqual(ownerTargets, [{}, {}]);
  assert.deepEqual(
    timingEvents.map(({ scope, stage, phase }) => `${scope}:${stage}:${phase}`),
    [
      'runtime-owner-policy:reconcile:start',
      'runtime-owner-policy:owner_state_read:complete',
      'runtime-owner-policy:daemon_policy_enable:complete',
      'runtime-owner-policy:reconcile:complete',
      'runtime-host-initialize:initialize:start',
      'runtime-host-initialize:identity_open:complete',
      'runtime-host-initialize:host_client_connect:complete',
      'runtime-host-initialize:capability_validation:complete',
      'runtime-host-initialize:connection_subscription_ready:complete',
      'runtime-host-initialize:host_observation:complete',
      'runtime-host-initialize:profile_refresh:complete',
      'runtime-host-initialize:desired_observations_restore:complete',
      'runtime-host-initialize:initialize:complete',
    ],
  );
  assert.equal(timingEvents[1]?.data?.ownerStatus, 'unowned');
  const runtimeConnectTiming = timingEvents.find(
    ({ scope, stage }) => scope === 'runtime-host-initialize' && stage === 'host_client_connect',
  );
  assert.equal(runtimeConnectTiming?.data?.runtimeId, 'rt_test');
  assert.equal(typeof runtimeConnectTiming?.data?.runtimeAgeMs, 'number');
  await adapter.close();
});

test('daemon startup delegates stale owned inline recovery to the SDK before initialization', async () => {
  const calls: string[] = [];
  const fake = createFakeRuntime();
  const adapter = new RuntimeHostAdapter({
    profileRoot: 'C:\\isolated-profile',
    runtimeFactory: async () => {
      calls.push('runtime');
      return fake.runtime;
    },
    identityStore: testIdentityStore,
    ownerControl: {
      getState: async () => ({
        profile: 'coder',
        policy: {
          mode: 'inline',
          revision: 3,
          updatedAt: '2026-08-11T00:00:00.000Z',
        },
        ownerStatus: 'owned',
        owner: {
          runtimeId: 'inline-stale',
          pid: 999_999_999,
          createdAt: '2026-08-11T00:00:00.000Z',
          kind: 'inline',
        },
      }),
      enableDaemon: async () => {
        calls.push('enable-daemon');
        return {
          mode: 'daemon',
          revision: 4,
          updatedAt: '2026-08-11T00:00:01.000Z',
        };
      },
    },
  });

  await adapter.reconcileStartupOwnerPolicy();
  await adapter.initialize('0.1.42');

  assert.deepEqual(calls, ['enable-daemon', 'runtime']);
  await adapter.close();
});

test('daemon startup stays fail-closed when the SDK rejects an active inline owner', async () => {
  let daemonEnables = 0;
  let runtimeFactories = 0;
  const controller = createPendingSdkRuntimeProjection(100);
  const adapter = new RuntimeHostAdapter({
    profileRoot: 'C:\\isolated-profile',
    projectionController: controller,
    runtimeFactory: async () => {
      runtimeFactories += 1;
      return createFakeRuntime().runtime;
    },
    ownerControl: {
      getState: async () => ({
        profile: 'coder',
        policy: {
          mode: 'inline',
          revision: 3,
          updatedAt: '2026-07-28T00:00:00.000Z',
        },
        ownerStatus: 'owned',
        owner: null,
      }),
      enableDaemon: async () => {
        daemonEnables += 1;
        throw new Error('Cannot enable Runtime daemon ownership while inline owner is active.');
      },
    },
  });

  await assert.rejects(adapter.reconcileStartupOwnerPolicy(), /inline owner is active/);
  assert.equal(daemonEnables, 1);
  assert.equal(adapter.snapshot().state, 'failed');
  assert.equal(controller.profileSnapshot().connection.state, 'incompatible');
  await assert.rejects(adapter.initialize(), /owner policy reconciliation failed/i);
  assert.equal(runtimeFactories, 0);
  await adapter.close();
});

test('Runtime reconnect keeps the first real Space client version', async () => {
  const versions: string[] = [];
  let factoryCalls = 0;
  const fake = createFakeRuntime();
  const adapter = new RuntimeHostAdapter({
    profileRoot: 'C:\\isolated-profile',
    identityStore: {
      openInstance: async ({ version }: { version: string }) => {
        versions.push(version);
        return testIdentityStore.openInstance({ version });
      },
    },
    runtimeFactory: async () => {
      factoryCalls += 1;
      if (factoryCalls === 1) throw new Error('first connection failed');
      return fake.runtime;
    },
  });

  await assert.rejects(adapter.initialize('0.1.33'), /first connection failed/);
  await adapter.initialize();
  assert.deepEqual(versions, ['0.1.33', '0.1.33']);
  await adapter.close();
});

test('adapter close retries a Runtime whose first close attempt fails', async () => {
  const fake = createFakeRuntime();
  let closeAttempts = 0;
  fake.runtime.close = async () => {
    closeAttempts += 1;
    if (closeAttempts === 1) throw new Error('runtime close failed');
  };
  const adapter = new RuntimeHostAdapter({
    profileRoot: 'C:\\isolated-profile',
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await adapter.initialize();
  await assert.rejects(adapter.close(), /runtime close failed/);
  await adapter.close();
  assert.equal(closeAttempts, 2);
});

test('runtime selection attaches one Coder daemon with stable identity and required contracts', async () => {
  const fake = createFakeRuntime();
  const options: FixtureConnectOptions[] = [];
  const profileRoot = path.resolve('C:\\isolated-profile');
  const adapter = new RuntimeHostAdapter({
    profileRoot,
    runtimeFactory: async (input) => {
      options.push(input);
      return fake.runtime;
    },
    identityStore: {
      openInstance: async () => ({
        clientId: 'space_test',
        instanceId: 'space_instance_stable',
        instanceSecret: 'space_secret_stable_0123456789abcdef',
        name: 'kodax-space',
        title: 'KodaX Space',
        version: '0.1.30',
      }),
    },
  });

  await Promise.all([adapter.initialize('0.1.30'), adapter.initialize('ignored-after-start')]);
  assert.equal(options.length, 1);
  assert.equal(
    options[0] !== undefined && 'profile' in options[0],
    false,
    'One Host serves each KODAX_HOME',
  );
  assert.equal(options[0]?.autoStart, true);
  assert.equal(
    options[0]?.homeDir,
    undefined,
    'default daemon selection must follow KODAX_HOME instead of treating the .kodax root as CLI homeDir',
  );
  assert.equal(options[0]?.daemonLifecycle, 'interactive');
  assert.equal(options[0]?.clientInfo?.version, '0.1.30');
  assert.equal(options[0]?.clientInfo?.instanceId, 'space_instance_stable');
  assert.equal(options[0]?.clientInfo?.instanceSecret, 'space_secret_stable_0123456789abcdef');
  assert.equal(adapter.snapshot().state, 'ready');
  assert.equal(adapter.snapshot().identity?.runtimeId, 'rt_test');
  assert.equal(
    adapter.snapshot().capabilities.find((item) => item.id === 'runtime.runs')?.owner,
    'runtime',
  );
  assert.deepEqual(
    adapter.snapshot().capabilities.find((item) => item.id === 'runtime.sessions'),
    {
      id: 'runtime.sessions',
      support: 'partial',
      owner: 'space-bridge',
      reason:
        'Runtime owns transcript, compact, fork, and rewind; Space retains compatible list, resume, title, and delete projections.',
    },
  );
  assert.equal(
    adapter.snapshot().capabilities.find((item) => item.id === 'runtime.externalAgents')?.owner,
    'runtime',
  );
  assert.equal((await adapter.preflightDaemonStop()).canStop, true);
  assert.equal(
    fake.calls.daemonInspections,
    1,
    'profile refresh must not inspect management state',
  );
});

test('local startup progress reaches IPC without granting Session readiness', async () => {
  const fake = createFakeRuntime();
  const controller = createPendingSdkRuntimeProjection(100);
  const updates: unknown[] = [];
  let report: FixtureConnectOptions['onStartupProgress'];
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    identityStore: testIdentityStore,
    projectionController: controller,
    runtimeFactory: async (options) => {
      report = options.onStartupProgress;
      assert.ok(report);
      for (const progress of [
        { stage: 'checking' },
        { stage: 'upgrading' },
        { stage: 'waiting', reason: 'connected_clients' },
        { stage: 'ready' },
      ] as const) {
        report(progress);
        assert.deepEqual(controller.profileSnapshot().connection.startupProgress, progress);
        assert.equal(controller.profileSnapshot().connection.state, 'connecting');
        assert.equal(controller.profileSnapshot().connection.stale, true);
        assert.equal(adapter.snapshot().state, 'initializing');
      }
      const count = updates.length;
      report({ stage: 'ready' });
      assert.equal(updates.length, count, 'duplicate stages must not trigger another IPC push');
      return fake.runtime;
    },
    push: (channel, payload) => {
      if (channel === 'runtime.connectionChanged') updates.push(payload);
    },
  });
  try {
    await adapter.initialize();
    assert.equal(controller.profileSnapshot().connection.state, 'ready');
    assert.equal(controller.profileSnapshot().connection.startupProgress, undefined);
    const count = updates.length;
    report?.({ stage: 'starting' });
    assert.equal(
      updates.length,
      count,
      'a retired launcher callback cannot change a ready attachment',
    );
  } finally {
    await adapter.close();
  }
});

test('closing Space cancels SDK startup instead of waiting for its readiness deadline', async () => {
  let rejectConnect: ((error: Error) => void) | undefined;
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:/isolated-profile'),
    identityStore: testIdentityStore,
    runtimeFactory: async (options) =>
      new Promise<FixtureRuntime>((_resolve, reject) => {
        rejectConnect = reject;
        options.daemonStartupSignal?.addEventListener(
          'abort',
          () => reject(options.daemonStartupSignal!.reason),
          { once: true },
        );
      }),
  });
  const initializing = adapter.initialize();
  const rejected = assert.rejects(initializing, /Runtime host closed during startup/);
  try {
    await waitForTest(() => rejectConnect !== undefined);
    const closing = adapter.close();
    const outcome = await Promise.race([
      closing.then(() => 'closed'),
      new Promise<string>((resolve) => setTimeout(() => resolve('still-waiting'), 500)),
    ]);
    assert.equal(outcome, 'closed');
    await rejected;
    assert.equal(adapter.snapshot().state, 'closed');
  } finally {
    rejectConnect?.(new Error('Runtime host closed during startup'));
    await Promise.all([rejected, adapter.close()]);
  }
});

test('complete exit cancels pending startup, and cancelling exit permits a fresh attachment', async () => {
  const fake = createFakeRuntime();
  let startupEntered = false;
  let attempts = 0;
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:/isolated-profile'),
    identityStore: testIdentityStore,
    runtimeFactory: async (options) => {
      if (++attempts > 1) return fake.runtime;
      startupEntered = true;
      return new Promise<FixtureRuntime>((_resolve, reject) => {
        options.daemonStartupSignal?.addEventListener(
          'abort',
          () => reject(options.daemonStartupSignal!.reason),
          { once: true },
        );
      });
    },
    runtimeExitSettler: async () => ({ status: 'clean', repairs: [] }),
  });
  const initializing = adapter.initialize();
  const startupResult = initializing.catch((error: unknown) => String(error));
  await waitForTest(() => startupEntered);
  try {
    const resume = adapter.pauseStartupForCompleteExit();
    assert.match(String(await startupResult), /complete exit/);
    await assert.rejects(adapter.initialize(), /complete exit/);
    resume();
    await adapter.initialize();
    assert.equal(adapter.hasReadyRuntime(), true);
    assert.equal(attempts, 2);
    await adapter.stopDaemonForCompleteExit();
    assert.equal(adapter.snapshot().state, 'closed');
  } finally {
    await adapter.close();
    await startupResult;
  }
});

test('closing while client identity opens never starts a late Host', async () => {
  let releaseIdentity:
    | ((identity: Awaited<ReturnType<typeof testIdentityStore.openInstance>>) => void)
    | undefined;
  let factoryCalls = 0;
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:/isolated-profile'),
    identityStore: {
      openInstance: async () =>
        new Promise((resolve) => {
          releaseIdentity = resolve;
        }),
    },
    runtimeFactory: async () => {
      factoryCalls++;
      return createFakeRuntime().runtime;
    },
  });
  const initializing = adapter.initialize();
  const rejected = assert.rejects(initializing, /Runtime host closed during startup/);
  await waitForTest(() => releaseIdentity !== undefined);
  const closing = adapter.close();
  releaseIdentity!(await testIdentityStore.openInstance({ version: 'test' }));
  await Promise.all([rejected, closing]);
  assert.equal(factoryCalls, 0);
  assert.equal(adapter.snapshot().state, 'closed');
});

test('closing during startup clears the pending display and ignores late launcher progress', async () => {
  const fake = createFakeRuntime();
  const controller = createPendingSdkRuntimeProjection(100);
  let release!: () => void;
  let started!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const entered = new Promise<void>((resolve) => {
    started = resolve;
  });
  let report: FixtureConnectOptions['onStartupProgress'];
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    identityStore: testIdentityStore,
    projectionController: controller,
    runtimeFactory: async (options) => {
      report = options.onStartupProgress;
      assert.ok(report);
      report({ stage: 'starting' });
      started();
      await pending;
      return fake.runtime;
    },
  });
  const initializing = adapter.initialize();
  await entered;
  const closing = adapter.close();
  try {
    assert.equal(controller.profileSnapshot().connection.startupProgress, undefined);
    report?.({ stage: 'ready' });
    assert.equal(controller.profileSnapshot().connection.state, 'disconnected');
  } finally {
    release();
    await Promise.all([initializing, closing]);
  }
});

test('failed startup clears progress and fences callbacks from an earlier attempt', async () => {
  const fake = createFakeRuntime();
  const controller = createPendingSdkRuntimeProjection(100);
  let retired: FixtureConnectOptions['onStartupProgress'];
  let attempt = 0;
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    identityStore: testIdentityStore,
    projectionController: controller,
    runtimeFactory: async (options) => {
      assert.ok(options.onStartupProgress);
      if (++attempt === 1) {
        retired = options.onStartupProgress;
        retired({ stage: 'starting' });
        throw new Error('fixture startup failure');
      }
      options.onStartupProgress({ stage: 'connecting' });
      retired?.({ stage: 'waiting', reason: 'host_stopping' });
      assert.deepEqual(controller.profileSnapshot().connection.startupProgress, {
        stage: 'connecting',
      });
      return fake.runtime;
    },
  });
  try {
    await assert.rejects(adapter.initialize(), /fixture startup failure/);
    assert.equal(controller.profileSnapshot().connection.startupProgress, undefined);
    await adapter.initialize();
    assert.equal(adapter.snapshot().state, 'ready');
    await adapter.close();
    retired?.({ stage: 'starting' });
    assert.equal(controller.profileSnapshot().connection.startupProgress, undefined);
  } finally {
    await adapter.close();
  }
});

test('integration health polling projects daemon watcher changes without reconnecting Coder', async () => {
  const fake = createFakeRuntime();
  const controller = new RuntimeProjectionController(
    createPendingSdkRuntimeProjection(100).profileSnapshot(),
  );
  const connectionStates: string[] = [];
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
    projectionController: controller,
    integrationHealthPollMs: 5,
    push: (channel, payload) => {
      if (channel === 'runtime.connectionChanged') {
        connectionStates.push(
          (payload as { integrations?: { state?: string } }).integrations?.state ?? 'missing',
        );
      }
    },
  });

  await adapter.initialize();
  await waitForTest(
    () => controller.profileSnapshot().connection.integrations?.state === 'healthy',
  );
  fake.setIntegrationHealth({
    state: 'degraded',
    domains: [
      {
        domain: 'mcp',
        path: 'C:\\Users\\test\\.kodax\\integrations\\mcp.json',
        source: 'user',
        watching: true,
        diagnostic: {
          code: 'invalid-config',
          message: 'Expected a JSON object.',
          time: '2026-07-29T01:02:03.000Z',
        },
      },
      {
        domain: 'a2a',
        path: 'C:\\Users\\test\\.kodax\\integrations\\a2a.json',
        source: 'default',
        watching: true,
      },
      {
        domain: 'extensions',
        path: 'C:\\Users\\test\\.kodax\\integrations\\extensions.json',
        source: 'default',
        watching: true,
      },
    ],
  });

  await waitForTest(
    () => controller.profileSnapshot().connection.integrations?.state === 'degraded',
  );
  assert.equal(adapter.snapshot().state, 'ready');
  assert.equal(
    controller.profileSnapshot().connection.integrations?.domains[0]?.diagnostic?.message,
    'Expected a JSON object.',
  );

  fake.setIntegrationHealth({
    state: 'healthy',
    domains: [
      {
        domain: 'mcp',
        path: 'C:\\Users\\test\\.kodax\\integrations\\mcp.json',
        source: 'user',
        watching: true,
        lastReloadAt: '2026-07-29T01:02:04.000Z',
      },
      {
        domain: 'a2a',
        path: 'C:\\Users\\test\\.kodax\\integrations\\a2a.json',
        source: 'default',
        watching: true,
      },
      {
        domain: 'extensions',
        path: 'C:\\Users\\test\\.kodax\\integrations\\extensions.json',
        source: 'default',
        watching: true,
      },
    ],
  });
  await waitForTest(
    () => controller.profileSnapshot().connection.integrations?.state === 'healthy',
  );

  assert.deepEqual(connectionStates.slice(-2), ['degraded', 'healthy']);
  assert.equal(adapter.snapshot().state, 'ready');
  await adapter.close();
});

test('a stuck integration inspection from a retired Runtime does not block the replacement', async () => {
  const retired = createFakeRuntime();
  const replacement = createFakeRuntime();
  retired.runtime.daemon.integrations = () => {
    retired.calls.integrationReads += 1;
    return new Promise<RuntimeIntegrationHealth>(() => undefined);
  };
  replacement.setIntegrationHealth({
    state: 'degraded',
    domains: [
      {
        domain: 'mcp',
        path: 'C:\\Users\\test\\.kodax\\integrations\\mcp.json',
        source: 'user',
        watching: true,
        diagnostic: {
          code: 'watcher-degraded',
          message: 'replacement Runtime health',
          time: '2026-08-05T01:02:03.000Z',
        },
      },
    ],
  });
  const controller = new RuntimeProjectionController(
    createPendingSdkRuntimeProjection(100).profileSnapshot(),
  );
  let runtimeFactoryCalls = 0;
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () =>
      runtimeFactoryCalls++ === 0 ? retired.runtime : replacement.runtime,
    identityStore: testIdentityStore,
    projectionController: controller,
    integrationHealthPollMs: 5,
  });

  await adapter.initialize();
  await waitForTest(() => retired.calls.integrationReads === 1);
  retired.disconnect(true);
  await waitForTest(() => adapter.snapshot().state === 'uninitialized');
  await adapter.initialize();

  await waitForTest(
    () =>
      replacement.calls.integrationReads > 0 &&
      controller.profileSnapshot().connection.integrations?.state === 'degraded',
  );
  assert.equal(
    controller.profileSnapshot().connection.integrations?.domains[0]?.diagnostic?.message,
    'replacement Runtime health',
  );
  await adapter.close();
});

test('integration health polling backs off after a slow host.get and recovers after a fast one', async (t) => {
  const fake = createFakeRuntime();
  let reads = 0;
  const host = createFakeHostClient({
    'host.get': () => {
      if (++reads === 1) t.mock.timers.tick(5_000);
      return {
        host: { id: 'rt_test', version: '0.8.0', startedAt: Date.now() },
        integrations: { state: 'healthy', domains: [] },
      };
    },
  });
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    hostClientFactory: host.factory,
    identityStore: testIdentityStore,
    integrationHealthPollMs: 2_000,
  });
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  try {
    await adapter.initialize();
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(reads, 1);
    t.mock.timers.tick(2_000);
    assert.equal(reads, 1, 'a slow scan must not restart after two seconds');
    t.mock.timers.tick(58_000);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(reads, 2);
    t.mock.timers.tick(2_000);
    assert.equal(reads, 3);
  } finally {
    t.mock.timers.reset();
    await adapter.close();
  }
});

test('integration health polling uses v2 host.get, never the management preflight', async () => {
  const fake = createFakeRuntime();
  const host = createFakeHostClient({
    'host.get': () => ({
      host: { id: 'rt_test', version: '0.7.97-rc.7', startedAt: Date.now() },
      integrations: { state: 'degraded', domains: [] },
    }),
  });
  const controller = new RuntimeProjectionController(
    createPendingSdkRuntimeProjection(100).profileSnapshot(),
  );
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    hostClientFactory: host.factory,
    identityStore: testIdentityStore,
    projectionController: controller,
    integrationHealthPollMs: 5,
  });

  await adapter.initialize();
  await waitForTest(() => host.calls.filter(({ method }) => method === 'host.get').length >= 3);

  assert.equal(controller.profileSnapshot().connection.integrations?.state, 'degraded');
  assert.equal(fake.calls.daemonInspections, 0);
  assert.equal((await adapter.readIntegrationHealth())?.state, 'degraded');
  assert.ok(host.calls.every(({ method }) => method === 'host.get'));
  assert.equal(fake.calls.daemonInspections, 0);
  await adapter.close();
});

test('runtime custom provider catalog methods proxy through the v2 Host', async () => {
  const fake = createFakeRuntime();
  const providers = new Map<string, Record<string, unknown>>();
  const host = createFakeHostClient({
    'provider.custom.list': () => ({ items: [...providers.values()] }),
    'provider.custom.upsert': (params) => {
      const { provider } = params as { provider: Record<string, unknown> };
      providers.set(String(provider.name), provider);
      return { provider };
    },
    'provider.custom.remove': (params) => {
      providers.delete((params as { name: string }).name);
      return {};
    },
  });
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    hostClientFactory: host.factory,
    identityStore: testIdentityStore,
  });
  await adapter.initialize();

  await adapter.upsertRuntimeCustomProvider({
    name: 'custom_0123456789abcdef',
    protocol: 'openai',
    baseUrl: 'http://127.0.0.1:11434/v1',
    apiKeyEnv: 'OLLAMA_API_KEY',
    model: 'ornith:35b',
    contextWindow: 131_072,
  });

  assert.equal(providers.get('custom_0123456789abcdef')?.contextWindow, 131_072);
  assert.equal((await adapter.listRuntimeCustomProviders())[0]?.name, 'custom_0123456789abcdef');
  assert.equal(await adapter.deleteRuntimeCustomProvider('custom_0123456789abcdef'), true);
  assert.equal(await adapter.deleteRuntimeCustomProvider('custom_0123456789abcdef'), false);
  assert.deepEqual(await adapter.listRuntimeCustomProviders(), []);
  assert.equal(host.calls.filter(({ method }) => method === 'provider.custom.remove').length, 2);
  await adapter.close();
});

function createV2Adapter(
  fake: ReturnType<typeof createFakeRuntime>,
  factory?: () => Promise<KodaXHostClient<'local'>>,
) {
  return new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    ...(factory === undefined ? {} : { hostClientFactory: factory }),
    identityStore: testIdentityStore,
  });
}

test('runtime commands are the v2 list, including file prompt commands, and resolve aliases', async () => {
  const fake = createFakeRuntime();
  const host = createFakeHostClient({
    'command.list': () => ({
      items: [
        { name: 'review', aliases: ['rv'], source: 'prompt' },
        { name: 'deploy', source: 'extension' },
        { name: 'migration-probe', source: 'extension', location: 'project' },
      ],
    }),
  });
  const adapter = createV2Adapter(fake, host.factory);
  await adapter.initialize();

  const commands = await adapter.listRuntimeCommands('C:\\repo');
  assert.deepEqual(
    commands.map((command) => command.name),
    ['review', 'deploy', 'migration-probe'],
  );
  assert.deepEqual(host.calls[0], { method: 'command.list', params: { projectRoot: 'C:\\repo' } });
  const review = await adapter.resolveRuntimeCommandInfo('RV', 'C:\\repo');
  assert.equal(review?.name, 'review');
  assert.equal(await adapter.resolveRuntimeCommandInfo('missing', 'C:\\repo'), null);
  await adapter.close();
});

test('session statistics and execution facts come from the v2 Host in the Space shape', async () => {
  const fake = createFakeRuntime();
  const host = createFakeHostClient({
    'stats.get': () => ({
      stats: {
        revision: 3,
        coverage: 'complete',
        issues: [],
        usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 },
        requestCount: 1,
        requestsWithoutUsage: 0,
        physicalRequestCount: 1,
        operationCount: 0,
        contexts: [],
      },
    }),
    'stats.requests': () => ({
      revision: 4,
      nextCursor: 'older',
      items: [
        {
          id: 'req_1',
          logicalId: 'req_1',
          provider: 'openai',
          purpose: 'primary',
          attempt: 1,
          fallback: false,
          boundary: 'physical_attempt',
          dispatch: 'dispatched',
          state: 'succeeded',
          startedAt: Date.UTC(2026, 0, 2),
          target: { kind: 'run', runId: 'run_1' },
          revision: 1,
        },
      ],
    }),
  });
  const adapter = createV2Adapter(fake, host.factory);
  await adapter.initialize();

  const statistics = await adapter.readSessionStatistics('s_1');
  assert.equal(statistics.runtimeId, 'rt_test');
  assert.equal(statistics.sessionId, 's_1');
  assert.equal(statistics.usage.cacheReadTokens, 0);
  const page = await adapter.readSessionExecutionFacts({
    sessionId: 's_1',
    kind: 'requests',
    limit: 10,
  });
  assert.equal(page.nextCursor, 'older');
  assert.equal(page.runtimeId, 'rt_test');
  const [request] = page.items;
  assert.ok(request && 'requestId' in request);
  assert.equal(request.requestId, 'req_1');
  assert.deepEqual(host.calls[1], {
    method: 'stats.requests',
    params: { sessionId: 's_1', limit: 10 },
  });
  await adapter.close();
});

test('a new token reading in the view republishes the Session statistics once', async () => {
  const sessionId = 's_tokens';
  const fake = createFakeRuntime();
  fake.sessions.add(sessionId);
  let reads = 0;
  const host = createFakeHostClient({
    'stats.get': () => {
      reads += 1;
      return {
        stats: {
          revision: reads,
          coverage: 'complete',
          issues: [],
          usage: { inputTokens: reads, outputTokens: 0, totalTokens: reads },
          requestCount: reads,
          requestsWithoutUsage: 0,
          physicalRequestCount: reads,
          operationCount: 0,
          contexts: [],
        },
      };
    },
  });
  const pushed: unknown[] = [];
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    hostClientFactory: host.factory,
    identityStore: testIdentityStore,
    push: (channel, value) => {
      if (channel === 'session.statisticsChanged') pushed.push(value);
    },
  });
  try {
    await adapter.readSessionLiveSnapshot(sessionId, true);
    const counted = (context: { tokenCount: number }) =>
      host.publishView(sessionId, {
        activity: { runId: 'run_1', context: { ...context, tokenSource: 'api', scope: 'parent' } },
      });
    counted({ tokenCount: 1200 });
    await waitForTest(() => pushed.length === 2);
    counted({ tokenCount: 1200 });
    host.publishView(sessionId, {
      activity: {
        runId: 'run_1',
        context: { tokenCount: 1200, tokenSource: 'api', scope: 'parent' },
        iteration: { current: 2, maximum: 9 },
      },
    });
    counted({ tokenCount: 1500 });
    await waitForTest(() => pushed.length === 3);
    assert.equal(reads, 3);
  } finally {
    await adapter.close();
  }
});

test('an unreachable MCP server fails its own tool read instead of reading as empty', async () => {
  const fake = createFakeRuntime();
  const host = createFakeHostClient({
    'mcp.tool.list': () => ({ items: [{ server: 'files', error: 'spawn failed' }] }),
    'mcp.tool.refresh': () => ({ items: [{ server: 'files', tools: [] }] }),
  });
  const adapter = createV2Adapter(fake, host.factory);
  await adapter.initialize();

  await assert.rejects(adapter.listRuntimeMcpTools('files'), /spawn failed/);
  assert.deepEqual(await adapter.listRuntimeMcpTools('files', true), {
    serverId: 'files',
    tools: [],
  });
  assert.equal(host.calls[1]?.method, 'mcp.tool.refresh');
  await adapter.close();
});

test('Session commands reach the v2 Host with fresh request ids and the read settings revision', async () => {
  const fake = createFakeRuntime();
  const session = (id: string) => ({
    session: { id, workspaceRoot: 'C:\\repo', surface: 'space-desktop', tag: 'code' },
  });
  const settings = (revision: string) => ({ settings: {}, revision, workModeLocked: false });
  const goal = { objective: 'Ship it', status: 'active', tokensUsed: 0 };
  const updatedGoal = {
    objective: 'Ship v0.8',
    status: 'paused',
    tokenBudget: null,
    tokensUsed: 0,
  };
  const host = createFakeHostClient({
    'session.get': (params) => ({ ...session((params as { sessionId: string }).sessionId) }),
    'session.create': () => session('s_v2'),
    'session.settings.get': () => settings('7'),
    'session.settings.update': () => settings('8'),
    'session.goal.create': () => ({ goal }),
    'session.goal.update': () => ({ goal: updatedGoal }),
    'session.goal.resume': () => ({ goal: { ...updatedGoal, status: 'active', tokenBudget: 100 } }),
    'session.goal.get': () => ({}),
    'session.goal.clear': () => ({}),
    'session.recover': () => session('s_v2_recovered'),
    'session.delete': () => ({}),
  });
  const adapter = createV2Adapter(fake, host.factory);
  await adapter.initialize();
  try {
    const sessionId = await adapter.createSession(
      { projectRoot: 'C:\\repo', surface: 'code', ephemeral: false },
      'agent',
    );
    assert.equal(sessionId, 's_v2');
    assert.deepEqual(
      await adapter.sessionGoal(sessionId, { action: 'create', objective: 'Ship it' }),
      goal,
    );
    assert.deepEqual(
      await adapter.sessionGoal(sessionId, {
        action: 'update',
        objective: 'Ship v0.8',
        tokenBudget: null,
      }),
      updatedGoal,
    );
    const resumed = await adapter.sessionGoal(sessionId, { action: 'resume', tokenBudget: 100 });
    assert.equal(resumed?.status, 'active');
    assert.equal(await adapter.sessionGoal(sessionId, { action: 'read' }), null);
    assert.equal(await adapter.sessionGoal(sessionId, { action: 'clear' }), null);
    assert.equal((await adapter.recoverSession(sessionId)).id, 's_v2_recovered');
    assert.equal(await adapter.deleteSession(sessionId), 'deleted');

    const call = (method: string) => host.calls.find((item) => item.method === method)?.params;
    assert.deepEqual(call('session.goal.update'), {
      requestId: (call('session.goal.update') as { requestId: string }).requestId,
      sessionId,
      objective: 'Ship v0.8',
      tokenBudget: null,
    });
    assert.deepEqual(call('session.goal.resume'), {
      requestId: (call('session.goal.resume') as { requestId: string }).requestId,
      sessionId,
      tokenBudget: 100,
    });
    assert.deepEqual(call('session.settings.update'), {
      requestId: (call('session.settings.update') as { requestId: string }).requestId,
      sessionId: 's_v2',
      patch: { workMode: 'agent' },
      ifRevision: '7',
    });
    const commands = host.calls.filter(({ method }) =>
      /^session\.(create|settings\.update|goal\.(create|update|resume|clear)|recover|delete)$/.test(
        method,
      ),
    );
    const requestIds = commands.map(({ params }) => (params as { requestId: string }).requestId);
    assert.equal(commands.length, 8);
    assert.ok(requestIds.every((id) => /^[A-Za-z0-9_-]{1,128}$/.test(id)));
    assert.equal(new Set(requestIds).size, requestIds.length);
    assert.equal(fake.calls.created.length, 0, 'no v1 Session command remains on these paths');
  } finally {
    await adapter.close();
  }
});

test('a v2 Session read that names another Session is an identity conflict', async () => {
  const fake = createFakeRuntime();
  const answer = { id: 'another', workspaceRoot: 'C:\\repo', surface: 'space-desktop' };
  const host = createFakeHostClient({ 'session.get': () => ({ session: answer, phase: 'idle' }) });
  const adapter = createV2Adapter(fake, host.factory);
  await adapter.initialize();
  try {
    await assert.rejects(adapter.recoverSession('s_asked'), /Runtime returned Session another/);
    assert.equal(host.calls.filter(({ method }) => method === 'session.recover').length, 0);
  } finally {
    await adapter.close();
  }
});

test('a late Runtime-ready observer receives the current authoritative generation once', async () => {
  const fake = createFakeRuntime();
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  await adapter.initialize();

  const revisions: number[] = [];
  adapter.subscribeRuntimeReady((revision) => {
    revisions.push(revision);
  });
  await Promise.resolve();

  assert.deepEqual(revisions, [1]);
  await adapter.close();
});

test('Runtime disconnect during startup warm-up cannot publish a false ready generation', async () => {
  const fake = createFakeRuntime();
  const status = fake.runtime.status;
  const snapshot = status.snapshot.bind(status);
  let signalSnapshotStarted!: () => void;
  const snapshotStarted = new Promise<void>((resolve) => {
    signalSnapshotStarted = resolve;
  });
  let releaseSnapshot!: () => void;
  const snapshotRelease = new Promise<void>((resolve) => {
    releaseSnapshot = resolve;
  });
  status.snapshot = async () => {
    const result = await snapshot();
    signalSnapshotStarted();
    await snapshotRelease;
    return result;
  };
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  const revisions: number[] = [];
  adapter.subscribeRuntimeReady((revision) => {
    revisions.push(revision);
  });

  const initialization = adapter.initialize();
  await snapshotStarted;
  assert.equal(adapter.snapshot().state, 'ready');
  fake.disconnect(false);
  releaseSnapshot();

  await assert.rejects(initialization, /authority changed/i);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(revisions, []);
  assert.equal(adapter.hasReadyRuntime(), false);
  assert.equal(adapter.snapshot().state, 'failed');
  await adapter.close();
});

test('Runtime reconnect warm-up cannot self-await while restoring desired observations', async () => {
  const first = createFakeRuntime();
  const second = createFakeRuntime();
  const third = createFakeRuntime();
  const sessionId = 's_reconnect_observation';
  for (const fake of [first, second, third]) {
    fake.sessions.add(sessionId);
    fake.settings.set(sessionId, { revision: 0, value: {} });
  }

  const secondStatus = second.runtime.status;
  const snapshot = secondStatus.snapshot.bind(secondStatus);
  let signalSnapshotStarted!: () => void;
  const snapshotStarted = new Promise<void>((resolve) => {
    signalSnapshotStarted = resolve;
  });
  let releaseSnapshot!: () => void;
  const snapshotRelease = new Promise<void>((resolve) => {
    releaseSnapshot = resolve;
  });
  secondStatus.snapshot = async () => {
    const result = await snapshot();
    signalSnapshotStarted();
    await snapshotRelease;
    return result;
  };

  let factoryCalls = 0;
  const runtimes = [first.runtime, second.runtime, third.runtime];
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => {
      const runtime = runtimes[factoryCalls];
      factoryCalls += 1;
      if (!runtime) throw new Error('unexpected Runtime reconnect attempt');
      return runtime;
    },
    identityStore: testIdentityStore,
  });

  await adapter.initialize();
  await adapter.ensureObserved(sessionId);
  first.disconnect();
  await waitForTest(() => adapter.snapshot().state === 'uninitialized');

  const reconnect = adapter.initialize();
  await snapshotStarted;
  assert.equal(adapter.snapshot().state, 'ready');
  second.disconnect();
  releaseSnapshot();

  let reconnectTimeout: NodeJS.Timeout | undefined;
  const reconnectOutcome = await Promise.race([
    reconnect.then(
      () => ({ kind: 'resolved' as const }),
      (error: unknown) => ({ kind: 'rejected' as const, error }),
    ),
    new Promise<{ kind: 'timed-out' }>((resolve) => {
      reconnectTimeout = setTimeout(() => resolve({ kind: 'timed-out' }), 1_000);
    }),
  ]).finally(() => {
    if (reconnectTimeout) clearTimeout(reconnectTimeout);
  });
  assert.notEqual(reconnectOutcome.kind, 'timed-out');
  assert.equal(reconnectOutcome.kind, 'rejected');
  if (reconnectOutcome.kind === 'rejected') {
    assert.match(String(reconnectOutcome.error), /authority changed/i);
  }

  await adapter.initialize();
  assert.equal(adapter.hasReadyRuntime(), true);
  assert.equal(factoryCalls, 3);
  await waitForTest(() => third.calls.observationCloses >= 1);
  await adapter.close();
});

test('reconnect publishes core readiness before restoring a gated desired observation', async () => {
  const first = createFakeRuntime();
  const second = createFakeRuntime();
  const observedSessionId = 's_reconnect_background_observation';
  const historySessionId = 's_reconnect_history';
  for (const fake of [first, second]) {
    fake.sessions.add(observedSessionId);
    fake.sessions.add(historySessionId);
  }
  const originalObserve = second.runtime.sessions.observeView.bind(second.runtime.sessions);
  let signalObserveStarted!: () => void;
  const observeStarted = new Promise<void>((resolve) => {
    signalObserveStarted = resolve;
  });
  let releaseObserve!: () => void;
  const observeRelease = new Promise<void>((resolve) => {
    releaseObserve = resolve;
  });
  second.runtime.sessions.observeView = async (...args) => {
    if (args[0] === observedSessionId) {
      signalObserveStarted();
      await observeRelease;
    }
    return originalObserve(...args);
  };
  let factoryCalls = 0;
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => (factoryCalls++ === 0 ? first.runtime : second.runtime),
    identityStore: testIdentityStore,
  });

  await adapter.initialize();
  await adapter.ensureObserved(observedSessionId);
  first.disconnect();
  await waitForTest(() => adapter.snapshot().state === 'uninitialized');
  await adapter.initialize();
  await observeStarted;
  try {
    const history = await Promise.race([
      adapter.readProductHistory(historySessionId),
      new Promise<never>((_resolve, reject) => {
        setTimeout(() => reject(new Error('history waited for desired observation restore')), 250);
      }),
    ]);
    assert.equal(history.outcome, 'ready');
  } finally {
    releaseObserve();
    await waitForTest(() => second.calls.observationCloses >= 1);
    await adapter.close();
  }
});

test('foreground live snapshot overtakes desired observations not yet restoring after reconnect', async () => {
  const first = createFakeRuntime();
  const second = createFakeRuntime();
  const backgroundSessionIds = [
    's_reconnect_background_one',
    's_reconnect_background_two',
    's_reconnect_background_three',
  ];
  const foregroundSessionId = 's_reconnect_foreground';
  for (const fake of [first, second]) {
    for (const sessionId of [...backgroundSessionIds, foregroundSessionId]) {
      fake.sessions.add(sessionId);
    }
  }

  const originalObserve = second.runtime.sessions.observeView.bind(second.runtime.sessions);
  const started: string[] = [];
  let activeObservations = 0;
  let maxActiveObservations = 0;
  let signalHeadStarted!: () => void;
  const headStarted = new Promise<void>((resolve) => {
    signalHeadStarted = resolve;
  });
  let releaseHead!: () => void;
  const headGate = new Promise<void>((resolve) => {
    releaseHead = resolve;
  });
  let releaseTail!: () => void;
  const tailGate = new Promise<void>((resolve) => {
    releaseTail = resolve;
  });
  second.runtime.sessions.observeView = async (...args: Parameters<typeof originalObserve>) => {
    const sessionId = args[0];
    started.push(sessionId);
    activeObservations += 1;
    maxActiveObservations = Math.max(maxActiveObservations, activeObservations);
    try {
      if (sessionId === backgroundSessionIds[0]) {
        signalHeadStarted();
        await headGate;
      } else if (backgroundSessionIds.slice(1).includes(sessionId)) {
        await tailGate;
      }
      return await originalObserve(...args);
    } finally {
      activeObservations -= 1;
    }
  };

  let factoryCalls = 0;
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => (factoryCalls++ === 0 ? first.runtime : second.runtime),
    identityStore: testIdentityStore,
  });

  await adapter.initialize();
  for (const sessionId of [...backgroundSessionIds, foregroundSessionId]) {
    await adapter.ensureObserved(sessionId);
  }
  first.disconnect();
  await waitForTest(() => adapter.snapshot().state === 'uninitialized');
  await adapter.initialize();
  await headStarted;

  const foreground = adapter.readSessionLiveSnapshot(foregroundSessionId);
  await new Promise<void>((resolve) => setTimeout(resolve, 25));
  releaseHead();
  try {
    const snapshot = await Promise.race([
      foreground,
      new Promise<never>((_resolve, reject) => {
        setTimeout(() => reject(new Error('foreground live snapshot waited behind recovery')), 250);
      }),
    ]);
    assert.equal(snapshot.sessionId, foregroundSessionId);
    assert.deepEqual(started.slice(0, 2), [backgroundSessionIds[0], foregroundSessionId]);
    assert.equal(maxActiveObservations, 1);
  } finally {
    releaseTail();
    await waitForTest(() => started.length >= backgroundSessionIds.length + 1);
    assert.equal(
      started.filter((sessionId) => sessionId === foregroundSessionId).length,
      1,
      'the background pump must skip a desired Session already restored in the foreground',
    );
    await adapter.close();
  }
});

test('background profile refresh bursts coalesce to one in-flight and one trailing read', async () => {
  const fake = createFakeRuntime();
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  await adapter.initialize();

  const originalSnapshot = fake.runtime.status.snapshot.bind(fake.runtime.status);
  let reads = 0;
  let signalFirstStarted!: () => void;
  const firstStarted = new Promise<void>((resolve) => {
    signalFirstStarted = resolve;
  });
  let releaseFirst!: () => void;
  const firstGate = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  fake.runtime.status.snapshot = async () => {
    reads += 1;
    if (reads === 1) {
      signalFirstStarted();
      await firstGate;
    }
    return originalSnapshot();
  };
  const schedule = (
    adapter as unknown as { scheduleProfileRefresh(cursor: number): void }
  ).scheduleProfileRefresh.bind(adapter);

  schedule(1);
  await firstStarted;
  for (let cursor = 2; cursor <= 20; cursor += 1) schedule(cursor);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(reads, 1);

  releaseFirst();
  await waitForTest(() => reads >= 2);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(reads, 2);
  await adapter.close();
});

test('background profile refresh retains a trailing request when the in-flight read fails', async () => {
  const fake = createFakeRuntime();
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  await adapter.initialize();

  const originalSnapshot = fake.runtime.status.snapshot.bind(fake.runtime.status);
  let reads = 0;
  let signalFirstStarted!: () => void;
  const firstStarted = new Promise<void>((resolve) => {
    signalFirstStarted = resolve;
  });
  let releaseFirst!: () => void;
  const firstGate = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  fake.runtime.status.snapshot = async () => {
    reads += 1;
    if (reads === 1) {
      signalFirstStarted();
      await firstGate;
      throw new Error('first background profile read failed');
    }
    return originalSnapshot();
  };
  const schedule = (
    adapter as unknown as { scheduleProfileRefresh(cursor: number): void }
  ).scheduleProfileRefresh.bind(adapter);

  schedule(1);
  await firstStarted;
  schedule(2);
  releaseFirst();
  await waitForTest(() => reads >= 2);
  assert.equal(reads, 2);
  await adapter.close();
});

test('same-runtime-id reconnect restores an active live projection', async () => {
  const first = createFakeRuntime('rt_stable_reconnect');
  const second = createFakeRuntime('rt_stable_reconnect');
  const sessionId = 's_stable_reconnect';
  first.sessions.add(sessionId);
  second.sessions.add(sessionId);
  second.publishView(sessionId, {
    runs: [{ runId: 'run_stable_reconnect', phase: 'running', provider: 'anthropic' }],
  });
  const controller = new RuntimeProjectionController(
    createPendingSdkRuntimeProjection(100).profileSnapshot(),
  );
  let factoryCalls = 0;
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => (factoryCalls++ === 0 ? first.runtime : second.runtime),
    identityStore: testIdentityStore,
    projectionController: controller,
  });

  await adapter.initialize();
  await adapter.ensureObserved(sessionId);
  first.disconnect();
  await waitForTest(() => adapter.snapshot().state === 'uninitialized');
  await adapter.initialize();
  await waitForTest(() => {
    try {
      return controller.sessionLiveSnapshot(sessionId).activeRun?.runId === 'run_stable_reconnect';
    } catch {
      return false;
    }
  });
  assert.equal(controller.sessionLiveSnapshot(sessionId).cursor.runtimeId, 'rt_stable_reconnect');
  await adapter.close();
});

test('a stale missing Session result cannot cancel the replacement Runtime restore', async () => {
  const first = createFakeRuntime('rt_stale_missing_first');
  const retired = createFakeRuntime('rt_stale_missing_retired');
  const replacement = createFakeRuntime('rt_stale_missing_replacement');
  const sessionId = 's_stale_missing_restore';
  first.sessions.add(sessionId);
  replacement.sessions.add(sessionId);

  const retiredObserve = retired.runtime.sessions.observeView.bind(retired.runtime.sessions);
  let signalRetiredStarted!: () => void;
  const retiredStarted = new Promise<void>((resolve) => {
    signalRetiredStarted = resolve;
  });
  let releaseRetired!: () => void;
  const retiredRelease = new Promise<void>((resolve) => {
    releaseRetired = resolve;
  });
  retired.runtime.sessions.observeView = async (...args) => {
    if (args[0] === sessionId) {
      signalRetiredStarted();
      await retiredRelease;
    }
    return retiredObserve(...args);
  };

  const replacementObserve = replacement.runtime.sessions.observeView.bind(
    replacement.runtime.sessions,
  );
  let signalReplacementStarted!: () => void;
  const replacementStarted = new Promise<void>((resolve) => {
    signalReplacementStarted = resolve;
  });
  let releaseReplacement!: () => void;
  const replacementRelease = new Promise<void>((resolve) => {
    releaseReplacement = resolve;
  });
  replacement.publishView(sessionId, {
    runs: [{ runId: 'run_stale_missing_replacement', phase: 'running', provider: 'anthropic' }],
  });
  replacement.runtime.sessions.observeView = async (...args) => {
    if (args[0] === sessionId) {
      signalReplacementStarted();
      await replacementRelease;
    }
    return replacementObserve(...args);
  };

  let factoryCalls = 0;
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => {
      factoryCalls += 1;
      if (factoryCalls === 1) return first.runtime;
      if (factoryCalls === 2) return retired.runtime;
      return replacement.runtime;
    },
    identityStore: testIdentityStore,
  });

  await adapter.initialize();
  await adapter.ensureObserved(sessionId);
  first.disconnect();
  await waitForTest(() => adapter.snapshot().state === 'uninitialized');
  await adapter.initialize();
  await retiredStarted;

  retired.disconnect();
  await waitForTest(() => adapter.snapshot().state === 'uninitialized');
  await adapter.initialize();
  await replacementStarted;
  releaseRetired();
  await new Promise<void>((resolve) => setImmediate(resolve));
  releaseReplacement();

  const observations = (
    adapter as unknown as {
      observations: Map<string, unknown>;
    }
  ).observations;
  await waitForTest(() => observations.has(sessionId));
  await adapter.close();
});

test('shared Host conflicts recover the selected product view automatically after the owner becomes idle', async () => {
  const fake = createFakeRuntime();
  const sessionId = 's_shared_host_history';
  fake.sessions.add(sessionId);
  fake.runtime.sessions.observeView = async (_id, listener) => {
    listener({
      session: { id: sessionId, title: 'Saved history' },
      items: [
        { id: 'saved-user', type: 'user', text: 'saved question' },
        { id: 'saved-assistant', type: 'assistant', text: 'saved answer' },
      ],
      queue: [],
      interactions: [],
      runs: [],
      settings: {},
    });
    return { close() {} };
  };
  let attempts = 0;
  const controller = createPendingSdkRuntimeProjection();
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:/isolated-profile'),
    projectionController: controller,
    identityStore: testIdentityStore,
    runtimeFactory: async (options) => {
      attempts++;
      assert.equal(
        options.autoStart,
        true,
        'recovery must allow the SDK to replace a verified idle Host',
      );
      if (attempts === 1)
        throw Object.assign(new Error('Shared Host has active work'), {
          code: 'daemon_capability_upgrade_required',
          capability: 'daemonOrphanExit',
          retryable: true,
          preflight: { canStop: false, blockers: ['active_runs'] },
        });
      return fake.runtime;
    },
  });
  try {
    await assert.rejects(adapter.initialize(), /Shared Host has active work/);
    assert.equal(controller.profileSnapshot().connection.state, 'reconnecting');
    await waitForTest(() => adapter.hasReadyRuntime(), 2_500);
    const view = await adapter.readSessionProductView(sessionId);
    assert.deepEqual(
      view.items.map((item) => item.text),
      ['saved question', 'saved answer'],
    );
    assert.equal(attempts, 2);
  } finally {
    await adapter.close();
  }
});

test('a missing Host after transport loss recovers through SDK startup without another user action', async () => {
  const first = createFakeRuntime('rt_before_exit');
  const second = createFakeRuntime('rt_after_exit');
  const attempts: boolean[] = [];
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:/isolated-profile'),
    identityStore: testIdentityStore,
    runtimeFactory: async (options) => {
      attempts.push(options.autoStart === true);
      if (attempts.length === 1) return first.runtime;
      if (!options.autoStart) {
        throw Object.assign(new Error('The Host endpoint no longer exists'), { code: 'ENOENT' });
      }
      return second.runtime;
    },
  });
  try {
    await adapter.initialize();
    first.disconnect();
    await waitForTest(() => adapter.snapshot().identity?.runtimeId === 'rt_after_exit', 4_000);
    assert.deepEqual(attempts, [true, false, true]);
  } finally {
    await adapter.close();
  }
});

test('closing during a pending reconnect cannot republish recovery after the Host is closed', async () => {
  const first = createFakeRuntime();
  const controller = createPendingSdkRuntimeProjection();
  let rejectConnect: ((error: Error) => void) | undefined;
  let attempts = 0;
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:/isolated-profile'),
    projectionController: controller,
    identityStore: testIdentityStore,
    runtimeFactory: async (options) => {
      if (++attempts === 1) return first.runtime;
      await options.onStartupProgress?.({ stage: 'connecting' });
      return new Promise<FixtureRuntime>((_resolve, reject) => {
        rejectConnect = reject;
      });
    },
  });
  try {
    await adapter.initialize();
    first.disconnect();
    await waitForTest(() => rejectConnect !== undefined, 2_500);
    const closing = adapter.close();
    rejectConnect!(
      Object.assign(new Error('Host endpoint disappeared during close'), { code: 'ENOENT' }),
    );
    await closing;
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(adapter.snapshot().state, 'closed');
    assert.equal(controller.profileSnapshot().connection.state, 'disconnected');
    assert.equal(attempts, 2);
  } finally {
    rejectConnect?.(new Error('fixture cleanup'));
    await adapter.close();
  }
});

test('transport recovery stops retrying when the SDK reports a permanent incompatibility', async () => {
  const first = createFakeRuntime();
  const controller = createPendingSdkRuntimeProjection();
  let attempts = 0;
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:/isolated-profile'),
    projectionController: controller,
    identityStore: testIdentityStore,
    runtimeFactory: async () => {
      if (++attempts === 1) return first.runtime;
      throw Object.assign(new Error('A newer Host requires a compatible installation'), {
        code: 'daemon_capability_upgrade_required',
        retryable: false,
      });
    },
  });
  try {
    await adapter.initialize();
    first.disconnect();
    await waitForTest(() => attempts === 2, 2_500);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(controller.profileSnapshot().connection.state, 'incompatible');
    await new Promise<void>((resolve) => setTimeout(resolve, 2_200));
    assert.equal(attempts, 2, 'permanent errors must not create an endless reconnect loop');
  } finally {
    await adapter.close();
  }
});

test('a shared Host reconnects passively and settles exit without a Host profile (ADR-075)', async () => {
  const first = createFakeRuntime('rt_shared_default_first');
  const second = createFakeRuntime('rt_shared_default_second');
  Object.assign(first.runtime.identity, { profile: 'default' });
  Object.assign(second.runtime.identity, { profile: 'default' });
  let attempts = 0;
  let exitInput: import('../kodax/runtime-host-adapter.js').RuntimeExitSettlementInput | undefined;
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:/isolated-profile'),
    identityStore: testIdentityStore,
    runtimeFactory: async (options) => {
      if (++attempts === 1) return first.runtime;
      assert.equal('profile' in options, false);
      assert.equal(options.autoStart, false, 'transport recovery stays passive');
      assert.equal(
        options.daemonLifecycle,
        undefined,
        'passive attach must not change Host retention',
      );
      return second.runtime;
    },
    runtimeExitSettler: async (input) => {
      exitInput = input;
      return { status: 'clean', repairs: [] };
    },
  });
  try {
    await adapter.initialize();
    first.disconnect();
    await waitForTest(
      () => adapter.snapshot().identity?.runtimeId === second.runtime.identity.runtimeId,
      2_500,
    );
    await adapter.stopDaemonForCompleteExit();
    assert.ok(exitInput);
    assert.equal('profile' in exitInput, false);
  } finally {
    await adapter.close();
  }
});

for (const startupError of [
  Object.assign(new Error('Runtime daemon is unhealthy; refusing to start a competing owner.'), {
    code: 'daemon_startup_failed',
    reason: 'unhealthy_owner',
    retryable: true,
  }),
  Object.assign(
    new Error(
      'Runtime daemon is unhealthy; refusing to start a competing owner. [state pid=42 status=ready endpoint=pipe pidAlive=true reachable=false identityMatches=false]',
    ),
    {
      kodaxCode: 'unavailable',
      reason: 'host_busy',
      retryable: true,
    },
  ),
  Object.assign(new Error('Host startup exceeded its readiness deadline'), {
    code: 'daemon_startup_failed',
    reason: 'timeout',
    retryable: true,
  }),
])
  test(`transient unhealthy daemon startup retries until the existing safety window clears: ${startupError.message}`, async () => {
    const fake = createFakeRuntime();
    let factoryCalls = 0;
    const adapter = new RuntimeHostAdapter({
      profileRoot: path.resolve('C:\\isolated-profile'),
      runtimeFactory: async (options) => {
        factoryCalls += 1;
        if (factoryCalls === 1) {
          throw startupError;
        }
        assert.equal(
          options.autoStart,
          true,
          'the SDK must restart an owner that exits during the safety window',
        );
        return fake.runtime;
      },
      identityStore: testIdentityStore,
    });
    const readyRevisions: number[] = [];
    adapter.subscribeRuntimeReady((revision) => {
      readyRevisions.push(revision);
    });
    (adapter as unknown as { reconnectAttempt: number }).reconnectAttempt = -10;

    await assert.rejects(adapter.initialize(), (error: unknown) => error === startupError);
    assert.equal(adapter.snapshot().state, 'failed');

    const deadline = Date.now() + 2_000;
    while (!adapter.hasReadyRuntime() && Date.now() < deadline) {
      await new Promise<void>((resolve) => setTimeout(resolve, 20));
    }

    assert.equal(factoryCalls, 2);
    assert.equal(adapter.hasReadyRuntime(), true);
    await waitForTest(() => readyRevisions.length === 1);
    assert.deepEqual(readyRevisions, [1]);
    await adapter.close();
  });

test('transient startup retry stops if the daemon then reports a permanent incompatibility', async () => {
  let factoryCalls = 0;
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => {
      factoryCalls += 1;
      if (factoryCalls === 1) {
        throw Object.assign(
          new Error('Runtime daemon is unhealthy; refusing to start a competing owner.'),
          { code: 'daemon_startup_failed', reason: 'unhealthy_owner', retryable: true },
        );
      }
      throw new Error('Coder daemon capability upgrade required.');
    },
    identityStore: testIdentityStore,
  });
  (adapter as unknown as { reconnectAttempt: number }).reconnectAttempt = -10;

  await assert.rejects(adapter.initialize(), /daemon is unhealthy/);
  const deadline = Date.now() + 500;
  while (factoryCalls < 2 && Date.now() < deadline) {
    await new Promise<void>((resolve) => setTimeout(resolve, 5));
  }
  await new Promise<void>((resolve) => setTimeout(resolve, 50));

  assert.equal(factoryCalls, 2);
  assert.match(adapter.snapshot().error ?? '', /capability upgrade required/i);
  await adapter.close();
});

test('persistent startup failure pauses bounded retries and an explicit retry can recover without restarting Space', async () => {
  const fake = createFakeRuntime();
  const controller = createPendingSdkRuntimeProjection();
  let calls = 0;
  let repaired = false;
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    projectionController: controller,
    identityStore: testIdentityStore,
    runtimeFactory: async () => {
      calls += 1;
      if (!repaired)
        throw Object.assign(new Error('Windows Job verification unavailable'), {
          code: 'daemon_startup_failed',
          reason: 'child_exit',
          retryable: true,
        });
      return fake.runtime;
    },
  });
  try {
    await assert.rejects(adapter.initialize(), /Job verification/);
    await waitForTest(() => calls >= 3, 8_000);
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(controller.profileSnapshot().connection.state, 'disconnected');
    await assert.rejects(adapter.initialize(), /retry/i);
    assert.equal(calls, 3, 'background requests must not bypass the retry limit');
    repaired = true;
    adapter.requestStartupRetry();
    await waitForTest(() => adapter.hasReadyRuntime(), 2_000);
    assert.equal(calls, 4);
  } finally {
    await adapter.close();
  }
});

test('after the fast retries are exhausted Space keeps retrying slowly and recovers on its own', async () => {
  const fake = createFakeRuntime();
  const controller = createPendingSdkRuntimeProjection();
  let calls = 0;
  let repaired = false;
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    projectionController: controller,
    identityStore: testIdentityStore,
    runtimeFactory: async () => {
      calls += 1;
      if (!repaired)
        throw Object.assign(new Error('Windows Job verification unavailable'), {
          code: 'daemon_startup_failed',
          reason: 'child_exit',
          retryable: true,
        });
      return fake.runtime;
    },
  });
  const tuning = adapter as unknown as { reconnectAttempt: number; slowRetryBaseMs: number };
  tuning.reconnectAttempt = -10;
  tuning.slowRetryBaseMs = 40;
  try {
    await assert.rejects(adapter.initialize(), /Job verification/);
    await waitForTest(() => calls >= 3, 8_000);
    await waitForTest(
      () => controller.profileSnapshot().connection.state === 'disconnected',
      2_000,
    );
    await assert.rejects(adapter.initialize(), /retry/i);
    // Slow background retries continue while the UI keeps the failed state and Retry action.
    await waitForTest(() => calls >= 5, 4_000);
    assert.equal(controller.profileSnapshot().connection.state, 'disconnected');
    repaired = true;
    await waitForTest(() => adapter.hasReadyRuntime(), 4_000);
  } finally {
    await adapter.close();
  }
});

for (const reason of [
  'native_artifact_missing',
  'native_artifact_removed_after_provision',
  'native_artifact_provision_access_denied',
  'native_artifact_cache_path_unsupported',
] as const) {
  test(`native artifact startup failure ${reason} is non-retryable and keeps the full reason`, async () => {
    const fake = createFakeRuntime();
    const controller = createPendingSdkRuntimeProjection();
    let calls = 0;
    let repaired = false;
    const adapter = new RuntimeHostAdapter({
      profileRoot: path.resolve('C:\\isolated-profile'),
      projectionController: controller,
      identityStore: testIdentityStore,
      runtimeFactory: async () => {
        calls += 1;
        if (!repaired) {
          throw Object.assign(
            new Error(
              `Runtime daemon launch failed: [${reason}] D:\\KodaX\\KodaX Space\\resources\\app.asar.unpacked\\node_modules\\@kodax-ai\\kodax\\dist\\native\\win32-x64\\kodax-windows-sandbox.exe: kodax-windows-sandbox protocol 10 failed: Access is denied (os error 5)`,
            ),
            {
              code: 'daemon_startup_failed',
              reason,
              // Even if an upstream error mistakenly marks it retryable, Space must not spend retries on it.
              retryable: true,
            },
          );
        }
        return fake.runtime;
      },
    });
    const tuning = adapter as unknown as { reconnectAttempt: number; slowRetryBaseMs: number };
    tuning.reconnectAttempt = -10;
    tuning.slowRetryBaseMs = 20;
    try {
      await assert.rejects(adapter.initialize(), new RegExp(`\\[${reason}\\]`));
      await new Promise((resolve) => setTimeout(resolve, 120));
      assert.equal(calls, 1, `${reason} must not trigger automatic startup retries`);
      const connection = controller.profileSnapshot().connection;
      assert.equal(connection.state, 'incompatible');
      assert.match(connection.reason ?? '', new RegExp(`\\[${reason}\\]`));
      assert.match(connection.reason ?? '', /Access is denied \(os error 5\)/);
      assert.doesNotMatch(connection.reason ?? '', /KodaX Space\\resources/);
      repaired = true;
      adapter.requestStartupRetry();
      await waitForTest(() => adapter.hasReadyRuntime(), 2_000);
      assert.equal(calls, 2);
    } finally {
      await adapter.close();
    }
  });
}

test('Space leaves daemon capability replacement to the SDK and fails closed on rejection', async () => {
  let factoryCalls = 0;
  const upgradeError = Object.assign(new Error('runtimeEventCoalescing requires a newer daemon'), {
    code: 'daemon_capability_upgrade_required',
  });
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => {
      factoryCalls += 1;
      throw upgradeError;
    },
    identityStore: testIdentityStore,
  });
  (adapter as unknown as { reconnectAttempt: number }).reconnectAttempt = -10;

  await assert.rejects(adapter.initialize(), /runtimeEventCoalescing/);
  await new Promise<void>((resolve) => setTimeout(resolve, 50));

  assert.equal(factoryCalls, 1);
  assert.equal(adapter.hasReadyRuntime(), false);
  assert.match(adapter.snapshot().error ?? '', /safe automatic restart status is unavailable/i);
  assert.doesNotMatch(adapter.snapshot().error ?? '', /reconnect automatically/i);
  await adapter.close();
});

test('production complete exit delegates the exact lifecycle settlement to the SDK', async () => {
  const fake = createFakeRuntime();
  const calls: import('../kodax/runtime-host-adapter.js').RuntimeExitSettlementInput[] = [];
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeHomeDir: path.resolve('C:\\runtime-base'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
    runtimeExitSettler: async (input) => {
      calls.push(input);
      return {
        status: 'recovered',
        repairs: ['windows_process_tree', 'windows_sandbox_acl'],
      };
    },
  });

  await adapter.initialize();
  await adapter.stopDaemonForCompleteExit('space-sdk-settlement-1');

  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.configHome, path.join(path.resolve('C:\\runtime-base'), '.kodax'));
  assert.equal(calls[0] !== undefined && 'profile' in calls[0], false);
  assert.ok(calls[0]?.client);
  assert.equal(fake.calls.daemonStops.length, 0);
  assert.equal(fake.calls.close, 1);
  assert.equal(adapter.snapshot().state, 'closed');
});

test('a settled exit does not re-await the SDK transport close singleflight', async () => {
  const fake = createFakeRuntime();
  const hungRuntime = {
    ...fake.runtime,
    async close() {
      fake.calls.close += 1;
      return new Promise<void>(() => undefined);
    },
  } as FixtureRuntime;
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => hungRuntime,
    identityStore: testIdentityStore,
    runtimeExitSettler: async () => {
      return { status: 'clean', repairs: [] };
    },
  });

  await adapter.initialize();
  const completed = await Promise.race([
    adapter.stopDaemonForCompleteExit().then(() => true),
    new Promise<false>((resolve) => setTimeout(() => resolve(false), 100)),
  ]);

  assert.equal(completed, true);
  assert.equal(fake.calls.close, 1);
  assert.equal(adapter.snapshot().state, 'closed');
});

test('exit settlement fences reconnect after a committed stop loses transport', async () => {
  const fake = createFakeRuntime();
  let factoryCalls = 0;
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => {
      factoryCalls += 1;
      return fake.runtime;
    },
    identityStore: testIdentityStore,
    runtimeExitSettler: async () => {
      fake.disconnect(true);
      await new Promise<void>((resolve) => setTimeout(resolve, 1_100));
      return { status: 'clean', repairs: [] };
    },
  });

  await adapter.initialize();
  await adapter.stopDaemonForCompleteExit();

  assert.equal(factoryCalls, 1);
  assert.equal(adapter.snapshot().state, 'closed');
});

test('an SDK settlement rejection after possible mutation requires recovery relaunch', async () => {
  const fake = createFakeRuntime();
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
    runtimeExitSettler: async () => {
      throw new Error('stop accepted but ticket phase write failed');
    },
  });

  await adapter.initialize();
  await assert.rejects(adapter.stopDaemonForCompleteExit(), (error: unknown) =>
    isCoderOwnerRecoveryRestartRequired(error),
  );

  assert.equal(adapter.snapshot().state, 'ready');
});

test('SDK exit settlement keeps an unmutated active Runtime open when preflight blocks', async () => {
  const fake = createFakeRuntime();
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
    runtimeExitSettler: async () => ({
      status: 'blocked',
      reason: 'active_work',
      nextAction: 'keep-open',
      message: 'active run remains',
    }),
  });

  await adapter.initialize();
  await assert.rejects(adapter.stopDaemonForCompleteExit(), /active run remains/i);

  assert.equal(fake.calls.close, 0);
  assert.equal(adapter.snapshot().state, 'ready');
});

test('SDK owns prepared-ticket management reconnect when initialization failed', async () => {
  const connectAutoStart: Array<boolean | undefined> = [];
  const settlementCalls: import('../kodax/runtime-host-adapter.js').RuntimeExitSettlementInput[] =
    [];
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    identityStore: testIdentityStore,
    runtimeFactory: async (options) => {
      connectAutoStart.push(options.autoStart);
      throw new Error('session projection startup failed');
    },
    runtimeExitSettler: async (input) => {
      settlementCalls.push(input);
      return { status: 'clean', repairs: [] };
    },
  });

  await assert.rejects(adapter.initialize(), /session projection startup failed/i);
  assert.equal(adapter.snapshot().state, 'failed');
  await adapter.stopDaemonForCompleteExit();

  assert.deepEqual(connectAutoStart, [true]);
  assert.equal(settlementCalls.length, 1);
  assert.equal(settlementCalls[0]?.client, undefined);
  assert.equal(adapter.snapshot().state, 'closed');
});

test('startup recovery leaves exact prepared-ticket management reconnect to the SDK', async () => {
  let factoryCalls = 0;
  const settlementCalls: import('../kodax/runtime-host-adapter.js').RuntimeExitSettlementInput[] =
    [];
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    identityStore: testIdentityStore,
    runtimeFactory: async () => {
      factoryCalls += 1;
      throw new Error('Space must not attach its stable identity for SDK exit recovery.');
    },
    runtimeExitSettler: async (input) => {
      settlementCalls.push(input);
      return {
        status: 'blocked',
        reason: 'stop_not_accepted',
        nextAction: 'relaunch-space',
        message: 'prepared stop acceptance is ambiguous',
      };
    },
  });

  const settlement = await adapter.resumePendingRuntimeExitSettlement();

  assert.deepEqual(settlement, {
    status: 'blocked',
    reason: 'stop_not_accepted',
    nextAction: 'relaunch-space',
    message: 'prepared stop acceptance is ambiguous',
  });
  assert.equal(factoryCalls, 0);
  assert.equal(settlementCalls.length, 1);
  assert.equal(settlementCalls[0]?.client, undefined);
});

test('startup recovery retries join a pending SDK verification instead of starting concurrent cleanup', async () => {
  let calls = 0;
  let complete!: (settlement: RuntimeExitSettlement) => void;
  const verification = new Promise<RuntimeExitSettlement>((resolve) => {
    complete = resolve;
  });
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    identityStore: testIdentityStore,
    runtimeFactory: async () => Promise.reject(new Error('unexpected Space Runtime attach')),
    runtimeExitSettler: async () => {
      calls += 1;
      return verification;
    },
  });

  const first = adapter.resumePendingRuntimeExitSettlement();
  const second = adapter.resumePendingRuntimeExitSettlement();
  assert.equal(calls, 1);
  complete({ status: 'recovered', repairs: [] });
  assert.deepEqual(await Promise.all([first, second]), [
    { status: 'recovered', repairs: [] },
    { status: 'recovered', repairs: [] },
  ]);
  await adapter.resumePendingRuntimeExitSettlement();
  assert.equal(calls, 2);
});

test('startup recovery returns the SDK-owned recovered settlement without a Space close', async () => {
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    identityStore: testIdentityStore,
    runtimeFactory: async () => Promise.reject(new Error('unexpected Space Runtime attach')),
    runtimeExitSettler: async () => ({ status: 'recovered', repairs: [] }),
  });

  const result = await Promise.race([
    adapter.resumePendingRuntimeExitSettlement(),
    new Promise<'timed-out'>((resolve) => setTimeout(() => resolve('timed-out'), 1_000)),
  ]);

  assert.deepEqual(result, { status: 'recovered', repairs: [] });
});

test('startup recovery preserves an SDK-owned nonterminal cleanup result', async () => {
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    identityStore: testIdentityStore,
    runtimeFactory: async () => Promise.reject(new Error('unexpected Space Runtime attach')),
    runtimeExitSettler: async () => ({
      status: 'blocked',
      reason: 'cleanup_unverified',
      nextAction: 'relaunch-space',
      message: 'SDK could not close its temporary management client.',
    }),
  });

  const result = await adapter.resumePendingRuntimeExitSettlement();

  assert.deepEqual(result, {
    status: 'blocked',
    reason: 'cleanup_unverified',
    nextAction: 'relaunch-space',
    message: 'SDK could not close its temporary management client.',
  });
});

test('startup recovery does not rescan an SDK-owned prepared ticket', async () => {
  let settlementCalls = 0;
  let factoryCalls = 0;
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    identityStore: testIdentityStore,
    runtimeFactory: async () => {
      factoryCalls += 1;
      throw new Error('Space must not attach during SDK ticket recovery');
    },
    runtimeExitSettler: async () => {
      settlementCalls += 1;
      return {
        status: 'blocked',
        reason: 'stop_not_accepted',
        nextAction: 'relaunch-space',
        message: 'management reconnect remains SDK-owned',
      };
    },
  });

  const settlement = await adapter.resumePendingRuntimeExitSettlement();

  assert.deepEqual(settlement, {
    status: 'blocked',
    reason: 'stop_not_accepted',
    nextAction: 'relaunch-space',
    message: 'management reconnect remains SDK-owned',
  });
  assert.equal(settlementCalls, 1);
  assert.equal(factoryCalls, 0);
});

test('post-mutation SDK settlement blockage preserves the live projection and requires restart', async () => {
  const fake = createFakeRuntime();
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
    runtimeExitSettler: async () => ({
      status: 'blocked',
      reason: 'cleanup_failed',
      nextAction: 'restart-system',
      message: 'durable cleanup failed after stop acceptance',
    }),
  });

  await adapter.initialize();
  await assert.rejects(adapter.stopDaemonForCompleteExit(), (error: unknown) =>
    isCoderOwnerRecoveryRestartRequired(error),
  );

  assert.equal(fake.calls.close, 0);
  assert.equal(adapter.snapshot().state, 'ready');
});

test('preserving a shared Host requests only personal client exit and keeps a blocked cause', async () => {
  const fake = createFakeRuntime();
  const shutdownIntents: (boolean | undefined)[] = [];
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
    runtimeExitSettler: async (input) => {
      shutdownIntents.push(input.shutdownHost);
      return {
        status: 'blocked',
        reason: 'cleanup_failed',
        nextAction: 'relaunch-space',
        message: 'Run run_1 did not stop.',
      };
    },
  });

  await adapter.initialize();
  assert.deepEqual(await adapter.stopSpaceOwnedRuntimeWorkForForcedExit({ preserveHost: true }), {
    attempted: 0,
    failed: 1,
    message: 'Run run_1 did not stop.',
  });
  assert.deepEqual(shutdownIntents, [false], 'peers keep the Host; do not ask it to stop');
});

test('forced exit uses SDK personal cleanup rather than inferred principal ownership', async () => {
  const fake = createFakeRuntime();
  let requests = 0;
  assert.ok(fake.runtime.lifecycle);
  fake.runtime.lifecycle.requestExit = async (input) => {
    requests += 1;
    assert.equal(input.shutdownHost, true, 'forced exit still stops an idle Host');
    return {
      requestId: input.requestId,
      clientId: 'opaque-sdk-client',
      runtimeId: 'rt_test',
      accepted: true,
      requestedAt: '2026-10-11T00:00:00Z',
      updatedAt: '2026-10-11T00:00:00Z',
      cleanup: {
        state: 'succeeded',
        runIds: ['own-root'],
        actorTurns: [{ sessionId: 's_shared', actorPath: '/root/own', turnId: 'turn' }],
        operationIds: ['own-compaction'],
        withdrawnInputs: [{ sessionId: 's_shared', inputId: 'own-queued' }],
        issues: [],
      },
      host: { requested: true, state: 'protected', owner: { runtimeId: 'rt_test', pid: 123 } },
    };
  };
  const adapter = new RuntimeHostAdapter({
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
    profileRoot: path.resolve('C:\\isolated-profile'),
  });
  await adapter.initialize();
  assert.deepEqual(await adapter.stopSpaceOwnedRuntimeWorkForForcedExit(), {
    attempted: 4,
    failed: 0,
  });
  assert.equal(requests, 1);
  assert.deepEqual(fake.calls.aborted, []);
  assert.deepEqual(fake.calls.workflowControls, []);
  await adapter.stopDaemonForCompleteExit();
  assert.equal(requests, 1, 'forced and normal exit share one SDK receipt');
});

test('Space-started Runtime Agent turns are registered for forced-exit cancellation', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_1');
  const interrupted: string[] = [];
  fake.runtime.status.preflight = async () =>
    ({
      runtimeId: 'rt_test',
      clientCount: 2,
      activeRuns: [],
      queuedRuns: [],
      activeWorkflows: [],
      activeAgentTurns: [
        {
          sessionId: 's_1',
          actorPath: '/external/reviewer',
          turnId: 'turn_1',
          kind: 'external',
        },
      ],
      activeAgentTasks: [],
      pendingPermissions: [],
      pendingUserInputs: [],
      blockers: ['connected_clients', 'active_agent_turns'],
      canStop: false,
    }) as never;
  Object.assign(fake.runtime.agents as unknown as Record<string, unknown>, {
    preflight: async () =>
      ({
        ok: true,
        descriptor: {
          agentId: 'reviewer',
          configurationRevision: 'agent_rev_1',
          protocol: 'a2a',
        },
        reasons: [],
      }) as never,
    spawn: async () => ({ actorPath: '/external/reviewer', turnId: 'turn_1' }),
    detail: async () => ({
      actor: {
        path: '/external/reviewer',
        taskName: 'external-reviewer',
        objective: 'Review the patch',
        kind: 'external',
        state: 'running',
        createdAt: '2026-07-12T00:00:00.000Z',
        updatedAt: '2026-07-12T00:00:01.000Z',
      },
      turns: [
        {
          turnId: 'turn_1',
          objective: 'Review the patch',
          state: 'running',
          createdAt: '2026-07-12T00:00:00.000Z',
          metadata: { agentId: 'reviewer', protocol: 'a2a' },
        },
      ],
    }),
    interrupt: async (_sessionId: string, actorPath: string) => {
      interrupted.push(actorPath);
    },
  });
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await adapter.initialize();
  await adapter.startRuntimeActorTask({
    sessionId: 's_1',
    agentId: 'reviewer',
    objective: 'Review the patch',
    readOnly: true,
  });
  const result = await adapter.stopSpaceOwnedRuntimeWorkForForcedExit();

  assert.deepEqual(result, { attempted: 0, failed: 0 });
  assert.deepEqual(interrupted, [], 'client cleanup is selected by SDK lifecycle');
  await adapter.close();
});

test('complete exit rejects an idle legacy daemon without verified containment', async () => {
  const legacyOwner = {
    runtimeId: 'rt_idle_legacy',
    pid: 987,
    createdAt: '2026-08-06T00:00:00.000Z',
    kind: 'daemon' as const,
  };
  let ownerReads = 0;
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeExitSettler: null,
    identityStore: testIdentityStore,
    runtimeFactory: async (options) => {
      assert.equal(options.autoStart, false, 'exit cannot start a replacement Host');
      throw new Error('Old owner has no public lifecycle contract.');
    },
    ownerControl: {
      getState: async () => {
        ownerReads += 1;
        return ownerReads === 1
          ? {
              profile: 'coder',
              policy: {
                mode: 'daemon' as const,
                revision: 4,
                updatedAt: '2026-08-06T00:00:00.000Z',
              },
              ownerStatus: 'owned' as const,
              owner: legacyOwner,
            }
          : {
              profile: 'coder',
              policy: {
                mode: 'daemon' as const,
                revision: 5,
                updatedAt: '2026-08-06T00:00:01.000Z',
              },
              ownerStatus: 'unowned' as const,
              owner: null,
            };
      },
      enableDaemon: async () => ({
        mode: 'daemon',
        revision: 5,
        updatedAt: '2026-08-06T00:00:01.000Z',
      }),
    },
  });

  await assert.rejects(adapter.stopDaemonForCompleteExit(), (error: unknown) =>
    isCoderOwnerRecoveryRestartRequired(error),
  );
});

test('daemon connection lifecycle invalidates Runtime authority without waiting for polling', async () => {
  const fake = createFakeRuntime();
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await adapter.initialize();
  fake.disconnect(false);
  await new Promise<void>((resolve) => setImmediate(resolve));

  assert.equal(adapter.hasReadyRuntime(), false);
  assert.equal(adapter.snapshot().state, 'failed');
  assert.match(adapter.snapshot().error ?? '', /transport loss/);
  await adapter.close();
});

test('runtime selection accepts an explicit CLI-style base home without moving Space data', async () => {
  const fake = createFakeRuntime();
  const options: FixtureConnectOptions[] = [];
  const profileRoot = path.resolve('C:\\isolated-profile', '.kodax');
  const runtimeHomeDir = path.resolve('C:\\isolated-profile');
  const adapter = new RuntimeHostAdapter({
    profileRoot,
    runtimeHomeDir,
    runtimeFactory: async (input) => {
      options.push(input);
      return fake.runtime;
    },
    identityStore: testIdentityStore,
  });

  await adapter.initialize();

  assert.equal(options[0]?.homeDir, runtimeHomeDir);
  await adapter.close();
});

test('supported session operations use the Runtime facade', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_1');
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await adapter.compactSession({ sessionId: 's_1', provider: 'anthropic' });
  await adapter.forkSession({ sessionId: 's_1', turn: { sessionId: 's_1', ref: 'turn-1' } });
  await adapter.rewindSession({ sessionId: 's_1', turn: { sessionId: 's_1', ref: 'turn-0' } });

  assert.deepEqual(fake.calls.transcripts, []);
  // The compaction credential lease is covered by the dedicated compaction lease tests.
  assert.deepEqual(
    fake.calls.compacted.map((input) => (input as { sessionId: string }).sessionId),
    ['s_1'],
  );
  assert.deepEqual(fake.calls.observed, ['s_1']);
  assert.deepEqual(fake.calls.forked, [{ sessionId: 's_1', turn: 'turn-1' }]);
  assert.deepEqual(fake.calls.rewound, [{ sessionId: 's_1', turn: 'turn-0' }]);
});

test('history paging rejects an idle Partner retag without a profile refresh', async () => {
  const sessionId = 's_history_retag';
  const records = new Map<string, Readonly<Record<string, unknown>>>([
    [sessionId, { title: '', messages: [], gitRoot: 'C:\\repo', tag: 'code' }],
  ]);
  installPersistedSessionLookup(records);
  const fake = createFakeRuntime();
  fake.sessions.add(sessionId);
  let pageReads = 0;
  answerHost(fake.runtime, {
    'history.read': () => {
      pageReads += 1;
      throw hostError('not_found');
    },
  });
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  assert.deepEqual(await adapter.readProductHistory(sessionId), {
    outcome: 'ready',
    page: null,
  });
  records.set(sessionId, { title: '', messages: [], gitRoot: 'C:\\repo', tag: 'partner' });
  invalidatePersistedSessionCache(sessionId);

  await assert.rejects(
    adapter.readProductHistory(sessionId),
    (error: unknown) =>
      error instanceof Error &&
      (error as Error & { code?: string }).code === 'session_identity_conflict',
  );
  assert.equal(pageReads, 1, 'Partner history must be rejected before the SDK page read');
  await adapter.close();
});

test('Runtime session mutations invalidate the Space transcript compatibility cache', async () => {
  let transcriptReads = 0;
  setSessionStoreImpl({
    listSessions: async () => [],
    deleteSession: async () => ({ ok: true }),
    loadSession: async () => null,
    loadFullTranscript: async () => {
      transcriptReads += 1;
      return { title: '', messages: [] } as never;
    },
    watchSessions: () => ({ close() {} }),
  } as SessionStoreImpl);
  const fake = createFakeRuntime();
  fake.sessions.add('s_1');
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await loadPersistedTranscript('s_1');
  await loadPersistedTranscript('s_1');
  assert.equal(transcriptReads, 1);

  await adapter.compactSession({ sessionId: 's_1', provider: 'anthropic' });
  await loadPersistedTranscript('s_1');
  assert.equal(transcriptReads, 2);

  await adapter.rewindSession({ sessionId: 's_1', turn: { sessionId: 's_1', ref: 'turn-0' } });
  await loadPersistedTranscript('s_1');
  assert.equal(transcriptReads, 3);
});

test('new Coder Sessions use daemon allocation without a historical ID lookup', async () => {
  const fake = createFakeRuntime();
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  try {
    for (const ephemeral of [false, true]) {
      const sessionId = await adapter.createSession({
        projectRoot: 'C:\\repo',
        surface: 'code',
        ephemeral,
      });
      assert.ok(fake.sessions.has(sessionId));
      assert.deepEqual(fake.calls.loaded, []);
      // v2 session.create carries no gitRoot; the Host defaults it to the project path.
      const { requestId, ...created } = fake.calls.created.at(-1) as Record<string, unknown>;
      assert.match(String(requestId), /^[A-Za-z0-9_-]{1,128}$/);
      assert.deepEqual(created, {
        projectPath: 'C:\\repo',
        surface: 'space-desktop',
        tag: ephemeral ? 'space-ephemeral' : 'code',
        ...(!ephemeral ? { draft: true } : {}),
      });
    }
    for (const sessionId of fake.sessions) {
      assert.equal(
        await adapter.ensureSession({
          sessionId,
          projectRoot: 'C:\\repo',
          surface: 'code',
          ephemeral: false,
        }),
        false,
        'first-send admission must reuse the already persisted Session',
      );
    }
    assert.equal(fake.calls.created.length, 2);
  } finally {
    await adapter.close();
  }
});

test('daemon allocated Session identity is checked before Space adopts its ID', async () => {
  const fake = createFakeRuntime();
  fake.runtime.sessions.create = async () => ({
    id: 's_wrong_project',
    title: '',
    workspaceRoot: 'C:\\other',
    surface: 'space-desktop',
  });
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  try {
    await assert.rejects(
      adapter.createSession({ projectRoot: 'C:\\repo', surface: 'code', ephemeral: false }),
      /does not match projectRoot/,
    );
    fake.runtime.sessions.create = async () => ({
      id: 's_wrong_surface',
      title: '',
      workspaceRoot: 'C:\\repo',
      surface: 'partner',
    });
    await assert.rejects(
      adapter.createSession({ projectRoot: 'C:\\repo', surface: 'code', ephemeral: false }),
      /surface.*trusted Space identity/,
    );
  } finally {
    await adapter.close();
  }
});

test('daemon allocated Sessions still reject a persisted Partner retag before first send', async () => {
  const records = new Map<string, Readonly<Record<string, unknown>>>();
  installPersistedSessionLookup(records);
  const fake = createFakeRuntime();
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  try {
    const sessionId = await adapter.createSession({
      projectRoot: 'C:\\repo',
      surface: 'code',
      ephemeral: false,
    });
    records.set(sessionId, { tag: 'partner', gitRoot: 'C:\\repo', messages: [] });
    await assert.rejects(
      adapter.ensureSession({
        sessionId,
        projectRoot: 'C:\\repo',
        surface: 'code',
        ephemeral: false,
      }),
      /surface.*trusted Space identity/,
    );
    assert.deepEqual(fake.calls.loaded, []);
  } finally {
    await adapter.close();
  }
});

test('ensureSession singleflights one identity and retries transient topology changes', async () => {
  const fake = createFakeRuntime();
  const projectRoot = process.platform === 'win32' ? 'C:\\repo' : '/repo';
  const equivalentProjectRoot = process.platform === 'win32' ? 'c:/REPO/' : '/repo/';
  const sessions = fake.runtime.sessions as unknown as {
    load(sessionId: string): Promise<RuntimeSession>;
  };
  const originalLoad = sessions.load.bind(sessions);
  let attempts = 0;
  sessions.load = async (sessionId) => {
    attempts += 1;
    if (attempts < 3) {
      throw Object.assign(new Error('Session location topology changed'), { code: 'data_changed' });
    }
    return originalLoad(sessionId);
  };
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  // Establish a current profile that does not yet contain this externally-created Session. That
  // makes the identity inconclusive and exercises the strict fallback/retry path.
  await adapter.initialize();
  fake.sessions.add('s_topology_retry');
  fake.sessionRecords.set('s_topology_retry', {
    id: 's_topology_retry',
    title: '',
    workspaceRoot: projectRoot,
    gitRoot: projectRoot,
    surface: 'space-desktop',
  });
  const identity = {
    sessionId: 's_topology_retry',
    projectRoot,
    surface: 'code' as const,
    ephemeral: false,
  };

  assert.deepEqual(
    await Promise.all([
      adapter.ensureSession(identity),
      adapter.ensureSession({ ...identity, projectRoot: equivalentProjectRoot }),
    ]),
    [false, false],
  );
  assert.equal(attempts, 3);
  assert.deepEqual(fake.calls.loaded, ['s_topology_retry']);
});

test('ensureSession rejects an existing Session bound to another project', async () => {
  installPersistedSessionLookup();
  const fake = createFakeRuntime();
  fake.sessions.add('s_existing');
  fake.sessionRecords.set('s_existing', {
    id: 's_existing',
    title: '',
    workspaceRoot: 'C:\\other-repo',
    gitRoot: 'C:\\other-repo',
    surface: 'space-desktop',
  });
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await assert.rejects(
    adapter.ensureSession({
      sessionId: 's_existing',
      projectRoot: 'C:\\repo',
      surface: 'code',
      ephemeral: false,
    }),
    (error: unknown) =>
      error instanceof Error &&
      (error as Error & { code?: string }).code === 'session_identity_conflict' &&
      /does not match projectRoot/i.test(error.message),
  );
});

test('ensureSession rejects a persisted tag-only Partner before daemon reuse', async () => {
  installPersistedSessionLookup(
    new Map([
      [
        's_tag_only_partner',
        {
          title: '',
          messages: [],
          gitRoot: 'C:\\repo',
          tag: 'partner',
        },
      ],
    ]),
  );
  const fake = createFakeRuntime();
  fake.sessions.add('s_tag_only_partner');
  fake.sessionRecords.set('s_tag_only_partner', {
    id: 's_tag_only_partner',
    title: '',
    workspaceRoot: 'C:\\repo',
    gitRoot: 'C:\\repo',
  });
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await assert.rejects(
    adapter.ensureSession({
      sessionId: 's_tag_only_partner',
      projectRoot: 'C:\\repo',
      surface: 'code',
      ephemeral: false,
    }),
    (error: unknown) =>
      error instanceof Error &&
      (error as Error & { code?: string }).code === 'session_identity_conflict' &&
      /surface.*trusted Space identity/i.test(error.message),
  );
  assert.deepEqual(fake.calls.loaded, []);
});

test('Coder operations reject a persisted tag-only Partner without an expected project', async () => {
  installPersistedSessionLookup(
    new Map([
      [
        's_tag_only_partner_operation',
        {
          title: '',
          messages: [],
          gitRoot: 'C:\\repo',
          tag: 'partner',
        },
      ],
    ]),
  );
  const fake = createFakeRuntime();
  fake.sessions.add('s_tag_only_partner_operation');
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await assert.rejects(
    adapter.compactSession({
      sessionId: 's_tag_only_partner_operation',
      provider: 'anthropic',
    }),
    (error: unknown) =>
      error instanceof Error &&
      (error as Error & { code?: string }).code === 'session_identity_conflict' &&
      /surface.*trusted Space identity/i.test(error.message),
  );
  assert.deepEqual(fake.calls.loaded, []);
  assert.deepEqual(fake.calls.compacted, []);
});

test('Coder ownership checks observe a cross-process Partner retag without an LRU delay', async () => {
  const records = new Map<string, Readonly<Record<string, unknown>>>([
    [
      's_retagged_partner',
      {
        title: '',
        messages: [],
        gitRoot: 'C:\\repo',
        tag: 'code',
      },
    ],
  ]);
  installPersistedSessionLookup(records);
  const fake = createFakeRuntime();
  fake.sessions.add('s_retagged_partner');
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await adapter.compactSession({ sessionId: 's_retagged_partner', provider: 'anthropic' });
  records.set('s_retagged_partner', {
    title: '',
    messages: [],
    gitRoot: 'C:\\repo',
    tag: 'partner',
  });
  await assert.rejects(
    adapter.compactSession({ sessionId: 's_retagged_partner', provider: 'anthropic' }),
    (error: unknown) =>
      error instanceof Error &&
      (error as Error & { code?: string }).code === 'session_identity_conflict',
  );
  assert.deepEqual(fake.calls.loaded, ['s_retagged_partner']);
  assert.equal(fake.calls.compacted.length, 1);
});

test('observation reads reject a Session retagged to Partner', async () => {
  const records = new Map<string, Readonly<Record<string, unknown>>>([
    [
      's_observed_retag',
      {
        title: '',
        messages: [],
        gitRoot: 'C:\\repo',
        tag: 'code',
      },
    ],
  ]);
  installPersistedSessionLookup(records);
  const fake = createFakeRuntime();
  fake.sessions.add('s_observed_retag');
  const host = createFakeHostClient({});
  const controller = new RuntimeProjectionController(
    createPendingSdkRuntimeProjection(100).profileSnapshot(),
  );
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    hostClientFactory: host.factory,
    identityStore: testIdentityStore,
    projectionController: controller,
  });

  await adapter.initialize();
  await adapter.ensureObserved('s_observed_retag');
  assert.equal(controller.sessionLiveSnapshot('s_observed_retag').sessionId, 's_observed_retag');

  records.set('s_observed_retag', {
    title: '',
    messages: [],
    gitRoot: 'C:\\repo',
    tag: 'partner',
  });
  const rejectsIdentityConflict = (error: unknown) =>
    error instanceof Error &&
    (error as Error & { code?: string }).code === 'session_identity_conflict';

  await assert.rejects(
    adapter.diagnoseSession({ sessionId: 's_observed_retag' }),
    rejectsIdentityConflict,
  );
  assert.throws(
    () => controller.sessionLiveSnapshot('s_observed_retag'),
    RuntimeProjectionUnavailableError,
  );
  assert.equal(host.observationCloses(), 1);
  await assert.rejects(adapter.ensureObserved('s_observed_retag'), rejectsIdentityConflict);
  assert.deepEqual(
    host.calls.filter(({ method }) => method === 'session.diagnostics'),
    [],
  );
  assert.deepEqual(fake.calls.transcripts, []);

  await adapter.close();
});

test('live snapshot reconciliation uses fresh Runtime ownership without crossing active history', async () => {
  let persistedReads = 0;
  setSessionStoreImpl({
    listSessions: async () => [],
    deleteSession: async () => ({ ok: true }),
    loadSession: async (sessionId) => {
      persistedReads += 1;
      return {
        sessionId,
        title: '',
        messages: [],
        gitRoot: 'C:\\repo',
        tag: 'code',
      } as never;
    },
    watchSessions: () => ({ close() {} }),
  } as SessionStoreImpl);
  const fake = createFakeRuntime();
  fake.sessions.add('s_cached_snapshot');
  fake.publishView('s_cached_snapshot', {
    runs: [{ runId: 'run_cached_snapshot', phase: 'running', provider: 'anthropic' }],
  });
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await adapter.initialize();
  assert.equal(
    (await adapter.readSessionLiveSnapshot('s_cached_snapshot')).sessionId,
    's_cached_snapshot',
  );
  persistedReads = 0;
  invalidatePersistedSessionCache('s_cached_snapshot');
  for (let index = 0; index < 100; index += 1) {
    assert.equal(
      (await adapter.readSessionLiveSnapshot('s_cached_snapshot')).sessionId,
      's_cached_snapshot',
    );
  }

  assert.equal(persistedReads, 0, 'Runtime profile ownership avoids mutable persisted history');
  assert.deepEqual(fake.calls.observed, ['s_cached_snapshot']);
  await adapter.close();
});

test('live ownership reconciliation stays on cached Runtime membership while history changes', async () => {
  setSessionStoreImpl({
    listSessions: async () => [],
    deleteSession: async () => ({ ok: true }),
    loadSession: async (sessionId) =>
      ({
        sessionId,
        title: '',
        messages: [],
        gitRoot: 'C:\\repo',
        tag: 'code',
      }) as never,
    watchSessions: () => ({ close() {} }),
  } as SessionStoreImpl);
  const fake = createFakeRuntime();
  fake.sessions.add('s_streaming_ownership');
  const originalStatusSnapshot = fake.runtime.status.snapshot.bind(fake.runtime.status);
  let mutateDuringStatus = false;
  let statusReads = 0;
  fake.runtime.status.snapshot = async () => {
    statusReads += 1;
    const snapshot = await originalStatusSnapshot();
    if (mutateDuringStatus) invalidatePersistedSessionCache('s_streaming_ownership');
    return snapshot;
  };
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await adapter.initialize();
  statusReads = 0;
  mutateDuringStatus = true;
  invalidatePersistedSessionCache('s_streaming_ownership');
  assert.equal(
    (await adapter.readSessionLiveSnapshot('s_streaming_ownership')).sessionId,
    's_streaming_ownership',
  );
  assert.equal(
    statusReads,
    0,
    'live recovery must reuse cached Runtime membership instead of refreshing the global profile',
  );
  await adapter.close();
});

test('active Runtime ownership bypass does not certify an external Partner retag after terminal', async () => {
  const sessionId = 's_active_retag_terminal';
  const runId = 'run_active_retag_terminal';
  const records = new Map<string, Readonly<Record<string, unknown>>>([
    [
      sessionId,
      {
        sessionId,
        title: '',
        messages: [],
        gitRoot: 'C:\\repo',
        tag: 'code',
      },
    ],
  ]);
  installPersistedSessionLookup(records);
  const fake = createFakeRuntime();
  fake.sessions.add(sessionId);
  fake.publishView(sessionId, {
    runs: [{ runId: runId, phase: 'running', provider: 'anthropic' }],
  });
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await adapter.initialize();
  assert.equal((await adapter.readSessionLiveSnapshot(sessionId)).activeRun?.runId, runId);
  records.set(sessionId, {
    sessionId,
    title: '',
    messages: [],
    gitRoot: 'C:\\repo',
    tag: 'partner',
  });
  invalidatePersistedSessionCache(sessionId);
  assert.equal(
    (await adapter.readSessionLiveSnapshot(sessionId)).activeRun?.runId,
    runId,
    'positive active Runtime evidence remains authoritative while the Run is active',
  );

  fake.publishView(sessionId, {
    session: { id: sessionId, title: '', lastRun: { runId, status: 'completed' } },
    runs: [],
  });
  await new Promise<void>((resolve) => setImmediate(resolve));

  await assert.rejects(
    adapter.readSessionLiveSnapshot(sessionId),
    (error: unknown) =>
      error instanceof Error &&
      (error as Error & { code?: string }).code === 'session_identity_conflict',
  );
  await adapter.close();
});

test('history and live recovery do not wait for daemon management inspection', async () => {
  const sessionIds = Array.from({ length: 20 }, (_, index) => `s_parallel_recovery_${index}`);
  const fake = createFakeRuntime();
  for (const sessionId of sessionIds) fake.sessions.add(sessionId);
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await adapter.initialize();
  fake.runtime.daemon.integrations = () => {
    fake.calls.integrationReads += 1;
    return new Promise<RuntimeIntegrationHealth>(() => undefined);
  };
  const privateAdapter = adapter as unknown as {
    pollIntegrationHealth(client: KodaXHostClient<'local'>): Promise<void>;
  };
  void privateAdapter.pollIntegrationHealth(await adapter.hostClient());
  await new Promise<void>((resolve) => setImmediate(resolve));
  for (const sessionId of sessionIds) invalidatePersistedSessionCache(sessionId);

  const recovery = Promise.all([
    ...sessionIds.map((sessionId) => adapter.readProductHistory(sessionId)),
    ...sessionIds.map((sessionId) => adapter.readSessionLiveSnapshot(sessionId)),
  ]);
  const recovered = await Promise.race([
    recovery,
    new Promise<never>((_resolve, reject) => {
      setTimeout(() => reject(new Error('session recovery waited for daemon management')), 1_000);
    }),
  ]);

  assert.equal(recovered.length, sessionIds.length * 2);
  assert.equal(
    fake.calls.integrationReads,
    1,
    'the blocked integration-health lane remains single-flight',
  );
  await adapter.close();
});

test('cold live observation bursts are serialized without blocking history reads', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_observation_one');
  fake.sessions.add('s_observation_two');
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await adapter.initialize();
  const originalObserve = fake.runtime.sessions.observeView.bind(fake.runtime.sessions);
  let releaseFirstObservation!: () => void;
  const firstObservationGate = new Promise<void>((resolve) => {
    releaseFirstObservation = resolve;
  });
  let startedObservations = 0;
  let activeObservations = 0;
  let maxActiveObservations = 0;
  fake.runtime.sessions.observeView = async (...args: Parameters<typeof originalObserve>) => {
    startedObservations += 1;
    activeObservations += 1;
    maxActiveObservations = Math.max(maxActiveObservations, activeObservations);
    try {
      if (args[0] === 's_observation_one') await firstObservationGate;
      return await originalObserve(...args);
    } finally {
      activeObservations -= 1;
    }
  };

  const firstSnapshot = adapter.readSessionLiveSnapshot('s_observation_one');
  await waitForTest(() => startedObservations === 1);
  const secondSnapshot = adapter.readSessionLiveSnapshot('s_observation_two');
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(startedObservations, 1, 'only one cold observation may enter the Runtime at a time');

  const history = await Promise.race([
    adapter.readProductHistory('s_observation_two'),
    new Promise<never>((_resolve, reject) => {
      setTimeout(() => reject(new Error('history waited behind a cold observation burst')), 250);
    }),
  ]);
  assert.equal(history.outcome, 'ready');

  releaseFirstObservation();
  await Promise.all([firstSnapshot, secondSnapshot]);
  assert.equal(maxActiveObservations, 1);
  assert.deepEqual(fake.calls.observed, ['s_observation_one', 's_observation_two']);
  await adapter.close();
});

test('a failed cold observation releases the next Session in the Runtime queue', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_observation_fails');
  fake.sessions.add('s_observation_recovers');
  const originalObserve = fake.runtime.sessions.observeView.bind(fake.runtime.sessions);
  fake.runtime.sessions.observeView = async (...args) => {
    if (args[0] === 's_observation_fails') throw new Error('test observation failure');
    return originalObserve(...args);
  };
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await adapter.initialize();
  await assert.rejects(
    adapter.readSessionLiveSnapshot('s_observation_fails'),
    /test observation failure/,
  );
  const recovered = await adapter.readSessionLiveSnapshot('s_observation_recovers');
  assert.equal(recovered.sessionId, 's_observation_recovers');
  assert.deepEqual(fake.calls.observed, ['s_observation_recovers']);
  await adapter.close();
});

test('concurrent cold reads for one Session share a single observation open', async () => {
  const fake = createFakeRuntime();
  const sessionId = 's_observation_singleflight';
  fake.sessions.add(sessionId);
  const originalObserve = fake.runtime.sessions.observeView.bind(fake.runtime.sessions);
  let signalObserveStarted!: () => void;
  const observeStarted = new Promise<void>((resolve) => {
    signalObserveStarted = resolve;
  });
  let releaseObserve!: () => void;
  const observeRelease = new Promise<void>((resolve) => {
    releaseObserve = resolve;
  });
  let starts = 0;
  fake.runtime.sessions.observeView = async (...args) => {
    starts += 1;
    signalObserveStarted();
    await observeRelease;
    return originalObserve(...args);
  };
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await adapter.initialize();
  const first = adapter.readSessionLiveSnapshot(sessionId);
  await observeStarted;
  const second = adapter.readSessionLiveSnapshot(sessionId);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(starts, 1);
  releaseObserve();
  await Promise.all([first, second]);
  assert.deepEqual(fake.calls.observed, [sessionId]);
  await adapter.close();
});

test('a replacement Runtime does not wait for or install a retired observation result', async () => {
  const first = createFakeRuntime('rt_observation_old');
  const second = createFakeRuntime('rt_observation_new');
  const sessionId = 's_observation_replacement';
  first.sessions.add(sessionId);
  second.sessions.add(sessionId);
  const originalObserve = first.runtime.sessions.observeView.bind(first.runtime.sessions);
  let signalOldObserveReady!: () => void;
  const oldObserveReady = new Promise<void>((resolve) => {
    signalOldObserveReady = resolve;
  });
  let releaseOldObserve!: () => void;
  const oldObserveRelease = new Promise<void>((resolve) => {
    releaseOldObserve = resolve;
  });
  first.runtime.sessions.observeView = async (...args) => {
    const observation = await originalObserve(...args);
    signalOldObserveReady();
    await oldObserveRelease;
    return observation;
  };
  let factoryCalls = 0;
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => (factoryCalls++ === 0 ? first.runtime : second.runtime),
    identityStore: testIdentityStore,
  });

  await adapter.initialize();
  const staleRead = adapter.readSessionLiveSnapshot(sessionId);
  await oldObserveReady;
  first.disconnect();
  await waitForTest(() => adapter.snapshot().state === 'uninitialized');
  await adapter.initialize();
  const fresh = await adapter.readSessionLiveSnapshot(sessionId);
  assert.equal(fresh.cursor.runtimeId, 'rt_observation_new');

  releaseOldObserve();
  await assert.rejects(staleRead, /connection changed/i);
  assert.equal(adapter.snapshot().identity?.runtimeId, 'rt_observation_new');
  await adapter.close();
});

test('a quiescent live snapshot read retires observation and reuses its terminal cache', async () => {
  let persistedReads = 0;
  setSessionStoreImpl({
    listSessions: async () => [],
    deleteSession: async () => ({ ok: true }),
    loadSession: async (sessionId) => {
      persistedReads += 1;
      return { sessionId, title: '', messages: [], gitRoot: 'C:\\repo', tag: 'code' } as never;
    },
    watchSessions: () => ({ close() {} }),
  } as SessionStoreImpl);
  const fake = createFakeRuntime();
  fake.sessions.add('s_terminal_cache');
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await adapter.initialize();
  assert.equal((await adapter.readSessionLiveSnapshot('s_terminal_cache')).activeRun, undefined);
  assert.equal(fake.calls.observationCloses, 1);
  persistedReads = 0;
  assert.equal((await adapter.readSessionLiveSnapshot('s_terminal_cache')).activeRun, undefined);
  assert.equal(persistedReads, 0, 'fresh Runtime profile ownership avoids persisted history');
  assert.deepEqual(fake.calls.observed, ['s_terminal_cache']);
  await adapter.close();
});

test('cached idle snapshot ownership rejects an external retag without a profile refresh', async () => {
  const records = new Map<string, Readonly<Record<string, unknown>>>([
    ['s_cached_retag', { title: '', messages: [], gitRoot: 'C:\\repo', tag: 'code' }],
  ]);
  let notifySessionChange:
    | ((event: { kind: 'change' | 'add' | 'remove'; sessionId: string }) => void)
    | undefined;
  setSessionStoreImpl({
    listSessions: async () => [],
    deleteSession: async () => ({ ok: true }),
    loadSession: async (sessionId) => (records.get(sessionId) ?? null) as never,
    watchSessions: (callback) => {
      notifySessionChange = callback;
      return { close() {} };
    },
  } as SessionStoreImpl);
  const fake = createFakeRuntime();
  fake.sessions.add('s_cached_retag');
  const controller = new RuntimeProjectionController(
    createPendingSdkRuntimeProjection(100).profileSnapshot(),
  );
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
    projectionController: controller,
  });

  await adapter.initialize();
  await adapter.readSessionLiveSnapshot('s_cached_retag');
  records.set('s_cached_retag', {
    title: '',
    messages: [],
    gitRoot: 'C:\\repo',
    tag: 'partner',
  });
  notifySessionChange?.({ kind: 'change', sessionId: 's_cached_retag' });

  await assert.rejects(
    adapter.readSessionLiveSnapshot('s_cached_retag'),
    (error: unknown) =>
      error instanceof Error &&
      (error as Error & { code?: string }).code === 'session_identity_conflict',
  );
  assert.equal(fake.calls.observationCloses, 1);
  assert.throws(
    () => controller.sessionLiveSnapshot('s_cached_retag'),
    RuntimeProjectionUnavailableError,
  );
  await adapter.close();
});

test('a Runtime profile read refreshes status instead of returning a stale main cache', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_profile_refresh');
  const originalSnapshot = fake.runtime.status.snapshot.bind(fake.runtime.status);
  let active = true;
  let snapshotReads = 0;
  fake.runtime.status.snapshot = async () => {
    snapshotReads += 1;
    return {
      ...(await originalSnapshot()),
      runs: active
        ? [
            {
              runId: 'run_profile_refresh',
              sessionId: 's_profile_refresh',
              phase: 'running' as const,
              provider: 'anthropic',
              mode: 'managed_task' as const,
              startedAt: '2026-08-05T01:00:00.000Z',
            },
          ]
        : [],
    };
  };
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await adapter.initialize();
  assert.equal(
    (await adapter.readRuntimeProfileSnapshot()).sessions[0]?.activeRun?.runId,
    'run_profile_refresh',
  );
  active = false;
  assert.equal((await adapter.readRuntimeProfileSnapshot()).sessions[0]?.activeRun, undefined);
  assert.ok(snapshotReads >= 3);
  await adapter.close();
});

test('out-of-page active profile rows preserve persisted surface identity for both products', async () => {
  const records = new Map<string, Readonly<Record<string, unknown>>>([
    ['s_out_of_page_coder', { title: '', messages: [], gitRoot: 'C:\\repo', tag: 'code' }],
    ['s_out_of_page_partner', { title: '', messages: [], gitRoot: 'C:\\repo', tag: 'partner' }],
  ]);
  let persistedReads = 0;
  setSessionStoreImpl({
    listSessions: async () => [],
    deleteSession: async () => ({ ok: true }),
    loadSession: async (sessionId) => {
      persistedReads += 1;
      return (records.get(sessionId) as never) ?? null;
    },
    watchSessions: () => ({ close() {} }),
  } as SessionStoreImpl);
  const fake = createFakeRuntime();
  fake.runtime.status.snapshot = async () => ({
    runtimeId: 'rt_test',
    mode: 'daemon',
    profile: 'coder',
    startedAt: '2026-08-05T01:00:00.000Z',
    sessions: [],
    runs: [
      {
        runId: 'run_out_of_page_coder',
        sessionId: 's_out_of_page_coder',
        phase: 'running',
        provider: 'anthropic',
        startedAt: '2026-08-05T01:00:01.000Z',
      },
      {
        runId: 'run_out_of_page_partner',
        sessionId: 's_out_of_page_partner',
        phase: 'running',
        provider: 'anthropic',
        startedAt: '2026-08-05T01:00:02.000Z',
      },
    ],
    pendingPermissions: [],
    workflows: [],
  });
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await adapter.initialize();
  assert.deepEqual(
    (await adapter.readRuntimeProfileSnapshot()).sessions.map((session) => session.sessionId),
    ['s_out_of_page_coder', 's_out_of_page_partner'],
  );
  assert.equal(
    persistedReads,
    2,
    'the exact active Run proof is reused instead of rereading an actively written Session',
  );
  await adapter.close();
});

test('a newer profile terminal invalidates an older retired live cache', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_terminal_advanced');
  const originalSnapshot = fake.runtime.status.snapshot.bind(fake.runtime.status);
  let terminalAdvanced = false;
  fake.runtime.status.snapshot = async () => ({
    ...(await originalSnapshot()),
    runs: terminalAdvanced
      ? [
          {
            runId: 'run_new_terminal',
            sessionId: 's_terminal_advanced',
            phase: 'completed' as const,
            provider: 'anthropic',
            mode: 'managed_task' as const,
            startedAt: '2026-08-05T01:00:00.000Z',
            endedAt: '2026-08-05T01:00:01.000Z',
          },
        ]
      : [],
  });
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await adapter.initialize();
  await adapter.readSessionLiveSnapshot('s_terminal_advanced');
  assert.equal(fake.calls.observationCloses, 1);
  terminalAdvanced = true;
  assert.equal(
    (await adapter.readRuntimeProfileSnapshot()).sessions[0]?.lastTerminalRun?.runId,
    'run_new_terminal',
  );
  await adapter.readSessionLiveSnapshot('s_terminal_advanced');
  assert.deepEqual(fake.calls.observed, ['s_terminal_advanced', 's_terminal_advanced']);
  await adapter.close();
});

test('run status and Stop bypass a history boundary that is busy with active Session writes', async () => {
  setSessionStoreImpl({
    listSessions: async () => [],
    deleteSession: async () => ({ ok: true }),
    loadSession: async () => {
      throw Object.assign(new Error('Session data changed during the read boundary: active.lock'), {
        code: 'data_changed',
      });
    },
    watchSessions: () => ({ close() {} }),
  } as SessionStoreImpl);
  const fake = createFakeRuntime();
  fake.sessions.add('s_1');
  fake.sessionStatuses.set('s_1', {
    sessionId: 's_1',
    runtimeId: 'rt_test',
    phase: 'running',
    observedAt: '2026-08-01T04:00:00.000Z',
    runId: 'run_active_writer',
  });
  fake.runtime.runs.list = async () => [
    {
      runId: 'run_active_writer',
      sessionId: 's_1',
      phase: 'running',
      provider: 'anthropic',
      mode: 'managed_task',
      startedAt: '2026-08-01T04:00:00.000Z',
    },
  ];
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await adapter.initialize();
  assert.equal(await adapter.findActiveRunId('s_1'), 'run_active_writer');
  assert.equal(await adapter.abortSessionRun('s_1'), true);

  assert.deepEqual(fake.calls.aborted, ['run_active_writer']);
  assert.deepEqual(fake.calls.loaded, []);
  await adapter.close();
});

test('an exact Run Stop never retargets through the Session run list', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_1');
  fake.runtime.runs.list = async () => {
    throw new Error('exact Stop must not resolve a replacement Run');
  };
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  assert.equal(await adapter.abortSessionRun('s_1', 'run_visible'), true);
  assert.deepEqual(fake.calls.aborted, ['run_visible']);
  await adapter.close();
});

test('an exact queued Run Stop does not abort or retarget the active Run', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_1');
  fake.runtime.runs.get = async (runId: string) => ({
    runId,
    sessionId: 's_1',
    phase: 'queued' as const,
    provider: 'anthropic',
    startedAt: '2026-08-09T00:00:00.000Z',
  });
  fake.runtime.runs.list = async () => {
    throw new Error('exact queued Stop must not retarget the active Run');
  };
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  assert.equal(await adapter.abortSessionRun('s_1', 'run_queued'), false);
  assert.deepEqual(fake.calls.aborted, []);
  await adapter.close();
});

test('an exact unknown active Run Stop remains deliverable', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_1');
  fake.runtime.runs.get = async (runId: string) => ({
    runId,
    sessionId: 's_1',
    phase: 'unknown' as const,
    provider: 'anthropic',
    startedAt: '2026-08-09T00:00:00.000Z',
  });
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  assert.equal(await adapter.abortSessionRun('s_1', 'run_unknown'), true);
  assert.deepEqual(fake.calls.aborted, ['run_unknown']);
  await adapter.close();
});

test('an exact Run Stop rejects a foreign Session before aborting it', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_1');
  fake.runtime.runs.get = async (runId: string) => ({
    runId,
    sessionId: 's_other',
    phase: 'running' as const,
    provider: 'anthropic',
    startedAt: '2026-08-09T00:00:00.000Z',
  });
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await assert.rejects(
    adapter.abortSessionRun('s_1', 'run_foreign'),
    /different Session identity/i,
  );

  assert.deepEqual(fake.calls.aborted, []);
  await adapter.close();
});

test('a working Run in the Session view is positive Stop evidence without waiting for events', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_active_observed');
  fake.publishView('s_active_observed', {
    runs: [
      { runId: 'run_done', phase: 'completed', provider: 'anthropic' },
      { runId: 'run_active_observed', phase: 'running', provider: 'anthropic' },
      { runId: 'run_waiting_turn', phase: 'queued', provider: 'anthropic' },
    ],
  });
  fake.runtime.sessions.status = async () => {
    throw new Error('active observation should avoid a redundant status read');
  };
  fake.runtime.runs.list = async () => {
    throw new Error('positive view evidence should avoid the run index');
  };
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await adapter.initialize();
  await adapter.ensureObserved('s_active_observed');
  const state = (
    adapter as unknown as {
      observations: Map<string, { productViewQueue: Promise<void> }>;
    }
  ).observations.get('s_active_observed');
  assert.ok(state);
  // Nothing the view shows next gets committed; the working Run is read from the view itself.
  state.productViewQueue = new Promise<void>(() => undefined);

  assert.equal(adapter.activeRunId('s_active_observed'), 'run_active_observed');
  assert.equal(await adapter.findActiveRunId('s_active_observed'), 'run_active_observed');
  fake.publishView('s_active_observed', {
    runs: [{ runId: 'run_next', phase: 'waiting_permission', provider: 'anthropic' }],
  });
  assert.equal(await adapter.findActiveRunId('s_active_observed'), 'run_next');
  assert.deepEqual(fake.calls.sessionStatuses, []);
  await adapter.close();
});

test('an idle observation confirms negative active-Run evidence through the run index', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_observed_idle');
  fake.runtime.sessions.status = async () => {
    throw Object.assign(new Error('idle observation should avoid canonical Session status'), {
      code: 'data_changed',
    });
  };
  let lateActiveRun = false;
  let runIndexReads = 0;
  fake.runtime.runs.list = async () => {
    runIndexReads += 1;
    return lateActiveRun
      ? [
          {
            runId: 'run_admitted_after_idle_cursor',
            sessionId: 's_observed_idle',
            phase: 'running' as const,
            provider: 'anthropic',
            mode: 'managed_task' as const,
            startedAt: '2026-08-05T12:00:00.000Z',
          },
        ]
      : [];
  };
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await adapter.initialize();
  await adapter.ensureObserved('s_observed_idle');

  assert.equal(await adapter.findActiveRunId('s_observed_idle'), undefined);
  lateActiveRun = true;
  assert.equal(await adapter.findActiveRunId('s_observed_idle'), 'run_admitted_after_idle_cursor');
  assert.equal(runIndexReads, 2);
  assert.deepEqual(fake.calls.sessionStatuses, []);
  await adapter.close();
});

test('Stop reports Runtime unavailability instead of claiming that no active Run exists', async () => {
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => {
      throw new Error('daemon unavailable');
    },
    identityStore: testIdentityStore,
  });

  await assert.rejects(adapter.abortSessionRun('s_unavailable'), /daemon unavailable/i);
  await adapter.close();
});

test('run status and Stop reject cross-Session daemon identities before any side effect', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_1');
  fake.runtime.runs.list = async () => [
    {
      runId: 'run_other',
      sessionId: 's_other',
      phase: 'running',
      provider: 'anthropic',
      mode: 'managed_task',
      startedAt: '2026-08-01T04:00:00.000Z',
    },
  ];
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await adapter.initialize();
  await assert.rejects(adapter.findActiveRunId('s_1'), /different Session identity/i);
  await assert.rejects(adapter.abortSessionRun('s_1'), /different Session identity/i);
  assert.deepEqual(fake.calls.aborted, []);

  await adapter.close();
});

test('ensureSession prefers workspaceRoot and falls back to gitRoot for project identity', async () => {
  installPersistedSessionLookup();
  const fake = createFakeRuntime();
  const workspaceRoot = path.resolve('fixtures', 'repo', 'app');
  const gitRoot = path.dirname(workspaceRoot);
  fake.sessions.add('s_workspace');
  fake.sessionRecords.set('s_workspace', {
    id: 's_workspace',
    title: '',
    workspaceRoot: `${workspaceRoot}${path.sep}`,
    gitRoot,
    surface: 'space-desktop',
  });
  fake.sessions.add('s_git_only');
  fake.sessionRecords.set('s_git_only', {
    id: 's_git_only',
    title: '',
    gitRoot,
    surface: 'space-desktop',
  });
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  assert.equal(
    await adapter.ensureSession({
      sessionId: 's_workspace',
      projectRoot: workspaceRoot,
      surface: 'code',
      ephemeral: false,
    }),
    false,
  );
  assert.equal(
    await adapter.ensureSession({
      sessionId: 's_git_only',
      projectRoot: gitRoot,
      surface: 'code',
      ephemeral: false,
    }),
    false,
  );
});

test('ensureSession admits an active verified profile without crossing its persisted writer', async () => {
  let persistedReads = 0;
  setSessionStoreImpl({
    listSessions: async () => [],
    deleteSession: async () => ({ ok: true }),
    loadSession: async () => {
      persistedReads += 1;
      throw Object.assign(new Error('active Session writer'), { code: 'data_changed' });
    },
    watchSessions: () => ({ close() {} }),
  } as SessionStoreImpl);
  const fake = createFakeRuntime();
  fake.sessions.add('s_active_profile');
  fake.sessionRecords.set('s_active_profile', {
    id: 's_active_profile',
    title: '',
    workspaceRoot: 'C:\\repo',
    gitRoot: 'C:\\repo',
    surface: 'code',
  });
  const originalSnapshot = fake.runtime.status.snapshot.bind(fake.runtime.status);
  fake.runtime.status.snapshot = async () => ({
    ...(await originalSnapshot()),
    runs: [
      {
        runId: 'run_active_profile',
        sessionId: 's_active_profile',
        phase: 'running' as const,
        provider: 'anthropic',
        mode: 'managed_task' as const,
        startedAt: '2026-08-05T01:00:00.000Z',
      },
    ],
  });
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await adapter.initialize();
  assert.equal(
    await adapter.ensureSession({
      sessionId: 's_active_profile',
      projectRoot: 'C:\\repo',
      surface: 'code',
      ephemeral: false,
    }),
    false,
  );
  assert.equal(persistedReads, 0);
  await adapter.close();
});

test('ensureSession fails closed when an existing Session has no project identity', async () => {
  installPersistedSessionLookup();
  const fake = createFakeRuntime();
  fake.sessions.add('s_legacy_missing_root');
  fake.sessionRecords.set('s_legacy_missing_root', {
    id: 's_legacy_missing_root',
    title: '',
    surface: 'space-desktop',
  });
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await assert.rejects(
    adapter.ensureSession({
      sessionId: 's_legacy_missing_root',
      projectRoot: 'C:\\repo',
      surface: 'code',
      ephemeral: false,
    }),
    (error: unknown) =>
      error instanceof Error &&
      (error as Error & { code?: string }).code === 'session_identity_conflict' &&
      /no workspaceRoot or gitRoot/i.test(error.message),
  );
});

test('a draft the Host lost before its first input is made again under its id and work mode', async () => {
  const first = createFakeRuntime('rt_draft_first');
  const second = createFakeRuntime('rt_draft_second');
  let factoryCalls = 0;
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => (factoryCalls++ === 0 ? first.runtime : second.runtime),
    identityStore: testIdentityStore,
  });
  try {
    await adapter.initialize();
    const sessionId = await adapter.createSession(
      { projectRoot: 'C:\\repo', surface: 'code', ephemeral: false },
      'agent',
      'direct',
    );
    first.disconnect();
    await waitForTest(() => adapter.snapshot().state === 'uninitialized');
    await adapter.initialize();
    const identity = {
      sessionId,
      projectRoot: 'C:\\repo',
      surface: 'code' as const,
      ephemeral: false,
    };
    assert.equal(await adapter.ensureSession(identity), true);
    const [sent] = first.calls.created as Array<Readonly<Record<string, unknown>>>;
    const [resent] = second.calls.created as Array<Readonly<Record<string, unknown>>>;
    assert.equal(resent?.requestId, sent?.requestId, 'the same request gives the same id');
    assert.equal(resent?.draft, true);
    const replayedSettings = (await second.runtime.sessions.getSettingsVersioned(sessionId)).value;
    assert.equal(replayedSettings.workMode, 'agent');
    assert.equal(replayedSettings.toolMode, 'direct');
    assert.equal(await adapter.ensureSession(identity), false);
  } finally {
    await adapter.close();
  }
});

test('session recovery uses the Run index and support diagnostics without a durable load', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_recovery');
  let runPhase = 'running';
  const host = createFakeHostClient({
    'run.list': () => ({
      items: [
        {
          id: 'run_recovery',
          sessionId: 's_recovery',
          phase: runPhase,
          provider: 'anthropic',
          ...(runPhase === 'completed'
            ? { outcome: { status: 'completed', effects: 'none', code: 'done' } }
            : {}),
        },
      ],
    }),
    'session.diagnostics': (params) => ({
      diagnostics: {
        runtimeId: 'rt_test',
        sessionId: (params as { sessionId: string }).sessionId,
        run: { phase: 'running', stage: 'executing' },
      },
    }),
  });
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    hostClientFactory: host.factory,
    identityStore: testIdentityStore,
  });

  assert.equal(await adapter.findActiveRunId('s_recovery'), 'run_recovery');
  const diagnostic = await adapter.diagnoseSession({
    sessionId: 's_recovery',
    runId: 'run_recovery',
    timeoutMs: 1_000,
  });
  assert.equal(diagnostic.run.phase, 'running');
  assert.equal(diagnostic.run.stage, 'executing');
  assert.deepEqual(fake.calls.loaded, []);
  assert.deepEqual(fake.calls.sessionStatuses, []);
  assert.deepEqual(host.calls, [
    { method: 'run.list', params: { sessionId: 's_recovery' } },
    { method: 'session.diagnostics', params: { sessionId: 's_recovery', runId: 'run_recovery' } },
  ]);

  runPhase = 'completed';
  assert.equal(await adapter.findActiveRunId('s_recovery'), undefined);
});

test('exact Skill admission respects inherited permissions after clearing an override', async (t) => {
  const updates: unknown[] = [];
  const host = createFakeHostClient({
    'session.settings.get': () => ({
      settings: {},
      effective: { permissionMode: 'accept-edits' },
      revision: '2',
      workModeLocked: false,
    }),
    'session.settings.update': (params) => {
      updates.push((params as { patch: unknown }).patch);
      return {};
    },
  });
  const adapter = createV2Adapter(createFakeRuntime(), host.factory);
  t.after(() => adapter.close());
  await assert.rejects(adapter.prepareSkillSettings('north', { permissionMode: 'full-access' }), {
    reason: 'denied',
  });
  assert.deepEqual(updates, []);
  await adapter.prepareSkillSettings('north', { permissionMode: 'accept-edits', model: 'local' });
  assert.deepEqual(updates, [{ model: 'local' }]);
});

test('recover an exact Skill only from a matching submitted input, never by re-submission', async (t) => {
  let input: unknown;
  const host = createFakeHostClient({
    'input.get': (params) => {
      assert.deepEqual(params, { sessionId: 'north', inputId: 'expense' });
      return { input };
    },
  });
  const adapter = createV2Adapter(createFakeRuntime(), host.factory);
  t.after(() => adapter.close());
  const recover = () => adapter.recoverSkillRun('north', 'expense');
  await adapter.initialize();
  const valid = { id: 'expense', state: 'submitted', runId: 'run' };
  for (input of [
    undefined,
    { ...valid, id: 'different' },
    { ...valid, sessionId: 'south' },
    { ...valid, state: 'expired' },
    { ...valid, state: 'queued' },
    { ...valid, runId: '  ' },
  ]) {
    assert.equal(await recover(), undefined);
  }
  input = valid;
  assert.equal(await recover(), 'run');
  assert.equal(
    host.calls.some(({ method }) => method === 'input.submit'),
    false,
  );
});

test('only a matching submitted exact Skill receipt identifies an admitted Run', async (t) => {
  const fake = createFakeRuntime();
  const sessionId = 's_1';
  fake.sessions.add(sessionId);
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  t.after(() => adapter.close());
  const skill = {
    target: { kind: 'skill', origin: 'extension', provider: 'finance', key: 'expense' } as const,
    evidence: 'proof',
  };
  for (const [index, receipt] of [
    { runId: '  ' },
    { id: 'different' },
    { state: 'queued' },
    { runId: undefined },
    { state: 'denied' },
    { state: 'expired' },
  ].entries()) {
    const inputId = `expense-${index}`;
    const calls: unknown[] = [];
    const run = adapter.startManagedRun({
      sessionId,
      inputId,
      prompt: '/review\n!expense',
      handoff: {
        skill,
        current: () => receipt.state !== 'expired',
        host: {
          connection: {},
          resolve: async () => assert.fail('must not refresh the confirmation'),
          submit: async (_client, { leases, ...request }) => {
            assert.ok(leases.credential && leases.hostTools);
            calls.push(request);
            if (receipt.state === 'denied') return { state: 'rejected', reason: 'denied' };
            return { input: { state: 'submitted', id: inputId, runId: 'run_1', ...receipt } };
          },
        },
      },
    });
    await assert.rejects(run, /unconfirmed|not admitted/);
    assert.deepEqual(
      calls,
      receipt.state === 'expired'
        ? []
        : [
            {
              requestId: inputId,
              sessionId,
              text: '/review\n!expense',
              skill,
              delivery: 'immediate',
            },
          ],
    );
    assert.equal(adapter.activeRunId(sessionId), undefined);
  }
});

test('exact Skill admission distinguishes Host refusals from uncertain outcomes', async (t) => {
  const fake = createFakeRuntime();
  const sessionId = 's_1';
  fake.sessions.add(sessionId);
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  t.after(() => adapter.close());
  for (const [code, reason, refusal] of [
    ['resync_required', 'skill_registration_changed', 'stale'],
    ['not_found', 'skill_not_found', 'stale'],
    ['conflict', 'session_busy', 'busy'],
    ['conflict', 'request_id_reused', 'denied'],
    ['forbidden', 'skill_policy_blocked', 'denied'],
    ['invalid_state', 'skill_unsupported_in_scope', 'denied'],
    ['invalid_params', 'exact_skill_unsupported', 'unsupported'],
    ['unavailable', 'skill_registry_unavailable', 'unavailable'],
    ['unknown_outcome', 'connection_closed', undefined],
    ['unavailable', 'skill_policy_blocked', undefined],
  ] as const) {
    const failure = hostError(code, reason);
    const run = adapter.startManagedRun({
      sessionId,
      inputId: `expense-${code}-${reason}`,
      prompt: '!audit',
      handoff: {
        current: () => true,
        skill: {
          target: { kind: 'skill', origin: 'extension', provider: 'finance', key: 'expense' },
          evidence: 'proof',
        },
        host: {
          connection: {},
          resolve: async () => assert.fail('must not refresh the confirmation'),
          submit: async () => {
            throw failure;
          },
        },
      },
    });
    await assert.rejects(
      run,
      refusal ? { reason: refusal } : (error: unknown) => error === failure,
    );
    assert.equal(adapter.activeRunId(sessionId), undefined);
  }
});

test('managed run tracking aborts the active Runtime run and close is idempotent', async () => {
  installPersistedSessionLookup();
  const fake = createFakeRuntime();
  fake.sessions.add('s_1');
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  await adapter.ensureSession({
    sessionId: 's_1',
    projectRoot: 'C:\\repo',
    surface: 'code',
    ephemeral: false,
  });

  const handle = await adapter.startManagedRun({
    sessionId: 's_1',
    prompt: 'hello',
    mode: 'managed_task',
    options: { provider: 'anthropic' },
  });
  assert.equal(handle.runId, 'run_1');
  assert.equal(adapter.activeRunId('s_1'), 'run_1');
  assert.equal(await adapter.abortSessionRun('s_1'), true);
  assert.deepEqual(fake.calls.aborted, ['run_1']);
  await handle.result;
  assert.equal(adapter.activeRunId('s_1'), undefined);

  await adapter.close();
  await adapter.close();
  assert.equal(fake.calls.close, 1);
  assert.deepEqual(fake.calls.hostToolRevokes, []);
});

test('confirmed Session Stop releases only its bound Run before the result stream settles', async (t) => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_1');
  const stopped = new Set<string>();
  const readRun = fake.runtime.runs.get;
  fake.runtime.runs.get = async (runId) =>
    stopped.has(runId) ? { ...(await readRun(runId)), phase: 'interrupted' } : readRun(runId);
  fake.runtime.sessions.cancel = async (input) => {
    if (input.expectedRunId) stopped.add(input.expectedRunId);
    return {
      ...input,
      frontier: 1,
      receipts: [
        {
          runId: input.expectedRunId,
          sessionId: 's_1',
          accepted: true,
          state: 'confirmed',
          outcome: 'interrupted',
          phase: 'interrupted',
          revision: 1,
        },
      ],
    };
  };
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  t.after(() => adapter.close());
  const first = await adapter.startManagedRun({ sessionId: 's_1', prompt: 'first' });
  await adapter.cancelSessionRuns('s_1', first.runId);
  assert.equal(adapter.activeRunId('s_1'), undefined);
  const next = await adapter.startManagedRun({ sessionId: 's_1', prompt: 'next' });
  await adapter.cancelSessionRuns('s_1', first.runId);
  assert.equal(adapter.activeRunId('s_1'), next.runId);
  await fake.runtime.runs.abort(first.runId);
  await first.result;
  assert.equal(adapter.activeRunId('s_1'), next.runId);
});

test('unconfirmed or nonterminal Session Stop keeps the bound Run admission hint', async (t) => {
  for (const [state, phase] of [
    ['unknown', 'running'],
    ['unknown', 'cancelled'],
    ['confirmed', 'running'],
  ] as const) {
    const fake = createFakeRuntime();
    fake.sessions.add('s_1');
    fake.runtime.sessions.cancel = async (input) => ({
      ...input,
      frontier: 1,
      receipts: [
        {
          runId: input.expectedRunId,
          sessionId: 's_1',
          accepted: true,
          state,
          outcome: 'unknown',
          phase,
          revision: 1,
        },
      ],
    });
    const adapter = new RuntimeHostAdapter({
      profileRoot: path.resolve('C:\\isolated-profile'),
      runtimeFactory: async () => fake.runtime,
      identityStore: testIdentityStore,
    });
    t.after(() => adapter.close());
    const first = await adapter.startManagedRun({ sessionId: 's_1', prompt: 'first' });
    await adapter.cancelSessionRuns('s_1', first.runId);
    assert.equal(adapter.activeRunId('s_1'), first.runId, `${state}/${phase}`);
  }
});

test('same-session starts are delegated to daemon ordering instead of rejected locally', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_1');
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  await adapter.initialize();

  const firstStart = adapter.startManagedRun({
    sessionId: 's_1',
    prompt: 'first',
    options: { provider: 'anthropic' },
  });
  const secondStart = adapter.startManagedRun({
    sessionId: 's_1',
    prompt: 'second',
    options: { provider: 'anthropic' },
  });
  const [first, second] = await Promise.all([firstStart, secondStart]);
  assert.equal(fake.calls.started.length, 2);
  assert.notEqual(first.runId, second.runId);
});

test('close racing initialization closes the late Runtime exactly once', async () => {
  const fake = createFakeRuntime();
  let releaseFactory: ((runtime: FixtureRuntime) => void) | undefined;
  let signalFactoryStarted: (() => void) | undefined;
  const factoryStarted = new Promise<void>((resolve) => {
    signalFactoryStarted = resolve;
  });
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: () =>
      new Promise<FixtureRuntime>((resolve) => {
        releaseFactory = resolve;
        signalFactoryStarted?.();
      }),
    identityStore: testIdentityStore,
  });

  const initialization = adapter.initialize();
  await factoryStarted;
  const closing = adapter.close();
  assert.ok(releaseFactory);
  releaseFactory(fake.runtime);
  await Promise.all([initialization, closing]);

  assert.equal(adapter.snapshot().state, 'closed');
  assert.equal(adapter.hasReadyRuntime(), false);
  assert.equal(fake.calls.close, 1);
});

test('initialization accepts any Runtime identity version that negotiates required capabilities', async () => {
  const fake = createFakeRuntime();
  (fake.runtime.identity as { version: string }).version = '0.7.77';
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await adapter.initialize();
  assert.equal(adapter.snapshot().state, 'ready');
  assert.equal(adapter.snapshot().identity?.version, '0.7.77');
  await adapter.close();
});

test('Space reuses a retained Host without imposing interactive idle exit on it', async () => {
  const fake = createFakeRuntime();
  delete (fake.runtime.capabilities as Record<string, unknown>).daemonOrphanExit;
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  try {
    await adapter.initialize();
    assert.equal(adapter.snapshot().state, 'ready');
    assert.equal(fake.calls.close, 0);
  } finally {
    await adapter.close();
  }
  assert.equal(fake.calls.close, 1);
});

test('the Session view is visible before Actor bootstrap can block observation', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_buffered_before_actor');
  fake.publishView('s_buffered_before_actor', {
    runs: [{ runId: 'run_buffered_before_actor', phase: 'running', provider: 'anthropic' }],
  });
  const agents = fake.runtime.agents as unknown as {
    tree(sessionId: string): Promise<AgentTreeSnapshot>;
  };
  const originalTree = agents.tree.bind(agents);
  let signalTreeStarted!: () => void;
  const treeStarted = new Promise<void>((resolve) => {
    signalTreeStarted = resolve;
  });
  let releaseTree!: () => void;
  const treeRelease = new Promise<void>((resolve) => {
    releaseTree = resolve;
  });
  agents.tree = async (sessionId) => {
    signalTreeStarted();
    await treeRelease;
    return originalTree(sessionId);
  };
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  const opening = adapter.ensureObserved('s_buffered_before_actor');
  await treeStarted;
  try {
    const snapshot = await adapter.readSessionLiveSnapshot('s_buffered_before_actor');
    assert.equal(snapshot.activeRun?.runId, 'run_buffered_before_actor');
  } finally {
    releaseTree();
    await opening;
    await adapter.close();
  }
});

test('session settings use revisioned CAS and send only what changed', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_1');
  const shellExecution = {
    version: 1 as const,
    shell: { kind: 'pwsh' as const, executable: 'C:\\Program Files\\PowerShell\\pwsh.exe' },
  };
  fake.settings.set('s_1', {
    revision: 2,
    value: { provider: 'anthropic', shellExecution },
  });
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await adapter.updateSessionSettings('s_1', { provider: 'anthropic' });
  assert.equal(fake.calls.settingsUpdates.length, 0);
  await adapter.updateSessionSettings('s_1', { model: null, effort: null });
  assert.equal(
    fake.calls.settingsUpdates.length,
    0,
    'clearing already-absent values must not consume a settings revision',
  );
  await adapter.updateSessionSettings('s_1', {
    model: 'claude-next',
    shellExecution: structuredClone(shellExecution),
  });
  assert.deepEqual(
    fake.calls.settingsUpdates,
    [{ sessionId: 's_1', patch: { model: 'claude-next' }, options: { expectedRevision: 2 } }],
    'an unchanged shell is not written again',
  );

  await adapter.updateSessionSettings('s_1', { model: null, effort: null });
  assert.deepEqual(fake.calls.settingsUpdates.at(-1), {
    sessionId: 's_1',
    patch: { model: null },
    options: { expectedRevision: 3 },
  });
  assert.equal(fake.settings.get('s_1')?.value.model, undefined);
});

test('an unchanged settings patch is answered by the observed settings without a Host read', async () => {
  let rejectPersistedRead = false;
  let persistedReads = 0;
  setSessionStoreImpl({
    listSessions: async () => [],
    deleteSession: async () => ({ ok: true }),
    loadSession: async (sessionId) => {
      persistedReads += 1;
      if (rejectPersistedRead) {
        throw Object.assign(new Error('active Session writer'), { code: 'data_changed' });
      }
      return { sessionId, title: '', messages: [], gitRoot: 'C:\\repo', tag: 'code' } as never;
    },
    watchSessions: () => ({ close() {} }),
  } as SessionStoreImpl);
  const fake = createFakeRuntime();
  fake.sessions.add('s_observed_settings');
  const shellExecution = {
    version: 1 as const,
    shell: { kind: 'pwsh' as const, executable: 'C:\\Program Files\\PowerShell\\pwsh.exe' },
    environment: { inherit: 'filtered' as const },
  };
  fake.settings.set('s_observed_settings', {
    revision: 7,
    value: {
      provider: 'anthropic',
      shellExecution,
      autoModeClassifierModel: 'anthropic:classifier',
    },
  });
  let settingsReads = 0;
  fake.runtime.sessions.getSettingsVersioned = async () => {
    settingsReads += 1;
    throw Object.assign(new Error('active Session changed during settings read'), {
      code: 'data_changed',
    });
  };
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await adapter.initialize();
  await adapter.ensureObserved('s_observed_settings');
  const observed = (
    adapter as unknown as {
      observations: Map<string, { eventQueue: Promise<void>; settingsSync: Promise<void> }>;
    }
  ).observations.get('s_observed_settings');
  assert.ok(observed);
  // The install-time copy of the Host's settings fails here; Space keeps its own.
  await observed.settingsSync.catch(() => undefined);
  const readsAfterObservation = persistedReads;
  const settingsReadsAfterObservation = settingsReads;
  rejectPersistedRead = true;
  observed.eventQueue = new Promise<void>(() => undefined);
  await adapter.updateSessionSettings('s_observed_settings', {
    provider: 'anthropic',
    shellExecution: structuredClone(shellExecution),
  });

  assert.equal(settingsReads, settingsReadsAfterObservation);
  assert.equal(persistedReads, readsAfterObservation);
  assert.deepEqual(fake.calls.settingsUpdates, []);
  await adapter.close();
});

test('the latest view settings decide which settings patch changes nothing', async () => {
  const fake = createFakeRuntime();
  const sessionId = 's_view_settings';
  fake.sessions.add(sessionId);
  const autoModeSettings = { autoModeClassifierModel: 'anthropic:classifier' };
  fake.settings.set(sessionId, {
    revision: 7,
    value: { provider: 'anthropic', ...autoModeSettings },
  });
  let publish: Parameters<FixtureRuntime['sessions']['observeView']>[1] | undefined;
  const observeView = fake.runtime.sessions.observeView.bind(fake.runtime.sessions);
  fake.runtime.sessions.observeView = async (id, listener, ...rest) => {
    publish = listener;
    return observeView(id, listener, ...rest);
  };
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await adapter.initialize();
  await adapter.ensureObserved(sessionId);
  await adapter.updateSessionSettings(sessionId, { provider: 'anthropic' });
  assert.deepEqual(fake.calls.settingsUpdates, []);
  fake.settings.set(sessionId, { revision: 8, value: { provider: 'openai', ...autoModeSettings } });
  publish!({
    session: { id: sessionId, title: '' },
    queue: [],
    items: [],
    interactions: [],
    runs: [],
    settings: { provider: 'openai', ...autoModeSettings },
  });
  await adapter.updateSessionSettings(sessionId, { provider: 'anthropic' });

  assert.deepEqual(fake.calls.settingsUpdates, [
    { sessionId, patch: { provider: 'anthropic' }, options: { expectedRevision: 8 } },
  ]);
  assert.equal(fake.settings.get(sessionId)?.value.provider, 'anthropic');
  await adapter.close();
});

test('Space copies each v2 settings revision of a Session once, in order', async (t) => {
  let writes = 0;
  class CountingRuntimeStore extends SessionRuntimeStore {
    override async set(): Promise<boolean> {
      writes += 1;
      return true;
    }
  }

  const sessionId = 's_v2_settings_copy';
  await kodaxHost.disposeAll();
  setSessionRuntimeStoreForTesting(new CountingRuntimeStore(path.resolve('C:\\unused')));
  t.after(async () => {
    setSessionRuntimeStoreForTesting(null);
    await kodaxHost.disposeAll();
  });
  kodaxHost.createSession({
    existingSessionId: sessionId,
    projectRoot: path.resolve('C:\\project'),
    provider: 'anthropic',
    permissionMode: 'auto',
  });

  const fake = createFakeRuntime('rt_v2_settings_copy');
  fake.sessions.add(sessionId);
  fake.settings.set(sessionId, { revision: 1, value: { provider: 'anthropic', effort: 'low' } });
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  try {
    await adapter.ensureObserved(sessionId);
    const internals = adapter as unknown as {
      observations: Map<string, { settingsSync: Promise<void> }>;
      syncSpaceSessionSettings(state: { settingsSync: Promise<void> }): void;
    };
    const state = internals.observations.get(sessionId);
    assert.ok(state);
    await state.settingsSync;
    assert.equal(kodaxHost.get(sessionId)?.provider, 'anthropic');
    const writesAtRevision1 = writes;

    fake.settings.set(sessionId, {
      revision: 2,
      value: { provider: 'openai', effort: 'high', permissionMode: 'plan' },
    });
    internals.syncSpaceSessionSettings(state);
    internals.syncSpaceSessionSettings(state);
    await state.settingsSync;

    assert.equal(kodaxHost.get(sessionId)?.provider, 'openai');
    assert.equal(kodaxHost.get(sessionId)?.permissionMode, 'plan');
    assert.equal(writes, writesAtRevision1 + 1, 'revision 2 is copied once');
  } finally {
    await adapter.close();
  }
});

test('switching back to Plan reaches the Host before the view catches up', async () => {
  const fake = createFakeRuntime();
  const sessionId = 's_permission_switch_back';
  fake.sessions.add(sessionId);
  fake.settings.set(sessionId, { revision: 1, value: { permissionMode: 'plan' } });
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  try {
    await adapter.ensureObserved(sessionId);
    await adapter.updateSessionSettings(sessionId, { permissionMode: 'full-access' });
    assert.equal(fake.settings.get(sessionId)?.value.permissionMode, 'full-access');
    await adapter.updateSessionSettings(sessionId, { permissionMode: 'plan' });
    assert.equal(fake.settings.get(sessionId)?.value.permissionMode, 'plan');
  } finally {
    await adapter.close();
  }
});

test('concurrent session settings updates serialize their revisioned CAS writes', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_1');
  fake.settings.set('s_1', { revision: 2, value: {} });
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await Promise.all([
    adapter.updateSessionSettings('s_1', { permissionMode: 'auto' }),
    adapter.updateSessionSettings('s_1', { model: 'claude-next' }),
  ]);

  assert.deepEqual(
    fake.calls.settingsUpdates.map(({ options }) => options.expectedRevision),
    [2, 3],
  );
  assert.deepEqual(fake.settings.get('s_1'), {
    revision: 4,
    value: { permissionMode: 'auto', model: 'claude-next' },
  });
});

test('session settings reach a Coder draft before its first send', async () => {
  const fake = createFakeRuntime();
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  const patch = {
    provider: 'openai',
    model: 'gpt-5.4',
    effort: 'auto',
    permissionMode: 'accept-edits' as const,
  };

  const projectRoot = path.resolve('C:\\project');
  const sessionId = await adapter.createSession({ projectRoot, surface: 'code', ephemeral: false });
  await adapter.updateSessionSettings(sessionId, patch, {
    sessionId,
    projectRoot,
    surface: 'code',
    ephemeral: false,
  });

  assert.equal(fake.calls.created.length, 1);
  assert.deepEqual(fake.calls.settingsUpdates, [
    {
      sessionId,
      // The Host supplies the Auto reviewer default from its own config (SDK Issue 469).
      patch,
      options: { expectedRevision: 0 },
    },
  ]);
});

test('session settings retry a stale revision and preserve a concurrent client update', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_1');
  fake.settings.set('s_1', { revision: 0, value: {} });
  const update = fake.runtime.sessions.updateSettingsVersioned.bind(fake.runtime.sessions);
  let raced = false;
  fake.runtime.sessions.updateSettingsVersioned = async (sessionId, patch, options) => {
    if (!raced) {
      raced = true;
      fake.settings.set(sessionId, {
        revision: 1,
        value: {
          autoModeClassifierModel: 'other-client:classifier',
        },
      });
      throw hostError('conflict', 'revision_mismatch');
    }
    return update(sessionId, patch, options);
  };
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await adapter.updateSessionSettings('s_1', { permissionMode: 'auto' });

  assert.deepEqual(fake.settings.get('s_1'), {
    revision: 2,
    value: {
      autoModeClassifierModel: 'other-client:classifier',
      permissionMode: 'auto',
    },
  });
  assert.deepEqual(fake.calls.settingsUpdates.at(-1), {
    sessionId: 's_1',
    patch: { permissionMode: 'auto' },
    options: { expectedRevision: 1 },
  });
});

test('manual Runtime compaction binds and revokes an operation-scoped credential lease', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_compact');
  let credentialReads = 0;
  const operationId = 'host-selected-compaction';
  const answers: Array<string | undefined> = [];
  fake.runtime.sessions.compact = async (input) => {
    fake.calls.compacted.push(input);
    const leaseId = input.credential?.leaseId ?? '';
    const ask = (fields: Readonly<Record<string, unknown>>) =>
      v2Broker({
        requestId: 'credential_request_1',
        leaseId,
        provider: 'anthropic',
        sessionId: 's_compact',
        target: { kind: 'operation', operationId, operation: 'session.compact' },
        purpose: 'compaction',
        ...fields,
      });
    answers.push(
      await ask({}),
      await ask({ sessionId: 's_other' }),
      await ask({ purpose: 'utility' }),
      await ask({
        target: { kind: 'operation', operationId: 'other', operation: 'session.compact' },
      }),
    );
    return { compacted: true, tokensBefore: 200, tokensAfter: 80, messages: [] };
  };
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
    credentialResolver: async (provider) => {
      credentialReads += 1;
      return provider === 'anthropic' ? 'compact-secret-from-keychain' : undefined;
    },
  });

  const result = await adapter.compactSession({
    sessionId: 's_compact',
    provider: 'anthropic',
  });

  assert.equal(result.compacted, true);
  const lease = lastV2Lease('credential');
  assert.match(lease.id, /^space-compaction-/);
  assert.deepEqual(lease.providers, ['anthropic']);
  const compactInput = fake.calls.compacted[0] as {
    credential?: { leaseId: string; mode: string; providers: readonly string[] };
  };
  assert.deepEqual(compactInput.credential, {
    leaseId: lease.id,
    mode: 'scoped',
    providers: ['anthropic'],
  });
  assert.deepEqual(answers, ['compact-secret-from-keychain', undefined, undefined, undefined]);
  assert.equal(credentialReads, 1, 'only the one valid request read the key');
  assert.equal(v2Revoked.at(-1), lease.id);
  await adapter.close();
});

test('failed manual Runtime compaction revokes its operation-scoped credential lease', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_compact_failure');
  fake.runtime.sessions.compact = async () => {
    throw new Error('compaction failed');
  };
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
    credentialResolver: async () => 'compact-secret-from-keychain',
  });

  await assert.rejects(
    adapter.compactSession({ sessionId: 's_compact_failure', provider: 'anthropic' }),
    /compaction failed/,
  );

  assert.equal(v2Revoked.at(-1), lastV2Lease('credential').id);
  await adapter.close();
});

test('Coder commands and reviews run on the v2 Host under the Session leases', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_1');
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
    credentialResolver: async (provider) => `${provider}-secret-from-keychain`,
  });
  v2Commands.length = 0;
  const project = 'C:\\repo';

  const done = await adapter.executeProductCommand({
    sessionId: 's_1',
    projectRoot: project,
    name: 'init',
    args: ['--force'],
    inputId: 'space-command-1',
  });
  const review = await adapter.executeProductCommand({
    sessionId: 's_1',
    projectRoot: project,
    name: 'review',
    args: ['--staged'],
    inputId: 'space-review-1',
  });

  assert.deepEqual(done, { kind: 'completed', success: true, message: 'Done.' });
  assert.deepEqual(review, { kind: 'started', runId: 'run_review' });
  const leases = {
    credential: lastV2Lease('credential').id,
    hostTools: lastV2Lease('host_tool').id,
  };
  assert.deepEqual(v2Commands, [
    {
      method: 'command.execute',
      params: {
        requestId: 'space-command-1',
        sessionId: 's_1',
        args: ['--force'],
        leases,
        name: 'init',
      },
    },
    {
      method: 'review.start',
      params: { requestId: 'space-review-1', sessionId: 's_1', args: ['--staged'], leases },
    },
  ]);
  await adapter.close();
});

test('Space-started runs receive scoped credential and host-tool leases', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_1');
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
    credentialResolver: async (provider) => `${provider}-secret-from-keychain`,
    credentialProvidersResolver: async () => ['anthropic', 'openai'],
  });

  const handle = await adapter.startManagedRun({
    sessionId: 's_1',
    prompt: 'hello',
    options: { provider: 'anthropic' },
  });
  assert.deepEqual(fake.calls.loaded, []);
  const started = fake.calls.started[0] as Parameters<FixtureRuntime['runs']['start']>[0];
  const credential = lastV2Lease('credential');
  const tools = lastV2Lease('host_tool');
  assert.match(credential.id, /^space-credential-/);
  assert.deepEqual(started.authorization?.credential, {
    leaseId: credential.id,
    mode: 'scoped',
    providers: ['anthropic', 'openai'],
  });
  assert.deepEqual(started.authorization?.hostTools, { leaseId: tools.id });
  assert.match(started.inputId ?? '', /^space-input-/);
  assert.ok(tools.tools?.some((item) => item.name === 'create_artifact'));
  assert.ok(tools.tools?.some((item) => item.name === 'create_office_artifact'));
  const broker = v2Broker;
  const validRequest = {
    requestId: 'request_1',
    leaseId: credential.id,
    provider: 'anthropic',
    sessionId: 's_1',
    target: {
      kind: 'run' as const,
      runId: handle.runId,
    },
    purpose: 'primary' as const,
  };
  assert.equal(await broker({ ...validRequest, sessionId: 'wrong' }), undefined);
  assert.equal(
    await broker({ ...validRequest, target: { kind: 'run', runId: 'other_run' } }),
    'anthropic-secret-from-keychain',
  );
  assert.equal(
    await broker({ ...validRequest, purpose: 'compaction' }),
    'anthropic-secret-from-keychain',
  );
  assert.equal(await broker({ ...validRequest, purpose: 'workflow' }), undefined);
  assert.equal(
    await broker({
      ...validRequest,
      purpose: 'workflow',
      target: {
        kind: 'actor_turn',
        actorPath: 'agent_1',
        turnId: 'turn_1',
        parentRunId: handle.runId,
      },
    }),
    undefined,
  );
  assert.equal(
    await broker({
      ...validRequest,
      target: { ...validRequest.target, runId: 'other_run' },
    }),
    'anthropic-secret-from-keychain',
  );
  assert.equal(await broker(validRequest), 'anthropic-secret-from-keychain');
  assert.equal(
    await broker({
      ...validRequest,
      provider: 'openai',
      purpose: 'fallback',
    }),
    'openai-secret-from-keychain',
  );
  assert.equal(
    await broker({
      ...validRequest,
      purpose: 'workflow',
      target: { kind: 'workflow', workflowRunId: 'workflow_1', parentRunId: handle.runId },
    }),
    'anthropic-secret-from-keychain',
  );
  fake.pending.get(handle.runId)?.resolve({
    runId: handle.runId,
    sessionId: 's_1',
    phase: 'completed',
  });
  await handle.result;
  assert.equal(
    v2Revoked.includes(credential.id),
    false,
    'shared Session grant remains for accepted queued inputs',
  );
  await adapter.close();
});

/** The working Run of the live frame the Session view last committed. */
function projectedRunId(adapter: object, sessionId: string): string | undefined {
  return (
    adapter as {
      observations?: Map<string, { frame?: { live: { activeRun?: { runId: string } } } }>;
    }
  ).observations?.get(sessionId)?.frame?.live.activeRun?.runId;
}

/** Tells every v2 client double that it reached a Host. */
function connectV2Clients(hostId: string, draining?: true) {
  for (const listener of v2ConnectionListeners)
    listener({ state: 'connected', handshake: { host: { id: hostId } }, draining } as Parameters<
      typeof listener
    >[0]);
}

function runWaitAdapter(fake: ReturnType<typeof createFakeRuntime>) {
  return new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
    credentialResolver: async () => 'test-credential',
  });
}

function drainingHostFixture() {
  const fake = createFakeRuntime('rt_draining');
  const sessionId = 's_1';
  fake.sessions.add(sessionId);
  const submitted: unknown[] = [];
  answerHost(fake.runtime, {
    'input.get': () => ({ input: { id: 'prior', sessionId, state: 'submitted', runId: 'run_1' } }),
    'input.submit': ({ requestId }) => {
      submitted.push(requestId);
      return { input: { id: requestId, sessionId, state: 'queued' } };
    },
    'workflow.start': () => {
      submitted.push('workflow');
      return { workflowId: 'wf_1' };
    },
  });
  const adapter = runWaitAdapter(fake);
  const queued = {
    sessionId,
    afterRunId: 'run_1',
    delivery: 'after_turn' as const,
    input: [{ type: 'text' as const, text: 'next' }],
    inputId: 'queued',
  };
  return { adapter, sessionId, queued, submitted };
}

test('a draining Host rejects new runs, queued inputs and workflows but still confirms prior input', async () => {
  const { adapter, sessionId, queued, submitted } = drainingHostFixture();
  try {
    await adapter.initialize();
    connectV2Clients('rt_draining', true);
    assert.equal(await adapter.recoverSkillRun(sessionId, 'prior'), 'run_1');
    await assert.rejects(adapter.submitInput(queued), /draining/i);
    await assert.rejects(adapter.startManagedRun({ sessionId, prompt: 'new' }), /draining/i);
    await assert.rejects(
      adapter.startWorkflow({
        sessionId,
        projectRoot: 'C:\\repo',
        source: { kind: 'name', name: 'review' },
      }),
      /draining/i,
    );
    assert.deepEqual(submitted, []);
    await assert.rejects(
      adapter.executeProductCommand({
        sessionId,
        projectRoot: 'C:\\repo',
        name: 'review',
        args: [],
        inputId: 'review',
      }),
      /draining/i,
    );
    await assert.rejects(adapter.compactSession({ sessionId }), /draining/i);
    await assert.rejects(
      adapter.startRuntimeActorTask({
        sessionId,
        agentId: 'review',
        objective: 'x',
        readOnly: true,
      }),
      /draining/i,
    );
    await assert.rejects(
      adapter.issueRunLeasesForSession(await adapter.hostClient(), sessionId, 'anthropic'),
      /draining/i,
    );
    connectV2Clients('rt_draining');
    assert.equal((await adapter.submitInput(queued)).accepted, true);
    assert.deepEqual(submitted, ['queued']);
  } finally {
    await adapter.close();
  }
});

test('draining during Workflow lookup blocks resume but permits reads, pause and stop', async (t) => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_1');
  const controls: string[] = [];
  answerHost(fake.runtime, {
    'session.list': () => ({ items: [{ id: 's_1' }] }),
    'workflow.list': () => {
      connectV2Clients('rt_test', true);
      return { items: [{ id: 'wf_1' }] };
    },
    'workflow.get': () => ({ workflow: runningWorkflow('wf_1') }),
    'workflow.resume': () => controls.push('resume'),
    'workflow.pause': () => controls.push('pause'),
    'workflow.stop': () => controls.push('stop'),
  });
  const adapter = runWaitAdapter(fake);
  t.after(() => adapter.close());
  await assert.rejects(adapter.controlWorkflow('resume', 'wf_1'), {
    name: 'SendNotAdmittedError',
    message: /draining/i,
  });
  assert.equal((await adapter.getWorkflow('wf_1'))?.runId, 'wf_1');
  assert.equal(await adapter.controlWorkflow('pause', 'wf_1'), true);
  assert.equal(await adapter.controlWorkflow('stop', 'wf_1'), true);
  assert.deepEqual(controls, ['pause', 'stop']);
});

for (const change of ['draining', 'replaced'] as const) {
  test(`Wiki maintenance refuses input if the Host is ${change} during snapshot capture`, async () => {
    const fs = await import('node:fs/promises');
    const os = await import('node:os');
    const { runMaintenanceTask } = await import('../wiki/maintenance-runner.js');
    const { listWikiSnapshots } = await import('../wiki/snapshots.js');
    const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), 'kodax-wiki-admission-'));
    const fake = createFakeRuntime('rt_wiki');
    const adapter = runWaitAdapter(fake);
    let submits = 0;
    answerHost(fake.runtime, {
      'input.submit': () => {
        submits++;
        throw new Error('Unexpected Wiki submission');
      },
    });
    try {
      const client = await adapter.hostClient();
      const task = runMaintenanceTask({
        wiki: { id: 'wiki', name: 'Wiki', rootDir },
        kind: 'organize',
        prompt: 'Organize pages',
        summary: 'Organize',
        client,
        issueLeases: async (owner, sessionId, provider) => {
          const leases = await adapter.issueRunLeasesForSession(owner, sessionId, provider);
          // Let snapshot I/O start after the leases have already been returned.
          setImmediate(() => {
            if (change === 'draining') connectV2Clients('rt_wiki', true);
            else connectV2Clients('replacement');
          });
          return leases;
        },
      });
      await assert.rejects(task, {
        name: 'SendNotAdmittedError',
        message: change === 'draining' ? /draining/i : /Host changed/i,
      });
      assert.equal(submits, 0);
      assert.deepEqual(await listWikiSnapshots(rootDir), []);
    } finally {
      await adapter.close();
      await fs.rm(rootDir, { recursive: true, force: true });
    }
  });
}

test('draining during lease registration refuses input before submit and permits a later retry', async () => {
  const fake = createFakeRuntime('rt_drain_during_policy');
  fake.sessions.add('s_1');
  let drain = true;
  const submitted: unknown[] = [];
  answerHost(fake.runtime, {
    'lease.register': ({ requestId, ...lease }) => {
      if (drain) connectV2Clients('rt_drain_during_policy', true);
      return { lease: { id: requestId, ...lease } };
    },
    'input.submit': ({ requestId }) => {
      submitted.push(requestId);
      return { input: { id: requestId, sessionId: 's_1', state: 'queued' } };
    },
  });
  const adapter = runWaitAdapter(fake);
  const submit = () =>
    adapter.submitInput({
      sessionId: 's_1',
      afterRunId: 'run_1',
      delivery: 'after_turn',
      input: [{ type: 'text', text: 'retry' }],
      inputId: 'retry_after_drain',
    });
  try {
    await assert.rejects(submit(), { name: 'SendNotAdmittedError', message: /draining/i });
    assert.deepEqual(submitted, []);
    drain = false;
    connectV2Clients('rt_drain_during_policy');
    assert.equal((await submit()).accepted, true);
    assert.deepEqual(submitted, ['retry_after_drain']);
  } finally {
    await adapter.close();
  }
});

test('a Run wait the Host ends at its limit is asked again until the Run has an outcome', async () => {
  const fake = createFakeRuntime('rt_run_wait');
  const sessionId = 's_run_wait';
  fake.sessions.add(sessionId);
  const waits: Array<Readonly<Record<string, unknown>>> = [];
  answerHost(fake.runtime, {
    'run.wait': (params) => {
      waits.push(params);
      if (waits.length === 1) throw hostError('timeout', 'run_in_progress');
      if (waits.length <= 3) throw hostError('timeout', 'run_waiting');
      return {
        run: {
          id: params.runId,
          sessionId,
          phase: 'failed',
          provider: 'anthropic',
          outcome: {
            status: 'failed',
            effects: 'none',
            code: 'provider_error',
            message: 'Provider rejected this request.',
          },
        },
      };
    },
  });
  const adapter = runWaitAdapter(fake);
  try {
    const handle = await adapter.startManagedRun({
      sessionId,
      prompt: 'wait for this run',
      options: { provider: 'anthropic' },
    });
    const result = await handle.result;
    assert.equal(result.phase, 'failed');
    assert.equal(result.error?.message, 'Provider rejected this request.');
    assert.deepEqual(waits, [
      { runId: handle.runId, timeoutMs: 60_000 },
      { runId: handle.runId, timeoutMs: 60_000 },
      { runId: handle.runId, timeoutMs: 60_000 },
      { runId: handle.runId, timeoutMs: 60_000 },
    ]);
    assert.equal(fake.calls.started.length, 1);
  } finally {
    await adapter.close();
  }
});

test('a Run wait cut by the exit pause resumes when Space stays open', async () => {
  const fake = createFakeRuntime('rt_run_wait_pause');
  const sessionId = 's_run_wait_pause';
  fake.sessions.add(sessionId);
  let cutFirstWait: ((error: Error) => void) | undefined;
  let waits = 0;
  answerHost(fake.runtime, {
    'run.wait': (params) => {
      waits += 1;
      if (waits === 1)
        return new Promise((_resolve, reject) => {
          cutFirstWait = reject;
        });
      return {
        run: {
          id: params.runId,
          sessionId,
          phase: 'completed',
          provider: 'anthropic',
          outcome: { status: 'completed', effects: 'known', code: 'completed' },
        },
      };
    },
  });
  const adapter = runWaitAdapter(fake);
  try {
    const handle = await adapter.startManagedRun({
      sessionId,
      prompt: 'keep waiting through an exit that is cancelled',
      options: { provider: 'anthropic' },
    });
    let settled = false;
    void handle.result.finally(() => {
      settled = true;
    });
    await waitForTest(() => waits === 1);
    const resume = adapter.pauseStartupForCompleteExit();
    cutFirstWait?.(hostError('unavailable', 'client_closed'));
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(settled, false, 'the paused wait does not fail the Run');
    assert.equal(waits, 1, 'no v2 link is opened while Space is exiting');
    resume();
    assert.equal((await handle.result).phase, 'completed');
    assert.equal(waits, 2);
  } finally {
    await adapter.close();
  }
});

test('a Run wait that fails for another reason fails the Run handle', async () => {
  const fake = createFakeRuntime('rt_run_wait_failure');
  const sessionId = 's_run_wait_failure';
  fake.sessions.add(sessionId);
  let waits = 0;
  answerHost(fake.runtime, {
    'run.wait': () => {
      waits += 1;
      throw hostError('not_found', 'run_not_found');
    },
  });
  const adapter = runWaitAdapter(fake);
  try {
    const handle = await adapter.startManagedRun({
      sessionId,
      prompt: 'lose this run',
      options: { provider: 'anthropic' },
    });
    await assert.rejects(handle.result, /not_found/);
    assert.equal(waits, 1);
  } finally {
    await adapter.close();
  }
});

test('a Coder Run a replaced Host left recovering continues there with its leases and no new input', async () => {
  const fake = createFakeRuntime('rt_run_before');
  const sessionId = 's_run_replaced';
  fake.sessions.add(sessionId);
  const recovered: Array<Readonly<Record<string, unknown>>> = [];
  let waits = 0;
  answerHost(fake.runtime, {
    'run.wait': (params) => {
      waits += 1;
      // The first wait is still held when the client reaches the replacement Host.
      if (waits === 1) return new Promise(() => undefined);
      return {
        run: {
          id: params.runId,
          sessionId,
          phase: 'completed',
          provider: 'anthropic',
          outcome: { status: 'completed', effects: 'known', code: 'completed' },
        },
      };
    },
    'run.get': (params) => ({
      run: { id: params.runId, sessionId, phase: 'recovering', provider: 'anthropic' },
    }),
    'run.recover': (params) => {
      recovered.push(params);
      return {
        run: { id: params.runId, sessionId, phase: 'running', provider: 'anthropic' },
      };
    },
  });
  const adapter = runWaitAdapter(fake);
  try {
    const handle = await adapter.startManagedRun({
      sessionId,
      prompt: 'continue the original work',
      options: { provider: 'anthropic' },
    });
    await waitForTest(() => waits === 1);
    Object.assign(fake.runtime.identity, { runtimeId: 'rt_run_after' });
    connectV2Clients('rt_run_after');
    assert.equal((await handle.result).phase, 'completed');
    assert.equal(recovered.length, 1);
    const [recover] = recovered as Array<{
      requestId: string;
      runId: string;
      leases: { credential?: string; hostTools?: string };
    }>;
    assert.equal(recover?.runId, handle.runId);
    assert.match(recover?.requestId ?? '', /^[A-Za-z0-9_-]{1,128}$/);
    assert.ok(recover?.leases.credential);
    assert.ok(recover?.leases.hostTools);
    assert.equal(fake.calls.started.length, 1, 'recovery must not resubmit the prompt');
    assert.equal(waits, 2);
  } finally {
    await adapter.close();
  }
});

test('a Partner Run a replaced Host left recovering continues there with the Partner tools', async () => {
  const fake = createFakeRuntime('rt_partner_before');
  Object.assign(fake.runtime.capabilities!, {
    sessionAdmission: { version: 1, surfaces: ['space-desktop', 'partner'] },
  });
  const recovered: Array<{ runId: string; leases: { credential?: string; hostTools?: string } }> =
    [];
  let waits = 0;
  const adapter = new RuntimeHostAdapter({
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
    credentialResolver: async () => 'test-key',
    credentialProvidersResolver: async () => ['anthropic'],
  });
  try {
    const sessionId = await adapter.createSession({
      projectRoot: 'C:\\repo',
      surface: 'partner',
      ephemeral: false,
    });
    answerHost(fake.runtime, {
      'run.wait': (params) => {
        waits += 1;
        if (waits === 1) return new Promise(() => undefined);
        return {
          run: {
            id: params.runId,
            sessionId,
            phase: 'completed',
            provider: 'anthropic',
            outcome: { status: 'completed', effects: 'known', code: 'completed' },
          },
        };
      },
      'run.get': (params) => ({
        run: { id: params.runId, sessionId, phase: 'recovering', provider: 'anthropic' },
      }),
      'run.recover': (params) => {
        recovered.push(params as (typeof recovered)[number]);
        return { run: { id: params.runId, sessionId, phase: 'running', provider: 'anthropic' } };
      },
    });
    const handle = await adapter.startManagedRun({ sessionId, prompt: 'research' });
    await waitForTest(() => waits === 1);
    Object.assign(fake.runtime.identity, { runtimeId: 'rt_partner_after' });
    connectV2Clients('rt_partner_after');
    assert.equal((await handle.result).phase, 'completed');
    assert.equal(recovered.length, 1);
    assert.equal(recovered[0]?.runId, handle.runId);
    assert.match(recovered[0]?.leases.hostTools ?? '', /^partner-host-tools-/);
    assert.ok(recovered[0]?.leases.credential);
    assert.equal(fake.calls.started.length, 1, 'recovery must not resubmit the prompt');
  } finally {
    await adapter.close();
  }
});

test('closing the adapter settles a Run still waiting for its outcome', async () => {
  const fake = createFakeRuntime('rt_run_wait_close');
  const sessionId = 's_run_wait_close';
  fake.sessions.add(sessionId);
  const adapter = runWaitAdapter(fake);
  const handle = await adapter.startManagedRun({
    sessionId,
    prompt: 'close while waiting for this run',
    options: { provider: 'anthropic' },
  });
  const settled = assert.rejects(handle.result, /closed while waiting for a Run/i);
  await waitForTest(() => fake.calls.runAwaits.length === 1);
  await adapter.close();
  await settled;
});

test('non-mock Runtime runs resolve credentials lazily and fail closed in the broker', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_missing_credential');
  let credentialReads = 0;
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
    credentialResolver: async () => {
      credentialReads += 1;
      return undefined;
    },
  });

  const handle = await adapter.startManagedRun({
    sessionId: 's_missing_credential',
    prompt: 'hello',
    options: { provider: 'anthropic' },
  });
  assert.equal(credentialReads, 0);
  assert.equal(fake.calls.started.length, 1);
  assert.equal(
    await v2Broker({
      requestId: 'request_missing',
      leaseId: lastV2Lease('credential').id,
      provider: 'anthropic',
      sessionId: 's_missing_credential',
      target: {
        kind: 'run',
        runId: handle.runId,
      },
      purpose: 'primary',
    }),
    undefined,
  );
  assert.equal(credentialReads, 1);
  fake.pending.get(handle.runId)?.resolve({
    runId: handle.runId,
    sessionId: 's_missing_credential',
    phase: 'failed',
  });
  await handle.result;
  await adapter.close();
});

test('true external env credentials are still bound exactly for a shared Runtime daemon', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_external_credential');
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
    credentialResolver: async () => 'external-credential',
  });

  await adapter.startManagedRun({
    sessionId: 's_external_credential',
    prompt: 'hello',
    options: { provider: 'anthropic' },
  });

  const leaseId = lastV2Lease('credential').id;
  const started = fake.calls.started[0] as Parameters<FixtureRuntime['runs']['start']>[0];
  assert.deepEqual(started.authorization?.credential, {
    leaseId,
    mode: 'scoped',
    providers: ['anthropic'],
  });
  assert.equal(
    await v2Broker({
      requestId: 'request_1',
      leaseId,
      provider: 'anthropic',
      sessionId: 's_external_credential',
      target: {
        kind: 'run',
        runId: 'run_1',
      },
      purpose: 'primary',
    }),
    'external-credential',
  );
  await adapter.close();
});

test('failed after-turn submission retains its captured authorization when the acceptance acknowledgement is lost', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_1');
  fake.runtime.runs.acceptInput = async () => {
    throw new Error('transport failed');
  };
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
    credentialResolver: async () => 'secret-from-keychain',
  });

  await assert.rejects(
    adapter.submitInput({
      sessionId: 's_1',
      afterRunId: 'run_previous',
      delivery: 'after_turn',
      input: [{ type: 'text', text: 'next' }],
    }),
    /transport failed/,
  );
  assert.deepEqual(
    fake.calls.credentialRevokes,
    [],
    'transport loss does not prove the input was rejected',
  );
  assert.equal(fake.calls.observationCloses, 0, 'lost acknowledgement is not a rejected input');
  fake.runtime.runs.getInput = async () => null;
  await adapter.readSessionProductView('s_1');
  assert.equal(fake.calls.observationCloses, 0, 'a missing record is not a settlement barrier');
  await adapter.close();
});

test('after-turn submission uses the provider from the SDK effective Session settings', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_observed_provider');
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
    credentialResolver: async () => 'secret-from-keychain',
  });

  await adapter.initialize();
  await adapter.ensureObserved('s_observed_provider');
  await adapter.updateSessionSettings('s_observed_provider', { provider: 'openai' });
  fake.publishView('s_observed_provider', {
    runs: [{ runId: 'run_observed_provider', phase: 'running', provider: 'anthropic' }],
  });
  await new Promise<void>((resolve) => setImmediate(resolve));

  await adapter.submitInput({
    sessionId: 's_observed_provider',
    afterRunId: 'run_observed_provider',
    delivery: 'after_turn',
    input: [{ type: 'text', text: 'continue after the turn' }],
  });

  assert.deepEqual(lastV2Lease('credential').providers, ['openai']);
  const submitted = fake.calls.submitted[0] as Parameters<FixtureRuntime['runs']['acceptInput']>[0];
  assert.match(submitted.inputId, /^space-input-/);
  assert.equal(submitted.delivery, 'after_turn');
  assert.equal(submitted.targetRunId, undefined);
  await adapter.close();
});

test('interrupt submission reuses the active run bindings and returns the factual Runtime result', async () => {
  let rejectPersistedRead = false;
  let persistedReads = 0;
  setSessionStoreImpl({
    listSessions: async () => [],
    deleteSession: async () => ({ ok: true }),
    loadSession: async (sessionId) => {
      persistedReads += 1;
      if (rejectPersistedRead) {
        throw Object.assign(new Error('active Session writer'), { code: 'data_changed' });
      }
      return { sessionId, title: '', messages: [], gitRoot: 'C:\\repo', tag: 'code' } as never;
    },
    watchSessions: () => ({ close() {} }),
  } as SessionStoreImpl);
  const fake = createFakeRuntime();
  fake.sessions.add('s_1');

  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
    credentialResolver: async () => 'secret-from-keychain',
  });

  await adapter.initialize();
  await adapter.ensureObserved('s_1');
  const active = await adapter.startManagedRun({
    sessionId: 's_1',
    inputId: 'original',
    prompt: 'hello',
  });
  const originalAuthorization = (
    fake.calls.started[0] as Parameters<FixtureRuntime['runs']['start']>[0]
  ).authorization;
  fake.runtime.runs.acceptInput = async (input) => {
    fake.calls.submitted.push(input);
    return {
      state: 'queued',
      sessionId: input.sessionId,
      inputId: input.inputId,
      runId: active.runId,
    };
  };
  const readsAfterObservation = persistedReads;
  rejectPersistedRead = true;

  const result = await adapter.submitInput({
    sessionId: 's_1',
    afterRunId: active.runId,
    inputId: 'input_1',
    delivery: 'interrupt',
    input: [{ type: 'text', text: 'steer now' }],
  });
  assert.deepEqual(fake.calls.loaded, []);
  assert.equal(persistedReads, readsAfterObservation);

  assert.deepEqual(result, {
    accepted: true,
    delivery: 'interrupt',
    inputId: 'input_1',
    runId: active.runId,
    sessionId: 's_1',
    afterRunId: active.runId,
  });
  const submitted = fake.calls.submitted[0] as Parameters<FixtureRuntime['runs']['acceptInput']>[0];
  assert.equal(submitted.targetRunId, active.runId);
  assert.equal(submitted.delivery, 'steer');
  assert.equal(submitted.text, 'steer now');
  assert.deepEqual(submitted.authorization, originalAuthorization, 'steer reuses the grant');
  await adapter.close();
});

test('a cold steer borrows the Session leases without crossing persisted history', async () => {
  let persistedReads = 0;
  setSessionStoreImpl({
    listSessions: async () => [],
    deleteSession: async () => ({ ok: true }),
    loadSession: async () => {
      persistedReads += 1;
      throw Object.assign(new Error('active Session writer'), { code: 'data_changed' });
    },
    watchSessions: () => ({ close() {} }),
  } as SessionStoreImpl);
  const fake = createFakeRuntime('rt_cold_active_interrupt');
  const sessionId = 's_cold_active_interrupt';
  const runId = 'run_cold_active_interrupt';
  fake.sessions.add(sessionId);
  const originalStatus = fake.runtime.status.snapshot.bind(fake.runtime.status);
  fake.runtime.status.snapshot = async () => ({
    ...(await originalStatus()),
    runs: [
      {
        runId,
        sessionId,
        phase: 'running' as const,
        provider: 'anthropic',
        mode: 'managed_task' as const,
        startedAt: '2026-08-05T12:00:00.000Z',
      },
    ],
  });
  fake.publishView(sessionId, {
    runs: [{ runId: runId, phase: 'running', provider: 'anthropic' }],
  });
  fake.runtime.runs.get = async () => ({
    runId,
    sessionId,
    phase: 'running',
    startedAt: '2026-10-11T00:00:00Z',
    provider: 'anthropic',
  });
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await adapter.initialize();
  await adapter.submitInput({
    sessionId,
    afterRunId: runId,
    delivery: 'interrupt',
    input: [{ type: 'text', text: 'steer now' }],
  });

  assert.equal(persistedReads, 0);
  const submitted = fake.calls.submitted[0] as Parameters<FixtureRuntime['runs']['acceptInput']>[0];
  assert.equal(submitted.delivery, 'steer');
  assert.equal(submitted.targetRunId, runId);
  assert.equal(submitted.authorization?.credential?.leaseId, lastV2Lease('credential').id);
  await adapter.close();
});

test('managed-task verification delegates interrupt admission to KodaX Runtime', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_1');

  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await adapter.initialize();
  await adapter.ensureObserved('s_1');
  const active = await adapter.startManagedRun({ sessionId: 's_1', prompt: 'begin' });
  fake.runtime.runs.acceptInput = async (input) => {
    fake.calls.submitted.push(input);
    throw Object.assign(new Error('Steer window is closed for this Run.'), { code: 'conflict' });
  };
  fake.publishView('s_1', {
    activity: {
      runId: active.runId,
      managedTask: { phase: 'verifying', round: 1, maximumRounds: 1 },
    },
  });
  await new Promise<void>((resolve) => setImmediate(resolve));

  const result = await adapter.submitInput({
    sessionId: 's_1',
    afterRunId: active.runId,
    delivery: 'interrupt',
    input: [{ type: 'text', text: 'too late for this root turn' }],
  });
  assert.deepEqual(result, {
    accepted: false,
    delivery: 'interrupt',
    sessionId: 's_1',
    afterRunId: active.runId,
    reason: 'interrupt_window_closed',
  });

  assert.equal(fake.calls.submitted.length, 1, 'SDK decides whether the steer window remains open');
  await adapter.close();
});

test('terminal observed view clears tracked activeRunId before run.wait settles', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_1');
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  try {
    await adapter.initialize();
    await adapter.ensureObserved('s_1');
    const active = await adapter.startManagedRun({ sessionId: 's_1', prompt: 'begin' });
    assert.equal(adapter.activeRunId('s_1'), active.runId);

    fake.publishView('s_1', {
      runs: [{ runId: active.runId, provider: 'anthropic', phase: 'completed' }],
    });
    await new Promise<void>((resolve) => setImmediate(resolve));

    assert.equal(adapter.activeRunId('s_1'), undefined);
  } finally {
    await adapter.close();
  }
});

test('steer target conflicts map to factual pre-admission rejections and clear stale activeRunId', async () => {
  const cases = [
    {
      message: 'Steer or redirect target is no longer the active Run of this Session.',
      expected: 'stale_run' as const,
      clearsActiveRun: true,
    },
    {
      message: 'Run is paused; resume it with run.resume instead of steering.',
      expected: 'interrupt_window_closed' as const,
      clearsActiveRun: false,
    },
    {
      message: "Steer cannot enter another client's Run.",
      expected: 'unsupported_capability' as const,
      clearsActiveRun: false,
    },
  ];
  for (const entry of cases) {
    const fake = createFakeRuntime();
    fake.sessions.add('s_1');
    const adapter = new RuntimeHostAdapter({
      profileRoot: path.resolve('C:\\isolated-profile'),
      runtimeFactory: async () => fake.runtime,
      identityStore: testIdentityStore,
    });
    try {
      await adapter.initialize();
      await adapter.ensureObserved('s_1');
      const active = await adapter.startManagedRun({ sessionId: 's_1', prompt: 'begin' });
      fake.runtime.runs.acceptInput = async (input) => {
        fake.calls.submitted.push(input);
        throw Object.assign(new Error(entry.message), { code: 'conflict' });
      };

      const result = await adapter.submitInput({
        sessionId: 's_1',
        afterRunId: active.runId,
        delivery: 'interrupt',
        input: [{ type: 'text', text: 'follow-up' }],
      });
      assert.deepEqual(result, {
        accepted: false,
        delivery: 'interrupt',
        sessionId: 's_1',
        afterRunId: active.runId,
        reason: entry.expected,
      });
      assert.equal(adapter.activeRunId('s_1'), entry.clearsActiveRun ? undefined : active.runId);
    } finally {
      await adapter.close();
    }
  }
});

test('after-turn queue capacity conflict surfaces as SendNotAdmittedError so retry is never locked', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_1');
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  try {
    await adapter.initialize();
    await adapter.ensureObserved('s_1');
    const active = await adapter.startManagedRun({ sessionId: 's_1', prompt: 'begin' });
    fake.runtime.runs.acceptInput = async () => {
      throw Object.assign(
        new Error('Queued follow-up limit reached (5). Wait or withdraw an input.'),
        { code: 'conflict' },
      );
    };
    await assert.rejects(
      adapter.submitInput({
        sessionId: 's_1',
        afterRunId: active.runId,
        delivery: 'after_turn',
        input: [{ type: 'text', text: 'sixth queued item' }],
      }),
      { name: 'SendNotAdmittedError', message: /Queued follow-up limit reached/ },
    );
  } finally {
    await adapter.close();
  }
});

test('interrupt submission rejects replacement bindings before reaching Runtime', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_1');
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await assert.rejects(
    adapter.submitInput({
      sessionId: 's_1',
      afterRunId: 'run_previous',
      delivery: 'interrupt',
      input: [{ type: 'text', text: 'steer now' }],
      hostTools: { leaseId: 'replacement_tools' },
    }),
    /selected by trusted Main/,
  );
  assert.deepEqual(fake.calls.submitted, []);
  assert.deepEqual(fake.calls.scopedCredentialRegistrations, []);
  await adapter.close();
});

test('Runtime input capability projection follows v2 input.submit method advertisement', () => {
  const fake = createFakeRuntime();
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  const projectCapabilities = (
    adapter as unknown as {
      spaceCapabilities(client: KodaXHostClient<'local'>): readonly {
        id: string;
        version: number;
        available: boolean;
        reason?: string;
      }[];
    }
  ).spaceCapabilities.bind(adapter);

  const withoutSubmit = {
    handshake: { host: { id: 'rt_test', version: '0.7.97-rc.7' }, methods: ['host.get'] },
  } as unknown as KodaXHostClient<'local'>;
  assert.deepEqual(
    projectCapabilities(withoutSubmit).find((item) => item.id === 'runtime.input.interrupt'),
    {
      id: 'runtime.input.interrupt',
      version: 1,
      available: false,
    },
  );

  const withSubmit = {
    handshake: { host: { id: 'rt_test', version: '0.7.97-rc.7' }, methods: ['input.submit'] },
  } as unknown as KodaXHostClient<'local'>;
  assert.deepEqual(
    projectCapabilities(withSubmit).find((item) => item.id === 'runtime.input.interrupt'),
    {
      id: 'runtime.input.interrupt',
      version: 1,
      available: true,
    },
  );
});

test('Runtime event coalescing capability is projected from the connected host', () => {
  const fake = createFakeRuntime();
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  const capabilities = (
    adapter as unknown as {
      spaceCapabilities(runtime: FixtureRuntime): readonly {
        id: string;
        version: number;
        available: boolean;
      }[];
    }
  ).spaceCapabilities(fake.runtime);

  assert.deepEqual(
    capabilities.find((item) => item.id === 'runtime.events.coalescing'),
    {
      id: 'runtime.events.coalescing',
      version: 1,
      available: true,
    },
  );
  assert.deepEqual(
    capabilities.find((item) => item.id === 'runtime.managedRuns.durability'),
    {
      id: 'runtime.managedRuns.durability',
      version: 1,
      available: true,
    },
  );
  assert.deepEqual(
    capabilities.find((item) => item.id === 'runtime.product.historyBoundaries'),
    {
      id: 'runtime.product.historyBoundaries',
      version: 1,
      available: true,
    },
  );
});

test('Runtime exact-history capabilities expose conversation, compaction, paging, and search separately', () => {
  const fake = createFakeRuntime();
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  const capabilities = (
    adapter as unknown as {
      spaceCapabilities(runtime: FixtureRuntime): readonly {
        id: string;
        version: number;
        available: boolean;
      }[];
    }
  ).spaceCapabilities(fake.runtime);

  assert.deepEqual(
    capabilities
      .filter((item) =>
        [
          'runtime.context.compaction',
          'runtime.conversation.history',
          'runtime.transcript.paging',
          'runtime.transcript.search',
        ].includes(item.id),
      )
      .map(({ id, version, available }) => ({ id, version, available })),
    [
      { id: 'runtime.context.compaction', version: 3, available: true },
      { id: 'runtime.conversation.history', version: 2, available: true },
      { id: 'runtime.transcript.paging', version: 1, available: true },
      { id: 'runtime.transcript.search', version: 1, available: true },
    ],
  );
});

test('observation bootstrap failure closes the daemon subscription', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_1');
  const originalObserve = fake.runtime.sessions.observeView.bind(fake.runtime.sessions);
  fake.runtime.sessions.observeView = async (sessionId, _listener, options) =>
    originalObserve(sessionId, () => undefined, options);
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await assert.rejects(adapter.ensureObserved('s_1'));
  assert.deepEqual(fake.calls.observed, ['s_1']);
  assert.equal(fake.calls.observationCloses, 1);
  await adapter.close();
  assert.equal(fake.calls.observationCloses, 1);
});

test('busy daemon mutation conflicts cannot split terminal events from the live Run projection', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_1');
  const controller = new RuntimeProjectionController(
    createPendingSdkRuntimeProjection(100).profileSnapshot(),
  );
  const pushed: Array<{ channel: string; payload: unknown }> = [];
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
    projectionController: controller,
    integrationHealthPollMs: 5,
    push: (channel, payload) => pushed.push({ channel, payload }),
  });

  await adapter.initialize();
  await adapter.ensureObserved('s_1');
  await waitForTest(() => controller.profileSnapshot().connection.integrations !== undefined);
  const initialIntegrations = controller.profileSnapshot().connection.integrations;
  fake.runtime.daemon.integrations = async () => {
    fake.calls.integrationReads += 1;
    throw Object.assign(new Error('Runtime daemon has in-flight mutations: sessions.submit (1).'), {
      code: 'conflict',
    });
  };

  fake.publishView('s_1', {
    runs: [{ runId: 'run_profile_conflict', phase: 'running', provider: 'anthropic' }],
  });
  await waitForTest(
    () => controller.sessionLiveSnapshot('s_1').activeRun?.runId === 'run_profile_conflict',
  );
  await waitForTest(() => fake.calls.integrationReads >= 2);

  assert.equal(controller.profileSnapshot().connection.state, 'ready');
  assert.equal(controller.profileSnapshot().connection.stale, false);
  assert.deepEqual(controller.profileSnapshot().connection.integrations, initialIntegrations);

  fake.publishView('s_1', {
    runs: [],
    session: {
      id: 's_1',
      title: '',
      lastRun: { runId: 'run_profile_conflict', status: 'completed' },
    },
  });

  await waitForTest(() => controller.sessionLiveSnapshot('s_1').activeRun === undefined);
  assert.equal(controller.profileSnapshot().connection.state, 'ready');
  assert.equal(
    pushed.some(
      ({ channel, payload }) =>
        channel === 'runtime.connectionChanged' &&
        (payload as { state?: string }).state === 'reconnecting',
    ),
    false,
  );
  await waitForTest(
    () => controller.sessionLiveSnapshot('s_1').lastTerminalRun?.runId === 'run_profile_conflict',
  );

  await adapter.close();
});

test('observation invalidation notifies renderer immediately before a blocked resync completes', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_1');
  const originalObserve = fake.runtime.sessions.observeView.bind(fake.runtime.sessions);
  let observeAttempts = 0;
  let releaseSecondObserve!: () => void;
  const secondObserveGate = new Promise<void>((resolve) => {
    releaseSecondObserve = resolve;
  });
  let markSecondObserveStarted!: () => void;
  const secondObserveStarted = new Promise<void>((resolve) => {
    markSecondObserveStarted = resolve;
  });
  fake.runtime.sessions.observeView = async (...args) => {
    observeAttempts += 1;
    if (observeAttempts === 2) {
      markSecondObserveStarted();
      await secondObserveGate;
    }
    return originalObserve(...args);
  };
  const controller = new RuntimeProjectionController(
    createPendingSdkRuntimeProjection(100).profileSnapshot(),
  );
  const pushed: Array<{ channel: string; payload: unknown }> = [];
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
    projectionController: controller,
    push: (channel, payload) => pushed.push({ channel, payload }),
  });

  await adapter.initialize();
  await adapter.ensureObserved('s_1');
  fake.invalidateObservation('s_1', 'event_overflow');
  await secondObserveStarted;

  assert.throws(() => controller.sessionLiveSnapshot('s_1'), RuntimeProjectionUnavailableError);
  assert.deepEqual(pushed.find(({ channel }) => channel === 'session.liveInvalidated')?.payload, {
    sessionId: 's_1',
    runtimeId: 'rt_test',
    reason: 'delivery_failed',
    message: 'test event_overflow',
  });
  assert.equal(fake.calls.observationCloses, 1);

  releaseSecondObserve();
  await waitForTest(() => {
    try {
      return controller.sessionLiveSnapshot('s_1').sessionId === 's_1';
    } catch (error) {
      if (error instanceof RuntimeProjectionUnavailableError) return false;
      throw error;
    }
  });
  assert.equal(controller.sessionLiveSnapshot('s_1').sessionId, 's_1');

  await adapter.close();
  assert.equal(fake.calls.observationCloses, 2);
});

test('failed observation resync reconciles a terminal profile without staling a fresh Runtime snapshot', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_1');
  let active = true;
  const originalStatusSnapshot = fake.runtime.status.snapshot.bind(fake.runtime.status);
  fake.runtime.status.snapshot = async () => {
    const snapshot = await originalStatusSnapshot();
    return {
      ...snapshot,
      runs: active
        ? [
            {
              runId: 'run_1',
              sessionId: 's_1',
              phase: 'running' as const,
              provider: 'anthropic',
              mode: 'managed_task' as const,
              startedAt: '2026-08-01T04:00:00.000Z',
            },
          ]
        : [],
    };
  };
  const originalObserve = fake.runtime.sessions.observeView.bind(fake.runtime.sessions);
  let observeAttempts = 0;
  fake.runtime.sessions.observeView = async (...args) => {
    observeAttempts += 1;
    if (observeAttempts === 2) throw new Error('test observation recovery failed');
    return originalObserve(...args);
  };
  const controller = new RuntimeProjectionController(
    createPendingSdkRuntimeProjection(100).profileSnapshot(),
  );
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
    projectionController: controller,
  });

  await adapter.initialize();
  assert.equal(controller.profileSnapshot().sessions[0]?.activeRun?.runId, 'run_1');
  await adapter.ensureObserved('s_1');
  active = false;
  fake.invalidateObservation('s_1', 'event_overflow');

  await waitForTest(
    () =>
      observeAttempts === 2 && controller.profileSnapshot().sessions[0]?.activeRun === undefined,
  );
  const profile = controller.profileSnapshot();
  assert.equal(profile.connection.state, 'ready');
  assert.equal(profile.connection.stale, false);
  assert.equal(profile.sessions[0]?.activeRun, undefined);
  assert.throws(() => controller.sessionLiveSnapshot('s_1'), RuntimeProjectionUnavailableError);

  await adapter.close();
});

test('failed observation resync retains Stop through a freshly reconciled active profile', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_1');
  const originalStatusSnapshot = fake.runtime.status.snapshot.bind(fake.runtime.status);
  fake.runtime.status.snapshot = async () => ({
    ...(await originalStatusSnapshot()),
    runs: [
      {
        runId: 'run_1',
        sessionId: 's_1',
        phase: 'running' as const,
        provider: 'anthropic',
        mode: 'managed_task' as const,
        startedAt: '2026-08-01T04:00:00.000Z',
      },
    ],
  });
  const originalObserve = fake.runtime.sessions.observeView.bind(fake.runtime.sessions);
  let observeAttempts = 0;
  fake.runtime.sessions.observeView = async (...args) => {
    observeAttempts += 1;
    if (observeAttempts === 2) throw new Error('test observation recovery failed');
    return originalObserve(...args);
  };
  const controller = new RuntimeProjectionController(
    createPendingSdkRuntimeProjection(100).profileSnapshot(),
  );
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
    projectionController: controller,
  });

  await adapter.initialize();
  await adapter.ensureObserved('s_1');
  fake.invalidateObservation('s_1', 'event_overflow');

  await waitForTest(() => observeAttempts === 2);
  const profile = controller.profileSnapshot();
  assert.equal(profile.connection.state, 'ready');
  assert.equal(profile.connection.stale, false);
  assert.equal(profile.sessions[0]?.activeRun?.runId, 'run_1');
  assert.throws(() => controller.sessionLiveSnapshot('s_1'), RuntimeProjectionUnavailableError);

  await adapter.close();
});

test('failed observation and profile reconciliation mark the old fallback stale', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_1');
  const originalObserve = fake.runtime.sessions.observeView.bind(fake.runtime.sessions);
  let observeAttempts = 0;
  fake.runtime.sessions.observeView = async (...args) => {
    observeAttempts += 1;
    if (observeAttempts === 2) throw new Error('test observation recovery failed');
    return originalObserve(...args);
  };
  const controller = new RuntimeProjectionController(
    createPendingSdkRuntimeProjection(100).profileSnapshot(),
  );
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
    projectionController: controller,
  });

  await adapter.initialize();
  await adapter.ensureObserved('s_1');
  fake.runtime.status.snapshot = async () => {
    throw new Error('test profile recovery failed');
  };
  fake.invalidateObservation('s_1', 'event_overflow');

  await waitForTest(() => controller.profileSnapshot().connection.state === 'degraded');
  const profile = controller.profileSnapshot();
  assert.equal(observeAttempts, 2);
  assert.equal(profile.connection.stale, true);
  assert.match(profile.connection.reason ?? '', /observation recovery failed/i);
  assert.throws(() => controller.sessionLiveSnapshot('s_1'), RuntimeProjectionUnavailableError);

  await adapter.close();
});

test('a late profile read from a replaced Runtime cannot overwrite the new attachment', async () => {
  const oldFake = createFakeRuntime();
  oldFake.sessions.add('s_old');
  const controller = new RuntimeProjectionController(
    createPendingSdkRuntimeProjection(100).profileSnapshot(),
  );
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => oldFake.runtime,
    identityStore: testIdentityStore,
    projectionController: controller,
  });
  await adapter.initialize();

  const originalOldSnapshot = oldFake.runtime.status.snapshot.bind(oldFake.runtime.status);
  let releaseOldSnapshot!: () => void;
  const oldSnapshotGate = new Promise<void>((resolve) => {
    releaseOldSnapshot = resolve;
  });
  let markOldSnapshotStarted!: () => void;
  const oldSnapshotStarted = new Promise<void>((resolve) => {
    markOldSnapshotStarted = resolve;
  });
  oldFake.runtime.status.snapshot = async () => {
    markOldSnapshotStarted();
    await oldSnapshotGate;
    return originalOldSnapshot();
  };

  const privateAdapter = adapter as unknown as {
    client: KodaXHostClient<'local'>;
    hostDocument: unknown;
    refreshProfile(cursor: number): Promise<void>;
  };
  const lateRefresh = privateAdapter.refreshProfile(1);
  await oldSnapshotStarted;

  const newFake = createFakeRuntime();
  newFake.sessions.add('s_new');
  privateAdapter.client = v1BridgeHostClient(() => newFake.runtime);
  privateAdapter.hostDocument = undefined;
  await privateAdapter.refreshProfile(2);
  assert.equal(controller.profileSnapshot().sessions[0]?.sessionId, 's_new');

  releaseOldSnapshot();
  await lateRefresh;
  assert.equal(controller.profileSnapshot().sessions[0]?.sessionId, 's_new');

  await adapter.close();
  await oldFake.runtime.close();
});

test('a replacement Runtime does not inherit the retired attachment profile cursor', async () => {
  const oldFake = createFakeRuntime();
  oldFake.sessions.add('s_old');
  const controller = new RuntimeProjectionController(
    createPendingSdkRuntimeProjection(100).profileSnapshot(),
  );
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => oldFake.runtime,
    identityStore: testIdentityStore,
    projectionController: controller,
  });
  await adapter.initialize();

  const privateAdapter = adapter as unknown as {
    client: KodaXHostClient<'local'>;
    hostDocument: unknown;
    currentProfileCursor(): number;
    advanceProfileCursor(client: KodaXHostClient<'local'>, cursor: number): number;
    refreshProfile(cursor: number): Promise<void>;
  };
  await privateAdapter.refreshProfile(1_000);
  assert.equal(controller.profileSnapshot().cursor?.seq, 1_000);

  const replacement = createFakeRuntime('rt_replacement');
  replacement.sessions.add('s_new');
  const replacementClient = v1BridgeHostClient(() => replacement.runtime);
  privateAdapter.client = replacementClient;
  privateAdapter.hostDocument = undefined;
  privateAdapter.advanceProfileCursor(replacementClient, 1);
  await privateAdapter.refreshProfile(privateAdapter.currentProfileCursor());

  assert.equal(controller.profileSnapshot().sessions[0]?.sessionId, 's_new');
  assert.equal(
    controller.profileSnapshot().cursor?.seq,
    1,
    'a new Runtime authority owns an independent cursor sequence',
  );

  await adapter.close();
  await oldFake.runtime.close();
});

test('same-Runtime profile reads are serialized and retain their requested causal cursor', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_1');
  const controller = new RuntimeProjectionController(
    createPendingSdkRuntimeProjection(100).profileSnapshot(),
  );
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
    projectionController: controller,
  });
  await adapter.initialize();

  const originalSnapshot = fake.runtime.status.snapshot.bind(fake.runtime.status);
  let firstSnapshotStarted!: () => void;
  const firstStarted = new Promise<void>((resolve) => {
    firstSnapshotStarted = resolve;
  });
  let secondSnapshotStarted!: () => void;
  const secondStarted = new Promise<void>((resolve) => {
    secondSnapshotStarted = resolve;
  });
  let releaseFirst!: () => void;
  const firstGate = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  let releaseSecond!: () => void;
  const secondGate = new Promise<void>((resolve) => {
    releaseSecond = resolve;
  });
  let snapshotCalls = 0;
  fake.runtime.status.snapshot = async () => {
    snapshotCalls += 1;
    if (snapshotCalls === 1) {
      firstSnapshotStarted();
      await firstGate;
    } else if (snapshotCalls === 2) {
      secondSnapshotStarted();
      await secondGate;
    }
    return originalSnapshot();
  };

  const privateAdapter = adapter as unknown as {
    advanceProfileCursor(client: KodaXHostClient<'local'>, cursor: number): number;
    refreshProfile(cursor: number): Promise<void>;
  };
  const firstRefresh = privateAdapter.refreshProfile(10);
  await firstStarted;
  privateAdapter.advanceProfileCursor(await adapter.hostClient(), 30);
  const secondRefresh = privateAdapter.refreshProfile(20);
  await new Promise<void>((resolve) => setImmediate(resolve));

  assert.equal(snapshotCalls, 1, 'a second read on the same Runtime must wait for the first');
  releaseFirst();
  await firstRefresh;
  assert.equal(
    controller.profileSnapshot().cursor?.seq,
    10,
    'an in-flight snapshot must not borrow a later Runtime cursor',
  );

  await secondStarted;
  releaseSecond();
  await secondRefresh;
  assert.equal(controller.profileSnapshot().cursor?.seq, 30);

  await adapter.close();
});

test('trusted observation recovery does not cross the active Session writer boundary', async () => {
  const records = new Map<string, Readonly<Record<string, unknown>>>([
    [
      's_active_writer_recovery',
      {
        title: '',
        messages: [],
        gitRoot: 'C:\\repo',
        tag: 'code',
      },
    ],
  ]);
  installPersistedSessionLookup(records);
  const fake = createFakeRuntime();
  fake.sessions.add('s_active_writer_recovery');
  fake.publishView('s_active_writer_recovery', {
    runs: [{ runId: 'run_active_writer_recovery', phase: 'running', provider: 'anthropic' }],
  });
  const controller = new RuntimeProjectionController(
    createPendingSdkRuntimeProjection(100).profileSnapshot(),
  );
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
    projectionController: controller,
  });

  await adapter.initialize();
  await adapter.ensureObserved('s_active_writer_recovery');
  setSessionStoreImpl({
    listSessions: async () => [],
    deleteSession: async () => ({ ok: true }),
    loadSession: async () => {
      throw Object.assign(new Error('Session data changed during the read boundary: active.lock'), {
        code: 'data_changed',
      });
    },
    watchSessions: () => ({ close() {} }),
  } as SessionStoreImpl);

  fake.invalidateObservation('s_active_writer_recovery', 'event_overflow');
  await waitForTest(() => fake.calls.observationCloses === 1);
  await waitForTest(() => {
    try {
      return (
        controller.sessionLiveSnapshot('s_active_writer_recovery').sessionId ===
        's_active_writer_recovery'
      );
    } catch (error) {
      if (error instanceof RuntimeProjectionUnavailableError) return false;
      throw error;
    }
  });

  assert.equal(fake.calls.observationCloses, 1);
  await adapter.close();
});

test('a quiescent snapshot read cannot retire an observation during Run admission', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_admitting');
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:/isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  const acceptInput = fake.runtime.runs.acceptInput.bind(fake.runtime.runs);
  fake.runtime.runs.acceptInput = async (input) => {
    await adapter.readSessionLiveSnapshot(input.sessionId);
    assert.equal(fake.calls.observationCloses, 0, 'admission still needs its live observer');
    return acceptInput(input);
  };
  await adapter.initialize();
  try {
    await adapter.startManagedRun({ sessionId: 's_admitting', prompt: 'following a terminal Run' });
  } finally {
    await adapter.close();
  }
});

function createInputObservationFixture() {
  const fake = createFakeRuntime();
  fake.sessions.add('s_admitting_input');
  fake.publishView('s_admitting_input', {
    session: { id: 's_admitting_input', title: 'Admitting input' },
  });
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:/isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  return {
    fake,
    adapter,
    publish(patch: Partial<ClientSessionView>) {
      fake.publishView('s_admitting_input', patch);
    },
  };
}

test('ordinary idle Session reads retire observers without any input admission query', async () => {
  const { fake, adapter } = createInputObservationFixture();
  try {
    for (let index = 0; index < 20; index += 1) {
      await adapter.readSessionProductView('s_admitting_input');
    }
    assert.equal(fake.calls.inputReads, 0, 'historical reads add no input metadata RPC');
    assert.equal(fake.calls.observationCloses, 20, 'idle Sessions remain reclaimable');
  } finally {
    await adapter.close();
  }
});

test('after-turn input retains observation until delayed canonical delivery settles', async () => {
  const { fake, adapter, publish } = createInputObservationFixture();
  const acceptInput = fake.runtime.runs.acceptInput.bind(fake.runtime.runs);
  fake.runtime.runs.acceptInput = async (input) => {
    await adapter.readSessionLiveSnapshot(input.sessionId);
    assert.equal(fake.calls.observationCloses, 0, 'pending input still needs its observer');
    return acceptInput(input);
  };
  await adapter.initialize();
  try {
    const result = await adapter.submitInput({
      sessionId: 's_admitting_input',
      afterRunId: 'run_previous',
      delivery: 'after_turn',
      input: [{ type: 'text', text: 'one distinct input intent' }],
    });
    assert.equal(result.accepted, true);
    assert.equal(fake.calls.submitted.length, 1);
    assert.equal(fake.calls.observationCloses, 0, 'acceptance is not a view-delivery barrier');
    await adapter.readSessionLiveSnapshot('s_admitting_input');
    assert.equal(fake.calls.observationCloses, 0, 'an older idle view is still insufficient');
    publish({
      queue: [
        {
          inputId: result.inputId!,
          text: 'one distinct input intent',
          enqueuedAt: 1,
          delivery: 'after_turn',
        },
      ],
    });
    const queued = await adapter.readSessionLiveSnapshot('s_admitting_input');
    assert.equal(queued.queuedInputs[0]?.inputId, result.inputId);
    assert.equal(fake.calls.observationCloses, 0);
    publish({
      queue: [],
      items: [{ id: 'saved-input', type: 'user', inputId: result.inputId!, text: 'delivered' }],
    });
    const terminal = await adapter.readSessionProductView('s_admitting_input');
    assert.equal(terminal.items[0]?.inputId, result.inputId);
    assert.equal(fake.calls.observationCloses, 1, 'terminal observation remains reclaimable');
  } finally {
    await adapter.close();
  }
});

test('a submitted batched input absent from user item identities releases its observation', async () => {
  const { fake, adapter, publish } = createInputObservationFixture();
  try {
    const result = await adapter.submitInput({
      sessionId: 's_admitting_input',
      afterRunId: 'previous',
      delivery: 'after_turn',
      input: { type: 'text', text: 'merged into an earlier user item' },
    });
    fake.runtime.runs.getInput = async (sessionId, inputId) => ({
      sessionId,
      inputId,
      state: 'submitted',
      runId: 'batched',
    });
    publish({ runs: [{ runId: 'batched', provider: 'anthropic', phase: 'completed' }] });
    await adapter.readSessionProductView(result.sessionId);
    assert.equal(fake.calls.submitted.length, 1, 'metadata reconciliation never resubmits');
    assert.equal(fake.calls.observationCloses, 1);
  } finally {
    await adapter.close();
  }
});

test('a batched input retires when its terminal Run is older than the current view Run', async () => {
  const { fake, adapter, publish } = createInputObservationFixture();
  try {
    const result = await adapter.submitInput({
      sessionId: 's_admitting_input',
      afterRunId: 'previous',
      delivery: 'after_turn',
      input: { type: 'text', text: 'an earlier batch member' },
    });
    fake.runtime.runs.getInput = async (sessionId, inputId) => ({
      sessionId,
      inputId,
      state: 'submitted',
      runId: 'earlier-batch',
    });
    fake.runtime.runs.get = async (runId) => ({
      runId,
      sessionId: result.sessionId,
      phase: 'completed',
      provider: 'anthropic',
      startedAt: '2026-10-18T00:00:00Z',
    });
    publish({ runs: [{ runId: 'later', provider: 'anthropic', phase: 'completed' }] });
    await adapter.readSessionProductView(result.sessionId);
    assert.equal(
      fake.calls.observationCloses,
      1,
      'the SDK view retains only its latest terminal Run',
    );
    assert.equal(fake.calls.submitted.length, 1);
  } finally {
    await adapter.close();
  }
});

test('accepted input publishes its image projection before a concurrent idle read can retire it', async (t) => {
  const { fake, adapter, publish } = createInputObservationFixture();
  const reader = t.mock.method(fake.runtime.sessions, 'readViewItem', async () => {
    throw new Error('Image bytes must be fetched lazily, after projection.');
  });
  try {
    const result = await adapter.submitInput({
      sessionId: 's_admitting_input',
      afterRunId: 'previous',
      delivery: 'after_turn',
      input: { type: 'text', text: 'with image' },
    });
    assert.equal(result.accepted, true);
    publish({
      items: [
        {
          id: 'saved-image-input',
          type: 'user',
          inputId: result.inputId!,
          text: 'with image',
          attachments: [
            { kind: 'image', path: 'host-owned-immutable.png', mediaType: 'image/png' },
          ],
        },
      ],
    });
    const idleRead = adapter.readSessionLiveSnapshot(result.sessionId);
    const view = await adapter.readSessionProductView(result.sessionId);
    await idleRead;
    assert.equal(view.items[0]?.id, 'saved-image-input');
    assert.equal(view.items[0]?.imageAttachments?.[0]?.status, 'available');
    assert.equal(reader.mock.callCount(), 0, 'projection cannot wait for image I/O');
    assert.equal(fake.calls.observationCloses, 1);
  } finally {
    await adapter.close();
  }
});

test('an accepted steer dropped before delivery releases its terminal observation', async () => {
  const { fake, adapter, publish } = createInputObservationFixture();
  try {
    const active = await adapter.startManagedRun({
      sessionId: 's_admitting_input',
      prompt: 'begin',
    });
    fake.runtime.runs.get = async () => ({
      runId: active.runId,
      sessionId: active.sessionId,
      phase: 'running',
      provider: 'anthropic',
      startedAt: '2026-10-18T00:00:00Z',
    });
    await adapter.submitInput({
      sessionId: active.sessionId,
      afterRunId: active.runId,
      delivery: 'interrupt',
      input: { type: 'text', text: 'not delivered' },
    });
    fake.runtime.runs.getInput = async (sessionId, inputId) => ({
      sessionId,
      inputId,
      state: 'dropped',
      runId: active.runId,
    });
    fake.pending
      .get(active.runId)!
      .resolve({ runId: active.runId, sessionId: active.sessionId, phase: 'completed' });
    await active.result;
    publish({ runs: [{ runId: active.runId, provider: 'anthropic', phase: 'completed' }] });
    await adapter.readSessionProductView(active.sessionId);
    assert.equal(fake.calls.submitted.length, 1, 'a dropped steer is never replayed');
    assert.equal(fake.calls.observationCloses, 1);
  } finally {
    await adapter.close();
  }
});

test('terminal Session observations retire and are not restored after reconnect', async () => {
  const first = createFakeRuntime();
  const second = createFakeRuntime();
  for (const fake of [first, second]) {
    fake.sessions.add('s_retire');
    fake.settings.set('s_retire', { revision: 0, value: {} });
  }
  let factoryCalls = 0;
  const runtimes = [first.runtime, second.runtime];
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => {
      const runtime = runtimes[factoryCalls++];
      if (!runtime) throw new Error('unexpected Runtime reconnect attempt');
      return runtime;
    },
    identityStore: testIdentityStore,
  });

  await adapter.ensureObserved('s_retire');
  assert.deepEqual(first.calls.observed, ['s_retire']);
  assert.equal(first.calls.observationCloses, 0);

  first.publishView('s_retire', {
    runs: [{ runId: 'run_retire', phase: 'running', provider: 'anthropic' }],
  });
  await waitForTest(() => projectedRunId(adapter, 's_retire') === 'run_retire');
  assert.equal(first.calls.observationCloses, 0);

  first.publishView('s_retire', {
    runs: [],
    session: { id: 's_retire', title: '', lastRun: { runId: 'run_retire', status: 'completed' } },
  });
  await waitForTest(() => first.calls.observationCloses === 1);
  const actorTreeReadsAfterRetirement = first.calls.agentTrees.length;
  first.emitActor(
    's_retire',
    {
      sequence: 1,
      kind: 'turn_completed',
      actorPath: '/root',
      turnId: 'turn_retire',
      createdAt: '2026-08-02T12:00:01.000Z',
    },
    {
      rootPath: '/root',
      actors: [],
      activeNonRootTurns: 0,
      maxConcurrentThreads: 4,
      revision: 1,
    },
  );
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(first.calls.agentTrees.length, actorTreeReadsAfterRetirement);

  first.disconnect();
  await waitForTest(() => adapter.snapshot().state === 'uninitialized');
  await adapter.initialize();
  assert.deepEqual(second.calls.observed, []);
  await adapter.close();
});

test('observation reopen keeps the terminal Run and a monotonic live revision', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_reobserve');
  const controller = new RuntimeProjectionController(
    createPendingSdkRuntimeProjection(100).profileSnapshot(),
  );
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
    projectionController: controller,
  });

  await adapter.initialize();
  await adapter.ensureObserved('s_reobserve');
  fake.publishView('s_reobserve', {
    runs: [{ runId: 'run_first', phase: 'running', provider: 'anthropic' }],
  });
  fake.publishView('s_reobserve', {
    runs: [],
    session: { id: 's_reobserve', title: '', lastRun: { runId: 'run_first', status: 'completed' } },
  });
  await waitForTest(() => fake.calls.observationCloses === 1);
  const firstTerminalRevision = controller.sessionLiveSnapshot('s_reobserve').projectionRevision;

  await adapter.ensureObserved('s_reobserve');
  const reopenedTerminal = await adapter.readSessionLiveSnapshot('s_reobserve');
  assert.equal(reopenedTerminal.lastTerminalRun?.runId, 'run_first');
  await waitForTest(() => fake.calls.observationCloses === 2);

  fake.publishView('s_reobserve', {
    runs: [{ runId: 'run_second', phase: 'running', provider: 'anthropic' }],
  });
  await adapter.ensureObserved('s_reobserve');
  const second = controller.sessionLiveSnapshot('s_reobserve');
  assert.equal(second.activeRun?.runId, 'run_second');
  assert.ok(second.projectionRevision > firstTerminalRevision);
  await adapter.close();
});

test('observation invalidation preserves a monotonic live revision for a missed renderer signal', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_invalidated_revision');
  fake.publishView('s_invalidated_revision', {
    runs: [{ runId: 'run_before_invalidation', phase: 'running', provider: 'anthropic' }],
  });
  const originalObserve = fake.runtime.sessions.observeView.bind(fake.runtime.sessions);
  fake.runtime.sessions.observeView = async (...args) => {
    // The Host's view when the observation reopens: the Run that followed the missed signal.
    if (fake.calls.observed.length > 0)
      fake.publishView('s_invalidated_revision', {
        runs: [{ runId: 'run_after_invalidation', phase: 'running', provider: 'anthropic' }],
      });
    return originalObserve(...args);
  };
  const controller = new RuntimeProjectionController(
    createPendingSdkRuntimeProjection(100).profileSnapshot(),
  );
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
    projectionController: controller,
  });

  await adapter.initialize();
  await adapter.ensureObserved('s_invalidated_revision');
  fake.publishView('s_invalidated_revision', {
    activity: {
      runId: 'run_before_invalidation',
      managedTask: { phase: 'verifying', round: 1, maximumRounds: 2 },
    },
  });
  fake.publishView('s_invalidated_revision', {
    activity: {
      runId: 'run_before_invalidation',
      managedTask: { phase: 'verifying', round: 2, maximumRounds: 2 },
    },
  });
  await waitForTest(
    () => controller.sessionLiveSnapshot('s_invalidated_revision').projectionRevision >= 3,
  );
  const revisionBeforeInvalidation =
    controller.sessionLiveSnapshot('s_invalidated_revision').projectionRevision;

  fake.invalidateObservation('s_invalidated_revision', 'event_overflow');
  await waitForTest(() => {
    try {
      return (
        controller.sessionLiveSnapshot('s_invalidated_revision').activeRun?.runId ===
        'run_after_invalidation'
      );
    } catch (error: unknown) {
      if (error instanceof RuntimeProjectionUnavailableError) return false;
      throw error;
    }
  });
  assert.ok(
    controller.sessionLiveSnapshot('s_invalidated_revision').projectionRevision >
      revisionBeforeInvalidation,
  );
  await adapter.close();
});

test('the foreground live snapshot receives idle settings and releases the previous foreground observer', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_foreground');
  fake.sessions.add('s_other');
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  try {
    await adapter.readSessionLiveSnapshot('s_foreground', true);
    assert.equal(fake.calls.observationCloses, 0);
    fake.settings.set('s_foreground', { revision: 1, value: { workMode: 'coding' } });
    fake.publishView('s_foreground', {});
    assert.equal(
      (await adapter.readSessionLiveSnapshot('s_foreground')).settings?.value.workMode,
      'coding',
    );
    await adapter.readSessionLiveSnapshot('s_other', true);
    assert.equal(fake.calls.observationCloses, 1);
    assert.deepEqual(fake.calls.observed, ['s_foreground', 's_other']);
  } finally {
    await adapter.close();
  }
});

function holdNextSessionObservation(fake: ReturnType<typeof createFakeRuntime>, sessionId: string) {
  const original = fake.runtime.sessions.observeView;
  let started!: () => void;
  const starting = new Promise<void>((resolve) => {
    started = resolve;
  });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let held = false;
  fake.runtime.sessions.observeView = async (...args) => {
    if (args[0] === sessionId && !held) {
      held = true;
      started();
      await gate;
    }
    return original(...args);
  };
  return { starting, release };
}

test('a late foreground read cannot replace the newer foreground subscription', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_late');
  fake.sessions.add('s_selected');
  const { starting, release } = holdNextSessionObservation(fake, 's_late');
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  try {
    const older = adapter.readSessionLiveSnapshot('s_late', true);
    await starting;
    // Cold observations open one at a time, so the newer read finishes after the older one.
    const newer = adapter.readSessionLiveSnapshot('s_selected', true);
    release();
    await older;
    await newer;
    fake.settings.set('s_selected', { revision: 1, value: { workMode: 'agent' } });
    fake.publishView('s_selected', {});
    assert.equal(
      (await adapter.readSessionLiveSnapshot('s_selected')).settings?.value.workMode,
      'agent',
    );
  } finally {
    release();
    await adapter.close();
  }
});

test('a one-shot terminal Actor snapshot does not leave Session or Actor polling alive', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_actor_snapshot');
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  const snapshot = await adapter.actorTreeSnapshot('s_actor_snapshot');

  assert.equal(snapshot.sessionId, 's_actor_snapshot');
  assert.deepEqual(fake.calls.observed, ['s_actor_snapshot']);
  assert.equal(fake.calls.observationCloses, 1);
  const actorReadsAfterSnapshot = fake.calls.agentTrees.length;
  fake.emitActor(
    's_actor_snapshot',
    {
      sequence: 1,
      kind: 'turn_completed',
      actorPath: '/root',
      turnId: 'turn_terminal',
      createdAt: '2026-08-02T12:00:01.000Z',
    },
    {
      rootPath: '/root',
      actors: [],
      activeNonRootTurns: 0,
      maxConcurrentThreads: 4,
      revision: 1,
    },
  );
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(fake.calls.agentTrees.length, actorReadsAfterSnapshot);
  await adapter.close();
});

test('Actor snapshot rejects an old attachment after a same-runtime-id replacement', async () => {
  const first = createFakeRuntime('rt_actor_same_id');
  const second = createFakeRuntime('rt_actor_same_id');
  const sessionId = 's_actor_same_id_replacement';
  first.sessions.add(sessionId);
  second.sessions.add(sessionId);
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => first.runtime,
    identityStore: testIdentityStore,
  });
  await adapter.initialize();

  const privateAdapter = adapter as unknown as {
    client: KodaXHostClient<'local'> | null;
    state: string;
    ensureActorObserved(client: KodaXHostClient<'local'>, sessionId: string): Promise<unknown>;
  };
  const ensureActorObserved = privateAdapter.ensureActorObserved.bind(privateAdapter);
  privateAdapter.ensureActorObserved = async (client, requestedSessionId) => {
    const observed = await ensureActorObserved(client, requestedSessionId);
    // Model the exact race: the old Actor observer is ready, then a replacement attachment with
    // the same public runtimeId becomes authoritative before the IPC continuation returns it.
    privateAdapter.client = v1BridgeHostClient(() => second.runtime);
    privateAdapter.state = 'ready';
    return observed;
  };

  await assert.rejects(
    adapter.actorTreeSnapshot(sessionId),
    // The v2 Host link fence or the later Actor fence, whichever sees the replacement first.
    /connection changed while reading Agent Actor snapshot|reach different Hosts/i,
  );
  await adapter.close();
  await first.runtime.close();
});

test('concurrent Actor snapshots for one Session share the whole bootstrap operation', async () => {
  const fake = createFakeRuntime();
  const sessionId = 's_actor_snapshot_singleflight';
  fake.sessions.add(sessionId);
  const originalTree = fake.runtime.agents.tree.bind(fake.runtime.agents);
  let signalTreeStarted!: () => void;
  const treeStarted = new Promise<void>((resolve) => {
    signalTreeStarted = resolve;
  });
  let releaseTree!: () => void;
  const treeGate = new Promise<void>((resolve) => {
    releaseTree = resolve;
  });
  let treeCalls = 0;
  fake.runtime.agents.tree = async (...args) => {
    treeCalls += 1;
    signalTreeStarted();
    await treeGate;
    return originalTree(...args);
  };
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  const first = adapter.actorTreeSnapshot(sessionId);
  await treeStarted;
  const second = adapter.actorTreeSnapshot(sessionId);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(treeCalls, 1);

  releaseTree();
  const [firstSnapshot, secondSnapshot] = await Promise.all([first, second]);
  assert.deepEqual(secondSnapshot, firstSnapshot);
  assert.equal(treeCalls, 1);
  assert.equal(fake.calls.agentTrees.length, 1);
  await adapter.close();
});

test('Actor snapshot retirement waits for buffered observation demand', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_actor_buffered_run');
  fake.publishView('s_actor_buffered_run', {
    runs: [{ runId: 'run_buffered', phase: 'running', provider: 'anthropic' }],
  });
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await adapter.actorTreeSnapshot('s_actor_buffered_run');

  assert.equal(projectedRunId(adapter, 's_actor_buffered_run'), 'run_buffered');
  assert.equal(fake.calls.observationCloses, 0);
  await adapter.close();
  assert.equal(fake.calls.observationCloses, 1);
});

test('blocked Actor telemetry cannot hold the next cold Session observation', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_actor_blocker');
  fake.sessions.add('s_actor_follower');
  const agents = fake.runtime.agents as unknown as {
    tree(sessionId: string): Promise<AgentTreeSnapshot>;
  };
  const originalTree = agents.tree.bind(agents);
  let signalTreeStarted!: () => void;
  const treeStarted = new Promise<void>((resolve) => {
    signalTreeStarted = resolve;
  });
  let releaseTree!: () => void;
  const treeRelease = new Promise<void>((resolve) => {
    releaseTree = resolve;
  });
  agents.tree = async (sessionId) => {
    if (sessionId === 's_actor_blocker') {
      signalTreeStarted();
      await treeRelease;
    }
    return originalTree(sessionId);
  };
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  const firstOpening = adapter.ensureObserved('s_actor_blocker');
  await treeStarted;
  try {
    const history = await Promise.race([
      adapter.readProductHistory('s_actor_follower'),
      new Promise<never>((_resolve, reject) => {
        setTimeout(() => reject(new Error('history waited for Actor telemetry')), 250);
      }),
    ]);
    assert.equal(history.outcome, 'ready');

    const follower = await Promise.race([
      adapter.readSessionLiveSnapshot('s_actor_follower'),
      new Promise<never>((_resolve, reject) => {
        setTimeout(() => reject(new Error('cold observation waited for Actor telemetry')), 250);
      }),
    ]);
    assert.equal(follower.sessionId, 's_actor_follower');
  } finally {
    releaseTree();
    await firstOpening;
    await adapter.close();
  }
});

test('a successfully resynced terminal invalidation retires its replacement observation', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_terminal_resync');
  const originalObserve = fake.runtime.sessions.observeView.bind(fake.runtime.sessions);
  fake.runtime.sessions.observeView = async (...args) => {
    // The resynced view shows the compaction finished while the observation was invalid.
    if (fake.calls.observed.length > 0)
      fake.publishView('s_terminal_resync', {
        activity: { runId: 'run_compacting', compacting: false },
      });
    return originalObserve(...args);
  };
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await adapter.ensureObserved('s_terminal_resync');
  fake.publishView('s_terminal_resync', {
    activity: { runId: 'run_compacting', compacting: true },
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  fake.invalidateObservation('s_terminal_resync', 'event_overflow');

  await waitForTest(() => fake.calls.observed.length === 2);
  await waitForTest(() => fake.calls.observationCloses === 2);
  await adapter.close();
  assert.equal(fake.calls.observationCloses, 2);
});

test('invalidation preserves only a factually in-flight local compaction call', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_local_compaction_resync');
  let markCompactStarted!: () => void;
  const compactStarted = new Promise<void>((resolve) => {
    markCompactStarted = resolve;
  });
  let releaseCompact!: () => void;
  const compactGate = new Promise<void>((resolve) => {
    releaseCompact = resolve;
  });
  fake.runtime.sessions.compact = async () => {
    markCompactStarted();
    await compactGate;
    return { compacted: true, tokensBefore: 200, tokensAfter: 80, messages: [] };
  };
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  const compacting = adapter.compactSession({
    sessionId: 's_local_compaction_resync',
    provider: 'anthropic',
  });
  await compactStarted;
  fake.invalidateObservation('s_local_compaction_resync', 'event_overflow');
  await waitForTest(() => fake.calls.observed.length === 2);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(fake.calls.observationCloses, 1);

  releaseCompact();
  await compacting;
  await waitForTest(() => fake.calls.observationCloses === 2);
  await adapter.close();
  assert.equal(fake.calls.observationCloses, 2);
});

test('a disconnected compaction marker cannot keep a fresh terminal observation alive', async () => {
  const first = createFakeRuntime();
  const second = createFakeRuntime();
  for (const fake of [first, second]) {
    fake.sessions.add('s_compaction_reconnect');
    fake.settings.set('s_compaction_reconnect', { revision: 0, value: {} });
  }
  let factoryCalls = 0;
  const runtimes = [first.runtime, second.runtime];
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => {
      const runtime = runtimes[factoryCalls++];
      if (!runtime) throw new Error('unexpected Runtime reconnect attempt');
      return runtime;
    },
    identityStore: testIdentityStore,
  });

  await adapter.ensureObserved('s_compaction_reconnect');
  first.publishView('s_compaction_reconnect', {
    activity: { runId: 'run_compacting', compacting: true },
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(first.calls.observationCloses, 0);

  first.disconnect();
  await waitForTest(() => adapter.snapshot().state === 'uninitialized');
  await adapter.initialize();

  await waitForTest(() => second.calls.observationCloses === 1);
  assert.deepEqual(second.calls.observed, ['s_compaction_reconnect']);
  assert.equal(second.calls.observationCloses, 1);
  await adapter.close();
});

test('background log reads follow the selected Host shell and return bounded current output', async () => {
  const sessionId = 's_background_log';
  const shellId = 'sh_background_log';
  const log = path.join(tmpdir(), `kodax-bg-${Date.now()}-spacet.log`);
  const fake = createFakeRuntime();
  fake.sessions.add(sessionId);
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  await writeFile(log, 'first line\n', { flag: 'wx' });
  try {
    await adapter.readSessionLiveSnapshot(sessionId, true);
    fake.publishView(sessionId, {
      backgroundShells: [
        {
          id: shellId,
          command: 'example',
          outputFile: log,
          status: 'running',
          startedAt: Date.now(),
        },
      ],
    });
    assert.deepEqual(await adapter.readBackgroundLog(sessionId, shellId), {
      text: 'first line\n',
      truncated: false,
    });
    await appendFile(log, 'x'.repeat(65_536));
    assert.deepEqual(await adapter.readBackgroundLog(sessionId, shellId), {
      text: 'x'.repeat(65_536),
      truncated: true,
    });
    await assert.rejects(adapter.readBackgroundLog(sessionId, 'wrong-shell'), /unavailable/);
    await assert.rejects(adapter.readBackgroundLog('missing-session', shellId), /unavailable/);
    fake.publishView(sessionId, {
      backgroundShells: [
        {
          id: shellId,
          command: 'example',
          outputFile: path.join(tmpdir(), 'other.log'),
          status: 'running',
          startedAt: Date.now(),
        },
      ],
    });
    await assert.rejects(adapter.readBackgroundLog(sessionId, shellId), /outside/);
  } finally {
    await adapter.close();
    await rm(log, { force: true });
  }
});

test('an active context compaction retains observation until its canonical end', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_compacting');
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  await adapter.ensureObserved('s_compacting');
  fake.publishView('s_compacting', { activity: { runId: 'run_compacting', compacting: true } });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(fake.calls.observationCloses, 0);

  fake.publishView('s_compacting', { activity: { runId: 'run_compacting', compacting: false } });
  await waitForTest(() => fake.calls.observationCloses === 1);
  await adapter.close();
});

test('Coder observation pushes canonical Actor tree changes with an independent cursor', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_1');
  const pushed: unknown[] = [];
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
    push: (channel, payload) => {
      if (channel === 'agent.actor.changed') pushed.push(payload);
    },
  });

  await adapter.ensureObserved('s_1');
  await waitForTest(() => pushed.length === 1);
  assert.equal((pushed[0] as { eventCursor: number }).eventCursor, 0);

  const changedTree: AgentTreeSnapshot = {
    rootPath: '/root',
    actors: [
      {
        path: '/root',
        taskName: 'root',
        kind: 'native',
        state: 'running',
        capabilities: {
          tools: [],
          filesystem: 'write',
          network: true,
          providers: [],
          canAskUser: true,
        },
        turnIds: ['turn_root'],
        currentTurnId: 'turn_root',
        mailboxCursor: 0,
        createdAt: '2026-07-27T00:00:00.000Z',
        updatedAt: '2026-07-27T00:00:02.000Z',
        revision: 2,
      },
      {
        path: '/root/reviewer',
        taskName: 'reviewer',
        parentPath: '/root',
        kind: 'native',
        state: 'running',
        capabilities: {
          tools: [],
          filesystem: 'read',
          network: false,
          providers: [],
          canAskUser: false,
        },
        turnIds: ['turn_review'],
        currentTurnId: 'turn_review',
        mailboxCursor: 0,
        createdAt: '2026-07-27T00:00:01.000Z',
        updatedAt: '2026-07-27T00:00:02.000Z',
        revision: 2,
        latestTurn: {
          turnId: 'turn_review',
          state: 'running',
          summary: 'Reviewing the patch',
          summaryTruncated: false,
          recentActivity: [],
        },
      },
    ],
    activeNonRootTurns: 1,
    maxConcurrentThreads: 4,
    revision: 2,
  };
  fake.emitActor(
    's_1',
    {
      sequence: 1,
      kind: 'turn_started',
      actorPath: '/root/reviewer',
      turnId: 'turn_review',
      createdAt: '2026-07-27T00:00:02.000Z',
    },
    changedTree,
  );
  await waitForTest(() => pushed.length === 2);

  const snapshot = pushed[1] as {
    eventCursor: number;
    activeNonRootTurns: number;
    actors: Array<{ path: string; currentTurnId?: string }>;
  };
  assert.equal(snapshot.eventCursor, 1);
  assert.equal(snapshot.activeNonRootTurns, 1);
  assert.equal(snapshot.actors[1]?.path, '/root/reviewer');
  assert.equal(snapshot.actors[1]?.currentTurnId, 'turn_review');
  assert.deepEqual(fake.calls.agentWaits.slice(0, 2), [
    { sessionId: 's_1', afterSequence: 0 },
    { sessionId: 's_1', afterSequence: 0 },
  ]);
  await adapter.close();
});

test('deleting a session closes and removes its authoritative live observation', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_1');
  const controller = new RuntimeProjectionController(
    createPendingSdkRuntimeProjection(100).profileSnapshot(),
  );
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
    projectionController: controller,
  });

  await adapter.ensureObserved('s_1');
  assert.deepEqual(fake.calls.observed, ['s_1']);
  assert.equal(controller.sessionLiveSnapshot('s_1').sessionId, 's_1');
  await adapter.deleteSession('s_1');

  assert.equal(fake.calls.observationCloses, 1);
  assert.throws(() => controller.sessionLiveSnapshot('s_1'), RuntimeProjectionUnavailableError);
  await adapter.close();
  assert.equal(fake.calls.observationCloses, 1);
});

test('deleting a Runtime-missing session is idempotent and allows legacy cleanup', async () => {
  const fake = createFakeRuntime();
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  assert.equal(await adapter.deleteSession('s_missing'), 'not_found');
  await adapter.close();
});

test('observation with an omitted model retains inheritance instead of pinning a provider default', async (t) => {
  class NoopRuntimeStore extends SessionRuntimeStore {
    override async set(): Promise<boolean> {
      return true;
    }
  }

  await kodaxHost.disposeAll();
  setSessionRuntimeStoreForTesting(new NoopRuntimeStore(path.resolve('C:\\unused')));
  t.after(async () => {
    setSessionRuntimeStoreForTesting(null);
    await kodaxHost.disposeAll();
  });
  kodaxHost.createSession({
    existingSessionId: 's_auto_default_model',
    projectRoot: path.resolve('C:\\project'),
    provider: 'zai-coding',
    permissionMode: 'auto',
  });

  const fake = createFakeRuntime();
  fake.sessions.add('s_auto_default_model');
  fake.settings.set('s_auto_default_model', {
    revision: 0,
    value: {
      provider: 'zai-coding',
      effort: 'high',
      permissionMode: 'auto',
    },
  });
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await adapter.ensureObserved('s_auto_default_model');
  await waitForTest(() => kodaxHost.get('s_auto_default_model')?.reasoningMode === 'high');

  assert.equal(kodaxHost.get('s_auto_default_model')?.model, undefined);
  assert.equal(kodaxHost.get('s_auto_default_model')?.reasoningMode, 'high');
  await adapter.close();
});

test('observation with an omitted model preserves an explicit create-time model', async (t) => {
  // Mirror of the Auto-LLM default-materialization test above: the daemon
  // admission snapshot omits `model` because Space has not pushed its settings
  // yet. An explicit create-time model must survive that install-time recovery;
  // "absent snapshot model" means "no daemon override", not "use provider default".
  class NoopRuntimeStore extends SessionRuntimeStore {
    override async set(): Promise<boolean> {
      return true;
    }
  }

  await kodaxHost.disposeAll();
  setSessionRuntimeStoreForTesting(new NoopRuntimeStore(path.resolve('C:\\unused')));
  t.after(async () => {
    setSessionRuntimeStoreForTesting(null);
    await kodaxHost.disposeAll();
  });
  kodaxHost.createSession({
    existingSessionId: 's_explicit_model',
    projectRoot: path.resolve('C:\\project'),
    provider: 'zai-coding',
    model: 'glm-5.3',
    permissionMode: 'auto',
  });

  const fake = createFakeRuntime();
  fake.sessions.add('s_explicit_model');
  fake.settings.set('s_explicit_model', {
    revision: 0,
    value: {
      provider: 'zai-coding',
      effort: 'high',
      permissionMode: 'auto',
    },
  });
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  await adapter.ensureObserved('s_explicit_model');
  await waitForTest(() => kodaxHost.get('s_explicit_model')?.reasoningMode === 'high');

  assert.equal(kodaxHost.get('s_explicit_model')?.model, 'glm-5.3');
  await adapter.close();
});

test('Runtime permission grants keep their opaque v2 revision for listing and revocation', async () => {
  const fake = createFakeRuntime();
  const revokes: V1BridgeParams[] = [];
  answerHost(fake.runtime, {
    'permission.grant.list': () => ({
      revision: '3',
      items: [{ id: 'grant_1', toolName: 'bash', sessionId: 's_1', createdAt: 1 }],
    }),
    'permission.grant.revoke': (params) => {
      revokes.push(params);
      if (params.ifRevision !== '3') throw hostError('conflict', 'revision_mismatch');
      return {};
    },
  });
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  assert.deepEqual(await adapter.listPermissionGrants(), {
    revision: '3',
    items: [{ id: 'grant_1', toolName: 'bash', sessionId: 's_1', createdAt: 1 }],
  });
  assert.equal(await adapter.revokePermissionGrant('grant_1', '3'), true);
  assert.equal(await adapter.revokePermissionGrant('grant_1', '2'), false);
  assert.deepEqual(
    revokes.map(({ grantId, ifRevision }) => ({ grantId, ifRevision })),
    [
      { grantId: 'grant_1', ifRevision: '3' },
      { grantId: 'grant_1', ifRevision: '2' },
    ],
  );
  await adapter.close();
});

function answerInteractions(
  runtime: FixtureRuntime,
  items: readonly Readonly<Record<string, unknown>>[],
  status = 'answered',
): V1BridgeParams[] {
  const responses: V1BridgeParams[] = [];
  answerHost(runtime, {
    'interaction.list': () => ({ items }),
    'interaction.respond': (params) => {
      responses.push(params);
      return { status };
    },
  });
  return responses;
}

const pendingPermission = (
  id: string,
  grantSuggestions: readonly { id: string; kind: string; label: string }[],
) => ({
  id,
  sessionId: 's_1',
  runId: 'run_1',
  createdAt: 1,
  kind: 'permission',
  request: { toolName: 'bash', grantSuggestions },
});

test('Runtime persistent permission responses return only the Runtime-issued suggestion ID', async () => {
  const fake = createFakeRuntime();
  const responses = answerInteractions(fake.runtime, [
    pendingPermission('permission_1', [
      { id: 'session_scope', kind: 'session', label: 'Allow this exact command for this task' },
      { id: 'persistent_scope', kind: 'persistent', label: 'Always allow: npm test' },
    ]),
  ]);
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  assert.equal(await adapter.respondPermission('permission_1', 'allow_always'), true);
  assert.deepEqual(
    responses.map(({ interactionId, response }) => ({ interactionId, response })),
    [
      {
        interactionId: 'permission_1',
        response: {
          kind: 'permission',
          decision: { type: 'allow_always', suggestionId: 'persistent_scope' },
        },
      },
    ],
  );
  assert.equal(typeof responses[0]?.requestId, 'string');
  await adapter.close();
});

test('Runtime persistent permission responses fail closed without a persistent suggestion', async () => {
  const fake = createFakeRuntime();
  const responses = answerInteractions(fake.runtime, [
    pendingPermission('permission_session_only', [
      { id: 'session_scope', kind: 'session', label: 'Allow this exact command for this task' },
    ]),
  ]);
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  assert.equal(await adapter.respondPermission('permission_session_only', 'allow_always'), false);
  assert.equal(await adapter.respondPermission('permission_missing', 'allow_once'), false);
  assert.deepEqual(responses, []);
  await adapter.close();
});

test('question answers reach the v2 Host by interaction id, and a late one is not accepted', async () => {
  const fake = createFakeRuntime();
  const question = {
    id: 'question_1',
    sessionId: 's_1',
    runId: 'run_1',
    createdAt: 1,
    kind: 'question_input',
    request: { question: 'Name?' },
  };
  const responses = answerInteractions(fake.runtime, [question]);
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  assert.equal(await adapter.respondUserInput('question_1', { value: 'Ada' }), true);
  assert.equal(
    await adapter.respondUserInput('question_1', { cancelled: true, reason: 'skipped' }),
    true,
  );
  assert.deepEqual(
    responses.map(({ response }) => response),
    [{ kind: 'question_input', text: 'Ada' }, { kind: 'skip' }],
  );
  answerInteractions(fake.runtime, [question], 'already_resolved');
  assert.equal(await adapter.respondUserInput('question_1', { value: 'late' }), false);
  await adapter.close();
});

test('v2 session observation invalidation recovers workflow snapshot without replaying events', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_wf_recover');
  const workflowSummary = {
    id: 'wf_recover_1',
    name: 'review',
    status: 'running',
    spawnedAgents: 1,
    startedAt: Date.UTC(2026, 6, 12, 0, 0, 0),
    updatedAt: Date.UTC(2026, 6, 12, 0, 0, 1),
  };
  const workflowDetail = {
    ...workflowSummary,
    items: [],
    counts: { pending: 0, running: 1, completed: 0, failed: 0, cancelled: 0, skipped: 0 },
    progress: {
      spawnedAgents: 1,
      finishedAgents: 0,
      activeAgents: 1,
      failedAgents: 0,
      stoppedAgents: 0,
    },
  };
  answerHost(fake.runtime, {
    'workflow.get': async ({ workflowId }) => {
      if (workflowId !== workflowDetail.id) throw hostError('not_found', 'workflow_not_found');
      return { workflow: workflowDetail };
    },
  });
  let viewOpens = 0;
  let dropObservation: (() => void) | undefined;
  fake.runtime.sessions.observeView = async (sessionId, listener, options) => {
    viewOpens += 1;
    listener({
      ...emptyClientView(sessionId),
      workflows: [workflowSummary],
    } as unknown as ClientSessionView);
    dropObservation = () =>
      options?.onStatus?.({ state: 'closed', reason: 'unavailable', message: 'dropped' });
    return { close() {} };
  };
  const updates: { channel: string; payload: unknown }[] = [];
  const adapter = new RuntimeHostAdapter({
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
    push: (channel, payload) => updates.push({ channel, payload }),
  });
  try {
    await adapter.initialize();
    await adapter.readSessionLiveSnapshot('s_wf_recover');
    await waitForTest(() =>
      updates.some(
        (item) =>
          item.channel === 'workflow.observation' &&
          (item.payload as { status: string }).status === 'ready',
      ),
    );
    assert.equal(updates.filter((item) => item.channel === 'workflow.event').length, 0);
    dropObservation?.();
    await waitForTest(() => viewOpens === 2);
    await waitForTest(
      () =>
        updates.filter(
          (item) =>
            item.channel === 'workflow.observation' &&
            (item.payload as { status: string }).status === 'recovering',
        ).length === 1 &&
        updates.filter(
          (item) =>
            item.channel === 'workflow.observation' &&
            (item.payload as { status: string }).status === 'ready',
        ).length === 2,
    );
    assert.equal(
      updates.filter((item) => item.channel === 'workflow.event').length,
      0,
      'recovery snapshots must not synthesize workflow.event notifications',
    );
  } finally {
    await adapter.close();
  }
});

function runningWorkflow(id: unknown) {
  return {
    id,
    name: 'review',
    status: 'running',
    startedAt: Date.now(),
    items: [],
    counts: { pending: 0, running: 1, completed: 0, failed: 0, cancelled: 0, skipped: 0 },
    progress: {
      spawnedAgents: 1,
      finishedAgents: 0,
      activeAgents: 1,
      failedAgents: 0,
      stoppedAgents: 0,
    },
  };
}

function pagedWorkflowFixture() {
  const fake = createFakeRuntime();
  const firstPage = Array.from({ length: 50 }, (_, i) => ({ id: `s_${i + 1}` }));
  const pages: unknown[] = [];
  const scanned: unknown[] = [];
  const paused: unknown[] = [];
  const details: unknown[] = [];
  let repeatedWorkflowPages = 0;
  answerHost(fake.runtime, {
    'session.list': ({ cursor }) => {
      pages.push(cursor);
      if (cursor === undefined) return { items: firstPage, nextCursor: 'older' };
      if (cursor === 'oldest') {
        assert.equal(pages.filter((c) => c === 'oldest').length, 1);
        return { items: [], nextCursor: 'oldest' };
      }
      assert.equal(cursor, 'older');
      return {
        items: [{ id: 's_50' }, { id: 's_51', workspaceRoot: 'C:\\repo' }],
        nextCursor: 'oldest',
      };
    },
    'workflow.list': ({ sessionId, cursor }) => {
      if (cursor === undefined) scanned.push(sessionId);
      if (sessionId !== 's_51') return { items: [] };
      if (cursor !== undefined) {
        repeatedWorkflowPages++;
        assert.equal(repeatedWorkflowPages, 1, 'workflow cursor must not repeat');
      }
      return { items: [{ id: 'wf_51' }], nextCursor: 'more' };
    },
    'workflow.get': ({ workflowId }) => {
      details.push(workflowId);
      return { workflow: runningWorkflow(workflowId) };
    },
    'workflow.pause': ({ sessionId }) => {
      paused.push(sessionId);
      return {};
    },
  });
  return { fake, pages, scanned, paused, details, repeatedPages: () => repeatedWorkflowPages };
}

test('cold Workflow lookup pages past 50 sessions, stops on the owner and reuses it for control', async () => {
  const { fake, pages, scanned, paused, details, repeatedPages } = pagedWorkflowFixture();
  const adapter = runWaitAdapter(fake);
  try {
    assert.equal((await adapter.getWorkflow('wf_51'))?.projectRoot, 'C:\\repo');
    assert.ok(!pages.includes('oldest'));
    assert.equal(repeatedPages(), 0, 'do not fetch more workflows once the owner is known');
    assert.equal(scanned.length, 51);
    assert.equal(new Set(scanned).size, 51);
    pages.length = 0;
    assert.equal(await adapter.controlWorkflow('pause', 'wf_51'), true);
    assert.deepEqual(paused, ['s_51']);
    assert.equal(pages.length, 0);
  } finally {
    await adapter.close();
  }
  const cold = runWaitAdapter(fake);
  try {
    details.length = 0;
    assert.deepEqual(
      (await cold.listWorkflows()).map((run) => run.runId),
      ['wf_51'],
    );
    assert.equal(repeatedPages(), 1);
    assert.deepEqual(details, ['wf_51']);
    assert.ok(pages.includes('oldest'));
  } finally {
    await cold.close();
  }
});

test('v2 workflow reads, controls, result, runDir, and view.workflows events use v2 Host RPCs', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_1');
  const startedAt = Date.UTC(2026, 6, 12, 0, 0, 0);
  const updatedAt = Date.UTC(2026, 6, 12, 0, 0, 1);
  const endedAt = Date.UTC(2026, 6, 12, 0, 0, 5);
  let status: 'running' | 'paused' | 'completed' = 'running';
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  const currentWorkflow = () => ({
    id: 'workflow_1',
    name: 'review',
    status,
    spawnedAgents: 1,
    startedAt,
    updatedAt: status === 'completed' ? endedAt : updatedAt,
    ...(status === 'completed' ? { endedAt, result: 'Full workflow final output' } : {}),
    runDir: 'C:\\repo\\.kodax\\workflows\\workflow_1',
    latestMessage: status === 'completed' ? 'Done' : 'Checking files',
    items: [],
    counts: {
      pending: 0,
      running: status === 'completed' ? 0 : 1,
      completed: status === 'completed' ? 1 : 0,
      failed: 0,
      cancelled: 0,
      skipped: 0,
    },
    progress: {
      spawnedAgents: 1,
      finishedAgents: status === 'completed' ? 1 : 0,
      activeAgents: status === 'completed' ? 0 : 1,
      failedAgents: 0,
      stoppedAgents: 0,
    },
  });
  fake.runtime.sessions.load = async () => ({
    id: 's_1',
    title: 'Workflow Session',
    surface: 'code',
    workspaceRoot: 'C:\\repo',
    gitRoot: 'C:\\repo',
  });
  answerHost(fake.runtime, {
    'session.list': async () => ({
      items: [
        {
          id: 's_1',
          title: 'Workflow Session',
          archived: false,
          surface: 'code',
          workspaceRoot: 'C:\\repo',
          gitRoot: 'C:\\repo',
        },
      ],
    }),
    'workflow.list': async (params) => {
      calls.push({ method: 'workflow.list', params });
      return {
        items: params.sessionId === 's_1' ? [currentWorkflow()] : [],
      };
    },
    'workflow.get': async (params) => {
      calls.push({ method: 'workflow.get', params });
      if (params.sessionId !== 's_1' || params.workflowId !== 'workflow_1')
        throw hostError('not_found', 'workflow_not_found');
      return { workflow: currentWorkflow() };
    },
    'workflow.pause': async (params) => {
      calls.push({ method: 'workflow.pause', params });
      status = 'paused';
      return {};
    },
    'workflow.resume': async (params) => {
      calls.push({ method: 'workflow.resume', params });
      status = 'running';
      return {};
    },
    'workflow.stop': async (params) => {
      calls.push({ method: 'workflow.stop', params });
      status = 'completed';
      return {};
    },
  });
  let pushView: ((view: ClientSessionView) => void) | undefined;
  fake.runtime.sessions.observeView = async (sessionId, listener) => {
    pushView = listener;
    listener({
      ...emptyClientView(sessionId),
      session: { id: sessionId, title: 'Workflow Session', workspaceRoot: 'C:\\repo' },
      workflows: [],
    } as unknown as ClientSessionView);
    return { close() {} };
  };
  const events: Array<{ channel: string; payload: unknown }> = [];
  const adapter = new RuntimeHostAdapter({
    push: (channel, payload) => {
      if (channel === 'workflow.event' || channel === 'workflow.observation')
        events.push({ channel, payload });
    },
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });

  try {
    assert.equal((await adapter.listWorkflows({ sessionId: 's_1' }))[0]?.runId, 'workflow_1');
    assert.equal((await adapter.getWorkflow('workflow_1'))?.projectRoot, 'C:\\repo');
    assert.equal(
      await adapter.workflowRunDirectory('workflow_1'),
      'C:\\repo\\.kodax\\workflows\\workflow_1',
    );
    assert.equal(await adapter.controlWorkflow('pause', 'workflow_1'), true);
    const pauseCall = calls.find((c) => c.method === 'workflow.pause');
    assert.equal(pauseCall?.params.sessionId, 's_1');
    assert.equal(pauseCall?.params.workflowId, 'workflow_1');
    assert.equal(typeof pauseCall?.params.requestId, 'string');

    assert.equal(await adapter.controlWorkflow('resume', 'workflow_1'), true);

    await adapter.readSessionLiveSnapshot('s_1', true);
    // New workflow appears in view.workflows → workflow_started
    pushView?.({
      ...emptyClientView('s_1'),
      session: { id: 's_1', title: 'Workflow Session', workspaceRoot: 'C:\\repo' },
      workflows: [currentWorkflow()],
    } as unknown as ClientSessionView);
    await waitForTest(() =>
      events.some(
        (e) =>
          e.channel === 'workflow.event' &&
          (e.payload as { type: string }).type === 'workflow_started',
      ),
    );
    // Workflow transitions to completed → workflow_finished + readable result
    status = 'completed';
    pushView?.({
      ...emptyClientView('s_1'),
      session: { id: 's_1', title: 'Workflow Session', workspaceRoot: 'C:\\repo' },
      workflows: [currentWorkflow()],
    } as unknown as ClientSessionView);
    await waitForTest(() =>
      events.some(
        (e) =>
          e.channel === 'workflow.event' &&
          (e.payload as { type: string }).type === 'workflow_finished',
      ),
    );
    assert.equal(await adapter.readWorkflowResult('workflow_1'), 'Full workflow final output');
    // Stopping an already-completed workflow returns false without issuing workflow.stop
    assert.equal(await adapter.controlWorkflow('stop', 'workflow_1'), false);
    assert.equal(calls.filter((c) => c.method === 'workflow.stop').length, 0);
  } finally {
    await adapter.close();
  }
});

test('external Agent controls verify ownership and allow only cancellation while draining', async (t) => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_1');
  const operations: string[] = [];
  let drainOnLookup = false;
  const detail = {
    actor: {
      path: '/external/reviewer',
      taskName: 'external-reviewer',
      objective: 'Review the patch',
      kind: 'external',
      state: 'running',
      createdAt: '2026-07-12T00:00:00.000Z',
      updatedAt: '2026-07-12T00:00:01.000Z',
    },
    turns: [
      {
        turnId: 'turn_1',
        objective: 'Review the patch',
        state: 'running',
        createdAt: '2026-07-12T00:00:00.000Z',
        metadata: { agentId: 'reviewer', protocol: 'a2a' },
      },
    ],
  };
  Object.assign(fake.runtime.agents as unknown as Record<string, unknown>, {
    detail: async () => {
      operations.push('detail');
      if (drainOnLookup) connectV2Clients('rt_test', true);
      return detail;
    },
    output: async () => {
      operations.push('output');
      return { state: 'running', progress: [] };
    },
    send: async () => {
      operations.push('send');
    },
    interrupt: async () => {
      operations.push('interrupt');
    },
  });
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  const taskId = encodeRuntimeActorTaskId({
    actorPath: '/external/reviewer',
    turnId: 'turn_1',
  });
  t.after(() => adapter.close());

  await adapter.sendRuntimeActorTaskInput('s_1', taskId, 'Continue');
  assert.deepEqual(operations, ['detail', 'send', 'detail', 'output']);
  operations.length = 0;

  drainOnLookup = true;
  await assert.rejects(adapter.sendRuntimeActorTaskInput('s_1', taskId, 'More'), {
    name: 'SendNotAdmittedError',
    message: /draining/i,
  });
  assert.deepEqual(operations, ['detail']);
  operations.length = 0;

  await adapter.cancelRuntimeActorTask('s_1', taskId, 'User requested');
  assert.deepEqual(operations, ['detail', 'interrupt', 'detail', 'output']);
  operations.length = 0;

  const unknownTaskId = encodeRuntimeActorTaskId({
    actorPath: '/external/reviewer',
    turnId: 'turn_missing',
  });
  await assert.rejects(
    adapter.sendRuntimeActorTaskInput('s_1', unknownTaskId, 'Do not send'),
    /does not belong to the selected session/,
  );
  assert.deepEqual(operations, ['detail']);
});

test('startup timing retains the original aggregate for redacted export after every failed attempt', async () => {
  const cause = Object.assign(new Error('startup timeout'), {
    code: 'daemon_startup_failed',
    retryable: true,
  });
  const failure = new AggregateError(
    [cause, new Error('cleanup not verified')],
    'startup and cleanup failed',
  );
  const failures: Readonly<Record<string, unknown>>[] = [];
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => {
      throw failure;
    },
    identityStore: testIdentityStore,
    startupTimingFactory: () => ({
      enabled: true,
      mark: (_stage, phase, data) => {
        if (phase === 'failed' && data) failures.push(data);
      },
    }),
  });
  try {
    await assert.rejects(adapter.initialize(), (error: unknown) => error === failure);
    await assert.rejects(adapter.initialize(), (error: unknown) => error === failure);
    assert.equal(failures.length, 2);
    for (const record of failures) assert.equal(record.failure, failure);
  } finally {
    await adapter.close();
  }
});

test('daemon capability upgrade failures explain restart and active blockers', async () => {
  const error = Object.assign(new Error('runtimeAutoModeGuardrail requires a newer daemon'), {
    code: 'daemon_capability_upgrade_required',
    recoverable: true,
    restartRequired: true,
    preflight: { blockers: ['active_runs', 'pending_interactions'] },
  });
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => Promise.reject(error),
    identityStore: testIdentityStore,
  });

  await assert.rejects(adapter.initialize(), /runtimeAutoModeGuardrail/);
  assert.match(adapter.snapshot().error ?? '', /capability upgrade required/i);
  assert.match(adapter.snapshot().error ?? '', /automatic restart is blocked/i);
  assert.match(adapter.snapshot().error ?? '', /active_runs, pending_interactions/);
  await adapter.close();

  const attemptedError = Object.assign(new Error('durable settlement needs recovery'), {
    code: 'daemon_capability_upgrade_required',
    recoverable: true,
    restartRequired: true,
    preflight: { blockers: [] },
  });
  const attemptedAdapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => Promise.reject(attemptedError),
    identityStore: testIdentityStore,
  });
  await assert.rejects(attemptedAdapter.initialize(), /durable settlement/);
  assert.match(
    attemptedAdapter.snapshot().error ?? '',
    /replacement was attempted but did not complete/i,
  );
  assert.doesNotMatch(attemptedAdapter.snapshot().error ?? '', /reconnect automatically/i);
  await attemptedAdapter.close();
});

test('a blocked startup abandons only the Space-owned exit recovery record', async () => {
  let abandoned = 0;
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    identityStore: {
      ...testIdentityStore,
      abandonExitRecovery: async () => {
        abandoned += 1;
        return true;
      },
    },
    runtimeFactory: async () => Promise.reject(new Error('unexpected Space Runtime attach')),
  });

  assert.equal(await adapter.abandonPendingRuntimeExit(), true);
  assert.equal(abandoned, 1);
});

// rc.6: a session.view push over 8 MiB arrives as an `interrupted` status. Space rebuilds the
// observation once; when the full view is also too large to reopen, nothing retries in a loop.
test('an oversized product view triggers one observation rebuild, not a reopen loop', async () => {
  for (const reopenTooLarge of [false, true]) {
    const fake = createFakeRuntime();
    fake.sessions.add('s_1');
    const observeView = fake.runtime.sessions.observeView!.bind(fake.runtime.sessions);
    let reportStatus: ((status: { readonly state: 'interrupted' }) => void) | undefined;
    let viewOpens = 0;
    fake.runtime.sessions.observeView = async (id, listener, options) => {
      viewOpens += 1;
      if (reopenTooLarge && viewOpens > 1) {
        throw Object.assign(new Error('session.view.observe response is over the frame limit'), {
          code: 'response_too_large',
        });
      }
      reportStatus ??= options?.onStatus;
      return observeView(id, listener);
    };
    const invalidations: unknown[] = [];
    const adapter = new RuntimeHostAdapter({
      profileRoot: path.resolve('C:\\isolated-profile'),
      runtimeFactory: async () => fake.runtime,
      identityStore: testIdentityStore,
      push: (channel, value) => {
        if (channel === 'session.liveInvalidated') invalidations.push(value);
      },
    });
    try {
      await adapter.initialize();
      await adapter.ensureObserved('s_1');
      reportStatus?.({ state: 'interrupted' });
      await waitForTest(() => viewOpens === 2);
      await new Promise((resolve) => setTimeout(resolve, 100));
      assert.equal(viewOpens, 2, `reopenTooLarge=${reopenTooLarge}`);
      assert.equal(invalidations.length, 1);
    } finally {
      await adapter.close();
    }
  }
});

test('v2 actor.agents, agent.registration.list, and preflight handle sessionId and fallback cleanly', async () => {
  const fake = createFakeRuntime();
  const registration = {
    agentId: 'ext:reviewer',
    displayName: 'Reviewer',
    description: 'Remote reviewer',
    enabled: true,
    executorId: 'a2a',
    protocol: 'a2a',
    configurationRevision: 'rev-2',
    endpointIdentityHash: 'hash-1',
    credentialConfigured: true,
    capabilities: {
      streaming: 'supported',
      durableTasks: 'conditional',
      inputRequired: 'unsupported',
      cancellation: 'supported',
      artifacts: 'supported',
    },
    effects: { remote: 'read', workspace: 'none' },
    diagnostics: [],
  };
  const host = createFakeHostClient({
    'agent.registration.list': () => ({ items: [registration] }),
    'actor.agents': (params) => {
      const { sessionId } = params as { sessionId: string };
      if (sessionId === 's_draft') throw hostError('not_found', 'session_not_found');
      return {
        items: [
          {
            id: 'ext:reviewer',
            name: 'Reviewer',
            description: 'Remote reviewer',
            protocol: 'a2a',
            configurationRevision: 'rev-2',
            control: { followup: true, interrupt: true, streaming: true, artifacts: true },
            effects: { remote: 'read', workspace: 'none' },
            dispatch: { status: 'busy', reasons: ['slot busy'], retryAfterMs: 4_000 },
          },
        ],
      };
    },
  });
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    hostClientFactory: host.factory,
    identityStore: testIdentityStore,
  });

  // With sessionId: uses actor.agents for live dispatch status/reasons.
  const live = await adapter.listRuntimeDispatchableAgents({
    sessionId: 's_active',
    readOnly: true,
  });
  assert.equal(live[0]?.dispatchability.status, 'busy');
  assert.deepEqual(live[0]?.dispatchability.reasons, ['slot busy']);

  // Preflight surfaces live reasons and revision mismatch.
  const preflightBusy = await adapter.preflightRuntimeAgent({
    agentId: 'ext:reviewer',
    sessionId: 's_active',
    readOnly: true,
    expectedConfigurationRevision: 'rev-1',
  });
  assert.equal(preflightBusy.ok, false);
  assert.deepEqual(preflightBusy.reasons, ['slot busy', 'configuration revision changed']);

  // Without sessionId: uses agent.registration.list cleanly without crashing.
  const withoutSession = await adapter.listRuntimeDispatchableAgents({ readOnly: true });
  assert.equal(withoutSession[0]?.descriptor.agentId, 'ext:reviewer');
  assert.equal(withoutSession[0]?.dispatchability.status, 'dispatchable');

  // With draft sessionId returning not_found: falls back cleanly to agent.registration.list.
  const draftFallback = await adapter.listRuntimeDispatchableAgents({
    sessionId: 's_draft',
    readOnly: true,
  });
  assert.equal(draftFallback[0]?.descriptor.agentId, 'ext:reviewer');

  // Registrations list enriches inputRequired from actor.agents when sessionId exists.
  const regsWithSession = await adapter.listRuntimeAgentRegistrations({ sessionId: 's_active' });
  assert.equal(regsWithSession[0]?.inputRequired, true);
  const regsWithoutSession = await adapter.listRuntimeAgentRegistrations();
  assert.equal(regsWithoutSession[0]?.inputRequired, false);

  await adapter.close();
});

test('v2 actor.spawn sends agent spec with requestId and translates structured v2 error codes', async () => {
  const fake = createFakeRuntime();
  const T0 = Date.parse('2026-07-19T00:00:00.000Z');
  const T1 = Date.parse('2026-07-19T00:00:01.000Z');
  let nextError: Error | undefined;
  const host = createFakeHostClient({
    'session.get': () => ({
      session: {
        id: 's_1',
        title: 't',
        projectRoot: 'C:\\repo',
        createdAt: T0,
        updatedAt: T0,
        lastMessageAt: T0,
        messageCount: 0,
      },
      phase: 'idle',
    }),
    'actor.spawn': () => {
      if (nextError) {
        const err = nextError;
        nextError = undefined;
        throw err;
      }
      return { actorPath: '/root/external-ext-reviewer', turnId: 'turn_1' };
    },
    'actor.get': () => ({
      actor: {
        path: '/root/external-ext-reviewer',
        taskName: 'external-ext-reviewer',
        parentPath: '/root',
        kind: 'external',
        state: 'running',
        capabilities: {
          tools: [],
          filesystem: 'read',
          network: false,
          providers: [],
          canAskUser: false,
        },
        turnIds: ['turn_1'],
        currentTurnId: 'turn_1',
        mailboxCursor: 0,
        createdAt: T0,
        updatedAt: T1,
        revision: 1,
      },
      turns: [
        {
          turnId: 'turn_1',
          actorPath: '/root/external-ext-reviewer',
          sequence: 1,
          state: 'running',
          objective: 'Check diff',
          forkTurns: 'none',
          createdAt: T0,
          startedAt: T1,
          revision: 1,
          metadata: {
            agentId: 'ext:reviewer',
            protocol: 'a2a',
            expectedConfigurationRevision: 'rev-2',
          },
        },
      ],
      mailbox: [],
    }),
    'actor.output': () => ({
      actorPath: '/root/external-ext-reviewer',
      turnId: 'turn_1',
      state: 'running',
      progress: [{ sequence: 1, kind: 'status', summary: 'Analyzing', createdAt: T1 }],
    }),
    'actor.send': () => ({}),
    'actor.interrupt': () => ({}),
  });
  const adapter = new RuntimeHostAdapter({
    profileRoot: path.resolve('C:\\isolated-profile'),
    runtimeFactory: async () => fake.runtime,
    hostClientFactory: host.factory,
    identityStore: testIdentityStore,
  });

  const task = await adapter.startRuntimeActorTask({
    sessionId: 's_1',
    agentId: 'ext:reviewer',
    objective: 'Check diff',
    readOnly: true,
    expectedConfigurationRevision: 'rev-2',
  });
  assert.equal(task.agentId, 'ext:reviewer');
  assert.equal(task.configurationRevision, 'rev-2');
  const spawnCall = host.calls.find((call) => call.method === 'actor.spawn');
  assert.ok(spawnCall);
  const spawnParams = spawnCall.params as {
    requestId: string;
    sessionId: string;
    agent: { id: string; readOnly: boolean; ifRevision?: string };
  };
  assert.ok(typeof spawnParams.requestId === 'string' && spawnParams.requestId.length > 0);
  assert.deepEqual(spawnParams.agent, {
    id: 'ext:reviewer',
    readOnly: true,
    ifRevision: 'rev-2',
  });

  // actor.send takes text + requestId; actor.interrupt takes turnId + requestId.
  await adapter.sendRuntimeActorTaskInput('s_1', task.taskId, 'Follow up');
  const sendCall = host.calls.find((call) => call.method === 'actor.send');
  const sendParams = sendCall?.params as { requestId: string; text: string };
  assert.ok(sendParams.requestId.length > 0);
  assert.equal(sendParams.text, 'Follow up');

  await adapter.cancelRuntimeActorTask('s_1', task.taskId, 'Stop now');
  const interruptCall = host.calls.find((call) => call.method === 'actor.interrupt');
  const interruptParams = interruptCall?.params as {
    requestId: string;
    turnId: string;
    reason?: string;
  };
  assert.ok(interruptParams.requestId.length > 0);
  assert.equal(interruptParams.turnId, 'turn_1');
  assert.equal(interruptParams.reason, 'Stop now');

  // runtimeActorTaskEvents synthesizes events from actor.get + actor.output without actor.events.
  const events = await adapter.runtimeActorTaskEvents('s_1', task.taskId, 0);
  assert.equal(events.events.length, 3);
  assert.equal(events.nextCursor, 3);

  // Verify every v2 error code/reason branch (distinct from error message).
  nextError = hostError('not_found', 'agent_not_found');
  await assert.rejects(
    adapter.startRuntimeActorTask({
      sessionId: 's_1',
      agentId: 'ext:reviewer',
      objective: 'x',
      readOnly: true,
    }),
    /not registered on the Host/,
  );

  nextError = hostError('conflict', 'revision_mismatch');
  await assert.rejects(
    adapter.startRuntimeActorTask({
      sessionId: 's_1',
      agentId: 'ext:reviewer',
      objective: 'x',
      readOnly: true,
    }),
    /configuration changed/,
  );

  nextError = Object.assign(hostError('unavailable', 'agent_busy'), { retryAfterMs: 4_500 });
  await assert.rejects(
    adapter.startRuntimeActorTask({
      sessionId: 's_1',
      agentId: 'ext:reviewer',
      objective: 'x',
      readOnly: true,
    }),
    /busy; retry after 5s/,
  );

  nextError = hostError('invalid_state', 'agent_unavailable');
  await assert.rejects(
    adapter.startRuntimeActorTask({
      sessionId: 's_1',
      agentId: 'ext:reviewer',
      objective: 'x',
      readOnly: true,
    }),
    /currently unavailable/,
  );

  nextError = hostError('invalid_params', 'agent_params');
  await assert.rejects(
    adapter.startRuntimeActorTask({
      sessionId: 's_1',
      agentId: 'ext:reviewer',
      objective: 'x',
      readOnly: true,
    }),
    /Invalid dispatch parameters/,
  );

  await adapter.close();
});

test('v2 workflow.start attaches HostLeaseBook leases, handles workflow_declined, and controlWorkflow maps v2 error codes', async () => {
  const fake = createFakeRuntime();
  fake.sessions.add('s_wf_start');
  let startParams: Record<string, unknown> | undefined;
  let declineNext = false;
  let pauseError: Error | undefined;
  answerHost(fake.runtime, {
    'workflow.start': async (params) => {
      startParams = params;
      if (declineNext) {
        throw Object.assign(new Error('not suitable for workflow'), {
          kodaxCode: 'invalid_params',
          reason: 'workflow_declined',
        });
      }
      return { workflowId: 'wf_v2_started', runId: 'wf_v2_started' };
    },
    'workflow.pause': async () => {
      if (pauseError) throw pauseError;
      return {};
    },
  });
  const adapter = new RuntimeHostAdapter({
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
  });
  try {
    await adapter.initialize();
    const started = await adapter.startWorkflow({
      sessionId: 's_wf_start',
      projectRoot: 'C:\\repo',
      source: { kind: 'name', name: 'deep-review' },
      args: { mode: 'strict' },
    });
    assert.deepEqual(started, { runId: 'wf_v2_started' });
    assert.equal(startParams?.sessionId, 's_wf_start');
    assert.equal(startParams?.name, 'deep-review');
    assert.equal(typeof startParams?.requestId, 'string');
    const leases = startParams?.leases as { credential?: string; hostTools?: string } | undefined;
    assert.match(leases?.credential ?? '', /^space-credential-/);
    assert.match(leases?.hostTools ?? '', /^space-host-tools-/);

    // workflow_declined maps cleanly to { error } without matching message text
    declineNext = true;
    const declined = await adapter.startWorkflow({
      sessionId: 's_wf_start',
      projectRoot: 'C:\\repo',
      source: { kind: 'request', request: 'just say hi' },
    });
    assert.deepEqual(declined, { error: 'not suitable for workflow' });

    // controlWorkflow uses tracked runId -> sessionId and maps not_found / invalid_state to false
    pauseError = hostError('invalid_state', 'workflow_ended');
    assert.equal(await adapter.controlWorkflow('pause', 'wf_v2_started'), false);
    pauseError = hostError('not_found', 'workflow_not_found');
    assert.equal(await adapter.controlWorkflow('pause', 'wf_v2_started'), false);
    pauseError = hostError('internal', 'boom');
    await assert.rejects(adapter.controlWorkflow('pause', 'wf_v2_started'), /internal/);
  } finally {
    await adapter.close();
  }
});

test('queued after-turn Q8 wiki save run captures baseline on run start, emits wiki.changes.recorded with usage, and supports one-click undo', async () => {
  const { promises: fs } = await import('node:fs');
  const os = await import('node:os');
  const { WikiRegistryStore } = await import('../wiki/registry-store.js');
  const { WikiSessionSyncCoordinator } = await import('../wiki/session-sync.js');
  const { undoWikiSnapshot } = await import('../wiki/snapshots.js');

  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'kodax-rha-wiki-queue-'));
  const kodaxHome = path.join(scratch, '.kodax');
  const projectRoot = path.join(scratch, 'workspace');
  await fs.mkdir(projectRoot, { recursive: true });

  const store = new WikiRegistryStore({
    filePath: path.join(kodaxHome, 'space', 'wikis.json'),
    kodaxHome,
    wikisBaseDir: path.join(kodaxHome, 'wikis'),
  });
  const created = await store.createWiki({
    name: 'Team Wiki',
    description: 'Architecture decisions',
    template: 'project',
    scope: 'user',
  });
  await store.setProjectMounts(projectRoot, [{ wikiId: created.wiki.id, readOnly: false }]);
  const wikiSync = new WikiSessionSyncCoordinator({ store, kodaxHome });

  const fake = createFakeRuntime();
  fake.sessions.add('s_wiki_queue');
  fake.publishView('s_wiki_queue', {
    session: { id: 's_wiki_queue', title: 'Wiki Queue Session', workspaceRoot: projectRoot },
  });

  const pushedWikiChanges: Array<import('@kodax-space/space-ipc-schema').WikiChangesRecordedT> = [];
  let resolveRunWait: ((run: Record<string, unknown>) => void) | undefined;
  let queuedInputId = '';
  let waitCount = 0;

  answerHost(fake.runtime, {
    'session.get': async () => ({
      session: { id: 's_wiki_queue', workspaceRoot: projectRoot },
    }),
    'session.settings.get': async () => ({
      settings: { provider: 'anthropic' },
      revision: '1',
      workModeLocked: false,
    }),
    'session.settings.update': async () => ({
      settings: { provider: 'anthropic' },
      revision: '2',
      workModeLocked: false,
    }),
    'session.policy.get': async () => ({ policy: {} }),
    'session.policy.update': async () => ({}),
    'input.submit': async (params) => {
      queuedInputId = String(params.requestId ?? 'inp-queued-q8');
      return {
        input: {
          id: queuedInputId,
          sessionId: 's_wiki_queue',
          state: 'queued',
        },
      };
    },
    'run.get': async (params) => ({
      run: {
        id: String(params.runId),
        sessionId: 's_wiki_queue',
        inputId: queuedInputId,
        phase: 'running',
        provider: 'anthropic',
      },
    }),
    'run.wait': async (params) => {
      assert.equal(params.runId, 'run_queued_q8');
      if (++waitCount <= 2) throw hostError('timeout', 'run_waiting');
      return new Promise<{ run: Record<string, unknown> }>((resolve) => {
        resolveRunWait = (run) => resolve({ run });
      });
    },
  });

  const { wikiChangesRecordedSchema } = await import('@kodax-space/space-ipc-schema');
  const adapter = new RuntimeHostAdapter({
    profileRoot: kodaxHome,
    runtimeFactory: async () => fake.runtime,
    identityStore: testIdentityStore,
    wikiSessionSync: wikiSync,
    push: (channel, payload) => {
      if (channel === 'wiki.changes.recorded') {
        pushedWikiChanges.push(wikiChangesRecordedSchema.parse(payload));
      }
    },
  });

  try {
    await adapter.initialize();
    await adapter.readSessionLiveSnapshot('s_wiki_queue');

    // Simulate Q8 saveFromMessage intent + after-turn submission while another turn is active
    wikiSync.markPendingSaveIntent('s_wiki_queue', {
      inputId: 'op-save-q8',
      wikiId: created.wiki.id,
      wikiName: created.wiki.name,
      summary: 'Save assistant reply to Team Wiki',
    });

    const submitted = await adapter.submitInput({
      sessionId: 's_wiki_queue',
      afterRunId: 'run_prev_1',
      inputId: 'op-save-q8',
      input: [{ type: 'text', text: 'Save verified caching strategy to Team Wiki' }],
      delivery: 'after_turn',
    });
    assert.equal(submitted.accepted, true);
    assert.equal(submitted.inputId, 'op-save-q8');
    assert.equal(submitted.runId, undefined);
    assert.equal(wikiSync.hasQueuedRunIntents('s_wiki_queue'), true);

    // Earlier turn writes a file BEFORE the queued run starts -> must NOT be attributed to the queued run
    const priorPage = path.join(created.wiki.rootDir, 'wiki', 'PriorTurn.md');
    await fs.writeFile(priorPage, '# Prior Turn\n', 'utf8');

    // Queued input now starts as run_queued_q8
    fake.publishView('s_wiki_queue', {
      runs: [{ runId: 'run_queued_q8', provider: 'anthropic', phase: 'running' }],
    });
    await adapter.readSessionLiveSnapshot('s_wiki_queue');
    assert.equal(wikiSync.hasQueuedRunIntents('s_wiki_queue'), false);
    await waitForTest(() => waitCount === 3);
    assert.equal(wikiSync.hasActiveRunSnapshot('run_queued_q8'), true);
    assert.ok(resolveRunWait, 'queued run activation must begin waiting for run outcome');

    // Queued Q8 run writes a new wiki page and settles with actual token usage
    const savedPage = path.join(created.wiki.rootDir, 'wiki', 'Caching.md');
    await fs.writeFile(savedPage, '# Caching\n\nTTL = 300s.\n', 'utf8');
    resolveRunWait!({
      id: 'run_queued_q8',
      sessionId: 's_wiki_queue',
      inputId: queuedInputId,
      phase: 'completed',
      provider: 'anthropic',
      outcome: {
        status: 'completed',
        effects: 'known',
        code: 'ok',
        usage: { inputTokens: 310, outputTokens: 90, totalTokens: 400 },
      },
    });

    // Wait briefly for async finalizeWikiRunSnapshots + push
    for (let i = 0; i < 40 && pushedWikiChanges.length === 0; i += 1) {
      await new Promise((r) => setTimeout(r, 10));
    }

    assert.equal(pushedWikiChanges.length, 1);
    const event = pushedWikiChanges[0]!;
    assert.equal(event.sessionId, 's_wiki_queue');
    assert.equal(event.runId, 'run_queued_q8');
    assert.equal(event.changes.length, 1);
    const change = event.changes[0]!;
    assert.equal(change.wikiId, created.wiki.id);
    assert.equal(change.wikiName, 'Team Wiki');
    assert.equal(change.operation, 'save');
    assert.equal(change.summary, 'Save assistant reply to Team Wiki');
    assert.equal(change.filesChanged, 1);
    assert.deepEqual(change.tokenUsage, {
      inputTokens: 310,
      outputTokens: 90,
      totalTokens: 400,
    });

    // One-click undo reverts ONLY Caching.md while preserving PriorTurn.md
    await undoWikiSnapshot(created.wiki.rootDir, change.changeId);
    await assert.rejects(() => fs.stat(savedPage));
    assert.equal(await fs.readFile(priorPage, 'utf8'), '# Prior Turn\n');
  } finally {
    await adapter.close();
    await fs.rm(scratch, { recursive: true, force: true });
  }
});
