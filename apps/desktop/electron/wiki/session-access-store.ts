// Per-session effective Wiki read-access snapshot for the trusted Host extension.
//
// Persists `<KODAX_HOME>/space/wiki-session-access.json` atomically so Space's
// `tool:before` guard in `resources/space-builtins.mjs` can enforce project-level
// and provider-level wiki isolation without registering a global `path:read` hook
// (which would disable KodaX SDK's `credentialOnlySearch` native ripgrep fast path)
// and without affecting CLI `kodax` sessions sharing the same Host.

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { replaceFileWithoutFollowingAliases } from '../kodax/atomic-file.js';

export const WIKI_SESSION_ACCESS_FILENAME = 'wiki-session-access.json';
const MAX_TRACKED_SESSIONS = 256;

export interface WikiSessionAccessEntry {
  readonly allowedRoots: readonly string[];
  readonly readOnlyRoots?: readonly string[];
  readonly updatedAt: number;
}

interface WikiSessionAccessFileData {
  readonly version: 1;
  readonly sessions: Record<string, WikiSessionAccessEntry>;
}

interface StoreState {
  cached: WikiSessionAccessFileData | null;
  writeLock: Promise<void>;
}

const storesByFile = new Map<string, StoreState>();

function stateForFile(filePath: string): StoreState {
  const key = process.platform === 'win32' ? filePath.toLowerCase() : filePath;
  let state = storesByFile.get(key);
  if (!state) {
    state = { cached: null, writeLock: Promise.resolve() };
    storesByFile.set(key, state);
  }
  return state;
}

export function resolveWikiSessionAccessPath(kodaxHome: string): string {
  return path.join(path.resolve(kodaxHome), 'space', WIKI_SESSION_ACCESS_FILENAME);
}

function emptyAccessData(): WikiSessionAccessFileData {
  return { version: 1, sessions: {} };
}

function normalizeRoots(roots: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const root of roots) {
    const trimmed = root.trim();
    if (!trimmed) continue;
    const resolved = path.resolve(trimmed);
    const compareKey = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    if (seen.has(compareKey)) continue;
    seen.add(compareKey);
    result.push(resolved);
  }
  return result;
}

function sameStringList(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    if (left[i] !== right[i]) return false;
  }
  return true;
}

function parseAccessData(raw: unknown): WikiSessionAccessFileData {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return emptyAccessData();
  const obj = raw as { readonly version?: unknown; readonly sessions?: unknown };
  if (
    obj.version !== 1 ||
    !obj.sessions ||
    typeof obj.sessions !== 'object' ||
    Array.isArray(obj.sessions)
  ) {
    return emptyAccessData();
  }
  const sessions: Record<string, WikiSessionAccessEntry> = {};
  for (const [sessionId, entry] of Object.entries(obj.sessions as Record<string, unknown>)) {
    if (!sessionId || !entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const candidate = entry as {
      readonly allowedRoots?: unknown;
      readonly readOnlyRoots?: unknown;
      readonly updatedAt?: unknown;
    };
    if (!Array.isArray(candidate.allowedRoots)) continue;
    const allowedRoots = normalizeRoots(
      candidate.allowedRoots.filter((item): item is string => typeof item === 'string'),
    );
    const readOnlyRoots = Array.isArray(candidate.readOnlyRoots)
      ? normalizeRoots(
          candidate.readOnlyRoots.filter((item): item is string => typeof item === 'string'),
        )
      : [];
    const updatedAt =
      typeof candidate.updatedAt === 'number' && Number.isFinite(candidate.updatedAt)
        ? candidate.updatedAt
        : 0;
    sessions[sessionId] = {
      allowedRoots,
      ...(readOnlyRoots.length > 0 ? { readOnlyRoots } : {}),
      updatedAt,
    };
  }
  return { version: 1, sessions };
}

function pruneOldSessions(
  sessions: Record<string, WikiSessionAccessEntry>,
): Record<string, WikiSessionAccessEntry> {
  const entries = Object.entries(sessions);
  if (entries.length <= MAX_TRACKED_SESSIONS) return sessions;
  entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt);
  return Object.fromEntries(entries.slice(0, MAX_TRACKED_SESSIONS));
}

async function loadFromDisk(
  filePath: string,
  state: StoreState,
): Promise<WikiSessionAccessFileData> {
  if (state.cached !== null) return state.cached;
  let raw: string;
  try {
    raw = await fs.readFile(filePath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      state.cached = emptyAccessData();
      return state.cached;
    }
    throw error;
  }
  try {
    state.cached = parseAccessData(JSON.parse(raw));
  } catch (error) {
    console.warn(
      '[WikiSessionAccessStore] invalid wiki-session-access.json, recovering empty snapshot:',
      error instanceof Error ? error.message : String(error),
    );
    state.cached = emptyAccessData();
  }
  return state.cached;
}

async function enqueue(state: StoreState, operation: () => Promise<void>): Promise<void> {
  const next = state.writeLock.then(operation);
  state.writeLock = next.catch(() => undefined);
  await next;
}

/**
 * Records the effective allowed wiki roots for a Space-managed session.
 * Skips writing to disk when the session's root list is unchanged.
 */
export async function setWikiSessionAllowedRoots(
  kodaxHome: string,
  sessionId: string,
  roots: readonly string[],
  options?: { readonly readOnlyRoots?: readonly string[] },
): Promise<void> {
  if (!sessionId) return;
  const filePath = resolveWikiSessionAccessPath(kodaxHome);
  const state = stateForFile(filePath);
  const normalized = normalizeRoots(roots);
  const normalizedReadOnly = normalizeRoots(options?.readOnlyRoots ?? []);

  await enqueue(state, async () => {
    const data = await loadFromDisk(filePath, state);
    const existing = data.sessions[sessionId];
    if (
      existing &&
      sameStringList(existing.allowedRoots, normalized) &&
      sameStringList(existing.readOnlyRoots ?? [], normalizedReadOnly)
    ) {
      return;
    }
    const nextSessions = pruneOldSessions({
      ...data.sessions,
      [sessionId]: {
        allowedRoots: normalized,
        ...(normalizedReadOnly.length > 0 ? { readOnlyRoots: normalizedReadOnly } : {}),
        updatedAt: Date.now(),
      },
    });
    const nextData: WikiSessionAccessFileData = { version: 1, sessions: nextSessions };
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    const bytes = Buffer.from(`${JSON.stringify(nextData, null, 2)}\n`, 'utf8');
    await replaceFileWithoutFollowingAliases(
      filePath,
      bytes,
      'Failed to save wiki session access snapshot',
    );
    state.cached = nextData;
  });
}

/**
 * Removes a session entry from the wiki access snapshot (used when temporary
 * maintenance sessions are deleted).
 */
export async function removeWikiSessionAllowedRoots(
  kodaxHome: string,
  sessionId: string,
): Promise<void> {
  if (!sessionId) return;
  const filePath = resolveWikiSessionAccessPath(kodaxHome);
  const state = stateForFile(filePath);

  await enqueue(state, async () => {
    const data = await loadFromDisk(filePath, state);
    if (!(sessionId in data.sessions)) return;
    const { [sessionId]: _removed, ...rest } = data.sessions;
    const nextData: WikiSessionAccessFileData = { version: 1, sessions: rest };
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    const bytes = Buffer.from(`${JSON.stringify(nextData, null, 2)}\n`, 'utf8');
    await replaceFileWithoutFollowingAliases(
      filePath,
      bytes,
      'Failed to update wiki session access snapshot',
    );
    state.cached = nextData;
  });
}

export function _resetWikiSessionAccessCacheForTests(): void {
  storesByFile.clear();
}
