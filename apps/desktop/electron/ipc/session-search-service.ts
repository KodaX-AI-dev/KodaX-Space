import path from 'node:path';
import { Worker } from 'node:worker_threads';
import {
  canonProjectRoot,
  type ChannelInput,
  type ChannelOutput,
} from '@kodax-space/space-ipc-schema';
import { getKodaxDir, getSpaceDataDir } from '../kodax/data-paths.js';
import { kodaxHost } from '../kodax/host.js';
import {
  listPersistedSessionPage,
  MAX_PERSISTED_SESSION_SUMMARIES_TO_SCAN,
  sessionContentSnapshot,
  sessionListGeneration,
} from '../kodax/session-store.js';
import { sessionFlagStore } from '../projects/session-flag-store.js';
import { projectStore } from '../projects/store.js';
import { searchSummaries } from './sessionSearch.js';
import type { SearchRequest, SearchReply } from '../kodax/session-search-worker.js';

type Scope = ChannelInput<'session.searchSummaries'>;
type Body = ChannelOutput<'session.searchBody'>;
const canon = (p: string) => canonProjectRoot(p, process.platform === 'win32');
let serial = 0;
async function buildCatalog(scope: Scope, background = false) {
  const root = scope.projectRoot && canon(await projectStore.assertAllowed(scope.projectRoot));
  const projects = (await projectStore.list()).filter(
    (p) => !p.archived && (!root || canon(p.path) === root),
  );
  const [{ sessions: rows, limited }, flags] = await Promise.all([
    listPersistedSessionPage({
      projectRoot: root || undefined,
      surface: scope.surface,
      limit: MAX_PERSISTED_SESSION_SUMMARIES_TO_SCAN,
    }),
    sessionFlagStore.list(),
  ]);
  const live = kodaxHost.listInFlight().filter((s) => !s.ephemeral && s.surface === scope.surface);
  const key = JSON.stringify([
    root,
    scope.surface,
    projects.map((p) => p.path),
    Object.keys(flags).filter((id) => flags[id]?.archivedAt !== undefined),
    live.map((s) => [s.sessionId, s.projectRoot, s.title, s.lastActivityAt]),
  ]);
  if (catalog?.source === rows && catalog.key === key) return catalog;
  const sessions = searchSummaries(kodaxHost.mergeSessions(rows, scope.surface), projects).filter(
    (s) => flags[s.sessionId]?.archivedAt === undefined,
  );
  const value = {
    key,
    source: rows,
    version: String(++serial),
    limited,
    sessions,
    byId: new Map(sessions.map((s) => [s.sessionId, s])),
  };
  if (!background) catalog = value;
  return value;
}
let catalog:
  | {
      key: string;
      source: Awaited<ReturnType<typeof listPersistedSessionPage>>['sessions'];
      version: string;
      limited: boolean;
      sessions: ReturnType<typeof searchSummaries>;
      byId: Map<string, ReturnType<typeof searchSummaries>[number]>;
    }
  | undefined;

export async function searchSessionSummaries(
  input: Scope,
): Promise<ChannelOutput<'session.searchSummaries'>> {
  const { sessions, limited, version } = await buildCatalog(input);
  const unchanged = input.version === version;
  return { version, limited, unchanged, sessions: unchanged ? [] : sessions };
}

let worker: Worker | undefined;
let workerVersion: string | undefined;
let idle: NodeJS.Timeout | undefined;
let requestId = 0;
const scheduled = new Set<Scope['surface']>();

// Let the first sidebar paint and Host startup finish. Reuse the same catalog,
// worker and reconciliation as an interactive query. Foreground search wins.
export function scheduleSessionIndex(surface: Scope['surface']): void {
  if (scheduled.has(surface)) return;
  scheduled.add(surface);
  setTimeout(() => {
    void searchSessionBodies({ surface, query: '', limit: 1 }).catch((error: unknown) =>
      console.warn('[search] background indexing failed', error),
    );
  }, 15_000).unref();
}

const outstanding = new Map<
  number,
  { resolve: (body: Body) => void; reject: (error: Error) => void }
>();

function releaseWhenIdle(thread: Worker): void {
  if (outstanding.size || thread !== worker) return;
  clearTimeout(idle);
  idle = setTimeout(() => {
    if (worker !== thread || outstanding.size) return;
    worker = undefined;
    workerVersion = undefined;
    thread.postMessage({ close: true });
  }, 30000);
  idle.unref();
}

function getWorker(): Worker {
  if (worker) return worker;
  const next = new Worker(path.join(__dirname, 'session-search-worker.js'), {
    workerData: { sessionsDir: path.join(getKodaxDir(), 'sessions'), home: getSpaceDataDir() },
  });

  const stop = (error: Error): void => {
    if (worker !== next) return;
    worker = undefined;
    workerVersion = undefined;
    for (const task of outstanding.values()) task.reject(error);
    outstanding.clear();
  };
  next.on('message', (reply: SearchReply) => {
    if ('idle' in reply) {
      releaseWhenIdle(next);
      return;
    }
    const task = outstanding.get(reply.id);
    outstanding.delete(reply.id);
    if ('error' in reply || !reply.building) releaseWhenIdle(next);
    if ('error' in reply) {
      workerVersion = undefined;
      task?.reject(new Error(reply.error));
    } else task?.resolve(reply.result);
  });
  next.on('error', stop);
  next.on('exit', () => stop(new Error('Search worker stopped')));
  next.unref();
  worker = next;
  return next;
}

export async function searchSessionBodies(
  input: ChannelInput<'session.searchBody'>,
): Promise<Body> {
  const generation = sessionListGeneration();
  const background = !input.query;
  const current = await buildCatalog(input, background);
  if (background && (workerVersion === current.version || !current.sessions.length))
    return { hits: [], pending: 0, skipped: 0, more: false };
  const starting = !worker;
  const thread = getWorker();
  const id = ++requestId;
  const request: SearchRequest = {
    id,
    query: input.query,
    limit: input.limit,
    surface: input.surface,
  };
  if (workerVersion !== current.version) {
    const snapshot = sessionContentSnapshot();
    if (snapshot && starting) request.snapshot = snapshot;
    request.sources = current.sessions.map((s) => ({
      id: s.sessionId,
      root: s.projectRoot,
      stamp: request.snapshot ? '' : (snapshot?.get(s.sessionId) ?? ''),
      at: s.lastActivityAt,
    }));
    request.fallback = !snapshot;
  }
  clearTimeout(idle);
  const result = await new Promise<Body>((resolve, reject) => {
    outstanding.set(id, { resolve, reject });
    thread.postMessage(request);
    if (!background) workerVersion = current.version;
  });
  if (background) return result;
  if (generation !== sessionListGeneration() || current !== catalog)
    return { hits: [], pending: 1, skipped: 0, more: false };
  const [flags, projects] = await Promise.all([sessionFlagStore.list(), projectStore.list()]);
  const roots = new Set(projects.filter((p) => !p.archived).map((p) => canon(p.path)));
  return {
    ...result,
    version: current.version,
    hits: result.hits.filter((hit) => {
      const session = current.byId.get(hit.sessionId);
      return session && roots.has(canon(session.projectRoot)) && !flags[hit.sessionId]?.archivedAt;
    }),
  };
}
