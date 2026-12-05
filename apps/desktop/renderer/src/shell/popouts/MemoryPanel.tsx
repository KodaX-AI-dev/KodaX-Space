import { useEffect, useState, type ReactNode } from 'react';
import type { MemoryNoteT, MemoryNoteWithBodyT } from '@kodax-space/space-ipc-schema';
import {
  AlertTriangle,
  Brain,
  Check,
  FileText,
  FolderOpen,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useAppStore } from '../../store/appStore.js';
import { useSurfaceStore } from '../../store/surface.js';
import { pushToast } from '../../store/toastStore.js';
import { revealPath } from '../../lib/openPath.js';
import { useI18n } from '../../i18n/I18nProvider.js';
import type { MessageKey } from '../../i18n/messages.js';

type Tab = 'candidates' | 'notes';

const TAB_LABEL_KEYS: Record<Tab, MessageKey> = {
  candidates: 'memory.tab.candidates',
  notes: 'memory.tab.notes',
};

type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

/** The agent does not read these until the person approves them. */
function isPendingNote(note: Pick<MemoryNoteT, 'status'>): boolean {
  return note.status === 'candidate' || note.status === 'disputed';
}

function noteKey(note: Pick<MemoryNoteT, 'scope' | 'id'>): string {
  return `${note.scope}:${note.id}`;
}

function ipcError(
  result: {
    readonly ok: false;
    readonly error?: { readonly message?: string; readonly code?: string };
  },
  t: Translate,
): string {
  return `${result.error?.code ?? 'ERR'}: ${result.error?.message ?? t('common.unknownError')}`;
}

function statusClass(status: string): string {
  if (status === 'active') return 'text-ok';
  if (status === 'candidate') return 'text-warn';
  if (status === 'disputed') return 'text-danger';
  return 'text-fg-muted';
}

export function MemoryPanel(): JSX.Element {
  const { t } = useI18n();
  const currentSessionId = useAppStore((s) => s.currentSessionId);
  const currentProjectPath = useAppStore((s) => s.currentProjectPath);
  const currentSurface = useSurfaceStore((s) => s.currentSurface);
  const [tab, setTab] = useState<Tab>('candidates');
  const [notes, setNotes] = useState<readonly MemoryNoteT[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<MemoryNoteWithBodyT | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const candidates = notes.filter(isPendingNote);
  const shown = tab === 'candidates' ? candidates : notes.filter((note) => !isPendingNote(note));

  async function refresh(): Promise<void> {
    if (!currentSessionId || !window.kodaxSpace) return;
    setLoading(true);
    setError(null);
    try {
      const result = await window.kodaxSpace.invoke('memory.list', { sessionId: currentSessionId });
      if (!result.ok) {
        setError(ipcError(result, t));
        setNotes([]);
        return;
      }
      setNotes(result.data.notes);
      setSelected((current) =>
        current && result.data.notes.some((note) => noteKey(note) === current) ? current : null,
      );
    } finally {
      setLoading(false);
    }
  }

  async function open(note: MemoryNoteT): Promise<void> {
    if (!currentSessionId || !window.kodaxSpace) return;
    setSelected(noteKey(note));
    setDetail(null);
    setBusy(`get:${noteKey(note)}`);
    setError(null);
    try {
      const result = await window.kodaxSpace.invoke('memory.get', {
        sessionId: currentSessionId,
        scope: note.scope,
        id: note.id,
      });
      if (!result.ok) setError(ipcError(result, t));
      else setDetail(result.data.note);
    } finally {
      setBusy(null);
    }
  }

  async function change(action: 'approve' | 'forget', note: MemoryNoteWithBodyT): Promise<void> {
    if (!currentSessionId || !window.kodaxSpace) return;
    setBusy(`${action}:${noteKey(note)}`);
    setError(null);
    try {
      const input = {
        sessionId: currentSessionId,
        scope: note.scope,
        id: note.id,
        ifRevision: note.revision,
      };
      const result =
        action === 'approve'
          ? await window.kodaxSpace.invoke('memory.approve', input)
          : await window.kodaxSpace.invoke('memory.forget', input);
      if (!result.ok) {
        setError(ipcError(result, t));
        return;
      }
      pushToast(t(action === 'approve' ? 'memory.approved' : 'memory.forgotten'), 'success');
      setDetail(null);
      setSelected(null);
      await refresh();
    } finally {
      setBusy(null);
    }
  }

  useEffect(() => {
    setDetail(null);
    setSelected(null);
    if (currentSurface === 'code') void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentSessionId, currentSurface]);

  if (currentSurface !== 'code' || !currentSessionId) {
    const partner = currentSurface !== 'code';
    return (
      <div className="h-full flex items-center justify-center p-6 text-center text-xs text-fg-muted">
        <div>
          <Brain className="mx-auto mb-3 h-6 w-6 text-fg-faint" strokeWidth={1.75} aria-hidden />
          <div className="font-medium text-fg-secondary">
            {t(partner ? 'memory.title' : 'memory.noActiveSession')}
          </div>
          <div className="mt-1 max-w-xs">
            {t(partner ? 'memory.partnerSeparateSwitch' : 'memory.selectCoderSession')}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full min-h-0 flex flex-col text-xs">
      <header className="px-3 py-2 border-b border-border-default flex items-center gap-2 flex-shrink-0">
        <Brain className="h-4 w-4 text-fg-muted" strokeWidth={1.75} aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="font-medium text-fg-primary">{t('memory.title')}</div>
          <div className="text-[11px] text-fg-muted truncate">
            {t('memory.partnerSeparate')}
            {currentProjectPath ? ` · ${currentProjectPath}` : ''}
          </div>
        </div>
        <button
          type="button"
          onClick={() => void refresh()}
          className="inline-flex h-7 items-center gap-1.5 rounded border border-border-default px-2 text-[11px] text-fg-secondary hover:bg-hover-bg"
          title={t('memory.refresh')}
        >
          {loading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.75} aria-hidden />
          ) : (
            <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
          )}
          {t('common.refresh')}
        </button>
      </header>

      <div className="px-2 py-1 border-b border-border-default flex gap-1 flex-shrink-0">
        {(Object.keys(TAB_LABEL_KEYS) as Tab[]).map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => setTab(item)}
            className={`px-2.5 py-1 rounded text-xs font-medium ${
              tab === item
                ? 'bg-surface-3 text-fg-primary'
                : 'text-fg-muted hover:text-fg-secondary hover:bg-hover-bg'
            }`}
          >
            {t(TAB_LABEL_KEYS[item])}
            {item === 'candidates' && candidates.length > 0 && (
              <span className="ml-1 text-[10px] text-fg-muted">{candidates.length}</span>
            )}
          </button>
        ))}
        <span className="ml-auto self-center truncate text-[11px] text-fg-muted">
          {t(tab === 'candidates' ? 'memory.candidatesHint' : 'memory.askInConversation')}
        </span>
      </div>

      {error && (
        <div className="border-b border-border-default px-3 py-2 flex items-start gap-2 text-danger flex-shrink-0">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
          <span>{error}</span>
        </div>
      )}

      <div className="flex-1 min-h-0 grid grid-cols-[minmax(220px,310px)_1fr]">
        <div className="border-r border-border-default overflow-y-auto">
          {shown.length === 0 ? (
            <EmptyState
              icon={<ShieldCheck className="h-5 w-5" />}
              title={t(tab === 'candidates' ? 'memory.noCandidates' : 'memory.noNotes')}
            />
          ) : (
            shown.map((note) => (
              <button
                key={noteKey(note)}
                type="button"
                onClick={() => void open(note)}
                className={`w-full border-b border-border-default px-3 py-2 text-left hover:bg-hover-bg ${
                  selected === noteKey(note) ? 'bg-surface-3' : ''
                }`}
              >
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-fg-secondary">
                    {noteKey(note)}
                  </span>
                  <span className={`text-[10px] ${statusClass(note.status)}`}>{note.status}</span>
                </div>
                <div className="mt-1 line-clamp-2 text-fg-primary">{note.description}</div>
              </button>
            ))
          )}
        </div>
        <div className="min-w-0 overflow-y-auto">
          {busy?.startsWith('get:') ? (
            <div className="flex h-full items-center justify-center gap-2 text-fg-muted">
              <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.75} aria-hidden />
              <span>{t('memory.loadingNote')}</span>
            </div>
          ) : detail ? (
            <NoteDetail
              note={detail}
              busy={busy}
              projectPath={currentProjectPath}
              onChange={(action) => void change(action, detail)}
            />
          ) : (
            <EmptyState icon={<FileText className="h-5 w-5" />} title={t('memory.selectNote')} />
          )}
        </div>
      </div>
    </div>
  );
}

function NoteDetail({
  note,
  busy,
  projectPath,
  onChange,
}: {
  note: MemoryNoteWithBodyT;
  busy: string | null;
  projectPath: string | null;
  onChange: (action: 'approve' | 'forget') => void;
}): JSX.Element {
  const { t } = useI18n();
  const key = noteKey(note);
  const working = busy === `approve:${key}` || busy === `forget:${key}`;
  return (
    <div className="p-3 space-y-3">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="font-mono text-[11px] text-fg-muted">{key}</div>
          <div className="mt-1 text-sm font-medium text-fg-primary">{note.description}</div>
          <div className="mt-1 text-fg-muted">
            {t('memory.meta', {
              scope: note.scope,
              type: note.type,
              status: note.status,
              used: note.used,
            })}
            {note.source ? ` · ${note.source}` : ''}
          </div>
        </div>
        {note.path && (
          <button
            type="button"
            onClick={() => void revealPath(note.path!, projectPath)}
            className="inline-flex h-7 items-center gap-1.5 rounded border border-border-default px-2 text-[11px] text-fg-secondary hover:bg-hover-bg"
            title={t('memory.revealFile')}
          >
            <FolderOpen className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
            {t('memory.reveal')}
          </button>
        )}
      </div>
      {note.why && <Section title={t('memory.why')}>{note.why}</Section>}
      {note.check && <Section title={t('memory.check')}>{note.check}</Section>}
      {note.body.trim() && (
        <Section title={t('memory.body')}>
          <pre className="max-h-[calc(100vh-320px)] overflow-auto rounded border border-border-default bg-surface-2 p-2 text-[11px] leading-relaxed whitespace-pre-wrap">
            {note.body}
          </pre>
        </Section>
      )}
      <div className="flex items-center gap-2 border-t border-border-default pt-3">
        {isPendingNote(note) && (
          <button
            type="button"
            onClick={() => onChange('approve')}
            disabled={working}
            className="inline-flex h-8 items-center gap-1.5 rounded border border-ok/40 bg-ok/10 px-3 text-xs text-ok hover:bg-ok/15 disabled:opacity-60"
            title={t('memory.approveTitle')}
          >
            {busy === `approve:${key}` ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.75} aria-hidden />
            ) : (
              <Check className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
            )}
            {t('memory.approve')}
          </button>
        )}
        <button
          type="button"
          onClick={() => onChange('forget')}
          disabled={working}
          className="inline-flex h-8 items-center gap-1.5 rounded border border-border-default px-3 text-xs text-fg-secondary hover:bg-hover-bg disabled:opacity-60"
          title={t('memory.forgetTitle')}
        >
          {busy === `forget:${key}` ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.75} aria-hidden />
          ) : (
            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
          )}
          {t('memory.forget')}
        </button>
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }): JSX.Element {
  return (
    <section className="text-fg-secondary">
      <h3 className="mb-1 text-[11px] font-medium uppercase tracking-normal text-fg-muted">
        {title}
      </h3>
      {children}
    </section>
  );
}

function EmptyState({ icon, title }: { icon: ReactNode; title: string }): JSX.Element {
  return (
    <div className="flex h-full min-h-[160px] items-center justify-center p-4 text-center text-fg-muted">
      <div>
        <div className="mx-auto mb-2 flex h-7 w-7 items-center justify-center text-fg-faint">
          {icon}
        </div>
        <div>{title}</div>
      </div>
    </div>
  );
}
