import type { SpaceExtensionT } from '@kodax-space/space-ipc-schema';
import type { MessageKey } from '../../i18n/messages.js';
import { requestInsert, requestInsertDraftTemplate } from '../../shell/inputBridge.js';
import { pushToast } from '../../store/toastStore.js';

type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

export function buildCreateExtensionPrompt(t: Translate): string {
  return t('extensions.authoring.createPrompt');
}

export function buildEditExtensionPrompt(
  extension: Pick<SpaceExtensionT, 'id' | 'name' | 'version'>,
  t: Translate,
): string {
  return t('extensions.authoring.editPrompt', {
    name: extension.name,
    id: extension.id,
    version: extension.version,
  });
}

export function isDeclarativeEditableExtension(
  extension: Pick<
    SpaceExtensionT,
    'hasView' | 'commandCount' | 'homeLayoutCount' | 'applicationMenuCount'
  >,
): boolean {
  return (
    !extension.hasView &&
    extension.commandCount > 0 &&
    (extension.homeLayoutCount ?? 0) === 0 &&
    (extension.applicationMenuCount ?? 0) === 0
  );
}

/**
 * Closes Settings (if open) and delivers a non-destructive editable starter prompt to the composer.
 * Never auto-sends; the user can review/edit the draft and press Enter to begin the 2-step flow.
 */
export function launchExtensionAuthoringFlow(
  prompt: string,
  options: {
    readonly onCloseSettings?: () => void;
    readonly fallbackMessage?: string;
  } = {},
): void {
  const deliver = (): void => {
    const inserted = requestInsertDraftTemplate(prompt) || requestInsert(prompt);
    if (!inserted && options.fallbackMessage) {
      pushToast(options.fallbackMessage, 'warning', 2500);
      return;
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('kodax-space.focus-textarea'));
    }
  };

  if (options.onCloseSettings) {
    options.onCloseSettings();
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => deliver());
      return;
    }
  }
  deliver();
}
