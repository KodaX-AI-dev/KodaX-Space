// SQLite persistence for F097 Local Automations (stored in <KODAX_HOME>/space/automations.sqlite).

import fs from 'node:fs';
import path from 'node:path';
import DatabaseConstructor from 'better-sqlite3';
import type BetterSqlite3 from 'better-sqlite3';
import {
  automationBudgetSchema,
  automationDefinitionSchema,
  automationRunRecordSchema,
  automationTriggerSchema,
  type AutomationDefinitionT,
  type AutomationRunRecordT,
  type AutomationStateT,
  type AutomationSurfaceT,
} from '@kodax-space/space-ipc-schema';
import { z } from 'zod';
import { getSpaceDataDir } from '../kodax/data-paths.js';

const DDL = `
CREATE TABLE IF NOT EXISTS automation_definitions (
  id TEXT PRIMARY KEY,
  revision_id TEXT NOT NULL,
  name TEXT NOT NULL,
  prompt TEXT NOT NULL,
  project_root TEXT NOT NULL,
  surface TEXT NOT NULL,
  enabled INTEGER NOT NULL,
  state TEXT NOT NULL,
  session_mode TEXT NOT NULL,
  dedicated_session_id TEXT,
  continuity_runs INTEGER NOT NULL DEFAULT 3,
  tool_profile TEXT NOT NULL,
  permission_mode TEXT NOT NULL,
  provider TEXT,
  model TEXT,
  missed_run TEXT NOT NULL,
  overlap TEXT NOT NULL,
  budget_json TEXT,
  triggers_json TEXT NOT NULL,
  next_fire_at TEXT,
  last_run_at TEXT,
  last_run_status TEXT,
  last_run_session_id TEXT,
  quiet_hits INTEGER NOT NULL DEFAULT 0,
  fired_hits INTEGER NOT NULL DEFAULT 0,
  blocked_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS automation_runs (
  id TEXT PRIMARY KEY,
  definition_id TEXT NOT NULL REFERENCES automation_definitions(id) ON DELETE CASCADE,
  revision_id TEXT NOT NULL,
  trigger_id TEXT,
  trigger_kind TEXT NOT NULL,
  request_id TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL,
  session_id TEXT,
  run_id TEXT,
  summary TEXT,
  quiet INTEGER NOT NULL DEFAULT 0,
  quiet_reason TEXT,
  error_class TEXT,
  error_message TEXT,
  input_tokens INTEGER,
  output_tokens INTEGER,
  total_tokens INTEGER,
  started_at TEXT NOT NULL,
  ended_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_automation_runs_def_started
  ON automation_runs(definition_id, started_at DESC);

CREATE TABLE IF NOT EXISTS automation_trigger_state (
  definition_id TEXT NOT NULL REFERENCES automation_definitions(id) ON DELETE CASCADE,
  trigger_id TEXT NOT NULL,
  cursor_json TEXT,
  pending_cursor_json TEXT,
  pending_delta_json TEXT,
  pending_run_record_id TEXT,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  next_retry_at TEXT,
  last_checked_at TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (definition_id, trigger_id)
);

CREATE TABLE IF NOT EXISTS automation_reported_items (
  definition_id TEXT NOT NULL REFERENCES automation_definitions(id) ON DELETE CASCADE,
  item_key TEXT NOT NULL,
  reported_at TEXT NOT NULL,
  PRIMARY KEY (definition_id, item_key)
);
`;

interface DefinitionRow {
  readonly id: string;
  readonly revision_id: string;
  readonly name: string;
  readonly prompt: string;
  readonly project_root: string;
  readonly surface: string;
  readonly enabled: number;
  readonly state: string;
  readonly session_mode: string;
  readonly dedicated_session_id: string | null;
  readonly continuity_runs: number | null;
  readonly tool_profile: string;
  readonly permission_mode: string;
  readonly provider: string | null;
  readonly model: string | null;
  readonly missed_run: string;
  readonly overlap: string;
  readonly budget_json: string | null;
  readonly triggers_json: string;
  readonly next_fire_at: string | null;
  readonly last_run_at: string | null;
  readonly last_run_status: string | null;
  readonly last_run_session_id: string | null;
  readonly quiet_hits: number;
  readonly fired_hits: number;
  readonly blocked_reason: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

interface RunRow {
  readonly id: string;
  readonly definition_id: string;
  readonly revision_id: string;
  readonly trigger_id: string | null;
  readonly trigger_kind: string;
  readonly request_id: string;
  readonly status: string;
  readonly session_id: string | null;
  readonly run_id: string | null;
  readonly summary: string | null;
  readonly quiet: number | null;
  readonly quiet_reason: string | null;
  readonly error_class: string | null;
  readonly error_message: string | null;
  readonly input_tokens: number | null;
  readonly output_tokens: number | null;
  readonly total_tokens: number | null;
  readonly started_at: string;
  readonly ended_at: string | null;
}

interface TriggerStateRow {
  readonly trigger_id: string;
  readonly cursor_json: string | null;
}

function parseDueCursor(cursorJson: string | null): number | null {
  if (!cursorJson) return null;
  try {
    const parsed: unknown = JSON.parse(cursorJson);
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'dueAtMs' in parsed &&
      typeof (parsed as { dueAtMs: unknown }).dueAtMs === 'number' &&
      Number.isFinite((parsed as { dueAtMs: number }).dueAtMs)
    ) {
      return (parsed as { dueAtMs: number }).dueAtMs;
    }
  } catch {
    return null;
  }
  return null;
}

export interface AutomationListFilter {
  readonly surface?: AutomationSurfaceT;
  readonly projectRoot?: string;
  readonly state?: AutomationStateT;
}

const triggersArraySchema = z.array(automationTriggerSchema).max(10);

interface RunAggregate {
  readonly zeroTokenQuietHits: number;
  readonly totalTokens: number;
}

interface RunAggregateRow {
  readonly definition_id: string;
  readonly zero_token_quiet_hits: number | null;
  readonly total_tokens: number | null;
}

interface TableColumnRow {
  readonly name: string;
}

function ensureColumn(
  db: BetterSqlite3.Database,
  table: string,
  existingColumns: ReadonlySet<string>,
  column: string,
  definitionSql: string,
): void {
  if (existingColumns.has(column)) return;
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definitionSql}`);
}

function runIdempotentMigrations(db: BetterSqlite3.Database): void {
  const defCols = new Set(
    (db.prepare('PRAGMA table_info(automation_definitions)').all() as TableColumnRow[]).map(
      (c) => c.name,
    ),
  );
  ensureColumn(db, 'automation_definitions', defCols, 'continuity_runs', 'INTEGER NOT NULL DEFAULT 3');

  const runCols = new Set(
    (db.prepare('PRAGMA table_info(automation_runs)').all() as TableColumnRow[]).map((c) => c.name),
  );
  ensureColumn(db, 'automation_runs', runCols, 'quiet', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'automation_runs', runCols, 'quiet_reason', 'TEXT');
  ensureColumn(db, 'automation_runs', runCols, 'input_tokens', 'INTEGER');
  ensureColumn(db, 'automation_runs', runCols, 'output_tokens', 'INTEGER');
}

function rowToDefinition(row: DefinitionRow, aggregate?: RunAggregate): AutomationDefinitionT {
  const triggers = triggersArraySchema.parse(JSON.parse(row.triggers_json));
  const budget = row.budget_json
    ? automationBudgetSchema.parse(JSON.parse(row.budget_json))
    : undefined;
  const zeroTokenQuietHits = aggregate?.zeroTokenQuietHits ?? 0;
  const totalTokens = aggregate?.totalTokens ?? 0;
  return automationDefinitionSchema.parse({
    id: row.id,
    revisionId: row.revision_id,
    name: row.name,
    prompt: row.prompt,
    projectRoot: row.project_root,
    surface: row.surface,
    enabled: row.enabled === 1,
    state: row.state,
    sessionMode: row.session_mode,
    ...(row.dedicated_session_id ? { dedicatedSessionId: row.dedicated_session_id } : {}),
    continuityRuns: row.continuity_runs ?? 3,
    toolProfile: row.tool_profile,
    permissionMode: row.permission_mode,
    ...(row.provider ? { provider: row.provider } : {}),
    ...(row.model ? { model: row.model } : {}),
    missedRun: row.missed_run,
    overlap: row.overlap,
    ...(budget ? { budget } : {}),
    triggers,
    ...(row.next_fire_at ? { nextFireAt: row.next_fire_at } : {}),
    ...(row.last_run_at ? { lastRunAt: row.last_run_at } : {}),
    ...(row.last_run_status ? { lastRunStatus: row.last_run_status } : {}),
    ...(row.last_run_session_id ? { lastRunSessionId: row.last_run_session_id } : {}),
    quietHits: row.quiet_hits,
    firedHits: row.fired_hits,
    stats: {
      quietHits: row.quiet_hits,
      zeroTokenQuietHits,
      firedHits: row.fired_hits,
      totalTokens,
    },
    ...(row.blocked_reason ? { blockedReason: row.blocked_reason } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

function rowToRunRecord(row: RunRow): AutomationRunRecordT {
  return automationRunRecordSchema.parse({
    id: row.id,
    definitionId: row.definition_id,
    revisionId: row.revision_id,
    ...(row.trigger_id ? { triggerId: row.trigger_id } : {}),
    triggerKind: row.trigger_kind,
    requestId: row.request_id,
    status: row.status,
    ...(row.session_id ? { sessionId: row.session_id } : {}),
    ...(row.run_id ? { runId: row.run_id } : {}),
    ...(row.summary ? { summary: row.summary } : {}),
    ...(row.quiet === 1 ? { quiet: true } : {}),
    ...(row.quiet_reason ? { quietReason: row.quiet_reason } : {}),
    ...(row.error_class ? { errorClass: row.error_class } : {}),
    ...(row.error_message ? { errorMessage: row.error_message } : {}),
    ...(row.input_tokens !== null ? { inputTokens: row.input_tokens } : {}),
    ...(row.output_tokens !== null ? { outputTokens: row.output_tokens } : {}),
    ...(row.total_tokens !== null ? { totalTokens: row.total_tokens } : {}),
    startedAt: row.started_at,
    ...(row.ended_at ? { endedAt: row.ended_at } : {}),
  });
}

function definitionToParams(def: AutomationDefinitionT): Record<string, unknown> {
  return {
    id: def.id,
    revision_id: def.revisionId,
    name: def.name,
    prompt: def.prompt,
    project_root: def.projectRoot,
    surface: def.surface,
    enabled: def.enabled ? 1 : 0,
    state: def.state,
    session_mode: def.sessionMode,
    dedicated_session_id: def.dedicatedSessionId ?? null,
    continuity_runs: def.continuityRuns,
    tool_profile: def.toolProfile,
    permission_mode: def.permissionMode,
    provider: def.provider ?? null,
    model: def.model ?? null,
    missed_run: def.missedRun,
    overlap: def.overlap,
    budget_json: def.budget ? JSON.stringify(def.budget) : null,
    triggers_json: JSON.stringify(def.triggers),
    next_fire_at: def.nextFireAt ?? null,
    last_run_at: def.lastRunAt ?? null,
    last_run_status: def.lastRunStatus ?? null,
    last_run_session_id: def.lastRunSessionId ?? null,
    quiet_hits: def.quietHits,
    fired_hits: def.firedHits,
    blocked_reason: def.blockedReason ?? null,
    created_at: def.createdAt,
    updated_at: def.updatedAt,
  };
}

export class AutomationStore {
  private db: BetterSqlite3.Database | null = null;
  private readonly customDbPath?: string;

  constructor(dbPath?: string) {
    this.customDbPath = dbPath;
  }

  private resolveDbPath(): string {
    return this.customDbPath ?? path.join(getSpaceDataDir(), 'automations.sqlite');
  }

  private ensureReady(): BetterSqlite3.Database {
    if (this.db !== null) return this.db;
    const dbPath = this.resolveDbPath();
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    const db = new DatabaseConstructor(dbPath);
    db.pragma('journal_mode = WAL');
    db.pragma('busy_timeout = 5000');
    db.pragma('foreign_keys = ON');
    db.exec(DDL);
    runIdempotentMigrations(db);
    this.db = db;
    return db;
  }

  private loadRunAggregates(db: BetterSqlite3.Database): Map<string, RunAggregate> {
    const rows = db
      .prepare(
        `SELECT
          definition_id,
          SUM(CASE WHEN status = 'quiet_zero_token' THEN 1 ELSE 0 END) AS zero_token_quiet_hits,
          COALESCE(SUM(COALESCE(total_tokens, 0)), 0) AS total_tokens
        FROM automation_runs
        GROUP BY definition_id`,
      )
      .all() as RunAggregateRow[];
    const map = new Map<string, RunAggregate>();
    for (const row of rows) {
      map.set(row.definition_id, {
        zeroTokenQuietHits: row.zero_token_quiet_hits ?? 0,
        totalTokens: row.total_tokens ?? 0,
      });
    }
    return map;
  }

  private loadRunAggregateFor(db: BetterSqlite3.Database, definitionId: string): RunAggregate {
    const row = db
      .prepare(
        `SELECT
          definition_id,
          SUM(CASE WHEN status = 'quiet_zero_token' THEN 1 ELSE 0 END) AS zero_token_quiet_hits,
          COALESCE(SUM(COALESCE(total_tokens, 0)), 0) AS total_tokens
        FROM automation_runs
        WHERE definition_id = ?`,
      )
      .get(definitionId) as RunAggregateRow | undefined;
    return {
      zeroTokenQuietHits: row?.zero_token_quiet_hits ?? 0,
      totalTokens: row?.total_tokens ?? 0,
    };
  }

  listDefinitions(filter?: AutomationListFilter): AutomationDefinitionT[] {
    const db = this.ensureReady();
    const clauses: string[] = [];
    const params: Record<string, string> = {};
    if (filter?.surface) {
      clauses.push('surface = @surface');
      params.surface = filter.surface;
    }
    if (filter?.projectRoot) {
      clauses.push('project_root = @project_root');
      params.project_root = filter.projectRoot;
    }
    if (filter?.state) {
      clauses.push('state = @state');
      params.state = filter.state;
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = db
      .prepare(`SELECT * FROM automation_definitions ${where} ORDER BY updated_at DESC, id ASC`)
      .all(params) as DefinitionRow[];
    const aggregates = this.loadRunAggregates(db);
    return rows.map((row) => rowToDefinition(row, aggregates.get(row.id)));
  }

  getDefinition(id: string): AutomationDefinitionT | null {
    const db = this.ensureReady();
    const row = db
      .prepare('SELECT * FROM automation_definitions WHERE id = ?')
      .get(id) as DefinitionRow | undefined;
    if (!row) return null;
    return rowToDefinition(row, this.loadRunAggregateFor(db, id));
  }

  insertDefinition(def: AutomationDefinitionT): void {
    const db = this.ensureReady();
    db.prepare(
      `INSERT INTO automation_definitions (
        id, revision_id, name, prompt, project_root, surface, enabled, state,
        session_mode, dedicated_session_id, continuity_runs, tool_profile, permission_mode,
        provider, model, missed_run, overlap, budget_json, triggers_json,
        next_fire_at, last_run_at, last_run_status, last_run_session_id,
        quiet_hits, fired_hits, blocked_reason, created_at, updated_at
      ) VALUES (
        @id, @revision_id, @name, @prompt, @project_root, @surface, @enabled, @state,
        @session_mode, @dedicated_session_id, @continuity_runs, @tool_profile, @permission_mode,
        @provider, @model, @missed_run, @overlap, @budget_json, @triggers_json,
        @next_fire_at, @last_run_at, @last_run_status, @last_run_session_id,
        @quiet_hits, @fired_hits, @blocked_reason, @created_at, @updated_at
      )`,
    ).run(definitionToParams(def));
  }

  updateDefinition(def: AutomationDefinitionT, expectedRevisionId?: string): boolean {
    const db = this.ensureReady();
    const params = {
      ...definitionToParams(def),
      ...(expectedRevisionId !== undefined ? { expected_revision_id: expectedRevisionId } : {}),
    };
    const whereClause =
      expectedRevisionId !== undefined
        ? 'WHERE id = @id AND revision_id = @expected_revision_id'
        : 'WHERE id = @id';
    const result = db
      .prepare(
        `UPDATE automation_definitions SET
          revision_id = @revision_id,
          name = @name,
          prompt = @prompt,
          project_root = @project_root,
          surface = @surface,
          enabled = @enabled,
          state = @state,
          session_mode = @session_mode,
          dedicated_session_id = @dedicated_session_id,
          continuity_runs = @continuity_runs,
          tool_profile = @tool_profile,
          permission_mode = @permission_mode,
          provider = @provider,
          model = @model,
          missed_run = @missed_run,
          overlap = @overlap,
          budget_json = @budget_json,
          triggers_json = @triggers_json,
          next_fire_at = @next_fire_at,
          last_run_at = @last_run_at,
          last_run_status = @last_run_status,
          last_run_session_id = @last_run_session_id,
          quiet_hits = @quiet_hits,
          fired_hits = @fired_hits,
          blocked_reason = @blocked_reason,
          updated_at = @updated_at
        ${whereClause}`,
      )
      .run(params);
    return result.changes > 0;
  }

  deleteDefinition(id: string): boolean {
    const db = this.ensureReady();
    const result = db.prepare('DELETE FROM automation_definitions WHERE id = ?').run(id);
    return result.changes > 0;
  }

  insertRun(run: AutomationRunRecordT): void {
    const db = this.ensureReady();
    db.prepare(
      `INSERT INTO automation_runs (
        id, definition_id, revision_id, trigger_id, trigger_kind, request_id,
        status, session_id, run_id, summary, quiet, quiet_reason,
        error_class, error_message, input_tokens, output_tokens, total_tokens,
        started_at, ended_at
      ) VALUES (
        @id, @definition_id, @revision_id, @trigger_id, @trigger_kind, @request_id,
        @status, @session_id, @run_id, @summary, @quiet, @quiet_reason,
        @error_class, @error_message, @input_tokens, @output_tokens, @total_tokens,
        @started_at, @ended_at
      )`,
    ).run({
      id: run.id,
      definition_id: run.definitionId,
      revision_id: run.revisionId,
      trigger_id: run.triggerId ?? null,
      trigger_kind: run.triggerKind,
      request_id: run.requestId,
      status: run.status,
      session_id: run.sessionId ?? null,
      run_id: run.runId ?? null,
      summary: run.summary ?? null,
      quiet: run.quiet ? 1 : 0,
      quiet_reason: run.quietReason ?? null,
      error_class: run.errorClass ?? null,
      error_message: run.errorMessage ?? null,
      input_tokens: run.inputTokens ?? null,
      output_tokens: run.outputTokens ?? null,
      total_tokens: run.totalTokens ?? null,
      started_at: run.startedAt,
      ended_at: run.endedAt ?? null,
    });
  }

  updateRun(run: AutomationRunRecordT): void {
    const db = this.ensureReady();
    db.prepare(
      `UPDATE automation_runs SET
        status = @status,
        session_id = @session_id,
        run_id = @run_id,
        summary = @summary,
        quiet = @quiet,
        quiet_reason = @quiet_reason,
        error_class = @error_class,
        error_message = @error_message,
        input_tokens = @input_tokens,
        output_tokens = @output_tokens,
        total_tokens = @total_tokens,
        ended_at = @ended_at
      WHERE id = @id`,
    ).run({
      id: run.id,
      status: run.status,
      session_id: run.sessionId ?? null,
      run_id: run.runId ?? null,
      summary: run.summary ?? null,
      quiet: run.quiet ? 1 : 0,
      quiet_reason: run.quietReason ?? null,
      error_class: run.errorClass ?? null,
      error_message: run.errorMessage ?? null,
      input_tokens: run.inputTokens ?? null,
      output_tokens: run.outputTokens ?? null,
      total_tokens: run.totalTokens ?? null,
      ended_at: run.endedAt ?? null,
    });
  }

  listRecentContinuityRuns(definitionId: string, limit: number): AutomationRunRecordT[] {
    if (limit <= 0) return [];
    const db = this.ensureReady();
    const rows = db
      .prepare(
        `SELECT * FROM automation_runs
         WHERE definition_id = ?
           AND status = 'completed'
           AND quiet = 0
           AND summary IS NOT NULL
           AND TRIM(summary) != ''
         ORDER BY COALESCE(ended_at, started_at) DESC, rowid DESC
         LIMIT ?`,
      )
      .all(definitionId, Math.max(1, Math.min(3, limit))) as RunRow[];
    return rows.map(rowToRunRecord);
  }

  getRunByRequestId(requestId: string): AutomationRunRecordT | null {
    const db = this.ensureReady();
    const row = db
      .prepare('SELECT * FROM automation_runs WHERE request_id = ?')
      .get(requestId) as RunRow | undefined;
    return row ? rowToRunRecord(row) : null;
  }

  listRuns(definitionId: string, limit = 50): AutomationRunRecordT[] {
    const db = this.ensureReady();
    const rows = db
      .prepare(
        `SELECT * FROM automation_runs
         WHERE definition_id = ?
         ORDER BY started_at DESC, rowid DESC
         LIMIT ?`,
      )
      .all(definitionId, Math.max(1, Math.min(200, limit))) as RunRow[];
    return rows.map(rowToRunRecord);
  }

  getTriggerDueMap(definitionId: string): Map<string, number> {
    const db = this.ensureReady();
    const rows = db
      .prepare('SELECT trigger_id, cursor_json FROM automation_trigger_state WHERE definition_id = ?')
      .all(definitionId) as TriggerStateRow[];
    const map = new Map<string, number>();
    for (const row of rows) {
      const dueAtMs = parseDueCursor(row.cursor_json);
      if (dueAtMs !== null) map.set(row.trigger_id, dueAtMs);
    }
    return map;
  }

  upsertTriggerDue(
    definitionId: string,
    triggerId: string,
    dueAtMs: number | null,
    updatedAt: string,
  ): void {
    const db = this.ensureReady();
    const cursorJson = dueAtMs !== null ? JSON.stringify({ dueAtMs }) : null;
    db.prepare(
      `INSERT INTO automation_trigger_state (
        definition_id, trigger_id, cursor_json, updated_at
      ) VALUES (?, ?, ?, ?)
      ON CONFLICT(definition_id, trigger_id) DO UPDATE SET
        cursor_json = excluded.cursor_json,
        updated_at = excluded.updated_at`,
    ).run(definitionId, triggerId, cursorJson, updatedAt);
  }

  deleteTriggerStatesExcept(definitionId: string, keepTriggerIds: readonly string[]): void {
    const db = this.ensureReady();
    if (keepTriggerIds.length === 0) {
      db.prepare('DELETE FROM automation_trigger_state WHERE definition_id = ?').run(definitionId);
      return;
    }
    const placeholders = keepTriggerIds.map(() => '?').join(', ');
    db.prepare(
      `DELETE FROM automation_trigger_state
       WHERE definition_id = ? AND trigger_id NOT IN (${placeholders})`,
    ).run(definitionId, ...keepTriggerIds);
  }

  close(): void {
    if (this.db === null) return;
    const handle = this.db;
    this.db = null;
    handle.close();
  }
}
