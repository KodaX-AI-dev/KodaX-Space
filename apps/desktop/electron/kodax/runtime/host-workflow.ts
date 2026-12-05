/**
 * Pure v2 Host workflow helpers: `config.workflow` policy normalization, `workflow.start`
 * parameter building, `workflow.get` projection to Space's IPC `WorkflowRunT`, and
 * `view.workflows` summary diffing for live Session observations.
 */
import type {
  ClientWorkflowStartInput,
  HostCallParams,
  HostCallResult,
} from '@kodax-ai/kodax/client';
import {
  workflowProcessSnapshotSchema,
  workflowRunSchema,
  type WorkflowPolicyT,
  type WorkflowProcessStatusT,
  type WorkflowRunT,
} from '@kodax-space/space-ipc-schema';
import type { HostView } from './host-transcript.js';

export type WorkflowPolicy = WorkflowPolicyT;
export type HostWorkflowDetail = HostCallResult<'workflow.get', 'local'>['workflow'];
export type HostViewWorkflow = HostView['workflows'][number];

export interface HostWorkflowOwnership {
  readonly sessionId: string;
  readonly surface?: 'code' | 'partner';
  readonly projectRoot?: string;
}

export interface ViewWorkflowChange {
  readonly id: string;
  readonly isNew: boolean;
  readonly isTerminal: boolean;
}

const POLICY_HARD_LIMITS = {
  maxAgents: 64,
  maxConcurrency: 16,
  tokenBudget: 100_000_000,
} as const;

export const DEFAULT_WORKFLOW_POLICY: WorkflowPolicy = {
  maxAgents: 16,
  maxConcurrency: 8,
  tokenBudget: 0,
};

const WORKFLOW_STATUS_MAP: Readonly<Record<string, WorkflowProcessStatusT>> = {
  running: 'running',
  paused: 'paused',
  completed: 'completed',
  failed: 'failed',
  denied: 'failed',
  stopped: 'cancelled',
  cancelled: 'cancelled',
};

const WORKFLOW_SOURCES = new Set([
  'command',
  'review',
  'sdk',
  'capsule',
  'extension',
  'automation',
]);

const WORKFLOW_ITEM_KINDS = new Set(['phase', 'agent', 'step', 'artifact']);
const WORKFLOW_ITEM_STATUSES = new Set([
  'pending',
  'running',
  'completed',
  'failed',
  'cancelled',
  'skipped',
]);

const SHORT_MAX = 256;
const MSG_MAX = 8192;

function defined<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T;
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

/** 0 / negative / non-number → 0 (unlimited); otherwise a bounded explicit cap. */
function normalizeTokenBudget(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0;
  return Math.min(POLICY_HARD_LIMITS.tokenBudget, Math.max(10_000, Math.round(value)));
}

/** Normalize Host `config.workflow` or user patch input into Space's WorkflowPolicy. */
export function normalizeWorkflowPolicy(input: unknown): WorkflowPolicy {
  const record =
    typeof input === 'object' && input !== null && !Array.isArray(input)
      ? (input as Readonly<Record<string, unknown>>)
      : undefined;
  return {
    maxAgents: clampInt(
      record?.maxAgents,
      1,
      POLICY_HARD_LIMITS.maxAgents,
      DEFAULT_WORKFLOW_POLICY.maxAgents,
    ),
    maxConcurrency: clampInt(
      record?.maxConcurrency,
      1,
      POLICY_HARD_LIMITS.maxConcurrency,
      DEFAULT_WORKFLOW_POLICY.maxConcurrency,
    ),
    tokenBudget: normalizeTokenBudget(record?.tokenBudget),
  };
}

/** Single-sourced policy object shape for legacy non-Host fallback launch options. */
export function buildWorkflowHostPolicy(policy: WorkflowPolicy): WorkflowPolicy {
  return {
    maxAgents: policy.maxAgents,
    maxConcurrency: policy.maxConcurrency,
    tokenBudget: policy.tokenBudget,
  };
}

export function isTerminalWorkflowStatus(status: string): boolean {
  return status !== 'running' && status !== 'paused';
}

export function workflowSummaryKey(summary: HostViewWorkflow): string {
  return [
    summary.status,
    summary.updatedAt ?? '',
    summary.endedAt ?? '',
    summary.spawnedAgents,
    summary.stop?.state ?? '',
    summary.error ?? '',
    summary.displayName ?? '',
  ].join('|');
}

/** Diffs `view.workflows` summaries against the last observed key map for one Session. */
export function diffViewWorkflows(
  previous: ReadonlyMap<string, string>,
  workflows: readonly HostViewWorkflow[],
): { readonly nextKeys: Map<string, string>; readonly changed: ViewWorkflowChange[] } {
  const nextKeys = new Map<string, string>();
  const changed: ViewWorkflowChange[] = [];
  for (const workflow of workflows) {
    const key = workflowSummaryKey(workflow);
    nextKeys.set(workflow.id, key);
    const prevKey = previous.get(workflow.id);
    if (prevKey !== key) {
      changed.push({
        id: workflow.id,
        isNew: prevKey === undefined,
        isTerminal: isTerminalWorkflowStatus(workflow.status),
      });
    }
  }
  return { nextKeys, changed };
}

/** Builds strict v2 `workflow.start` params from Space's start input and v2 leases. */
export function buildHostWorkflowStartParams(
  input: ClientWorkflowStartInput,
  options: {
    readonly requestId: string;
    readonly sessionId: string;
    readonly leases: { readonly credential?: string; readonly hostTools?: string };
  },
): HostCallParams<'workflow.start'> {
  const sourceParams =
    input.source.kind === 'name'
      ? { name: input.source.name }
      : input.source.kind === 'request'
        ? { request: input.source.request }
        : {
            script: {
              manifest: input.source.manifest as Record<string, unknown>,
              source: input.source.source,
            },
          };
  const args =
    typeof input.args === 'object' && input.args !== null && !Array.isArray(input.args)
      ? (input.args as Record<string, unknown>)
      : undefined;
  return defined({
    requestId: options.requestId,
    sessionId: options.sessionId,
    ...sourceParams,
    args,
    provider: input.provider,
    model: input.model,
    leases:
      options.leases.credential !== undefined || options.leases.hostTools !== undefined
        ? defined({
            credential: options.leases.credential,
            hostTools: options.leases.hostTools,
          })
        : undefined,
  }) as HostCallParams<'workflow.start'>;
}

const iso = (ms: number): string => new Date(ms).toISOString();
const isoIfSet = (ms: number | undefined): string | undefined =>
  ms === undefined ? undefined : iso(ms);
const sliceIfSet = (value: string | undefined, max: number): string | undefined =>
  value === undefined ? undefined : value.slice(0, max);

/** Projects a v2 `workflow.get` local result into Space's IPC `WorkflowRunT`. */
export function projectHostWorkflow(
  workflow: HostWorkflowDetail,
  ownership: HostWorkflowOwnership,
): WorkflowRunT | undefined {
  const updatedMs = workflow.updatedAt ?? workflow.endedAt ?? workflow.startedAt;
  const elapsedMs =
    workflow.endedAt !== undefined ? Math.max(0, workflow.endedAt - workflow.startedAt) : undefined;
  const hostMetadata: Record<string, string> = {
    sessionId: ownership.sessionId,
    ...(workflow.runId !== undefined ? { ownerRunId: workflow.runId } : {}),
    ...(ownership.surface !== undefined ? { surface: ownership.surface } : {}),
    ...(ownership.projectRoot !== undefined ? { projectRoot: ownership.projectRoot } : {}),
  };
  const baseCandidate = defined({
    runId: workflow.id.slice(0, SHORT_MAX),
    workflowName: workflow.name.slice(0, SHORT_MAX),
    displayName: sliceIfSet(workflow.displayName, SHORT_MAX),
    status: WORKFLOW_STATUS_MAP[workflow.status] ?? 'failed',
    managementCapabilities: { rename: false, delete: false },
    resultSource: 'session' as const,
    startedAt: iso(workflow.startedAt),
    updatedAt: iso(updatedMs),
    elapsedMs,
    goal: sliceIfSet(workflow.goal, MSG_MAX),
    source:
      workflow.source !== undefined && WORKFLOW_SOURCES.has(workflow.source)
        ? workflow.source
        : undefined,
    hostMetadata,
    savedWorkflowName: sliceIfSet(workflow.savedWorkflowName, SHORT_MAX),
    activePhaseId: sliceIfSet(workflow.activePhaseId, SHORT_MAX),
    phaseCount: workflow.phaseCount,
    items: workflow.items
      .filter((item) => WORKFLOW_ITEM_KINDS.has(item.kind) && WORKFLOW_ITEM_STATUSES.has(item.status))
      .map((item) =>
        defined({
          id: item.id.slice(0, SHORT_MAX),
          title: item.title.slice(0, SHORT_MAX),
          kind: item.kind,
          status: item.status,
          phaseId: sliceIfSet(item.phaseId, SHORT_MAX),
          parentId: sliceIfSet(item.parentId, SHORT_MAX),
          agentId: sliceIfSet(item.agentId, SHORT_MAX),
          provider: sliceIfSet(item.provider, SHORT_MAX),
          model: sliceIfSet(item.model, SHORT_MAX),
          startedAt: isoIfSet(item.startedAt),
          endedAt: isoIfSet(item.endedAt),
          summary: sliceIfSet(item.summary, MSG_MAX),
          error: sliceIfSet(item.error, MSG_MAX),
        }),
      ),
    counts: workflow.counts,
    progress: workflow.progress,
    tokens: workflow.tokens,
    latestMessage: sliceIfSet(workflow.latestMessage, MSG_MAX),
    resultSummary: sliceIfSet(workflow.result, MSG_MAX),
    error: sliceIfSet(workflow.error, MSG_MAX),
    artifacts: workflow.artifacts?.map((artifact) =>
      defined({
        name: artifact.name.slice(0, SHORT_MAX),
        path: sliceIfSet(artifact.path, 4096),
        description: sliceIfSet(artifact.description, MSG_MAX),
      }),
    ),
  });
  const base = workflowProcessSnapshotSchema.safeParse(baseCandidate);
  if (!base.success) return undefined;
  const parsed = workflowRunSchema.safeParse(
    defined({
      ...base.data,
      sessionId: ownership.sessionId,
      surface: ownership.surface,
      projectRoot: ownership.projectRoot,
    }),
  );
  return parsed.success ? parsed.data : undefined;
}
