import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ExtensionMenuCommandItem,
  ExtensionMenuDispatchPayloadT,
  SpaceExtensionSurfaceHomePrefsT,
  Surface,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { requestInsertDraftTemplate } from '../../shell/inputBridge.js';
import { NEW_CONVERSATION_EVENT } from '../../store/newConversation.js';
import { pushToast } from '../../store/toastStore.js';
import type { ExtensionCatalog } from './extensionCatalog.js';
import { useSkillStatus } from './SkillStatusProvider.js';
import {
  ExtensionMenuDispatchGuard,
  computeExtensionMenuEligibility,
  createExtensionMenuDispatchId,
  hasBlockingModalDialog,
  type ExtensionMenuEligibilityInputs,
  type ExtensionMenuGuardRejectionReason,
  type ExtensionMenuLiveTargetState,
  type ExtensionMenuOpenSnapshot,
} from './extensionMenus.js';

export interface UseExtensionMenuBridgeOptions {
  readonly catalog: ExtensionCatalog;
  readonly getSurfacePrefs?: (surface: Surface) => SpaceExtensionSurfaceHomePrefsT | null | undefined;
  readonly surface: Surface;
  readonly sessionId: string | null;
  readonly projectRoot: string | null;
  readonly eligibility: Omit<ExtensionMenuEligibilityInputs, 'windowFocused'>;
}

export interface ExtensionMenuBridgeHandle {
  readonly eligible: boolean;
  readonly contextSnapshot: ExtensionMenuOpenSnapshot;
  readonly dispatchTitlebarCommand: (
    item: ExtensionMenuCommandItem,
    openSnapshot?: ExtensionMenuOpenSnapshot | null,
  ) => void;
}

function isCatalogRejection(reason: ExtensionMenuGuardRejectionReason): boolean {
  return (
    reason === 'missing-catalog' ||
    reason === 'catalog-error' ||
    reason === 'stale-generation' ||
    reason === 'inactive-extension' ||
    reason === 'stale-installation' ||
    reason === 'missing-command' ||
    reason === 'surface-mismatch' ||
    reason === 'not-contributed' ||
    reason === 'invalid-action' ||
    reason === 'minimal-mode' ||
    reason === 'hidden-command'
  );
}

/**
 * Connects Shell to main-process application menu context tracking (`extension.menuContext.update`)
 * and controlled dispatch (`extension.menuDispatch`), sharing one once-only dispatch guard with the
 * non-macOS titlebar menu.
 */
export function useExtensionMenuBridge(
  options: UseExtensionMenuBridgeOptions,
): ExtensionMenuBridgeHandle {
  const { catalog, getSurfacePrefs, surface, sessionId, projectRoot, eligibility } = options;
  const { t } = useI18n();
  const [windowFocused, setWindowFocused] = useState<boolean>(() =>
    typeof document === 'undefined' ? true : document.hasFocus(),
  );
  const [newConversationTick, setNewConversationTick] = useState(0);

  useEffect(() => {
    const onFocus = (): void => setWindowFocused(true);
    const onBlur = (): void => {
      liveTargetRef.current = {
        ...liveTargetRef.current,
        windowFocused: false,
        eligible: false,
      };
      setWindowFocused(false);
    };
    const onNewConversation = (): void => setNewConversationTick((n) => n + 1);
    window.addEventListener('focus', onFocus);
    window.addEventListener('blur', onBlur);
    window.addEventListener(NEW_CONVERSATION_EVENT, onNewConversation);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener(NEW_CONVERSATION_EVENT, onNewConversation);
    };
  }, []);

  const eligible = computeExtensionMenuEligibility({ ...eligibility, windowFocused });

  const generationRef = useRef(0);
  const lastKeyRef = useRef<string | null>(null);
  const contextKey = `${eligible ? '1' : '0'}|${surface}|${sessionId ?? ''}|${projectRoot ?? ''}|${newConversationTick}`;
  if (lastKeyRef.current !== contextKey) {
    lastKeyRef.current = contextKey;
    generationRef.current += 1;
  }
  const contextGeneration = generationRef.current;

  const liveTargetRef = useRef<ExtensionMenuLiveTargetState>({
    contextGeneration,
    windowFocused,
    eligible,
    surface,
    sessionId,
    projectRoot,
  });
  liveTargetRef.current = {
    contextGeneration,
    windowFocused,
    eligible,
    surface,
    sessionId,
    projectRoot,
  };

  useEffect(() => {
    const bridge = window.kodaxSpace;
    if (!bridge) return;
    void bridge
      .invoke('extension.menuContext.update', {
        contextGeneration,
        surface,
        eligible,
        sessionId,
        projectRoot,
      })
      .catch(() => undefined);
  }, [contextGeneration, eligible, projectRoot, sessionId, surface]);

  const guardRef = useRef<ExtensionMenuDispatchGuard | null>(null);
  if (guardRef.current === null) {
    guardRef.current = new ExtensionMenuDispatchGuard();
  }

  const tRef = useRef(t);
  tRef.current = t;
  const catalogRef = useRef(catalog);
  catalogRef.current = catalog;
  const getSurfacePrefsRef = useRef(getSurfacePrefs);
  getSurfacePrefsRef.current = getSurfacePrefs;
  const skills = useSkillStatus();
  const skillsRef = useRef(skills);
  skillsRef.current = skills;

  const consumePayload = useCallback((payload: ExtensionMenuDispatchPayloadT): void => {
    const guard = guardRef.current;
    if (!guard) return;
    guard.consumeDispatch(payload, {
      getLiveState: () => liveTargetRef.current,
      getCatalog: () => catalogRef.current.getSnapshot(),
      getSurfacePrefs: () => getSurfacePrefsRef.current?.(liveTargetRef.current.surface),
      hasBlockingModal: hasBlockingModalDialog,
      onInsertTemplate: (text) => requestInsertDraftTemplate(text),
      onPrepareSkill: (command) => {
        if (!liveTargetRef.current.sessionId) {
          skillsRef.current.requestNoSessionPrepare(command, 'applicationMenus');
          return;
        }
        skillsRef.current.prepare(command);
      },
      onRejected: (reason) => {
        if (reason === 'insert-failed' || reason === 'ineligible-target') {
          pushToast(tRef.current('extensions.menu.unavailableTarget'), 'warning', 3000);
        } else if (isCatalogRejection(reason)) {
          pushToast(tRef.current('extensions.quickActionUnavailable'), 'warning', 3500);
        }
      },
    });
  }, []);

  useEffect(() => {
    const bridge = window.kodaxSpace;
    if (!bridge) return;
    return bridge.on('extension.menuDispatch', (payload) => {
      consumePayload(payload);
    });
  }, [consumePayload]);

  const contextSnapshot = useMemo<ExtensionMenuOpenSnapshot>(
    () => ({ contextGeneration, surface, sessionId }),
    [contextGeneration, surface, sessionId],
  );

  const dispatchTitlebarCommand = useCallback(
    (item: ExtensionMenuCommandItem, openSnapshot?: ExtensionMenuOpenSnapshot | null): void => {
      if (openSnapshot === null) return;
      const expected = openSnapshot ?? liveTargetRef.current;
      consumePayload({
        dispatchId: createExtensionMenuDispatchId(),
        menuRevision: 0,
        installationId: item.installationId,
        installedAt: item.installedAt,
        commandId: item.commandId,
        expectedContextGeneration: expected.contextGeneration,
        expectedSurface: expected.surface,
        expectedSessionId: expected.sessionId,
      });
    },
    [consumePayload],
  );

  return { eligible, contextSnapshot, dispatchTitlebarCommand };
}
