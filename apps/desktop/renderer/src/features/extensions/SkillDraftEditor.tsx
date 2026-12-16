import { useLayoutEffect, useRef, useState } from 'react';
import type { ChannelInput, ChannelOutput } from '@kodax-space/space-ipc-schema';
import { useI18n, translateMessage } from '../../i18n/I18nProvider.js';
import { registerSkillReceiver } from '../../shell/inputBridge.js';
import { pushToast } from '../../store/toastStore.js';
import { invokeExtensionHost } from './SpaceExtensionsProvider.js';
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

export function useSkillDraft(occupied: () => boolean) {
  const { scope } = useSkillStatus();
  const [draft, setDraft] = useState<Draft>();
  const pending = useRef<Draft['input'] | null>(null);
  const active =
    scope &&
    draft?.input.sessionId === scope.sessionId &&
    draft.input.surface === scope.surface &&
    draft.input.projectRoot === scope.projectRoot
      ? draft
      : undefined;
  const invalidate = () => {
    pending.current = null;
  };
  // Scope identity also changes on A → B → A. An older request cannot own the new editor.
  useLayoutEffect(() => invalidate, [scope]);
  useLayoutEffect(
    () =>
      registerSkillReceiver(async (installationId, commandId) => {
        if (!scope) return;
        if (pending.current || active || occupied()) {
          pushToast(translateMessage('extensions.skill.occupied'), 'warning');
          return;
        }
        const input = { ...scope, installationId, commandId };
        pending.current = input;
        try {
          const next = await prepareDraft(input);
          if (!next) return;
          if (pending.current !== input || occupied()) discard(next);
          else setDraft(next);
        } finally {
          if (pending.current === input) pending.current = null;
        }
      }),
    [scope, occupied, active],
  );
  return { draft: active, close: () => setDraft(undefined), invalidate };
}

// Keep parameters out of the chat editor, its history and all Slash/token transforms.
export function SkillDraftEditor({
  draft,
  onClose,
}: {
  draft: Draft;
  onClose: (keep?: string) => void;
}) {
  const { t } = useI18n();
  const [text, setText] = useState(draft.text);
  const [cancelled, setCancelled] = useState(false);
  const exit = (keep: boolean) => {
    if (!cancelled) discard(draft);
    if (!keep && !cancelled && text && text !== draft.text) setCancelled(true);
    else onClose(keep ? text : undefined);
  };
  return (
    <div className="composer-surface rounded-xl border border-border-default bg-surface-2 px-4 py-3 space-y-2">
      <div className="text-xs text-fg-muted break-all">
        {t('extensions.skill.entry', { name: draft.extensionName, id: draft.extensionId })}
      </div>
      <div role="status" className="text-xs text-fg-primary break-all">
        {cancelled
          ? t('extensions.skill.cancelled')
          : t('extensions.skill.ready', { provider: draft.target.provider, key: draft.target.key })}
      </div>
      <textarea
        autoFocus
        aria-label={t('extensions.skill.parameters')}
        className="w-full resize-y bg-transparent text-sm text-fg-primary"
        rows={3}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229)
            return;
          if (!event.shiftKey) event.preventDefault();
        }}
      />
      <div className="flex flex-wrap items-center gap-3 text-xs">
        {!cancelled && <span className="text-fg-muted">{t('extensions.skill.pending')}</span>}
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
      </div>
    </div>
  );
}
