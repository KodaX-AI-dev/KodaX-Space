export const WIKI_TEMPLATE_IDS = ['general', 'project', 'research', 'dossier'] as const;

export type WikiTemplateId = (typeof WIKI_TEMPLATE_IDS)[number];

export type WikiOperationKind = 'ingest' | 'save' | 'lint' | 'organize' | 'undo' | 'migrate';

export interface WikiMountSpec {
  readonly wikiId: string;
  readonly rootDir: string;
  readonly readOnly?: boolean;
}

export interface WikiPolicy {
  readonly version: 1;
  readonly name: string;
  readonly description: string;
  readonly template: WikiTemplateId;
  readonly allowedProviders?: readonly string[];
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface WikiRawSourceEntry {
  readonly relPath: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly origin: string;
  readonly addedAt: string;
  readonly originMtimeMs?: number;
  readonly originBytes?: number;
  readonly originSha256?: string;
  readonly extractedPaths?: readonly string[];
  readonly legacySourceId?: string;
}

export interface WikiManifest {
  readonly version: 1;
  readonly sources: readonly WikiRawSourceEntry[];
}

export interface WikiReservedNameWarning {
  readonly relPath: string;
  readonly absolutePath: string;
  readonly message: string;
}

export interface WikiTemplateDefinition {
  readonly id: WikiTemplateId;
  readonly label: string;
  readonly summary: string;
  readonly schemaMarkdown: string;
}

export interface InitWikiOptions {
  readonly template: WikiTemplateId;
  readonly name: string;
  readonly description: string;
  readonly kodaxHome?: string;
}

export interface InitWikiResult {
  readonly rootDir: string;
  readonly policy: WikiPolicy;
  readonly createdFiles: readonly string[];
  readonly existingFiles: readonly string[];
  readonly reservedNameWarnings: readonly WikiReservedNameWarning[];
}

export interface RegisterRawSourceOptions {
  readonly origin: string;
  readonly extractedPaths?: readonly string[];
  readonly legacySourceId?: string;
}

export interface RawAddedChange {
  readonly relPath: string;
  readonly sha256: string;
  readonly bytes: number;
}

export interface RawModifiedChange {
  readonly relPath: string;
  readonly expectedSha256: string;
  readonly actualSha256: string;
  readonly bytes: number;
}

export interface RawDeletedChange {
  readonly relPath: string;
  readonly expectedSha256: string;
  readonly origin: string;
}

export interface RawOriginChanged {
  readonly relPath: string;
  readonly origin: string;
  readonly previousOriginSha256?: string;
  readonly currentOriginSha256: string;
  readonly bytes: number;
  readonly mtimeMs: number;
}

export interface ScanRawChangesOptions {
  readonly kodaxHome?: string;
}

export interface ScanRawChangesResult {
  readonly added: readonly RawAddedChange[];
  readonly modified: readonly RawModifiedChange[];
  readonly deleted: readonly RawDeletedChange[];
  readonly originChanged: readonly RawOriginChanged[];
  readonly reservedNameWarnings: readonly WikiReservedNameWarning[];
}

export interface WikiTokenUsage {
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly totalTokens?: number;
  readonly costUsd?: number;
}

export type WikiFileChangeStatus = 'added' | 'modified' | 'deleted';

export interface WikiFileChange {
  readonly relPath: string;
  readonly status: WikiFileChangeStatus;
  readonly addedLines: number;
  readonly removedLines: number;
}

export interface WikiSnapshotBaselineFile {
  readonly sha256: string;
  readonly bytes: number;
  readonly content: Buffer;
}

export interface WikiSnapshotHandle {
  readonly snapshotId: string;
  readonly rootDir: string;
  readonly startedAt: string;
  readonly baseline: ReadonlyMap<string, WikiSnapshotBaselineFile>;
  readonly baselineManifestRaw: string | null;
  readonly baselineRawPaths: readonly string[];
  readonly baselineExtractedPaths: readonly string[];
}

export interface FinishWikiSnapshotOptions {
  readonly kind: WikiOperationKind;
  readonly summary: string;
  readonly usage?: WikiTokenUsage;
  readonly sources?: readonly string[];
  readonly skipAutoRegisterRaw?: boolean;
}

export interface FinishWikiSnapshotResult {
  readonly snapshotId: string;
  readonly kind: WikiOperationKind;
  readonly summary: string;
  readonly createdAt: string;
  readonly changes: readonly WikiFileChange[];
  readonly rawModified: boolean;
  readonly schemaModified: boolean;
  readonly autoRegisteredRaw: readonly string[];
  readonly usage?: WikiTokenUsage;
}

export interface WikiSnapshotMeta {
  readonly version: 1;
  readonly snapshotId: string;
  readonly kind: WikiOperationKind;
  readonly summary: string;
  readonly createdAt: string;
  readonly changes: readonly WikiFileChange[];
  readonly rawModified: boolean;
  readonly schemaModified: boolean;
  readonly autoRegisteredRaw: readonly string[];
  readonly usage?: WikiTokenUsage;
  readonly sources?: readonly string[];
  readonly hasBaselineManifest: boolean;
  readonly manifestExistedInBaseline?: boolean;
  readonly addedRawPaths?: readonly string[];
  readonly addedExtractedPaths?: readonly string[];
  readonly undoneAt?: string;
}

export interface UndoWikiSnapshotResult {
  readonly snapshotId: string;
  readonly restoredFiles: readonly string[];
  readonly deletedFiles: readonly string[];
  readonly undoneAt: string;
}

export type WikiLintIssueCode =
  | 'broken_link'
  | 'frontier_redlink'
  | 'path_link'
  | 'orphan_page'
  | 'index_drift'
  | 'index_oversized'
  | 'raw_integrity'
  | 'reserved_name';

export type WikiLintSeverity = 'error' | 'warning' | 'info';

export type WikiLintDetail =
  | 'not_indexed'
  | 'indexed_missing'
  | 'raw_missing'
  | 'raw_modified'
  | 'raw_untracked'
  | 'extracted_missing';

export interface WikiLintIssue {
  readonly code: WikiLintIssueCode;
  readonly severity: WikiLintSeverity;
  readonly relPath: string;
  readonly message: string;
  readonly target?: string;
  readonly detail?: WikiLintDetail;
}

export interface LintWikiOptions {
  readonly kodaxHome?: string;
  readonly indexTokenLimit?: number;
}

export interface LintWikiResult {
  readonly rootDir: string;
  readonly pageCount: number;
  readonly indexEstimatedTokens: number;
  readonly issues: readonly WikiLintIssue[];
}

export interface PrepareWikiSessionMountsOptions {
  readonly activeProvider?: string;
  readonly workspaceRoot?: string;
  readonly kodaxHome?: string;
  readonly protectRawInMaintenance?: boolean;
}

export interface PreparedWikiMount {
  readonly wikiId: string;
  readonly rootDir: string;
  readonly name: string;
  readonly description: string;
  readonly template: WikiTemplateId;
  readonly readOnly: boolean;
  readonly degradedToReadOnly: boolean;
  readonly indexPath: string;
  readonly schemaPath: string;
  readonly extractedDir: string;
}

export type WikiMountSkipReason =
  | 'missing_root'
  | 'duplicate_root'
  | 'provider_not_allowed'
  | 'workspace_conflict'
  | 'mount_overlap_conflict'
  | 'read_only_limit_exceeded';

export interface SkippedWikiMount {
  readonly wikiId: string;
  readonly rootDir: string;
  readonly reason: WikiMountSkipReason;
  readonly message: string;
}

export type WikiMountWarningCode =
  | 'missing_policy'
  | 'duplicate_root'
  | 'writable_limit_degraded'
  | 'read_only_limit_exceeded'
  | 'workspace_conflict'
  | 'mount_overlap_conflict'
  | 'reserved_name';

export interface WikiMountWarning {
  readonly wikiId?: string;
  readonly rootDir: string;
  readonly code: WikiMountWarningCode;
  readonly message: string;
}

export interface PreparedWikiSessionMounts {
  readonly writableRoots: readonly string[];
  readonly readOnlyRoots: readonly string[];
  readonly promptSection: string;
  readonly activeMounts: readonly PreparedWikiMount[];
  readonly skipped: readonly SkippedWikiMount[];
  readonly warnings: readonly WikiMountWarning[];
}

export interface WikiPageEntry {
  readonly relPath: string;
  readonly title: string;
  readonly sizeBytes: number;
  readonly updatedAt: string;
  readonly group: string;
}

export interface ReadWikiPageOptions {
  readonly maxBytes?: number;
}

export interface WikiPageContent {
  readonly relPath: string;
  readonly title: string;
  readonly content: string;
  readonly sizeBytes: number;
  readonly updatedAt: string;
}

export interface ReadWikiLogOptions {
  readonly limit?: number;
  readonly maxBytes?: number;
}

export interface WikiLogContent {
  readonly exists: boolean;
  readonly content: string;
  readonly totalBytes: number;
  readonly truncated: boolean;
  readonly entryCount: number;
  readonly updatedAt?: string;
}

export interface WikiLinkCandidate {
  readonly wikiId: string;
  readonly rootDir: string;
}

export type WikiLinkResolution =
  | {
      readonly resolved: true;
      readonly wikiId: string;
      readonly relPath: string;
      readonly heading?: string;
    }
  | {
      readonly resolved: false;
      readonly target: string;
    };
