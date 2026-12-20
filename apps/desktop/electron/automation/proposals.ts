// Pending in-chat automation proposals with credential boundary enforcement and TOCTOU hashing (F097-T6).

import { createHash, randomUUID } from 'node:crypto';
import {
  automationCreateChannel,
  classifyTargetUrl,
  isLocalOrLanUrl,
  type AutomationDefinitionT,
  type AutomationProposalActionT,
  type AutomationProposalDraftT,
  type AutomationProposalT,
  type AutomationSurfaceT,
  type AutomationTriggerT,
} from '@kodax-space/space-ipc-schema';
import { validateProjectRoot } from '../ipc/validate.js';
import type {
  AutomationCreateInput,
  AutomationSetEnabledInput,
  AutomationUpdateInput,
} from './controller.js';
import { previewNextRuns, summarizeTriggers } from './time.js';

export const AUTOMATION_CREDENTIAL_BOUNDARY_CODE = 'E_NOAI_CREDENTIAL_BOUNDARY' as const;

const DEFAULT_TTL_MS = 15 * 60 * 1000;
const MAX_PENDING_PROPOSALS = 8;
const MAX_SUMMARY_CHARS = 280;

const FORBIDDEN_CREDENTIAL_KEYS: ReadonlySet<string> = new Set([
  'credentialref',
  'allowedhosts',
  'credentialid',
  'credentialbindings',
  'authorization',
  'apikey',
  'api_key',
  'token',
  'password',
  'passwd',
  'secret',
  'cookie',
  'cookies',
  'headers',
  'auth',
]);

export class AutomationCredentialBoundaryError extends Error {
  readonly code = AUTOMATION_CREDENTIAL_BOUNDARY_CODE;
  constructor(fieldPath: string) {
    super(
      `${AUTOMATION_CREDENTIAL_BOUNDARY_CODE}: credential or auth field "${fieldPath}" is forbidden in AI automation proposals.`,
    );
    this.name = 'AutomationCredentialBoundaryError';
  }
}

export class AutomationProposalError extends Error {
  readonly code = 'AUTOMATION_PROPOSAL_ERROR';
  constructor(message: string) {
    super(message);
    this.name = 'AutomationProposalError';
  }
}

export interface AutomationProposalController {
  get(id: string): Promise<AutomationDefinitionT | null>;
  create(input: AutomationCreateInput): Promise<AutomationDefinitionT>;
  update(input: AutomationUpdateInput): Promise<AutomationDefinitionT>;
  setEnabled(input: AutomationSetEnabledInput): Promise<AutomationDefinitionT>;
}

export interface AutomationProposalServiceOptions {
  readonly controller: AutomationProposalController;
  readonly ttlMs?: number;
  readonly now?: () => number;
  readonly generateId?: () => string;
  readonly onChange?: (proposals: readonly AutomationProposalT[]) => void;
}

export interface ProposeAutomationInput {
  readonly sessionId: string;
  readonly surface: AutomationSurfaceT;
  readonly projectRoot: string;
  readonly rawInput: Record<string, unknown>;
}

export interface ApplyAutomationProposalInput {
  readonly proposalId: string;
  readonly proposalHash: string;
}

interface StoredAutomationProposal {
  readonly proposal: AutomationProposalT;
  readonly timer: ReturnType<typeof setTimeout>;
}

interface ProposalHashPayload {
  readonly action: AutomationProposalActionT;
  readonly targetDefinitionId?: string;
  readonly expectedRevisionId?: string;
  readonly surface: AutomationSurfaceT;
  readonly projectRoot: string;
  readonly draft: AutomationProposalDraftT;
}

function scanForCredentialFields(value: unknown, trail: string, seen: WeakSet<object>): void {
  if (typeof value !== 'object' || value === null) return;
  if (seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      scanForCredentialFields(value[i], `${trail}[${i}]`, seen);
    }
    return;
  }
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    const normalized = key.trim().toLowerCase();
    const fieldPath = trail ? `${trail}.${key}` : key;
    if (FORBIDDEN_CREDENTIAL_KEYS.has(normalized)) {
      throw new AutomationCredentialBoundaryError(fieldPath);
    }
    scanForCredentialFields(nested, fieldPath, seen);
  }
}

/** Recursively rejects any credential/auth/header fields in an AI automation proposal. */
export function assertNoCredentialFieldsInProposal(input: unknown): void {
  scanForCredentialFields(input, '', new WeakSet<object>());
}

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalizeValue);
  if (typeof value !== 'object' || value === null) return value;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    const entry = (value as Record<string, unknown>)[key];
    if (entry !== undefined) {
      sorted[key] = canonicalizeValue(entry);
    }
  }
  return sorted;
}

export function computeAutomationProposalHash(payload: ProposalHashPayload): string {
  return createHash('sha256')
    .update(JSON.stringify(canonicalizeValue(payload)))
    .digest('hex');
}

function normalizeTriggerInputs(rawTriggers: unknown): unknown {
  if (!Array.isArray(rawTriggers)) return rawTriggers;
  return rawTriggers.map((item, idx) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return item;
    const record = item as Record<string, unknown>;
    if (typeof record.id === 'string' && record.id.trim().length > 0) return record;
    return { ...record, id: `t-${idx + 1}` };
  });
}

function inspectTriggerUrls(triggers: readonly AutomationTriggerT[]): string[] {
  const localOrLan: string[] = [];
  const seen = new Set<string>();
  for (const trigger of triggers) {
    if (trigger.kind !== 'feed' && trigger.kind !== 'data_watch') continue;
    const urlClass = classifyTargetUrl(trigger.url);
    if (urlClass === 'tier0' || urlClass === 'invalid') {
      throw new AutomationProposalError(
        `Tier 0 or invalid target URL is permanently blocked in automation proposals: ${trigger.url}`,
      );
    }
    if (isLocalOrLanUrl(trigger.url) && !seen.has(trigger.url)) {
      seen.add(trigger.url);
      localOrLan.push(trigger.url);
    }
  }
  return localOrLan;
}

function formatZodIssues(issues: readonly { readonly path: readonly (string | number)[]; readonly message: string }[]): string {
  return issues
    .map((issue) => `${issue.path.length > 0 ? issue.path.join('.') : 'proposal'}: ${issue.message}`)
    .join('; ');
}

function buildCandidateInput(
  raw: Record<string, unknown>,
  defaults: {
    readonly surface: AutomationSurfaceT;
    readonly projectRoot: string;
    readonly existing?: AutomationDefinitionT;
  },
): Record<string, unknown> {
  const base = defaults.existing;
  return {
    name: raw.name ?? base?.name,
    prompt: raw.prompt ?? base?.prompt,
    projectRoot: raw.projectRoot ?? base?.projectRoot ?? defaults.projectRoot,
    surface: raw.surface ?? base?.surface ?? defaults.surface,
    enabled: raw.enabled ?? base?.enabled ?? true,
    sessionMode: raw.sessionMode ?? base?.sessionMode ?? 'isolated',
    continuityRuns: raw.continuityRuns ?? base?.continuityRuns ?? 3,
    toolProfile: raw.toolProfile ?? base?.toolProfile ?? 'monitor_readonly',
    permissionMode: raw.permissionMode ?? base?.permissionMode ?? 'accept-edits',
    missedRun: raw.missedRun ?? base?.missedRun ?? 'skip',
    overlap: raw.overlap ?? base?.overlap ?? 'skip',
    ...(raw.budget !== undefined
      ? { budget: raw.budget }
      : base?.budget !== undefined
        ? { budget: base.budget }
        : {}),
    triggers:
      raw.triggers !== undefined ? normalizeTriggerInputs(raw.triggers) : (base?.triggers ?? []),
  };
}

export class AutomationProposalService {
  private readonly controller: AutomationProposalController;
  private readonly ttlMs: number;
  private readonly now: () => number;
  private readonly generateId: () => string;
  private readonly onChange?: (proposals: readonly AutomationProposalT[]) => void;
  private readonly pending = new Map<string, StoredAutomationProposal>();

  constructor(options: AutomationProposalServiceOptions) {
    this.controller = options.controller;
    this.ttlMs = Math.max(1_000, options.ttlMs ?? DEFAULT_TTL_MS);
    this.now = options.now ?? Date.now;
    this.generateId = options.generateId ?? (() => randomUUID());
    this.onChange = options.onChange;
  }

  list(): AutomationProposalT[] {
    this.evictExpired();
    return [...this.pending.values()]
      .map((entry) => entry.proposal)
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  async propose(input: ProposeAutomationInput): Promise<AutomationProposalT> {
    this.evictExpired();
    assertNoCredentialFieldsInProposal(input.rawInput);

    const action = this.parseAction(input.rawInput.action);
    const existing = await this.resolveExistingForUpdate(action, input.rawInput.targetDefinitionId);
    const candidate = buildCandidateInput(input.rawInput, {
      surface: input.surface,
      projectRoot: input.projectRoot,
      existing,
    });
    const parsed = automationCreateChannel.input.safeParse(candidate);
    if (!parsed.success) {
      throw new AutomationProposalError(
        `Invalid automation proposal: ${formatZodIssues(parsed.error.issues)}`,
      );
    }

    const validatedRoot = this.validateRoot(parsed.data.projectRoot);
    const localOrLanUrls = inspectTriggerUrls(parsed.data.triggers);
    const draft: AutomationProposalDraftT = {
      name: parsed.data.name,
      prompt: parsed.data.prompt,
      triggers: parsed.data.triggers,
      sessionMode: parsed.data.sessionMode,
      continuityRuns: parsed.data.continuityRuns,
      toolProfile: parsed.data.toolProfile,
      permissionMode: parsed.data.permissionMode,
      missedRun: parsed.data.missedRun,
      overlap: parsed.data.overlap,
      enabled: parsed.data.enabled,
      ...(parsed.data.budget ? { budget: parsed.data.budget } : {}),
    };

    const createdAt = this.now();
    const proposal = this.buildProposalRecord({
      action,
      existing,
      sessionId: input.sessionId,
      surface: parsed.data.surface,
      projectRoot: validatedRoot,
      rawSummary: input.rawInput.summary,
      draft,
      localOrLanUrls,
      createdAt,
    });
    this.stageProposal(proposal);
    return proposal;
  }

  async apply(input: ApplyAutomationProposalInput): Promise<{ readonly definition: AutomationDefinitionT }> {
    this.evictExpired();
    const entry = this.pending.get(input.proposalId);
    if (!entry) {
      throw new AutomationProposalError('Automation proposal has expired or was already handled.');
    }
    const { proposal } = entry;
    const expectedHash = computeAutomationProposalHash({
      action: proposal.action,
      ...(proposal.targetDefinitionId ? { targetDefinitionId: proposal.targetDefinitionId } : {}),
      ...(proposal.expectedRevisionId ? { expectedRevisionId: proposal.expectedRevisionId } : {}),
      surface: proposal.surface,
      projectRoot: proposal.projectRoot,
      draft: proposal.draft,
    });
    if (proposal.proposalHash !== input.proposalHash || expectedHash !== input.proposalHash) {
      throw new AutomationProposalError(
        'Automation proposal hash mismatch; please review the updated proposal.',
      );
    }

    const definition = await this.commitProposal(proposal);
    this.removeEntry(input.proposalId, true);
    return { definition };
  }

  dismiss(proposalId: string): boolean {
    return this.removeEntry(proposalId, true);
  }

  dispose(): void {
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
    }
    this.pending.clear();
  }

  private parseAction(rawAction: unknown): AutomationProposalActionT {
    if (rawAction === undefined || rawAction === 'create') return 'create';
    if (rawAction === 'update') return 'update';
    throw new AutomationProposalError('Proposal action must be "create" or "update".');
  }

  private async resolveExistingForUpdate(
    action: AutomationProposalActionT,
    rawTargetId: unknown,
  ): Promise<AutomationDefinitionT | undefined> {
    if (action !== 'update') return undefined;
    if (typeof rawTargetId !== 'string' || !rawTargetId.trim()) {
      throw new AutomationProposalError('Update proposal requires targetDefinitionId.');
    }
    const existing = await this.controller.get(rawTargetId.trim());
    if (!existing) {
      throw new AutomationProposalError(`Target automation not found: ${rawTargetId.trim()}`);
    }
    return existing;
  }

  private validateRoot(projectRoot: string): string {
    try {
      return validateProjectRoot(projectRoot);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new AutomationProposalError(`Invalid projectRoot: ${detail}`);
    }
  }

  private buildProposalRecord(params: {
    readonly action: AutomationProposalActionT;
    readonly existing?: AutomationDefinitionT;
    readonly sessionId: string;
    readonly surface: AutomationSurfaceT;
    readonly projectRoot: string;
    readonly rawSummary: unknown;
    readonly draft: AutomationProposalDraftT;
    readonly localOrLanUrls: string[];
    readonly createdAt: number;
  }): AutomationProposalT {
    const targetDefinitionId = params.existing?.id;
    const expectedRevisionId = params.existing?.revisionId;
    const proposalHash = computeAutomationProposalHash({
      action: params.action,
      ...(targetDefinitionId ? { targetDefinitionId } : {}),
      ...(expectedRevisionId ? { expectedRevisionId } : {}),
      surface: params.surface,
      projectRoot: params.projectRoot,
      draft: params.draft,
    });
    const trimmedSummary =
      typeof params.rawSummary === 'string'
        ? params.rawSummary.trim().slice(0, MAX_SUMMARY_CHARS)
        : '';
    return {
      proposalId: this.generateId(),
      proposalHash,
      action: params.action,
      ...(targetDefinitionId ? { targetDefinitionId } : {}),
      ...(expectedRevisionId ? { expectedRevisionId } : {}),
      sessionId: params.sessionId,
      surface: params.surface,
      projectRoot: params.projectRoot,
      ...(trimmedSummary ? { summary: trimmedSummary } : {}),
      draft: params.draft,
      nextRuns: previewNextRuns(params.draft.triggers, params.createdAt, 3, targetDefinitionId),
      triggerSummary: summarizeTriggers(params.draft.triggers),
      localOrLanUrls: params.localOrLanUrls,
      createdAt: params.createdAt,
      expiresAt: params.createdAt + this.ttlMs,
    };
  }

  private stageProposal(proposal: AutomationProposalT): void {
    const dedupeKey = proposal.targetDefinitionId ?? proposal.draft.name.toLowerCase();
    for (const [existingId, entry] of this.pending.entries()) {
      const existingKey =
        entry.proposal.targetDefinitionId ?? entry.proposal.draft.name.toLowerCase();
      if (
        entry.proposal.sessionId === proposal.sessionId &&
        entry.proposal.action === proposal.action &&
        existingKey === dedupeKey
      ) {
        this.removeEntry(existingId, false);
      }
    }

    while (this.pending.size >= MAX_PENDING_PROPOSALS) {
      const oldest = [...this.pending.values()].sort(
        (a, b) => a.proposal.createdAt - b.proposal.createdAt,
      )[0];
      if (!oldest) break;
      this.removeEntry(oldest.proposal.proposalId, false);
    }

    const timer = setTimeout(() => {
      this.removeEntry(proposal.proposalId, true);
    }, this.ttlMs);
    timer.unref?.();

    this.pending.set(proposal.proposalId, { proposal, timer });
    this.emitChanged();
  }

  private async commitProposal(proposal: AutomationProposalT): Promise<AutomationDefinitionT> {
    const { draft } = proposal;
    if (proposal.action === 'create') {
      return this.controller.create({
        name: draft.name,
        prompt: draft.prompt,
        projectRoot: proposal.projectRoot,
        surface: proposal.surface,
        enabled: draft.enabled,
        sessionMode: draft.sessionMode,
        continuityRuns: draft.continuityRuns,
        toolProfile: draft.toolProfile,
        permissionMode: draft.permissionMode,
        missedRun: draft.missedRun,
        overlap: draft.overlap,
        triggers: draft.triggers,
        ...(draft.budget ? { budget: draft.budget } : {}),
      });
    }
    if (!proposal.targetDefinitionId || !proposal.expectedRevisionId) {
      throw new AutomationProposalError('Update proposal is missing target revision metadata.');
    }
    let updated = await this.controller.update({
      id: proposal.targetDefinitionId,
      expectedRevisionId: proposal.expectedRevisionId,
      name: draft.name,
      prompt: draft.prompt,
      projectRoot: proposal.projectRoot,
      surface: proposal.surface,
      sessionMode: draft.sessionMode,
      continuityRuns: draft.continuityRuns,
      toolProfile: draft.toolProfile,
      permissionMode: draft.permissionMode,
      missedRun: draft.missedRun,
      overlap: draft.overlap,
      triggers: draft.triggers,
      ...(draft.budget ? { budget: draft.budget } : {}),
    });
    if (updated.enabled !== draft.enabled) {
      updated = await this.controller.setEnabled({
        id: updated.id,
        enabled: draft.enabled,
        expectedRevisionId: updated.revisionId,
      });
    }
    return updated;
  }

  private evictExpired(): void {
    const now = this.now();
    let changed = false;
    for (const [id, entry] of this.pending.entries()) {
      if (entry.proposal.expiresAt <= now) {
        clearTimeout(entry.timer);
        this.pending.delete(id);
        changed = true;
      }
    }
    if (changed) this.emitChanged();
  }

  private removeEntry(proposalId: string, notify: boolean): boolean {
    const entry = this.pending.get(proposalId);
    if (!entry) return false;
    clearTimeout(entry.timer);
    this.pending.delete(proposalId);
    if (notify) this.emitChanged();
    return true;
  }

  private emitChanged(): void {
    this.onChange?.(this.list());
  }
}
