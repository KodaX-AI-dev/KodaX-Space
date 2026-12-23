import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Send, X, Zap } from 'lucide-react';
import type { SessionMeta, SessionProductView } from '@kodax-space/space-ipc-schema';
import { useAppStore } from '../../store/appStore.js';
import { resolveSessionCreateInputs } from '../../shell/createSession.js';
import { Markdown } from '../session/messages/Markdown.js';
import { useI18n } from '../../i18n/I18nProvider.js';
import type { MessageKey } from '../../i18n/messages.js';
import { requestConfirm } from '../../store/confirmStore.js';
import { pushToast } from '../../store/toastStore.js';
import { isImeComposing, useModalFocusTrap } from '../../lib/uiInteraction.js';
import { resolveConfiguredFastModel } from '../provider/fastModelSuggestion.js';

const QUICK_ASK_PREFER_FAST_KEY = 'kodaxSpace.quickAsk.preferFastModel';

function readPreferFastModel(): boolean {
  try {
    const raw = window.localStorage.getItem(QUICK_ASK_PREFER_FAST_KEY);
    if (raw === '0' || raw === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

function writePreferFastModel(next: boolean): void {
  try {
    window.localStorage.setItem(QUICK_ASK_PREFER_FAST_KEY, next ? '1' : '0');
  } catch {
    // Ignore storage unavailability in isolated/sandboxed renderers.
  }
}

type AskState =
  | { kind: 'idle' }
  | { kind: 'creating-session' }
  | {
      kind: 'streaming';
      sessionId: string;
      prompt: string;
      reply: string;
      session: SessionMeta;
      usedFastModel?: boolean;
      mainModel?: string;
      view?: SessionProductView;
    }
  | {
      kind: 'done';
      sessionId: string;
      prompt: string;
      reply: string;
      session: SessionMeta;
      usedFastModel?: boolean;
      mainModel?: string;
    }
  | { kind: 'error'; message: string; sessionId?: string };

interface QuickAskPopoverProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

export function QuickAskPopover({ open, onClose }: QuickAskPopoverProps): JSX.Element | null {
  const { t } = useI18n();
  const [prompt, setPrompt] = useState('');
  const [preferFastModel, setPreferFastModel] = useState<boolean>(readPreferFastModel);
  const [state, setState] = useState<AskState>({ kind: 'idle' });
  const [promotionError, setPromotionError] = useState<string | null>(null);
  const [promoting, setPromoting] = useState(false);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const runSeqRef = useRef(0);
  const stateRef = useRef<AskState>({ kind: 'idle' });
  const cleanedSessionIdsRef = useRef(new Set<string>());
  const preservedSessionIdsRef = useRef(new Set<string>());

  const currentProjectPath = useAppStore((s) => s.currentProjectPath);
  const providers = useAppStore((s) => s.providers);
  const defaultProviderId = useAppStore((s) => s.defaultProviderId);
  const kodaxDefaults = useAppStore((s) => s.kodaxDefaults);
  const runtimeDefaults = useAppStore((s) => s.runtimeDefaults);
  const pendingProviderId = useAppStore((s) => s.pendingProviderId);
  const pendingModel = useAppStore((s) => s.pendingModel);
  const pendingReasoningMode = useAppStore((s) => s.pendingReasoningMode);
  const upsertSession = useAppStore((s) => s.upsertSession);
  const setCurrentSession = useAppStore((s) => s.setCurrentSession);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    if (!open) return;
    setPrompt('');
    setState({ kind: 'idle' });
    setPromotionError(null);
    requestAnimationFrame(() => textareaRef.current?.focus());
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    return () => {
      runSeqRef.current += 1;
      void cleanupStateSession(stateRef.current);
    };
    // Cleanup needs the latest mutable stateRef, not the state captured at mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useModalFocusTrap({
    active: open,
    containerRef: panelRef,
    initialFocusRef: textareaRef,
    onEscape: () => {
      void closeAndCleanup(true);
    },
  });

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent): void => {
      const target = e.target;
      if (!(target instanceof Node)) return;
      if (panelRef.current?.contains(target)) return;
      // Don't destroy an in-flight streaming response or visible temporary answer on accidental outside click.
      const kind = stateRef.current.kind;
      if (kind === 'creating-session' || kind === 'streaming' || kind === 'done') return;
      e.preventDefault();
      e.stopPropagation();
      void closeAndCleanup(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
    // closeAndCleanup intentionally reads the latest local state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function sessionIdFromState(snapshot: AskState): string | undefined {
    if (snapshot.kind === 'streaming' || snapshot.kind === 'done') return snapshot.sessionId;
    if (snapshot.kind === 'error') return snapshot.sessionId;
    return undefined;
  }

  async function cleanupTemporarySession(sessionId: string): Promise<void> {
    if (preservedSessionIdsRef.current.has(sessionId)) return;
    if (cleanedSessionIdsRef.current.has(sessionId)) return;
    cleanedSessionIdsRef.current.add(sessionId);
    if (!window.kodaxSpace) return;
    try {
      await window.kodaxSpace.invoke('session.cancel', { sessionId });
      await window.kodaxSpace.invoke('session.delete', { sessionId });
    } catch {
      // Best-effort cleanup; UI closure and follow-up asks should never get stuck here.
    }
  }

  async function cleanupStateSession(snapshot: AskState): Promise<void> {
    const sessionId = sessionIdFromState(snapshot);
    if (sessionId) await cleanupTemporarySession(sessionId);
  }

  async function closeAndCleanup(confirmActive = false): Promise<void> {
    const snapshot = stateRef.current;
    if (confirmActive) {
      if (snapshot.kind === 'creating-session' || snapshot.kind === 'streaming') {
        const ok = await requestConfirm({
          message: t('quickAsk.discardStreamingConfirm'),
          danger: true,
          confirmLabel: t('quickAsk.discardConfirmLabel'),
        });
        if (!ok) return;
      } else if (snapshot.kind === 'done') {
        const ok = await requestConfirm({
          message: t('quickAsk.discardAnswerConfirm'),
          danger: true,
          confirmLabel: t('quickAsk.discardConfirmLabel'),
        });
        if (!ok) return;
      }
    }
    runSeqRef.current += 1;
    onClose();
    await cleanupStateSession(stateRef.current);
  }

  async function handleSend(): Promise<void> {
    const trimmed = prompt.trim();
    if (!trimmed || !window.kodaxSpace) return;
    setPromotionError(null);
    if (!currentProjectPath) {
      setState({ kind: 'error', message: t('quickAsk.openProjectFirst') });
      return;
    }

    setPrompt('');
    const runSeq = runSeqRef.current + 1;
    runSeqRef.current = runSeq;
    const isActiveRun = (): boolean => runSeqRef.current === runSeq;
    const setActiveState = (next: AskState): void => {
      if (isActiveRun()) setState(next);
    };

    const previousSessionId = sessionIdFromState(stateRef.current);
    setActiveState({ kind: 'creating-session' });
    if (previousSessionId) {
      await cleanupTemporarySession(previousSessionId);
      if (!isActiveRun()) return;
    }

    const resolved = resolveSessionCreateInputs({
      projectRoot: currentProjectPath,
      providers,
      defaultProviderId,
      kodaxDefaults,
      spaceRuntimeDefaults: runtimeDefaults,
      pendingProviderId,
      pendingReasoningMode,
      pendingPermissionMode: 'plan',
      pendingModel,
    });
    if (resolved.provider === null) {
      setActiveState({ kind: 'error', message: t('modelPicker.noConfiguredProviders') });
      return;
    }

    const activeProviderInfo = providers.find((p) => p.id === resolved.provider);
    const configuredFastModel = resolveConfiguredFastModel(activeProviderInfo);
    const usedFastModel = Boolean(preferFastModel && configuredFastModel);
    const effectiveModel = usedFastModel && configuredFastModel ? configuredFastModel : resolved.model;

    const createResult = await window.kodaxSpace.invoke('session.create', {
      projectRoot: currentProjectPath,
      provider: resolved.provider,
      ...(effectiveModel ? { model: effectiveModel } : {}),
      ...resolved.runtimeOverrides,
      surface: 'code',
      ephemeral: true,
    });
    if (!createResult.ok) {
      setActiveState({
        kind: 'error',
        message: createResult.error?.message ?? t('quickAsk.createFailed'),
      });
      return;
    }

    const sessionId = createResult.data.sessionId;
    if (!isActiveRun()) {
      await cleanupTemporarySession(sessionId);
      return;
    }

    const session: SessionMeta = {
      sessionId,
      projectRoot: currentProjectPath,
      provider: resolved.provider,
      ...(effectiveModel ? { model: effectiveModel } : {}),
      reasoningMode: createResult.data.reasoningMode,
      permissionMode: createResult.data.permissionMode,
      agentMode: createResult.data.agentMode,
      surface: 'code',
      title: t('quickAsk.title'),
      createdAt: createResult.data.createdAt,
      lastActivityAt: createResult.data.createdAt,
    };

    let view: SessionProductView | undefined;
    const unsubscribe = window.kodaxSpace.on('session.productChanged', (next) => {
      if (next.sessionId === sessionId) view = next;
    });
    const endedBefore = endedRunOf(sessionId)?.runId;

    setActiveState({
      kind: 'streaming',
      sessionId,
      prompt: trimmed,
      reply: '',
      session,
      usedFastModel,
      mainModel: resolved.model,
    });

    const sendResult = await window.kodaxSpace.invoke('session.send', {
      sessionId,
      prompt: trimmed,
      queueMode: 'interrupt',
      operationId: `space-quick-ask-${crypto.randomUUID()}`,
      expectedProjectRoot: currentProjectPath,
      expectedSurface: 'code',
    });
    if (!sendResult.ok || !sendResult.data.accepted) {
      unsubscribe();
      if (sendResult.ok && isActiveRun()) setPrompt(prompt);
      setActiveState({
        kind: 'error',
        sessionId,
        message: !sendResult.ok
          ? (sendResult.error?.message ?? t('quickAsk.sendFailed'))
          : !sendResult.data.accepted && sendResult.data.reason === 'session_history_unavailable'
            ? t('bottom.sendRejected.sessionHistoryUnavailable')
            : t('quickAsk.sendFailed'),
      });
      return;
    }

    const pollIntervalMs = 80;

    try {
      while (isActiveRun()) {
        await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
        const reply = view ? replyOf(view) : '';
        const ended = endedRunOf(sessionId);
        if (ended && ended.runId !== endedBefore) {
          if (ended.phase !== 'completed') {
            setActiveState({
              kind: 'error',
              sessionId,
              message: ended.terminalReason ?? t('quickAsk.sendFailed'),
            });
            return;
          }
          // The Host commits the answer in the frame that ends the Run; wait for that frame.
          if (view && !view.items.some((item) => item.outputState === 'draft')) {
            setActiveState({
              kind: 'done',
              sessionId,
              prompt: trimmed,
              reply,
              session,
              usedFastModel,
              mainModel: resolved.model,
            });
            return;
          }
        }
        setActiveState({
          kind: 'streaming',
          sessionId,
          prompt: trimmed,
          reply,
          session,
          usedFastModel,
          mainModel: resolved.model,
          ...(view ? { view } : {}),
        });
      }
    } finally {
      unsubscribe();
    }
  }

  async function continueInCoder(): Promise<void> {
    if (state.kind !== 'done' || promoting) return;
    setPromotionError(null);
    if (!window.kodaxSpace) {
      setPromotionError(t('quickAsk.promotionFailed'));
      return;
    }
    setPromoting(true);
    const promotionSeq = runSeqRef.current;
    try {
      const result = await window.kodaxSpace.invoke('session.promoteEphemeral', {
        sessionId: state.sessionId,
      });
      if (promotionSeq !== runSeqRef.current) return;
      if (!result.ok || !result.data.promoted) {
        setPromotionError(!result.ok ? result.error.message : t('quickAsk.promotionFailed'));
        return;
      }
      const title = state.prompt.replace(/\s+/g, ' ').slice(0, 80) || t('quickAsk.title');
      preservedSessionIdsRef.current.add(state.sessionId);
      let promotedSession: SessionMeta = { ...state.session, title, lastActivityAt: Date.now() };
      if (state.usedFastModel && state.mainModel && state.mainModel !== state.session.model) {
        try {
          const switchRes = await window.kodaxSpace.invoke('slash.exec', {
            sessionId: state.sessionId,
            name: 'model',
            args: [state.mainModel],
            expectedProjectRoot: state.session.projectRoot,
            expectedSurface: state.session.surface,
          });
          if (switchRes.ok && switchRes.data.ok) {
            promotedSession = { ...promotedSession, model: state.mainModel };
            pushToast(t('quickAsk.promotedSwitchedToMain', { model: state.mainModel }), 'info');
          }
        } catch {
          // Best-effort switch back to main model; promoted session remains usable.
        }
      }
      upsertSession(promotedSession);
      setCurrentSession(state.sessionId);
      onClose();
    } catch (error: unknown) {
      setPromotionError(error instanceof Error ? error.message : t('quickAsk.promotionFailed'));
    } finally {
      setPromoting(false);
    }
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>): void {
    if (isImeComposing(e)) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  }

  if (!open) return null;

  const isAsking = state.kind === 'creating-session' || state.kind === 'streaming';
  const exchange = state.kind === 'streaming' || state.kind === 'done' ? state : null;
  const status = quickAskStatus(state, t);
  const previewResolved = currentProjectPath
    ? resolveSessionCreateInputs({
        projectRoot: currentProjectPath,
        providers,
        defaultProviderId,
        kodaxDefaults,
        spaceRuntimeDefaults: runtimeDefaults,
        pendingProviderId,
        pendingReasoningMode,
        pendingPermissionMode: 'plan',
        pendingModel,
      })
    : null;
  const previewProvider = previewResolved?.provider
    ? providers.find((p) => p.id === previewResolved.provider)
    : undefined;
  const previewFastModel = resolveConfiguredFastModel(previewProvider);
  const previewMainModel = previewResolved?.model ?? previewProvider?.defaultModel ?? '—';

  return (
    <div
      className="fixed inset-x-0 top-12 z-[230] flex pointer-events-none justify-center px-3 sm:top-14"
      role="dialog"
      aria-labelledby="quick-ask-title"
    >
      <div
        ref={panelRef}
        className="app-no-drag pointer-events-auto flex max-h-[min(78vh,720px)] w-[min(720px,calc(100vw-24px))] flex-col overflow-hidden rounded-lg border border-border-default bg-surface-4/95 shadow-2xl lift backdrop-blur-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-shrink-0 items-center gap-2 border-b border-border-default px-4 py-3">
          <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md border border-accent/40 bg-accent/15 text-accent-ink">
            <Zap className="h-4 w-4" strokeWidth={2} aria-hidden />
          </span>
          <div className="min-w-0">
            <h2 id="quick-ask-title" className="truncate text-sm font-semibold text-fg-primary">
              {t('quickAsk.title')}
            </h2>
            <div className="truncate font-mono text-[11px] text-fg-muted">
              {t('quickAsk.subtitle')}
            </div>
          </div>
          {status && (
            <div className="ml-auto hidden max-w-[240px] items-center gap-1.5 truncate rounded-md border border-border-default bg-surface-3/70 px-2 py-1 font-mono text-[11px] text-fg-secondary sm:flex">
              {status.spinning ? (
                <span className="activity-spinner-comet" aria-hidden />
              ) : (
                <span className={`h-2 w-2 flex-shrink-0 rounded-full ${status.dotClass}`} />
              )}
              <span className="truncate">{status.label}</span>
            </div>
          )}
          <button
            type="button"
            onClick={() => void closeAndCleanup(true)}
            className={`${status ? '' : 'ml-auto'} flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-hover-bg hover:text-fg-primary`}
            aria-label={t('quickAsk.closeAria')}
            title={t('quickAsk.closeTitle')}
          >
            <X className="h-4 w-4" strokeWidth={1.8} aria-hidden />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-3">
          <div className="rounded-md border border-border-default bg-surface-3/50 px-3 py-2 focus-within:border-accent/50">
            <textarea
              ref={textareaRef}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={onKeyDown}
              disabled={isAsking || promoting}
              rows={3}
              placeholder={
                currentProjectPath
                  ? t('quickAsk.placeholder.ready')
                  : t('quickAsk.placeholder.noProject')
              }
              className="block max-h-32 min-h-[72px] w-full resize-none bg-transparent text-sm text-fg-primary placeholder-fg-muted focus:outline-none disabled:opacity-50"
            />
          </div>

          {exchange && (
            <div className="mt-3 border-t border-border-default pt-3">
              <div className="mb-1 font-mono text-[11px] text-fg-muted">
                {t('quickAsk.promptLabel')}
              </div>
              <div className="whitespace-pre-wrap break-words text-sm text-fg-primary">
                {exchange.prompt}
              </div>
            </div>
          )}

          {exchange && (
            <div className="mt-3 border-t border-border-default pt-3">
              {status && (
                <div className="mb-2 flex items-center gap-2 font-mono text-[11px] text-fg-secondary">
                  {status.spinning ? (
                    <span className="activity-spinner-comet" aria-hidden />
                  ) : (
                    <span className={`h-2 w-2 flex-shrink-0 rounded-full ${status.dotClass}`} />
                  )}
                  <span>{status.label}</span>
                </div>
              )}
              {exchange.reply.length > 0 ? (
                <div className="text-sm">
                  <Markdown content={exchange.reply} />
                </div>
              ) : (
                <div className="text-sm text-fg-muted">{t('quickAsk.waitingForAnswer')}</div>
              )}
            </div>
          )}

          {promotionError && (
            <div className="mt-3 text-xs text-danger" role="alert">
              {promotionError}
            </div>
          )}

          {state.kind === 'error' && (
            <div className="mt-3 border-t border-danger/60 pt-3 text-xs text-danger" role="alert">
              <div className="mb-1 flex items-center gap-2 font-mono text-[11px]">
                <span className="h-2 w-2 flex-shrink-0 rounded-full bg-danger" />
                <span>{t('quickAsk.status.failed')}</span>
              </div>
              {state.message}
            </div>
          )}

          {state.kind === 'creating-session' && status && (
            <div className="mt-3 flex items-center gap-2 border-t border-border-default pt-3 font-mono text-[11px] text-fg-secondary">
              <span className="activity-spinner-comet" aria-hidden />
              <span>{status.label}</span>
            </div>
          )}
        </div>

        <div className="flex flex-shrink-0 items-center gap-2 border-t border-border-default px-4 py-2 font-mono text-[11px] text-fg-muted">
          {previewFastModel ? (
            <button
              type="button"
              data-testid="quick-ask-fast-toggle"
              aria-pressed={preferFastModel}
              disabled={isAsking || promoting}
              onClick={() => {
                const next = !preferFastModel;
                setPreferFastModel(next);
                writePreferFastModel(next);
              }}
              title={
                preferFastModel
                  ? t('quickAsk.modelMode.switchToMain', { model: previewFastModel })
                  : t('quickAsk.modelMode.switchToFast', { model: previewFastModel })
              }
              className={`inline-flex h-6 max-w-[240px] shrink-0 items-center gap-1 rounded-md border px-2 text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info disabled:opacity-50 ${
                preferFastModel
                  ? 'border-accent/50 bg-accent/15 text-accent-ink hover:bg-accent/20'
                  : 'border-border-default bg-surface-3 text-fg-secondary hover:bg-hover-bg hover:text-fg-primary'
              }`}
            >
              <Zap className="h-3 w-3 shrink-0" strokeWidth={2} aria-hidden />
              <span className="truncate">
                {preferFastModel
                  ? t('quickAsk.modelMode.fast', { model: previewFastModel })
                  : t('quickAsk.modelMode.main', { model: previewMainModel })}
              </span>
            </button>
          ) : (
            <span className="min-w-0 truncate">{t('quickAsk.footerHint')}</span>
          )}
          <div className="ml-auto flex flex-shrink-0 items-center gap-2">
            {state.kind === 'done' && (
              <button
                type="button"
                disabled={promoting}
                onClick={() => void continueInCoder()}
                className="inline-flex h-7 items-center gap-1.5 rounded-md border border-info/50 bg-info/15 px-2.5 text-info hover:bg-info/20"
              >
                <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden />
                <span>{t('quickAsk.continueInCoder')}</span>
              </button>
            )}
            <button
              type="button"
              disabled={isAsking || promoting || !prompt.trim() || !currentProjectPath}
              onClick={() => void handleSend()}
              className="inline-flex h-7 min-w-[86px] items-center justify-center gap-1.5 rounded-md border border-ok/50 bg-ok/15 px-2.5 text-ok hover:bg-ok/20 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isAsking ? (
                <span className="activity-spinner-comet" aria-hidden />
              ) : (
                <Send className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden />
              )}
              <span>{isAsking ? t('quickAsk.asking') : t('quickAsk.ask')}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

type QuickAskStatus = {
  readonly label: string;
  readonly spinning: boolean;
  readonly dotClass: string;
};

function quickAskStatus(state: AskState, t: Translate): QuickAskStatus | null {
  if (state.kind === 'creating-session') {
    return {
      label: t('quickAsk.status.creating'),
      spinning: true,
      dotClass: 'bg-warn',
    };
  }

  if (state.kind === 'streaming') {
    const viewStatus = state.view ? workStatus(state.view, t) : null;
    if (viewStatus) return viewStatus;
    return {
      label: state.reply.length > 0 ? t('quickAsk.status.streaming') : t('quickAsk.status.waiting'),
      spinning: true,
      dotClass: 'bg-warn',
    };
  }

  if (state.kind === 'done') {
    return {
      label: t('quickAsk.status.done'),
      spinning: false,
      dotClass: 'bg-ok',
    };
  }

  return null;
}

/** The Run that last ended in the Quick Ask Session, as its live projection reports it. */
function endedRunOf(sessionId: string) {
  return useAppStore.getState().liveProjectionBySession[sessionId]?.lastTerminalRun;
}

/** The answer is every assistant item of the Quick Ask Session's view, in order. */
function replyOf(view: SessionProductView): string {
  return view.items
    .filter((item) => item.type === 'assistant')
    .map((item) => item.text)
    .join('\n\n');
}

/** What the Run is doing now, when it is more than writing the answer. */
function workStatus(view: SessionProductView, t: Translate): QuickAskStatus | null {
  const streaming = view.activity?.streaming;
  const tool =
    streaming?.kind === 'tool-input'
      ? streaming.toolName
      : view.items.filter((item) => item.tool?.status === 'running').at(-1)?.tool?.name;
  if (tool !== undefined) {
    return {
      label: t('quickAsk.status.runningTool', { tool: tool || t('quickAsk.status.toolFallback') }),
      spinning: true,
      dotClass: 'bg-run',
    };
  }
  if (streaming?.kind === 'thinking') {
    return { label: t('quickAsk.status.thinking'), spinning: true, dotClass: 'bg-thinking' };
  }
  return null;
}
