import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { z } from 'zod';
import {
  canonProjectRoot,
  spaceExtensionsSendSkillChannel,
  type ChannelInput,
  type ChannelOutput,
} from '@kodax-space/space-ipc-schema';
import { useI18n, translateMessage } from '../../i18n/I18nProvider.js';
import {
  registerPreparedSkillReceiver,
  registerSkillReceiver,
} from '../../shell/inputBridge.js';
import { pushToast } from '../../store/toastStore.js';
import { useAppStore } from '../../store/appStore.js';
import { runtimeConnectionHasFreshLiveAuthority } from '../../store/runtimeProjectionState.js';
import { useSurfaceStore } from '../../store/surface.js';
import { invokeExtensionHost, useOptionalSpaceExtensions } from './SpaceExtensionsProvider.js';
import { useSkillStatus } from './SkillStatusProvider.js';

type Draft = Extract<ChannelOutput<'space.extensions.prepareSkill'>, { state: 'ready' }> & {
  input: ChannelInput<'space.extensions.prepareSkill'>;
};

function discard({ input, draftId }: Draft) {
  const { projectRoot, surface, sessionId } = input;
  void invokeExtensionHost('space.extensions.discardSkill', {
    projectRoot,
    surface,
    sessionId,
    draftId,
  }).catch(() => pushToast(translateMessage('extensions.skill.unavailable'), 'warning'));
}

async function prepareDraft(input: Draft['input']): Promise<Draft | undefined> {
  try {
    const result = await invokeExtensionHost('space.extensions.prepareSkill', input);
    if (result.state !== 'ready') {
      pushToast(
        translateMessage(
          result.state === 'unsupported'
            ? 'extensions.skillUnsupported'
            : `extensions.skill.${result.state}`,
        ),
        'warning',
      );
      return;
    }
    if (result.expiresAt <= Date.now()) {
      discard({ ...result, input });
      pushToast(translateMessage('extensions.skill.unavailable'), 'warning');
      return;
    }
    return { ...result, input };
  } catch {
    pushToast(translateMessage('extensions.skill.unavailable'), 'warning');
    return undefined;
  }
}

// Persist only the text and enough information to find the original command.
const savedDraft = z
  .object({
    extensionId: z.string(),
    extensionName: z.string(),
    commandId: z.string(),
    text: z.string(),
    unsavedSession: z.boolean(),
    operationId: z.string().uuid().optional(),
  })
  .strict();

type Editor = z.infer<typeof savedDraft> & {
  key: string;
  binding?: Draft;
  scope?: ChannelInput<'space.extensions.skillStatus'>;
  cancelled?: boolean;
  sending?: boolean;
  checking?: boolean;
};

function validText(text: string) {
  return spaceExtensionsSendSkillChannel.input.shape.text.safeParse(text).success;
}

function readDraft(key: string): Editor | undefined {
  try {
    const saved = localStorage.getItem(key);
    if (saved) return { key, ...savedDraft.parse(JSON.parse(saved)) };
  } catch {
    pushToast(translateMessage('extensions.skill.storage'), 'warning');
  }
  return undefined;
}

type Recovery = { key: string; pending: boolean; name: string };

async function findRecoverableDrafts(prefix: string) {
  const drafts: Recovery[] = [];
  for (const key of Object.keys(localStorage).sort()) {
    if (!key.startsWith(prefix)) continue;
    const draft = readDraft(key);
    if (!draft?.unsavedSession) continue;
    const sessionId = key.slice(prefix.length);
    try {
      const { allowed } = await invokeExtensionHost('space.extensions.recoverSkillText', {
        sessionId,
      });
      if (allowed) drafts.push({ key, pending: !!draft.operationId, name: draft.extensionName });
    } catch {
      pushToast(translateMessage('extensions.skill.storage'), 'warning');
    }
  }
  return drafts;
}

function useDraftKey(sessionId: string | undefined) {
  const root = useAppStore((state) => state.currentProjectPath);
  const surface = useSurfaceStore((state) => state.currentSurface);
  const project = root && canonProjectRoot(root, window.kodaxSpace?.platform === 'win32');
  const prefix = project && 'kodax-space.skillDraft.' + JSON.stringify([surface, project]) + '.';
  const [recovery, setRecovery] = useState<Recovery[]>([]);
  const [selected, select] = useState<string>();
  const clear = useCallback(() => select(undefined), []);
  const key =
    prefix && (sessionId ? prefix + sessionId : selected?.startsWith(prefix) ? selected : null);
  useLayoutEffect(() => clear, [sessionId, prefix, clear]);
  useEffect(() => {
    setRecovery([]);
    if (!prefix || key) return;
    let current = true;
    void findRecoverableDrafts(prefix).then(
      (result) => {
        if (current) setRecovery(result);
      },
      () => pushToast(translateMessage('extensions.skill.storage'), 'warning'),
    );
    return () => {
      current = false;
    };
  }, [prefix, key]);
  const recover = recovery
    .filter((item) => !key && prefix && item.key.startsWith(prefix))
    .map((item) => ({ ...item, open: () => select(item.key) }));
  const originalScope =
    !sessionId && key && prefix && root
      ? { sessionId: key.slice(prefix.length), projectRoot: root, surface }
      : null;
  return { key, recover, originalScope, clear };
}

function saveDraft(draft: Editor) {
  const { extensionId, extensionName, commandId, text, unsavedSession, operationId } = draft;
  try {
    localStorage.setItem(
      draft.key,
      JSON.stringify({ extensionId, extensionName, commandId, text, unsavedSession, operationId }),
    );
    return true;
  } catch {
    pushToast(translateMessage('extensions.skill.storage'), 'warning');
    return false;
  }
}

function useSessionDraft(scope: ChannelInput<'space.extensions.skillStatus'> | null) {
  const { key, recover, clear, originalScope } = useDraftKey(scope?.sessionId);
  const [current, setDraft] = useState<Editor>();
  const draft = current?.key === key ? current : undefined;
  useLayoutEffect(() => {
    const saved = key && readDraft(key);
    setDraft(saved ? { ...saved, cancelled: !scope?.sessionId } : undefined);
  }, [key, scope?.sessionId]);
  useLayoutEffect(() => {
    if (draft) saveDraft(draft);
  }, [draft]);
  const close = () => {
    try {
      if (key && !draft?.operationId) localStorage.removeItem(key);
    } catch {
      pushToast(translateMessage('extensions.skill.storage'), 'warning');
    }
    setDraft(undefined);
    clear();
  };
  return { key, draft, setDraft, close, recover, clear, receiptScope: scope ?? originalScope };
}

function useBindingExpiry(
  draft: Editor | undefined,
  setDraft: ReturnType<typeof useSessionDraft>['setDraft'],
  installed: boolean,
) {
  const { scope, status } = useSkillStatus();
  const binding = draft?.binding;
  const state = binding && status(binding.input).state;
  const stale = !installed || scope !== draft?.scope || (state !== 'ready' && state !== 'checking');
  useLayoutEffect(() => {
    if (!binding) return;
    const expire = () =>
      setDraft((current) =>
        current?.binding === binding ? { ...current, binding: undefined } : current,
      );
    if (stale) return expire();
    const timer = setTimeout(expire, Math.max(0, binding.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [binding, stale, setDraft]);
  useLayoutEffect(() => {
    if (!binding) return;
    return () => discard(binding);
  }, [binding]);
}

function settleSavedDraft(
  key: string,
  operationId: string,
  receipt: ChannelOutput<'space.extensions.sendSkill'>,
) {
  if (receipt.state === 'unknown') return;
  try {
    const saved = readDraft(key);
    if (saved?.operationId !== operationId) return;
    if (receipt.state === 'accepted') localStorage.removeItem(key);
    else {
      const { key: _key, ...values } = saved;
      localStorage.setItem(key, JSON.stringify({ ...values, operationId: undefined }));
    }
  } catch {
    pushToast(translateMessage('extensions.skill.storage'), 'warning');
  }
}

type SessionDraft = ReturnType<typeof useSessionDraft>;

function useSettleReceipt({ draft, setDraft, clear }: SessionDraft) {
  const active = useRef<string | undefined>(undefined);
  const operationId = draft?.operationId;
  useLayoutEffect(() => {
    active.current = operationId;
    return () => {
      active.current = undefined;
    };
  }, [operationId]);

  return useCallback(
    (
      key: string,
      id: string,
      receipt: ChannelOutput<'space.extensions.sendSkill'>,
      checkedBeforeReady = false,
    ) => {
      settleSavedDraft(key, id, receipt);
      if (active.current === id && receipt.state === 'accepted') {
        clear();
        pushToast(translateMessage('extensions.skill.accepted'), 'success');
      } else if (active.current === id && receipt.state === 'rejected') {
        pushToast(translateMessage(`extensions.skill.rejected.${receipt.reason}`), 'warning');
      }
      setDraft((current) => {
        if (current?.key !== key || current.operationId !== id) return current;
        if (receipt.state === 'accepted') return undefined;
        return {
          ...current,
          operationId: receipt.state === 'unknown' ? id : undefined,
          sending: checkedBeforeReady && receipt.state === 'unknown' ? current.sending : false,
          checking: false,
          binding: undefined,
        };
      });
    },
    [setDraft, clear],
  );
}

function useSkillReceipt(session: SessionDraft) {
  const { draft, setDraft, receiptScope: scope } = session;
  const operationId = draft?.operationId;
  const ready = useAppStore((s) => runtimeConnectionHasFreshLiveAuthority(s.runtimeConnection));
  const settle = useSettleReceipt(session);
  const check = useCallback(async () => {
    if (!scope || !draft || !operationId || draft.checking || draft.sending) return;
    setDraft((current) => (current === draft ? { ...current, checking: true } : current));
    const receipt = await invokeExtensionHost('space.extensions.recoverSkill', {
      ...scope,
      operationId,
    }).catch(() => ({ state: 'unknown' as const }));
    settle(draft.key, operationId, receipt, !ready);
  }, [draft, scope, operationId, setDraft, settle, ready]);
  useEffect(() => {
    // Reserve the restored draft's single automatic read for a connected Host.
    if (ready && operationId && draft?.sending === undefined) void check();
  }, [ready, operationId, draft?.sending, check]);
  return { check, settle };
}

function scopeMatchesBinding(
  targetScope: ChannelInput<'space.extensions.skillStatus'>,
  binding: Draft,
): boolean {
  return (
    targetScope.sessionId === binding.input.sessionId &&
    targetScope.surface === binding.input.surface &&
    canonProjectRoot(targetScope.projectRoot, window.kodaxSpace?.platform === 'win32') ===
      canonProjectRoot(binding.input.projectRoot, window.kodaxSpace?.platform === 'win32')
  );
}

function useSkillPreparation(
  occupied: () => boolean,
  session: SessionDraft,
  acceptOccupied: () => boolean = occupied,
) {
  const { key, draft, setDraft } = session;
  const { scope, refresh } = useSkillStatus();
  const catalog = useOptionalSpaceExtensions();
  const pending = useRef<Draft['input'] | null>(null);
  const invalidate = () => {
    pending.current = null;
  };
  useLayoutEffect(() => invalidate, [scope, catalog?.snapshot]);
  const entry = catalog?.snapshot.uiCatalog.find((row) => row.extensionId === draft?.extensionId);
  useBindingExpiry(draft, setDraft, entry?.installationId === draft?.binding?.input.installationId);
  const prepare = async (installationId: string, commandId: string, recheck = false) => {
    if (!scope || !key) return;
    if (pending.current || draft?.operationId || (draft && !recheck) || occupied()) {
      pushToast(translateMessage('extensions.skill.occupied'), 'warning');
      return;
    }
    const input = { ...scope, installationId, commandId };
    pending.current = input;
    const binding = await prepareDraft(input);
    if (pending.current !== input || occupied()) {
      if (binding) discard(binding);
    } else if (binding) {
      const { extensionId, extensionName, text } = binding;
      setDraft((current) => ({
        key,
        extensionId,
        extensionName,
        commandId,
        binding,
        scope,
        unsavedSession: binding.unsavedSession,
        text: current?.text ?? text,
      }));
    }
    if (pending.current === input) invalidate();
  };
  const queuedPrepared = useRef<Draft | null>(null);
  const acceptOccupiedRef = useRef(acceptOccupied);
  acceptOccupiedRef.current = acceptOccupied;
  const draftRef = useRef(draft);
  draftRef.current = draft;

  const acceptPrepared = (binding: Draft): void => {
    if (pending.current || draft?.operationId || draft || acceptOccupied()) {
      discard(binding);
      pushToast(translateMessage('extensions.skill.occupied'), 'warning');
      return;
    }
    if (binding.expiresAt <= Date.now()) {
      discard(binding);
      pushToast(translateMessage('extensions.skill.unavailable'), 'warning');
      return;
    }
    if (!scope || !key || !scopeMatchesBinding(scope, binding)) {
      if (queuedPrepared.current) discard(queuedPrepared.current);
      queuedPrepared.current = binding;
      return;
    }
    const { extensionId, extensionName, text, input } = binding;
    setDraft({
      key,
      extensionId,
      extensionName,
      commandId: input.commandId,
      binding,
      scope,
      unsavedSession: binding.unsavedSession,
      text,
    });
  };

  useLayoutEffect(() => {
    const queued = queuedPrepared.current;
    if (!queued || !scope || !key) return;
    queuedPrepared.current = null;
    if (
      !scopeMatchesBinding(scope, queued) ||
      queued.expiresAt <= Date.now() ||
      pending.current ||
      draftRef.current?.operationId ||
      draftRef.current ||
      acceptOccupiedRef.current()
    ) {
      discard(queued);
      return;
    }
    const { extensionId, extensionName, text, input } = queued;
    setDraft({
      key,
      extensionId,
      extensionName,
      commandId: input.commandId,
      binding: queued,
      scope,
      unsavedSession: queued.unsavedSession,
      text,
    });
  }, [scope, key, setDraft]);

  useEffect(
    () => () => {
      if (queuedPrepared.current) {
        discard(queuedPrepared.current);
        queuedPrepared.current = null;
      }
    },
    [],
  );

  useLayoutEffect(() => registerSkillReceiver(prepare));
  useLayoutEffect(() => registerPreparedSkillReceiver(acceptPrepared));
  const recheck = () => {
    if (draft && entry) {
      refresh();
      void prepare(entry.installationId, draft.commandId, true);
    } else pushToast(translateMessage('extensions.skill.unavailable'), 'warning');
  };
  return { invalidate, recheck };
}

export function useSkillDraft(occupied: () => boolean, acceptOccupied: () => boolean = occupied) {
  const { scope } = useSkillStatus();
  const session = useSessionDraft(scope);
  const { draft, setDraft, recover } = session;
  const { check, settle } = useSkillReceipt(session);
  const { invalidate, recheck } = useSkillPreparation(occupied, session, acceptOccupied);
  const submitting = useRef<string | undefined>(undefined);
  const update = (patch: Partial<Editor>) => {
    invalidate();
    setDraft((current) => current && { ...current, ...patch });
  };
  const send = async () => {
    if (
      !draft?.binding ||
      !scope ||
      draft.operationId ||
      submitting.current === draft.binding.draftId ||
      !validText(draft.text) ||
      occupied() ||
      draft.scope !== scope
    )
      return;
    const { draftId } = draft.binding;
    const operationId = crypto.randomUUID();
    if (!saveDraft({ ...draft, operationId })) return;
    submitting.current = draftId;
    update({ sending: true, operationId });
    const receipt = await invokeExtensionHost('space.extensions.sendSkill', {
      ...scope,
      draftId,
      text: draft.text,
      operationId,
    }).catch(() => ({ state: 'unknown' as const }));
    if (submitting.current === draftId) submitting.current = undefined;
    settle(draft.key, operationId, receipt);
  };
  const close = () => {
    invalidate();
    session.close();
  };
  return { send, check, draft, invalidate, recheck, update, recover, close };
}

type EditorProps = {
  draft: Editor;
  send: () => void;
  check: () => void;
  update: (patch: Partial<Editor>) => void;
  recheck: () => void;
  onClose: (keep?: string) => void;
};

function SkillParameters({
  draft,
  update,
  send,
  composing,
}: Pick<EditorProps, 'draft' | 'update' | 'send'> & { composing: { current: boolean } }) {
  const { t } = useI18n();
  return (
    <textarea
      autoFocus
      aria-label={t('extensions.skill.parameters')}
      className="w-full resize-y bg-transparent text-sm text-fg-primary"
      rows={3}
      readOnly={!!draft.operationId}
      onCompositionStart={() => {
        composing.current = true;
      }}
      onCompositionEnd={() => {
        composing.current = false;
      }}
      value={draft.text}
      onChange={(event) => update({ text: event.target.value })}
      onKeyDown={(event) => {
        if (
          event.key !== 'Enter' ||
          composing.current ||
          event.nativeEvent.isComposing ||
          event.keyCode === 229
        )
          return;
        if (!event.shiftKey) event.preventDefault();
        if (
          event.isTrusted &&
          !event.shiftKey &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.altKey &&
          !event.repeat
        )
          send();
      }}
    />
  );
}

function DraftActions({ draft, send, update, recheck, onClose }: EditorProps) {
  const { t } = useI18n();
  const { text, cancelled, binding } = draft;
  const exit = (keep: boolean) => {
    if (!keep && !cancelled && text && text !== binding?.text)
      update({ cancelled: true, binding: undefined });
    else onClose(keep ? text : undefined);
  };
  return (
    <div className="flex flex-wrap items-center gap-3 text-xs">
      {!binding && !cancelled && (
        <button type="button" className="underline" onClick={recheck}>
          {t('extensions.skill.recheck')}
        </button>
      )}
      <button type="button" className="ml-auto underline" onClick={() => exit(false)}>
        {t(cancelled ? 'extensions.skill.discard' : 'extensions.skill.cancel')}
      </button>
      <button
        type="button"
        className="rounded-lg border border-border-default px-2 py-1"
        onClick={() => exit(true)}
      >
        {t('extensions.skill.keep')}
      </button>
      {binding && (
        <button
          type="button"
          disabled={!validText(text)}
          className="rounded-lg bg-fg-primary text-surface-1 px-3 py-1 disabled:opacity-50"
          onClick={(event) => {
            if (event.isTrusted) send();
          }}
        >
          {t('extensions.skill.send')}
        </button>
      )}
    </div>
  );
}

// Keep parameters out of the chat editor, its history and all Slash/token transforms.
export function SkillDraftEditor(props: EditorProps) {
  const { draft, check, send, update } = props;
  const { binding, cancelled } = draft;
  const { t } = useI18n();
  const composing = useRef(false);
  const submit = () => {
    if (!composing.current) send();
  };
  return (
    <div className="composer-surface rounded-xl border border-border-default bg-surface-2 px-4 py-3 space-y-2">
      <div className="text-xs text-fg-muted break-all">
        {t('extensions.skill.entry', { name: draft.extensionName, id: draft.extensionId })}
      </div>
      <div role="status" className="text-xs text-fg-primary break-all">
        {draft.operationId
          ? t(draft.sending ? 'extensions.skill.pending' : 'extensions.skill.unknown')
          : cancelled
            ? t('extensions.skill.cancelled')
            : binding
              ? t('extensions.skill.ready', {
                  provider: binding.target.provider,
                  key: binding.target.key,
                })
              : t('extensions.skill.stale')}
      </div>
      <SkillParameters draft={draft} update={update} send={submit} composing={composing} />
      {draft.operationId && !draft.sending && (
        <button
          type="button"
          className="text-xs underline"
          disabled={draft.checking}
          onClick={check}
        >
          {t('extensions.skill.receipt')}
        </button>
      )}
      {draft.operationId && cancelled && (
        <button type="button" className="ml-3 text-xs underline" onClick={() => props.onClose()}>
          {t('extensions.skill.closeReview')}
        </button>
      )}
      {!draft.operationId && <DraftActions {...props} send={submit} />}
    </div>
  );
}
