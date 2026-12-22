/**
 * Run control facts from the v2 Host, in the shapes Space already exposes.
 * v2 `session.cancel` answers `{}`; the Run read after it says how far the Stop got.
 */
import type { HostCallResult } from '@kodax-ai/kodax/client';
import { MAX_RUNTIME_REASON, type SpaceRuntimeRunStopReceiptT } from '@kodax-space/space-ipc-schema';
import { redactDiagnosticText } from '../../diagnostics/redaction.js';

export type HostRun = HostCallResult<'run.get', 'local'>['run'];

/** Host messages and tool-supplied endRun reasons are free text. */
export function hostRunReason(text: string | undefined): string | undefined {
  const reason = text?.trim();
  return reason ? redactDiagnosticText(reason).slice(0, MAX_RUNTIME_REASON) : undefined;
}

export interface HostRunResult {
  readonly runId: string;
  readonly sessionId: string;
  readonly phase: 'completed' | 'failed' | 'cancelled' | 'interrupted' | 'unknown';
  readonly error?: Error;
}

const RECEIPT_PHASES = new Set<string>([
  'queued',
  'running',
  'waiting_agent',
  'recovering',
  'waiting_permission',
  'waiting_user_input',
  'unknown',
  'completed',
  'failed',
  'cancelled',
  'interrupted',
]);

type StopPhase = SpaceRuntimeRunStopReceiptT['phase'];

/**
 * The Session's working Run from `run.list` (newest first): the oldest one in
 * progress, since a queued Run has its own controls and a Stop does not apply to it.
 */
export function activeHostRunId(sessionId: string, runs: readonly HostRun[]): string | undefined {
  if (runs.some((run) => run.sessionId !== sessionId))
    throw new Error('The Host returned a Run of a different Session identity.');
  return [...runs].reverse().find((run) => run.outcome === undefined && run.phase !== 'queued')?.id;
}

export const ENDED_RUN_PHASES = new Set(['completed', 'failed', 'cancelled', 'interrupted']);

/**
 * The Session's working Run from the v2 Session view, whose runs are in admission order and
 * carry no outcome: the oldest one that is neither queued nor ended.
 */
export function activeViewRunId(
  runs: readonly { readonly id: string; readonly phase: string }[],
): string | undefined {
  return runs.find((run) => run.phase !== 'queued' && !ENDED_RUN_PHASES.has(run.phase))?.id;
}

/** A Stop is confirmed once the Run has an outcome. */
export function projectHostStopReceipt(
  requestId: string,
  run: HostRun,
): SpaceRuntimeRunStopReceiptT {
  const receipt = {
    runId: run.id,
    sessionId: run.sessionId,
    accepted: true,
    state: run.outcome === undefined ? ('unknown' as const) : ('confirmed' as const),
    outcome: run.outcome?.status ?? 'unknown',
    phase: RECEIPT_PHASES.has(run.phase) ? (run.phase as StopPhase) : 'unknown',
    revision: 0,
  };
  return { ...receipt, sessionCancellation: { requestId, frontier: 0, receipts: [receipt] } };
}

/**
 * A Run's outcome in the result shape RealSession reads: how it ended, and why when it did not
 * complete. A Run without an outcome is not known to have ended.
 */
export function hostRunResult(run: HostRun): HostRunResult {
  const ended = { runId: run.id, sessionId: run.sessionId };
  if (run.outcome === undefined) return { ...ended, phase: 'unknown' };
  const { status, signalReason } = run.outcome;
  const message = hostRunReason(run.outcome.message) ?? hostRunReason(signalReason);
  return status === 'completed' || message === undefined
    ? { ...ended, phase: status }
    : { ...ended, phase: status, error: new Error(message) };
}
