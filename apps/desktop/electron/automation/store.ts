// SQLite persistence for F097 Local Automations (stored in <KODAX_HOME>/space/automations.sqlite).

import fs from 'node:fs';
import path from 'node:path';
import DatabaseConstructor from 'better-sqlite3';
import type BetterSqlite3 from 'better-sqlite3';
import {
  automationBudgetSchema,
  automationDefinitionSchema,
  automationErrorKindSchema,
  automationRunRecordSchema,
  automationTriggerSchema,
  type AutomationDefinitionT,
  type AutomationErrorKindT,
  type AutomationRunRecordT,
  type AutomationSessionModeT,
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
  model_tier TEXT,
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
  review_reason TEXT,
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
  pending_delta TEXT,
  pending_delta_json TEXT,
  pending_run_record_id TEXT,
  debounce_until INTEGER,
  cooldown_until INTEGER,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  next_retry_at TEXT,
  last_checked_at TEXT,
  last_success_at TEXT,
  last_fired_at TEXT,
  quiet_hits INTEGER NOT NULL DEFAULT 0,
  fired_hits INTEGER NOT NULL DEFAULT 0,
  error_kind TEXT,
  last_error TEXT,
  backoff_until INTEGER,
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
  readonly model_tier: string | null;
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
  readonly review_reason: string | null;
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

interface FullTriggerStateRow {
  readonly definition_id: string;
  readonly trigger_id: string;
  readonly cursor_json: string | null;
  readonly pending_cursor_json: string | null;
  readonly pending_delta: string | null;
  readonly pending_delta_json: string | null;
  readonly pending_run_record_id: string | null;
  readonly debounce_until: number | null;
  readonly cooldown_until: number | null;
  readonly consecutive_failures: number;
  readonly last_checked_at: string | null;
  readonly last_success_at: string | null;
  readonly last_fired_at: string | null;
  readonly quiet_hits: number;
  readonly fired_hits: number;
  readonly error_kind: string | null;
  readonly last_error: string | null;
  readonly backoff_until: number | null;
  readonly updated_at: string;
}

export interface AutomationTriggerState {
  readonly definitionId: string;
  readonly triggerId: string;
  readonly cursorJson: string | null;
  readonly pendingCursorJson: string | null;
  readonly pendingDelta: string | null;
  readonly pendingMetaJson: string | null;
  readonly pendingRunRecordId: string | null;
  readonly debounceUntil: number | null;
  readonly cooldownUntil: number | null;
  readonly consecutiveFailures: number;
  readonly lastCheckedAt: string | null;
  readonly lastSuccessAt: string | null;
  readonly lastFiredAt: string | null;
  readonly quietHits: number;
  readonly firedHits: number;
  readonly errorKind: AutomationErrorKindT | null;
  readonly lastError: string | null;
  readonly backoffUntil: number | null;
  readonly updatedAt: string;
}

function rowToTriggerState(row: FullTriggerStateRow): AutomationTriggerState {
  const parsedErrKind = row.error_kind
    ? automationErrorKindSchema.safeParse(row.error_kind)
    : null;
  return {
    definitionId: row.definition_id,
    triggerId: row.trigger_id,
    cursorJson: row.cursor_json,
    pendingCursorJson: row.pending_cursor_json,
    pendingDelta: row.pending_delta,
    pendingMetaJson: row.pending_delta_json ?? null,
    pendingRunRecordId: row.pending_run_record_id,
    debounceUntil: row.debounce_until,
    cooldownUntil: row.cooldown_until,
    consecutiveFailures: row.consecutive_failures ?? 0,
    lastCheckedAt: row.last_checked_at,
    lastSuccessAt: row.last_success_at,
    lastFiredAt: row.last_fired_at,
    quietHits: row.quiet_hits ?? 0,
    firedHits: row.fired_hits ?? 0,
    errorKind: parsedErrKind?.success ? parsedErrKind.data : null,
    lastError: row.last_error,
    backoffUntil: row.backoff_until,
    updatedAt: row.updated_at,
  };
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
  readonly lastCheckedAt?: number;
}

interface RunAggregateRow {
  readonly definition_id: string;
  readonly zero_token_quiet_hits: number | null;
  readonly total_tokens: number | null;
}

interface TriggerQuietAggregateRow {
  readonly definition_id: string;
  readonly trigger_quiet_hits: number | null;
  readonly last_success_at: string | null;
}

function parseTimestampMs(raw: string | null | undefined): number | undefined {
  if (!raw) return undefined;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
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
  ensureColumn(db, 'automation_definitions', defCols, 'budget_json', 'TEXT');
  ensureColumn(db, 'automation_definitions', defCols, 'review_reason', 'TEXT');
  ensureColumn(db, 'automation_definitions', defCols, 'model_tier', 'TEXT');

  const runCols = new Set(
    (db.prepare('PRAGMA table_info(automation_runs)').all() as TableColumnRow[]).map((c) => c.name),
  );
  ensureColumn(db, 'automation_runs', runCols, 'quiet', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'automation_runs', runCols, 'quiet_reason', 'TEXT');
  ensureColumn(db, 'automation_runs', runCols, 'input_tokens', 'INTEGER');
  ensureColumn(db, 'automation_runs', runCols, 'output_tokens', 'INTEGER');

  const trigCols = new Set(
    (db.prepare('PRAGMA table_info(automation_trigger_state)').all() as TableColumnRow[]).map(
      (c) => c.name,
    ),
  );
  ensureColumn(db, 'automation_trigger_state', trigCols, 'pending_delta', 'TEXT');
  ensureColumn(db, 'automation_trigger_state', trigCols, 'debounce_until', 'INTEGER');
  ensureColumn(db, 'automation_trigger_state', trigCols, 'cooldown_until', 'INTEGER');
  ensureColumn(db, 'automation_trigger_state', trigCols, 'last_success_at', 'TEXT');
  ensureColumn(db, 'automation_trigger_state', trigCols, 'last_fired_at', 'TEXT');
  ensureColumn(db, 'automation_trigger_state', trigCols, 'quiet_hits', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'automation_trigger_state', trigCols, 'fired_hits', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'automation_trigger_state', trigCols, 'error_kind', 'TEXT');
  ensureColumn(db, 'automation_trigger_state', trigCols, 'last_error', 'TEXT');
  ensureColumn(db, 'automation_trigger_state', trigCols, 'backoff_until', 'INTEGER');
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
    ...(row.model_tier === 'default' || row.model_tier === 'fast' || row.model_tier === 'deep'
      ? { modelTier: row.model_tier }
      : {}),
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
      ...(aggregate?.lastCheckedAt !== undefined ? { lastCheckedAt: aggregate.lastCheckedAt } : {}),
    },
    ...(row.blocked_reason ? { blockedReason: row.blocked_reason } : {}),
    ...(row.review_reason ? { reviewReason: row.review_reason } : {}),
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
    model_tier: def.modelTier ?? null,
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
    review_reason: def.reviewReason ?? null,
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
    const runRows = db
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
    for (const row of runRows) {
      map.set(row.definition_id, {
        zeroTokenQuietHits: row.zero_token_quiet_hits ?? 0,
        totalTokens: row.total_tokens ?? 0,
      });
    }
    const trigRows = db
      .prepare(
        `SELECT
          definition_id,
          COALESCE(SUM(quiet_hits), 0) AS trigger_quiet_hits,
          MAX(last_success_at) AS last_success_at
        FROM automation_trigger_state
        GROUP BY definition_id`,
      )
      .all() as TriggerQuietAggregateRow[];
    for (const row of trigRows) {
      const existing = map.get(row.definition_id);
      const lastCheckedAt = parseTimestampMs(row.last_success_at);
      map.set(row.definition_id, {
        zeroTokenQuietHits: (existing?.zeroTokenQuietHits ?? 0) + (row.trigger_quiet_hits ?? 0),
        totalTokens: existing?.totalTokens ?? 0,
        ...(lastCheckedAt !== undefined ? { lastCheckedAt } : {}),
      });
    }
    return map;
  }

  private loadRunAggregateFor(db: BetterSqlite3.Database, definitionId: string): RunAggregate {
    const runRow = db
      .prepare(
        `SELECT
          definition_id,
          SUM(CASE WHEN status = 'quiet_zero_token' THEN 1 ELSE 0 END) AS zero_token_quiet_hits,
          COALESCE(SUM(COALESCE(total_tokens, 0)), 0) AS total_tokens
        FROM automation_runs
        WHERE definition_id = ?`,
      )
      .get(definitionId) as RunAggregateRow | undefined;
    const trigRow = db
      .prepare(
        `SELECT
          definition_id,
          COALESCE(SUM(quiet_hits), 0) AS trigger_quiet_hits,
          MAX(last_success_at) AS last_success_at
        FROM automation_trigger_state
        WHERE definition_id = ?`,
      )
      .get(definitionId) as TriggerQuietAggregateRow | undefined;
    const lastCheckedAt = parseTimestampMs(trigRow?.last_success_at);
    return {
      zeroTokenQuietHits:
        (runRow?.zero_token_quiet_hits ?? 0) + (trigRow?.trigger_quiet_hits ?? 0),
      totalTokens: runRow?.total_tokens ?? 0,
      ...(lastCheckedAt !== undefined ? { lastCheckedAt } : {}),
    };
  }

  transaction<T>(fn: () => T): T {
    const db = this.ensureReady();
    return db.transaction(fn)();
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
        provider, model, model_tier, missed_run, overlap, budget_json, triggers_json,
        next_fire_at, last_run_at, last_run_status, last_run_session_id,
        quiet_hits, fired_hits, blocked_reason, review_reason, created_at, updated_at
      ) VALUES (
        @id, @revision_id, @name, @prompt, @project_root, @surface, @enabled, @state,
        @session_mode, @dedicated_session_id, @continuity_runs, @tool_profile, @permission_mode,
        @provider, @model, @model_tier, @missed_run, @overlap, @budget_json, @triggers_json,
        @next_fire_at, @last_run_at, @last_run_status, @last_run_session_id,
        @quiet_hits, @fired_hits, @blocked_reason, @review_reason, @created_at, @updated_at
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
          model_tier = @model_tier,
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
          review_reason = @review_reason,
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

  findRunBySessionId(
    sessionId: string,
  ): { readonly definitionId: string; readonly sessionMode: AutomationSessionModeT } | null {
    const db = this.ensureReady();
    const runRow = db
      .prepare(
        `SELECT d.id AS definition_id, d.session_mode AS session_mode
         FROM automation_runs r
         JOIN automation_definitions d ON d.id = r.definition_id
         WHERE r.session_id = ?
         ORDER BY r.started_at DESC, r.rowid DESC
         LIMIT 1`,
      )
      .get(sessionId) as { readonly definition_id: string; readonly session_mode: string } | undefined;
    if (runRow) {
      return {
        definitionId: runRow.definition_id,
        sessionMode: runRow.session_mode === 'reuse_dedicated' ? 'reuse_dedicated' : 'isolated',
      };
    }
    const dedicatedRow = db
      .prepare(
        `SELECT id AS definition_id, session_mode AS session_mode
         FROM automation_definitions
         WHERE dedicated_session_id = ?
         LIMIT 1`,
      )
      .get(sessionId) as { readonly definition_id: string; readonly session_mode: string } | undefined;
    if (!dedicatedRow) return null;
    return {
      definitionId: dedicatedRow.definition_id,
      sessionMode: dedicatedRow.session_mode === 'reuse_dedicated' ? 'reuse_dedicated' : 'isolated',
    };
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

  deleteTriggerState(definitionId: string, triggerId: string): void {
    const db = this.ensureReady();
    db.prepare('DELETE FROM automation_trigger_state WHERE definition_id = ? AND trigger_id = ?').run(
      definitionId,
      triggerId,
    );
  }

  getTriggerState(definitionId: string, triggerId: string): AutomationTriggerState | null {
    const db = this.ensureReady();
    const row = db
      .prepare('SELECT * FROM automation_trigger_state WHERE definition_id = ? AND trigger_id = ?')
      .get(definitionId, triggerId) as FullTriggerStateRow | undefined;
    return row ? rowToTriggerState(row) : null;
  }

  listTriggerStates(definitionId: string): AutomationTriggerState[] {
    const db = this.ensureReady();
    const rows = db
      .prepare('SELECT * FROM automation_trigger_state WHERE definition_id = ?')
      .all(definitionId) as FullTriggerStateRow[];
    return rows.map(rowToTriggerState);
  }

  saveTriggerBaseline(
    definitionId: string,
    triggerId: string,
    cursorJson: string,
    nowIso: string,
  ): void {
    const db = this.ensureReady();
    db.prepare(
      `INSERT INTO automation_trigger_state (
        definition_id, trigger_id, cursor_json, last_checked_at, last_success_at,
        consecutive_failures, error_kind, last_error, backoff_until, updated_at
      ) VALUES (?, ?, ?, ?, ?, 0, NULL, NULL, NULL, ?)
      ON CONFLICT(definition_id, trigger_id) DO UPDATE SET
        cursor_json = excluded.cursor_json,
        pending_cursor_json = NULL,
        pending_delta = NULL,
        pending_delta_json = NULL,
        pending_run_record_id = NULL,
        debounce_until = NULL,
        last_checked_at = excluded.last_checked_at,
        last_success_at = excluded.last_success_at,
        consecutive_failures = 0,
        error_kind = NULL,
        last_error = NULL,
        backoff_until = NULL,
        updated_at = excluded.updated_at`,
    ).run(definitionId, triggerId, cursorJson, nowIso, nowIso, nowIso);
  }

  recordTriggerZeroTokenQuiet(
    definitionId: string,
    triggerId: string,
    nowIso: string,
    clearPending = false,
    nextCursorJson?: string,
  ): void {
    const db = this.ensureReady();
    const clearSql = clearPending
      ? ', pending_cursor_json = NULL, pending_delta = NULL, pending_delta_json = NULL, debounce_until = NULL'
      : '';
    const cursorUpdateSql = nextCursorJson !== undefined ? ', cursor_json = excluded.cursor_json' : '';
    db.prepare(
      `INSERT INTO automation_trigger_state (
        definition_id, trigger_id, cursor_json, last_checked_at, last_success_at, quiet_hits, updated_at
      ) VALUES (?, ?, ?, ?, ?, 1, ?)
      ON CONFLICT(definition_id, trigger_id) DO UPDATE SET
        last_checked_at = excluded.last_checked_at,
        last_success_at = excluded.last_success_at,
        quiet_hits = quiet_hits + 1,
        consecutive_failures = 0,
        error_kind = NULL,
        last_error = NULL,
        backoff_until = NULL${cursorUpdateSql}${clearSql},
        updated_at = excluded.updated_at`,
    ).run(definitionId, triggerId, nextCursorJson ?? null, nowIso, nowIso, nowIso);
  }

  stageTriggerPending(
    definitionId: string,
    triggerId: string,
    pendingCursorJson: string,
    pendingDelta: string,
    debounceUntil: number | null,
    nowIso: string,
    pendingMetaJson: string | null = null,
  ): void {
    const db = this.ensureReady();
    db.prepare(
      `INSERT INTO automation_trigger_state (
        definition_id, trigger_id, pending_cursor_json, pending_delta, pending_delta_json, debounce_until,
        last_checked_at, last_success_at, consecutive_failures, error_kind, last_error,
        backoff_until, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL, NULL, ?)
      ON CONFLICT(definition_id, trigger_id) DO UPDATE SET
        pending_cursor_json = excluded.pending_cursor_json,
        pending_delta = excluded.pending_delta,
        pending_delta_json = excluded.pending_delta_json,
        debounce_until = excluded.debounce_until,
        last_checked_at = excluded.last_checked_at,
        last_success_at = excluded.last_success_at,
        consecutive_failures = 0,
        error_kind = NULL,
        last_error = NULL,
        backoff_until = NULL,
        updated_at = excluded.updated_at`,
    ).run(
      definitionId,
      triggerId,
      pendingCursorJson,
      pendingDelta,
      pendingMetaJson,
      debounceUntil,
      nowIso,
      nowIso,
      nowIso,
    );
  }

  listReportedItemKeys(definitionId: string): Set<string> {
    const db = this.ensureReady();
    const rows = db
      .prepare('SELECT item_key FROM automation_reported_items WHERE definition_id = ?')
      .all(definitionId) as Array<{ readonly item_key: string }>;
    return new Set(rows.map((r) => r.item_key));
  }

  private commitReportedItemsFromMeta(
    db: BetterSqlite3.Database,
    definitionId: string,
    metaJson: string | null,
    nowIso: string,
  ): void {
    if (!metaJson) return;
    let keys: string[] = [];
    try {
      const parsed: unknown = JSON.parse(metaJson);
      if (
        typeof parsed === 'object' &&
        parsed !== null &&
        Array.isArray((parsed as { reportedItemKeys?: unknown }).reportedItemKeys)
      ) {
        keys = (parsed as { reportedItemKeys: unknown[] }).reportedItemKeys.filter(
          (k): k is string => typeof k === 'string' && k.length > 0,
        );
      }
    } catch {
      return;
    }
    if (keys.length === 0) return;
    const insertStmt = db.prepare(
      `INSERT INTO automation_reported_items (definition_id, item_key, reported_at)
       VALUES (?, ?, ?)
       ON CONFLICT(definition_id, item_key) DO UPDATE SET reported_at = excluded.reported_at`,
    );
    for (const key of keys) {
      insertStmt.run(definitionId, key, nowIso);
    }
    db.prepare(
      `DELETE FROM automation_reported_items
       WHERE definition_id = ?
         AND item_key NOT IN (
           SELECT item_key FROM automation_reported_items
           WHERE definition_id = ?
           ORDER BY reported_at DESC, rowid DESC
           LIMIT 500
         )`,
    ).run(definitionId, definitionId);
  }

  touchTriggerChecked(definitionId: string, triggerId: string, nowIso: string): void {
    const db = this.ensureReady();
    db.prepare(
      `UPDATE automation_trigger_state
       SET last_checked_at = ?, last_success_at = ?, updated_at = ?
       WHERE definition_id = ? AND trigger_id = ?`,
    ).run(nowIso, nowIso, nowIso, definitionId, triggerId);
  }

  bindTriggerPendingRun(
    definitionId: string,
    triggerId: string,
    runRecordId: string,
    nowIso: string,
  ): void {
    const db = this.ensureReady();
    db.prepare(
      `UPDATE automation_trigger_state
       SET pending_run_record_id = ?, debounce_until = NULL, updated_at = ?
       WHERE definition_id = ? AND trigger_id = ?`,
    ).run(runRecordId, nowIso, definitionId, triggerId);
  }

  commitTriggerPendingForRun(
    definitionId: string,
    runRecordId: string,
    nowIso: string,
    cooldownUntilByTrigger: ReadonlyMap<string, number>,
  ): number {
    const db = this.ensureReady();
    const pendingRows = db
      .prepare(
        `SELECT trigger_id, pending_delta_json FROM automation_trigger_state
         WHERE definition_id = ? AND pending_run_record_id = ? AND pending_cursor_json IS NOT NULL`,
      )
      .all(definitionId, runRecordId) as Array<{
      readonly trigger_id: string;
      readonly pending_delta_json: string | null;
    }>;
    for (const row of pendingRows) {
      this.commitReportedItemsFromMeta(db, definitionId, row.pending_delta_json, nowIso);
      const cooldownUntil = cooldownUntilByTrigger.get(row.trigger_id) ?? null;
      db.prepare(
        `UPDATE automation_trigger_state SET
          cursor_json = pending_cursor_json,
          pending_cursor_json = NULL,
          pending_delta = NULL,
          pending_delta_json = NULL,
          pending_run_record_id = NULL,
          debounce_until = NULL,
          cooldown_until = CASE
            WHEN ? IS NOT NULL THEN MAX(COALESCE(cooldown_until, 0), ?)
            ELSE cooldown_until
          END,
          last_fired_at = ?,
          fired_hits = fired_hits + 1,
          consecutive_failures = 0,
          error_kind = NULL,
          last_error = NULL,
          backoff_until = NULL,
          updated_at = ?
         WHERE definition_id = ? AND trigger_id = ?`,
      ).run(cooldownUntil, cooldownUntil, nowIso, nowIso, definitionId, row.trigger_id);
    }
    return pendingRows.length;
  }

  hasPendingCursorForRun(definitionId: string, runRecordId: string): boolean {
    const db = this.ensureReady();
    const row = db
      .prepare(
        `SELECT 1 AS hit FROM automation_trigger_state
         WHERE definition_id = ? AND pending_run_record_id = ? AND pending_cursor_json IS NOT NULL
         LIMIT 1`,
      )
      .get(definitionId, runRecordId);
    return row !== undefined;
  }

  rollbackTriggerPending(definitionId: string, triggerId: string, nowIso: string): void {
    const db = this.ensureReady();
    db.prepare(
      `UPDATE automation_trigger_state SET
        pending_cursor_json = NULL,
        pending_delta = NULL,
        pending_delta_json = NULL,
        pending_run_record_id = NULL,
        debounce_until = NULL,
        updated_at = ?
       WHERE definition_id = ? AND trigger_id = ? AND pending_run_record_id IS NULL`,
    ).run(nowIso, definitionId, triggerId);
  }

  rollbackTriggerPendingForRun(definitionId: string, runRecordId: string, nowIso: string): void {
    const db = this.ensureReady();
    db.prepare(
      `UPDATE automation_trigger_state SET
        pending_cursor_json = NULL,
        pending_delta = NULL,
        pending_delta_json = NULL,
        pending_run_record_id = NULL,
        debounce_until = NULL,
        updated_at = ?
       WHERE definition_id = ? AND pending_run_record_id = ?`,
    ).run(nowIso, definitionId, runRecordId);
  }

  rollbackAllTriggerPending(definitionId: string, nowIso: string): void {
    const db = this.ensureReady();
    db.prepare(
      `UPDATE automation_trigger_state SET
        pending_cursor_json = NULL,
        pending_delta = NULL,
        pending_delta_json = NULL,
        pending_run_record_id = NULL,
        debounce_until = NULL,
        consecutive_failures = 0,
        error_kind = NULL,
        last_error = NULL,
        backoff_until = NULL,
        updated_at = ?
       WHERE definition_id = ?`,
    ).run(nowIso, definitionId);
  }

  commitAllTriggerPending(definitionId: string, nowIso: string): void {
    const db = this.ensureReady();
    const pendingRows = db
      .prepare(
        `SELECT pending_delta_json FROM automation_trigger_state
         WHERE definition_id = ? AND pending_delta_json IS NOT NULL`,
      )
      .all(definitionId) as Array<{ readonly pending_delta_json: string | null }>;
    for (const row of pendingRows) {
      this.commitReportedItemsFromMeta(db, definitionId, row.pending_delta_json, nowIso);
    }
    db.prepare(
      `UPDATE automation_trigger_state SET
        cursor_json = COALESCE(pending_cursor_json, cursor_json),
        pending_cursor_json = NULL,
        pending_delta = NULL,
        pending_delta_json = NULL,
        pending_run_record_id = NULL,
        debounce_until = NULL,
        last_fired_at = CASE WHEN pending_cursor_json IS NOT NULL THEN ? ELSE last_fired_at END,
        consecutive_failures = 0,
        error_kind = NULL,
        last_error = NULL,
        backoff_until = NULL,
        updated_at = ?
       WHERE definition_id = ?`,
    ).run(nowIso, nowIso, definitionId);
  }

  recordTriggerError(
    definitionId: string,
    triggerId: string,
    errorKind: AutomationErrorKindT,
    lastError: string,
    nowIso: string,
    backoffUntil: number | null,
    overrideConsecutiveFailures?: number,
  ): void {
    const db = this.ensureReady();
    if (overrideConsecutiveFailures !== undefined) {
      db.prepare(
        `INSERT INTO automation_trigger_state (
          definition_id, trigger_id, consecutive_failures, last_checked_at,
          error_kind, last_error, backoff_until, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(definition_id, trigger_id) DO UPDATE SET
          consecutive_failures = excluded.consecutive_failures,
          last_checked_at = excluded.last_checked_at,
          error_kind = excluded.error_kind,
          last_error = excluded.last_error,
          backoff_until = excluded.backoff_until,
          updated_at = excluded.updated_at`,
      ).run(
        definitionId,
        triggerId,
        overrideConsecutiveFailures,
        nowIso,
        errorKind,
        lastError,
        backoffUntil,
        nowIso,
      );
      return;
    }
    db.prepare(
      `INSERT INTO automation_trigger_state (
        definition_id, trigger_id, consecutive_failures, last_checked_at,
        error_kind, last_error, backoff_until, updated_at
      ) VALUES (?, ?, 1, ?, ?, ?, ?, ?)
      ON CONFLICT(definition_id, trigger_id) DO UPDATE SET
        consecutive_failures = consecutive_failures + 1,
        last_checked_at = excluded.last_checked_at,
        error_kind = excluded.error_kind,
        last_error = excluded.last_error,
        backoff_until = excluded.backoff_until,
        updated_at = excluded.updated_at`,
    ).run(definitionId, triggerId, nowIso, errorKind, lastError, backoffUntil, nowIso);
  }

  listInFlightRuns(definitionId?: string): AutomationRunRecordT[] {
    const db = this.ensureReady();
    const rows = definitionId
      ? (db
          .prepare(
            `SELECT * FROM automation_runs
             WHERE definition_id = ? AND status IN ('dispatched', 'waiting_interaction')
             ORDER BY started_at ASC`,
          )
          .all(definitionId) as RunRow[])
      : (db
          .prepare(
            `SELECT * FROM automation_runs
             WHERE status IN ('dispatched', 'waiting_interaction')
             ORDER BY started_at ASC`,
          )
          .all() as RunRow[]);
    return rows.map(rowToRunRecord);
  }

  listDefinitionIdsNeedingRecovery(): string[] {
    const db = this.ensureReady();
    const rows = db
      .prepare(
        `SELECT id FROM automation_definitions WHERE state = 'running'
         UNION
         SELECT DISTINCT definition_id AS id FROM automation_runs
          WHERE status IN ('dispatched', 'waiting_interaction')
         UNION
         SELECT DISTINCT definition_id AS id FROM automation_trigger_state
          WHERE pending_run_record_id IS NOT NULL`,
      )
      .all() as Array<{ readonly id: string }>;
    return rows.map((r) => r.id);
  }

  checkpointAndClose(): void {
    if (this.db === null) return;
    const handle = this.db;
    this.db = null;
    try {
      handle.pragma('wal_checkpoint(TRUNCATE)');
    } finally {
      handle.close();
    }
  }

  close(): void {
    if (this.db === null) return;
    const handle = this.db;
    this.db = null;
    handle.close();
  }
}

export const SANITIZED_COPY_SUMMARY = 'Sanitized during data-root copy';

function runSanitizeTransaction(db: BetterSqlite3.Database, nowIso: string): void {
  db.transaction(() => {
    db.prepare(
      `UPDATE automation_definitions
       SET state = 'paused',
           enabled = 0,
           next_fire_at = NULL,
           last_run_status = CASE
             WHEN last_run_status IN ('dispatched', 'waiting_interaction') THEN 'stopped'
             ELSE last_run_status
           END,
           updated_at = ?
       WHERE state = 'running'`,
    ).run(nowIso);

    db.prepare(
      `UPDATE automation_definitions
       SET last_run_status = 'stopped',
           updated_at = ?
       WHERE last_run_status IN ('dispatched', 'waiting_interaction')`,
    ).run(nowIso);

    db.prepare(
      `UPDATE automation_runs
       SET status = 'stopped',
           summary = ?,
           ended_at = COALESCE(ended_at, ?)
       WHERE status IN ('dispatched', 'waiting_interaction')`,
    ).run(SANITIZED_COPY_SUMMARY, nowIso);

    db.prepare(
      `UPDATE automation_trigger_state
       SET pending_cursor_json = NULL,
           pending_delta = NULL,
           pending_delta_json = NULL,
           pending_run_record_id = NULL,
           debounce_until = NULL,
           backoff_until = NULL,
           updated_at = ?
       WHERE pending_cursor_json IS NOT NULL
          OR pending_delta IS NOT NULL
          OR pending_delta_json IS NOT NULL
          OR pending_run_record_id IS NOT NULL
          OR debounce_until IS NOT NULL
          OR backoff_until IS NOT NULL`,
    ).run(nowIso);
  })();
}

/**
 * ADR-011 data-root copy hygiene: opens `<targetDataRoot>/space/automations.sqlite` only if
 * present, atomically pauses any `running` definitions, stops in-flight runs, clears uncommitted
 * 2PC pending trigger state / debounce / backoff timers while preserving definitions & committed
 * cursors, checkpoints WAL, and closes the database handle cleanly.
 */
export function sanitizeCopiedAutomationDb(targetDataRoot: string): void {
  const dbPath = path.join(targetDataRoot, 'space', 'automations.sqlite');
  if (!fs.existsSync(dbPath)) return;

  const db = new DatabaseConstructor(dbPath);
  try {
    db.pragma('busy_timeout = 5000');
    db.pragma('foreign_keys = ON');
    const hasTable = db
      .prepare("SELECT 1 AS hit FROM sqlite_master WHERE type = 'table' AND name = 'automation_definitions'")
      .get();
    if (!hasTable) return;

    runIdempotentMigrations(db);
    runSanitizeTransaction(db, new Date().toISOString());
  } finally {
    try {
      db.pragma('wal_checkpoint(TRUNCATE)');
    } finally {
      db.close();
    }
  }
}
