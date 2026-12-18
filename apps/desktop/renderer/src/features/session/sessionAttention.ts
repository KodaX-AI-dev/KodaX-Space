import type { Project, SessionMeta } from '@kodax-space/space-ipc-schema';
import { canonProjectRootBrowser } from '../../lib/projectPath.js';
import type { SessionStatus } from './useSessionStatus.js';

/** Why a Session needs the user, most urgent first. Running is activity, not attention. */
export type AttentionKind = 'awaiting' | 'error' | 'done';

export const ATTENTION_PRIORITY: readonly AttentionKind[] = ['awaiting', 'error', 'done'];

export interface AttentionSummary {
  readonly total: number;
  readonly top: AttentionKind | null;
  readonly counts: Readonly<Record<AttentionKind, number>>;
}

export interface AttentionSessionFlags {
  readonly pinnedAt?: number;
  readonly archivedAt?: number;
  readonly unread?: boolean;
}

export interface ReachableSessionsInput {
  readonly sessions: readonly SessionMeta[];
  readonly projects: readonly Project[];
  readonly sessionFlags: Readonly<Record<string, AttentionSessionFlags | undefined>>;
  readonly welcomeDraftSessionId: string | null;
  readonly currentSessionId: string | null;
}

export interface AttentionSessionItem {
  readonly session: SessionMeta;
  readonly kind: AttentionKind;
}

const ATTENTION_RANK: Readonly<Record<AttentionKind, number>> = {
  awaiting: 0,
  error: 1,
  done: 2,
};

/**
 * Sessions the user can actually see or open from Space (active/collapsed/archived projects,
 * pinned tasks, or the currently open Session). Excludes welcome drafts and orphan external Runs.
 */
export function selectReachableSessions(input: ReachableSessionsInput): SessionMeta[] {
  const projectRoots =
    input.projects.length > 0
      ? new Set(input.projects.map((project) => canonProjectRootBrowser(project.path)))
      : null;
  return input.sessions.filter((session) => {
    if (session.sessionId === input.welcomeDraftSessionId) return false;
    if (projectRoots === null) return true;
    if (session.sessionId === input.currentSessionId) return true;
    if (input.sessionFlags[session.sessionId]?.pinnedAt !== undefined) return true;
    return projectRoots.has(canonProjectRootBrowser(session.projectRoot));
  });
}

/**
 * One rule shared by the native OS badge and the sidebar attention bar, ordered by urgency then
 * recency so both surfaces always report the exact same Sessions.
 */
export function collectAttentionSessions(
  input: ReachableSessionsInput & {
    readonly statusFor: (sessionId: string) => SessionStatus;
  },
): AttentionSessionItem[] {
  const items: AttentionSessionItem[] = [];
  for (const session of selectReachableSessions(input)) {
    const kind = sessionAttentionKind({
      status: input.statusFor(session.sessionId),
      unread: input.sessionFlags[session.sessionId]?.unread === true,
      isCurrent: session.sessionId === input.currentSessionId,
    });
    if (kind !== null) items.push({ session, kind });
  }
  items.sort(
    (a, b) =>
      ATTENTION_RANK[a.kind] - ATTENTION_RANK[b.kind] ||
      b.session.lastActivityAt - a.session.lastActivityAt,
  );
  return items;
}

/**
 * Error "seen" is only recorded when a Session is opened, so an error raised in the Session being
 * viewed would never clear. It counts only while still unread (it happened while the window was
 * hidden); the focus handler clears unread once the user actually looks.
 */
export function sessionAttentionKind(input: {
  readonly status: SessionStatus;
  readonly unread: boolean;
  readonly isCurrent: boolean;
}): AttentionKind | null {
  if (input.status === 'awaiting') return 'awaiting';
  if (input.status === 'running') return null;
  if (input.status === 'error' && (!input.isCurrent || input.unread)) return 'error';
  return input.unread ? 'done' : null;
}

export function summarizeAttention(kinds: Iterable<AttentionKind | null>): AttentionSummary {
  const counts: Record<AttentionKind, number> = { awaiting: 0, error: 0, done: 0 };
  let total = 0;
  for (const kind of kinds) {
    if (kind === null) continue;
    counts[kind] += 1;
    total += 1;
  }
  const top = ATTENTION_PRIORITY.find((kind) => counts[kind] > 0) ?? null;
  return { total, top, counts };
}

export interface SessionAttentionContext {
  readonly statusFor: (sessionId: string) => SessionStatus;
  readonly isUnread: (sessionId: string) => boolean;
  readonly currentSessionId: string | null;
}

export function attentionKindOf(
  sessionId: string,
  context: SessionAttentionContext,
): AttentionKind | null {
  return sessionAttentionKind({
    status: context.statusFor(sessionId),
    unread: context.isUnread(sessionId),
    isCurrent: sessionId === context.currentSessionId,
  });
}

/** One rule for every place that summarizes hidden Sessions (project, archived group, surface). */
export function summarizeSessionAttention(
  sessionIds: Iterable<string>,
  context: SessionAttentionContext,
): AttentionSummary {
  const kinds: (AttentionKind | null)[] = [];
  for (const sessionId of sessionIds) kinds.push(attentionKindOf(sessionId, context));
  return summarizeAttention(kinds);
}
