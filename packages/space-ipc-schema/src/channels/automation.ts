// Local Automations and Triggered Tasks IPC channels (F097).

import { z } from 'zod';
import {
  validateAutomationHttpUrl,
  validateSafeJsonPath,
  validateSafeRegexPattern,
} from '../automation-validation.js';
import { permissionModeSchema } from './session.js';

const safePathSchema = z
  .string()
  .min(1)
  .max(4096)
  .refine((value) => !/[\x00\r\n]/.test(value), { message: 'path contains control chars' });

const hhmmSchema = z
  .string()
  .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, { message: 'time must be HH:MM (00:00-23:59)' });

const weekdaySchema = z.number().int().min(0).max(6);

const isoTimestampSchema = z
  .string()
  .min(1)
  .max(64)
  .refine((value) => !Number.isNaN(Date.parse(value)), { message: 'invalid timestamp' });

const httpUrlSchema = z
  .string()
  .min(1)
  .max(2048)
  .superRefine((value, ctx) => {
    const check = validateAutomationHttpUrl(value);
    if (!check.ok) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: check.message });
    }
  });

export const automationIdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, { message: 'invalid automation id' });

export const automationSurfaceSchema = z.enum(['code', 'partner']);
export type AutomationSurfaceT = z.infer<typeof automationSurfaceSchema>;

export const automationSessionModeSchema = z.enum(['isolated', 'reuse_dedicated']);
export type AutomationSessionModeT = z.infer<typeof automationSessionModeSchema>;

export const automationToolProfileSchema = z.enum([
  'monitor_readonly',
  'report_writer',
  'full_automation',
]);
export type AutomationToolProfileT = z.infer<typeof automationToolProfileSchema>;

export const automationModelTierSchema = z.enum(['default', 'fast', 'deep']);
export type AutomationModelTierT = z.infer<typeof automationModelTierSchema>;

export const automationMissedPolicySchema = z.enum(['skip', 'run-once']);
export type AutomationMissedPolicyT = z.infer<typeof automationMissedPolicySchema>;

export const automationOverlapPolicySchema = z.enum(['skip', 'serialize']);
export type AutomationOverlapPolicyT = z.infer<typeof automationOverlapPolicySchema>;

export const automationStateSchema = z.enum([
  'ready',
  'running',
  'paused',
  'completed',
  'needs_review',
]);
export type AutomationStateT = z.infer<typeof automationStateSchema>;

export const automationRunStatusSchema = z.enum([
  'quiet_zero_token',
  'dispatched',
  'waiting_interaction',
  'completed',
  'failed',
  'stopped',
  'skipped_missed',
  'skipped_overlap',
  'needs_review',
]);
export type AutomationRunStatusT = z.infer<typeof automationRunStatusSchema>;

export const automationErrorClassSchema = z.enum([
  'transient',
  'auth',
  'policy',
  'schema_drift',
  'runtime',
]);
export type AutomationErrorClassT = z.infer<typeof automationErrorClassSchema>;
export const automationErrorKindSchema = automationErrorClassSchema;
export type AutomationErrorKindT = AutomationErrorClassT;

export const automationResolveReviewActionSchema = z.enum(['commit_continue', 'skip_resume']);
export type AutomationResolveReviewActionT = z.infer<typeof automationResolveReviewActionSchema>;

export const automationTriggerKindSchema = z.enum([
  'manual',
  'schedule',
  'timer',
  'once',
  'watch',
  'feed',
  'data_watch',
]);
export type AutomationTriggerKindT = z.infer<typeof automationTriggerKindSchema>;

const triggerIdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, { message: 'invalid trigger id' });

const scheduleTriggerSchema = z.object({
  id: triggerIdSchema,
  kind: z.literal('schedule'),
  cadence: z.enum(['daily', 'weekdays', 'weekly']),
  weekdays: z.array(weekdaySchema).min(1).max(7).optional(),
  times: z.array(hhmmSchema).min(1).max(24),
  exactTime: z.boolean().optional(),
});

const timerWindowSchema = z.object({
  start: hhmmSchema,
  end: hhmmSchema,
  weekdays: z.array(weekdaySchema).min(1).max(7).optional(),
});

const timerTriggerSchema = z.object({
  id: triggerIdSchema,
  kind: z.literal('timer'),
  seconds: z.number().int().min(60).max(31_536_000),
  firstAt: isoTimestampSchema.optional(),
  window: timerWindowSchema.optional(),
});

const onceTriggerSchema = z.object({
  id: triggerIdSchema,
  kind: z.literal('once'),
  at: isoTimestampSchema,
  firedAt: isoTimestampSchema.optional(),
});

const watchTriggerSchema = z.object({
  id: triggerIdSchema,
  kind: z.literal('watch'),
  path: safePathSchema,
  stream: z.enum(['directory', 'file_tail']).optional(),
  debounceSeconds: z.number().int().min(0).max(3600).optional(),
  cooldownSeconds: z.number().int().min(0).max(86_400).optional(),
});

const feedKeywordListSchema = z.array(z.string().trim().min(1).max(120)).max(20);

export const feedFilterSchema = z.object({
  includeKeywords: feedKeywordListSchema.optional(),
  excludeKeywords: feedKeywordListSchema.optional(),
});
export type FeedFilterT = z.infer<typeof feedFilterSchema>;

const triggerGateModeSchema = z.enum(['change_gated', 'always_wake', 'always']);

const feedTriggerSchema = z.object({
  id: triggerIdSchema,
  kind: z.literal('feed'),
  url: httpUrlSchema,
  intervalSeconds: z.number().int().min(60).max(86_400),
  maxIntervalSeconds: z.number().int().min(60).max(86_400).optional(),
  debounceSeconds: z.number().int().min(0).max(3600).optional(),
  cooldownSeconds: z.number().int().min(0).max(86_400).optional(),
  gateMode: triggerGateModeSchema.optional(),
  filter: feedFilterSchema.optional(),
});

const dataWatchExtractSchema = z.object({
  kind: z.enum(['json_path', 'regex', 'text_lines']),
  expr: z.string().max(256).default(''),
});

const dataWatchConditionOpSchema = z.enum([
  'changed',
  'contains',
  'not_contains',
  'gt',
  'gte',
  'lt',
  'lte',
  'eq',
  'neq',
  '>',
  '>=',
  '<',
  '<=',
  '==',
  '!=',
]);
export type DataWatchConditionOpT = z.infer<typeof dataWatchConditionOpSchema>;

const dataWatchConditionSchema = z.object({
  op: dataWatchConditionOpSchema,
  value: z.union([z.string().max(512), z.number().finite()]).optional(),
});

const dataWatchLivenessSchema = z.object({
  expectedStatus: z.array(z.number().int().min(100).max(599)).min(1).max(16).optional(),
  expectContains: z.string().trim().min(1).max(200).optional(),
  rejectPatterns: z.array(z.string().trim().min(1).max(200)).max(16).optional(),
});

const dataWatchTriggerSchema = z.object({
  id: triggerIdSchema,
  kind: z.literal('data_watch'),
  url: httpUrlSchema,
  intervalSeconds: z.number().int().min(60).max(86_400),
  maxIntervalSeconds: z.number().int().min(60).max(86_400).optional(),
  cooldownSeconds: z.number().int().min(0).max(86_400).optional(),
  gateMode: triggerGateModeSchema.optional(),
  extract: dataWatchExtractSchema,
  condition: dataWatchConditionSchema,
  liveness: dataWatchLivenessSchema.optional(),
});

const NUMERIC_THRESHOLD_OPS = new Set(['gt', 'gte', 'lt', 'lte', '>', '>=', '<', '<=']);
const VALUE_REQUIRED_OPS = new Set(['eq', 'neq', '==', '!=', 'contains', 'not_contains']);

function validateDataWatchTriggerFields(
  trigger: z.infer<typeof dataWatchTriggerSchema>,
  ctx: z.RefinementCtx,
): void {
  if (
    trigger.maxIntervalSeconds !== undefined &&
    trigger.maxIntervalSeconds < trigger.intervalSeconds
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['maxIntervalSeconds'],
      message: 'maxIntervalSeconds must be >= intervalSeconds',
    });
  }
  if (trigger.extract.kind === 'json_path') {
    const check = validateSafeJsonPath(trigger.extract.expr);
    if (!check.ok) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['extract', 'expr'], message: check.message });
    }
  } else if (trigger.extract.kind === 'regex') {
    const check = validateSafeRegexPattern(trigger.extract.expr);
    if (!check.ok) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['extract', 'expr'], message: check.message });
    }
  }
  if (NUMERIC_THRESHOLD_OPS.has(trigger.condition.op)) {
    if (typeof trigger.condition.value !== 'number' || !Number.isFinite(trigger.condition.value)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['condition', 'value'],
        message: `condition ${trigger.condition.op} requires a finite numeric value`,
      });
    }
  } else if (VALUE_REQUIRED_OPS.has(trigger.condition.op) && trigger.condition.value === undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['condition', 'value'],
      message: `condition ${trigger.condition.op} requires a value`,
    });
  }
}

export const automationTriggerSchema = z
  .discriminatedUnion('kind', [
    scheduleTriggerSchema,
    timerTriggerSchema,
    onceTriggerSchema,
    watchTriggerSchema,
    feedTriggerSchema,
    dataWatchTriggerSchema,
  ])
  .superRefine((trigger, ctx) => {
    if (trigger.kind === 'schedule' && trigger.cadence === 'weekly') {
      if (!trigger.weekdays || trigger.weekdays.length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['weekdays'],
          message: 'weekly schedule requires at least one weekday',
        });
      }
    }
    if (
      trigger.kind === 'feed' &&
      trigger.maxIntervalSeconds !== undefined &&
      trigger.maxIntervalSeconds < trigger.intervalSeconds
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['maxIntervalSeconds'],
        message: 'maxIntervalSeconds must be >= intervalSeconds',
      });
    }
    if (trigger.kind === 'data_watch') {
      validateDataWatchTriggerFields(trigger, ctx);
    }
  });
export type AutomationTriggerT = z.infer<typeof automationTriggerSchema>;

function hasUniqueTriggerIds(triggers: readonly AutomationTriggerT[]): boolean {
  const seen = new Set<string>();
  for (const trigger of triggers) {
    if (seen.has(trigger.id)) return false;
    seen.add(trigger.id);
  }
  return true;
}

const automationTriggersArraySchema = z
  .array(automationTriggerSchema)
  .max(10)
  .refine(hasUniqueTriggerIds, { message: 'trigger ids must be unique' });

export const automationBudgetSchema = z.object({
  maxIter: z.number().int().min(1).max(200).optional(),
  maxDurationMs: z.number().int().min(1000).max(3_600_000).optional(),
  maxTokens: z.number().int().min(256).max(2_000_000).optional(),
});
export type AutomationBudgetT = z.infer<typeof automationBudgetSchema>;

export const automationStatsSchema = z.object({
  quietHits: z.number().int().nonnegative(),
  zeroTokenQuietHits: z.number().int().nonnegative(),
  firedHits: z.number().int().nonnegative(),
  totalTokens: z.number().int().nonnegative(),
  lastCheckedAt: z.number().int().nonnegative().optional(),
});
export type AutomationStatsT = z.infer<typeof automationStatsSchema>;

export const automationDefinitionSchema = z.object({
  id: automationIdSchema,
  revisionId: z.string().min(1).max(128),
  name: z.string().trim().min(1).max(120),
  prompt: z.string().trim().min(1).max(32_000),
  projectRoot: safePathSchema,
  surface: automationSurfaceSchema,
  enabled: z.boolean(),
  state: automationStateSchema,
  sessionMode: automationSessionModeSchema,
  dedicatedSessionId: z.string().min(1).max(128).optional(),
  continuityRuns: z.number().int().min(0).max(3).default(3),
  toolProfile: automationToolProfileSchema,
  permissionMode: permissionModeSchema,
  provider: z.string().trim().min(1).max(128).optional(),
  model: z.string().trim().min(1).max(256).optional(),
  modelTier: automationModelTierSchema.optional(),
  missedRun: automationMissedPolicySchema,
  overlap: automationOverlapPolicySchema,
  budget: automationBudgetSchema.optional(),
  triggers: automationTriggersArraySchema,
  nextFireAt: isoTimestampSchema.optional(),
  lastRunAt: isoTimestampSchema.optional(),
  lastRunStatus: automationRunStatusSchema.optional(),
  lastRunSessionId: z.string().min(1).max(128).optional(),
  quietHits: z.number().int().nonnegative(),
  firedHits: z.number().int().nonnegative(),
  stats: automationStatsSchema.optional(),
  blockedReason: z.string().max(512).optional(),
  reviewReason: z.string().max(1024).optional(),
  createdAt: isoTimestampSchema,
  updatedAt: isoTimestampSchema,
});
export type AutomationDefinitionT = z.infer<typeof automationDefinitionSchema>;

export const automationRunRecordSchema = z.object({
  id: automationIdSchema,
  definitionId: automationIdSchema,
  revisionId: z.string().min(1).max(128),
  triggerId: triggerIdSchema.optional(),
  triggerKind: automationTriggerKindSchema,
  requestId: z.string().min(1).max(256),
  status: automationRunStatusSchema,
  sessionId: z.string().min(1).max(128).optional(),
  runId: z.string().min(1).max(128).optional(),
  summary: z.string().max(1000).optional(),
  quiet: z.boolean().optional(),
  quietReason: z.string().max(512).optional(),
  errorClass: automationErrorClassSchema.optional(),
  errorMessage: z.string().max(1024).optional(),
  inputTokens: z.number().int().nonnegative().optional(),
  outputTokens: z.number().int().nonnegative().optional(),
  totalTokens: z.number().int().nonnegative().optional(),
  startedAt: isoTimestampSchema,
  endedAt: isoTimestampSchema.optional(),
});
export type AutomationRunRecordT = z.infer<typeof automationRunRecordSchema>;

export const automationChangedReasonSchema = z.enum([
  'created',
  'updated',
  'deleted',
  'enabled_changed',
  'run_updated',
]);
export type AutomationChangedReasonT = z.infer<typeof automationChangedReasonSchema>;

export const automationChangedPayloadSchema = z.object({
  reason: automationChangedReasonSchema,
  definitionId: automationIdSchema.optional(),
  runId: automationIdSchema.optional(),
});
export type AutomationChangedPayloadT = z.infer<typeof automationChangedPayloadSchema>;

// ---- automation.list ----
export const automationListChannel = {
  name: 'automation.list',
  direction: 'invoke',
  input: z
    .object({
      surface: automationSurfaceSchema.optional(),
      projectRoot: safePathSchema.optional(),
      state: automationStateSchema.optional(),
    })
    .optional(),
  output: z.object({
    automations: z.array(automationDefinitionSchema).max(500),
  }),
} as const;

// ---- automation.get ----
export const automationGetChannel = {
  name: 'automation.get',
  direction: 'invoke',
  input: z.object({
    id: automationIdSchema,
  }),
  output: z.object({
    automation: automationDefinitionSchema.nullable(),
  }),
} as const;

// ---- automation.create ----
export const automationCreateChannel = {
  name: 'automation.create',
  direction: 'invoke',
  input: z.object({
    name: z.string().trim().min(1).max(120),
    prompt: z.string().trim().min(1).max(32_000),
    projectRoot: safePathSchema,
    surface: automationSurfaceSchema,
    enabled: z.boolean().default(true),
    sessionMode: automationSessionModeSchema.default('isolated'),
    continuityRuns: z.number().int().min(0).max(3).default(3),
    toolProfile: automationToolProfileSchema.default('monitor_readonly'),
    permissionMode: permissionModeSchema.default('accept-edits'),
    provider: z.string().trim().min(1).max(128).optional(),
    model: z.string().trim().min(1).max(256).optional(),
    modelTier: automationModelTierSchema.optional(),
    missedRun: automationMissedPolicySchema.default('skip'),
    overlap: automationOverlapPolicySchema.default('skip'),
    budget: automationBudgetSchema.optional(),
    triggers: automationTriggersArraySchema.default([]),
  }),
  output: z.object({
    automation: automationDefinitionSchema,
  }),
} as const;

// ---- automation.update ----
export const automationUpdateChannel = {
  name: 'automation.update',
  direction: 'invoke',
  input: z.object({
    id: automationIdSchema,
    expectedRevisionId: z.string().min(1).max(128),
    name: z.string().trim().min(1).max(120).optional(),
    prompt: z.string().trim().min(1).max(32_000).optional(),
    projectRoot: safePathSchema.optional(),
    surface: automationSurfaceSchema.optional(),
    sessionMode: automationSessionModeSchema.optional(),
    continuityRuns: z.number().int().min(0).max(3).optional(),
    toolProfile: automationToolProfileSchema.optional(),
    permissionMode: permissionModeSchema.optional(),
    provider: z.string().trim().min(1).max(128).nullable().optional(),
    model: z.string().trim().min(1).max(256).nullable().optional(),
    modelTier: automationModelTierSchema.nullable().optional(),
    missedRun: automationMissedPolicySchema.optional(),
    overlap: automationOverlapPolicySchema.optional(),
    budget: automationBudgetSchema.nullable().optional(),
    triggers: automationTriggersArraySchema.optional(),
  }),
  output: z.object({
    automation: automationDefinitionSchema,
  }),
} as const;

// ---- automation.delete ----
export const automationDeleteChannel = {
  name: 'automation.delete',
  direction: 'invoke',
  input: z.object({
    id: automationIdSchema,
  }),
  output: z.object({
    deleted: z.boolean(),
  }),
} as const;

// ---- automation.setEnabled ----
export const automationSetEnabledChannel = {
  name: 'automation.setEnabled',
  direction: 'invoke',
  input: z.object({
    id: automationIdSchema,
    enabled: z.boolean(),
    expectedRevisionId: z.string().min(1).max(128).optional(),
  }),
  output: z.object({
    automation: automationDefinitionSchema,
  }),
} as const;

// ---- automation.runNow ----
export const automationRunNowChannel = {
  name: 'automation.runNow',
  direction: 'invoke',
  input: z.object({
    id: automationIdSchema,
  }),
  output: z.object({
    run: automationRunRecordSchema,
    automation: automationDefinitionSchema,
  }),
} as const;

// ---- automation.listRuns ----
export const automationListRunsChannel = {
  name: 'automation.listRuns',
  direction: 'invoke',
  input: z.object({
    definitionId: automationIdSchema,
    limit: z.number().int().min(1).max(200).optional(),
  }),
  output: z.object({
    runs: z.array(automationRunRecordSchema).max(200),
  }),
} as const;

// ---- automation.previewSchedule ----
export const automationPreviewScheduleChannel = {
  name: 'automation.previewSchedule',
  direction: 'invoke',
  input: z.object({
    triggers: z
      .array(automationTriggerSchema)
      .min(1)
      .max(10)
      .refine(hasUniqueTriggerIds, { message: 'trigger ids must be unique' }),
    count: z.number().int().min(1).max(10).default(3),
    definitionId: automationIdSchema.optional(),
  }),
  output: z.object({
    nextRuns: z.array(z.number().int().nonnegative()).max(10),
    summary: z.string().max(1000),
  }),
} as const;

// ---- automation.dryRunTrigger ----
export const automationDryRunTriggerChannel = {
  name: 'automation.dryRunTrigger',
  direction: 'invoke',
  input: z.object({
    projectRoot: safePathSchema,
    trigger: automationTriggerSchema,
    previousCursor: z.string().max(131_072).optional(),
  }),
  output: z.object({
    matched: z.boolean(),
    zeroTokenQuiet: z.boolean(),
    summary: z.string().max(1000),
    deltaPreview: z.string().max(16_500).optional(),
    nextCursor: z.string().max(131_072).optional(),
    errorKind: automationErrorKindSchema.optional(),
    errorMessage: z.string().max(1024).optional(),
  }),
} as const;

// ---- automation.resolveReview ----
export const automationResolveReviewChannel = {
  name: 'automation.resolveReview',
  direction: 'invoke',
  input: z.object({
    definitionId: automationIdSchema,
    action: automationResolveReviewActionSchema,
  }),
  output: z.object({
    definition: automationDefinitionSchema,
  }),
} as const;

export const automationProposalActionSchema = z.enum(['create', 'update']);
export type AutomationProposalActionT = z.infer<typeof automationProposalActionSchema>;

const sha256HexSchema = z
  .string()
  .regex(/^[0-9a-f]{64}$/, { message: 'must be a lowercase 64-char SHA-256 hex digest' });

export const automationProposalDraftSchema = z.object({
  name: z.string().trim().min(1).max(120),
  prompt: z.string().trim().min(1).max(32_000),
  triggers: automationTriggersArraySchema,
  sessionMode: automationSessionModeSchema,
  continuityRuns: z.number().int().min(0).max(3),
  toolProfile: automationToolProfileSchema,
  permissionMode: permissionModeSchema,
  missedRun: automationMissedPolicySchema,
  overlap: automationOverlapPolicySchema,
  enabled: z.boolean(),
  budget: automationBudgetSchema.optional(),
});
export type AutomationProposalDraftT = z.infer<typeof automationProposalDraftSchema>;

export const automationProposalSchema = z.object({
  proposalId: z.string().min(1).max(128),
  proposalHash: sha256HexSchema,
  action: automationProposalActionSchema,
  targetDefinitionId: automationIdSchema.optional(),
  expectedRevisionId: z.string().min(1).max(128).optional(),
  sessionId: z.string().min(1).max(128),
  surface: automationSurfaceSchema,
  projectRoot: safePathSchema,
  summary: z.string().max(280).optional(),
  draft: automationProposalDraftSchema,
  nextRuns: z.array(z.number().int().nonnegative()).max(3),
  triggerSummary: z.string().max(1000),
  localOrLanUrls: z.array(z.string().max(2048)).max(20),
  createdAt: z.number().int().nonnegative(),
  expiresAt: z.number().int().nonnegative(),
});
export type AutomationProposalT = z.infer<typeof automationProposalSchema>;

const automationProposalsPayloadSchema = z
  .object({
    proposals: z.array(automationProposalSchema).max(32),
  })
  .strict();

// ---- automation.proposal.list ----
export const automationProposalListChannel = {
  name: 'automation.proposal.list',
  direction: 'invoke',
  input: z.object({}).strict(),
  output: automationProposalsPayloadSchema,
} as const;

// ---- automation.proposal.apply ----
export const automationProposalApplyChannel = {
  name: 'automation.proposal.apply',
  direction: 'invoke',
  input: z
    .object({
      proposalId: z.string().min(1).max(128),
      proposalHash: sha256HexSchema,
    })
    .strict(),
  output: z
    .object({
      definition: automationDefinitionSchema,
    })
    .strict(),
} as const;

// ---- automation.proposal.dismiss ----
export const automationProposalDismissChannel = {
  name: 'automation.proposal.dismiss',
  direction: 'invoke',
  input: z
    .object({
      proposalId: z.string().min(1).max(128),
    })
    .strict(),
  output: z
    .object({
      dismissed: z.boolean(),
    })
    .strict(),
} as const;

// ---- automation.changed (push) ----
export const automationChangedChannel = {
  name: 'automation.changed',
  direction: 'push',
  payload: automationChangedPayloadSchema,
} as const;

// ---- automation.proposal.updated (push) ----
export const automationProposalUpdatedChannel = {
  name: 'automation.proposal.updated',
  direction: 'push',
  payload: automationProposalsPayloadSchema,
} as const;

export const automationInvokeChannels = {
  [automationListChannel.name]: automationListChannel,
  [automationGetChannel.name]: automationGetChannel,
  [automationCreateChannel.name]: automationCreateChannel,
  [automationUpdateChannel.name]: automationUpdateChannel,
  [automationDeleteChannel.name]: automationDeleteChannel,
  [automationSetEnabledChannel.name]: automationSetEnabledChannel,
  [automationRunNowChannel.name]: automationRunNowChannel,
  [automationListRunsChannel.name]: automationListRunsChannel,
  [automationPreviewScheduleChannel.name]: automationPreviewScheduleChannel,
  [automationDryRunTriggerChannel.name]: automationDryRunTriggerChannel,
  [automationResolveReviewChannel.name]: automationResolveReviewChannel,
  [automationProposalListChannel.name]: automationProposalListChannel,
  [automationProposalApplyChannel.name]: automationProposalApplyChannel,
  [automationProposalDismissChannel.name]: automationProposalDismissChannel,
} as const;

export const automationPushChannels = {
  [automationChangedChannel.name]: automationChangedChannel,
  [automationProposalUpdatedChannel.name]: automationProposalUpdatedChannel,
} as const;
