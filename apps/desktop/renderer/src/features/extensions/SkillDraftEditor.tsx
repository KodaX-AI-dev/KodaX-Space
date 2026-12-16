import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { z } from 'zod';
import {
  canonProjectRoot,
  spaceExtensionsSendSkillChannel,
  type ChannelInput,
  type ChannelOutput,
} from '@kodax-space/space-ipc-schema';
import { useI18n, translateMessage } from '../../i18n/I18nProvider.js';
import { registerSkillReceiver } from '../../shell/inputBridge.js';
import { pushToast } from '../../store/toastStore.js';
import { useAppStore } from '../../store/appStore.js';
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

async function findUnsentDraft(prefix: string) {
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(prefix) || !readDraft(key)?.unsavedSession) continue;
    const sessionId = key.slice(prefix.length);
    const { allowed } = await invokeExtensionHost('space.extensions.recoverSkillText', {
      sessionId,
    });
    if (allowed) return key;
  }
  return undefined;
}

function useDraftKey(sessionId: string | undefined) {
  const root = useAppStore((state) => state.currentProjectPath);
  const surface = useSurfaceStore((state) => state.currentSurface);
  const project = root && canonProjectRoot(root, window.kodaxSpace?.platform === 'win32');
  const prefix = project && 'kodax-space.skillDraft.' + JSON.stringify([surface, project]) + '.';
  const [recovery, setRecovery] = useState<string>();
  const [selected, select] = useState<string>();
  const key =
    prefix && (sessionId ? prefix + sessionId : selected?.startsWith(prefix) ? selected : null);
  useLayoutEffect(() => () => select(undefined), [sessionId, prefix]);
  useEffect(() => {
    setRecovery(undefined);
    if (!prefix || key) return;
    let current = true;
    void findUnsentDraft(prefix).then(
      (result) => {
        if (current) setRecovery(result);
      },
      () => pushToast(translateMessage('extensions.skill.storage'), 'warning'),
    );
    return () => {
      current = false;
    };
  }, [prefix, key]);
  const recover =
    !key && prefix && recovery?.startsWith(prefix) ? () => select(recovery) : undefined;
  return { key, recover, clear: () => select(undefined) };
}

function useSessionDraft(scope: ChannelInput<'space.extensions.skillStatus'> | null) {
  const { key, recover, clear } = useDraftKey(scope?.sessionId);
  const [current, setDraft] = useState<Editor>();
  const draft = current?.key === key ? current : undefined;
  useLayoutEffect(() => {
    const saved = key && readDraft(key);
    setDraft(saved ? { ...saved, cancelled: !scope?.sessionId } : undefined);
  }, [key, scope?.sessionId]);
  useLayoutEffect(() => {
    if (!draft) return;
    const { extensionId, extensionName, commandId, text, unsavedSession, operationId } = draft;
    try {
      localStorage.setItem(
        draft.key,
        JSON.stringify({
          extensionId,
          extensionName,
          commandId,
          text,
          unsavedSession,
          operationId,
        }),
      );
    } catch {
      pushToast(translateMessage('extensions.skill.storage'), 'warning');
    }
  }, [draft]);
  const close = () => {
    try {
      if (key) localStorage.removeItem(key);
    } catch {
      pushToast(translateMessage('extensions.skill.storage'), 'warning');
    }
    setDraft(undefined);
    clear();
  };
  return { key, draft, setDraft, close, recover };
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

export function useSkillDraft(occupied: () => boolean) {
  const { scope, refresh } = useSkillStatus();
  const catalog = useOptionalSpaceExtensions();
  const { key, draft, setDraft, close, recover } = useSessionDraft(scope);
  const pending = useRef<Draft['input'] | null>(null);
  const submitting = useRef<string | undefined>(undefined);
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
  useLayoutEffect(() => registerSkillReceiver(prepare));
  const recheck = () => {
    if (draft && entry) {
      refresh();
      void prepare(entry.installationId, draft.commandId, true);
    } else pushToast(translateMessage('extensions.skill.unavailable'), 'warning');
  };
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
    submitting.current = draftId;
    const operationId = crypto.randomUUID();
    update({ sending: true, operationId });
    const receipt = await invokeExtensionHost('space.extensions.sendSkill', {
      ...scope,
      draftId,
      text: draft.text,
      operationId,
    }).catch(() => ({ state: 'unknown' as const }));
    if (submitting.current === draftId) submitting.current = undefined;
    if (receipt.state === 'accepted') {
      pushToast(translateMessage('extensions.skill.accepted'), 'success');
    } else if (receipt.state === 'rejected') {
      pushToast(translateMessage(`extensions.skill.rejected.${receipt.reason}`), 'warning');
    }
    settleSavedDraft(draft.key, operationId, receipt);
    setDraft((current) => {
      if (current?.operationId !== operationId) return current;
      if (receipt.state === 'accepted') return undefined;
      return {
        ...current,
        operationId: receipt.state === 'unknown' ? operationId : undefined,
        sending: false,
        binding: undefined,
      };
    });
  };
  return {
    send,
    draft,
    close: () => {
      invalidate();
      close();
    },
    invalidate,
    recheck,
    update,
    recover,
  };
}

// Keep parameters out of the chat editor, its history and all Slash/token transforms.
export function SkillDraftEditor({
  draft,
  send,
  update,
  recheck,
  onClose,
}: {
  draft: Editor;
  send: () => void;
  update: (patch: Partial<Editor>) => void;
  recheck: () => void;
  onClose: (keep?: string) => void;
}) {
  const { t } = useI18n();
  const { text, cancelled, binding } = draft;
  const composing = useRef(false);
  const exit = (keep: boolean) => {
    if (!keep && !cancelled && text && text !== binding?.text)
      update({ cancelled: true, binding: undefined });
    else onClose(keep ? text : undefined);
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
        value={text}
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
      {!draft.operationId && (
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
                if (event.isTrusted && !composing.current) send();
              }}
            >
              {t('extensions.skill.send')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
