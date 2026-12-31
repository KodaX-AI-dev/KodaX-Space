// F121 SDK-neutral Runtime projections.
//
// These DTOs are owned by Space. They intentionally describe sanitized product
// state instead of mirroring unpublished KodaX daemon transport payloads.

import { z } from 'zod';
import { agentIterationProgressSchema } from './agent.js';
import {
  autoModeDecisionDiagnosticsSchema,
  permissionExtensionAsksSchema,
  permissionPlanSchema,
  permissionProposedChangeSchema,
} from './permission.js';

const MAX_ID = 128;
export const MAX_RUNTIME_REASON = 512;
const MAX_RUNTIME_FAILURE_MESSAGE = 1_024;
const MAX_RUNTIME_RETRY_AFTER_MS = 24 * 60 * 60 * 1_000;
const MAX_DRAFT = 256 * 1024;
const MAX_PROFILE_SESSIONS = 500;
const MAX_QUEUE_ITEMS = 500;
const MAX_INTERACTIONS = 500;
const MAX_NOTIFICATIONS = 500;
const MAX_TODOS = 1_000;
const MAX_ACTIVE_TOOLS = 128;
const MAX_SIDECAR_MESSAGES = 100;

const idSchema = z.string().min(1).max(MAX_ID);
const timestampSchema = z.number().int().nonnegative();

export const spaceRuntimeCursorSchema = z
  .object({
    runtimeId: idSchema,
    seq: z.number().int().nonnegative(),
    sessionId: idSchema.optional(),
    journalEpoch: idSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.journalEpoch !== undefined && value.sessionId === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'legacy journalEpoch requires a sessionId',
      });
    }
  });

export const spaceRuntimeInitiatorSchema = z
  .object({
    clientId: idSchema,
    name: z.string().min(1).max(128),
    title: z.string().min(1).max(160).optional(),
  })
  .strict();

export const spaceRuntimeCapabilitySchema = z
  .object({
    id: z.string().min(1).max(128),
    version: z.number().int().positive().max(10_000),
    available: z.boolean(),
    reason: z.string().min(1).max(MAX_RUNTIME_REASON).optional(),
  })
  .strict();

const spaceRuntimeIntegrationDiagnosticSchema = z
  .object({
    code: z.enum(['invalid-config', 'activation-failed', 'watcher-degraded']),
    message: z.string().min(1).max(MAX_RUNTIME_REASON),
    time: timestampSchema,
  })
  .strict();

const spaceRuntimeIntegrationDomainSchema = z
  .object({
    domain: z.enum(['mcp', 'a2a', 'extensions', 'host']),
    path: z.string().min(1).max(4096),
    revision: z.string().min(1).max(256).optional(),
    source: z.enum(['user', 'legacy-user', 'default']).optional(),
    lastReloadAt: timestampSchema.optional(),
    diagnostic: spaceRuntimeIntegrationDiagnosticSchema.optional(),
    watching: z.boolean(),
  })
  .strict();

export const spaceRuntimeIntegrationHealthSchema = z
  .object({
    state: z.enum(['healthy', 'degraded']),
    domains: z.array(spaceRuntimeIntegrationDomainSchema).max(4),
  })
  .strict();

export const spaceCoderConnectionStateSchema = z.enum([
  'connecting',
  'ready',
  'reconnecting',
  'degraded',
  'incompatible',
  'disconnected',
]);

const startupProgressSchema = z.union([
  z
    .object({
      stage: z.literal('initializing'),
      phase: z.enum([
        'modules',
        'extensions',
        'runtime',
        'recovery',
        'mcp',
        'sessions',
        'a2a',
        'listener',
      ]),
    })
    .strict(),
  z
    .object({ stage: z.enum(['checking', 'starting', 'upgrading', 'connecting', 'ready']) })
    .strict(),
  z
    .object({
      stage: z.literal('waiting'),
      reason: z.enum(['connected_clients', 'host_starting', 'host_stopping']),
    })
    .strict(),
]);

export const spaceCoderConnectionProjectionSchema = z
  .object({
    state: spaceCoderConnectionStateSchema,
    changedAt: timestampSchema,
    stale: z.boolean(),
    runtimeId: idSchema.optional(),
    profile: z.string().min(1).max(256).optional(),
    reason: z.string().min(1).max(MAX_RUNTIME_REASON).optional(),
    capabilities: z.array(spaceRuntimeCapabilitySchema).max(128),
    integrations: spaceRuntimeIntegrationHealthSchema.optional(),
    /** Local startup observation; never evidence that Session subscriptions are ready. */
    startupProgress: startupProgressSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.startupProgress && value.state !== 'connecting' && value.state !== 'reconnecting') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'startup progress requires a pending connection',
        path: ['startupProgress'],
      });
    }
    if (value.state === 'ready' && value.stale) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'ready Runtime projections cannot be stale',
        path: ['stale'],
      });
    }
    if ((value.state === 'ready' || value.state === 'degraded') && !value.runtimeId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `${value.state} Runtime projections require runtimeId`,
        path: ['runtimeId'],
      });
    }
  });

export const spaceRuntimeRunPhaseSchema = z.enum([
  'queued',
  'starting',
  'running',
  'waiting_agent',
  'recovering',
  'waiting_permission',
  'waiting_user_input',
  'waiting_credential',
  'cancelling',
  'unknown',
  'completed',
  'cancelled',
  'failed',
  'interrupted',
]);

const runtimeRunStopReceiptBaseSchema = z
  .object({
    runId: idSchema,
    sessionId: idSchema,
    accepted: z.boolean(),
    state: z.enum(['unknown', 'confirmed']),
    outcome: z.enum(['unknown', 'cancelled', 'interrupted', 'completed', 'failed']),
    phase: z.enum([
      'queued',
      'running',
      'waiting_agent',
      'recovering',
      'waiting_permission',
      'waiting_user_input',
      'unknown',
      'completed',
      'failed',
      'cancelled',
      'interrupted',
    ]),
    revision: z.number().int().nonnegative(),
  })
  .strict();

export const spaceRuntimeRunStopReceiptSchema = runtimeRunStopReceiptBaseSchema.extend({
  sessionCancellation: z
    .object({
      requestId: idSchema,
      frontier: z.number().int().nonnegative(),
      receipts: z.array(runtimeRunStopReceiptBaseSchema).max(10_000),
    })
    .strict()
    .optional(),
});

export const spaceRuntimeRunFailureKindSchema = z.enum([
  'auth',
  'rate_limit',
  'network',
  'not_found',
  'unknown_provider',
  'request',
  'upstream',
  'cancelled',
  'provider_aborted',
  'invalid_response',
  'runtime_cleanup',
  'local_execution',
  'context_capacity',
  'provider',
]);

export const spaceRuntimeFailureStageSchema = z.enum([
  'catalog',
  'credential',
  'request_build',
  'transport',
  'response_stream',
  'runtime_control',
  'runtime_settlement',
  'local_execution',
  'skill_load',
  'skill_policy',
]);

export const spaceRuntimeProviderErrorCodeSchema = z.enum([
  'credential_unavailable',
  'authentication_failed',
  'rate_limited',
  'network_error',
  'tls_error',
  'request_timeout',
  'provider_not_registered',
  'catalog_error',
  'model_not_found',
  'endpoint_not_found',
  'resource_not_found',
  'request_build_failed',
  'upstream_client_error',
  'upstream_server_error',
  'protocol_mismatch',
  'response_stream_error',
  'cancelled',
  'runtime_settlement_failed',
  'local_execution_error',
  'skill_not_found',
  'skill_not_registered',
  'skill_registry_unavailable',
  'skill_policy_restore_failed',
  'context_capacity_exceeded',
  'ephemeral_media_unsupported',
  'ephemeral_context_unsupported',
  'provider_error',
]);

export const spaceRuntimeFailureIdentifierSchema = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9_.:-]+$/);

export const spaceRuntimeFailureDetailSchema = z
  .object({
    failureKind: spaceRuntimeRunFailureKindSchema,
    stage: spaceRuntimeFailureStageSchema,
    // Keep a bounded default path for codes introduced by a newer compatible Runtime.
    providerErrorCode: spaceRuntimeProviderErrorCodeSchema.or(spaceRuntimeFailureIdentifierSchema),
    safeMessage: z.string().min(1).max(MAX_RUNTIME_FAILURE_MESSAGE),
    // Redacted Provider or local error text (SDK ADR-078); safeMessage stays the fixed summary.
    detail: z.string().min(1).max(MAX_RUNTIME_FAILURE_MESSAGE).optional(),
    skillName: z
      .string()
      .regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/)
      .optional(),
    httpStatus: z.number().int().min(100).max(599).optional(),
    upstreamErrorCode: spaceRuntimeFailureIdentifierSchema.optional(),
    requestId: spaceRuntimeFailureIdentifierSchema.optional(),
    retryAfterMs: z.number().int().nonnegative().max(MAX_RUNTIME_RETRY_AFTER_MS).optional(),
    contextTokens: z
      .object({
        required: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
        available: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
      })
      .strip()
      .optional(),
    // SDK rc.5 (ADR-087): the same content rejection also ended the previous Run, so the
    // history is the likely cause. Space offers session.recover; nothing changes automatically.
    historyRejected: z.literal(true).optional(),
  })
  // Strip additive diagnostic fields instead of rejecting the complete safe fact.
  .strip();

const runtimeTerminalFactSchema = z.object({
  revision: z.number().int().nonnegative(),
  kind: z.enum(['completed', 'failed', 'cancelled', 'interrupted']),
  code: z.enum([
    'completed',
    'run_failed',
    'blocked',
    'cancelled',
    'interrupted',
    'time_limit',
    'token_limit',
    'output_limit',
    'iteration_limit_wrapped_up',
    'stall_circuit_breaker',
    'stall_wrapped_up',
    'runtime_restarted',
    'daemon_crashed',
    'credential_unavailable',
    'host_not_dispatched',
    'host_outcome_unknown',
    'actor_settlement_not_persisted',
    // Host codes are extensible. Keep the fact and its effects for newer Hosts.
    'unknown',
  ]),
  signal: z.enum(['complete', 'blocked', 'decide']).optional(),
  signalReason: z.string().min(1).max(MAX_RUNTIME_REASON).optional(),
  effectOutcome: z.enum(['none', 'known', 'unknown']),
  failureKind: spaceRuntimeRunFailureKindSchema.optional(),
});

const effectiveTaskConfigSchema = z.object({
  agentMode: z.enum(['sa', 'ama', 'amaw']),
  workMode: z.enum(['agent', 'coding']),
  toolMode: z.enum(['direct', 'script']).optional(),
  toolScope: z.array(z.string().max(512)).max(4096),
  modelToolScope: z.array(z.string().max(512)).max(4096).optional(),
  agentProfile: z
    .object({
      surface: z.string().optional(),
      id: z.string().optional(),
      version: z.string().optional(),
      name: z.string().optional(),
      instructions: z.string().max(262144).optional(),
      verification: z.record(z.unknown()).optional(),
    })
    .optional(),
  verification: z.record(z.unknown()).optional(),
});

export const spaceRuntimeRunProjectionSchema = z
  .object({
    runId: idSchema,
    sessionId: idSchema,
    turnId: idSchema.optional(),
    /** Durable send identity from the run origin (RuntimeRunStatus.origin.operationId);
     *  lets the renderer deterministically claim a lost-ACK optimistic user message. */
    originOperationId: idSchema.optional(),
    phase: spaceRuntimeRunPhaseSchema,
    workMode: z.enum(['agent', 'coding']).optional(),
    toolMode: z.enum(['direct', 'script']).optional(),
    effectiveConfig: effectiveTaskConfigSchema.optional(),
    contextRecovery: z
      .object({
        waitingSince: timestampSchema,
        requiredTokens: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
        availableTokens: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
      })
      .strict()
      .optional(),
    waiting: z
      .object({
        kind: z.enum(['context', 'paused', 'handoff', 'unknown']),
        since: timestampSchema.optional(),
        reason: z.string().min(1).max(MAX_RUNTIME_REASON).optional(),
        detail: z.string().min(1).max(MAX_RUNTIME_REASON).optional(),
        interactionId: idSchema.optional(),
        requiredTokens: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
        availableTokens: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
      })
      .strict()
      .optional(),
    activeSubtaskCount: z.number().int().nonnegative().optional(),
    queuedAt: timestampSchema.optional(),
    startedAt: timestampSchema.optional(),
    completedAt: timestampSchema.optional(),
    queuePosition: z.number().int().positive().max(MAX_QUEUE_ITEMS).optional(),
    terminalReason: z.string().min(1).max(MAX_RUNTIME_REASON).optional(),
    terminal: runtimeTerminalFactSchema.optional(),
    failureKind: spaceRuntimeRunFailureKindSchema.optional(),
    failureDetail: spaceRuntimeFailureDetailSchema.optional(),
    action: z.enum(['retry', 'open_provider_settings', 'check_network', 'change_model']).optional(),
    retriable: z.boolean().optional(),
    retryAvailableAt: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
    lifecycleError: z
      .object({
        code: z.enum([
          'actor_settlement_retrying',
          'actor_settlement_not_persisted',
          'run_settlement_not_persisted',
        ]),
        message: z.string().min(1).max(MAX_RUNTIME_REASON),
        retryable: z.boolean(),
      })
      .strict()
      .optional(),
    initiatedBy: spaceRuntimeInitiatorSchema.optional(),
    requirements: z
      .object({
        credential: z.enum(['ready', 'expired', 'terminal']).optional(),
        hostTools: z.enum(['ready', 'waiting_host', 'expired', 'terminal']).optional(),
      })
      .strict()
      .optional(),
    stop: z
      .object({
        requestedAt: timestampSchema,
        state: z.enum(['unknown', 'confirmed']),
        outcome: z.enum(['unknown', 'cancelled', 'interrupted', 'completed', 'failed']),
        reason: z.string().min(1).max(MAX_RUNTIME_REASON),
        resolvedAt: timestampSchema.optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

const ACTIVE_RUN_PHASES: ReadonlySet<z.infer<typeof spaceRuntimeRunPhaseSchema>> = new Set([
  'starting',
  'running',
  'waiting_agent',
  'recovering',
  'waiting_permission',
  'waiting_user_input',
  'waiting_credential',
  'cancelling',
  'unknown',
]);
const TERMINAL_RUN_PHASES: ReadonlySet<z.infer<typeof spaceRuntimeRunPhaseSchema>> = new Set([
  'completed',
  'cancelled',
  'failed',
  'interrupted',
]);

function addRunOwnershipIssues(
  sessionId: string,
  activeRun: z.infer<typeof spaceRuntimeRunProjectionSchema> | undefined,
  queuedRuns: readonly z.infer<typeof spaceRuntimeRunProjectionSchema>[],
  lastTerminalRun: z.infer<typeof spaceRuntimeRunProjectionSchema> | undefined,
  ctx: z.RefinementCtx,
): void {
  const runs = [activeRun, lastTerminalRun, ...queuedRuns].filter(
    (run): run is z.infer<typeof spaceRuntimeRunProjectionSchema> => run !== undefined,
  );
  if (runs.some((run) => run.sessionId !== sessionId)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'all run projections must belong to their containing session',
      path: ['activeRun'],
    });
  }
  if (activeRun && !ACTIVE_RUN_PHASES.has(activeRun.phase)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'activeRun must have an active phase',
      path: ['activeRun', 'phase'],
    });
  }
  if (queuedRuns.some((run) => run.phase !== 'queued')) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'queuedRuns must have the queued phase',
      path: ['queuedRuns'],
    });
  }
  if (lastTerminalRun && !TERMINAL_RUN_PHASES.has(lastTerminalRun.phase)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'lastTerminalRun must have a terminal phase',
      path: ['lastTerminalRun', 'phase'],
    });
  }
}

export const spaceRuntimeSessionProfileSchema = z
  .object({
    sessionId: idSchema,
    surface: z.enum(['code', 'partner']),
    title: z.string().max(256).optional(),
    projectRoot: z.string().min(1).max(4096).optional(),
    createdAt: timestampSchema,
    lastActivityAt: timestampSchema,
    lastMessageAt: timestampSchema.optional(),
    activeRun: spaceRuntimeRunProjectionSchema.optional(),
    queuedRuns: z.array(spaceRuntimeRunProjectionSchema).max(MAX_QUEUE_ITEMS),
    lastTerminalRun: spaceRuntimeRunProjectionSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    addRunOwnershipIssues(
      value.sessionId,
      value.activeRun,
      value.queuedRuns,
      value.lastTerminalRun,
      ctx,
    );
  });

const interactionBaseSchema = z.object({
  source: z.literal('coder-runtime'),
  runId: idSchema.optional(),
  createdAt: timestampSchema,
  state: z.enum(['pending', 'resolved', 'dismissed', 'expired']),
});

// Restorable Runtime interactions carry only the bounded, display-sanitized
// fields required by the permission modal. Daemon-private fields are stripped
// while parsing into the Space-owned projection.
const runtimeInteractionInputSchema = z
  .record(z.unknown())
  .refine((value) => Object.keys(value).length <= 128, 'permission input has too many fields');
const runtimeInteractionToolCallSchema = z.object({
  toolId: idSchema,
  toolName: z.string().min(1).max(128),
  input: runtimeInteractionInputSchema.optional(),
  operation: z.enum(['read', 'write', 'execute', 'network', 'unknown']).optional(),
  executionCwd: z.string().min(1).max(4096).optional(),
});
const runtimePermissionAllowAlwaysScopeSchema = z
  .object({
    kind: z.literal('runtime_persistent'),
    label: z.string().min(1).max(512),
  })
  .strict();
const runtimePermissionRequestSchema = z.object({
  reqId: idSchema,
  sessionId: idSchema,
  risk: z.enum(['low', 'medium', 'high', 'danger']),
  reason: z.string().max(512),
  plan: permissionPlanSchema.optional(),
  extensionAsks: permissionExtensionAsksSchema.optional(),
  toolCall: runtimeInteractionToolCallSchema,
  diff: permissionProposedChangeSchema.optional(),
  autoModeDiagnostics: autoModeDecisionDiagnosticsSchema.optional(),
  suggestedPattern: z.string().min(1).max(512).optional(),
  allowAlwaysScope: runtimePermissionAllowAlwaysScopeSchema.optional(),
});
const runtimeAskUserSignalSchema = z.object({
  type: z.string().min(1).max(64),
  severity: z.enum(['info', 'warning', 'danger']),
  message: z.string().max(512),
});
const runtimeAskUserOptionSchema = z.object({
  label: z.string().min(1).max(160),
  description: z.string().max(512).optional(),
  value: z.string().min(1).max(512),
});
const runtimeAskUserGuardrailSchema = z.object({
  kind: z.literal('guardrail').optional(),
  reqId: idSchema,
  sessionId: idSchema,
  reason: z.string().min(1).max(2048),
  toolCall: runtimeInteractionToolCallSchema,
  signals: z.array(runtimeAskUserSignalSchema).max(20).optional(),
});
const runtimeAskUserQuestionSchema = z
  .object({
    kind: z.enum(['select', 'input']),
    reqId: idSchema,
    sessionId: idSchema,
    question: z.string().min(1).max(2048),
    header: z.string().min(1).max(96).optional(),
    options: z.array(runtimeAskUserOptionSchema).max(20).optional(),
    multiSelect: z.boolean().optional(),
    minSelections: z.number().int().min(0).max(20).optional(),
    maxSelections: z.number().int().min(0).max(20).optional(),
    default: z.string().max(4096).optional(),
    allowCustomInput: z.boolean().optional(),
    customInputLabel: z.string().min(1).max(160).optional(),
    customInputPrompt: z.string().max(512).optional(),
    customInputDefault: z.string().max(4096).optional(),
  })
  .superRefine((request, ctx) => {
    if (request.kind === 'select' && (!request.options || request.options.length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'select askUser requests require at least one option',
        path: ['options'],
      });
    }
    if (
      request.minSelections !== undefined &&
      request.maxSelections !== undefined &&
      request.minSelections > request.maxSelections
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'minSelections cannot exceed maxSelections',
        path: ['maxSelections'],
      });
    }
  });
const runtimeAskUserMultiQuestionSchema = z
  .object({
    question: z.string().min(1).max(2048),
    header: z.string().min(1).max(96).optional(),
    options: z.array(runtimeAskUserOptionSchema).min(1).max(20),
    multiSelect: z.boolean().optional(),
    minSelections: z.number().int().min(0).max(20).optional(),
    maxSelections: z.number().int().min(0).max(20).optional(),
    allowCustomInput: z.boolean().optional(),
    customInputLabel: z.string().min(1).max(160).optional(),
    customInputPrompt: z.string().max(512).optional(),
    customInputDefault: z.string().max(4096).optional(),
  })
  .superRefine((request, ctx) => {
    if (
      request.minSelections !== undefined &&
      request.maxSelections !== undefined &&
      request.minSelections > request.maxSelections
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'minSelections cannot exceed maxSelections',
        path: ['maxSelections'],
      });
    }
  });
const runtimeAskUserMultiSchema = z.object({
  kind: z.literal('multi'),
  reqId: idSchema,
  sessionId: idSchema,
  questions: z.array(runtimeAskUserMultiQuestionSchema).min(1).max(20),
});
const runtimeAskUserHandoffSchema = z.object({
  kind: z.literal('handoff'),
  reqId: idSchema,
  sessionId: idSchema,
  reason: z.string().min(1).max(2048),
  instructions: z.string().max(16384).optional(),
  category: z.string().min(1).max(128).optional(),
  target: z.string().min(1).max(2048).optional(),
  createdAt: timestampSchema.optional(),
  expiresAt: timestampSchema.optional(),
});
const runtimeAskUserRequestSchema = z.union([
  runtimeAskUserGuardrailSchema,
  runtimeAskUserQuestionSchema,
  runtimeAskUserMultiSchema,
  runtimeAskUserHandoffSchema,
]);

export const spaceRuntimeInteractionSchema = z.discriminatedUnion('kind', [
  interactionBaseSchema
    .extend({
      kind: z.literal('permission'),
      request: runtimePermissionRequestSchema,
    })
    .strict(),
  interactionBaseSchema
    .extend({
      kind: z.literal('ask-user'),
      request: runtimeAskUserRequestSchema,
    })
    .strict(),
]);

export const spaceRuntimeNotificationSchema = z
  .object({
    notificationId: idSchema,
    kind: z.enum(['run_terminal', 'permission', 'ask_user']),
    sessionId: idSchema,
    runId: idSchema.optional(),
    createdAt: timestampSchema,
    title: z.string().min(1).max(280),
    body: z.string().max(280).optional(),
    acknowledged: z.boolean(),
  })
  .strict();

export const spaceRuntimeProfileProjectionSchema = z
  .object({
    connection: spaceCoderConnectionProjectionSchema,
    projectionRevision: z.number().int().nonnegative(),
    cursor: spaceRuntimeCursorSchema.optional(),
    sessions: z.array(spaceRuntimeSessionProfileSchema).max(MAX_PROFILE_SESSIONS),
    // Activity evidence only: consumers join this to known Coder session metadata.
    // It does not grant live authority or require a Session observation.
    sessionActivity: z
      .array(
        z
          .object({
            sessionId: idSchema,
            lastActivityAt: timestampSchema,
          })
          .strict(),
      )
      .max(1_000)
      .optional(),
    interactions: z.array(spaceRuntimeInteractionSchema).max(MAX_INTERACTIONS),
    notifications: z.array(spaceRuntimeNotificationSchema).max(MAX_NOTIFICATIONS),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (
      (value.connection.state === 'ready' || value.connection.state === 'degraded') &&
      !value.cursor
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'connected profile projections require a Runtime cursor',
        path: ['cursor'],
      });
    }
    if (
      value.cursor &&
      value.connection.runtimeId &&
      value.cursor.runtimeId !== value.connection.runtimeId
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'profile cursor runtimeId must match the connection runtimeId',
        path: ['cursor', 'runtimeId'],
      });
    }
  });

export const spaceRuntimeDraftSchema = z
  .object({
    text: z.string().max(MAX_DRAFT),
    startedAt: timestampSchema,
  })
  .strict();

const spaceRuntimeOutputSegmentStateSchema = z
  .object({
    responseId: idSchema,
    providerRequestId: idSchema,
    mode: z.enum(['replace', 'append']),
    startedAtSeq: z.number().int().nonnegative().optional(),
    startedAt: timestampSchema.optional(),
    assistantText: z.string().max(MAX_DRAFT),
    thinkingText: z.string().max(MAX_DRAFT),
    assistantTextStartOffset: z.number().int().nonnegative(),
    thinkingTextStartOffset: z.number().int().nonnegative(),
  })
  .strict();

export const spaceRuntimeOutputSegmentProjectionSchema = z
  .object({
    retained: z.array(spaceRuntimeOutputSegmentStateSchema).max(128),
    active: spaceRuntimeOutputSegmentStateSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const segments = [...value.retained, ...(value.active ? [value.active] : [])];
    if (
      segments.reduce((length, segment) => length + segment.assistantText.length, 0) > MAX_DRAFT
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'output segment assistant text exceeds the live draft bound',
        path: ['retained'],
      });
    }
    if (segments.reduce((length, segment) => length + segment.thinkingText.length, 0) > MAX_DRAFT) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'output segment thinking text exceeds the live draft bound',
        path: ['retained'],
      });
    }
  });

export const spaceRuntimeToolSandboxSchema = z.discriminatedUnion('state', [
  z
    .object({
      version: z.literal(1),
      state: z.literal('applied'),
      backend: z.enum([
        'windows-restricted-user',
        'macos-seatbelt',
        'linux-bubblewrap',
        'unsupported',
      ]),
      policyId: z.literal('kodax-workspace-shell-v1'),
      /** Windows setup roots the sandboxed command could not read; `kodax sandbox setup` restores them. */
      degradedReadRoots: z.array(z.string().min(1).max(4096)).max(64).optional(),
    })
    .strict(),
  z
    .object({
      version: z.literal(1),
      state: z.literal('fallback'),
      reason: z.enum([
        'not_ready',
        'prepare_failed',
        'backend_failed',
        'session_reset_pending',
        'acl_transition_pending',
      ]),
      execution: z.literal('normal_permission_policy'),
    })
    .strict(),
  z
    .object({
      version: z.literal(1),
      state: z.literal('not_selected'),
    })
    .strict(),
]);

export const spaceRuntimeActiveToolSchema = z
  .object({
    toolCallId: idSchema,
    name: z.string().min(1).max(128),
    startedAt: timestampSchema,
    progress: z.string().max(1024).optional(),
    sandbox: spaceRuntimeToolSandboxSchema.optional(),
  })
  .strict();

// Retained tools for the current Turn. View recovery carries a snapshot boundary, not a replay cursor.
const toolEventOrigin = {
  runId: idSchema,
  turnId: z.string().min(1).max(256),
  seq: z.number().int().nonnegative(),
  sentAt: timestampSchema,
  toolId: z.string().min(1),
  toolName: z.string().min(1),
  sourceItemId: z.string().min(1).max(256).optional(),
};
const spaceRuntimeToolEventSchema = z.discriminatedUnion('kind', [
  z
    .object({ ...toolEventOrigin, kind: z.literal('tool_start'), input: z.record(z.unknown()) })
    .strict(),
  z
    .object({
      ...toolEventOrigin,
      kind: z.literal('tool_result'),
      content: z.string().max(524_288),
    })
    .strict(),
]);

export const spaceRuntimeTodoSchema = z
  .object({
    id: idSchema,
    content: z.string().min(1).max(2048),
    activeForm: z.string().max(2048).optional(),
    status: z.enum(['pending', 'in_progress', 'completed', 'failed', 'skipped', 'cancelled']),
  })
  .strict();

/** The managed (AMA) task of the working Run, as the SDK v2 Session view reports it. */
export const spaceRuntimeManagedTaskSchema = z
  .object({
    harnessProfile: z.string().max(64).optional(),
    phase: z.string().max(64).optional(),
    activeWorkerId: z.string().max(128).optional(),
    activeWorkerTitle: z.string().max(256).optional(),
    childFanoutClass: z.string().max(64).optional(),
    childFanoutCount: z.number().int().nonnegative().max(100).optional(),
    currentRound: z.number().int().nonnegative().max(100).optional(),
    maxRounds: z.number().int().nonnegative().max(100).optional(),
    note: z.string().max(1024).optional(),
    globalWorkBudget: z.number().int().nonnegative().max(1_000_000).optional(),
    budgetUsage: z.number().int().nonnegative().max(1_000_000).optional(),
    budgetApprovalRequired: z.boolean().optional(),
    idleWaiting: z.boolean(),
    idleWaitingPendingCount: z.number().int().nonnegative().max(100).optional(),
  })
  .strict();

export const spaceRuntimeSessionSettingsSchema = z
  .object({
    revision: z.number().int().nonnegative(),
    value: z
      .object({
        provider: z.string().min(1).max(64).optional(),
        model: z.string().min(1).max(128).optional(),
        effort: z.string().min(1).max(64).optional(),
        thinking: z.boolean().optional(),
        reasoningMode: z.enum(['off', 'auto', 'quick', 'balanced', 'deep']).optional(),
        permissionMode: z.enum(['plan', 'accept-edits', 'auto', 'full-access']).optional(),
        executionCwd: z.string().min(1).max(4096).optional(),
        agentMode: z.enum(['ama', 'sa']).optional(),
        workMode: z.enum(['agent', 'coding']).optional(),
        toolMode: z.enum(['direct', 'script']).optional(),
        autoModeClassifierModel: z.string().min(1).max(128).optional(),
        compactionTriggerPercent: z.number().min(15).max(90).optional(),
        compactionTriggerTokens: z.number().int().positive().max(10_000_000).optional(),
      })
      .strict(),
  })
  .strict();

export const MAX_ADMISSION_ERROR_MESSAGE = 512;

export const spaceRuntimeAdmissionErrorCodeSchema = z.enum([
  'execution_binding_unavailable',
  'execution_binding_rejected',
  'execution_binding_changed',
  'default_skill_unavailable',
  'execution_mode_mismatch',
  'ephemeral_media_unsupported',
  'ephemeral_context_unsupported',
]);

export const spaceRuntimeQueuedInputSchema = z
  .object({
    inputId: idSchema,
    sessionId: idSchema,
    delivery: z.enum(['interrupt', 'after-turn']),
    state: z.enum(['queued', 'delivering', 'delivered', 'cancelled', 'failed']),
    createdAt: timestampSchema,
    deliveredAt: timestampSchema.optional(),
    runId: idSchema.optional(),
    /** Exact Session-journal position of run.input.delivered when Space observed it. */
    deliverySeq: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
    contentPreview: z.string().max(4096).optional(),
    /** Main-owned recovery progress, independent of Host admission errors. */
    recovery: z.enum(['restoring', 'ready', 'unavailable', 'blocked']).optional(),
    admissionError: z
      .object({
        code: spaceRuntimeAdmissionErrorCodeSchema,
        message: z.string().max(MAX_ADMISSION_ERROR_MESSAGE),
      })
      .strict()
      .optional(),
    entryId: z.string().min(1).max(256).optional(),
    turnId: z.string().min(1).max(256).optional(),
    turnUserOrdinal: z.number().int().nonnegative().max(1_000_000).optional(),
    /** Exact session.send operation identity used to join optimistic UI before its ACK. */
    originOperationId: idSchema.optional(),
    position: z.number().int().positive().max(MAX_QUEUE_ITEMS).optional(),
    initiatedBy: spaceRuntimeInitiatorSchema.optional(),
  })
  .strict();

export const spaceRuntimeSidecarMessagePayloadSchema = z.object({
  source: z.literal('sidecar-verifier'),
  verdict: z.enum(['revise', 'blocked']),
  recipient: z.enum(['main-agent', 'user']),
  delivery: z.enum(['synthetic-user-message', 'budget-exhausted', 'terminal-block']),
  content: z.string().max(MAX_DRAFT),
  suggestedFix: z.string().max(MAX_DRAFT).optional(),
  trace: z.string().max(MAX_DRAFT).optional(),
  agentProfile: z
    .object({
      surface: z.string().min(1).max(64).optional(),
      id: z.string().min(1).max(128).optional(),
      version: z.string().min(1).max(64).optional(),
      name: z.string().min(1).max(128).optional(),
    })
    .optional(),
  historical: z.boolean().optional(),
});

export const spaceRuntimeSidecarMessageSchema = z
  .object({
    eventId: idSchema,
    runId: idSchema,
    turnId: z.string().min(1).max(256).optional(),
    seq: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    createdAt: timestampSchema,
    message: spaceRuntimeSidecarMessagePayloadSchema,
  })
  .strict();

export const spaceRuntimeBackgroundShellSchema = z
  .object({
    id: idSchema,
    command: z.string().min(1).max(4096),
    startedAt: timestampSchema,
    status: z.enum(['running', 'done', 'failed', 'stopped']),
    exitCode: z.number().int().optional(),
    endedAt: timestampSchema.optional(),
    monitor: z.literal(true).optional(),
    outputFile: z.string().min(1).max(4096).optional(),
  })
  .strict();

export const spaceRuntimeWakeStateSchema = z
  .object({
    pending: z.number().int().nonnegative(),
    held: z
      .object({
        reason: z.string().min(1).max(128),
        waitingFor: z.string().min(1).max(256).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

const runIterationSchema = agentIterationProgressSchema.extend({ runId: idSchema });

export const spaceSessionLiveProjectionSchema = z
  .object({
    sessionId: idSchema,
    projectionRevision: z.number().int().nonnegative(),
    cursor: spaceRuntimeCursorSchema,
    transcriptRevision: z.string().min(1).max(256),
    activeRun: spaceRuntimeRunProjectionSchema.optional(),
    iteration: runIterationSchema.optional(),
    queuedRuns: z.array(spaceRuntimeRunProjectionSchema).max(MAX_QUEUE_ITEMS),
    lastTerminalRun: spaceRuntimeRunProjectionSchema.optional(),
    assistantDraft: spaceRuntimeDraftSchema.optional(),
    thinkingDraft: spaceRuntimeDraftSchema.optional(),
    outputSegment: spaceRuntimeOutputSegmentProjectionSchema.optional(),
    activeTools: z.array(spaceRuntimeActiveToolSchema).max(MAX_ACTIVE_TOOLS),
    toolEvents: z.array(spaceRuntimeToolEventSchema).max(10_000).optional(),
    todos: z.array(spaceRuntimeTodoSchema).max(MAX_TODOS),
    managedTask: spaceRuntimeManagedTaskSchema.optional(),
    /** The Session's context is being compacted, inside or outside a Run. */
    compacting: z.literal(true).optional(),
    settings: spaceRuntimeSessionSettingsSchema.optional(),
    queuedInputs: z.array(spaceRuntimeQueuedInputSchema).max(MAX_QUEUE_ITEMS),
    sidecarMessages: z.array(spaceRuntimeSidecarMessageSchema).max(MAX_SIDECAR_MESSAGES).optional(),
    interactions: z.array(spaceRuntimeInteractionSchema).max(MAX_INTERACTIONS),
    backgroundShells: z.array(spaceRuntimeBackgroundShellSchema).max(256).optional(),
    wake: spaceRuntimeWakeStateSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    addRunOwnershipIssues(
      value.sessionId,
      value.activeRun,
      value.queuedRuns,
      value.lastTerminalRun,
      ctx,
    );
    if (value.queuedInputs.some((input) => input.sessionId !== value.sessionId)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'all queued inputs must belong to the selected session',
        path: ['queuedInputs'],
      });
    }
    if (
      value.interactions.some((interaction) => interaction.request.sessionId !== value.sessionId)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'all interactions must belong to the selected session',
        path: ['interactions'],
      });
    }
  });

const runChangeSchema = z
  .object({
    domain: z.literal('run'),
    iteration: runIterationSchema.optional(),
    activeRun: spaceRuntimeRunProjectionSchema.nullable(),
    queuedRuns: z.array(spaceRuntimeRunProjectionSchema).max(MAX_QUEUE_ITEMS),
    lastTerminalRun: spaceRuntimeRunProjectionSchema.optional(),
    queuedInputs: z.array(spaceRuntimeQueuedInputSchema).max(MAX_QUEUE_ITEMS).optional(),
    resetRunScopedState: z.boolean().optional(),
  })
  .strict();
const draftChangeSchema = z
  .object({
    domain: z.literal('draft'),
    assistantDraft: spaceRuntimeDraftSchema.nullable(),
    thinkingDraft: spaceRuntimeDraftSchema.nullable(),
    outputSegment: spaceRuntimeOutputSegmentProjectionSchema,
  })
  .strict();
const toolsChangeSchema = z
  .object({
    domain: z.literal('tools'),
    activeTools: z.array(spaceRuntimeActiveToolSchema).max(MAX_ACTIVE_TOOLS),
  })
  .strict();
const todosChangeSchema = z
  .object({
    domain: z.literal('todos'),
    todos: z.array(spaceRuntimeTodoSchema).max(MAX_TODOS),
  })
  .strict();
const managedTaskChangeSchema = z
  .object({
    domain: z.literal('managedTask'),
    managedTask: spaceRuntimeManagedTaskSchema.nullable(),
  })
  .strict();
const settingsChangeSchema = z
  .object({
    domain: z.literal('settings'),
    settings: spaceRuntimeSessionSettingsSchema,
  })
  .strict();
const queueChangeSchema = z
  .object({
    domain: z.literal('queue'),
    queuedInputs: z.array(spaceRuntimeQueuedInputSchema).max(MAX_QUEUE_ITEMS),
  })
  .strict();
const terminalChangeSchema = z
  .object({
    domain: z.literal('terminal'),
    lastTerminalRun: spaceRuntimeRunProjectionSchema,
  })
  .strict();
const interactionChangeSchema = z
  .object({
    domain: z.literal('interaction'),
    interactions: z.array(spaceRuntimeInteractionSchema).max(MAX_INTERACTIONS),
  })
  .strict();
const sidecarChangeSchema = z
  .object({
    domain: z.literal('sidecar'),
    sidecarMessages: z.array(spaceRuntimeSidecarMessageSchema).max(MAX_SIDECAR_MESSAGES),
  })
  .strict();
const compactionChangeSchema = z
  .object({
    domain: z.literal('compaction'),
    compacting: z.boolean(),
  })
  .strict();
const backgroundChangeSchema = z
  .object({
    domain: z.literal('background'),
    backgroundShells: z.array(spaceRuntimeBackgroundShellSchema).max(256),
    wake: spaceRuntimeWakeStateSchema.nullable(),
  })
  .strict();

export const spaceSessionLiveDomainChangeSchema = z.discriminatedUnion('domain', [
  runChangeSchema,
  draftChangeSchema,
  toolsChangeSchema,
  todosChangeSchema,
  managedTaskChangeSchema,
  settingsChangeSchema,
  queueChangeSchema,
  terminalChangeSchema,
  interactionChangeSchema,
  sidecarChangeSchema,
  compactionChangeSchema,
  backgroundChangeSchema,
]);

export const spaceSessionLiveChangedSchema = z
  .object({
    sessionId: idSchema,
    baseProjectionRevision: z.number().int().nonnegative(),
    projectionRevision: z.number().int().nonnegative(),
    cursor: spaceRuntimeCursorSchema,
    change: spaceSessionLiveDomainChangeSchema,
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.projectionRevision <= value.baseProjectionRevision) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'projectionRevision must advance beyond baseProjectionRevision',
        path: ['projectionRevision'],
      });
    }
    switch (value.change.domain) {
      case 'run':
        addRunOwnershipIssues(
          value.sessionId,
          value.change.activeRun ?? undefined,
          value.change.queuedRuns,
          value.change.lastTerminalRun,
          ctx,
        );
        if (value.change.queuedInputs?.some((input) => input.sessionId !== value.sessionId)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'all queued inputs must belong to the selected session',
            path: ['change', 'queuedInputs'],
          });
        }
        break;
      case 'queue':
        if (value.change.queuedInputs.some((input) => input.sessionId !== value.sessionId)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'all queued inputs must belong to the selected session',
            path: ['change', 'queuedInputs'],
          });
        }
        break;
      case 'terminal':
        addRunOwnershipIssues(value.sessionId, undefined, [], value.change.lastTerminalRun, ctx);
        break;
      case 'interaction':
        if (
          value.change.interactions.some(
            (interaction) => interaction.request.sessionId !== value.sessionId,
          )
        ) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'all interactions must belong to the selected session',
            path: ['change', 'interactions'],
          });
        }
        break;
      default:
        break;
    }
  });

export const runtimeExtensionHealthChannel = {
  name: 'runtime.extensionHealth',
  direction: 'invoke',
  input: z.undefined(),
  output: z.object({
    state: z.enum(['ready', 'degraded', 'unavailable']),
    active: z.boolean(),
    builtins: z.object({ skills: z.boolean(), artifacts: z.boolean() }),
    extensions: z.array(z.object({ name: z.string().max(160), loaded: z.boolean() })).max(128),
    tools: z.array(z.string().max(160)).max(256),
    failures: z
      .array(
        z.object({
          stage: z.string().max(32),
          message: z.string().max(280),
          target: z.string().max(160),
          occurredAt: z.string().max(64),
        }),
      )
      .max(16),
  }),
} as const;

export const runtimeProfileSnapshotChannel = {
  name: 'runtime.profileSnapshot',
  direction: 'invoke',
  input: z.undefined(),
  output: spaceRuntimeProfileProjectionSchema,
} as const;

export const runtimeRetryStartupChannel = {
  name: 'runtime.retryStartup',
  direction: 'invoke',
  input: z.undefined(),
  output: z.object({ accepted: z.literal(true) }).strict(),
} as const;

export const runtimeProfileChangedChannel = {
  name: 'runtime.profileChanged',
  direction: 'push',
  payload: spaceRuntimeProfileProjectionSchema,
} as const;

export const runtimeConnectionChangedChannel = {
  name: 'runtime.connectionChanged',
  direction: 'push',
  payload: spaceCoderConnectionProjectionSchema,
} as const;

export const sessionLiveSnapshotChannel = {
  name: 'session.liveSnapshot',
  direction: 'invoke',
  input: z.object({ sessionId: idSchema, retainObservation: z.boolean().optional() }).strict(),
  output: spaceSessionLiveProjectionSchema,
} as const;

export const sessionLiveChangedChannel = {
  name: 'session.liveChanged',
  direction: 'push',
  payload: spaceSessionLiveChangedSchema,
} as const;

export const spaceSessionLiveInvalidatedSchema = z
  .object({
    sessionId: idSchema,
    runtimeId: idSchema,
    reason: z.enum([
      'settings_changed',
      'event_overflow',
      'event_order',
      'delivery_failed',
      'runtime_changed',
      'transport_disconnected',
    ]),
    message: z.string().min(1).max(MAX_RUNTIME_REASON),
  })
  .strict();

export const sessionLiveInvalidatedChannel = {
  name: 'session.liveInvalidated',
  direction: 'push',
  payload: spaceSessionLiveInvalidatedSchema,
} as const;

export type SpaceRuntimeCursorT = z.infer<typeof spaceRuntimeCursorSchema>;
export type SpaceRuntimeInitiatorT = z.infer<typeof spaceRuntimeInitiatorSchema>;
export type SpaceRuntimeCapabilityT = z.infer<typeof spaceRuntimeCapabilitySchema>;
export type SpaceRuntimeManagedTaskT = z.infer<typeof spaceRuntimeManagedTaskSchema>;
export type SpaceCoderConnectionStateT = z.infer<typeof spaceCoderConnectionStateSchema>;
export type SpaceCoderConnectionProjectionT = z.infer<typeof spaceCoderConnectionProjectionSchema>;
export type SpaceRuntimeRunPhaseT = z.infer<typeof spaceRuntimeRunPhaseSchema>;
export type SpaceRuntimeRunFailureKindT = z.infer<typeof spaceRuntimeRunFailureKindSchema>;
export type SpaceRuntimeFailureStageT = z.infer<typeof spaceRuntimeFailureStageSchema>;
export type SpaceRuntimeProviderErrorCodeT = z.infer<typeof spaceRuntimeProviderErrorCodeSchema>;
export type SpaceRuntimeFailureDetailT = z.infer<typeof spaceRuntimeFailureDetailSchema>;
export type SpaceRuntimeRunStopReceiptT = z.infer<typeof spaceRuntimeRunStopReceiptSchema>;
export type SpaceRuntimeRunProjectionT = z.infer<typeof spaceRuntimeRunProjectionSchema>;
export type SpaceRuntimeInteractionT = z.infer<typeof spaceRuntimeInteractionSchema>;
export type SpaceRuntimeIntegrationHealthT = z.infer<typeof spaceRuntimeIntegrationHealthSchema>;
export type SpaceRuntimeProfileProjectionT = z.infer<typeof spaceRuntimeProfileProjectionSchema>;
export type SpaceRuntimeToolSandboxT = z.infer<typeof spaceRuntimeToolSandboxSchema>;
export type SpaceRuntimeBackgroundShellT = z.infer<typeof spaceRuntimeBackgroundShellSchema>;
export type SpaceRuntimeWakeStateT = z.infer<typeof spaceRuntimeWakeStateSchema>;
export type SpaceRuntimeSidecarMessageT = z.infer<typeof spaceRuntimeSidecarMessageSchema>;
export type SpaceSessionLiveProjectionT = z.infer<typeof spaceSessionLiveProjectionSchema>;
export type SpaceRuntimeSessionSettingsT = z.infer<typeof spaceRuntimeSessionSettingsSchema>;
export type SpaceSessionLiveDomainChangeT = z.infer<typeof spaceSessionLiveDomainChangeSchema>;
export type SpaceSessionLiveChangedT = z.infer<typeof spaceSessionLiveChangedSchema>;
export type SpaceSessionLiveInvalidatedT = z.infer<typeof spaceSessionLiveInvalidatedSchema>;
