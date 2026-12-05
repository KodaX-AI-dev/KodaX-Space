// Session output files — F151: the project files a Session's Runs created or changed, for the
// Results view. A Run snapshots the project (path, size, mtime) when it starts and again at its
// terminal event; the diff is merged into one per-Session record in
// ~/.kodax/space/session-output-files.json. Partner Sessions and old Sessions are not tracked.

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { SessionOutputFileT } from '@kodax-space/space-ipc-schema';
import { getSpaceDataDir } from '../kodax/data-paths.js';
import { replaceFileWithoutFollowingAliases } from '../kodax/atomic-file.js';
import { walkProjectFiles } from '../ipc/project-file-walk.js';

const SPACE_DATA_DIR = getSpaceDataDir();
const OUTPUT_FILES_FILE = path.join(SPACE_DATA_DIR, 'session-output-files.json');
const SNAPSHOT_CAP = 20_000;
const STAT_BATCH = 64;
const MAX_FILES_PER_SESSION = 500;

export type FileStamp = { readonly size: number; readonly mtimeMs: number };
export type ProjectSnapshot = {
  readonly files: ReadonlyMap<string, FileStamp>;
  /** The walk stopped at the cap, so files past it are unseen. */
  readonly capped: boolean;
};
export type OutputFileChange = 'created' | 'modified';
export type ChangedFile = { readonly path: string; readonly change: OutputFileChange };

/** Stamps every non-ignored project file (posix relative paths); unreadable files are skipped. */
export async function snapshotProject(
  root: string,
  hardCap = SNAPSHOT_CAP,
): Promise<ProjectSnapshot> {
  const walked = await walkProjectFiles(root, { hardCap, respectGitignore: true });
  const files = new Map<string, FileStamp>();
  for (let i = 0; i < walked.paths.length; i += STAT_BATCH) {
    const batch = walked.paths.slice(i, i + STAT_BATCH);
    const stats = await Promise.allSettled(batch.map((rel) => fs.stat(path.join(root, rel))));
    stats.forEach((result, index) => {
      // A file removed between the walk and the stat simply is not in this snapshot.
      if (result.status === 'fulfilled' && result.value.isFile())
        files.set(batch[index]!, { size: result.value.size, mtimeMs: result.value.mtimeMs });
    });
  }
  return { files, capped: walked.capped };
}

export function diffSnapshots(
  before: ProjectSnapshot,
  after: ProjectSnapshot,
): { readonly changed: readonly ChangedFile[]; readonly deleted: readonly string[] } {
  const changed: ChangedFile[] = [];
  for (const [file, stamp] of after.files) {
    const old = before.files.get(file);
    if (!old) changed.push({ path: file, change: 'created' });
    else if (old.size !== stamp.size || old.mtimeMs !== stamp.mtimeMs)
      changed.push({ path: file, change: 'modified' });
  }
  const deleted =
    before.capped || after.capped
      ? []
      : [...before.files.keys()].filter((f) => !after.files.has(f));
  return { changed, deleted };
}

const fileEntrySchema = z.object({
  path: z.string().min(1),
  change: z.enum(['created', 'modified']),
  runId: z.string().min(1).optional(),
  changedAt: z.number(),
});
const sessionEntrySchema = z.object({
  projectRoot: z.string().min(1),
  files: z.array(fileEntrySchema),
  incomplete: z.literal(true).optional(),
});
const fileSchema = z.object({
  version: z.literal(1),
  sessions: z.record(z.string().min(1), sessionEntrySchema),
});
type SessionEntry = z.infer<typeof sessionEntrySchema>;
type SessionMap = Record<string, SessionEntry>;

export type OutputRun = {
  readonly projectRoot: string;
  readonly runId?: string;
  readonly changedAt: number;
  readonly changed: readonly ChangedFile[];
  readonly deleted: readonly string[];
  readonly incomplete: boolean;
};
export type OutputFileListing = { files: SessionOutputFileT[]; incomplete: boolean };

/** A file created earlier in the Session stays "created"; the newest change sorts first. */
function mergeRun(entry: SessionEntry | undefined, run: OutputRun): SessionEntry {
  const deleted = new Set(run.deleted);
  const byPath = new Map(
    (entry?.files ?? []).filter((f) => !deleted.has(f.path)).map((f) => [f.path, f]),
  );
  for (const { path: file, change } of run.changed) {
    const earlier = byPath.get(file);
    byPath.set(file, {
      path: file,
      change: earlier?.change === 'created' ? 'created' : change,
      ...(run.runId ? { runId: run.runId } : {}),
      changedAt: run.changedAt,
    });
  }
  const files = [...byPath.values()].sort((a, b) => b.changedAt - a.changedAt);
  const incomplete =
    entry?.incomplete === true || run.incomplete || files.length > MAX_FILES_PER_SESSION;
  return {
    projectRoot: run.projectRoot,
    files: files.slice(0, MAX_FILES_PER_SESSION),
    ...(incomplete ? { incomplete: true as const } : {}),
  };
}

export class SessionOutputFileStore {
  private cached: SessionMap | null = null;
  private writeLock: Promise<void> = Promise.resolve();

  constructor(
    private readonly filePath: string = OUTPUT_FILES_FILE,
    private readonly dir: string = SPACE_DATA_DIR,
  ) {}

  async list(sessionId: string): Promise<OutputFileListing> {
    const entry = (await this.sessions())[sessionId];
    if (!entry) return { files: [], incomplete: false };
    return {
      files: entry.files.map((f) => ({
        path: path.join(entry.projectRoot, ...f.path.split('/')),
        relPath: f.path,
        change: f.change,
        ...(f.runId ? { runId: f.runId } : {}),
        changedAt: f.changedAt,
      })),
      incomplete: entry.incomplete === true,
    };
  }

  async record(sessionId: string, run: OutputRun): Promise<void> {
    await this.mutate((sessions) => {
      sessions[sessionId] = mergeRun(sessions[sessionId], run);
    });
  }

  /** Deleting a Session drops its record; no record means no write. */
  async remove(sessionId: string): Promise<void> {
    if ((await this.sessions())[sessionId] === undefined) return;
    await this.mutate((sessions) => {
      delete sessions[sessionId];
    });
  }

  private async sessions(): Promise<SessionMap> {
    if (this.cached === null) this.cached = await this.read();
    return { ...this.cached };
  }

  private async read(): Promise<SessionMap> {
    try {
      const parsed = fileSchema.safeParse(JSON.parse(await fs.readFile(this.filePath, 'utf-8')));
      if (parsed.success) return parsed.data.sessions;
      console.warn(`[SessionOutputFileStore] ${this.filePath} schema invalid, starting empty`);
    } catch (err) {
      const code = err instanceof Error && 'code' in err ? (err as { code: string }).code : '';
      if (code !== 'ENOENT') {
        console.warn(
          '[SessionOutputFileStore] read failed, starting empty:',
          err instanceof Error ? err.message : String(err),
        );
      }
    }
    return {};
  }

  /** Serializes read-modify-write, same as SessionFlagStore. */
  private async mutate(apply: (sessions: SessionMap) => void): Promise<void> {
    const prev = this.writeLock;
    let release: () => void = () => {};
    this.writeLock = new Promise((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      const sessions = await this.sessions();
      apply(sessions);
      await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
      await replaceFileWithoutFollowingAliases(
        this.filePath,
        Buffer.from(JSON.stringify({ version: 1, sessions }), 'utf8'),
        'session output files changed during atomic replacement',
      );
      this.cached = sessions;
    } finally {
      release();
    }
  }
}

export const sessionOutputFileStore = new SessionOutputFileStore();

/** For tests: a store at a custom path. */
export function createSessionOutputFileStore(
  filePath: string,
  dir: string,
): SessionOutputFileStore {
  return new SessionOutputFileStore(filePath, dir);
}

/** The fields of a `session.liveChanged` push that mark where a Run starts and ends. */
export type LiveRunChange = {
  readonly sessionId: string;
  readonly change: {
    readonly domain: string;
    readonly activeRun?: { readonly runId: string } | null;
    readonly lastTerminalRun?: { readonly runId: string };
    readonly resetRunScopedState?: boolean;
  };
};
type PendingRun = {
  readonly projectRoot: string;
  readonly runId: string;
  readonly before: Promise<ProjectSnapshot>;
};

export type SessionOutputTrackerDeps = {
  /** The Session's project root, or null when it is not tracked (unknown or Partner). */
  readonly resolveProjectRoot: (sessionId: string) => string | null;
  readonly store: Pick<SessionOutputFileStore, 'record'>;
  readonly notify: (sessionId: string) => void;
  readonly snapshot?: (root: string) => Promise<ProjectSnapshot>;
  readonly now?: () => number;
};

/** Watches Runtime live Run changes: snapshot on a Run's start, diff and record at its terminal. */
export class SessionOutputTracker {
  private readonly pending = new Map<string, PendingRun>();
  private readonly snapshot: (root: string) => Promise<ProjectSnapshot>;
  private readonly now: () => number;

  constructor(private readonly deps: SessionOutputTrackerDeps) {
    this.snapshot = deps.snapshot ?? ((root) => snapshotProject(root));
    this.now = deps.now ?? Date.now;
  }

  async observe({ sessionId, change }: LiveRunChange): Promise<void> {
    const ended = change.lastTerminalRun?.runId;
    if (ended !== undefined) await this.finish(sessionId, ended);
    if (change.domain === 'run' && change.resetRunScopedState && change.activeRun)
      this.start(sessionId, change.activeRun.runId);
  }

  private start(sessionId: string, runId: string): void {
    // A Run that started before the previous one was seen to end keeps the first snapshot.
    if (this.pending.has(sessionId)) return;
    const projectRoot = this.deps.resolveProjectRoot(sessionId);
    if (!projectRoot) return;
    const before = this.snapshot(projectRoot);
    // The rejection is handled again in finish(); this keeps it from going unhandled meanwhile.
    before.catch(() => undefined);
    this.pending.set(sessionId, { projectRoot, runId, before });
  }

  private async finish(sessionId: string, runId: string): Promise<void> {
    const run = this.pending.get(sessionId);
    if (!run || run.runId !== runId) return;
    this.pending.delete(sessionId);
    try {
      const before = await run.before;
      const after = await this.snapshot(run.projectRoot);
      const diff = diffSnapshots(before, after);
      if (diff.changed.length === 0 && diff.deleted.length === 0 && !after.capped) return;
      await this.deps.store.record(sessionId, {
        projectRoot: run.projectRoot,
        runId: run.runId,
        changedAt: this.now(),
        ...diff,
        incomplete: before.capped || after.capped,
      });
      this.deps.notify(sessionId);
    } catch (err) {
      console.warn(
        '[SessionOutputTracker] could not record the Run output files:',
        err instanceof Error ? err.message : String(err),
      );
    }
  }
}
