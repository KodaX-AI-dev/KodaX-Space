import { parentPort, workerData } from 'node:worker_threads';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { canonProjectRoot, type Surface, type ChannelOutput } from '@kodax-space/space-ipc-schema';
import { buildSnapshot } from './session-content-watcher.js';
import {
  SessionSearchIndex,
  indexRow,
  matchMessage,
  searchableMessages,
  type SearchSource,
} from './session-search-index.js';

type Result = ChannelOutput<'session.searchBody'>;
export interface SearchRequest {
  id: number;
  query: string;
  limit: number;
  surface: Surface;
  sources?: (SearchSource & { at: number; root: string })[];
  fallback?: boolean;
  snapshot?: ReadonlyMap<string, string>;
}
export type SearchReply =
  | { id: number; result: Result; building: boolean }
  | { id: number; error: string }
  | { idle: true };
const port = parentPort!;
const { sessionsDir, home } = workerData as { sessionsDir: string; home: string };
mkdirSync(home, { recursive: true, mode: 0o700 });
const db = new SessionSearchIndex(join(home, 'session-search-v1.sqlite'));
const manager = import('@kodax-ai/kodax/session').then((s) =>
  s.createSessionManager({ sessionsDir }),
);
let scope = new Map<string, SearchSource & { root: string }>();
let queue = new Map<string, SearchSource>();
let skipped = 0;
let building = false;
let closed = false;
let latest = 0;
let activeQuery = '';
const rejected = new Map<string, string>();

async function messages(id: string) {
  const history = await (await manager).readConversationHistory(id);
  if (!history || history.status !== 'resolved') return null;
  return searchableMessages(history.entries.map((e) => e.message));
}

// One SDK read at a time. Yield between sessions so foreground lookups can run.
async function build(): Promise<void> {
  if (building) return;
  building = true;
  try {
    while (queue.size && !closed) {
      const batch: SearchSource[] = [];
      for (const source of queue.values()) {
        batch.push(source);
        if (batch.length === 16) break;
      }
      const rows: ReturnType<typeof indexRow>[] = [];
      for (const source of batch) {
        if (closed) return;
        try {
          const texts = await messages(source.id);
          if (texts)
            rows.push(
              indexRow(
                source,
                texts.map((m) => m.text),
              ),
            );
          else skipped++;
        } catch (error) {
          if (skipped++ === 0) console.warn('[search] failed to index a session', error);
        }
        await sleep(4);
      }
      if (closed) return;
      // A rewrite during an SDK read supersedes only the affected row.
      try {
        db.replaceMany(rows.filter((r) => queue.get(r.source.id) === r.source));
      } catch (error) {
        if (!skipped) console.warn('[search] failed to write an index batch', error);
        skipped += rows.length;
      }
      for (const row of batch) if (queue.get(row.id) === row) queue.delete(row.id);
    }
  } finally {
    building = false;
    if (!closed) port!.postMessage({ idle: true } satisfies SearchReply);
  }
}

async function sync(req: SearchRequest): Promise<void> {
  if (!req.sources) return;
  const files = req.fallback ? await buildSnapshot(sessionsDir) : req.snapshot;
  if (files === null) throw new Error('Session directory unavailable');
  if (files) {
    // Only a complete directory snapshot may remove entries outside the query.
    db.reconcile(
      Array.from(files, ([id, stamp]) => ({ id, stamp })),
      true,
    );
    for (const row of req.sources) row.stamp = files.get(row.id) ?? '';
  }
  const valid = req.sources.filter((row) => row.stamp).sort((a, b) => b.at - a.at);
  // Foreground filters never truncate background work (including the other surface).
  if (req.query) scope = new Map(valid.map((row) => [row.id, row]));
  const missing = db.reconcile(valid, false);
  const prioritized = new Map<string, SearchSource>();
  for (const row of missing) {
    const existing = queue.get(row.id);
    const source = existing?.stamp === row.stamp ? existing : row;
    if (req.query) prioritized.set(row.id, source);
    else queue.set(row.id, source);
  }
  if (prioritized.size) {
    for (const [id, source] of queue) if (!prioritized.has(id)) prioritized.set(id, source);
    queue = prioritized;
  }
  if (!building) skipped = 0;
  void build();
}

async function verifiedHit(
  sessionId: string,
  root: string,
  surface: Surface,
  query: string,
): Promise<Result['hits'][number] | undefined> {
  // Never return stored excerpts. Verify against the current SDK projection.
  const current = await (await manager).readSessionSummary!(sessionId);
  const path = current?.runtimeInfo?.workspaceRoot ?? current?.runtimeInfo?.gitRoot;
  if (
    !current ||
    !path ||
    current.runtimeInfo?.surface === 'acp' ||
    current.tag === 'space-ephemeral' ||
    current.tag === 'quick-ask' ||
    (current.tag === 'partner' ? 'partner' : 'code') !== surface ||
    canonProjectRoot(path, process.platform === 'win32') !==
      canonProjectRoot(root, process.platform === 'win32')
  ) {
    return;
  }
  const texts = await messages(sessionId);
  const match = texts && matchMessage(texts, query);
  return match ? { sessionId, ...match } : undefined;
}

async function search(req: SearchRequest): Promise<Result> {
  const hits: Result['hits'] = [];
  const query = req.query.toLowerCase();
  let pending = 0;
  for (const id of queue.keys()) if (scope.has(id)) pending++;
  if (activeQuery !== query) {
    activeQuery = query;
    rejected.clear();
  }
  let checked = 0;
  if (!(await manager).readSessionSummary)
    throw new Error('Session summary verification unavailable');
  const matches = new Set(db.match(query));
  let more = false;
  for (const [sessionId, { root, stamp }] of scope) {
    if (req.id !== latest || closed) break;
    if (!matches.has(sessionId) || rejected.get(sessionId) === stamp) continue;
    // A long query can have many documents with all its pairs in different
    // places. Bound verification work, continuing on the next progress poll.
    if (checked++ >= req.limit + 24) {
      pending++;
      break;
    }
    if (hits.length >= req.limit) {
      more = true;
      break;
    }
    try {
      const hit = await verifiedHit(sessionId, root, req.surface, query);
      if (hit) hits.push(hit);
      else rejected.set(sessionId, stamp);
    } catch (error) {
      if (skipped++ === 0) console.warn('[search] could not verify a match', error);
      rejected.set(sessionId, stamp);
    }
  }
  return { hits, pending, skipped, more };
}

let running = Promise.resolve();
port.on('message', (req: SearchRequest | { close: true }) => {
  if ('close' in req) {
    closed = true;
    void running.finally(() => {
      db.close();
      port.close();
    });
    return;
  }
  if (req.query) latest = req.id;
  running = running
    .then(async () => {
      await sync(req);
      const result = req.query
        ? await search(req)
        : { hits: [], pending: queue.size, skipped, more: false };
      port.postMessage({ id: req.id, result, building } satisfies SearchReply);
    })
    .catch((error: unknown) => {
      port.postMessage({
        id: req.id,
        error: error instanceof Error ? error.message : 'Search failed',
      } satisfies SearchReply);
    });
});
