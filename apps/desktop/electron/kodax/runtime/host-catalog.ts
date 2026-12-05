/**
 * Pure projections from v2 Host answers back to the shapes Space already
 * exposes over IPC. v2 names times in UTC milliseconds and drops the ids a
 * client already knows; Space keeps ISO strings and boundary ids.
 */
import type { HostCallableMethod, HostCallResult, HostErrorCode } from '@kodax-ai/kodax/client';
import type { McpConnectMode, McpServerConfig, McpServerStatus } from '@kodax-ai/kodax/mcp';
import type { SdkCustomProviderConfig } from '../user-config.js';

export interface HostIntegrationDiagnostic {
  readonly code: 'invalid-config' | 'activation-failed' | 'watcher-degraded';
  readonly message: string;
  readonly time: string;
}

export interface HostIntegrationDomainStatus {
  readonly domain: 'mcp' | 'a2a' | 'extensions' | 'host';
  readonly path: string;
  readonly revision?: string;
  readonly source?: 'user' | 'legacy-user' | 'default';
  readonly lastReloadAt?: string;
  readonly diagnostic?: HostIntegrationDiagnostic;
  readonly watching: boolean;
}

export interface HostIntegrationHealth {
  readonly state: 'healthy' | 'degraded';
  readonly domains: readonly HostIntegrationDomainStatus[];
}

export interface HostSessionDiagnostics {
  readonly schemaVersion?: number;
  readonly runtimeId: string;
  readonly sessionId: string;
  readonly run: Readonly<
    Record<string, unknown> & {
      readonly errors?: readonly { readonly code: string; readonly message: string }[];
    }
  >;
  readonly [key: string]: unknown;
}

type Result<Method extends HostCallableMethod> = HostCallResult<Method, 'local'>;

type HostStats = Result<'stats.get'>['stats'];
type HostRequestFact = Result<'stats.requests'>['items'][number];
type HostToolFact = Result<'stats.tools'>['items'][number];
type HostMcpServer = Result<'mcp.server.list'>['items'][number];
type HostMcpServerTools = Result<'mcp.tool.list'>['items'][number];
type HostEffectiveConfig = Result<'config.get'>['effective'];
type HostRepoIntelligence = Result<'repo.intelligence.inspect'>;
type HostIntegrations = Result<'host.get'>['integrations'];
type HostUsage = NonNullable<HostRequestFact['usage']>;
export type HostSession = Result<'session.get'>['session'];

export interface HostBoundary {
  readonly runtimeId: string;
  readonly sessionId: string;
}

const iso = (ms: number): string => new Date(ms).toISOString();
const isoIfSet = (ms: number | undefined): string | undefined =>
  ms === undefined ? undefined : iso(ms);

/** Drops keys whose value is undefined, so strict IPC schemas see absent fields. */
function defined<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T;
}

/** Judges a v2 Host failure by its code and reason, never by its message. */
export function isHostError(error: unknown, code: HostErrorCode, reason?: string): boolean {
  if (typeof error !== 'object' || error === null || !('kodaxCode' in error)) return false;
  const failure = error as { readonly kodaxCode: unknown; readonly reason?: unknown };
  return failure.kodaxCode === code && (reason === undefined || failure.reason === reason);
}

/** v1 `catalog.resolveCommand` matched a name before an alias, ignoring case. */
export function findHostCommand<
  Command extends { readonly name: string; readonly aliases?: readonly string[] },
>(commands: readonly Command[], name: string): Command | undefined {
  const wanted = name.toLowerCase();
  return (
    commands.find((command) => command.name.toLowerCase() === wanted) ??
    commands.find((command) => command.aliases?.some((alias) => alias.toLowerCase() === wanted))
  );
}

export function projectHostStatistics(stats: HostStats, ids: HostBoundary) {
  const { usage, contexts, ...summary } = stats;
  return {
    ...summary,
    ...ids,
    usage: {
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      totalTokens: usage.totalTokens,
      cacheReadTokens: usage.cacheReadTokens ?? 0,
      cacheWriteTokens: usage.cacheWriteTokens ?? 0,
      thoughtTokens: usage.thoughtTokens ?? 0,
    },
    contexts: contexts.map((context) =>
      defined({
        ...context,
        ...ids,
        runId: context.target.runId,
        turnId: context.target.turnId,
        createdAt: iso(context.createdAt),
      }),
    ),
  };
}

function projectRequestUsage(usage: HostUsage | undefined) {
  if (usage === undefined) return undefined;
  const { cacheReadTokens, cacheWriteTokens, ...counted } = usage;
  return defined({
    ...counted,
    cachedReadTokens: cacheReadTokens,
    cachedWriteTokens: cacheWriteTokens,
  });
}

export function projectHostRequestFact(fact: HostRequestFact, ids: HostBoundary) {
  const {
    id,
    logicalId,
    previousId,
    startedAt,
    endedAt,
    usage,
    partialUsage: _partial,
    ...request
  } = fact;
  return defined({
    ...request,
    ...ids,
    requestId: id,
    logicalRequestId: logicalId,
    previousRequestId: previousId,
    startedAt: iso(startedAt),
    endedAt: isoIfSet(endedAt),
    usage: projectRequestUsage(usage),
  });
}

export function projectHostToolFact(fact: HostToolFact, ids: HostBoundary) {
  return {
    ...fact,
    ...ids,
    updatedAt: iso(fact.updatedAt),
    // v2 leaves out the record version; Space's sandbox schema still names v1.
    sandbox: fact.sandbox.map((sandbox) => ({ version: 1 as const, ...sandbox })),
  };
}

export function projectHostMcpServer(server: HostMcpServer): McpServerStatus {
  return defined({
    serverId: server.name,
    config: server.config as unknown as McpServerConfig,
    connect: server.connect as McpConnectMode,
    status: server.status as McpServerStatus['status'],
    resolvedTransport: server.transport,
    tools: server.tools,
    resources: server.resources,
    prompts: server.prompts,
    dirty: server.stale,
    cachedAt: server.cachedAt,
    lastError: server.lastError,
  });
}

/** v2 reports one unreachable server as `error` instead of failing the read; v1 threw. */
export function projectHostMcpTools(items: readonly HostMcpServerTools[], server: string) {
  const entry = items.find((item) => item.server === server);
  if (entry?.error !== undefined) throw new Error(entry.error);
  return defined({ serverId: server, tools: entry?.tools ?? [], cachedAt: entry?.cachedAt });
}

/** v2 sends a custom provider as an open record; Space keeps the SDK config type. */
export function asCustomProvider(
  record: Readonly<Record<string, unknown>>,
): SdkCustomProviderConfig {
  if (typeof record.name !== 'string' || typeof record.protocol !== 'string')
    throw new Error('Host returned a custom provider without a name or protocol.');
  return record as unknown as SdkCustomProviderConfig;
}

const CONFIG_APPLICATIONS = new Set(['immediate', 'next_run', 'extension_reload', 'restart']);
type ConfigApplication = 'immediate' | 'next_run' | 'extension_reload' | 'restart';

export function projectHostEffectiveConfig(effective: HostEffectiveConfig) {
  const application = effective.application
    ? (Object.fromEntries(
        Object.entries(effective.application).filter(([, timing]) =>
          CONFIG_APPLICATIONS.has(timing),
        ),
      ) as Readonly<Record<string, ConfigApplication>>)
    : undefined;
  return defined({
    entries: effective.entries,
    credentials: effective.credentials,
    application,
  });
}

function oneOf<Value extends string>(
  value: string,
  allowed: readonly Value[],
  field: string,
): Value {
  if ((allowed as readonly string[]).includes(value)) return value as Value;
  throw new Error(`Host repository diagnostics reported an unknown ${field}.`);
}

const ENGINES = ['off', 'light', 'full'] as const;

export function projectHostRepoIntelligence(status: HostRepoIntelligence, ids: HostBoundary) {
  return {
    configuredMode: oneOf(status.configuredMode, ['auto', ...ENGINES], 'configuredMode'),
    requestedMode: oneOf(status.requestedMode, ENGINES, 'requestedMode'),
    effectiveEngine: oneOf(status.effectiveEngine, ENGINES, 'effectiveEngine'),
    status: oneOf(status.status, ['disabled', 'ok', 'limited', 'unavailable', 'warming'], 'status'),
    initialized: status.initialized,
    warnings: status.warnings,
    workspaceRoot: status.workspaceRoot,
    ...ids,
  };
}

/** v2 passes the v1 support record through untyped; only its boundary is checked here. */
export function projectHostSessionDiagnostics(
  diagnostics: Readonly<Record<string, unknown>>,
  ids: HostBoundary,
): HostSessionDiagnostics {
  const run = diagnostics.run;
  if (
    diagnostics.runtimeId !== ids.runtimeId ||
    diagnostics.sessionId !== ids.sessionId ||
    typeof run !== 'object' ||
    run === null
  ) {
    throw new Error('Coder daemon Session diagnostics crossed a Runtime or Session boundary.');
  }
  return diagnostics as HostSessionDiagnostics;
}

type IntegrationDomain = HostIntegrationDomainStatus;

export function projectHostIntegrationHealth(
  integrations: HostIntegrations,
): HostIntegrationHealth | undefined {
  if (integrations === undefined) return undefined;
  return {
    state: integrations.state as HostIntegrationHealth['state'],
    domains: integrations.domains.map(({ lastReloadAt, diagnostic, ...domain }) =>
      defined({
        ...domain,
        domain: domain.domain as IntegrationDomain['domain'],
        source: domain.source as IntegrationDomain['source'],
        lastReloadAt: isoIfSet(lastReloadAt),
        diagnostic: diagnostic && {
          code: diagnostic.code as NonNullable<IntegrationDomain['diagnostic']>['code'],
          message: diagnostic.message,
          time: iso(diagnostic.at),
        },
      }),
    ),
  };
}
