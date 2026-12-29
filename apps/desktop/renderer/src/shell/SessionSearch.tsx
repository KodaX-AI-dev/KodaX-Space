import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Folder, MessageSquare, Search, X } from 'lucide-react';
import type {
  ChannelOutput,
  SessionMeta,
  SessionSearchSummary,
  Surface,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../i18n/I18nProvider.js';
import { useAppStore } from '../store/appStore.js';
import { useSurfaceStore } from '../store/surface.js';
import { Portal } from '../components/Portal.js';
import { isImeComposing, useModalFocusTrap } from '../lib/uiInteraction.js';
import { canonProjectRootBrowser as canon } from '../lib/projectPath.js';
import { pushToast } from '../store/toastStore.js';
import {
  resolveMessagePosition,
  prepareSearch,
  rankSessions,
  visibleProjects,
  words,
} from './sessionSearchModel.js';
import {
  useSearchNavigation,
  openSessionSearch,
  type SearchRequest,
  type SearchMode,
} from './sessionSearchNavigation.js';

function formatAgo(ts: number, now: number, rtf: Intl.RelativeTimeFormat): string {
  const diff = Math.max(0, now - ts);
  const sec = Math.floor(diff / 1000);

  if (sec < 60) return rtf.format(0, 'second');
  const min = Math.floor(sec / 60);
  if (min < 60) return rtf.format(-min, 'minute');
  const hr = Math.floor(min / 60);
  if (hr < 24) return rtf.format(-hr, 'hour');
  const day = Math.floor(hr / 24);
  if (day < 7) return rtf.format(-day, 'day');
  const wk = Math.floor(day / 7);
  if (wk < 4) return rtf.format(-wk, 'week');
  const mo = Math.floor(day / 30);
  if (mo < 12) return rtf.format(-mo, 'month');
  return rtf.format(-Math.floor(day / 365), 'year');
}

export function highlightMatch(text: string, query: string, fuzzy = false): React.ReactNode {
  if (!query.trim()) return text;
  const lower = text.toLowerCase();
  const indices = new Set<number>();
  for (const term of words(query)) {
    const start = lower.indexOf(term);
    if (start >= 0) {
      for (let i = start; i < start + term.length; i++) indices.add(i);
    } else if (fuzzy) {
      const positions: number[] = [];
      for (let i = 0; i < term.length; i++) {
        const index = lower.indexOf(term[i]!, (positions.at(-1) ?? -1) + 1);
        if (index < 0) break;
        positions.push(index);
      }
      if (positions.length === term.length) positions.forEach((i) => indices.add(i));
    }
  }
  if (!indices.size) return text;
  const spans: React.ReactNode[] = [];
  for (let i = 0; i < text.length; ) {
    const mark = indices.has(i);
    let end = i + 1;
    while (end < text.length && indices.has(end) === mark) end++;
    spans.push(
      mark ? (
        <mark key={i} className="bg-accent/35 text-fg-primary rounded-sm">
          {text.slice(i, end)}
        </mark>
      ) : (
        text.slice(i, end)
      ),
    );
    i = end;
  }
  return spans;
}

export function revealSession(id: string): void {
  const state = useAppStore.getState();
  const session = state.sessions.find((s) => s.sessionId === id);
  const project =
    session && state.projects.find((p) => canon(p.path) === canon(session.projectRoot));
  if (project && state.expandedProjects[project.path] === false)
    state.toggleProjectExpanded(project.path, true);
  state.setCurrentSession(id);
  requestAnimationFrame(() =>
    document
      .querySelector<HTMLElement>('[data-testid="sidebar-session-row"][aria-current="page"]')
      ?.scrollIntoView({ block: 'nearest' }),
  );
}

export function SessionSearchController({
  onNavigate,
}: {
  onNavigate: () => void;
}): JSX.Element | null {
  const surface = useSurfaceStore((s) => s.currentSurface);
  const request = useSearchNavigation((s) => s.request);
  useEffect(() => {
    const shortcut = (e: KeyboardEvent): void => {
      if (
        e.defaultPrevented ||
        isImeComposing(e) ||
        e.shiftKey ||
        e.altKey ||
        !(e.metaKey || e.ctrlKey) ||
        e.key.toLowerCase() !== 'p'
      )
        return;
      if (
        document.querySelector('[aria-modal="true"],dialog[open]') ||
        (e.target instanceof Element && e.target.closest('.xterm, [inert]'))
      )
        return;
      e.preventDefault();
      openSessionSearch();
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);
  useEffect(() => {
    useSearchNavigation.setState({ request: null, jump: null });
  }, [surface]);
  if (!request) return null;
  return (
    <SearchDialog
      key={surface}
      surface={surface}
      request={request}
      onClose={() => useSearchNavigation.setState({ request: null })}
      onPick={(id, jump) => {
        useSearchNavigation.setState({
          request: null,
          filter: '',
          recent: false,
          jump: jump ? { sessionId: id, ...jump } : null,
        });
        onNavigate();
        revealSession(id);
      }}
    />
  );
}

let lastPage: ChannelOutput<'session.searchSummaries'> | undefined;

function useSearchHistory(
  surface: Surface,
  change: number,
  projectRoot?: string,
  bodyVersion?: string,
) {
  const [history, setHistory] = useState<readonly SessionSearchSummary[]>([]);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'failed' | 'limited'>('loading');
  useEffect(() => {
    let cancelled = false;
    setPhase((current) => (current === 'failed' ? 'loading' : current));
    const load = async (): Promise<void> => {
      try {
        const result = await window.kodaxSpace?.invoke('session.searchSummaries', {
          surface,
          projectRoot,
          version: lastPage?.version,
        });
        if (cancelled) return;
        if (!result?.ok) {
          setPhase('failed');
          return;
        }
        if (!result.data.unchanged) lastPage = result.data;
        setHistory(lastPage?.sessions ?? []);
        setPhase(result.data.limited ? 'limited' : 'ready');
      } catch {
        if (!cancelled) setPhase('failed');
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [surface, projectRoot, bodyVersion, change]);
  const sessions = useAppStore((s) => s.sessions);
  const draft = useAppStore((s) => s.welcomeDraftSessionId);
  const flags = useAppStore((s) => s.sessionFlags);
  const candidates = useMemo(() => {
    const rows = phase === 'failed' || phase === 'loading' ? sessions : history;
    return rows.filter(
      (s) =>
        (s.surface ?? 'code') === surface &&
        s.sessionId !== draft &&
        flags[s.sessionId]?.archivedAt === undefined,
    );
  }, [history, sessions, surface, draft, flags, phase]);
  return { phase, candidates };
}

async function resolveResult(hit: SessionSearchSummary): Promise<SessionMeta | undefined> {
  const res = await window.kodaxSpace?.invoke('session.list', {
    surface: hit.surface,
    projectRoot: hit.projectRoot,
    sessionIds: [hit.sessionId],
  });
  return res?.ok
    ? res.data.sessions.find(
        (s) =>
          s.sessionId === hit.sessionId &&
          s.surface === hit.surface &&
          canon(s.projectRoot) === canon(hit.projectRoot),
      )
    : undefined;
}

type BodyResult = ChannelOutput<'session.searchBody'>;
type BodyHit = BodyResult['hits'][number];
const empty: BodyResult = { hits: [], pending: 0, skipped: 0, more: false };

function useBodySearch(
  surface: Surface,
  change: number,
  projectRoot: string | undefined,
  query: string,
) {
  const [limit, setLimit] = useState(12);
  const [revision, setRevision] = useState<string>();
  const [state, setState] = useState<{ key: string; data: BodyResult; error: boolean }>();
  const key = JSON.stringify([surface, projectRoot, query]);
  useEffect(() => setLimit(12), [key]);
  useEffect(() => {
    if (!query) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    async function load(): Promise<void> {
      try {
        const result = await window.kodaxSpace?.invoke('session.searchBody', {
          surface,
          projectRoot,
          query,
          limit,
        });
        if (cancelled) return;
        if (!result?.ok) {
          setState({ key, data: empty, error: true });
          return;
        }
        if (result.data.version && lastPage?.version !== result.data.version)
          setRevision(result.data.version);
        setState({ key, data: result.data, error: false });
        if (result.data.pending) timer = setTimeout(() => void load(), 900);
      } catch {
        if (!cancelled) setState({ key, data: empty, error: true });
      }
    }
    timer = setTimeout(() => void load(), 260);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [key, query, surface, projectRoot, limit, change]);
  const current = state?.key === key ? state : undefined;
  const data = current?.data ?? empty;
  return {
    ...data,
    revision,
    more: data.more && limit < 50,
    capped: data.more && limit === 50,
    loading: !!query && !current,
    error: current?.error,
    showMore: () => setLimit((n) => Math.min(50, n + 12)),
  };
}

async function locateBodyMessage(
  sessionId: string,
  query: string,
  message: BodyHit,
): Promise<string | undefined> {
  // SDK history.search accepts a literal phrase. Look up the same anchor used by the worker.
  try {
    const reply = await window.kodaxSpace?.invoke('session.productSearch', {
      sessionId,
      query: query.trim().split(/\s+/)[0]!,
    });
    return reply?.ok ? resolveMessagePosition(message, reply.data.hits) : undefined;
  } catch (error) {
    console.warn('[search] could not locate message', error);
    return undefined;
  }
}

interface SearchProps {
  surface: Surface;
  request: SearchRequest;
  onPick: (id: string, jump?: { itemId: string; request: SearchRequest }) => void;
  onClose: () => void;
}

function SearchDialog({ surface, request, onPick, onClose }: SearchProps): JSX.Element {
  const { t, effectiveLocale } = useI18n();
  const dialog = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  useModalFocusTrap({ active: true, containerRef: dialog, initialFocusRef: input });
  const [query, setQuery] = useState(request.query);
  const deferred = useDeferredValue(query);
  const [composing, setComposing] = useState(false);
  const [mode, setMode] = useState<SearchMode>(request.mode);
  const [local, setLocal] = useState(!!request.projectRoot);
  const [index, setIndex] = useState(0);
  const [limit, setLimit] = useState(50);
  const [opening, setOpening] = useState(false);
  const [failed, setFailed] = useState(false);
  const projects = useAppStore((s) => s.projects);
  const path = useAppStore((s) => s.currentProjectPath);
  const roots = useMemo(() => visibleProjects(projects), [projects]);
  const target = request.projectRoot ?? path;
  const current = target ? roots.get(canon(target)) : undefined;
  const projectRoot = local ? current?.path : undefined;
  const [change, refresh] = useState(0);
  useEffect(() => window.kodaxSpace?.on('session.searchChanged', () => refresh((v) => v + 1)), []);
  const body = useBodySearch(
    surface,
    change,
    projectRoot,
    composing || mode === 'titles' ? '' : query.trim(),
  );
  const { candidates, phase } = useSearchHistory(surface, change, projectRoot, body.revision);
  const prepared = useMemo(() => prepareSearch(candidates, roots), [candidates, roots]);
  const titles = useMemo(
    () =>
      mode === 'body'
        ? []
        : rankSessions(prepared, roots, deferred, projectRoot ? canon(projectRoot) : undefined),
    [prepared, roots, deferred, projectRoot, mode],
  );
  const byId = useMemo(
    () => new Map(prepared.map((r) => [r.session.sessionId, r.session])),
    [prepared],
  );

  const visibleTitles = mode === 'all' && deferred.trim() ? Math.min(5, limit) : limit;
  const results = useMemo(() => {
    const rows: { hit: SessionSearchSummary; message?: BodyHit }[] = titles
      .slice(0, visibleTitles)
      .map((hit) => ({ hit }));
    for (const message of body.hits) {
      const hit = byId.get(message.sessionId);
      if (hit && (!projectRoot || canon(hit.projectRoot) === canon(projectRoot)))
        rows.push({ hit, message });
    }
    return rows;
  }, [titles, visibleTitles, body.hits, byId, projectRoot]);
  const names = useMemo(() => {
    const seen = new Set<string>(),
      duplicates = new Set<string>();
    for (const p of roots.values()) {
      if (seen.has(p.name)) duplicates.add(p.name);
      seen.add(p.name);
    }
    return duplicates;
  }, [roots]);
  const now = useMemo(() => Date.now(), []);
  const formatter = useMemo(
    () => new Intl.RelativeTimeFormat(effectiveLocale, { numeric: 'auto', style: 'short' }),
    [effectiveLocale],
  );
  const active = Math.min(index, results.length - 1);
  const bodyCount = results.length - Math.min(visibleTitles, titles.length);
  const countText =
    mode === 'body'
      ? t('sidebar.resultCount', { count: bodyCount })
      : mode === 'all' && bodyCount
        ? t('sidebar.matchCount', { titles: titles.length, bodies: bodyCount })
        : t('sidebar.titleCount', { count: titles.length });
  useEffect(() => {
    setIndex(0);
    setLimit(50);
    setFailed(false);
    list.current?.scrollTo(0, 0);
  }, [query, local, mode]);
  useEffect(
    () =>
      list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }),
    [active, limit],
  );
  const pickScope = useRef(0);
  const lastChange = useRef(change);
  useEffect(() => {
    lastChange.current = change;
  }, [change]);
  useEffect(() => {
    pickScope.current++;
  }, [query, mode, projectRoot, surface]);
  async function pick({
    hit,
    message,
  }: {
    hit: SessionSearchSummary;
    message?: BodyHit;
  }): Promise<void> {
    if (opening || query !== deferred || composing) return;
    const scope = pickScope.current;
    setOpening(true);
    try {
      const row = await resolveResult(hit);
      if (!dialog.current || input.current?.value !== query || pickScope.current !== scope) return;
      const app = useAppStore.getState();
      const project = visibleProjects(app.projects).get(canon(hit.projectRoot));
      if (!project || !row || app.sessionFlags[hit.sessionId]?.archivedAt !== undefined) {
        setFailed(true);
        return;
      }
      let itemId: string | undefined;
      if (message) {
        itemId = await locateBodyMessage(hit.sessionId, query, message);
        // A different session can change while history.search is running.
        if (lastChange.current !== change && !(await resolveResult(hit))) {
          setFailed(true);
          return;
        }
        if (!dialog.current || input.current?.value !== query || pickScope.current !== scope)
          return;
      }
      const latest = useAppStore.getState();
      if (
        latest.sessionFlags[hit.sessionId]?.archivedAt !== undefined ||
        !visibleProjects(latest.projects).has(canon(row.projectRoot))
      ) {
        setFailed(true);
        return;
      }
      if (
        !latest.sessions.some(
          (s) =>
            s.sessionId === row.sessionId &&
            s.surface === row.surface &&
            canon(s.projectRoot) === canon(row.projectRoot),
        )
      )
        latest.upsertSession(row);
      if (message && !itemId) pushToast(t('sidebar.positionUnavailable'));
      onPick(hit.sessionId, itemId ? { itemId, request: { query, mode, projectRoot } } : undefined);
    } catch {
      setFailed(true);
    } finally {
      setOpening(false);
    }
  }
  return (
    <Portal>
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-label={
          request.projectRoot && current
            ? t('sessionPicker.label', { project: current.name })
            : t('sidebar.globalSearch')
        }
        className="fixed inset-0 z-[60] flex justify-center items-start pt-[12vh] bg-black/30 backdrop-blur-sm"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
        onKeyDown={(e) => {
          if (isImeComposing(e)) return;
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            onClose();
            return;
          }
          if (e.target !== input.current) return;
          if (e.key === 'Enter') {
            e.preventDefault();
            const hit = results[active];
            if (hit) void pick(hit);
          }
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const next = Math.max(
              0,
              Math.min(results.length - 1, active + (e.key === 'ArrowDown' ? 1 : -1)),
            );
            if (next === limit - 1 && visibleTitles === limit && titles.length > limit)
              setLimit(limit + 50);
            setIndex(next);
          }
        }}
      >
        <div className="flex flex-col bg-surface-4 rounded-xl border border-border-strong shadow-2xl overflow-hidden w-[620px] max-w-[94vw] max-h-[76vh]">
          <div className="flex items-center gap-3 p-4 border-b border-border-default focus-within:border-accent-ink">
            <Search size={20} aria-hidden />
            <input
              ref={input}
              className="flex-1 min-w-0 bg-transparent text-base text-fg-primary placeholder:text-fg-secondary outline-none"
              role="combobox"
              aria-controls="session-hits"
              aria-expanded="true"
              aria-activedescendant={active >= 0 ? 'session-hit-' + active : undefined}
              aria-label={t('sidebar.globalSearch')}
              maxLength={512}
              placeholder={t(mode === 'titles' ? 'sidebar.searchHint' : 'sidebar.fullSearchHint')}
              value={query}
              onCompositionStart={() => setComposing(true)}
              onCompositionEnd={() => setComposing(false)}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button
                type="button"
                className="p-1"
                aria-label={t('sidebar.clearFilter')}
                onClick={() => {
                  setQuery('');
                  input.current?.focus();
                }}
              >
                <X size={16} />
              </button>
            )}
            <button
              type="button"
              className="text-xs px-2 py-1 rounded border border-border-strong"
              onClick={onClose}
            >
              Esc
            </button>
          </div>
          <div className="flex gap-2 px-3 pt-2 text-sm">
            {(['all', 'titles', 'body'] as const).map((value) => (
              <button
                type="button"
                key={value}
                className="px-3 py-2 border-b-2 border-transparent aria-pressed:border-accent aria-pressed:font-semibold text-fg-secondary aria-pressed:text-fg-primary"
                aria-pressed={value === mode}
                onClick={() => {
                  setMode(value);
                  input.current?.focus();
                }}
              >
                {t(
                  value === 'all'
                    ? 'sidebar.searchAll'
                    : value === 'body'
                      ? 'sidebar.searchBody'
                      : 'sidebar.searchTitles',
                )}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2 p-3 text-sm">
            {[false, true].map((scoped) =>
              scoped && !current ? null : (
                <button
                  key={String(scoped)}
                  type="button"
                  className="truncate rounded-md px-3 py-1.5 hover:bg-hover-bg aria-pressed:bg-surface-3"
                  aria-pressed={local === scoped}
                  onClick={() => {
                    setLocal(scoped);
                    input.current?.focus();
                  }}
                >
                  {scoped ? current?.name : t('sidebar.allProjects')}
                </button>
              ),
            )}
            <span role="status" className="ml-auto shrink-0 text-xs text-fg-secondary">
              {opening || phase === 'loading'
                ? t('common.loading')
                : body.loading
                  ? t('sidebar.bodySearching')
                  : body.pending
                    ? t('sidebar.indexing', { count: body.pending })
                    : countText}
            </span>
          </div>
          {failed || phase === 'failed' || phase === 'limited' ? (
            <div role="alert" className="px-4 pb-2 text-sm text-fg-secondary">
              {failed
                ? t('sidebar.openFailed')
                : phase === 'limited'
                  ? t('sidebar.searchLimited')
                  : t('sessionPicker.loadFailed')}
            </div>
          ) : null}
          {(body.error || body.skipped > 0) && (
            <div role="status" className="px-4 pb-2 text-xs text-fg-secondary">
              {t(body.error ? 'sidebar.bodyFailed' : 'sidebar.indexSkipped', {
                count: body.skipped,
              })}
            </div>
          )}
          <ul
            id="session-hits"
            role="listbox"
            ref={list}
            className="overflow-y-auto px-2 pb-2 max-h-[25rem]"
          >
            {results.map(({ hit, message }, i) => {
              const project = roots.get(canon(hit.projectRoot))!;
              const label = names.has(project.name)
                ? project.name + ' · ' + project.path
                : project.name;
              return (
                <li
                  key={(message ? 'body:' : 'title:') + hit.sessionId}
                  data-testid={message ? 'session-body-hit' : 'session-title-hit'}
                  role="option"
                  id={'session-hit-' + i}
                  aria-selected={active === i}
                  className="rounded-lg aria-selected:bg-surface-2 aria-selected:shadow-[inset_3px_0_rgb(var(--accent-ink))]"
                >
                  <button
                    type="button"
                    tabIndex={-1}
                    className="w-full flex items-center gap-3 px-4 py-2 text-left min-h-16"
                    onMouseMove={() => setIndex(i)}
                    onClick={() => void pick({ hit, message })}
                  >
                    <ResultContent
                      hit={hit}
                      message={message}
                      label={label}
                      path={project.path}
                      deferred={deferred}
                      now={now}
                      formatter={formatter}
                    />
                  </button>
                </li>
              );
            })}
            {results.length === 0 && phase !== 'loading' && !body.loading && !body.pending && (
              <li className="p-5 text-center text-fg-secondary">
                {t(
                  mode === 'body' && !query.trim()
                    ? 'sidebar.bodyPrompt'
                    : 'sessionPicker.noMatches',
                )}
              </li>
            )}
            {body.capped && (
              <li className="px-4 py-2 text-xs text-fg-secondary">{t('sidebar.bodyCapped')}</li>
            )}
            {body.more && (
              <li>
                <button type="button" className="w-full p-2 text-sm" onClick={body.showMore}>
                  {t('sidebar.moreBodies')}
                </button>
              </li>
            )}
            {titles.length > visibleTitles && (
              <li>
                <button
                  type="button"
                  className="w-full p-2 text-sm"
                  onClick={() => (visibleTitles < limit ? setMode('titles') : setLimit(limit + 50))}
                >
                  {visibleTitles < limit ? t('sidebar.moreTitles') : t('sidebar.showMore')}
                </button>
              </li>
            )}
          </ul>
          <div className="border-t border-border-default bg-surface flex gap-4 px-4 py-3 text-xs text-fg-secondary">
            <span>{t('sessionPicker.navigateHint')}</span>
            <span>{t('sessionPicker.openHint')}</span>
            <span className="ml-auto">{t('sidebar.fullSearchHint')}</span>
          </div>
        </div>
      </div>
    </Portal>
  );
}

function ResultContent({
  hit,
  message,
  label,
  path,
  deferred,
  now,
  formatter,
}: {
  hit: SessionSearchSummary;
  message?: BodyHit;
  label: string;
  path: string;
  deferred: string;
  now: number;
  formatter: Intl.RelativeTimeFormat;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <>
      <MessageSquare size={17} aria-hidden className="shrink-0 text-fg-secondary" />
      <span className="flex-1 min-w-0">
        {message && (
          <span className="block text-xs text-accent-ink mb-1">
            {t('sidebar.searchBody')} ·{' '}
            {t(message.role === 'user' ? 'sidebar.fromUser' : 'sidebar.fromAssistant')}
          </span>
        )}
        <span className="block truncate text-[15px] font-medium" title={hit.title}>
          {highlightMatch(hit.title || hit.sessionId, deferred, !message)}
        </span>
        <span className="flex items-center gap-1 text-[13px] text-fg-secondary">
          <Folder size={14} aria-hidden />
          <span className="truncate" title={path}>
            {highlightMatch(label, deferred, !message)}
          </span>
        </span>
        {message && (
          <span className="text-sm text-fg-secondary mt-1 line-clamp-2 break-words">
            {highlightMatch(message.snippet, deferred)}
          </span>
        )}
      </span>
      <span className="text-xs text-fg-secondary">
        {formatAgo(hit.lastActivityAt, now, formatter)}
      </span>
    </>
  );
}
