// Wiki Knowledge Base management, project mount, browsing, wikilink, snapshots & save IPC channels (F154 T3/T4/T5).

import { z } from 'zod';

const safePathSchema = z
  .string()
  .min(1)
  .max(4096)
  .refine((value) => !/[\x00\r\n]/.test(value), { message: 'path contains control chars' });

const safeWikiRelPathSchema = z
  .string()
  .min(1)
  .max(2048)
  .refine((value) => !/[\x00\r\n]/.test(value), { message: 'path contains control chars' })
  .refine((value) => !value.startsWith('/') && !value.startsWith('\\') && !/^[a-zA-Z]:/.test(value), {
    message: 'path must be relative',
  })
  .refine(
    (value) =>
      !value
        .replace(/\\/g, '/')
        .split('/')
        .some((segment) => segment === '..'),
    { message: 'path traversal is not allowed' },
  )
  .refine(
    (value) => {
      const normalized = value.replace(/\\/g, '/').toLowerCase();
      return normalized !== '.wiki' && !normalized.startsWith('.wiki/');
    },
    { message: 'access to .wiki internal directory is not allowed' },
  );

export const wikiIdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/, { message: 'invalid wikiId' });

export const wikiTemplateIdSchema = z.enum(['general', 'project', 'research', 'dossier']);
export type WikiTemplateIdT = z.infer<typeof wikiTemplateIdSchema>;

export const wikiScopeSchema = z.enum(['user', 'project', 'external']);
export type WikiScopeT = z.infer<typeof wikiScopeSchema>;

export const wikiReservedNameWarningSchema = z.object({
  relPath: z.string().min(1).max(2048),
  absolutePath: z.string().min(1).max(4096),
  message: z.string().min(1).max(1024),
});
export type WikiReservedNameWarningT = z.infer<typeof wikiReservedNameWarningSchema>;

export const wikiSummarySchema = z.object({
  id: wikiIdSchema,
  rootDir: safePathSchema,
  scope: wikiScopeSchema,
  projectRoot: safePathSchema.optional(),
  name: z.string().min(1).max(256),
  description: z.string().max(1000),
  template: wikiTemplateIdSchema,
  allowedProviders: z.array(z.string().min(1).max(128)).max(64).optional(),
  exists: z.boolean(),
  policyMissing: z.boolean(),
  reservedNameWarnings: z.array(wikiReservedNameWarningSchema).max(256),
  registeredAt: z.string().min(1).max(64),
  createdAt: z.string().min(1).max(64).optional(),
  updatedAt: z.string().min(1).max(64).optional(),
  ingestsSinceLastLint: z.number().int().nonnegative().optional(),
  lintNudgeRecommended: z.boolean().optional(),
});
export type WikiSummaryT = z.infer<typeof wikiSummarySchema>;

export const wikiProjectMountSchema = z.object({
  wikiId: wikiIdSchema,
  readOnly: z.boolean(),
});
export type WikiProjectMountT = z.infer<typeof wikiProjectMountSchema>;

export const wikiMountEffectiveStatusSchema = z.enum([
  'writable',
  'read_only',
  'degraded_read_only',
  'provider_disallowed',
  'workspace_conflict',
  'mount_overlap_conflict',
  'read_only_limit_exceeded',
  'missing_root',
  'duplicate_root',
]);
export type WikiMountEffectiveStatusT = z.infer<typeof wikiMountEffectiveStatusSchema>;

export const wikiMountEvaluationSchema = z.object({
  wikiId: wikiIdSchema,
  requestedReadOnly: z.boolean(),
  effectiveReadOnly: z.boolean(),
  active: z.boolean(),
  status: wikiMountEffectiveStatusSchema,
  reason: z.string().max(1024).optional(),
});
export type WikiMountEvaluationT = z.infer<typeof wikiMountEvaluationSchema>;

// ---- wiki.list ----
export const wikiListChannel = {
  name: 'wiki.list',
  direction: 'invoke',
  input: z.undefined(),
  output: z.object({
    wikis: z.array(wikiSummarySchema).max(512),
  }),
} as const;

// ---- wiki.create ----
export const wikiCreateChannel = {
  name: 'wiki.create',
  direction: 'invoke',
  input: z
    .object({
      name: z.string().trim().min(1).max(120),
      description: z.string().max(1000).default(''),
      template: wikiTemplateIdSchema,
      scope: z.enum(['user', 'project']),
      projectRoot: safePathSchema.optional(),
      customDir: safePathSchema.optional(),
    })
    .refine((value) => value.scope !== 'project' || Boolean(value.projectRoot), {
      message: 'projectRoot is required when scope is project',
      path: ['projectRoot'],
    }),
  output: z.object({
    wiki: wikiSummarySchema,
    createdFiles: z.array(z.string().max(1024)).max(256),
    existingFiles: z.array(z.string().max(1024)).max(256),
  }),
} as const;

// ---- wiki.registerExternal ----
export const wikiRegisterExternalChannel = {
  name: 'wiki.registerExternal',
  direction: 'invoke',
  input: z.object({
    rootDir: safePathSchema,
    name: z.string().trim().min(1).max(120).optional(),
    description: z.string().max(1000).optional(),
  }),
  output: z.object({
    wiki: wikiSummarySchema,
    createdFiles: z.array(z.string().max(1024)).max(256),
    existingFiles: z.array(z.string().max(1024)).max(256),
    alreadyRegistered: z.boolean(),
  }),
} as const;

// ---- wiki.unregister ----
export const wikiUnregisterChannel = {
  name: 'wiki.unregister',
  direction: 'invoke',
  input: z.object({
    wikiId: wikiIdSchema,
  }),
  output: z.object({
    removed: z.boolean(),
  }),
} as const;

// ---- wiki.policy.update ----
export const wikiPolicyUpdateChannel = {
  name: 'wiki.policy.update',
  direction: 'invoke',
  input: z.object({
    wikiId: wikiIdSchema,
    name: z.string().trim().min(1).max(120).optional(),
    description: z.string().max(1000).optional(),
    /** null or [] clears provider restrictions (unrestricted). */
    allowedProviders: z.array(z.string().trim().min(1).max(128)).max(64).nullable().optional(),
  }),
  output: z.object({
    wiki: wikiSummarySchema,
  }),
} as const;

// ---- wiki.openFolder ----
export const wikiOpenFolderChannel = {
  name: 'wiki.openFolder',
  direction: 'invoke',
  input: z.object({
    wikiId: wikiIdSchema,
  }),
  output: z.object({
    opened: z.boolean(),
    reason: z.enum(['not-found', 'failed']).optional(),
  }),
} as const;

// ---- wiki.mounts.list ----
export const wikiMountsListChannel = {
  name: 'wiki.mounts.list',
  direction: 'invoke',
  input: z.object({
    projectRoot: safePathSchema,
    activeProvider: z.string().trim().min(1).max(128).optional(),
  }),
  output: z.object({
    mounts: z.array(wikiProjectMountSchema).max(64),
    evaluations: z.array(wikiMountEvaluationSchema).max(64).optional(),
  }),
} as const;

// ---- wiki.mounts.set ----
export const wikiMountsSetChannel = {
  name: 'wiki.mounts.set',
  direction: 'invoke',
  input: z.object({
    projectRoot: safePathSchema,
    mounts: z.array(wikiProjectMountSchema).max(64),
  }),
  output: z.object({
    mounts: z.array(wikiProjectMountSchema).max(64),
  }),
} as const;

export const wikiPageEntrySchema = z.object({
  relPath: z.string().min(1).max(2048),
  title: z.string().min(1).max(512),
  sizeBytes: z.number().int().nonnegative(),
  updatedAt: z.string().min(1).max(64),
  group: z.string().min(1).max(512),
});
export type WikiPageEntryT = z.infer<typeof wikiPageEntrySchema>;

export const wikiPageContentSchema = z.object({
  wikiId: wikiIdSchema,
  relPath: z.string().min(1).max(2048),
  title: z.string().min(1).max(512),
  content: z.string(),
  sizeBytes: z.number().int().nonnegative(),
  updatedAt: z.string().min(1).max(64),
});
export type WikiPageContentT = z.infer<typeof wikiPageContentSchema>;

export const wikiLinkResolutionSchema = z.discriminatedUnion('resolved', [
  z.object({
    resolved: z.literal(true),
    wikiId: wikiIdSchema,
    relPath: z.string().min(1).max(2048),
    heading: z.string().min(1).max(512).optional(),
  }),
  z.object({
    resolved: z.literal(false),
    target: z.string().min(1).max(512),
  }),
]);
export type WikiLinkResolutionT = z.infer<typeof wikiLinkResolutionSchema>;

export const wikiLogContentSchema = z.object({
  wikiId: wikiIdSchema,
  exists: z.boolean(),
  content: z.string(),
  totalBytes: z.number().int().nonnegative(),
  truncated: z.boolean(),
  entryCount: z.number().int().nonnegative(),
  updatedAt: z.string().min(1).max(64).optional(),
});
export type WikiLogContentT = z.infer<typeof wikiLogContentSchema>;

// ---- wiki.pages.list ----
export const wikiPagesListChannel = {
  name: 'wiki.pages.list',
  direction: 'invoke',
  input: z.object({
    wikiId: wikiIdSchema,
  }),
  output: z.object({
    wikiId: wikiIdSchema,
    pages: z.array(wikiPageEntrySchema).max(5000),
  }),
} as const;

// ---- wiki.page.read ----
export const wikiPageReadChannel = {
  name: 'wiki.page.read',
  direction: 'invoke',
  input: z.object({
    wikiId: wikiIdSchema,
    relPath: safeWikiRelPathSchema,
  }),
  output: wikiPageContentSchema,
} as const;

// ---- wiki.resolveLink ----
export const wikiResolveLinkChannel = {
  name: 'wiki.resolveLink',
  direction: 'invoke',
  input: z.object({
    target: z
      .string()
      .trim()
      .min(1)
      .max(512)
      .refine((value) => !/[\x00\r\n]/.test(value), { message: 'target contains control chars' }),
    wikiId: wikiIdSchema.optional(),
    projectRoot: safePathSchema.optional(),
  }),
  output: wikiLinkResolutionSchema,
} as const;

// ---- wiki.log.read ----
export const wikiLogReadChannel = {
  name: 'wiki.log.read',
  direction: 'invoke',
  input: z.object({
    wikiId: wikiIdSchema,
    limit: z.number().int().min(1).max(500).optional(),
  }),
  output: wikiLogContentSchema,
} as const;

export const wikiSnapshotIdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9._-]+$/, { message: 'invalid snapshotId' });

export const wikiOperationKindSchema = z.enum([
  'ingest',
  'save',
  'lint',
  'organize',
  'undo',
  'migrate',
]);
export type WikiOperationKindT = z.infer<typeof wikiOperationKindSchema>;

export const wikiFileChangeStatusSchema = z.enum(['added', 'modified', 'deleted']);
export type WikiFileChangeStatusT = z.infer<typeof wikiFileChangeStatusSchema>;

export const wikiFileChangeSchema = z.object({
  relPath: z.string().min(1).max(2048),
  status: wikiFileChangeStatusSchema,
  addedLines: z.number().int().nonnegative(),
  removedLines: z.number().int().nonnegative(),
});
export type WikiFileChangeT = z.infer<typeof wikiFileChangeSchema>;

export const wikiTokenUsageSchema = z.object({
  inputTokens: z.number().int().nonnegative().optional(),
  outputTokens: z.number().int().nonnegative().optional(),
  totalTokens: z.number().int().nonnegative().optional(),
  costUsd: z.number().nonnegative().optional(),
});
export type WikiTokenUsageT = z.infer<typeof wikiTokenUsageSchema>;

export const wikiSnapshotMetaSchema = z.object({
  version: z.literal(1),
  snapshotId: wikiSnapshotIdSchema,
  kind: wikiOperationKindSchema,
  summary: z.string().max(1024),
  createdAt: z.string().min(1).max(64),
  changes: z.array(wikiFileChangeSchema).max(5000),
  rawModified: z.boolean(),
  schemaModified: z.boolean(),
  autoRegisteredRaw: z.array(z.string().min(1).max(2048)).max(5000),
  usage: wikiTokenUsageSchema.optional(),
  sources: z.array(z.string().min(1).max(2048)).max(500).optional(),
  hasBaselineManifest: z.boolean(),
  manifestExistedInBaseline: z.boolean().optional(),
  addedRawPaths: z.array(z.string().min(1).max(2048)).max(5000).optional(),
  addedExtractedPaths: z.array(z.string().min(1).max(2048)).max(5000).optional(),
  undoneAt: z.string().min(1).max(64).optional(),
});
export type WikiSnapshotMetaT = z.infer<typeof wikiSnapshotMetaSchema>;

// ---- wiki.snapshots.list ----
export const wikiSnapshotsListChannel = {
  name: 'wiki.snapshots.list',
  direction: 'invoke',
  input: z.object({
    wikiId: wikiIdSchema,
  }),
  output: z.object({
    wikiId: wikiIdSchema,
    snapshots: z.array(wikiSnapshotMetaSchema).max(100),
  }),
} as const;

// ---- wiki.snapshot.undo ----
export const wikiSnapshotUndoChannel = {
  name: 'wiki.snapshot.undo',
  direction: 'invoke',
  input: z.object({
    wikiId: wikiIdSchema,
    snapshotId: wikiSnapshotIdSchema,
  }),
  output: z.object({
    wikiId: wikiIdSchema,
    snapshotId: wikiSnapshotIdSchema,
    restoredFiles: z.array(z.string().min(1).max(2048)).max(5000),
    deletedFiles: z.array(z.string().min(1).max(2048)).max(5000),
    undoneAt: z.string().min(1).max(64),
  }),
} as const;

const safeSessionIdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/, { message: 'invalid sessionId' });

// ---- wiki.saveFromMessage ----
export const wikiSaveFromMessageChannel = {
  name: 'wiki.saveFromMessage',
  direction: 'invoke',
  input: z.object({
    sessionId: safeSessionIdSchema,
    wikiId: wikiIdSchema,
    messageContent: z.string().trim().min(1).max(120_000),
    messageId: z.string().min(1).max(256).optional(),
  }),
  output: z.object({
    accepted: z.boolean(),
    wikiId: wikiIdSchema,
    wikiName: z.string().min(1).max(256),
    runId: z.string().min(1).max(128).optional(),
    queued: z.boolean().optional(),
    reason: z.string().max(256).optional(),
  }),
} as const;

export const wikiBinaryFormatSchema = z.enum(['PDF', 'DOCX', 'XLSX', 'PPTX']);
export type WikiBinaryFormatT = z.infer<typeof wikiBinaryFormatSchema>;

export const wikiIngestFileEstimateSchema = z.object({
  filePath: safePathSchema,
  fileName: z.string().min(1).max(512),
  bytes: z.number().int().nonnegative(),
  needsBinaryExtraction: z.boolean(),
  binaryFormat: wikiBinaryFormatSchema.optional(),
  needsChunking: z.boolean(),
  estimatedInputTokens: z.number().int().nonnegative(),
  estimatedOutputTokens: z.number().int().nonnegative(),
  estimatedTotalTokens: z.number().int().nonnegative(),
  reservedNameWarning: z.string().max(1024).optional(),
  unsupportedBinary: z.boolean().optional(),
  unchanged: z.boolean().optional(),
  existingRawRelPath: z.string().min(1).max(2048).optional(),
  error: z.string().max(1024).optional(),
});
export type WikiIngestFileEstimateT = z.infer<typeof wikiIngestFileEstimateSchema>;

export const wikiIngestEstimateSchema = z.object({
  wikiId: wikiIdSchema,
  wikiName: z.string().min(1).max(256),
  files: z.array(wikiIngestFileEstimateSchema).max(200),
  totalBytes: z.number().int().nonnegative(),
  ingestEstimatedInputTokens: z.number().int().nonnegative(),
  ingestEstimatedOutputTokens: z.number().int().nonnegative(),
  ingestEstimatedTotalTokens: z.number().int().nonnegative(),
  organizeRecommended: z.boolean(),
  organizeEstimatedInputTokens: z.number().int().nonnegative(),
  organizeEstimatedOutputTokens: z.number().int().nonnegative(),
  organizeEstimatedTotalTokens: z.number().int().nonnegative(),
  totalEstimatedTokens: z.number().int().nonnegative(),
  reservedNameWarnings: z.array(wikiReservedNameWarningSchema).max(256),
});
export type WikiIngestEstimateT = z.infer<typeof wikiIngestEstimateSchema>;

export const wikiIngestItemResultSchema = z.object({
  filePath: safePathSchema,
  fileName: z.string().min(1).max(512),
  rawRelPath: z.string().min(1).max(2048).optional(),
  extractedPaths: z.array(z.string().min(1).max(2048)).max(256),
  status: z.enum(['completed', 'skipped', 'failed', 'cancelled']),
  snapshotId: wikiSnapshotIdSchema.optional(),
  changes: z.array(wikiFileChangeSchema).max(5000),
  usage: wikiTokenUsageSchema.optional(),
  error: z.string().max(2048).optional(),
});
export type WikiIngestItemResultT = z.infer<typeof wikiIngestItemResultSchema>;

export const wikiOrganizeResultSchema = z.object({
  status: z.enum(['completed', 'skipped', 'failed', 'cancelled']),
  snapshotId: wikiSnapshotIdSchema.optional(),
  changes: z.array(wikiFileChangeSchema).max(5000),
  usage: wikiTokenUsageSchema.optional(),
  error: z.string().max(2048).optional(),
});
export type WikiOrganizeResultT = z.infer<typeof wikiOrganizeResultSchema>;

export const wikiIngestRunResultSchema = z.object({
  jobId: z.string().min(1).max(128),
  wikiId: wikiIdSchema,
  wikiName: z.string().min(1).max(256),
  status: z.enum(['done', 'cancelled', 'failed']),
  items: z.array(wikiIngestItemResultSchema).max(200),
  organize: wikiOrganizeResultSchema.optional(),
  totalAddedLines: z.number().int().nonnegative(),
  totalRemovedLines: z.number().int().nonnegative(),
  pagesChanged: z.number().int().nonnegative(),
  snapshotIds: z.array(wikiSnapshotIdSchema).max(256),
  usage: wikiTokenUsageSchema.optional(),
  error: z.string().max(2048).optional(),
});
export type WikiIngestRunResultT = z.infer<typeof wikiIngestRunResultSchema>;

export const wikiSourceUpdateItemSchema = z.object({
  relPath: z.string().min(1).max(2048),
  fileName: z.string().min(1).max(512),
  origin: safePathSchema,
  previousOriginSha256: z.string().min(1).max(128).optional(),
  currentOriginSha256: z.string().min(1).max(128),
  bytes: z.number().int().nonnegative(),
  mtimeMs: z.number().nonnegative(),
});
export type WikiSourceUpdateItemT = z.infer<typeof wikiSourceUpdateItemSchema>;

export const wikiMaintenancePhaseSchema = z.enum([
  'extracting',
  'ingesting',
  'organizing',
  'done',
  'cancelled',
  'failed',
]);
export type WikiMaintenancePhaseT = z.infer<typeof wikiMaintenancePhaseSchema>;

export const wikiMaintenanceProgressSchema = z.object({
  jobId: z.string().min(1).max(128),
  wikiId: wikiIdSchema,
  wikiName: z.string().min(1).max(256),
  kind: z.enum(['ingest', 'organize', 'lint']),
  phase: wikiMaintenancePhaseSchema,
  currentIndex: z.number().int().nonnegative(),
  totalFiles: z.number().int().nonnegative(),
  currentFileName: z.string().min(1).max(512).optional(),
  currentRawRelPath: z.string().min(1).max(2048).optional(),
  completedFiles: z.number().int().nonnegative(),
  skippedFiles: z.number().int().nonnegative().optional(),
  failedFiles: z.number().int().nonnegative(),
  pagesChanged: z.number().int().nonnegative(),
  totalAddedLines: z.number().int().nonnegative(),
  totalRemovedLines: z.number().int().nonnegative(),
  snapshotIds: z.array(wikiSnapshotIdSchema).max(256),
  usage: wikiTokenUsageSchema.optional(),
  error: z.string().max(2048).optional(),
});
export type WikiMaintenanceProgressT = z.infer<typeof wikiMaintenanceProgressSchema>;

// ---- wiki.pickFiles ----
export const wikiPickFilesChannel = {
  name: 'wiki.pickFiles',
  direction: 'invoke',
  input: z.undefined(),
  output: z.object({
    filePaths: z.array(safePathSchema).max(200),
  }),
} as const;

// ---- wiki.ingest.estimate ----
export const wikiIngestEstimateChannel = {
  name: 'wiki.ingest.estimate',
  direction: 'invoke',
  input: z.object({
    wikiId: wikiIdSchema,
    filePaths: z.array(safePathSchema).min(1).max(100),
    runOrganizeAfterBatch: z.boolean().optional(),
  }),
  output: wikiIngestEstimateSchema,
} as const;

// ---- wiki.ingest.run ----
export const wikiIngestRunChannel = {
  name: 'wiki.ingest.run',
  direction: 'invoke',
  input: z.object({
    wikiId: wikiIdSchema,
    filePaths: z.array(safePathSchema).min(1).max(100),
    provider: z.string().trim().min(1).max(128).optional(),
    model: z.string().trim().min(1).max(256).optional(),
    runOrganizeAfterBatch: z.boolean().optional(),
    reingestAsNewVersion: z.boolean().optional(),
  }),
  output: wikiIngestRunResultSchema,
} as const;

// ---- wiki.ingest.cancel ----
export const wikiIngestCancelChannel = {
  name: 'wiki.ingest.cancel',
  direction: 'invoke',
  input: z
    .object({
      jobId: z.string().min(1).max(128).optional(),
      wikiId: wikiIdSchema.optional(),
    })
    .refine((value) => Boolean(value.jobId || value.wikiId), {
      message: 'jobId or wikiId is required',
    }),
  output: z.object({
    cancelled: z.boolean(),
  }),
} as const;

// ---- wiki.source.checkUpdates ----
export const wikiSourceCheckUpdatesChannel = {
  name: 'wiki.source.checkUpdates',
  direction: 'invoke',
  input: z.object({
    wikiId: wikiIdSchema,
  }),
  output: z.object({
    wikiId: wikiIdSchema,
    updates: z.array(wikiSourceUpdateItemSchema).max(500),
  }),
} as const;

export const wikiLintIssueCodeSchema = z.enum([
  'broken_link',
  'frontier_redlink',
  'path_link',
  'orphan_page',
  'index_drift',
  'index_oversized',
  'raw_integrity',
  'reserved_name',
]);
export type WikiLintIssueCodeT = z.infer<typeof wikiLintIssueCodeSchema>;

export const wikiLintSeveritySchema = z.enum(['error', 'warning', 'info']);
export type WikiLintSeverityT = z.infer<typeof wikiLintSeveritySchema>;

export const wikiLintDetailSchema = z.enum([
  'not_indexed',
  'indexed_missing',
  'raw_missing',
  'raw_modified',
  'raw_untracked',
  'extracted_missing',
]);
export type WikiLintDetailT = z.infer<typeof wikiLintDetailSchema>;

export const wikiLintIssueSchema = z.object({
  code: wikiLintIssueCodeSchema,
  severity: wikiLintSeveritySchema,
  relPath: z.string().min(1).max(2048),
  message: z.string().min(1).max(2048),
  target: z.string().min(1).max(1024).optional(),
  detail: wikiLintDetailSchema.optional(),
});
export type WikiLintIssueT = z.infer<typeof wikiLintIssueSchema>;

export const wikiSemanticLintKindSchema = z.enum([
  'contradiction',
  'stale_claim',
  'missing_page',
  'missing_crosslink',
]);
export type WikiSemanticLintKindT = z.infer<typeof wikiSemanticLintKindSchema>;

export const wikiSemanticLintFindingSchema = z.object({
  id: z.string().min(1).max(64),
  kind: wikiSemanticLintKindSchema,
  title: z.string().min(1).max(512),
  summary: z.string().min(1).max(4000),
  pages: z.array(z.string().min(1).max(2048)).max(100),
  suggestedFix: z.string().max(4000),
});
export type WikiSemanticLintFindingT = z.infer<typeof wikiSemanticLintFindingSchema>;

export const wikiLintFixItemSchema = z.object({
  id: z.string().min(1).max(128),
  layer: z.enum(['deterministic', 'semantic']),
  code: z.string().min(1).max(64),
  title: z.string().trim().min(1).max(512),
  description: z.string().trim().min(1).max(4000),
  pages: z.array(z.string().min(1).max(2048)).max(100),
  target: z.string().min(1).max(1024).optional(),
  suggestedFix: z.string().max(4000).optional(),
});
export type WikiLintFixItemT = z.infer<typeof wikiLintFixItemSchema>;

export const wikiDeterministicLintResultSchema = z.object({
  wikiId: wikiIdSchema,
  pageCount: z.number().int().nonnegative(),
  indexEstimatedTokens: z.number().int().nonnegative(),
  issues: z.array(wikiLintIssueSchema).max(5000),
  ingestsSinceLastLint: z.number().int().nonnegative(),
  nudgeThreshold: z.number().int().positive(),
  nudgeRecommended: z.boolean(),
});
export type WikiDeterministicLintResultT = z.infer<typeof wikiDeterministicLintResultSchema>;

export const wikiSemanticLintResultSchema = z.object({
  wikiId: wikiIdSchema,
  wikiName: z.string().min(1).max(256),
  status: z.enum(['completed', 'failed', 'cancelled', 'interrupted', 'unknown']),
  findings: z.array(wikiSemanticLintFindingSchema).max(500),
  usage: wikiTokenUsageSchema.optional(),
  rawOutput: z.string().max(120_000).optional(),
  parseWarning: z.string().max(1024).optional(),
  error: z.string().max(2048).optional(),
});
export type WikiSemanticLintResultT = z.infer<typeof wikiSemanticLintResultSchema>;

export const wikiLintFixResultSchema = z.object({
  wikiId: wikiIdSchema,
  wikiName: z.string().min(1).max(256),
  status: z.enum(['completed', 'failed', 'cancelled', 'interrupted', 'unknown']),
  fixedItemCount: z.number().int().nonnegative(),
  snapshotId: wikiSnapshotIdSchema.optional(),
  changes: z.array(wikiFileChangeSchema).max(5000),
  totalAddedLines: z.number().int().nonnegative(),
  totalRemovedLines: z.number().int().nonnegative(),
  rawModified: z.boolean(),
  schemaModified: z.boolean(),
  usage: wikiTokenUsageSchema.optional(),
  finalText: z.string().max(40_000).optional(),
  error: z.string().max(2048).optional(),
});
export type WikiLintFixResultT = z.infer<typeof wikiLintFixResultSchema>;

// ---- wiki.lint.deterministic ----
export const wikiLintDeterministicChannel = {
  name: 'wiki.lint.deterministic',
  direction: 'invoke',
  input: z.object({
    wikiId: wikiIdSchema,
  }),
  output: wikiDeterministicLintResultSchema,
} as const;

// ---- wiki.lint.semantic ----
export const wikiLintSemanticChannel = {
  name: 'wiki.lint.semantic',
  direction: 'invoke',
  input: z.object({
    wikiId: wikiIdSchema,
    provider: z.string().trim().min(1).max(128).optional(),
    model: z.string().trim().min(1).max(256).optional(),
  }),
  output: wikiSemanticLintResultSchema,
} as const;

// ---- wiki.lint.fix ----
export const wikiLintFixChannel = {
  name: 'wiki.lint.fix',
  direction: 'invoke',
  input: z.object({
    wikiId: wikiIdSchema,
    items: z.array(wikiLintFixItemSchema).min(1).max(200),
    provider: z.string().trim().min(1).max(128).optional(),
    model: z.string().trim().min(1).max(256).optional(),
  }),
  output: wikiLintFixResultSchema,
} as const;

// ---- wiki.maintenance.progress (push) ----
export const wikiMaintenanceProgressChannel = {
  name: 'wiki.maintenance.progress',
  direction: 'push',
  payload: wikiMaintenanceProgressSchema,
} as const;

export const wikiRecordedChangeItemSchema = z.object({
  wikiId: wikiIdSchema,
  wikiName: z.string().min(1).max(256),
  changeId: wikiSnapshotIdSchema,
  operation: wikiOperationKindSchema,
  summary: z.string().max(1024),
  filesChanged: z.number().int().nonnegative(),
  addedLines: z.number().int().nonnegative().optional(),
  removedLines: z.number().int().nonnegative().optional(),
  rawModified: z.boolean().optional(),
  schemaModified: z.boolean().optional(),
  tokenUsage: wikiTokenUsageSchema.optional(),
  createdAt: z.string().min(1).max(64),
});
export type WikiRecordedChangeItemT = z.infer<typeof wikiRecordedChangeItemSchema>;

export const wikiChangesRecordedSchema = z.object({
  sessionId: z.string().min(1).max(128),
  runId: z.string().min(1).max(128),
  changes: z.array(wikiRecordedChangeItemSchema).min(1).max(64),
});
export type WikiChangesRecordedT = z.infer<typeof wikiChangesRecordedSchema>;

// ---- wiki.changes.recorded (push) ----
export const wikiChangesRecordedChannel = {
  name: 'wiki.changes.recorded',
  direction: 'push',
  payload: wikiChangesRecordedSchema,
} as const;

export const wikiInvokeChannels = {
  [wikiListChannel.name]: wikiListChannel,
  [wikiCreateChannel.name]: wikiCreateChannel,
  [wikiRegisterExternalChannel.name]: wikiRegisterExternalChannel,
  [wikiUnregisterChannel.name]: wikiUnregisterChannel,
  [wikiPolicyUpdateChannel.name]: wikiPolicyUpdateChannel,
  [wikiOpenFolderChannel.name]: wikiOpenFolderChannel,
  [wikiMountsListChannel.name]: wikiMountsListChannel,
  [wikiMountsSetChannel.name]: wikiMountsSetChannel,
  [wikiPagesListChannel.name]: wikiPagesListChannel,
  [wikiPageReadChannel.name]: wikiPageReadChannel,
  [wikiResolveLinkChannel.name]: wikiResolveLinkChannel,
  [wikiLogReadChannel.name]: wikiLogReadChannel,
  [wikiSnapshotsListChannel.name]: wikiSnapshotsListChannel,
  [wikiSnapshotUndoChannel.name]: wikiSnapshotUndoChannel,
  [wikiSaveFromMessageChannel.name]: wikiSaveFromMessageChannel,
  [wikiPickFilesChannel.name]: wikiPickFilesChannel,
  [wikiIngestEstimateChannel.name]: wikiIngestEstimateChannel,
  [wikiIngestRunChannel.name]: wikiIngestRunChannel,
  [wikiIngestCancelChannel.name]: wikiIngestCancelChannel,
  [wikiSourceCheckUpdatesChannel.name]: wikiSourceCheckUpdatesChannel,
  [wikiLintDeterministicChannel.name]: wikiLintDeterministicChannel,
  [wikiLintSemanticChannel.name]: wikiLintSemanticChannel,
  [wikiLintFixChannel.name]: wikiLintFixChannel,
} as const;

export const wikiPushChannels = {
  [wikiMaintenanceProgressChannel.name]: wikiMaintenanceProgressChannel,
  [wikiChangesRecordedChannel.name]: wikiChangesRecordedChannel,
} as const;
