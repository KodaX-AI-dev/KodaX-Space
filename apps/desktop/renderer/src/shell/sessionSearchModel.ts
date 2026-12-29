import type { Project, SessionSearchSummary } from '@kodax-space/space-ipc-schema';
import { scoreCandidate } from '../lib/fuzzy.js';
import { canonProjectRootBrowser as canon } from '../lib/projectPath.js';

export function visibleProjects(projects: readonly Project[]): Map<string, Project> {
  return new Map(projects.filter((p) => !p.archived).map((p) => [canon(p.path), p]));
}

export function words(query: string): string[] {
  return query.trim().toLowerCase().split(/\s+/).filter(Boolean);
}

export function filterProjectSessions<T extends SessionSearchSummary>(
  sessions: readonly T[],
  projects: ReadonlyMap<string, Project>,
  query: string,
): T[] {
  const tokens = words(query);
  return sessions.filter((s) => {
    const project = projects.get(canon(s.projectRoot));
    if (!project) return false;
    const name = project.name.toLowerCase(),
      title = s.title?.toLowerCase() ?? '';
    return tokens.every((t) => name.includes(t) || title.includes(t));
  });
}

export function prepareSearch(
  sessions: readonly SessionSearchSummary[],
  projects: ReadonlyMap<string, Project>,
) {
  const rows = [];
  for (const session of sessions) {
    const root = canon(session.projectRoot);
    if (projects.has(root))
      rows.push({ session, root, title: (session.title || session.sessionId).toLowerCase() });
  }
  rows.sort((a, b) => b.session.lastActivityAt - a.session.lastActivityAt);
  return rows;
}

export function rankSessions(
  rows: ReturnType<typeof prepareSearch>,
  projects: ReadonlyMap<string, Project>,
  query: string,
  scope?: string,
): SessionSearchSummary[] {
  const text = query.trim().toLowerCase();
  const tokens = words(text);
  const byRoot = new Map<string, { missing: string[]; fuzzy: number }>();
  for (const [root, p] of projects) {
    const name = p.name.toLowerCase();
    byRoot.set(root, {
      missing: tokens.filter((t) => !name.includes(t)),
      fuzzy: tokens.length === 1 ? scoreCandidate(name, text) : -Infinity,
    });
  }
  const tiers: SessionSearchSummary[][] = [[], [], [], [], []];
  const fuzzy: { session: SessionSearchSummary; score: number }[] = [];
  for (const { session, root, title } of rows) {
    if (scope && root !== scope) continue;
    const project = byRoot.get(root)!;
    if (!text || title === text) tiers[0]!.push(session);
    else if (title.startsWith(text)) tiers[1]!.push(session);
    else if (title.includes(text)) tiers[2]!.push(session);
    else if (!project.missing.length) tiers[4]!.push(session);
    else if (tokens.length > 1) {
      if (project.missing.every((token) => title.includes(token))) tiers[3]!.push(session);
    } else {
      const score = Math.max(
        project.fuzzy,
        title.includes(text[0]!) ? scoreCandidate(title, text) : -Infinity,
      );
      if (Number.isFinite(score)) fuzzy.push({ session, score });
    }
  }
  fuzzy.sort((a, b) => b.score - a.score);
  return tiers[0]!.concat(
    ...tiers.slice(1),
    fuzzy.map((m) => m.session),
  );
}

export function searchSessions(
  sessions: readonly SessionSearchSummary[],
  projects: ReadonlyMap<string, Project>,
  query: string,
  scope?: string,
) {
  return rankSessions(prepareSearch(sessions, projects), projects, query, scope);
}

export function resolveMessagePosition(
  message: { role: string; snippet: string },
  hits: readonly { role: string; snippet: string; itemId: string }[],
): string | undefined {
  const excerpt = message.snippet.trim();
  const matches = hits.filter(
    (h) => h.role === message.role && h.snippet.replace(/\s+/g, ' ').includes(excerpt),
  );
  return matches.length === 1 ? matches[0]?.itemId : undefined;
}
