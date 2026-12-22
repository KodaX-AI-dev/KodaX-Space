// Builtin slash command handlers — FEATURE_031.
//
// 第一批 8 个对齐 KodaX REPL：
//   /mode <plan|accept-edits|auto|full-access>  切 permission profile
//   /model <name>                       switch the current provider model
//   /provider <name>                    切 provider (kodaxHost.setProvider)
//   /reasoning <SDK effort token>
//   /thinking <on|off>                  switch thinking output and reasoning mode
//   /clear                              主动 emit 'session_clear' (renderer 自决清屏)
//   /help                               列出所有命令
//
// 实现哲学：每个 handler 只调 host setter + emit 提示事件；renderer 看到事件再渲染。
// 不在 main 做"美化输出"——和 KodaX REPL 一样保持 main 端最小职责。

import type {
  PermissionMode,
  AgentMode,
  WorkflowRunT,
  MemoryNoteT,
  ReasoningMode,
} from '@kodax-space/space-ipc-schema';
import { reasoningModeSchema } from '@kodax-space/space-ipc-schema';
import type { SlashCommandDef, SlashHandlerContext, SlashHandlerResult } from './registry.js';
import { kodaxHost, providerDescriptor } from '../kodax/host.js';
import { isRepoIntelEntitled } from '../kodax/repo-intel-gate.js';
import { workflowController, type LaunchSession } from '../kodax/workflow-controller.js';
import { loadPersistedSession } from '../kodax/session-store.js';
import {
  createSpaceSdkExtensionRuntime,
  discoverSpaceSdkExtensions,
  getSpaceSdkExtensionDiagnostics,
  loadSpaceSdkCoding,
} from '../kodax/sdk-extensions.js';
import { loadKodaxCustomProviders, registerKodaxCustomProviders } from '../kodax/user-config.js';
import { isBuiltinId } from '../providers/catalog.js';
import { providerConfigStore } from '../providers/config.js';
import { listSlashCommands } from './registry.js';
import { getBuiltin } from '../providers/catalog.js';
import { memoryNotesService } from '../memory/memory-service.js';
import { runtimeHostAdapter, type SessionGoalCommand } from '../kodax/runtime-host-adapter.js';

const PERMISSION_MODES: readonly PermissionMode[] = ['plan', 'accept-edits', 'auto', 'full-access'];
const AGENT_MODES: readonly AgentMode[] = ['ama'];
const REASONING_EXAMPLES = ['off', 'auto', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

function isPermissionMode(s: string): s is PermissionMode {
  return PERMISSION_MODES.includes(s as PermissionMode);
}

function parseReasoningMode(s: string): ReasoningMode | undefined {
  const parsed = reasoningModeSchema.safeParse(s);
  return parsed.success ? parsed.data : undefined;
}

function normalizeAgentMode(s: string): AgentMode | 'toggle' | 'retired' | undefined {
  const lower = s.toLowerCase();
  if (lower === 'toggle') return 'toggle';
  if (lower === 'sa' || lower === 'amaw' || lower === 'ama-workflow') return 'retired';
  return AGENT_MODES.includes(lower as AgentMode) ? (lower as AgentMode) : undefined;
}

function nextAgentMode(current: AgentMode): AgentMode {
  const idx = AGENT_MODES.indexOf(current);
  return AGENT_MODES[(idx + 1) % AGENT_MODES.length] ?? 'ama';
}

async function commitRuntimeSlashMutation(
  sessionId: string,
  mutate: () => boolean,
  successMessage: string,
): Promise<SlashHandlerResult> {
  const result = await kodaxHost.commitRuntimeMutation(sessionId, mutate);
  if (result === 'ok') return { ok: true, message: successMessage };
  if (result === 'persist-failed') {
    return {
      ok: false,
      message: `runtime metadata could not be persisted; change was rolled back: ${sessionId}`,
    };
  }
  return { ok: false, message: `session not found: ${sessionId}` };
}

type ModelRef = { provider: string; model?: string };

function sessionModelRef(sessionId: string): ModelRef | undefined {
  const session = kodaxHost.get(sessionId);
  if (!session) return undefined;
  // Name the provider default concretely so the marker reads "A → B", not "A → default".
  const model = session.model ?? getBuiltin(session.provider)?.defaultModel;
  return { provider: session.provider, ...(model ? { model } : {}) };
}

/** A model switch that took effect also returns a timeline marker naming both ends. */
async function commitModelSlashMutation(
  sessionId: string,
  mutate: () => boolean,
  successMessage: string,
): Promise<SlashHandlerResult> {
  const from = sessionModelRef(sessionId);
  const result = await commitRuntimeSlashMutation(sessionId, mutate, successMessage);
  const to = sessionModelRef(sessionId);
  if (!result.ok || !from || !to) return result;
  if (from.provider === to.provider && from.model === to.model) return result;
  return { ...result, marker: { kind: 'model_change', from, to } };
}

function compactSlashMessage(message: string, max = 1900): string {
  if (message.length <= max) return message;
  return `${message.slice(0, max - 12)}\n... truncated`;
}

function fallbackChain(value: unknown): readonly string[] {
  const entries: readonly unknown[] = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(',')
      : [];
  return entries
    .filter((entry: unknown): entry is string => typeof entry === 'string')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function runtimeEffectiveEntry(
  snapshot: Awaited<ReturnType<typeof runtimeHostAdapter.readEffectiveRuntimeConfig>> | undefined,
  key: string,
) {
  return snapshot?.entries[key];
}

function runtimeEffectiveValue(entry: ReturnType<typeof runtimeEffectiveEntry>): unknown {
  return entry?.applied ? entry.value : undefined;
}

function runtimeEffectiveToggle(entry: ReturnType<typeof runtimeEffectiveEntry>): boolean {
  const value = runtimeEffectiveValue(entry);
  if (value === true || value === 1) return true;
  if (typeof value === 'string') return parseToggleValue(value) === 'on';
  return false;
}

function runtimeEffectiveSourceNote(entry: ReturnType<typeof runtimeEffectiveEntry>): string {
  const source = entry?.source.replace('_', ' ') ?? 'unset';
  return `Effective Runtime source: ${source}${entry && !entry.applied ? ' (not applied)' : ''}.`;
}

type AgentSdkModule = typeof import('@kodax-ai/kodax/agent');
let agentSdkModule: Promise<AgentSdkModule> | null = null;

function loadAgentSdk(): Promise<AgentSdkModule> {
  agentSdkModule ??= import('@kodax-ai/kodax/agent');
  return agentSdkModule;
}

function truncateSlashText(value: string | undefined, max = 160): string {
  const normalized = (value ?? '').replace(/\s+/g, ' ').trim();
  if (!normalized) return '(none)';
  if (normalized.length <= max) return normalized;
  return `${normalized.slice(0, Math.max(0, max - 14))} ... truncated`;
}

function truncateSlashBlock(value: string, max = 700): string {
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(0, max - 14))}\n... truncated`;
}

function memoryHelp(): string {
  return [
    'Usage:',
    '  /memory               List the notes the agent reads at startup',
    '  /memory candidates    Notes the agent inferred and you have not confirmed',
    '  /memory show <id>     Show one note',
    '  /memory approve <id>  Confirm a candidate or disputed note so the agent reads it',
    '  /memory forget <id>   Delete one note',
    '  /memory open          Open the Memory panel',
    'Prefix an id with project: or user: when both scopes have it.',
    'Ask in conversation to remember or forget something.',
  ].join('\n');
}

const isPendingNote = (note: MemoryNoteT): boolean =>
  note.status === 'candidate' || note.status === 'disputed';

async function handleMemoryList(ctx: SlashHandlerContext): Promise<SlashHandlerResult> {
  const { notes } = await memoryNotesService.list({ sessionId: ctx.sessionId });
  const lines: string[] = [];
  for (const scope of ['project', 'user'] as const) {
    const scoped = notes.filter((note) => note.scope === scope);
    const active = scoped.filter((note) => note.status === 'active');
    lines.push(`${scope} notes:`);
    lines.push(
      ...(active.length
        ? active.map((note) => `  ${note.id}  ${truncateSlashText(note.description, 140)}`)
        : ['  (none yet)']),
    );
    const waiting = scoped.filter(isPendingNote).length;
    if (waiting) lines.push(`  ${waiting} unconfirmed — /memory candidates`);
  }
  return { ok: true, message: compactSlashMessage(lines.join('\n'), 3200), echo: true };
}

async function handleMemoryCandidates(ctx: SlashHandlerContext): Promise<SlashHandlerResult> {
  const { notes } = await memoryNotesService.list({ sessionId: ctx.sessionId });
  const pending = notes.filter(isPendingNote);
  const lines = pending.length
    ? [
        'Unconfirmed notes (the agent does not read these until you approve them):',
        ...pending.flatMap((note) => [
          `  ${note.scope}:${note.id} [${note.status}]  ${truncateSlashText(note.description, 140)}`,
          ...(note.why ? [`      why: ${truncateSlashText(note.why, 180)}`] : []),
        ]),
        'Next: /memory show <id>, /memory approve <id>, or /memory forget <id>.',
      ]
    : ['No unconfirmed notes.'];
  return { ok: true, message: compactSlashMessage(lines.join('\n'), 3200), echo: true };
}

function selectNote(
  notes: readonly MemoryNoteT[],
  target: string | undefined,
):
  | { readonly ok: true; readonly note: MemoryNoteT }
  | { readonly ok: false; readonly message: string } {
  if (!target) return { ok: false, message: 'name the note id, e.g. /memory show build-cmd' };
  const match = /^(project|user):(.+)$/.exec(target);
  const id = match ? match[2]! : target;
  const hits = notes.filter((note) => note.id === id && (!match || note.scope === match[1]));
  if (hits.length === 1) return { ok: true, note: hits[0]! };
  if (hits.length > 1)
    return { ok: false, message: `both scopes have ${id}; use project:${id} or user:${id}` };
  return { ok: false, message: `no note named ${target}` };
}

async function handleMemoryShow(ctx: SlashHandlerContext): Promise<SlashHandlerResult> {
  const { notes } = await memoryNotesService.list({ sessionId: ctx.sessionId });
  const selected = selectNote(notes, ctx.args[1]);
  if (!selected.ok) return { ok: false, message: selected.message };
  const { note } = await memoryNotesService.get({
    sessionId: ctx.sessionId,
    scope: selected.note.scope,
    id: selected.note.id,
  });
  const source = note.source ? `, from ${note.source}` : '';
  const lines = [
    `${note.scope}:${note.id}  ${note.type}, ${note.status}${source}, read ${note.used} times`,
    note.description,
    ...(note.why ? [`why: ${note.why}`] : []),
    ...(note.check ? [`check: ${note.check}`] : []),
    ...(note.body.trim() ? ['', truncateSlashBlock(note.body.trim(), 2200)] : []),
  ];
  return { ok: true, message: compactSlashMessage(lines.join('\n'), 4200), echo: true };
}

async function handleMemoryChange(
  ctx: SlashHandlerContext,
  action: 'approve' | 'forget',
): Promise<SlashHandlerResult> {
  const { notes } = await memoryNotesService.list({ sessionId: ctx.sessionId });
  const selected = selectNote(notes, ctx.args[1]);
  if (!selected.ok) return { ok: false, message: selected.message };
  const { note } = selected;
  const ref = {
    sessionId: ctx.sessionId,
    scope: note.scope,
    id: note.id,
    ifRevision: note.revision,
  };
  const name = `${note.scope}:${note.id}`;
  if (action === 'forget') {
    await memoryNotesService.forget(ref);
    return { ok: true, message: `Forgot ${name}.`, echo: true };
  }
  if (!isPendingNote(note))
    return { ok: true, message: `${name} is already ${note.status}.`, echo: true };
  await memoryNotesService.approve(ref);
  return {
    ok: true,
    message: `Approved ${name}; the agent reads it from the next Run.`,
    echo: true,
  };
}

async function handleMemoryCommand(ctx: SlashHandlerContext): Promise<SlashHandlerResult> {
  const session = kodaxHost.get(ctx.sessionId);
  if (!session) return { ok: false, message: `session not found: ${ctx.sessionId}` };
  if (session.surface === 'partner') {
    return {
      ok: false,
      message: 'KodaX Memory is available from the Coder surface. Partner KB remains separate.',
    };
  }
  const sub = (ctx.args[0] ?? 'list').toLowerCase();
  if (sub === 'list' || sub === 'ls') return handleMemoryList(ctx);
  if (sub === 'candidates' || sub === 'inbox' || sub === 'pending')
    return handleMemoryCandidates(ctx);
  if (sub === 'show') return handleMemoryShow(ctx);
  if (sub === 'approve' || sub === 'forget') return handleMemoryChange(ctx, sub);
  if (sub === 'open') return { ok: true, message: '__action__:show-memory', echo: false };
  if (sub === 'help' || sub === '--help' || sub === '-h')
    return { ok: true, message: memoryHelp(), echo: true };
  return { ok: false, message: memoryHelp() };
}

function formatSdkExtensionDiagnostics(
  diag: Awaited<ReturnType<typeof getSpaceSdkExtensionDiagnostics>>,
): string[] {
  if (!diag) return ['Runtime: inactive'];
  return [
    'Runtime: active',
    `Loaded extensions: ${diag.loadedExtensions.length}`,
    `Capability providers: ${diag.capabilityProviders.length}`,
    `Commands: ${diag.commands.length}`,
    `Tools: ${diag.tools.length}`,
    `Hooks: ${diag.hooks.length}`,
    `Failures: ${diag.failures.length}`,
    ...(diag.failures.length
      ? [
          'Recent failures:',
          ...diag.failures
            .slice(0, 5)
            .map((failure) => `  - ${failure.stage} ${failure.target}: ${failure.message}`),
        ]
      : []),
  ];
}

async function handleSdkExtensionsCommand(ctx: SlashHandlerContext): Promise<SlashHandlerResult> {
  const session = kodaxHost.get(ctx.sessionId);
  if (!session) return { ok: false, message: `session not found: ${ctx.sessionId}` };
  const action = ctx.args[1]?.toLowerCase();
  const shouldLoad = action === 'load' || action === 'enable' || action === 'activate';
  const loaded = shouldLoad
    ? await createSpaceSdkExtensionRuntime(
        { projectRoot: session.projectRoot, setActive: true },
        { env: { KODAX_SPACE_ENABLE_SDK_EXTENSIONS: '1' } },
      )
    : undefined;
  const discovery = loaded?.discovery ?? (await discoverSpaceSdkExtensions());
  const diagnostics = loaded?.diagnostics ?? (await getSpaceSdkExtensionDiagnostics());
  const lines = [
    'SDK extension discovery',
    `Default dir: ${discovery.defaultDirectory}`,
    `Discovered: ${discovery.paths.length}`,
    ...(discovery.paths.length
      ? discovery.paths.slice(0, 12).map((p) => `  - ${p}`)
      : ['  (none)']),
    ...(discovery.paths.length > 12 ? [`  ... ${discovery.paths.length - 12} more`] : []),
    ...(discovery.skipped.length
      ? [
          '',
          'Skipped:',
          ...discovery.skipped
            .slice(0, 8)
            .map((entry) => `  - ${entry.path}: ${entry.reason} (${entry.message})`),
        ]
      : []),
    '',
    ...formatSdkExtensionDiagnostics(diagnostics),
  ];
  if (!shouldLoad && !diagnostics) {
    lines.push(
      '',
      'Load explicitly with /extensions sdk load, or set KODAX_SPACE_ENABLE_SDK_EXTENSIONS=1 before launching Space.',
    );
  }
  return { ok: true, message: compactSlashMessage(lines.join('\n'), 3200), echo: true };
}

function recoveryHelp(): string {
  return [
    'Usage:',
    '  /recover seed [reason]',
    '  /recover prompt [reason]',
    '  /recover candidate <message-count> <error text>',
  ].join('\n');
}

function extractMessageText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  let text = '';
  for (const block of content) {
    if (!block || typeof block !== 'object') continue;
    const candidate = block as { type?: unknown; text?: unknown; thinking?: unknown };
    if (candidate.type === 'text' && typeof candidate.text === 'string') text += candidate.text;
    if (candidate.type === 'thinking' && typeof candidate.thinking === 'string')
      text += candidate.thinking;
  }
  return text;
}

async function handleRecoveryCommand(ctx: SlashHandlerContext): Promise<SlashHandlerResult> {
  const session = kodaxHost.get(ctx.sessionId);
  if (!session) return { ok: false, message: `session not found: ${ctx.sessionId}` };
  const sub = ctx.args[0]?.toLowerCase() ?? 'seed';
  if (sub === 'help' || sub === '--help' || sub === '-h')
    return { ok: true, message: recoveryHelp(), echo: true };
  if (sub === 'prompt') {
    const agent = await loadAgentSdk();
    const prompt = agent.normalizeRecoveryPrompt(ctx.args.slice(1).join(' ').trim() || undefined);
    return { ok: true, message: prompt, echo: true };
  }
  if (sub === 'candidate') {
    const count = Number(ctx.args[1]);
    const errorText = ctx.args.slice(2).join(' ').trim();
    if (!Number.isInteger(count) || count < 0 || !errorText)
      return { ok: false, message: recoveryHelp() };
    const coding = await loadSpaceSdkCoding();
    const candidate = coding.isSessionRecoveryCandidateError(new Error(errorText), count);
    return {
      ok: true,
      message: `Recovery candidate: ${candidate ? 'yes' : 'no'} (messageCount=${count})`,
      echo: true,
    };
  }
  if (sub !== 'seed') return { ok: false, message: recoveryHelp() };
  const data = await loadPersistedSession(ctx.sessionId);
  if (!data || !Array.isArray(data.messages) || data.messages.length === 0) {
    return {
      ok: false,
      message:
        'No persisted transcript is available for this session yet. Send a turn first, then retry /recover seed.',
    };
  }
  const agent = await loadAgentSdk();
  const reason = ctx.args.slice(1).join(' ').trim();
  const seed = agent.buildRecoverySeed({
    sourceSessionId: ctx.sessionId,
    messages: data.messages,
    ...(data.lineage ? { lineage: data.lineage } : {}),
    ...(data.artifactLedger ? { artifactLedger: data.artifactLedger } : {}),
    ...(reason ? { reason } : {}),
  });
  const roleCounts = seed.messages.reduce<Record<string, number>>((acc, msg) => {
    acc[msg.role] = (acc[msg.role] ?? 0) + 1;
    return acc;
  }, {});
  const firstUser = data.messages.find((msg) => msg.role === 'user');
  const lastAssistant = [...data.messages].reverse().find((msg) => msg.role === 'assistant');
  const lines = [
    'Recovery seed preview',
    `Session: ${ctx.sessionId}`,
    `Source messages: ${data.messages.length}; seed messages: ${seed.messages.length}`,
    `Seed title: ${seed.title}`,
    `Roles: ${
      Object.entries(roleCounts)
        .map(([role, count]) => `${role}=${count}`)
        .join(', ') || '(none)'
    }`,
    firstUser ? `First user: ${truncateSlashText(extractMessageText(firstUser.content), 180)}` : '',
    lastAssistant
      ? `Last assistant: ${truncateSlashText(extractMessageText(lastAssistant.content), 180)}`
      : '',
    '',
    'Summary:',
    truncateSlashBlock(seed.summary, 900),
  ].filter(Boolean);
  return { ok: true, message: compactSlashMessage(lines.join('\n'), 3200), echo: true };
}

function isFinalWorkflowStatus(status: WorkflowRunT['status']): boolean {
  return status === 'completed' || status === 'failed' || status === 'cancelled';
}

function workflowTitle(run: WorkflowRunT): string {
  return run.displayName || run.workflowName || run.runId;
}

function formatWorkflowRun(run: WorkflowRunT): string {
  const title = workflowTitle(run);
  const progress = run.progress
    ? ` agents ${run.progress.finishedAgents}/${Math.max(
        run.progress.plannedItems ?? run.progress.spawnedAgents,
        run.progress.finishedAgents,
      )}`
    : '';
  const message = run.latestMessage ? ` - ${run.latestMessage}` : '';
  return `${run.runId}  ${run.status}  ${title}${progress}${message}`;
}

function latestWorkflowRun(sessionId: string, preferActive = false): WorkflowRunT | undefined {
  const runs = workflowController.list(sessionId).sort((a, b) => {
    const at = Date.parse(a.updatedAt || a.startedAt || '');
    const bt = Date.parse(b.updatedAt || b.startedAt || '');
    return bt - at;
  });
  if (!preferActive) return runs[0];
  return runs.find((r) => !isFinalWorkflowStatus(r.status)) ?? runs[0];
}

type WorkflowInvocation =
  | { readonly kind: 'help' }
  | { readonly kind: 'list' }
  | { readonly kind: 'runs'; readonly rawArgs: readonly string[] }
  | { readonly kind: 'show'; readonly runId: string; readonly full?: boolean }
  | { readonly kind: 'pause'; readonly runId: string }
  | { readonly kind: 'resume'; readonly runId: string }
  | { readonly kind: 'stop'; readonly runId: string }
  | { readonly kind: 'retired' }
  | { readonly kind: 'create'; readonly request: string }
  | { readonly kind: 'start'; readonly name: string; readonly rawArgs: string };

/** Partner uses the general Agent surface; Host authorization governs Workflow effects. */
export function isPartnerAllowedWorkflowKind(kind: string): boolean {
  void kind;
  return true;
}

const DEFAULT_WORKFLOW_RUNS_LIMIT = 20;
const MAX_WORKFLOW_RUNS_LIMIT = 200;
const WORKFLOW_ARG_HINT =
  'help | list | runs | show [runId] | pause <runId> | resume <runId> | stop [runId] | create <request> | <name> [args]';

function parseWorkflowInvocation(args: readonly string[]): WorkflowInvocation {
  const first = args[0]?.toLowerCase();
  if (first === 'help' || first === '--help' || first === '-h') return { kind: 'help' };
  if (!first || first === 'list' || first === 'ls') return { kind: 'list' };
  if (first === 'runs') return { kind: 'runs', rawArgs: args.slice(1) };
  if (first === 'show') {
    const rest = args.slice(1);
    const full = rest.includes('--full');
    const runId = rest.find((arg) => arg !== '--full') ?? '';
    return full ? { kind: 'show', runId, full: true } : { kind: 'show', runId };
  }
  if (first === 'pause') return { kind: 'pause', runId: args[1] ?? '' };
  if (first === 'resume') return { kind: 'resume', runId: args[1] ?? '' };
  if (first === 'stop') return { kind: 'stop', runId: args[1] ?? '' };
  if (['delete', 'prune', 'save', 'rename', 'revise', 'rerun'].includes(first))
    return { kind: 'retired' };
  if (first === 'create') return { kind: 'create', request: args.slice(1).join(' ').trim() };
  return { kind: 'start', name: args[0]!, rawArgs: args.slice(1).join(' ').trim() };
}

function parseWorkflowArgs(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  if (trimmed.startsWith('{')) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return { question: trimmed };
    }
  }
  return { question: trimmed };
}

function parseNonNegativeInteger(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : undefined;
}

function parseWorkflowRunsOptions(args: readonly string[]): {
  readonly all: boolean;
  readonly limit: number;
  readonly error?: string;
} {
  let all = false;
  let limit = DEFAULT_WORKFLOW_RUNS_LIMIT;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--all') {
      all = true;
      continue;
    }
    if (arg === '--limit') {
      const parsed = parseNonNegativeInteger(args[index + 1]);
      if (parsed === undefined || parsed < 1)
        return { all, limit, error: '--limit expects a positive integer' };
      limit = Math.min(parsed, MAX_WORKFLOW_RUNS_LIMIT);
      index += 1;
      continue;
    }
    return { all, limit, error: `unknown option: ${arg ?? ''}` };
  }
  return { all, limit };
}

function workflowHelp(): string {
  return [
    'Usage:',
    '  /workflow pending',
    '  /workflow help',
    '  /workflow list',
    '  /workflow runs [--all|--limit N]',
    '  /workflow show [--full] [runId]',
    '  /workflow pause <runId>',
    '  /workflow resume <runId>',
    '  /workflow stop [runId]',
    '  /workflow create <request>',
    '  /workflow <name> [args]',
  ].join('\n');
}

function sessionToLaunchSession(s: ReturnType<typeof kodaxHost.get>): LaunchSession | null {
  if (!s) return null;
  return {
    sessionId: s.sessionId,
    surface: s.surface,
    provider: s.provider,
    ...(s.model ? { model: s.model } : {}),
    reasoningMode: s.reasoningMode,
    agentMode: s.agentMode,
    projectRoot: s.projectRoot,
  };
}

function workflowRunsForSession(sessionId: string): WorkflowRunT[] {
  return workflowController.list(sessionId).sort((a, b) => {
    const at = Date.parse(a.updatedAt || a.startedAt || '');
    const bt = Date.parse(b.updatedAt || b.startedAt || '');
    return bt - at;
  });
}

function findWorkflowRun(sessionId: string, target: string): WorkflowRunT | undefined {
  if (!target || target === 'latest') return latestWorkflowRun(sessionId);
  const lower = target.toLowerCase();
  const direct = workflowController.get(target);
  if (direct?.sessionId === sessionId) return direct;
  return workflowRunsForSession(sessionId).find((run) => {
    const title = workflowTitle(run).toLowerCase();
    return run.runId === target || run.workflowName.toLowerCase() === lower || title === lower;
  });
}

function workflowRunDetails(run: WorkflowRunT, full = false): string {
  const lines = [
    formatWorkflowRun(run),
    run.goal ? `Goal: ${run.goal}` : '',
    run.resultSummary ? `Result: ${run.resultSummary}` : '',
    run.error ? `Error: ${run.error}` : '',
  ];
  if (full) {
    if (run.artifacts?.length)
      lines.push(`Artifacts: ${run.artifacts.map((a) => a.name).join(', ')}`);
    if (run.items?.length) {
      lines.push('Items:');
      lines.push(
        ...run.items.slice(0, 24).map((item) => `  ${item.status} ${item.kind} ${item.title}`),
      );
      if (run.items.length > 24) lines.push(`  ... ${run.items.length - 24} more`);
    }
  }
  return lines.filter(Boolean).join('\n');
}

type ToggleValue = 'on' | 'off';

function parseToggleValue(value: string | undefined): ToggleValue | undefined {
  const lower = value?.toLowerCase();
  if (lower === 'on' || lower === 'true' || lower === '1') return 'on';
  if (lower === 'off' || lower === 'false' || lower === '0') return 'off';
  return undefined;
}

function formatSlashCommandUsage(c: {
  readonly name: string;
  readonly aliases?: readonly string[];
  readonly argsHint?: string;
  readonly description: string;
}): string {
  const hint = c.argsHint ? ` ${c.argsHint}` : '';
  const aliases = c.aliases?.length
    ? ` (aliases: ${c.aliases.map((a) => `/${a}`).join(', ')})`
    : '';
  return `/${c.name}${hint}${aliases} - ${c.description}`;
}

function shellAction(action: string): { ok: true; message: string; echo: false } {
  return { ok: true, message: `__action__:${action}`, echo: false };
}

function parseGoalCommand(
  args: readonly string[],
): SessionGoalCommand | { readonly error: string } {
  const action = args[0]?.toLowerCase();
  if (!action || action === 'status') return { action: 'read' };
  if (action === 'pause' || action === 'clear') return { action };

  let tokenBudget: number | null | undefined;
  const objectiveParts: string[] = [];
  const start = action === 'update' || action === 'resume' ? 1 : 0;
  for (let index = start; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--tokens' || arg?.startsWith('--tokens=')) {
      const raw = arg === '--tokens' ? args[++index] : arg.slice('--tokens='.length);
      if (action === 'update' && raw?.toLowerCase() === 'none') {
        tokenBudget = null;
        continue;
      }
      tokenBudget = Number(raw);
      if (!Number.isInteger(tokenBudget) || tokenBudget <= 0) {
        const suffix = action === 'update' ? ' or none' : '';
        return { error: `--tokens requires a positive integer${suffix}` };
      }
      continue;
    }
    if (arg?.startsWith('--')) return { error: `unknown flag: ${arg}` };
    if (arg) objectiveParts.push(arg);
  }

  const objective = objectiveParts.join(' ').trim();
  if (action === 'update') {
    if (!objective && tokenBudget === undefined)
      return { error: 'objective or --tokens is required' };
    return {
      action,
      ...(objective ? { objective } : {}),
      ...(tokenBudget !== undefined ? { tokenBudget } : {}),
    };
  }
  const budget = typeof tokenBudget === 'number' ? { tokenBudget } : {};
  if (action === 'resume') {
    if (objective) return { error: 'Use /goal update to revise the objective before resuming.' };
    return { action, ...budget };
  }
  if (!objective) return { error: 'objective is required' };
  return { action: 'create', objective, ...budget };
}

function formatGoalStatus(
  goal:
    | { objective: string; status: string; tokenBudget?: number | null; tokensUsed: number }
    | null
    | undefined,
): string {
  if (!goal) return 'No goal set. Use /goal <objective> [--tokens N] to create one.';
  const lines = [
    `Goal: ${goal.objective}`,
    `Status: ${goal.status}`,
    `Tokens used: ${goal.tokensUsed}`,
    goal.tokenBudget == null
      ? 'Token budget: none'
      : `Token budget: ${goal.tokenBudget} (remaining ${Math.max(0, goal.tokenBudget - goal.tokensUsed)})`,
  ];
  return lines.join('\n');
}

function goalHelp(): string {
  return [
    'Usage:',
    '  /goal <objective> [--tokens N]',
    '  /goal update [<objective>] [--tokens N|none]',
    '  /goal status',
    '  /goal pause',
    '  /goal resume [--tokens N]',
    '  /goal clear',
    '  /goal help',
  ].join('\n');
}

async function handleHostGoal(ctx: SlashHandlerContext): Promise<SlashHandlerResult> {
  const action = ctx.args[0]?.toLowerCase();
  if (action === 'help' || action === '--help' || action === '-h')
    return { ok: true, echo: true, message: goalHelp() };
  if (action === 'complete' || action === 'blocked')
    return {
      ok: false,
      message: 'The Host manages goal completion and blocking. Use /goal pause to suspend it.',
    };
  const command = parseGoalCommand(ctx.args);
  if ('error' in command) return { ok: false, message: `${goalHelp()}\n${command.error}` };
  const goal = await runtimeHostAdapter.sessionGoal(ctx.sessionId, command);
  const message = command.action === 'clear' ? 'Goal cleared.' : formatGoalStatus(goal);
  return { ok: true, echo: true, message };
}

export const BUILTIN_SLASH_COMMANDS: readonly SlashCommandDef[] = [
  {
    name: 'work-mode',
    description: 'Read work mode or select Agent or Coding before the first run',
    argsHint: '[agent|coding]',
    source: 'builtin',
    handler: async ({ sessionId, args }) => {
      const session = kodaxHost.get(sessionId);
      if (session?.surface !== 'code')
        return { ok: false, message: 'Work modes require a Coder Host session.' };
      const mode = args[0];
      if (args.length > 1 || (mode !== undefined && !['agent', 'coding', 'script'].includes(mode)))
        return { ok: false, message: 'Usage: /work-mode [agent|coding]' };
      const current = await runtimeHostAdapter.readWorkMode(sessionId);
      // Compatibility alias (FEATURE_330 / ADR-101): `/work-mode script` maps to Coding + Script tool mode.
      const requestedWorkMode = mode === 'script' ? 'coding' : mode;
      if (requestedWorkMode !== undefined && current.locked && requestedWorkMode !== current.workMode)
        return {
          ok: false,
          message:
            'Work mode is fixed for this conversation. Start a new session to choose another mode.',
        };
      let selected = current;
      if (requestedWorkMode === 'agent' || requestedWorkMode === 'coding') {
        if (requestedWorkMode !== current.workMode) {
          selected = await runtimeHostAdapter.updateWorkMode({
            sessionId,
            workMode: requestedWorkMode,
            expectedRevision: selected.revision,
          });
        }
        if (mode === 'script' && selected.toolMode !== 'script') {
          selected = await runtimeHostAdapter.updateToolMode({
            sessionId,
            toolMode: 'script',
            expectedRevision: selected.revision,
          });
        }
      }
      return {
        ok: true,
        echo: true,
        message: `Work mode: ${selected.workMode} (tool mode: ${selected.toolMode})`,
      };
    },
  },
  {
    name: 'script',
    description: 'Show or toggle orthogonal Script tool orchestration mode (on = script, off = direct)',
    argsHint: '[on|off]',
    source: 'builtin',
    handler: async ({ sessionId, args }) => {
      const session = kodaxHost.get(sessionId);
      if (!session) return { ok: false, message: `session not found: ${sessionId}` };
      const raw = args[0]?.toLowerCase();
      if (
        args.length > 1 ||
        (raw !== undefined && !['on', 'off', 'script', 'direct'].includes(raw))
      ) {
        return { ok: false, message: 'Usage: /script [on|off]' };
      }
      const current = await runtimeHostAdapter.readWorkMode(sessionId);
      if (raw === undefined) {
        return {
          ok: true,
          echo: true,
          message: `Tool mode: ${current.toolMode} (${current.toolMode === 'script' ? 'Script on' : 'Direct'})`,
        };
      }
      const toolMode = raw === 'on' || raw === 'script' ? 'script' : 'direct';
      const selected =
        toolMode === current.toolMode
          ? current
          : await runtimeHostAdapter.updateToolMode({
              sessionId,
              toolMode,
              expectedRevision: current.revision,
            });
      return {
        ok: true,
        echo: true,
        message: `Tool mode: ${selected.toolMode} (${selected.toolMode === 'script' ? 'Script on' : 'Direct'})`,
      };
    },
  },
  {
    name: 'mode',
    description: 'Show or switch permission mode',
    argsHint: '[plan|accept-edits|auto|full-access]',
    source: 'builtin',
    handler: async (ctx) => {
      const target = ctx.args[0] === 'auto-in-project' ? 'auto' : ctx.args[0];
      const session = kodaxHost.get(ctx.sessionId);
      if (!session) return { ok: false, message: `session not found: ${ctx.sessionId}` };
      if (!target) {
        return {
          ok: true,
          message: `Current mode: ${session.permissionMode}\nUsage: /mode [${PERMISSION_MODES.join('|')}]`,
          echo: true,
        };
      }
      if (!isPermissionMode(target)) {
        return {
          ok: false,
          message: `unknown mode '${target}'; valid: ${PERMISSION_MODES.join(', ')}`,
        };
      }
      return commitRuntimeSlashMutation(
        ctx.sessionId,
        () => kodaxHost.setPermissionMode(ctx.sessionId, target),
        `mode -> ${target}`,
      );
    },
  },

  {
    name: 'provider',
    description: 'Show or switch provider (must exist in catalog or custom)',
    argsHint: '[provider-id[/model]]',
    source: 'builtin',
    handler: async (ctx) => {
      const session = kodaxHost.get(ctx.sessionId);
      if (!session) return { ok: false, message: `session not found: ${ctx.sessionId}` };
      const target = ctx.args[0];
      if (!target) {
        await providerConfigStore.load();
        const custom = providerConfigStore.listCustom().map((p) => p.id);
        return {
          ok: true,
          message: [
            `Current provider: ${session.provider}${session.model ? ` / ${session.model}` : ''}`,
            'Usage: /provider [provider-id[/model]]',
            `Custom providers: ${custom.length ? custom.join(', ') : '(none)'}`,
          ].join('\n'),
          echo: true,
        };
      }
      const slashIdx = target.indexOf('/');
      const targetProvider = slashIdx >= 0 ? target.slice(0, slashIdx) : target;
      const targetModel = slashIdx >= 0 ? target.slice(slashIdx + 1) : undefined;
      if (!targetProvider || targetModel === '') {
        return { ok: false, message: 'Usage: /provider <provider-id[/model]>' };
      }
      // 走 session.setProvider 等价的 catalog 检查 (review F008 C1-sec)
      let shouldRefreshCustomRegistry = false;
      let kodaxCustomProviders: Awaited<ReturnType<typeof loadKodaxCustomProviders>> = [];
      if (!isBuiltinId(targetProvider)) {
        await providerConfigStore.load();
        const existsInSpaceStore = Boolean(providerConfigStore.getCustom(targetProvider));
        kodaxCustomProviders = await loadKodaxCustomProviders();
        const existsInKodaxConfig = kodaxCustomProviders.some((p) => p.id === targetProvider);
        if (!existsInSpaceStore && !existsInKodaxConfig) {
          return { ok: false, message: `unknown providerId: ${targetProvider}` };
        }
        shouldRefreshCustomRegistry = true;
      }
      if (shouldRefreshCustomRegistry) {
        await registerKodaxCustomProviders(providerConfigStore.listCustom());
      }
      const providerInfo = getBuiltin(targetProvider);
      const effectiveTargetModel =
        targetModel ?? providerDescriptor(targetProvider, kodaxCustomProviders)?.defaultModel;
      if (
        targetModel &&
        providerInfo?.models?.length &&
        !providerInfo.models.includes(targetModel)
      ) {
        return {
          ok: false,
          message: `Unknown model "${targetModel}" for provider ${targetProvider}.\nAvailable: ${providerInfo.models.join(', ')}`,
        };
      }
      return commitRuntimeSlashMutation(
        ctx.sessionId,
        () => {
          const providerOk = kodaxHost.setProvider(ctx.sessionId, targetProvider);
          return providerOk && kodaxHost.setModel(ctx.sessionId, effectiveTargetModel);
        },
        `provider -> ${targetProvider}${targetModel ? ` / ${targetModel}` : ''}`,
      );
    },
  },

  {
    name: 'reasoning',
    aliases: ['reason'],
    description: 'Show or switch reasoning mode',
    argsHint: '[SDK effort]',
    source: 'builtin',
    handler: async (ctx) => {
      const session = kodaxHost.get(ctx.sessionId);
      if (!session) return { ok: false, message: `session not found: ${ctx.sessionId}` };
      const target = ctx.args[0];
      if (!target) {
        return {
          ok: true,
          message: `Reasoning mode: ${session.reasoningMode}\nUsage: /reasoning <SDK effort>; common: ${REASONING_EXAMPLES.join(', ')}`,
          echo: true,
        };
      }
      const normalizedTarget = parseReasoningMode(target);
      if (!normalizedTarget) {
        return {
          ok: false,
          message: `invalid reasoning effort token '${target}'`,
        };
      }
      return commitRuntimeSlashMutation(
        ctx.sessionId,
        () => kodaxHost.setReasoningMode(ctx.sessionId, normalizedTarget),
        `reasoning -> ${normalizedTarget}`,
      );
    },
  },

  {
    name: 'model',
    aliases: ['m'],
    description: 'Show or switch provider/model. Use /model default to clear the model override.',
    argsHint: '[provider[/model] | /model | default | list]',
    source: 'builtin',
    handler: async (ctx) => {
      const target = ctx.args[0];
      const session = kodaxHost.get(ctx.sessionId);
      if (!session) return { ok: false, message: `session not found: ${ctx.sessionId}` };

      // Provider model list 来自 built-in catalog（已在启动期从 SDK init）。
      // 未识别的 provider id（custom_xxx）→ providerInfo = undefined，退化为"接受任意 string"
      // 不阻塞用户；成功时校验 + 给"did you mean"提示。
      const providerId = session.provider;
      const providerInfo = (() => {
        const b = getBuiltin(providerId);
        return b ? { defaultModel: b.defaultModel, models: b.models ?? [] } : null;
      })();

      if (!target) {
        // 无参数: 列出当前 provider 下的可用 model + 当前选中值
        const currentModel = session.model ?? providerInfo?.defaultModel ?? '(provider default)';
        const list = providerInfo?.models ?? [];
        if (list.length === 0) {
          return {
            ok: true,
            message: `Usage: /model [provider[/model] | /model | default | list]\nCurrent: ${currentModel} (no model list for provider ${providerId})`,
            echo: true,
          };
        }
        return {
          ok: true,
          message: [
            'Usage: /model [provider[/model] | /model | default | list]',
            `Current: ${currentModel}`,
            `Available for ${providerId}:`,
            ...list.map((m) => `  • ${m}${m === currentModel ? ' ← current' : ''}`),
          ].join('\n'),
          echo: true,
        };
      }

      // 'list' 等价于无参 — 输出可用 model 列表。OpenRouter 这种 provider 可能给 200+ model,
      // 输出超 2048 字符 schema 上限会被 envelope 拒。取前 30 个 + 提示总数。
      if (target === 'list') {
        const list = providerInfo?.models ?? [];
        if (list.length === 0) {
          return { ok: false, message: `No model list available for provider ${providerId}` };
        }
        const currentModel = session.model ?? providerInfo?.defaultModel;
        const MAX_DISPLAY = 30;
        const shown = list.slice(0, MAX_DISPLAY);
        const overflow = list.length - shown.length;
        return {
          ok: true,
          message: [
            `Models for ${providerId} (${list.length} total):`,
            ...shown.map((m) => `  • ${m}${m === currentModel ? ' ← current' : ''}`),
            ...(overflow > 0
              ? [`  … +${overflow} more (use /model <name> to switch directly)`]
              : []),
            `(use /model <name> to switch, /model default to clear)`,
          ].join('\n'),
          echo: true,
        };
      }

      // 'default' 清除 override
      const isClear = target === 'default';
      if (isClear) {
        return commitModelSlashMutation(
          ctx.sessionId,
          () => kodaxHost.setModel(ctx.sessionId, undefined),
          'model -> provider default (cleared override)',
        );
      }

      if (target.startsWith('/')) {
        const targetModel = target.slice(1);
        if (!targetModel) return { ok: false, message: 'Usage: /model /<model-name>' };
        if (
          providerInfo &&
          providerInfo.models.length > 0 &&
          !providerInfo.models.includes(targetModel)
        ) {
          return {
            ok: false,
            message: `Unknown model "${targetModel}" for provider ${providerId}.\nAvailable: ${providerInfo.models.join(', ')}`,
          };
        }
        return commitModelSlashMutation(
          ctx.sessionId,
          () => kodaxHost.setModel(ctx.sessionId, targetModel),
          `model -> ${providerId}/${targetModel} (applies on next send)`,
        );
      }

      if (target.includes('/')) {
        const slashIdx = target.indexOf('/');
        const targetProvider = target.slice(0, slashIdx);
        const targetModel = target.slice(slashIdx + 1);
        if (!targetProvider || !targetModel)
          return { ok: false, message: 'Usage: /model <provider>/<model>' };
        if (!isBuiltinId(targetProvider)) {
          await providerConfigStore.load();
          const existsInSpaceStore = Boolean(providerConfigStore.getCustom(targetProvider));
          const existsInKodaxConfig = (await loadKodaxCustomProviders()).some(
            (p) => p.id === targetProvider,
          );
          if (!existsInSpaceStore && !existsInKodaxConfig) {
            return { ok: false, message: `unknown providerId: ${targetProvider}` };
          }
          await registerKodaxCustomProviders(providerConfigStore.listCustom());
        }
        const targetProviderInfo = getBuiltin(targetProvider);
        if (
          targetProviderInfo?.models?.length &&
          !targetProviderInfo.models.includes(targetModel)
        ) {
          return {
            ok: false,
            message: `Unknown model "${targetModel}" for provider ${targetProvider}.\nAvailable: ${targetProviderInfo.models.join(', ')}`,
          };
        }
        return commitModelSlashMutation(
          ctx.sessionId,
          () => {
            const providerOk = kodaxHost.setProvider(ctx.sessionId, targetProvider);
            return providerOk && kodaxHost.setModel(ctx.sessionId, targetModel);
          },
          `model -> ${targetProvider}/${targetModel} (applies on next send)`,
        );
      }

      if (isBuiltinId(target)) {
        return commitModelSlashMutation(
          ctx.sessionId,
          () => {
            const providerOk = kodaxHost.setProvider(ctx.sessionId, target);
            return providerOk && kodaxHost.setModel(ctx.sessionId, undefined);
          },
          `provider -> ${target} (model cleared to provider default)`,
        );
      }

      // 真实 model 名 — 校验在可用列表里。如果 provider 没暴露列表则放过 (保守 fallback)。
      if (providerInfo && providerInfo.models.length > 0 && !providerInfo.models.includes(target)) {
        // 简单 prefix-match suggest 一个最接近的
        const lower = target.toLowerCase();
        const suggestion =
          providerInfo.models.find((m) => m.toLowerCase().startsWith(lower)) ??
          providerInfo.models.find((m) => m.toLowerCase().includes(lower));
        return {
          ok: false,
          message: [
            `Unknown model "${target}" for provider ${providerId}.`,
            suggestion ? `Did you mean: ${suggestion}?` : '',
            `Available: ${providerInfo.models.join(', ')}`,
          ]
            .filter(Boolean)
            .join('\n'),
        };
      }

      return commitModelSlashMutation(
        ctx.sessionId,
        () => kodaxHost.setModel(ctx.sessionId, target),
        `model -> ${target} (applies on next send)`,
      );
    },
  },

  {
    name: 'thinking',
    aliases: ['think', 't'],
    description: 'Show or change thinking/reasoning output for next turn.',
    argsHint: '[on|off|<SDK effort>]',
    source: 'builtin',
    handler: async (ctx) => {
      const target = ctx.args[0];
      const session = kodaxHost.get(ctx.sessionId);
      if (!session) return { ok: false, message: `session not found: ${ctx.sessionId}` };
      if (!target) {
        return {
          ok: true,
          message: `Thinking: ${session.thinking === undefined ? 'default' : session.thinking ? 'on' : 'off'}\nReasoning mode: ${session.reasoningMode}\nUsage: /thinking [on|off|<SDK effort>]; common: ${REASONING_EXAMPLES.join(', ')}`,
          echo: true,
        };
      }
      const normalizedTarget = parseReasoningMode(target);
      if (normalizedTarget === 'on' || normalizedTarget === 'off') {
        return commitRuntimeSlashMutation(
          ctx.sessionId,
          () => {
            const thinkingOk = kodaxHost.setThinking(ctx.sessionId, normalizedTarget === 'on');
            return (
              thinkingOk &&
              kodaxHost.setReasoningMode(ctx.sessionId, normalizedTarget === 'on' ? 'auto' : 'off')
            );
          },
          `thinking -> ${normalizedTarget}; reasoning -> ${normalizedTarget === 'on' ? 'auto' : 'off'} (applies on next send)`,
        );
      }
      if (normalizedTarget) {
        return commitRuntimeSlashMutation(
          ctx.sessionId,
          () => kodaxHost.setReasoningMode(ctx.sessionId, normalizedTarget),
          `reasoning -> ${normalizedTarget} (applies on next send)`,
        );
      }
      return {
        ok: false,
        message: `Usage: /thinking [on|off|<SDK effort>]; common: ${REASONING_EXAMPLES.join(', ')}`,
      };
    },
  },

  {
    name: 'clear',
    description: 'Clear the conversation and continue in a new session (current chat remains in Recents)',
    source: 'builtin',
    handler: async (ctx) => {
      // The transcript is the Host Product view, which cannot be wiped; like the KodaX CLI,
      // clearing moves to a fresh session and the cleared one stays resumable.
      if (!kodaxHost.get(ctx.sessionId)) {
        return { ok: false, message: `session not found: ${ctx.sessionId}` };
      }
      return { ok: true, message: '__action__:new-session', echo: false };
    },
  },

  {
    name: 'agent-mode',
    aliases: ['am'],
    description: 'Use AMA adaptive multi-agent mode',
    argsHint: '[ama]',
    source: 'builtin',
    handler: async (ctx) => {
      const session = kodaxHost.get(ctx.sessionId);
      if (!session) return { ok: false, message: `session not found: ${ctx.sessionId}` };
      const raw = ctx.args[0];
      if (!raw) {
        return {
          ok: true,
          message: 'Agent mode: AMA\nUsage: /agent-mode [ama]',
          echo: true,
        };
      }
      const parsed = normalizeAgentMode(raw);
      if (parsed === 'retired') {
        return {
          ok: false,
          message:
            raw.toLowerCase() === 'sa'
              ? 'SA has been retired in Space; use AMA.'
              : 'AMAW was retired in KodaX 0.7.72; use AMA. Workflow remains available through explicit Workflow intent, /workflow, named patterns, and SDK requests.',
        };
      }
      if (!parsed) {
        return {
          ok: false,
          message: `unknown agent mode '${raw}'; valid: ${AGENT_MODES.join(', ')}, toggle`,
        };
      }
      const target = parsed === 'toggle' ? nextAgentMode(session.agentMode) : parsed;
      return commitRuntimeSlashMutation(
        ctx.sessionId,
        () => kodaxHost.setAgentMode(ctx.sessionId, target),
        `agent mode -> ${target}`,
      );
    },
  },

  {
    name: 'workflow',
    description: 'Run and inspect workflows for the current session',
    argsHint: WORKFLOW_ARG_HINT,
    source: 'builtin',
    handler: async (ctx) => {
      const session = kodaxHost.get(ctx.sessionId);
      const launchSession = sessionToLaunchSession(session);
      if (!session || !launchSession)
        return { ok: false, message: `session not found: ${ctx.sessionId}` };

      const invocation = parseWorkflowInvocation(ctx.args);
      if (invocation.kind === 'retired')
        return {
          ok: false,
          message:
            'Workflow is a single-use operation in Space. Use /workflow create or explicitly start a definition; saved definitions and conversation results are retained without management actions.',
        };

      if (invocation.kind === 'help') {
        return { ok: true, message: workflowHelp(), echo: true };
      }

      if (invocation.kind === 'list') {
        const library = await workflowController.listLibrary(session.projectRoot);
        const lines = ['Available workflows:'];
        if (library.builtin.length > 0) {
          lines.push('Built-in:');
          lines.push(
            ...library.builtin
              .slice(0, 12)
              .map((w) => `  ${w.name}${w.description ? ` - ${w.description}` : ''}`),
          );
        }
        if (library.patterns.length > 0) {
          lines.push('Pattern templates:');
          lines.push(
            ...library.patterns
              .slice(0, 12)
              .map((w) => `  ${w.name} (${w.pattern}) - ${w.description}`),
          );
        }
        if (library.saved.length > 0) {
          lines.push('Saved:');
          lines.push(
            ...library.saved
              .slice(0, 12)
              .map(
                (w) =>
                  `  ${w.name}${w.source ? ` (${w.source}${w.execution ? `, ${w.execution}` : ''})` : ''} - ${w.path}`,
              ),
          );
        }
        if (
          library.builtin.length === 0 &&
          library.patterns.length === 0 &&
          library.saved.length === 0
        ) {
          lines.push('  none found');
        }
        lines.push('Run with: /workflow <name> [args]');
        return { ok: true, message: compactSlashMessage(lines.join('\n')), echo: true };
      }

      if (invocation.kind === 'runs') {
        const options = parseWorkflowRunsOptions(invocation.rawArgs);
        if (options.error)
          return {
            ok: false,
            message: `Usage: /workflow runs [--all] [--limit N]\n${options.error}`,
          };
        const runs = workflowRunsForSession(ctx.sessionId);
        if (runs.length === 0) {
          return { ok: true, message: 'No workflow runs for this session.', echo: true };
        }
        const shown = options.all ? runs : runs.slice(0, options.limit);
        const overflow =
          !options.all && runs.length > shown.length
            ? [`... ${runs.length - shown.length} more; use /workflow runs --all`]
            : [];
        return {
          ok: true,
          message: compactSlashMessage(
            ['Workflow runs:', ...shown.map(formatWorkflowRun), ...overflow].join('\n'),
          ),
          echo: true,
        };
      }

      if (invocation.kind === 'show') {
        const selected = invocation.runId
          ? findWorkflowRun(ctx.sessionId, invocation.runId)
          : latestWorkflowRun(ctx.sessionId);
        if (!selected) return { ok: false, message: 'No workflow run found for this session.' };
        if (selected.sessionId !== ctx.sessionId) {
          return {
            ok: false,
            message: `workflow run does not belong to this session: ${selected.runId}`,
          };
        }
        return {
          ok: true,
          message: compactSlashMessage(workflowRunDetails(selected, invocation.full === true)),
          echo: true,
        };
      }

      if (
        invocation.kind === 'pause' ||
        invocation.kind === 'resume' ||
        invocation.kind === 'stop'
      ) {
        if (invocation.kind !== 'stop' && !invocation.runId) {
          return { ok: false, message: `Usage: /workflow ${invocation.kind} <runId>` };
        }
        const selected = invocation.runId
          ? findWorkflowRun(ctx.sessionId, invocation.runId)
          : latestWorkflowRun(ctx.sessionId, true);
        if (!selected) return { ok: false, message: 'No workflow run found for this session.' };
        if (selected.sessionId !== ctx.sessionId) {
          return {
            ok: false,
            message: `workflow run does not belong to this session: ${selected.runId}`,
          };
        }
        const ok =
          invocation.kind === 'stop'
            ? await workflowController.stop(selected.runId, 'stopped from /workflow')
            : invocation.kind === 'pause'
              ? await workflowController.pause(selected.runId)
              : await workflowController.resume(selected.runId);
        return ok
          ? { ok: true, message: `workflow ${invocation.kind}: ${selected.runId}`, echo: true }
          : { ok: false, message: `workflow ${invocation.kind} failed: ${selected.runId}` };
      }

      if (invocation.kind === 'create') {
        if (!invocation.request) return { ok: false, message: 'Usage: /workflow create <request>' };
        const result = await workflowController.createGeneratedWorkflow(
          invocation.request,
          launchSession,
        );
        return 'error' in result
          ? { ok: false, message: result.error }
          : { ok: true, message: `workflow started: generated (${result.runId})`, echo: true };
      }

      const library = await workflowController.listLibrary(session.projectRoot);
      const targetName = invocation.name;
      const targetLower = targetName.toLowerCase();
      const builtin = library.builtin.find(
        (w) => w.name === targetName || w.name.toLowerCase() === targetLower,
      );
      const saved = library.saved.find(
        (w) =>
          w.name === targetName || w.name.toLowerCase() === targetLower || w.path === targetName,
      );
      if (!builtin && !saved) {
        // SDK parity (FEATURE_246 / ADR-047): `/workflow <free text>` whose first
        // word is neither a subcommand nor a known builtin/saved name is shorthand
        // for `create` — author a workflow from the request rather than hard-failing
        // as "not found". (In an AMA session, authoring natural-language workflow
        // requests to the Worker via run_workflow is the richer scout-then-author
        // path; this host command uses the SDK generator, its sanctioned fallback.)
        const request = `${targetName} ${invocation.rawArgs}`.trim();
        const created = await workflowController.createGeneratedWorkflow(request, launchSession);
        return 'error' in created
          ? { ok: false, message: created.error }
          : { ok: true, message: `workflow started: generated (${created.runId})`, echo: true };
      }

      const result = await workflowController.start({
        target: builtin ? builtin.name : saved!.path,
        source: builtin ? 'builtin' : 'saved',
        args: parseWorkflowArgs(invocation.rawArgs),
        session: launchSession,
      });
      if ('error' in result) return { ok: false, message: result.error };
      return {
        ok: true,
        message: `workflow started: ${builtin?.name ?? saved!.name} (${result.runId})`,
        echo: true,
      };
    },
  },

  {
    name: 'new',
    description: 'Start a new session in the current project (current chat remains in Recents)',
    source: 'builtin',
    handler: async (ctx) => {
      // 实际"新建 session"动作在 renderer 端做（需要 provider/reasoningMode 等当前
      // pending 值）。slash 这里只 echo 一个 system_notice，renderer 监听 message 含
      // `__action__:new-session` 触发 LeftSidebar.handleNewSession 等价逻辑。
      if (!kodaxHost.get(ctx.sessionId)) {
        return { ok: false, message: `session not found: ${ctx.sessionId}` };
      }
      return {
        ok: true,
        message: '__action__:new-session',
        echo: false,
      };
    },
  },

  {
    name: 'copy',
    description: 'Copy the last assistant message to clipboard (renderer handles)',
    source: 'builtin',
    handler: async (ctx) => {
      if (!kodaxHost.get(ctx.sessionId)) {
        return { ok: false, message: `session not found: ${ctx.sessionId}` };
      }
      // renderer 端 SlashCommandPopover/onSlashPick 监听到 __action__:copy-last 时执行 clipboard 拷贝
      return { ok: true, message: '__action__:copy-last', echo: false };
    },
  },

  {
    name: 'cost',
    description: 'Show recorded session token usage (no monetary estimate)',
    source: 'builtin',
    handler: async (ctx) => {
      const s = kodaxHost.get(ctx.sessionId);
      if (!s) return { ok: false, message: `session not found: ${ctx.sessionId}` };
      // 本地汇总 iter / token 数据走 renderer (它有 events buffer)；main 端
      // 没有 token 累加器，发个 action 让 renderer 自己渲染。
      return { ok: true, message: '__action__:show-cost', echo: false };
    },
  },

  {
    name: 'compact',
    description: 'Compact the current persisted session now',
    argsHint: '[instructions]',
    source: 'builtin',
    handler: async (ctx) => {
      const s = kodaxHost.get(ctx.sessionId);
      if (!s) return { ok: false, message: `session not found: ${ctx.sessionId}` };
      const instructions = ctx.args.join(' ').trim();
      const result = await kodaxHost.requestCompact(ctx.sessionId, instructions);
      if (!result.ok) {
        return { ok: false, message: result.reason ?? 'Compaction failed.' };
      }
      if (!result.compacted) {
        return {
          ok: true,
          message: `Compaction skipped${result.reason ? `: ${result.reason}` : '.'}`,
          echo: true,
        };
      }
      const tokensBefore = result.tokensBefore ?? 0;
      const tokensAfter = result.tokensAfter ?? 0;
      const reductionPercent =
        tokensBefore > 0 ? Math.max(0, ((tokensBefore - tokensAfter) / tokensBefore) * 100) : 0;
      return {
        ok: true,
        message: `Compacted context: ${tokensBefore.toLocaleString('en-US')} → ${tokensAfter.toLocaleString('en-US')} tokens (${reductionPercent.toFixed(1)}% reduction).`,
        echo: true,
        marker: { kind: 'compaction', tokensBefore, tokensAfter },
      };
    },
  },

  {
    name: 'tree',
    description: 'Show current session fork lineage tree',
    source: 'builtin',
    handler: async (ctx) => {
      if (!kodaxHost.get(ctx.sessionId)) {
        return { ok: false, message: `session not found: ${ctx.sessionId}` };
      }
      return { ok: true, message: '__action__:show-tree', echo: false };
    },
  },

  {
    name: 'history',
    aliases: ['hist'],
    description: 'List user messages in current session',
    source: 'builtin',
    handler: async (ctx) => {
      if (!kodaxHost.get(ctx.sessionId)) {
        return { ok: false, message: `session not found: ${ctx.sessionId}` };
      }
      return { ok: true, message: '__action__:show-history', echo: false };
    },
  },

  {
    name: 'help',
    aliases: ['h', '?'],
    description: 'List all available slash commands',
    argsHint: '[command]',
    source: 'builtin',
    handler: async (ctx) => {
      const cmds = listSlashCommands();
      const topic = ctx.args[0]?.toLowerCase();
      if (topic) {
        const cmd = cmds.find((c) => c.name === topic || c.aliases?.includes(topic));
        if (!cmd) {
          return {
            ok: false,
            message: `Unknown help topic: ${topic}\nUse /help to list available commands.`,
          };
        }
        return {
          ok: true,
          message: formatSlashCommandUsage(cmd),
          echo: true,
        };
      }
      // 把命令列表当 message 文本返回——renderer 渲染时按行 split 显示
      const lines = cmds.map(formatSlashCommandUsage);
      return {
        ok: true,
        message: compactSlashMessage(`Available commands (${cmds.length}):\n${lines.join('\n')}`),
        echo: true,
      };
    },
  },

  {
    name: 'repointel',
    aliases: ['ri'],
    description: 'Inspect KodaX repo-intelligence status and prewarm',
    argsHint: '[status|warm]',
    source: 'builtin',
    handler: async (ctx) => {
      const session = kodaxHost.get(ctx.sessionId);
      if (!session) {
        return { ok: false, message: `session not found: ${ctx.sessionId}` };
      }
      const detailMode = ctx.args[0]?.toLowerCase();
      if (!detailMode || detailMode === 'status' || detailMode === 'doctor') {
        return { ok: true, message: '__action__:show-repointel-status', echo: false };
      }
      if (detailMode === 'warm') {
        // Repo-intelligence is a licensed capability — don't prewarm the built-in engine
        // without an active license (matches the run gate + chip lock). Fail-closed via
        // repo-intel-gate.ts.
        if (!(await isRepoIntelEntitled())) {
          return {
            ok: true,
            message:
              '[repointel] repo-intelligence is a licensed capability. Activate a license (Settings → License) to enable prewarm and repo-aware assistance.',
            echo: true,
          };
        }
        const status = await runtimeHostAdapter.inspectRepoIntelligence(ctx.sessionId, true);
        return {
          ok: true,
          echo: true,
          message: `[repointel] Host status=${status.status}, initialized=${status.initialized}, effective=${status.effectiveEngine}.${status.warnings.length ? '\n' + status.warnings.join('\n') : ''}`,
        };
      }
      if (detailMode === 'mode' || detailMode === 'endpoint' || detailMode === 'bin') {
        return {
          ok: true,
          message: `[repointel] ${detailMode} is read-only in Space. Manage it through KodaX config.`,
          echo: true,
        };
      }
      return { ok: true, message: '__action__:show-repointel-status', echo: false };
    },
  },

  {
    name: 'doctor',
    description: 'Diagnose providers (key configured + HTTP probe + context window)',
    source: 'builtin',
    handler: async () => {
      // renderer 端汇总 provider.list + provider.test 结果做诊断报告
      return { ok: true, message: '__action__:show-doctor', echo: false };
    },
  },

  {
    name: 'status',
    aliases: ['info', 'ctx'],
    description: 'Show current session status',
    argsHint: '[workspace|worktree|runtime|peers]',
    source: 'builtin',
    handler: async (ctx) => {
      const detailMode = ctx.args[0]?.toLowerCase();
      if (detailMode === 'peers') {
        return shellAction('show-status');
      }
      const session = kodaxHost.get(ctx.sessionId);
      if (!session) return { ok: false, message: `session not found: ${ctx.sessionId}` };
      const lines = [
        'Session Status:',
        `  Provider:    ${session.provider}${session.model ? ` / ${session.model}` : ''}`,
        `  Permission:  ${session.permissionMode}`,
        `  Reasoning:   ${session.reasoningMode}`,
        `  Thinking:    ${session.thinking === undefined ? 'default' : session.thinking ? 'on' : 'off'}`,
        `  Agent Mode:  ${session.agentMode.toUpperCase()}`,
        `  Session ID:  ${session.sessionId}`,
        `  Surface:     ${session.surface}`,
        `  Project:     ${session.projectRoot}`,
        `  Created:     ${new Date(session.createdAt).toISOString()}`,
        `  Last Active: ${new Date(session.lastActivityAt).toISOString()}`,
      ];
      if (session.parentSessionId) lines.push(`  Parent:      ${session.parentSessionId}`);
      if (session.forkPointTurnIdx !== undefined)
        lines.push(`  Fork point:  ${session.forkPointTurnIdx}`);
      if (detailMode === 'workspace' || detailMode === 'worktree' || detailMode === 'runtime') {
        lines.push('  Runtime:     KodaX Space desktop host');
      }
      lines.push('  Peers:       use /status peers');
      return { ok: true, message: lines.join('\n'), echo: true };
      // renderer 调 session.listRunning + 输出格式化的 peer 列表
    },
  },

  {
    name: 'review',
    description: 'Insert a review template + current uncommitted diff for LLM review',
    source: 'builtin',
    handler: async () => {
      // renderer 端拉 git diff (project.gitDiff IPC) → 拼模板 → 塞入输入框
      // SDK 的 runLlmReview 是给 self-modify handler 安全审查用的 (FEATURE_088 capability whitelist),
      // 对 Space 用户场景不适用; 这里实现 user-facing /review = "review my changes" 助手。
      return { ok: true, message: '__action__:insert-review-template', echo: false };
    },
  },

  {
    name: 'auto',
    aliases: ['a'],
    description: 'Switch the current session to auto permission mode',
    source: 'builtin',
    handler: async (ctx) => {
      const session = kodaxHost.get(ctx.sessionId);
      if (!session) return { ok: false, message: `session not found: ${ctx.sessionId}` };
      return commitRuntimeSlashMutation(
        ctx.sessionId,
        () => kodaxHost.setPermissionMode(ctx.sessionId, 'auto'),
        'mode -> auto (Auto[LLM])',
      );
    },
  },

  {
    name: 'fallback',
    description: 'Configure the child-task provider fallback chain',
    argsHint: '[status | <p1,p2,...> | off]',
    source: 'builtin',
    handler: async (ctx) => {
      const effective = await runtimeHostAdapter.readEffectiveRuntimeConfig();
      const configured = runtimeEffectiveEntry(effective, 'fallbackProviders');
      const current = fallbackChain(runtimeEffectiveValue(configured));
      const sub = ctx.args[0]?.toLowerCase();
      if (!sub || sub === 'status') {
        const status =
          current.length === 0
            ? 'Child-task provider fallback: off (no chain configured)'
            : `Child-task provider fallback: on\n  Order: ${current.join(' -> ')}`;
        return {
          ok: true,
          message: `${status}\n${runtimeEffectiveSourceNote(configured)}`,
          echo: true,
        };
      }
      if (sub === 'off' || sub === 'clear' || sub === 'none') {
        await runtimeHostAdapter.patchRuntimeConfig({ fallbackProviders: [] });
        return {
          ok: true,
          message: 'Child-task provider fallback disabled in persisted Coder daemon config.',
          echo: true,
        };
      }
      const chain = ctx.args
        .join(',')
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean);
      if (chain.length === 0) {
        return { ok: false, message: 'Usage: /fallback ark-coding,kimi-code (or /fallback off)' };
      }
      await runtimeHostAdapter.patchRuntimeConfig({ fallbackProviders: chain });
      return {
        ok: true,
        message: `Child-task fallback order: ${chain.join(' -> ')}\nSaved to persisted Coder daemon config.`,
        echo: true,
      };
    },
  },

  {
    name: 'stall-log',
    description: 'Show or toggle Stall Sidecar one-line logs',
    argsHint: '[on|off]',
    source: 'builtin',
    handler: async (ctx) => {
      const entry = runtimeEffectiveEntry(
        await runtimeHostAdapter.readEffectiveRuntimeConfig(),
        'stallLog',
      );
      const parsed = parseToggleValue(ctx.args[0]);
      if (!ctx.args[0]) {
        return {
          ok: true,
          message: `Stall Sidecar log: ${runtimeEffectiveToggle(entry) ? 'on' : 'off'}\n${runtimeEffectiveSourceNote(entry)}\nUsage: /stall-log [on|off]`,
          echo: true,
        };
      }
      if (!parsed) return { ok: false, message: 'Usage: /stall-log [on|off]' };
      await runtimeHostAdapter.patchRuntimeConfig({ stallLog: parsed === 'on' });
      return { ok: true, message: `Stall Sidecar log config saved: ${parsed}.`, echo: true };
    },
  },

  {
    name: 'goal',
    description: 'Manage the Host-persisted goal and measured usage for this session',
    argsHint:
      '[status | update [<objective>] [--tokens N|none] | pause | resume [--tokens N] | clear | help | <objective> [--tokens N]]',
    source: 'builtin',
    handler: async (ctx) => {
      if (!kodaxHost.get(ctx.sessionId)) {
        return { ok: false, message: `session not found: ${ctx.sessionId}` };
      }
      return handleHostGoal(ctx);
    },
  },

  {
    name: 'exit',
    aliases: ['quit', 'q', 'bye'],
    description: 'Close the KodaX Space window',
    source: 'builtin',
    handler: async () => shellAction('exit-app'),
  },

  {
    name: 'paste',
    description: 'Inspect pasted text stored by the composer',
    argsHint: '[list|show <id>|help]',
    source: 'builtin',
    handler: async (ctx) => {
      if (!kodaxHost.get(ctx.sessionId)) {
        return { ok: false, message: `session not found: ${ctx.sessionId}` };
      }
      const sub = ctx.args[0]?.toLowerCase();
      if (!sub || sub === 'help') {
        return {
          ok: true,
          message:
            'Usage: /paste list | /paste show <id>\nKodaX Space currently sends pasted text directly from the composer; no paste registry is exposed yet.',
          echo: true,
        };
      }
      if (sub === 'list') {
        return {
          ok: true,
          message:
            '[paste] No paste registry is active in KodaX Space yet. Text and images pasted in the composer are sent inline.',
          echo: true,
        };
      }
      if (sub === 'show') {
        return { ok: false, message: 'KodaX Space does not expose saved paste ids yet.' };
      }
      return { ok: false, message: 'Usage: /paste list | /paste show <id>' };
    },
  },

  {
    name: 'reload',
    description: 'Reload runtime context shown by Space panels',
    source: 'builtin',
    handler: async (ctx) => {
      if (!kodaxHost.get(ctx.sessionId)) {
        return { ok: false, message: `session not found: ${ctx.sessionId}` };
      }
      return shellAction('reload-context');
    },
  },

  {
    name: 'extensions',
    aliases: ['ext'],
    description: 'Show configured MCP/plugin extensions',
    argsHint: '[status|refresh|sdk [load]]',
    source: 'builtin',
    handler: async (ctx) => {
      if (!kodaxHost.get(ctx.sessionId)) {
        return { ok: false, message: `session not found: ${ctx.sessionId}` };
      }
      const sub = ctx.args[0]?.toLowerCase();
      if (sub === 'sdk' || sub === 'discover' || sub === 'discovery')
        return handleSdkExtensionsCommand(ctx);
      if (sub && sub !== 'status' && sub !== 'refresh') {
        return { ok: false, message: 'Usage: /extensions [status|refresh|sdk [load]]' };
      }
      return shellAction('show-extensions');
    },
  },

  {
    name: 'mcp',
    description: 'Show MCP server runtime status',
    argsHint: '[status|refresh]',
    source: 'builtin',
    handler: async (ctx) => {
      if (!kodaxHost.get(ctx.sessionId)) {
        return { ok: false, message: `session not found: ${ctx.sessionId}` };
      }
      const sub = ctx.args[0]?.toLowerCase();
      if (sub && sub !== 'status' && sub !== 'refresh') {
        return { ok: false, message: 'Usage: /mcp [status|refresh]' };
      }
      return shellAction('show-mcp');
    },
  },

  {
    name: 'recover',
    aliases: ['recovery'],
    description: 'Preview SDK session recovery for the current transcript',
    argsHint: 'seed [reason]|prompt [reason]|candidate <count> <error>',
    source: 'builtin',
    handler: handleRecoveryCommand,
  },

  {
    name: 'save',
    description: 'Save current session',
    source: 'builtin',
    handler: async (ctx) => {
      if (!kodaxHost.get(ctx.sessionId)) {
        return { ok: false, message: `session not found: ${ctx.sessionId}` };
      }
      return {
        ok: true,
        message:
          'Session is auto-saved by KodaX Space after each message. Current in-memory state is active.',
        echo: true,
      };
    },
  },

  {
    name: 'load',
    aliases: ['resume'],
    description: 'Load a session by id, or list sessions when no id is provided',
    argsHint: '[session-id]',
    source: 'builtin',
    handler: async (ctx) =>
      ctx.args[0] ? shellAction('load-session') : shellAction('list-sessions'),
  },

  {
    name: 'sessions',
    aliases: ['ls', 'list'],
    description: 'List recent sessions',
    source: 'builtin',
    handler: async () => shellAction('list-sessions'),
  },

  {
    name: 'delete',
    aliases: ['rm', 'del'],
    description: 'Delete a saved session',
    argsHint: '<session-id>',
    source: 'builtin',
    handler: async (ctx) => {
      const target = ctx.args[0];
      if (!target) return shellAction('list-sessions');
      if (target.toLowerCase() === 'all') {
        return {
          ok: false,
          message:
            '/delete all is intentionally not available from KodaX Space slash commands. Delete sessions individually.',
        };
      }
      return shellAction('delete-session');
    },
  },

  {
    name: 'fork',
    description: 'Fork a loaded turn into a new session (latest by default)',
    argsHint: '[turn]',
    source: 'builtin',
    handler: async (ctx) => {
      if (!kodaxHost.get(ctx.sessionId)) {
        return { ok: false, message: `session not found: ${ctx.sessionId}` };
      }
      return shellAction('fork-session');
    },
  },

  {
    name: 'rewind',
    description: 'Rewind the current session to a previous turn',
    argsHint: '[turn]',
    source: 'builtin',
    handler: async (ctx) => {
      if (!kodaxHost.get(ctx.sessionId)) {
        return { ok: false, message: `session not found: ${ctx.sessionId}` };
      }
      return shellAction('rewind-session');
    },
  },

  {
    name: 'skills',
    description: 'List available skills',
    source: 'builtin',
    handler: async (ctx) => {
      if (!kodaxHost.get(ctx.sessionId)) {
        return { ok: false, message: `session not found: ${ctx.sessionId}` };
      }
      return shellAction('list-skills');
    },
  },

  {
    name: 'skill',
    description: 'List skills; invoke a skill with /skill:<name> [args]',
    argsHint: '[:name] [args]',
    source: 'builtin',
    handler: async (ctx) => {
      if (!kodaxHost.get(ctx.sessionId)) {
        return { ok: false, message: `session not found: ${ctx.sessionId}` };
      }
      return shellAction('list-skills');
    },
  },

  {
    name: 'memory',
    description: 'Review and confirm the notes KodaX remembers',
    argsHint: '[list|candidates|show|approve|forget|open|help]',
    source: 'builtin',
    handler: handleMemoryCommand,
  },
];
