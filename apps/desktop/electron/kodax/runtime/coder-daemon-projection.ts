import type { HostDocumentView } from '@kodax-ai/kodax/client';
import {
  spaceRuntimeProfileProjectionSchema,
  spaceRuntimeRunPhaseSchema,
  type SpaceRuntimeCapabilityT,
  type SpaceRuntimeIntegrationHealthT,
  type SpaceRuntimeInteractionT,
  type SpaceRuntimeProfileProjectionT,
  type SpaceRuntimeRunProjectionT,
} from '@kodax-space/space-ipc-schema';
import { assessRisk } from '../../permission/risk.js';
import {
  sanitizeForDisplay,
  sanitizeInputForDisplay,
  sanitizeMultilineForDisplay,
} from '../../permission/sanitize.js';
import type { HostIntegrationHealth } from './host-catalog.js';

export type HostDocument = HostDocumentView<'local'>;
export type HostDocumentSession = HostDocument['sessions'][number];
export type HostDocumentRun = HostDocument['runs'][number];
export type HostInteraction = HostDocument['interactions'][number];

const MAX_REASON = 512;
const MAX_PERMISSION_INPUT_PREVIEW = 8_192;
const MAX_PROFILE_SESSIONS = 500;
const RUN_PHASES: ReadonlySet<string> = new Set(spaceRuntimeRunPhaseSchema.options);
const ACTIVE_PHASES: ReadonlySet<string> = new Set([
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
const TERMINAL_PHASES: ReadonlySet<string> = new Set([
  'completed',
  'failed',
  'cancelled',
  'interrupted',
]);
const READ_OPERATIONS = new Set([
  'read',
  'read_file',
  'read_pdf',
  'grep',
  'glob',
  'list',
  'ls',
  'search',
  'view',
  'web_search',
  'tool_search',
  'mcp_search',
  'mcp_describe',
  'artifact_open',
  'artifact_capture',
]);
const WRITE_OPERATIONS = new Set(['write', 'edit', 'patch', 'multi_edit', 'apply_diff']);
const EXECUTE_OPERATIONS = new Set([
  'bash',
  'shell',
  'exec',
  'script_exec',
  'background_shells',
  'schedule',
  'skill_dynamic_context',
]);
const NETWORK_OPERATIONS = new Set(['fetch', 'http', 'curl', 'network', 'web_fetch']);

function record(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}

/**
 * Runtime summaries from older Sessions may expose only the persisted Space
 * tag. Treat every available ownership marker as authoritative so a legacy
 * Partner Session is never projected onto the Coder surface.
 */
export function isPartnerRuntimeSessionIdentity(value: unknown): boolean {
  const session = record(value);
  const runtimeInfo = record(session?.runtimeInfo);
  return (
    session?.tag === 'partner' ||
    session?.surface === 'partner' ||
    session?.profileId === 'kodax-space.partner' ||
    runtimeInfo?.surface === 'partner'
  );
}

/**
 * `observeHost()` bounds its recent Session summaries independently from its Run list. An
 * out-of-page Run has no surface identity, so include it only after main has independently verified
 * the persisted Session. Unknown identities fail closed at the Coder/Partner boundary.
 */
export function runtimeSessionIds(
  document: Pick<HostDocument, 'sessions' | 'runs'>,
  verifiedOutOfPageSessionIds: ReadonlySet<string> = new Set(),
): ReadonlySet<string> {
  const sessionById = new Map(document.sessions.map((session) => [session.id, session]));
  const sessionIds = new Set(document.sessions.map((session) => session.id));
  for (const run of document.runs) {
    if (run.phase !== 'queued' && !ACTIVE_PHASES.has(run.phase)) continue;
    const knownSession = sessionById.get(run.sessionId);
    if (knownSession === undefined && !verifiedOutOfPageSessionIds.has(run.sessionId)) continue;
    sessionIds.add(run.sessionId);
  }
  return sessionIds;
}

function text(value: unknown, max = MAX_REASON): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value.slice(0, max) : undefined;
}

function timestamp(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return Math.trunc(value);
  if (typeof value !== 'string') return fallback;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function normalizePhase(phase: string): SpaceRuntimeRunProjectionT['phase'] {
  return RUN_PHASES.has(phase) ? (phase as SpaceRuntimeRunProjectionT['phase']) : 'unknown';
}

function genericTerminalReason(
  status: 'completed' | 'failed' | 'cancelled' | 'interrupted',
): string | undefined {
  switch (status) {
    case 'failed':
      return 'Runtime run failed';
    case 'cancelled':
      return 'cancelled';
    case 'interrupted':
      return 'Runtime run interrupted';
    default:
      return undefined;
  }
}

function runsForSession(
  runs: readonly HostDocumentRun[],
  session: HostDocumentSession | undefined,
  sessionId: string,
): {
  activeRun?: SpaceRuntimeRunProjectionT;
  queuedRuns: SpaceRuntimeRunProjectionT[];
  lastTerminalRun?: SpaceRuntimeRunProjectionT;
} {
  const own = runs.filter((run) => run.sessionId === sessionId);
  const active = own.find((run) => ACTIVE_PHASES.has(run.phase));
  const queued = own.filter((run) => run.phase === 'queued');
  const lastRun = session?.lastRun;
  const lastTerminalRun: SpaceRuntimeRunProjectionT | undefined =
    lastRun !== undefined && TERMINAL_PHASES.has(lastRun.status)
      ? {
          runId: lastRun.id,
          sessionId,
          phase: lastRun.status as 'completed' | 'failed' | 'cancelled' | 'interrupted',
          ...(lastRun.endedAt !== undefined ? { completedAt: timestamp(lastRun.endedAt) } : {}),
          ...(genericTerminalReason(
            lastRun.status as 'completed' | 'failed' | 'cancelled' | 'interrupted',
          ) !== undefined
            ? {
                terminalReason: genericTerminalReason(
                  lastRun.status as 'completed' | 'failed' | 'cancelled' | 'interrupted',
                ),
              }
            : {}),
        }
      : undefined;
  return {
    ...(active !== undefined
      ? {
          activeRun: {
            runId: active.id,
            sessionId,
            phase: normalizePhase(active.phase),
          },
        }
      : {}),
    queuedRuns: queued.map((run, index) => ({
      runId: run.id,
      sessionId,
      phase: 'queued' as const,
      queuePosition: index + 1,
    })),
    ...(lastTerminalRun !== undefined ? { lastTerminalRun } : {}),
  };
}

const RECOVERABLE_PERMISSION_INPUT_FIELDS = new Set([
  'command',
  'description',
  'path',
  'cwd',
  'url',
]);

function skipWhitespace(source: string, from: number): number {
  let index = from;
  while (index < source.length && /\s/.test(source[index] ?? '')) index += 1;
  return index;
}

function jsonStringEnd(source: string, from: number): number | undefined {
  if (source[from] !== '"') return undefined;
  let escaped = false;
  for (let index = from + 1; index < source.length; index += 1) {
    const character = source[index];
    if (escaped) {
      escaped = false;
    } else if (character === '\\') {
      escaped = true;
    } else if (character === '"') {
      return index + 1;
    }
  }
  return undefined;
}

function jsonValueEnd(source: string, from: number): number | undefined {
  const start = skipWhitespace(source, from);
  if (source[start] === '"') return jsonStringEnd(source, start);
  if (source[start] === '{' || source[start] === '[') {
    const stack = [source[start] === '{' ? '}' : ']'];
    let stringStart: number | undefined;
    for (let index = start + 1; index < source.length; index += 1) {
      if (stringStart !== undefined) {
        const end = jsonStringEnd(source, stringStart);
        if (end === undefined) return undefined;
        index = end - 1;
        stringStart = undefined;
        continue;
      }
      const character = source[index];
      if (character === '"') stringStart = index;
      else if (character === '{') stack.push('}');
      else if (character === '[') stack.push(']');
      else if (character === stack.at(-1)) {
        stack.pop();
        if (stack.length === 0) return index + 1;
      }
    }
    return undefined;
  }
  for (let index = start; index < source.length; index += 1) {
    if (source[index] === ',' || source[index] === '}') return index;
  }
  return undefined;
}

function permissionPreviewSizeLabel(length: number): string {
  return length >= 1024 ? `${(length / 1024).toFixed(1)} KB` : `${length} chars`;
}

function recoverPermissionInputPrefix(inputPreview: string): Record<string, unknown> | undefined {
  let index = skipWhitespace(inputPreview, 0);
  if (inputPreview[index] !== '{') return undefined;
  index += 1;
  const recovered: Record<string, unknown> = {};

  while (index < inputPreview.length) {
    index = skipWhitespace(inputPreview, index);
    if (inputPreview[index] === ',') {
      index = skipWhitespace(inputPreview, index + 1);
    }
    if (inputPreview[index] === '}') break;
    const keyEnd = jsonStringEnd(inputPreview, index);
    if (keyEnd === undefined) break;
    let key: unknown;
    try {
      key = JSON.parse(inputPreview.slice(index, keyEnd)) as unknown;
    } catch {
      break;
    }
    index = skipWhitespace(inputPreview, keyEnd);
    if (inputPreview[index] !== ':') break;
    const valueStart = skipWhitespace(inputPreview, index + 1);
    const valueEnd = jsonValueEnd(inputPreview, valueStart);
    if (valueEnd === undefined) break;
    if (typeof key === 'string' && RECOVERABLE_PERMISSION_INPUT_FIELDS.has(key)) {
      try {
        const value = JSON.parse(inputPreview.slice(valueStart, valueEnd)) as unknown;
        if (typeof value === 'string') recovered[key] = value;
      } catch {
        break;
      }
    }
    index = skipWhitespace(inputPreview, valueEnd);
    if (inputPreview[index] === '}') break;
    if (inputPreview[index] !== ',') break;
  }

  if (Object.keys(recovered).length === 0) return undefined;
  return {
    ...recovered,
    _inputPreview: `[PARTIAL: recovered display fields from truncated permission input preview (${permissionPreviewSizeLabel(inputPreview.length)})]`,
    __truncated: true,
  };
}

function parsePermissionInput(inputPreview: unknown): Record<string, unknown> | undefined {
  if (typeof inputPreview !== 'string' || inputPreview.length === 0) return undefined;
  if (inputPreview.length > MAX_PERMISSION_INPUT_PREVIEW) {
    return {
      _inputPreview: `[OMITTED: oversized permission input preview (${permissionPreviewSizeLabel(inputPreview.length)})]`,
      __truncated: true,
    };
  }
  try {
    const parsed = JSON.parse(inputPreview) as unknown;
    const input = record(parsed);
    if (!input) {
      return {
        _inputPreview: '[OMITTED: non-object permission input preview]',
        __truncated: true,
      };
    }
    return { ...input };
  } catch {
    return (
      recoverPermissionInputPrefix(inputPreview) ?? {
        _inputPreview: '[OMITTED: invalid permission input preview]',
        __truncated: true,
      }
    );
  }
}

function permissionOperation(
  toolName: string,
): 'read' | 'write' | 'execute' | 'network' | 'unknown' {
  const normalized = toolName.toLowerCase();
  if (READ_OPERATIONS.has(normalized)) return 'read';
  if (WRITE_OPERATIONS.has(normalized)) return 'write';
  if (EXECUTE_OPERATIONS.has(normalized)) return 'execute';
  if (NETWORK_OPERATIONS.has(normalized)) return 'network';
  return 'unknown';
}

const PERMISSION_RISKS = new Set(['low', 'medium', 'high', 'danger'] as const);
type PermissionRisk = 'low' | 'medium' | 'high' | 'danger';

function permissionInteraction(
  interaction: Extract<HostInteraction, { readonly kind: 'permission' }>,
  fallbackExecutionCwd?: string,
): SpaceRuntimeInteractionT {
  const request = interaction.request;
  const rawInput = parsePermissionInput(request.inputPreview);
  const safeInput = sanitizeInputForDisplay(rawInput);
  const safeToolName = sanitizeForDisplay(request.toolName, 128) || '(unnamed)';
  const assessment = assessRisk(request.toolName, rawInput);
  const description =
    typeof safeInput?.description === 'string' ? safeInput.description : undefined;
  // The Runtime explains a call only the user may approve (KodaX state, a command nobody can
  // undo) itself. An extension's reason for a dangerous command is listed with the extension.
  const runtimeReason = text(request.reason, 512);
  const reasonSource =
    assessment.dangerous && (runtimeReason === undefined || request.extensionAsks?.length)
      ? assessment.reason
      : (runtimeReason ?? description ?? assessment.reason);
  const reason =
    sanitizeForDisplay(reasonSource, 512) || `Permission requested for ${safeToolName}`;
  const executionCwd = sanitizeForDisplay(
    text(request.executionCwd, 4_096) ?? fallbackExecutionCwd ?? '',
    4_096,
  );
  const persistentGrantSuggestion = request.grantSuggestions?.find(
    (suggestion) => suggestion.kind === 'persistent',
  );
  const persistentGrantLabel = persistentGrantSuggestion
    ? sanitizeForDisplay(persistentGrantSuggestion.label, 512)
    : '';
  const diff = request.diff && {
    added: request.diff.added,
    removed: request.diff.removed,
    unified: sanitizeMultilineForDisplay(request.diff.unified, 64 * 1024),
    ...(request.diff.truncated ? { truncated: true as const } : {}),
  };
  const extensionAsks = (request.extensionAsks ?? []).slice(0, 16).map((ask) => ({
    extension: sanitizeForDisplay(ask.extension, 128) || '(unnamed extension)',
    reason: sanitizeForDisplay(ask.reason, 512),
  }));
  const requestedRisk =
    request.risk !== undefined && PERMISSION_RISKS.has(request.risk as PermissionRisk)
      ? (request.risk as PermissionRisk)
      : undefined;
  return {
    source: 'coder-runtime',
    kind: 'permission',
    ...(interaction.runId ? { runId: interaction.runId } : {}),
    createdAt: timestamp(interaction.createdAt),
    state: 'pending',
    request: {
      reqId: interaction.id,
      sessionId: interaction.sessionId,
      risk: assessment.dangerous ? 'danger' : (requestedRisk ?? assessment.risk),
      reason,
      ...(request.plan !== undefined ? { plan: request.plan } : {}),
      ...(extensionAsks.length ? { extensionAsks } : {}),
      toolCall: {
        toolId: request.toolCallId ?? interaction.id,
        toolName: safeToolName,
        operation: permissionOperation(request.toolName),
        ...(executionCwd ? { executionCwd } : {}),
        ...(safeInput ? { input: safeInput } : {}),
      },
      ...(diff ? { diff } : {}),
      ...(!assessment.dangerous && request.plan === undefined && persistentGrantLabel
        ? {
            allowAlwaysScope: {
              kind: 'runtime_persistent' as const,
              label: persistentGrantLabel,
            },
          }
        : {}),
    },
  };
}

function normalizeQuestionOption(value: unknown): {
  label: string;
  value: string;
  description?: string;
} | null {
  const item = record(value);
  if (!item) return null;
  const label = text(item.label, 160);
  const optionValue = text(item.value, 512);
  if (!label || !optionValue) return null;
  const description = text(item.description, 512);
  return { label, value: optionValue, ...(description ? { description } : {}) };
}

function normalizeMultiQuestion(value: unknown) {
  const item = record(value);
  const question = text(item?.question, 2_048);
  const normalizedOptions = Array.isArray(item?.options)
    ? item.options
        .map(normalizeQuestionOption)
        .filter((option) => option !== null)
        .slice(0, 20)
    : [];
  if (!question || normalizedOptions.length === 0) return null;
  const minSelections = Number.isInteger(item?.minSelections)
    ? Math.max(0, Math.min(20, Number(item?.minSelections)))
    : undefined;
  const maxSelections = Number.isInteger(item?.maxSelections)
    ? Math.max(0, Math.min(20, Number(item?.maxSelections)))
    : undefined;
  if (minSelections !== undefined && maxSelections !== undefined && minSelections > maxSelections) {
    return null;
  }
  const header = text(item?.header, 96);
  return {
    question,
    options: normalizedOptions,
    ...(header ? { header } : {}),
    ...(typeof item?.multiSelect === 'boolean' ? { multiSelect: item.multiSelect } : {}),
    ...(minSelections !== undefined ? { minSelections } : {}),
    ...(maxSelections !== undefined ? { maxSelections } : {}),
    ...(typeof item?.allowCustomInput === 'boolean'
      ? { allowCustomInput: item.allowCustomInput }
      : {}),
    ...(text(item?.customInputLabel, 160)
      ? { customInputLabel: text(item?.customInputLabel, 160)! }
      : {}),
    ...(text(item?.customInputPrompt, 512)
      ? { customInputPrompt: text(item?.customInputPrompt, 512)! }
      : {}),
    ...(typeof item?.customInputDefault === 'string'
      ? { customInputDefault: item.customInputDefault.slice(0, 4_096) }
      : {}),
  };
}

function questionInteraction(
  interaction: Extract<
    HostInteraction,
    { readonly kind: 'question' | 'question_multi' | 'question_input' }
  >,
): SpaceRuntimeInteractionT | null {
  const options = record(interaction.request);
  if (interaction.kind === 'question_multi') {
    const rawQuestions = Array.isArray(options?.questions) ? options.questions.slice(0, 20) : [];
    const questions = rawQuestions.map(normalizeMultiQuestion);
    if (questions.length === 0 || questions.some((question) => question === null)) return null;
    return {
      source: 'coder-runtime',
      kind: 'ask-user',
      runId: interaction.runId,
      createdAt: timestamp(interaction.createdAt),
      state: 'pending',
      request: {
        kind: 'multi',
        reqId: interaction.id,
        sessionId: interaction.sessionId,
        questions: questions.filter(
          (question): question is NonNullable<typeof question> => question !== null,
        ),
      },
    };
  }
  const question = text(options?.question, 2_048);
  if (!question) return null;
  const kind =
    interaction.kind === 'question_input' || options?.kind === 'input' ? 'input' : 'select';
  const normalizedOptions = Array.isArray(options?.options)
    ? options.options
        .map(normalizeQuestionOption)
        .filter((item) => item !== null)
        .slice(0, 20)
    : [];
  if (kind === 'select' && normalizedOptions.length === 0) return null;
  const header = text(options?.header, 96);
  const defaultValue =
    typeof options?.default === 'string' ? options.default.slice(0, 4_096) : undefined;
  const minSelections = Number.isInteger(options?.minSelections)
    ? Math.max(0, Math.min(20, Number(options?.minSelections)))
    : undefined;
  const maxSelections = Number.isInteger(options?.maxSelections)
    ? Math.max(0, Math.min(20, Number(options?.maxSelections)))
    : undefined;
  return {
    source: 'coder-runtime',
    kind: 'ask-user',
    runId: interaction.runId,
    createdAt: timestamp(interaction.createdAt),
    state: 'pending',
    request: {
      kind,
      reqId: interaction.id,
      sessionId: interaction.sessionId,
      question,
      ...(header ? { header } : {}),
      ...(kind === 'select' ? { options: normalizedOptions } : {}),
      ...(typeof options?.multiSelect === 'boolean' ? { multiSelect: options.multiSelect } : {}),
      ...(minSelections !== undefined ? { minSelections } : {}),
      ...(maxSelections !== undefined ? { maxSelections } : {}),
      ...(defaultValue !== undefined ? { default: defaultValue } : {}),
      ...(typeof options?.allowCustomInput === 'boolean'
        ? { allowCustomInput: options.allowCustomInput }
        : {}),
      ...(text(options?.customInputLabel, 160)
        ? { customInputLabel: text(options?.customInputLabel, 160)! }
        : {}),
      ...(text(options?.customInputPrompt, 512)
        ? { customInputPrompt: text(options?.customInputPrompt, 512)! }
        : {}),
      ...(typeof options?.customInputDefault === 'string'
        ? { customInputDefault: options.customInputDefault.slice(0, 4_096) }
        : {}),
    },
  };
}

function handoffInteraction(
  interaction: Extract<HostInteraction, { readonly kind: 'handoff' }>,
): SpaceRuntimeInteractionT | null {
  const payload = record(interaction.request);
  const reason = text(payload?.reason, 2_048);
  if (!reason) return null;
  const instructions = text(payload?.instructions, 16_384);
  const category = text(payload?.category, 128);
  const target = text(payload?.target, 2_048);
  const createdAt = timestamp(interaction.createdAt);
  const expiresAt =
    typeof interaction.expiresAt === 'number' && Number.isFinite(interaction.expiresAt)
      ? timestamp(interaction.expiresAt)
      : undefined;
  return {
    source: 'coder-runtime',
    kind: 'ask-user',
    runId: interaction.runId,
    createdAt,
    state: 'pending',
    request: {
      kind: 'handoff',
      reqId: interaction.id,
      sessionId: interaction.sessionId,
      reason,
      ...(instructions ? { instructions } : {}),
      ...(category ? { category } : {}),
      ...(target ? { target } : {}),
      createdAt,
      ...(expiresAt !== undefined ? { expiresAt } : {}),
    },
  };
}

export function projectHostInteractions(
  interactions: readonly HostInteraction[],
  sessionId?: string,
  executionCwd?: string,
): SpaceRuntimeInteractionT[] {
  const projected: SpaceRuntimeInteractionT[] = [];
  for (const item of interactions) {
    if (sessionId !== undefined && item.sessionId !== sessionId) continue;
    if (item.kind === 'permission') {
      projected.push(permissionInteraction(item, executionCwd));
      continue;
    }
    if (item.kind === 'handoff') {
      const converted = handoffInteraction(item);
      if (converted !== null) projected.push(converted);
      continue;
    }
    if (
      item.kind === 'question' ||
      item.kind === 'question_multi' ||
      item.kind === 'question_input'
    ) {
      const converted = questionInteraction(item);
      if (converted !== null) projected.push(converted);
    }
  }
  return projected.sort((a, b) => a.createdAt - b.createdAt).slice(0, 500);
}

function projectIntegrationHealth(
  value: HostIntegrationHealth | undefined,
): SpaceRuntimeIntegrationHealthT | undefined {
  if (!value) return undefined;
  return {
    state: value.state,
    domains: value.domains.slice(0, 4).map((domain) => {
      const diagnosticMessage = domain.diagnostic
        ? sanitizeForDisplay(domain.diagnostic.message, MAX_REASON)
        : '';
      return {
        domain: domain.domain,
        path: domain.path.slice(0, 4_096),
        ...(domain.revision ? { revision: domain.revision.slice(0, 256) } : {}),
        ...(domain.source ? { source: domain.source } : {}),
        ...(domain.lastReloadAt !== undefined
          ? { lastReloadAt: timestamp(domain.lastReloadAt) }
          : {}),
        ...(domain.diagnostic && diagnosticMessage
          ? {
              diagnostic: {
                code: domain.diagnostic.code,
                message: diagnosticMessage,
                time: timestamp(domain.diagnostic.time),
              },
            }
          : {}),
        watching: domain.watching,
      };
    }),
  };
}

function projectSessionActivity(
  sessions: readonly HostDocumentSession[],
  extraActivity?: ReadonlyMap<string, number>,
) {
  const activity = new Map<string, number>();
  for (const session of sessions) {
    const lastActivityAt = Math.max(
      timestamp(session.lastMessageAt),
      timestamp(session.lastRun?.endedAt),
    );
    if (lastActivityAt > (activity.get(session.id) ?? 0)) {
      activity.set(session.id, lastActivityAt);
    }
  }
  if (extraActivity !== undefined) {
    for (const [sessionId, at] of extraActivity) {
      const normalized = timestamp(at);
      if (normalized > (activity.get(sessionId) ?? 0)) {
        activity.set(sessionId, normalized);
      }
    }
  }
  return [...activity]
    .map(([sessionId, lastActivityAt]) => ({ sessionId, lastActivityAt }))
    .sort((a, b) => b.lastActivityAt - a.lastActivityAt)
    .slice(0, 1_000);
}

export function projectRuntimeProfile(input: {
  readonly runtimeId: string;
  readonly profile?: string;
  readonly document: Pick<HostDocument, 'sessions' | 'runs' | 'interactions'>;
  readonly extraSessions?: readonly HostDocumentSession[];
  readonly extraActivity?: ReadonlyMap<string, number>;
  readonly verifiedOutOfPageSessionIds?: ReadonlySet<string>;
  readonly sessionSurfaces?: ReadonlyMap<string, 'code' | 'partner'>;
  readonly cursor: number;
  readonly projectionRevision: number;
  readonly changedAt: number;
  readonly capabilities: readonly SpaceRuntimeCapabilityT[];
  readonly integrations?: HostIntegrationHealth;
  readonly connectionState?: 'ready' | 'degraded';
  readonly reason?: string;
}): SpaceRuntimeProfileProjectionT {
  const sessions = input.document.sessions;
  const sessionIds = runtimeSessionIds(input.document, input.verifiedOutOfPageSessionIds);
  const recentSessionIds = new Set(sessions.map((session) => session.id));
  const activeSessionIdsOutsideRecentPage = [...sessionIds].filter(
    (sessionId) => !recentSessionIds.has(sessionId),
  );
  const retainedRecentSessions = sessions.slice(
    0,
    Math.max(0, MAX_PROFILE_SESSIONS - activeSessionIdsOutsideRecentPage.length),
  );
  const projectedSessions = [
    ...retainedRecentSessions.map((session) => ({ sessionId: session.id, session })),
    ...activeSessionIdsOutsideRecentPage
      .slice(0, MAX_PROFILE_SESSIONS)
      .map((sessionId) => ({ sessionId, session: undefined })),
  ];
  const allKnownSessions =
    input.extraSessions && input.extraSessions.length > 0
      ? [...sessions, ...input.extraSessions]
      : sessions;
  return spaceRuntimeProfileProjectionSchema.parse({
    connection: {
      state: input.connectionState ?? 'ready',
      changedAt: input.changedAt,
      stale: input.connectionState === 'degraded',
      runtimeId: input.runtimeId,
      ...(input.profile ? { profile: input.profile } : {}),
      ...(input.reason ? { reason: input.reason.slice(0, MAX_REASON) } : {}),
      capabilities: input.capabilities,
      ...(input.integrations ? { integrations: projectIntegrationHealth(input.integrations) } : {}),
    },
    projectionRevision: input.projectionRevision,
    cursor: { runtimeId: input.runtimeId, seq: input.cursor },
    sessionActivity: projectSessionActivity(allKnownSessions, input.extraActivity),
    sessions: projectedSessions.map(({ sessionId, session }) => {
      const runs = runsForSession(input.document.runs, session, sessionId);
      const createdAt = session !== undefined ? timestamp(session.createdAt) : 0;
      const lastMessageAt =
        session?.lastMessageAt !== undefined ? timestamp(session.lastMessageAt, NaN) : NaN;
      const lastActivityAt = Math.max(
        createdAt,
        Number.isFinite(lastMessageAt) ? lastMessageAt : 0,
        runs.lastTerminalRun?.completedAt ?? 0,
      );
      return {
        sessionId,
        surface:
          input.sessionSurfaces?.get(sessionId) ??
          (isPartnerRuntimeSessionIdentity(session) ? ('partner' as const) : ('code' as const)),
        ...(session?.title ? { title: session.title.slice(0, 256) } : {}),
        ...(session?.workspaceRoot || session?.gitRoot
          ? { projectRoot: (session.workspaceRoot ?? session.gitRoot)!.slice(0, 4_096) }
          : {}),
        createdAt,
        lastActivityAt,
        ...(Number.isFinite(lastMessageAt) ? { lastMessageAt } : {}),
        ...runs,
      };
    }),
    interactions: projectHostInteractions(
      input.document.interactions.filter((item) => sessionIds.has(item.sessionId)),
    ),
    notifications: [],
  });
}
