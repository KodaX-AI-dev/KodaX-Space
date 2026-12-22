import fs from 'node:fs';
import path from 'node:path';
import { registerChannel } from './register.js';
import type { RepointelStatusItemT, RepointelStatusOutput } from '@kodax-space/space-ipc-schema';
import { isRepoIntelEntitled } from '../kodax/repo-intel-gate.js';
import { runtimeHostAdapter } from '../kodax/runtime-host-adapter.js';

const WARM_SUPPORTED_REASON =
  'KodaX SDK exposes built-in best-effort repo-intelligence prewarm; use /repointel warm to start it for the current project.';
const GIT_ONLY_REASON =
  'Git-based repo tools (repo_overview, changed_scope, changed_diff) are on. The semantic index is opt-in: set repoIntelligenceMode to "full" or "light" in KodaX config to enable it and its prewarm.';

type RepoIntelMode = 'auto' | 'off' | 'light' | 'full';

function warmReason(
  configuredMode: RepoIntelMode,
  requestedMode: string,
  offReason: string,
): string {
  if (requestedMode !== 'off') return WARM_SUPPORTED_REASON;
  return configuredMode === 'auto' ? GIT_ONLY_REASON : offReason;
}

function canReadDirectory(dir: string): boolean {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

function findGitRoot(startDir: string): string | null {
  let current = path.resolve(startDir);
  while (true) {
    const marker = path.join(current, '.git');
    if (fs.existsSync(marker)) return current;
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

function item(
  id: string,
  status: RepointelStatusItemT['status'],
  detail: string,
): RepointelStatusItemT {
  return { id, status, detail };
}

function sdkStatus(status: string): RepointelStatusItemT['status'] {
  if (status === 'unavailable') return 'blocked';
  if (status === 'limited') return 'warn';
  return 'ok';
}

async function sdkDiagnostics(sessionId?: string): Promise<{
  readonly warmSupported: boolean;
  readonly warmReason: string;
  readonly effectiveEngine: 'off' | 'light' | 'full' | null;
  readonly configuredMode?: RepoIntelMode;
  readonly engineStatus: 'disabled' | 'ok' | 'limited' | 'unavailable' | 'warming' | null;
  readonly diagnostics: readonly RepointelStatusItemT[];
  readonly initialized?: boolean;
  readonly runtimeId?: string;
  readonly workspaceRoot?: string;
}> {
  try {
    if (!sessionId) throw new Error('Select a Session to inspect its execution Host.');
    const status = await runtimeHostAdapter.inspectRepoIntelligence(sessionId);
    return {
      warmSupported: status.requestedMode !== 'off',
      warmReason: warmReason(
        status.configuredMode,
        status.requestedMode,
        'Repo intelligence is disabled by Host settings.',
      ),
      effectiveEngine: status.effectiveEngine,
      configuredMode: status.configuredMode,
      engineStatus: status.status,
      initialized: status.initialized,
      runtimeId: status.runtimeId,
      workspaceRoot: status.workspaceRoot,
      diagnostics: [
        item(
          'repo-intelligence',
          status.initialized ? sdkStatus(status.status) : 'warn',
          `Host status=${status.status}, configured=${status.configuredMode}, requested=${status.requestedMode}, effective=${status.effectiveEngine}, initialized=${status.initialized}.`,
        ),
        ...status.warnings.map((warning) => item('warning', 'warn', warning)),
      ],
    };
  } catch (err) {
    return {
      warmSupported: false,
      warmReason: `KodaX repo-intelligence inspection is unavailable: ${err instanceof Error ? err.message : String(err)}`,
      effectiveEngine: null,
      engineStatus: null,
      diagnostics: [
        item(
          'repo-intelligence',
          'blocked',
          `KodaX repo-intelligence inspection failed: ${err instanceof Error ? err.message : String(err)}`,
        ),
      ],
    };
  }
}

async function buildStatus(
  projectRoot: string | undefined,
  sessionId?: string,
): Promise<RepointelStatusOutput> {
  const requestedProjectRoot = projectRoot ? path.resolve(projectRoot) : null;
  const sdk = await sdkDiagnostics(sessionId);
  const normalizedProjectRoot = sdk.workspaceRoot
    ? path.resolve(sdk.workspaceRoot)
    : requestedProjectRoot;
  const projectExists = normalizedProjectRoot !== null && canReadDirectory(normalizedProjectRoot);
  const gitRoot = projectExists ? findGitRoot(normalizedProjectRoot) : null;
  // Repo-intelligence is a licensed capability — any active license unlocks it.
  // Fail-closed (see repo-intel-gate.ts).
  const entitled = await isRepoIntelEntitled();

  const diagnostics: RepointelStatusItemT[] = [
    item(
      'license',
      entitled ? 'ok' : 'blocked',
      entitled
        ? 'Repo-intelligence is unlocked by an active license.'
        : 'Repo-intelligence is a licensed capability; activate a license to enable it.',
    ),
    normalizedProjectRoot
      ? item(
          'project',
          projectExists ? 'ok' : 'warn',
          projectExists
            ? `Project directory is readable: ${normalizedProjectRoot}`
            : `Project directory is not readable: ${normalizedProjectRoot}`,
        )
      : item('project', 'warn', 'No projectRoot was provided by the renderer.'),
    item(
      'git',
      gitRoot ? 'ok' : 'warn',
      gitRoot
        ? `Git root detected: ${gitRoot}`
        : 'No .git marker was found from projectRoot upward.',
    ),
    item(
      'trace',
      'ok',
      'Space consumes KodaX repo-intelligence trace events from active session events.',
    ),
    item('warm', sdk.warmSupported ? 'ok' : 'warn', sdk.warmReason),
    ...sdk.diagnostics,
  ];

  return {
    projectRoot: normalizedProjectRoot,
    projectExists,
    gitRoot,
    traceSource: 'session-events',
    warmSupported: sdk.warmSupported,
    warmReason: sdk.warmReason,
    entitled,
    effectiveEngine: entitled ? sdk.effectiveEngine : 'off',
    ...(entitled && sdk.configuredMode ? { configuredMode: sdk.configuredMode } : {}),
    engineStatus: entitled ? sdk.engineStatus : 'disabled',
    initialized: sdk.initialized,
    runtimeId: sdk.runtimeId,
    diagnostics,
  };
}

/**
 * Best-effort prewarm of the repo-intelligence semantic index for a project. Fired by the
 * composer on the user's first keystroke (typing = imminent send → warm during the typing
 * window). Gated MAIN-side on license + git root (authoritative; the renderer trigger is a
 * hint). Fully fail-closed + fault-tolerant: any failure → { started: false }, never throws
 * — a prewarm must never disrupt the UI. The SDK detaches the worker, so this returns as
 * soon as the warm is kicked off.
 */
async function prewarmProject(
  sessionId?: string,
): Promise<{ readonly started: boolean; readonly runtimeId?: string }> {
  try {
    if (!(await isRepoIntelEntitled())) return { started: false };
    if (!sessionId) return { started: false };
    const status = await runtimeHostAdapter.inspectRepoIntelligence(sessionId, true);
    return {
      started: status.requestedMode !== 'off' && status.initialized,
      runtimeId: status.runtimeId,
    };
  } catch (error) {
    console.warn(
      '[repointel] prewarm unavailable:',
      error instanceof Error ? error.message : String(error),
    );
    return { started: false };
  }
}

export function registerRepointelChannels(): void {
  registerChannel(
    'repointel.status',
    // The Host owns probing; `probe` has no Space-side effect.
    (input): Promise<RepointelStatusOutput> => buildStatus(input.projectRoot, input.sessionId),
  );
  registerChannel('repointel.prewarm', (input) => prewarmProject(input.sessionId));
}
