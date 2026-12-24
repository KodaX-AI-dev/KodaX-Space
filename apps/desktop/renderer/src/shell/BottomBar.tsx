import { NEW_CONVERSATION_EVENT } from '../store/newConversation.js';
import { VoiceInputButton } from '../features/voice/VoiceInputButton.js';
// BottomBar - F011-revised
// Composer footer: chips, textarea, attachments, mode controls, and send/stop.

import { readCatalog } from './readCatalog.js';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowUp, FileText, Film, Folder, Plus, X } from 'lucide-react';
import {
  readPendingSessionStops,
  settlePendingSessionStops,
  writePendingSessionStops,
} from './pendingSessionStop';
import {
  MAX_SOURCE_IMAGE_BYTES,
  type ChannelInput,
  type ChannelOutput,
  type InputArtifact,
  type InputArtifactSource,
  type IpcResult,
  type SessionMeta,
} from '@kodax-space/space-ipc-schema';
import { useAppStore, type UserImageAttachment } from '../store/appStore.js';
import { mergeRestoredDraft } from '../store/composerRestore.js';
import { productTranscriptSnapshot } from '../store/productSessionView.js';
import { readProductItemText } from '../lib/productItemContent.js';
import { useSurfaceStore } from '../store/surface.js';
import { rememberAutomaticTitle } from '../lib/autoTitle.js';
import { ChipBar } from './ChipBar.js';
import { DocSelectionChip, DocTemplateChip } from '../features/docs/DocChips.js';
import { docContext, docContextPrompt, useDocSelection } from '../features/docs/docSelection.js';
import { docTemplatePrompt, useDocTemplate } from '../features/docs/docTemplateChoice.js';
import { SheetSelectionChip, SheetTemplateChip } from '../features/sheets/SheetChips.js';
import {
  sheetContext,
  sheetContextPrompt,
  useSheetSelection,
} from '../features/sheets/sheetSelection.js';
import { sheetTemplatePrompt, useSheetTemplate } from '../features/sheets/sheetTemplateChoice.js';
import { BoardSelectionChip, BoardTemplateChip } from '../features/boards/BoardChips.js';
import {
  boardContext,
  boardContextPrompt,
  pickOnBoard,
} from '../features/boards/boardSelection.js';
import { boardTemplatePrompt, useBoardTemplate } from '../features/boards/boardTemplateChoice.js';
import { SlideSelectionChip } from '../features/slides/SlideSelectionChip.js';
import {
  slideContext,
  slideContextPrompt,
  useSlideSelection,
} from '../features/slides/slideSelection.js';
import { SlideTemplateChip } from '../features/slides/SlideTemplateChip.js';
import { slideTemplatePrompt, useSlideTemplate } from '../features/slides/slideTemplateChoice.js';
import { partnerTaskPrompt, usePartnerRequest } from '../features/partner/partnerRequest.js';
import { ModelEffortSelector } from './ModelEffortSelector.js';
import {
  useActiveModelRejectsImages,
  useActiveModelVideoSupport,
} from './activeModelRoute.js';
import { ModeSelector } from './ModeSelector.js';
import { ContextWindowIndicator } from './ContextWindowIndicator.js';
import { AttachMenu } from './AttachMenu.js';
import { PartnerAttachMenu } from './PartnerAttachMenu.js';
import { AgentPicker } from './AgentPicker.js';
import { ComposerEditor, type ComposerEditorHandle } from './ComposerEditor.js';
import { AtPathPopover } from './AtPathPopover.js';
import { SlashCommandPopover, type SlashPickerItem } from './SlashCommandPopover.js';
import {
  getActiveSlashCompletion,
  replaceActiveSlashCompletion,
  shouldOpenSlashCompletion,
} from './slashInput.js';
import {
  inputHistoryTargetIndex,
  isAtInputHistoryBoundary,
  type InputHistoryDirection,
} from './inputHistoryNavigation.js';
import { parseLegacySkillToken, safeSkillSlashText } from './skillSlash.js';
import {
  registerDraftTemplateReceiver,
  registerInsertReceiver,
} from './inputBridge.js';
import { resolveSessionCreateInputs } from './createSession.js';
import {
  clipboardImageFiles,
  createPendingAttachmentGate,
  inlineImageMediaType,
  inlineVideoMediaType,
  type InlineImageMediaType,
  type InlineVideoMediaType,
  isSupportedInlineImage,
  isSupportedInlineVideo,
  type PendingAttachmentGate,
} from './attachmentFiles.js';
import { useActivityState } from './ActivitySpinner.js';
import { ExecutionFactsIndicator } from './ExecutionFactsIndicator.js';
import { AgentModeSelector, PartnerWorkModeIndicator } from './AgentModeSelector.js';
// Retired StashNotice; file changes now live in RightSidebar.ChangesSection.
import { AskUserDockBar } from '../features/ask-user/AskUserInline.js';
import {
  ComposerPauseResumeButton,
  ComposerRunLifecycleBar,
} from './ComposerRunLifecycleBar.js';
import { NotificationsSurface } from './NotificationsSurface.js';
import { ComposerNotice } from './ComposerNotice.js';
import { pushToast } from '../store/toastStore.js';
import { sessionMatchesScope } from '../lib/sessionScope.js';
import { shouldActivateSessionForCurrentScope } from '../lib/sessionActivation.js';
import {
  collectAbsoluteAttachmentPaths,
  compactPathForDisplay,
  projectFileReference,
} from '../lib/fileReferences.js';
import { KodaXDogMascot } from '../components/KodaXDogMascot.js';
import { KodaXDogSpriteMascot } from '../components/KodaXDogSpriteMascot.js';
import { FileNameText } from '../components/FileNameText.js';
import { useI18n } from '../i18n/I18nProvider.js';
import type { MessageKey } from '../i18n/messages.js';
import {
  applyTrackedStateAction,
  buildComposerSessionSendPayload,
  composerRunControls,
  composerResultOwnsCurrentSession,
  invokeComposerIpc,
  isComposerTimeoutResult,
  pendingSendAcknowledgement,
  queueModeForRuntimePhase,
  reconcileRetainedComposerSendOperation,
  retainComposerSendOperation,
  rotateSettledComposerSendOperation,
  resolveComposerStopTarget,
  routeComposerFailure,
  type ComposerSendOperationSettlement,
  type TrackedStateAction,
} from './composerInvoke.js';
import { selectorTurnIndexesByMessageId } from '../features/session/turnIndex.js';
import {
  PARTNER_SOURCES_CHANGED_EVENT,
  clearPartnerPendingSources,
  readPartnerPendingSources,
} from '../features/partner/partnerWorkbench.js';
import { usePartnerExpert } from '../features/extensions/PartnerExpertProvider.js';
import { PartnerExpertChip } from '../features/extensions/PartnerExpertChip.js';
import {
  PartnerCapabilityBar,
  useHasPartnerCapabilityGroups,
} from '../features/extensions/PartnerCapabilityBar.js';
import { ExtensionQuickActionsBar } from '../features/extensions/ExtensionQuickActionsBar.js';
import { SkillDraftEditor, useSkillDraft } from '../features/extensions/SkillDraftEditor.js';
import { applyDraftTemplateInsertion } from '../features/extensions/extensionQuickActions.js';
import { useOptionalSpaceExtensions } from '../features/extensions/SpaceExtensionsProvider.js';
import { PartnerExpertMenuContent } from '../features/extensions/PartnerExpertMenuContent.js';
import type { PartnerExpertDraftCapture } from '../features/extensions/partnerExpertBinding.js';
import { usePartnerConnectors } from '../features/extensions/PartnerConnectorProvider.js';
import {
  PartnerConnectorChips,
  PartnerConnectorMenuContent,
} from '../features/extensions/PartnerConnectorChips.js';
import type { PartnerConnectorDraftCapture } from '../features/extensions/partnerConnectorBinding.js';
import { acceptPartnerCreatedDraft } from '../features/extensions/partnerDraftCreation.js';
import {
  INSERT_PARTNER_SKILL_DRAFT_EVENT,
  partnerSkillDraftTextForSurface,
  type InsertPartnerSkillDraftDetail,
} from '../features/partner/partnerSkillDraft.js';
import { startNewConversation } from '../store/newConversation.js';

const SLASH_ARGS_MAX = 20;

const EMPTY_INPUT_HISTORY: readonly string[] = [];

import { commandHistoryTurnSelector, performHistoryTurnAction } from '../lib/historyTurnAction.js';

type QueueMode = 'interrupt' | 'after-turn';
type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

function queuedToastText(queueMode: QueueMode | undefined, t: Translate): string {
  return queueMode === 'after-turn' ? t('bottom.queuedAfterTurn') : t('bottom.queuedNextSafePoint');
}

type RejectedSessionSend = Extract<ChannelOutput<'session.send'>, { readonly accepted: false }>;

export function rejectedSessionSendText(result: RejectedSessionSend, t: Translate): string {
  switch (result.reason) {
    case 'stale_run':
      return t('bottom.sendRejected.staleRun');
    case 'unsupported_capability':
      return t('bottom.sendRejected.unsupportedInterrupt');
    case 'image_input_unsupported':
      return t('bottom.sendRejected.imageInputUnsupported');
    case 'video_input_unsupported':
      return t('bottom.sendRejected.videoInputUnsupported');
    case 'interrupt_window_closed':
      return t('bottom.sendRejected.interruptWindowClosed');
    case 'session_data_changed':
      return t('bottom.sendRejected.sessionDataChanged');
    case 'session_recovering':
      return t('message.sessionRecovering');
    case 'session_recovery_stalled':
      return t('message.sessionRecoveryStalled');
    case 'session_history_unavailable':
      return t('bottom.sendRejected.sessionHistoryUnavailable');
    case 'cancelled_before_admission':
      return t('bottom.sendRejected.cancelledBeforeAdmission');
    case 'skill_requires_idle':
      return t('bottom.sendRejected.skillRequiresIdle');
    case 'skill_not_found':
      return t('bottom.sendRejected.skillNotFound');
    case 'skill_multiple_references':
      return t('bottom.sendRejected.skillMultipleReferences');
    case 'skill_fork_unsupported':
      return t('bottom.sendRejected.skillForkUnsupported');
    case 'skill_blocked':
      return t('bottom.sendRejected.skillBlocked');
    case 'skill_preparation_failed':
      return t('bottom.sendRejected.skillPreparationFailed');
  }
}

const TITLE_MAX_CHARS = 50;
interface PendingImage {
  readonly sessionId: string;
  readonly path: string;
  readonly mediaType: 'image/png' | 'image/jpeg' | 'image/webp';
  readonly source: InputArtifactSource;
  readonly bytes: number;
  readonly dataUrl: string;
  readonly label: string;
}

interface PendingVideo {
  readonly path: string;
  readonly name: string;
  readonly mediaType: InlineVideoMediaType;
  readonly source: InputArtifactSource;
  readonly bytes: number;
}

interface PendingFileRef {
  readonly path: string;
  readonly name: string;
  readonly reference: string;
  readonly scope: 'project' | 'external';
  readonly kind: 'file' | 'directory';
  readonly bytes?: number;
  readonly isImage: boolean;
}

const MAX_PENDING_IMAGES = 8;
const MAX_PENDING_VIDEOS = 4;
const MAX_PENDING_FILE_REFS = 32;

function useTrackedState<T>(initialValue: T) {
  const [value, setValue] = useState(initialValue);
  const valueRef = useRef(initialValue);
  const setTrackedValue = useCallback((next: TrackedStateAction<T>): void => {
    const updated = applyTrackedStateAction(valueRef.current, next);
    valueRef.current = updated;
    setValue(updated);
  }, []);
  return [value, setTrackedValue, valueRef] as const;
}

function hasDraggedFiles(dataTransfer: DataTransfer): boolean {
  return Array.from(dataTransfer.types).includes('Files');
}

function normalizePathForCompare(value: string, platform: KodaXSpaceBridge['platform']): string {
  const normalized = value.replace(/\\/g, '/').replace(/\/+$|\s+$/g, '');
  return platform === 'win32' ? normalized.toLowerCase() : normalized;
}

function toReferencePath(value: string): string {
  return value.replace(/\\/g, '/');
}

function encodeFileUrlSegment(segment: string): string {
  return encodeURIComponent(segment).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function pathToFileUrl(filePath: string, platform: KodaXSpaceBridge['platform']): string {
  if (platform === 'win32' && filePath.startsWith('\\\\')) {
    const [host = '', ...parts] = filePath.slice(2).replace(/\\/g, '/').split('/');
    return `file://${encodeFileUrlSegment(host)}/${parts.map(encodeFileUrlSegment).join('/')}`;
  }

  const normalized = toReferencePath(filePath);
  const pathName =
    platform === 'win32'
      ? normalized.startsWith('/')
        ? normalized
        : `/${normalized}`
      : normalized;
  const encoded = pathName
    .split('/')
    .map((segment, index) =>
      platform === 'win32' && index === 1 && /^[A-Za-z]:$/.test(segment)
        ? segment
        : encodeFileUrlSegment(segment),
    )
    .join('/');
  return `file://${encoded.startsWith('/') ? '' : '/'}${encoded}`;
}

function escapeMarkdownLinkLabel(value: string): string {
  return value.replace(/([\\[\]])/g, '\\$1');
}

function relativeToProject(
  filePath: string,
  projectRoot: string,
  platform: KodaXSpaceBridge['platform'],
): string | null {
  const normalizedRoot = normalizePathForCompare(projectRoot, platform);
  const normalizedFile = normalizePathForCompare(filePath, platform);
  if (!normalizedFile.startsWith(`${normalizedRoot}/`)) return null;
  const rawRoot = projectRoot.replace(/\\/g, '/').replace(/\/+$/g, '');
  const rawFile = filePath.replace(/\\/g, '/');
  const rel = rawFile.slice(rawRoot.length + 1);
  return rel.length > 0 ? rel : null;
}

function isSafeAtPathReference(relativePath: string): boolean {
  const normalized = toReferencePath(relativePath);
  return !/\s|[<>()[\]"']/.test(normalized);
}

function formatFileLinkReference(
  filePath: string,
  label: string,
  platform: KodaXSpaceBridge['platform'],
): string {
  return `[${escapeMarkdownLinkLabel(label)}](<${pathToFileUrl(filePath, platform)}>)`;
}

function basenameFromPath(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/').replace(/\/+$/g, '');
  return normalized.slice(normalized.lastIndexOf('/') + 1) || normalized;
}

function makeDroppedFileRef(
  file: File,
  filePath: string,
  projectRoot: string,
  platform: KodaXSpaceBridge['platform'],
): PendingFileRef {
  const relativePath = relativeToProject(filePath, projectRoot, platform);
  const name = file.name || basenameFromPath(filePath);
  const safeProjectReference =
    relativePath !== null && isSafeAtPathReference(relativePath)
      ? `@${toReferencePath(relativePath)}`
      : null;
  return {
    path: filePath,
    name,
    reference: safeProjectReference ?? formatFileLinkReference(filePath, name, platform),
    scope: relativePath !== null ? 'project' : 'external',
    kind: 'file',
    bytes: file.size,
    isImage: file.type.startsWith('image/'),
  };
}

function makeDirectoryRef(
  directoryPath: string,
  projectRoot: string,
  platform: KodaXSpaceBridge['platform'],
): PendingFileRef {
  const relativePath = relativeToProject(directoryPath, projectRoot, platform);
  const name = basenameFromPath(directoryPath);
  const safeProjectReference =
    relativePath !== null && isSafeAtPathReference(relativePath)
      ? `@${toReferencePath(relativePath)}`
      : null;
  return {
    path: directoryPath,
    name,
    reference: safeProjectReference ?? formatFileLinkReference(directoryPath, name, platform),
    scope: relativePath !== null ? 'project' : 'external',
    kind: 'directory',
    isImage: false,
  };
}

function getDroppedFilePath(file: File): string | null {
  const bridged = window.kodaxSpace?.getPathForFile(file);
  if (bridged) return bridged;
  const legacy = (file as File & { path?: unknown }).path;
  return typeof legacy === 'string' && legacy.length > 0 ? legacy : null;
}

/**
 * A file copied in the OS file manager pastes as a File backed by a real path.
 * Images alone keep the inline-image paste path, which works without a project.
 */
function isCopiedLocalNonImageFile(file: File): boolean {
  return !isSupportedInlineImage(file) && getDroppedFilePath(file) !== null;
}

const UNRESOLVED_FILES_MESSAGE = {
  'drag-drop': 'bottom.unresolvedDroppedFiles',
  'file-picker': 'bottom.unresolvedSelectedFiles',
  clipboard: 'bottom.unresolvedPastedFiles',
} as const;

function shouldTryNativeClipboardImageFallback(data: DataTransfer): boolean {
  const types = Array.from(data.types);
  const hasText = types.includes('text/plain') && data.getData('text/plain').length > 0;
  if (hasText) return false;
  if (Array.from(data.items).some((item) => item.type.startsWith('image/'))) return true;
  return types.length === 0;
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function pendingFileReferencePrompt(
  promptText: string,
  fileRefs: readonly PendingFileRef[],
): string {
  return fileRefs
    .map((file) => file.reference)
    .filter((reference) => !promptText.includes(reference))
    .join(' ');
}

function combinePromptAndFileReferences(promptText: string, fileReferencePrompt: string): string {
  if (promptText && fileReferencePrompt) return `${promptText}\n\n${fileReferencePrompt}`;
  return promptText || fileReferencePrompt;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error('FileReader failed'));
    reader.onload = () => {
      const r = String(reader.result ?? '');
      const comma = r.indexOf(',');
      resolve(comma >= 0 ? r.slice(comma + 1) : r);
    };
    reader.readAsDataURL(blob);
  });
}

function deriveTitle(prompt: string): string | null {
  const trimmed = prompt.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/')) return null;
  const oneLine = trimmed.replace(/\s+/g, ' ');
  return oneLine.length > TITLE_MAX_CHARS
    ? `${oneLine.slice(0, TITLE_MAX_CHARS).trimEnd()}...`
    : oneLine;
}
function tokenizeArgs(rest: string): string[] {
  const result: string[] = [];
  const re = /"([^"]*)"|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(rest)) !== null) {
    result.push(m[1] ?? m[2] ?? '');
    if (result.length >= SLASH_ARGS_MAX) break;
  }
  return result;
}

function scanArgSpans(rest: string): Array<{ value: string; end: number }> {
  const result: Array<{ value: string; end: number }> = [];
  const re = /"([^"]*)"|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(rest)) !== null) {
    result.push({ value: m[1] ?? m[2] ?? '', end: re.lastIndex });
  }
  return result;
}

function tokenizeWorkflowArgs(rest: string): string[] {
  const trimmed = rest.trim();
  if (trimmed === '') return [];
  const spans = scanArgSpans(trimmed);
  const first = spans[0];
  if (!first) return [];
  const command = first.value.toLowerCase();
  const tailAfter = (span: { end: number }): string => trimmed.slice(span.end).trim();
  if (command === 'create') {
    const request = tailAfter(first);
    return request ? ['create', request] : ['create'];
  }
  if (command === 'revise') {
    const args = ['revise'];
    let targetIndex = 1;
    if (spans[1]?.value === '--replace') {
      args.push('--replace');
      targetIndex = 2;
    }
    const target = spans[targetIndex];
    if (!target) return args;
    args.push(target.value);
    const request = tailAfter(target);
    if (request) args.push(request);
    return args;
  }
  if (command === 'rename' || command === 'rerun') {
    const target = spans[1];
    if (!target) return [command];
    const tail = tailAfter(target);
    return tail ? [command, target.value, tail] : [command, target.value];
  }
  const subcommands = new Set([
    'help',
    'list',
    'ls',
    'runs',
    'show',
    'pause',
    'resume',
    'stop',
    'delete',
    'prune',
    'save',
  ]);
  if (!subcommands.has(command)) {
    const rawArgs = tailAfter(first);
    return rawArgs ? [first.value, rawArgs] : [first.value];
  }
  return spans.slice(0, 20).map((span) => span.value);
}

function slashEchoText(name: string, args: readonly string[]): string {
  return `/${name} ${args.join(' ')}`.trim();
}

function workflowPendingMessage(
  name: string,
  args: readonly string[],
  t: Translate,
): string | null {
  if (name.toLowerCase() !== 'workflow') return null;
  const first = args[0]?.toLowerCase();
  if (!first) return null;
  if (first === 'create' && (args[1]?.trim().length ?? 0) > 0) {
    return t('workflow.generating');
  }
  if (first === 'revise') {
    const request = args[1] === '--replace' ? args[3] : args[2];
    return request?.trim() ? t('workflow.revising') : null;
  }
  if (first === 'rerun' && args[1]?.trim()) return t('workflow.starting');

  const nonStartingSubcommands = new Set([
    'help',
    'list',
    'ls',
    'runs',
    'show',
    'pause',
    'resume',
    'stop',
    'delete',
    'prune',
    'save',
    'rename',
  ]);
  return nonStartingSubcommands.has(first) ? null : t('workflow.starting');
}

// Projects already asked to prewarm repo-intel this app run. Prewarm is best-effort and
// fires once per project on the user's first keystroke — typing means a send is imminent,
// so we warm the semantic index during the typing window (main gates on license + git
// root; a no-repo / unlicensed project just no-ops). Module-level so it survives composer
// remounts; resetting on app restart is fine (warm again next run).
const prewarmedProjects = new Set<string>();
function maybePrewarmRepoIntel(value: string, projectRoot: string | null): void {
  const { currentSessionId, runtimeConnection } = useAppStore.getState();
  const key = JSON.stringify([projectRoot, currentSessionId, runtimeConnection.runtimeId]);
  if (!projectRoot || !currentSessionId || value.length === 0 || prewarmedProjects.has(key)) return;
  if (!window.kodaxSpace) return;
  prewarmedProjects.add(key); // one attempt per Host/Session, never retry per keystroke
  if (prewarmedProjects.size > 128)
    prewarmedProjects.delete(prewarmedProjects.values().next().value!);
  // Fire-and-forget: must never disrupt typing, so swallow everything.
  void window.kodaxSpace
    .invoke('repointel.prewarm', { projectRoot, sessionId: currentSessionId })
    .then((result) => {
      if (result.ok && result.data.started)
        useAppStore
          .getState()
          .invalidateRepoIntelStatus(
            currentSessionId,
            result.data.runtimeId ?? runtimeConnection.runtimeId,
          );
    })
    .catch(() => {});
}

export function BottomBar({
  header,
  onDraftChange,
  onSubmit,
  standIn = false,
}: {
  /** Shown at the top of the composer card, such as what the message is for. */
  readonly header?: ReactNode;
  /** `attached`: files or pictures wait here to be sent. */
  readonly onDraftChange?: (draft: string, attached: boolean, files: readonly string[]) => void;
  /** Asked before the text here is sent; true when the page sends the request itself. */
  readonly onSubmit?: (draft: string) => boolean;
  /** An empty line may be sent: `onSubmit` has something to put in its place. */
  readonly standIn?: boolean;
} = {}): JSX.Element {
  const { t, effectiveLocale } = useI18n();
  const currentSessionId = useAppStore((s) => s.currentSessionId);
  const currentProjectPath = useAppStore((s) => s.currentProjectPath);
  const { isStreaming, isCompacting, runtimeActiveRun, runtimeStopIdentity, activityGeneration } =
    useActivityState();
  const currentRuntimePhase = runtimeActiveRun?.phase;
  const currentRuntimeStopRunId = runtimeStopIdentity.runId;
  const stopPointerRunIdRef = useRef<string | null | undefined>(undefined);
  const stopPointerGenerationRef = useRef<string | undefined>(undefined);
  const stopPointerSessionIdRef = useRef<string | null | undefined>(undefined);
  // New sessions are tagged with the active surface.
  const currentSurface = useSurfaceStore((s) => s.currentSurface);
  const partnerExpert = usePartnerExpert();
  const partnerConnectors = usePartnerConnectors();
  const partnerExpertBusy =
    currentSurface === 'partner' &&
    (partnerExpert?.snapshot.changing === true ||
      partnerExpert?.snapshot.loading === true ||
      partnerConnectors?.snapshot.changing === true ||
      partnerConnectors?.snapshot.loading === true);
  const mascotMode = useAppStore((s) => s.mascotMode);
  const providers = useAppStore((s) => s.providers);
  const defaultProviderId = useAppStore((s) => s.defaultProviderId);
  const kodaxDefaults = useAppStore((s) => s.kodaxDefaults);
  const runtimeDefaults = useAppStore((s) => s.runtimeDefaults);
  const pendingProviderId = useAppStore((s) => s.pendingProviderId);
  const pendingModel = useAppStore((s) => s.pendingModel);
  const pendingReasoningMode = useAppStore((s) => s.pendingReasoningMode);
  const pendingPermissionMode = useAppStore((s) => s.pendingPermissionMode);
  const setPendingProviderId = useAppStore((s) => s.setPendingProviderId);
  const acknowledgePendingSendRun = useAppStore((s) => s.acknowledgePendingSendRun);
  const bindUserMessageRuntimeRun = useAppStore((s) => s.bindUserMessageRuntimeRun);
  const updateSendOperationAttachments = useAppStore((s) => s.updateSendOperationAttachments);
  const appendLocalNotice = useAppStore((s) => s.appendLocalNotice);
  const reserveSendOperationMessage = useAppStore((s) => s.reserveSendOperationMessage);
  const settleSendOperationMessage = useAppStore((s) => s.settleSendOperationMessage);
  const markQueuedUserMessageAccepted = useAppStore((s) => s.markQueuedUserMessageAccepted);
  const rollbackSendOperationMessage = useAppStore((s) => s.rollbackSendOperationMessage);
  const promoteQueuedUserMessage = useAppStore((s) => s.promoteQueuedUserMessage);
  const convertUserMessageToQueued = useAppStore((s) => s.convertUserMessageToQueued);
  const appendWorkflowNotice = useAppStore((s) => s.appendWorkflowNotice);
  const upsertSession = useAppStore((s) => s.upsertSession);
  const setCurrentSession = useAppStore((s) => s.setCurrentSession);
  const setPendingSend = useAppStore((s) => s.setPendingSend);
  const appendInputHistory = useAppStore((s) => s.appendInputHistory);
  const inputHistory = useAppStore((s) =>
    currentSessionId
      ? (s.inputHistoryBySession[currentSessionId] ?? EMPTY_INPUT_HISTORY)
      : EMPTY_INPUT_HISTORY,
  );
  const [prompt, setPrompt, promptRef] = useTrackedState('');
  const [voiceDraftEpoch, setVoiceDraftEpoch] = useState(0);
  const voiceDraftEpochRef = useRef(0);
  const invalidateVoiceDraft = useCallback((): void => {
    voiceDraftEpochRef.current++;
    setVoiceDraftEpoch(voiceDraftEpochRef.current);
  }, []);
  useEffect(() => {
    window.addEventListener(NEW_CONVERSATION_EVENT, invalidateVoiceDraft);
    return () => window.removeEventListener(NEW_CONVERSATION_EVENT, invalidateVoiceDraft);
  }, [invalidateVoiceDraft]);
  const [busy, setBusy] = useState(false);
  const [workModeBusy, setWorkModeBusy, workModeBusyRef] = useTrackedState(false);
  const creatingSessionRef = useRef<{ scope: string; promise: Promise<string | null> } | undefined>(
    undefined,
  );
  // Manual /compact can run without a Host activity update. Keep it scoped to its session.
  const [compactSessionId, setCompactSessionId] = useState<string | null>(null);
  const [isAttaching, setIsAttaching] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [attachOpen, setAttachOpen] = useState(false);
  // Images already persisted to main-process temp storage and awaiting send.
  const [pendingImages, setPendingImages, pendingImagesRef] = useTrackedState<PendingImage[]>([]);
  const [pendingVideos, setPendingVideos, pendingVideosRef] = useTrackedState<PendingVideo[]>([]);
  const [pendingFileRefs, setPendingFileRefs, pendingFileRefsRef] = useTrackedState<
    PendingFileRef[]
  >([]);
  const hasAttachments =
    pendingImages.length > 0 || pendingVideos.length > 0 || pendingFileRefs.length > 0;
  useEffect(
    () =>
      onDraftChange?.(
        prompt,
        hasAttachments,
        pendingFileRefs.map((file) => file.name),
      ),
    [prompt, hasAttachments, pendingFileRefs, onDraftChange],
  );
  const [draggingFiles, setDraggingFiles] = useState(false);
  const dragDepthRef = useRef(0);
  const [pendingStops, setPendingStops] = useState(() => readPendingSessionStops(localStorage));
  const sessionPendingStops = Object.values(pendingStops).filter(
    (request) => request.sessionId === currentSessionId,
  );
  const pendingStop = sessionPendingStops.find(
    (request) => request.runId === currentRuntimeStopRunId,
  );
  const liveTerminalRunId = useAppStore((s) =>
    currentSessionId
      ? s.liveProjectionBySession[currentSessionId]?.lastTerminalRun?.runId
      : undefined,
  );
  const profileTerminalRunId = useAppStore((s) =>
    currentSessionId
      ? s.runtimeProfile?.sessions.find((session) => session.sessionId === currentSessionId)
          ?.lastTerminalRun?.runId
      : undefined,
  );
  useEffect(() => {
    if (!currentSessionId) return;
    const terminalRunIds = [liveTerminalRunId, profileTerminalRunId].filter(
      (runId): runId is string => runId !== undefined,
    );
    const records = settlePendingSessionStops(localStorage, currentSessionId, terminalRunIds);
    if (records) setPendingStops(records);
  }, [currentSessionId, liveTerminalRunId, profileTerminalRunId, pendingStops]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  // Paste/drop warnings are local to the composer.
  const [imageErr, setImageErr] = useState<string | null>(null);
  const modelRejectsImages = useActiveModelRejectsImages(pendingImages.length > 0);
  const modelVideoSupport = useActiveModelVideoSupport(pendingVideos.length > 0);
  const textareaRef = useRef<ComposerEditorHandle | null>(null);
  const [historyIdx, setHistoryIdx] = useState(-1);
  const draftRef = useRef<string>('');
  const [caret, setCaret] = useState(0);
  const [dismissedSlash, setDismissedSlash] = useState<{
    readonly start: number;
    readonly query: string;
  } | null>(null);
  const slashKeyHandlerRef = useRef<((e: KeyboardEvent) => boolean) | null>(null);
  const atPathKeyHandlerRef = useRef<((e: KeyboardEvent) => boolean) | null>(null);
  const attachmentGateRef = useRef<PendingAttachmentGate | null>(null);
  if (attachmentGateRef.current === null) {
    attachmentGateRef.current = createPendingAttachmentGate(setIsAttaching);
  }
  const handleSendRef = useRef<
    ((queueMode?: QueueMode, promptOverride?: string) => Promise<void>) | null
  >(null);
  const retainedSendOperationRef = useRef<ReadonlyMap<string, string>>(new Map());

  const composerDraftIsOccupied = (): boolean =>
    promptRef.current.length > 0 ||
    pendingImagesRef.current.length > 0 ||
    pendingVideosRef.current.length > 0 ||
    pendingFileRefsRef.current.length > 0;

  const pendingRestore = useAppStore((s) =>
    currentSessionId ? s.composerRestoreBySession[currentSessionId] : undefined,
  );
  const composing = useRef(false);
  const skill = useSkillDraft(
    () =>
      busy ||
      workModeBusyRef.current ||
      isStreaming ||
      composing.current ||
      partnerExpertBusy ||
      pendingRestore !== undefined ||
      attachmentGateRef.current!.isPending() ||
      composerDraftIsOccupied() ||
      !!textareaRef.current?.value ||
      (currentSurface === 'partner' && readPartnerPendingSources(currentProjectPath).length > 0),
  );
  const skillActive = !!skill.draft && (!skill.draft.operationId || !!skill.draft.sending);

  function focusComposerSoon(): void {
    const focusNow = (): void => textareaRef.current?.focus({ preventScroll: true });
    focusNow();
    requestAnimationFrame(focusNow);
    window.setTimeout(focusNow, 50);
    window.setTimeout(focusNow, 180);
  }

  function focusComposerFromContainer(target: EventTarget | null): void {
    if (
      target instanceof HTMLElement &&
      target.closest(
        [
          'button',
          'input',
          'textarea',
          '[contenteditable]',
          'select',
          'a',
          '[role="button"]',
          '[role="option"]',
          '[role="listbox"]',
          '[role="menu"]',
          '[role="menuitem"]',
          '[role="dialog"]',
          '[data-composer-no-focus]',
        ].join(', '),
      )
    ) {
      return;
    }
    focusComposerSoon();
  }

  /** Insert text into the textarea at the current caret or selection. */
  const insertAtCaret = useCallback(
    (text: string): void => {
      if (skillActive) return;
      const ta = textareaRef.current;
      if (!ta) {
        setPrompt((p) => p + text);
        return;
      }
      // Resolve the splice against the live DOM value at call time. A deferred
      // functional update carrying DOM selection offsets can replay against a
      // value changed by an interleaving DOM write (e.g. automated fills),
      // prepending the inserted text again at a stale offset.
      const value = ta.value;
      const start = ta.selectionStart ?? value.length;
      const end = ta.selectionEnd ?? value.length;
      setPrompt(value.slice(0, start) + text + value.slice(end));
      const newPos = start + text.length;
      requestAnimationFrame(() => {
        const live = textareaRef.current;
        if (!live) return;
        live.focus();
        try {
          live.setSelectionRange(newPos, newPos);
        } catch {
          /* ignore invalid selection range */
        }
      });
    },
    [setPrompt, skillActive],
  );

  useEffect(() => {
    const onFocus = (): void => focusComposerSoon();
    window.addEventListener('kodax-space.focus-textarea', onFocus);
    return () => window.removeEventListener('kodax-space.focus-textarea', onFocus);
  }, []);

  useEffect(() => {
    const onInsertSkillDraft = (event: Event): void => {
      const detail = (event as CustomEvent<InsertPartnerSkillDraftDetail>).detail;
      const text = partnerSkillDraftTextForSurface(currentSurface, detail?.text ?? '');
      if (text) insertAtCaret(text);
    };
    window.addEventListener(INSERT_PARTNER_SKILL_DRAFT_EVENT, onInsertSkillDraft);
    return () => window.removeEventListener(INSERT_PARTNER_SKILL_DRAFT_EVENT, onInsertSkillDraft);
  }, [currentSurface, insertAtCaret]);

  // and focus it (caret at end). Callers may also request an immediate submit
  // when they are launching a structured task through the normal composer path.

  useEffect(() => {
    const onPrefill = (e: Event): void => {
      if (skillActive) return;
      const detail = (
        e as CustomEvent<{
          text?: string;
          /** Builds the next draft from the current one, so a caller can keep the user's text. */
          compose?: (current: string) => string;
          submit?: boolean;
          /** With `submit`: sent from somewhere else, so what is being written here is kept. */
          aside?: boolean;
          queueMode?: QueueMode;
        }>
      ).detail;
      const text = detail?.compose ? detail.compose(promptRef.current) : detail?.text;
      if (typeof text !== 'string') return;
      if (detail.submit && detail.aside) {
        const kept = promptRef.current;
        void handleSendRef.current?.('interrupt', text)?.then(() => {
          if (kept !== '') setPrompt((current) => (current === '' ? kept : current));
        });
        return;
      }
      invalidateVoiceDraft();
      setPrompt(text);
      const len = text.length; // use the known length, not the (maybe-stale) DOM value
      requestAnimationFrame(() => {
        const ta = textareaRef.current;
        if (!ta) return;
        ta.focus();
        ta.setSelectionRange(len, len);
        setCaret(len);
      });
      if (detail.submit) {
        const queueMode = detail.queueMode === 'after-turn' ? 'after-turn' : 'interrupt';
        void handleSendRef.current?.(queueMode, text);
      }
    };
    window.addEventListener('kodax-space.compose-prefill', onPrefill);
    return () => window.removeEventListener('kodax-space.compose-prefill', onPrefill);
  }, [setPrompt, promptRef, invalidateVoiceDraft, skillActive]);

  // A queued input taken back returns here; it waits in the store while another session is open.
  useEffect(() => {
    if (skillActive || !currentSessionId || pendingRestore === undefined) return;
    const restored = useAppStore.getState().consumeComposerRestore(currentSessionId);
    if (restored === undefined) return;
    const next = mergeRestoredDraft(promptRef.current, restored);
    setPrompt(next);
    draftRef.current = next;
    requestAnimationFrame(() => {
      const ta = textareaRef.current;
      if (!ta) return;
      ta.focus();
      ta.setSelectionRange(next.length, next.length);
      setCaret(next.length);
    });
  }, [currentSessionId, pendingRestore, promptRef, setPrompt, skillActive]);

  const spaceExtensions = useOptionalSpaceExtensions();
  const hasPartnerCapabilities = useHasPartnerCapabilityGroups();

  /** Non-destructive draft template insertion: blocks active slash drafts and preserves selection. */
  const insertDraftTemplate = useCallback(
    (text: string): void => {
      if (skillActive) return;
      const ta = textareaRef.current;
      const currentValue = ta ? ta.value : draftRef.current;
      const start = ta?.selectionStart ?? currentValue.length;
      const end = ta?.selectionEnd ?? currentValue.length;
      const result = applyDraftTemplateInsertion(currentValue, start, end, text);
      if (result.kind === 'blocked-slash') {
        pushToast(t('extensions.quickActionsSlashBlocked'), 'warning', 2500);
        return;
      }
      setPrompt(result.nextValue);
      requestAnimationFrame(() => {
        const live = textareaRef.current;
        if (!live) return;
        live.focus();
        const clamped = Math.max(0, Math.min(result.caretPos, live.value.length));
        live.setSelectionRange(clamped, clamped);
      });
    },
    [setPrompt, t, skillActive],
  );

  useEffect(() => {
    return registerInsertReceiver((text) => {
      const safe = text.length > 4096 ? text.slice(0, 4096) : text;
      insertAtCaret(safe);
    });
  }, [insertAtCaret]);

  useEffect(() => {
    return registerDraftTemplateReceiver((text) => {
      insertDraftTemplate(text);
    });
  }, [insertDraftTemplate]);

  async function ensureSession(): Promise<string | null> {
    const scope = `${currentSurface}:${currentProjectPath}:${useAppStore.getState().currentSessionId}`;
    if (creatingSessionRef.current?.scope === scope) return creatingSessionRef.current.promise;
    const promise = createComposerSession();
    creatingSessionRef.current = { scope, promise };
    try {
      return await promise;
    } finally {
      if (creatingSessionRef.current?.promise === promise) creatingSessionRef.current = undefined;
    }
  }

  async function createComposerSession(): Promise<string | null> {
    let currentSessionId = useAppStore.getState().currentSessionId;
    if (currentSessionId) {
      const activeSession = useAppStore
        .getState()
        .sessions.find((s) => s.sessionId === currentSessionId);
      if (
        currentProjectPath &&
        activeSession &&
        sessionMatchesScope(activeSession, {
          projectRoot: currentProjectPath,
          surface: currentSurface,
        })
      ) {
        return currentSessionId;
      }
      setCurrentSession(null);
      currentSessionId = null;
    }
    if (!window.kodaxSpace) return null;
    if (!currentProjectPath) {
      setErr(t('bottom.openFolderFirstShortcut'));
      return null;
    }
    const { provider, runtimeOverrides, model } = resolveSessionCreateInputs({
      projectRoot: currentProjectPath,
      providers,
      defaultProviderId,
      kodaxDefaults,
      spaceRuntimeDefaults: runtimeDefaults,
      pendingProviderId,
      pendingReasoningMode,
      pendingPermissionMode,
      pendingModel,
    });
    if (provider === null) {
      setErr(t('modelPicker.noConfiguredProviders'));
      return null;
    }
    let expertDraft: PartnerExpertDraftCapture | undefined;
    let connectorDraft: PartnerConnectorDraftCapture | undefined;
    if (currentSurface === 'partner' && partnerExpert) {
      try {
        expertDraft = partnerExpert.binding.captureDraft({
          surface: 'partner',
          projectRoot: currentProjectPath,
          sessionId: null,
        });
        connectorDraft = partnerConnectors?.binding.captureDraft({
          surface: 'partner',
          projectRoot: currentProjectPath,
          sessionId: null,
        });
      } catch (error) {
        setErr(error instanceof Error ? error.message : String(error));
        return null;
      }
    }
    const createPayload: ChannelInput<'session.create'> = {
      projectRoot: currentProjectPath,
      provider,
      ...(model ? { model } : {}),
      ...runtimeOverrides,
      surface: currentSurface,
      ...(expertDraft?.expert ? { partnerExpert: expertDraft.expert } : {}),
      ...(connectorDraft ? { partnerConnectors: connectorDraft.connectors } : {}),
    };

    const applyCreatedSession = (
      data: ChannelOutput<'session.create'>,
      source: 'foreground' | 'late',
    ): string | null => {
      const stub: SessionMeta = {
        sessionId: data.sessionId,
        projectRoot: currentProjectPath,
        provider,
        ...(model ? { model } : {}),
        reasoningMode: data.reasoningMode,
        permissionMode: data.permissionMode,
        agentMode: data.agentMode,
        surface: currentSurface,
        ...(data.partnerExpert !== undefined ? { partnerExpert: data.partnerExpert } : {}),
        ...(data.partnerConnectors !== undefined
          ? { partnerConnectors: data.partnerConnectors }
          : {}),
        title: undefined,
        createdAt: data.createdAt,
        lastActivityAt: data.createdAt,
      };
      upsertSession(stub);
      const latest = useAppStore.getState();
      const latestSurface = useSurfaceStore.getState().currentSurface;
      const shouldActivate =
        latest.currentSessionId === currentSessionId &&
        shouldActivateSessionForCurrentScope(stub, {
          currentProjectPath: latest.currentProjectPath,
          currentSurface: latestSurface,
        }) &&
        (currentSurface !== 'partner' ||
          !expertDraft ||
          (latest.currentSessionId === null &&
            partnerExpert &&
            acceptPartnerCreatedDraft({
              experts: partnerExpert.binding,
              expertCapture: expertDraft,
              connectors: partnerConnectors?.binding,
              connectorCapture: connectorDraft,
              sessionId: data.sessionId,
              expert: data.partnerExpert,
              connectorSnapshots: data.partnerConnectors ?? [],
            })));
      if (shouldActivate) {
        if (currentSurface === 'code')
          useAppStore.setState({ welcomeDraftSessionId: stub.sessionId });
        setCurrentSession(stub.sessionId);
      }
      setPendingProviderId(null);
      if (source === 'late') {
        setErr(null);
        pushToast(t('bottom.sessionCreatedInBackground'), 'info');
      }
      void window.kodaxSpace
        ?.invoke('session.list', {
          projectRoot: currentProjectPath,
          surface: currentSurface,
        })
        .then((listResult) => {
          if (listResult.ok) {
            useAppStore.getState().replaceSessionsForScope(listResult.data.sessions, {
              projectRoot: currentProjectPath,
              surface: currentSurface,
            });
          }
        })
        .catch(() => {});
      // A changed Partner draft must not send with an earlier expert or clear the new draft.
      if (!shouldActivate) return null;
      return stub.sessionId;
    };

    const result = await invokeComposerIpc('session.create', createPayload, {
      onLateResult: (lateResult) => {
        if (lateResult.ok) {
          applyCreatedSession(lateResult.data, 'late');
        }
      },
    });
    if (!result.ok) {
      setErr(`${result.error?.code ?? 'ERR_UNKNOWN'}: ${result.error?.message ?? 'create failed'}`);
      return null;
    }
    return applyCreatedSession(result.data, 'foreground');
  }

  async function attachPendingPartnerSourcesForSend(sessionId: string): Promise<boolean> {
    if (currentSurface !== 'partner' || !currentProjectPath) return true;
    const pendingSources = readPartnerPendingSources(currentProjectPath);
    if (pendingSources.length === 0) return true;

    for (const source of pendingSources) {
      const payload: ChannelInput<'partner.sources.add'> = {
        sessionId,
        projectRoot: currentProjectPath,
        path: source.path,
        ...(source.label ? { label: source.label } : {}),
        ...(source.targetKind ? { targetKind: source.targetKind } : {}),
      };
      const result = await invokeComposerIpc('partner.sources.add', payload);
      if (!result.ok) {
        setErr(
          `${result.error?.code ?? 'ERR_UNKNOWN'}: ${result.error?.message ?? t('common.unknownError')}`,
        );
        return false;
      }
    }

    clearPartnerPendingSources(currentProjectPath);
    window.dispatchEvent(new Event(PARTNER_SOURCES_CHANGED_EVENT));
    return true;
  }

  async function attachImages(blobs: readonly File[], source: InputArtifactSource): Promise<void> {
    if (blobs.length === 0) return;
    if (!window.kodaxSpace) return;

    setImageErr(null);

    // Validate before creating a session for pasted or dropped images.
    const accepted: Array<{ file: File; mediaType: InlineImageMediaType }> = [];
    for (const b of blobs) {
      const mediaType = inlineImageMediaType(b);
      if (!mediaType) {
        setImageErr(t('bottom.unsupportedImageType', { type: b.type || t('common.unknownError') }));
        continue;
      }
      if (b.size > MAX_SOURCE_IMAGE_BYTES) {
        setImageErr(
          t('bottom.imageTooLarge', {
            size: formatBytes(b.size),
            max: formatBytes(MAX_SOURCE_IMAGE_BYTES),
          }),
        );
        continue;
      }
      if (pendingImages.length + accepted.length >= MAX_PENDING_IMAGES) {
        setImageErr(t('bottom.maxImages', { max: MAX_PENDING_IMAGES }));
        break;
      }
      accepted.push({ file: b, mediaType });
    }
    if (accepted.length === 0) return;

    const sid = await ensureSession();
    if (!sid) return;

    const saved: PendingImage[] = [];
    for (const { file: b, mediaType } of accepted) {
      try {
        const base64 = await blobToBase64(b);
        const r = await invokeComposerIpc('clipboard.saveImage', {
          sessionId: sid,
          base64,
          mediaType,
        });
        if (!r.ok) {
          setImageErr(`${r.error?.code ?? 'ERR_UNKNOWN'}: ${r.error?.message ?? 'save failed'}`);
          continue;
        }
        saved.push({
          sessionId: sid,
          path: r.data.path,
          mediaType: r.data.mediaType,
          source,
          bytes: r.data.bytes,
          dataUrl: `data:${mediaType};base64,${base64}`,
          label:
            source === 'file-picker' && b.name
              ? b.name
              : b.name && b.name !== 'image.png'
                ? b.name
                : source === 'drag-drop'
                  ? t('bottom.droppedImage')
                  : t('bottom.pastedImage'),
        });
      } catch (e) {
        setImageErr(e instanceof Error ? e.message : String(e));
      }
    }
    if (saved.length > 0) {
      setPendingImages((prev) => [...prev, ...saved]);
    }
  }

  function startAttachmentOperation(operation: () => Promise<void>): void {
    if (skillActive) return;
    skill.invalidate();
    const release = attachmentGateRef.current!.begin();
    let pending: Promise<void>;
    try {
      pending = operation();
    } catch (error) {
      release();
      setImageErr(error instanceof Error ? error.message : String(error));
      return;
    }
    void pending
      .catch((error: unknown) => {
        setImageErr(error instanceof Error ? error.message : String(error));
      })
      .finally(release);
  }

  async function attachNativeClipboardImage(): Promise<void> {
    if (!window.kodaxSpace) return;
    if (pendingImages.length >= MAX_PENDING_IMAGES) {
      setImageErr(t('bottom.maxImages', { max: MAX_PENDING_IMAGES }));
      return;
    }

    setImageErr(null);
    const sid = await ensureSession();
    if (!sid) return;

    const r = await invokeComposerIpc('clipboard.readImage', { sessionId: sid });
    if (!r.ok) {
      setImageErr(`${r.error?.code ?? 'ERR_UNKNOWN'}: ${r.error?.message ?? 'read failed'}`);
      return;
    }
    if (r.data.image === null) return;

    const image = r.data.image;
    setPendingImages((prev) => {
      if (prev.length >= MAX_PENDING_IMAGES) return prev;
      return [
        ...prev,
        {
          sessionId: sid,
          path: image.path,
          mediaType: image.mediaType,
          source: 'clipboard',
          bytes: image.bytes,
          dataUrl: `data:${image.mediaType};base64,${image.base64}`,
          label: t('bottom.pastedImage'),
        },
      ];
    });
  }

  function removePendingImage(idx: number): void {
    const image = pendingImages[idx];
    if (image) {
      void invokeComposerIpc('clipboard.discardImage', {
        sessionId: image.sessionId,
        path: image.path,
      }).then((result) => {
        if (!result.ok) {
          setImageErr(
            `${result.error?.code ?? 'ERR_UNKNOWN'}: ${result.error?.message ?? 'discard failed'}`,
          );
        }
      });
    }
    setPendingImages((prev) => prev.filter((_, i) => i !== idx));
  }

  function removePendingFileRef(idx: number): void {
    setPendingFileRefs((prev) => prev.filter((_, i) => i !== idx));
  }

  function removePendingVideo(idx: number): void {
    setPendingVideos((prev) => prev.filter((_, i) => i !== idx));
  }

  async function attachLocalFiles(
    files: readonly File[],
    source: 'drag-drop' | 'file-picker' | 'clipboard',
  ): Promise<void> {
    if (files.length === 0) return;
    if (!currentProjectPath) {
      setErr(t('bottom.openFolderFirstShortcut'));
      return;
    }

    setImageErr(null);
    const imageFiles = files.filter(isSupportedInlineImage);
    const videoFiles = files.filter(
      (file) => !isSupportedInlineImage(file) && isSupportedInlineVideo(file),
    );
    const referenceFiles = files.filter(
      (file) => !isSupportedInlineImage(file) && !isSupportedInlineVideo(file),
    );
    const room = Math.max(0, MAX_PENDING_FILE_REFS - pendingFileRefs.length);
    const acceptedRefs = referenceFiles.slice(0, room);
    if (acceptedRefs.length < referenceFiles.length) {
      setImageErr(
        t('bottom.addedFilesWithLimit', {
          count: acceptedRefs.length,
          max: MAX_PENDING_FILE_REFS,
        }),
      );
    } else if (room <= 0 && referenceFiles.length > 0) {
      setImageErr(t('bottom.maxFileRefs', { max: MAX_PENDING_FILE_REFS }));
    }

    const refs: PendingFileRef[] = [];
    let unresolved = 0;
    for (const file of acceptedRefs) {
      const filePath = getDroppedFilePath(file);
      if (!filePath) {
        unresolved += 1;
        continue;
      }
      refs.push(
        makeDroppedFileRef(
          file,
          filePath,
          currentProjectPath,
          window.kodaxSpace?.platform ?? 'win32',
        ),
      );
    }

    const videoRoom = Math.max(0, MAX_PENDING_VIDEOS - pendingVideos.length);
    const acceptedVideos = videoFiles.slice(0, videoRoom);
    if (acceptedVideos.length < videoFiles.length) {
      setImageErr(t('bottom.maxVideos', { max: MAX_PENDING_VIDEOS }));
    }
    const videos: PendingVideo[] = [];
    for (const file of acceptedVideos) {
      const filePath = getDroppedFilePath(file);
      const mediaType = inlineVideoMediaType(file);
      if (!filePath || !mediaType) {
        unresolved += 1;
        continue;
      }
      videos.push({
        path: filePath,
        name: file.name || filePath.split(/[\\/]/).at(-1) || 'video',
        mediaType,
        source,
        bytes: file.size,
      });
    }

    if (refs.length > 0) {
      setPendingFileRefs((prev) => [...prev, ...refs]);
    }
    if (videos.length > 0) {
      setPendingVideos((prev) => [...prev, ...videos]);
    }
    if (unresolved > 0) {
      setImageErr(t(UNRESOLVED_FILES_MESSAGE[source], { count: unresolved }));
    }

    if (imageFiles.length > 0) {
      await attachImages(imageFiles, source);
    }
  }

  async function attachFolder(): Promise<void> {
    if (!window.kodaxSpace) return;
    if (!currentProjectPath) {
      setErr(t('bottom.openFolderFirstShortcut'));
      return;
    }
    if (pendingFileRefs.length >= MAX_PENDING_FILE_REFS) {
      setImageErr(t('bottom.maxFileRefs', { max: MAX_PENDING_FILE_REFS }));
      return;
    }

    setImageErr(null);
    const result = await window.kodaxSpace.invoke('project.openDialog', undefined);
    if (!result.ok) {
      setErr(
        `${result.error?.code ?? 'ERR_UNKNOWN'}: ${result.error?.message ?? t('common.unknownError')}`,
      );
      return;
    }
    if (result.data.path === null) return;

    const ref = makeDirectoryRef(result.data.path, currentProjectPath, window.kodaxSpace.platform);
    setPendingFileRefs((prev) => (prev.length < MAX_PENDING_FILE_REFS ? [...prev, ref] : prev));
  }

  function onDragEnter(e: React.DragEvent<HTMLDivElement>): void {
    if (!hasDraggedFiles(e.dataTransfer)) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setDraggingFiles(true);
  }

  function onDragOver(e: React.DragEvent<HTMLDivElement>): void {
    if (!hasDraggedFiles(e.dataTransfer)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    setDraggingFiles(true);
  }

  function onDragLeave(e: React.DragEvent<HTMLDivElement>): void {
    if (!hasDraggedFiles(e.dataTransfer)) return;
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDraggingFiles(false);
  }

  function onDrop(e: React.DragEvent<HTMLDivElement>): void {
    if (!hasDraggedFiles(e.dataTransfer)) return;
    e.preventDefault();
    dragDepthRef.current = 0;
    setDraggingFiles(false);
    const files = Array.from(e.dataTransfer.files);
    startAttachmentOperation(() => attachLocalFiles(files, 'drag-drop'));
  }

  const activeSlash = caret < 0 ? null : getActiveSlashCompletion(prompt, caret);
  const slashDismissed =
    activeSlash !== null &&
    dismissedSlash !== null &&
    dismissedSlash.start === activeSlash.start &&
    dismissedSlash.query === activeSlash.query;
  const slashMode =
    activeSlash !== null && !slashDismissed && shouldOpenSlashCompletion(activeSlash.query);
  async function execSlashOrSkill(
    sessionId: string,
    name: string,
    args: string[],
  ): Promise<boolean> {
    // 本函数追加进 transcript 的每一条(slash echo + 本地反馈)都**没有 SDK 回合**在背后
    // ——真正触发 SDK turn 的技能会在 unknownCommand 后回到统一 session.send 路径。所以这里把 appendUserMessage
    // 局部改道到 appendLocalNotice:它们只按时间排序、**不消费一段 assistant events**,否则一条
    // 没有 events 的本地 slash 会把下一条真 query 的回答吃走(错位 bug)。workflow 走 appendWorkflowNotice,不受影响。
    const appendUserMessage = appendLocalNotice;
    if (!window.kodaxSpace) {
      setErr(t('bottom.ipcUnavailable'));
      appendUserMessage(sessionId, '[slash] IPC unavailable');
      return false;
    }
    const pendingWorkflowMessage = workflowPendingMessage(name, args, t);
    const optimisticWorkflow = pendingWorkflowMessage !== null;
    const immediateEcho = optimisticWorkflow || name === 'compact';
    const commandEcho = slashEchoText(name, args);
    setBusy(true);
    setCompactSessionId(name === 'compact' ? sessionId : null);
    setErr(null);
    try {
      if (immediateEcho) {
        const echoPersisted = appendUserMessage(sessionId, commandEcho);
        // Persist the command receipt before compaction can change the visible session window.
        if (name === 'compact') await echoPersisted;
      }
      if (optimisticWorkflow) {
        appendWorkflowNotice(sessionId, `[workflow] ${pendingWorkflowMessage}`);
      }
      const result = await invokeComposerIpc(
        'slash.exec',
        {
          sessionId,
          operationId: crypto.randomUUID(),
          name,
          args,
          ...(currentProjectPath ? { expectedProjectRoot: currentProjectPath } : {}),
          expectedSurface: currentSurface,
        },
        name === 'compact' ? { timeoutMs: null } : {},
      );
      if (!result.ok) {
        if (optimisticWorkflow) {
          appendWorkflowNotice(
            sessionId,
            `[workflow] IPC failed: ${result.error?.message ?? t('common.unknownError')}`,
          );
        }
        setErr(
          `${result.error?.code ?? 'ERR_UNKNOWN'}: ${result.error?.message ?? t('common.unknownError')}`,
        );
        return false;
      }
      const { ok, message, echo, unknownCommand, marker } = result.data;
      if (ok && name.toLowerCase() === 'repointel' && args[0]?.toLowerCase() === 'warm')
        useAppStore
          .getState()
          .invalidateRepoIntelStatus(sessionId, useAppStore.getState().runtimeConnection.runtimeId);
      if (unknownCommand) {
        return true;
      }
      if (ok && message?.startsWith('__action__:')) {
        await dispatchSlashAction(sessionId, name, args, message.slice('__action__:'.length));
        return false;
      }
      if (ok && marker) {
        // The timeline marker states the outcome (A → B, tokens saved); an echo would repeat it.
        void appendUserMessage(sessionId, message ?? commandEcho, { variant: 'output', marker });
        return false;
      }
      if (echo && message) {
        // F031: show the command and the handler feedback in the conversation stream.
        if (!immediateEcho) appendUserMessage(sessionId, commandEcho);
        if (optimisticWorkflow) appendWorkflowNotice(sessionId, message);
        else appendUserMessage(sessionId, message);
      }
      if (!ok && message) {
        if (optimisticWorkflow) appendWorkflowNotice(sessionId, `[workflow] ${message}`);
        setErr(message);
      } else if (ok && message && !echo) {
        if (optimisticWorkflow) appendWorkflowNotice(sessionId, message);
      }
      return false;
    } finally {
      setCompactSessionId(null);
      setBusy(false);
    }
  }

  async function dispatchSlashAction(
    sessionId: string,
    name: string,
    args: string[],
    action: string,
  ): Promise<void> {
    // 本函数处理的全是**本地 UI/IPC action**(status/cost/tree/history/repointel/doctor/mcp/
    // sessions/skills/review/load/delete/fork/rewind…),没有一条会触发 SDK 主回合。故把
    // appendUserMessage 局部改道到 appendLocalNotice:echo + 输出只按时间排序、**不消费 assistant
    // events**——否则这些没有 events 的本地条目会把下一条真 query 的回答吃走(用户复报的 slash 错位)。
    const appendUserMessage = appendLocalNotice;
    // Echo the slash command into the transcript.
    appendUserMessage(sessionId, `/${name} ${args.join(' ')}`.trim());

    const state = useAppStore.getState();

    if (action === 'new-session') {
      startNewConversation();
      return;
    }

    if (action === 'copy-last') {
      const answer = productTranscriptSnapshot(sessionId)
        ?.items.filter((item) => item.type === 'assistant' && item.text.length > 0)
        .at(-1);
      if (!answer) {
        pushToast(t('bottom.noAssistantMessageToCopy'), 'warning');
        return;
      }
      try {
        // A long answer is held as a preview; the whole body is read from the Host.
        const lastText = await readProductItemText(answer, async (cursor) => {
          const bridge = window.kodaxSpace;
          if (!bridge) throw new Error(t('conversation.historyRuntimeUnavailable'));
          const result = await bridge.invoke('session.productItem', {
            sessionId,
            itemId: answer.id,
            part: 'text',
            ...(cursor !== undefined ? { cursor } : {}),
          });
          if (!result.ok) throw new Error(result.error.message);
          return result.data;
        });
        await navigator.clipboard.writeText(lastText);
        pushToast(t('bottom.copiedChars', { count: lastText.length }), 'success');
      } catch (err) {
        pushToast(
          t('bottom.clipboardWriteFailed', {
            message: err instanceof Error ? err.message : String(err),
          }),
          'error',
        );
      }
      return;
    }

    if (action === 'show-cost') {
      // Only a Run in progress has a step count.
      const iteration = state.liveProjectionBySession[sessionId]?.iteration;
      const usage = state.sessionTokenUsageBySession[sessionId];
      const inputTokens = usage?.inputTokens ?? 0;
      const outputTokens = usage?.outputTokens ?? 0;
      const cacheReadTokens = usage?.cacheReadInputTokens;
      const cacheWriteTokens = usage?.cacheWriteInputTokens;
      const regularInputTokens = Math.max(
        0,
        inputTokens - (cacheReadTokens ?? 0) - (cacheWriteTokens ?? 0),
      );
      const hasCacheBreakdown = cacheReadTokens !== undefined || cacheWriteTokens !== undefined;
      const totalTokens = inputTokens + outputTokens;
      const lines = [
        `[cost] session: ${sessionId.slice(0, 12)}...`,
        `  iterations: ${iteration ? `${iteration.current}/${iteration.max || '?'}` : 'none in progress'}`,
        `  input tokens${hasCacheBreakdown ? ' (regular)' : ''}: ${regularInputTokens.toLocaleString()}`,
        `  cached input: ${cacheReadTokens?.toLocaleString() ?? 'not reported'}`,
        `  cache writes: ${cacheWriteTokens?.toLocaleString() ?? 'not reported'}`,
        `  output tokens: ${outputTokens.toLocaleString()}`,
        `  total: ${totalTokens.toLocaleString()}`,
        `  ${t('bottom.costUnavailable')}`,
      ];
      appendUserMessage(sessionId, lines.join('\n'));
      return;
    }

    if (action === 'show-tree') {
      const all = state.sessions;
      const me = all.find((s) => s.sessionId === sessionId);
      if (!me) {
        appendUserMessage(sessionId, '[tree] session not in renderer list');
        return;
      }
      let root = me;
      while (root.parentSessionId) {
        const parent = all.find((s) => s.sessionId === root.parentSessionId);
        if (!parent) break;
        root = parent;
      }
      const lines: string[] = [`[tree] lineage from ${root.sessionId.slice(0, 12)}...`];
      const visit = (sid: string, depth: number): void => {
        const sess = all.find((s) => s.sessionId === sid);
        if (!sess) return;
        const marker = sess.sessionId === sessionId ? '*' : '-';
        const indent = '  '.repeat(depth);
        lines.push(`${indent}${marker} ${sess.title ?? sess.sessionId.slice(0, 12)}`);
        const kids = all.filter((s) => s.parentSessionId === sid);
        for (const k of kids) visit(k.sessionId, depth + 1);
      };
      visit(root.sessionId, 0);
      appendUserMessage(sessionId, lines.join('\n'));
      return;
    }

    if (action === 'show-history') {
      const userMsgs = state.userMessagesBySession[sessionId] ?? [];
      const turnIndexes = selectorTurnIndexesByMessageId(userMsgs);
      const visibleUserMsgs = userMsgs.flatMap((message) => {
        const turnIndex = turnIndexes.get(message.id);
        return turnIndex === undefined ? [] : [{ message, turnIndex }];
      });
      if (visibleUserMsgs.length === 0) {
        appendUserMessage(sessionId, '[history] no user messages yet');
        return;
      }
      const lines = [
        `[history] ${visibleUserMsgs.length} loaded user message(s):`,
        ...visibleUserMsgs.slice(-20).map(({ message, turnIndex }) => {
          const head = message.content.replace(/\s+/g, ' ').slice(0, 80);
          return `  ${turnIndex + 1}. ${head}${message.content.length > 80 ? '...' : ''}`;
        }),
      ];
      appendUserMessage(sessionId, lines.join('\n'));
      return;
    }

    if (action === 'show-repointel-status') {
      if (!window.kodaxSpace) {
        appendUserMessage(sessionId, '[repointel] IPC unavailable');
        return;
      }
      const result = await invokeComposerIpc('repointel.status', {
        sessionId,
        projectRoot: state.currentProjectPath ?? undefined,
      });
      if (!result.ok) {
        appendUserMessage(
          sessionId,
          `[repointel] status failed: ${result.error?.message ?? 'unknown'}`,
        );
        return;
      }
      const status = result.data;
      const lines = [
        '[repointel] status:',
        `  project: ${status.projectRoot ?? '(none)'}`,
        `  project exists: ${status.projectExists ? 'yes' : 'no'}`,
        `  git root: ${status.gitRoot ?? '(not detected)'}`,
        `  trace source: ${status.traceSource}`,
        `  warm: ${status.warmSupported ? 'supported' : 'unsupported'}`,
        `  warm reason: ${status.warmReason}`,
        '  diagnostics:',
        ...status.diagnostics.map((d) => `    - [${d.status}] ${d.id}: ${d.detail}`),
      ];
      appendUserMessage(sessionId, lines.join('\n'));
      return;
    }

    if (action === 'show-memory') {
      if (currentSurface === 'partner') {
        appendUserMessage(
          sessionId,
          'Use /memory from the Coder surface. Partner KB remains separate.',
        );
        return;
      }
      useAppStore.getState().requestPopout('memory');
      return;
    }

    if (action === 'insert-review-template') {
      if (!window.kodaxSpace || !currentProjectPath) {
        appendUserMessage(sessionId, '[review] no project / IPC unavailable');
        return;
      }
      const r = await invokeComposerIpc('project.gitDiff', {
        projectRoot: currentProjectPath,
      });
      if (!r.ok) {
        appendUserMessage(sessionId, `[review] git diff failed: ${r.error?.message ?? 'unknown'}`);
        return;
      }
      if (!r.data.isGitRepo) {
        appendUserMessage(sessionId, '[review] not a git repository');
        return;
      }
      if (r.data.error !== null) {
        appendUserMessage(sessionId, `[review] ${r.data.error}`);
        return;
      }
      if (r.data.diff.trim().length === 0) {
        appendUserMessage(sessionId, '[review] no uncommitted changes vs HEAD');
        return;
      }
      const truncationNote = r.data.truncated
        ? '\n\n*(diff truncated at 64KB - full review may need narrower scope)*'
        : '';
      const template = [
        'Please review the following uncommitted changes vs HEAD. For each meaningful change:',
        '- Note correctness bugs or edge cases',
        '- Flag security / performance issues',
        '- Suggest concrete improvements (cite file:line)',
        'Avoid generic "consider X" - name the actual issue or skip.',
        '',
        '```diff',
        r.data.diff,
        '```',
        truncationNote,
      ].join('\n');
      setPrompt(template);
      requestAnimationFrame(() => textareaRef.current?.focus());
      return;
    }

    if (action === 'show-status') {
      if (!window.kodaxSpace) {
        appendUserMessage(sessionId, '[status] IPC unavailable');
        return;
      }
      const r = await invokeComposerIpc('session.listRunning', undefined);
      if (!r.ok) {
        appendUserMessage(
          sessionId,
          `[status] listRunning failed: ${r.error?.message ?? 'unknown'}`,
        );
        return;
      }
      const peers = r.data.peers;
      if (peers.length === 0) {
        appendUserMessage(sessionId, '[status] No other KodaX peer instances running.');
        return;
      }
      const lines = [`[status] ${peers.length} other peer instance(s):`];
      for (const p of peers) {
        const ageSec = Math.max(0, Math.floor((Date.now() - p.startedAt) / 1000));
        const ageLabel =
          ageSec < 60
            ? `${ageSec}s`
            : ageSec < 3600
              ? `${Math.floor(ageSec / 60)}m`
              : `${Math.floor(ageSec / 3600)}h`;
        const sid = p.sessionId ? p.sessionId.slice(0, 12) : '(bootstrapping)';
        lines.push(`  pid ${p.pid} | session ${sid} | ${ageLabel} ago | ${p.cwd}`);
      }
      appendUserMessage(sessionId, lines.join('\n'));
      return;
    }

    if (action === 'show-doctor') {
      if (!window.kodaxSpace) {
        appendUserMessage(sessionId, '[doctor] IPC unavailable');
        return;
      }
      const r = await invokeComposerIpc('provider.list', undefined);
      if (!r.ok) {
        appendUserMessage(
          sessionId,
          `[doctor] provider.list failed: ${r.error?.message ?? 'unknown'}`,
        );
        return;
      }
      const providers = r.data.providers;
      const probeTargets = providers.filter((p) => p.configured);
      const probeResults = await Promise.all(
        probeTargets.map(async (p) => {
          if (!window.kodaxSpace) return { id: p.id, ok: false, error: 'no IPC' };
          const tr = await invokeComposerIpc('provider.test', { providerId: p.id });
          if (!tr.ok) return { id: p.id, ok: false, error: tr.error?.message ?? 'IPC error' };
          return {
            id: p.id,
            ok: tr.data.ok,
            latencyMs: tr.data.latencyMs,
            error: tr.data.error,
          };
        }),
      );
      const probeById = new Map(probeResults.map((x) => [x.id, x]));

      const lines: string[] = [
        `[doctor] ${providers.length} provider(s), default = ${r.data.defaultProviderId ?? '(none)'}, credential storage = ${r.data.keychainBackend}`,
      ];
      for (const p of providers) {
        const isDefault = p.id === r.data.defaultProviderId ? ' [default]' : '';
        const keyStatus = p.configured ? 'key' : 'no key';
        const probe = probeById.get(p.id);
        let probeStatus = '';
        if (p.configured && probe) {
          if (probe.ok) {
            const lat = probe.latencyMs !== undefined ? ` ${probe.latencyMs}ms` : '';
            probeStatus = ` | HTTP ok${lat}`;
          } else {
            probeStatus = ` | HTTP failed: ${probe.error ?? 'failed'}`;
          }
        }
        lines.push(`  ${p.id}${isDefault} (${p.displayName}) - ${keyStatus}${probeStatus}`);
      }
      appendUserMessage(sessionId, lines.join('\n'));
      return;
    }

    if (action === 'exit-app') {
      pushToast(t('bottom.closing'), 'info', 1200);
      window.close();
      return;
    }

    if (action === 'reload-context') {
      if (!window.kodaxSpace) {
        appendUserMessage(sessionId, '[reload] IPC unavailable');
        return;
      }
      const lines = ['[reload] refreshed:'];
      if (currentProjectPath) {
        const skills = await readCatalog('skill.discover', {
          projectRoot: currentProjectPath,
          forceReload: true,
        });
        lines.push(
          skills.ok
            ? `  skills: ${skills.data.skills.length}`
            : `  skills: failed (${skills.error?.message ?? 'unknown'})`,
        );
      } else {
        lines.push('  skills: skipped (no project)');
      }
      const mcp = await invokeComposerIpc(
        'mcp.reload',
        currentProjectPath ? { projectRoot: currentProjectPath } : undefined,
      );
      lines.push(
        mcp.ok
          ? `  mcp: ${mcp.data.ok ? 'ok' : 'not reloaded'} (${mcp.data.serverCount} server(s))`
          : `  mcp: failed (${mcp.error?.message ?? 'unknown'})`,
      );
      appendUserMessage(sessionId, lines.join('\n'));
      return;
    }

    if (action === 'show-extensions') {
      if (!window.kodaxSpace || !currentProjectPath) {
        appendUserMessage(sessionId, '[extensions] no project / IPC unavailable');
        return;
      }
      const r = await invokeComposerIpc('runtime.extensionHealth', undefined);
      if (!r.ok) {
        appendUserMessage(sessionId, `[extensions] Host catalog unavailable: ${r.error.message}`);
        return;
      }
      const lines = [
        `[extensions] shared Host: ${r.data.state}`,
        ...r.data.extensions.map((entry) => `  ${entry.name}: loaded`),
        `Skills: ${r.data.builtins.skills}; Artifact tools: ${r.data.builtins.artifacts}`,
        `Tools: ${r.data.tools.join(', ') || '(none reported)'}`,
      ];
      if (r.data.failures.length)
        lines.push(
          'Failure history (does not replace current catalog):',
          ...r.data.failures.map(
            (failure) =>
              `  ${failure.occurredAt} ${failure.stage}: ${failure.target}: ${failure.message}`,
          ),
        );
      appendUserMessage(sessionId, lines.join('\n'));
      return;
    }

    if (action === 'show-mcp') {
      if (!window.kodaxSpace) {
        appendUserMessage(sessionId, '[mcp] IPC unavailable');
        return;
      }
      if (args[0]?.toLowerCase() === 'refresh') {
        const reload = await invokeComposerIpc(
          'mcp.reload',
          currentProjectPath ? { projectRoot: currentProjectPath } : undefined,
        );
        if (!reload.ok) {
          appendUserMessage(
            sessionId,
            `[mcp] reload failed: ${reload.error?.message ?? 'unknown'}`,
          );
          return;
        }
      }
      const r = await readCatalog(
        'mcp.servers',
        currentProjectPath ? { projectRoot: currentProjectPath } : undefined,
      );
      if (!r.ok) {
        appendUserMessage(sessionId, `[mcp] servers failed: ${r.error?.message ?? 'unknown'}`);
        return;
      }
      const prefix = args[0]?.toLowerCase() === 'refresh' ? '[mcp] reloaded; ' : '[mcp] ';
      const lines = [`${prefix}${r.data.servers.length} server(s):`];
      if (r.data.servers.length === 0) lines.push('  none configured');
      for (const server of r.data.servers) {
        const dirty = server.dirty ? ' dirty' : '';
        const cached = server.cachedAt ? ` cached=${server.cachedAt}` : '';
        const err = server.lastError ? ` error=${server.lastError}` : '';
        lines.push(
          `  ${server.serverId}  ${server.status}/${server.connect}  tools=${server.tools} resources=${server.resources} prompts=${server.prompts}${dirty}${cached}${err}`,
        );
      }
      appendUserMessage(sessionId, lines.join('\n'));
      return;
    }

    if (action === 'list-sessions') {
      if (!window.kodaxSpace) {
        appendUserMessage(sessionId, '[sessions] IPC unavailable');
        return;
      }
      const r = await invokeComposerIpc('session.list', {
        ...(currentProjectPath ? { projectRoot: currentProjectPath } : {}),
        surface: currentSurface,
      });
      if (!r.ok) {
        appendUserMessage(sessionId, `[sessions] list failed: ${r.error?.message ?? 'unknown'}`);
        return;
      }
      state.replaceSessionsForScope(r.data.sessions, {
        ...(currentProjectPath ? { projectRoot: currentProjectPath } : {}),
        surface: currentSurface,
      });
      const lines = [`[sessions] ${r.data.sessions.length} session(s):`];
      for (const s of r.data.sessions.slice(0, 40)) {
        const title = s.title ? `  ${s.title}` : '';
        const count = s.msgCount !== undefined ? `  ${s.msgCount} msg(s)` : '';
        lines.push(
          `  ${s.sessionId}${title}${count}  ${new Date(s.lastActivityAt).toLocaleString()}`,
        );
      }
      if (r.data.sessions.length > 40) lines.push(`  ... ${r.data.sessions.length - 40} more`);
      appendUserMessage(sessionId, lines.join('\n'));
      return;
    }

    if (action === 'load-session') {
      if (!window.kodaxSpace) {
        appendUserMessage(sessionId, '[load] IPC unavailable');
        return;
      }
      const target = args[0];
      if (!target) {
        appendUserMessage(sessionId, '[load] Usage: /load <session-id>');
        return;
      }
      const r = await invokeComposerIpc('session.list', undefined);
      if (!r.ok) {
        appendUserMessage(sessionId, `[load] list failed: ${r.error?.message ?? 'unknown'}`);
        return;
      }
      const found = r.data.sessions.find(
        (s) => s.sessionId === target || s.sessionId.startsWith(target),
      );
      if (!found) {
        appendUserMessage(sessionId, `[load] session not found: ${target}`);
        return;
      }
      state.upsertSession(found);
      state.setCurrentSession(found.sessionId);
      appendUserMessage(
        sessionId,
        `[load] switched to ${found.sessionId}${found.title ? ` (${found.title})` : ''}`,
      );
      return;
    }

    if (action === 'delete-session') {
      if (!window.kodaxSpace) {
        appendUserMessage(sessionId, '[delete] IPC unavailable');
        return;
      }
      const target = args[0];
      if (!target) {
        appendUserMessage(sessionId, '[delete] Usage: /delete <session-id>');
        return;
      }
      const r = await invokeComposerIpc(
        'session.delete',
        { sessionId: target },
        { timeoutMs: null },
      );
      if (!r.ok) {
        appendUserMessage(sessionId, `[delete] failed: ${r.error?.message ?? 'unknown'}`);
        return;
      }
      if (!r.data.deleted) {
        appendUserMessage(
          sessionId,
          r.data.reason === 'session_running'
            ? `[delete] session is still running in another KodaX process: ${target}`
            : `[delete] session was not deleted: ${target}`,
        );
        return;
      }
      state.removeSession(target);
      if (target === sessionId) state.setCurrentSession(null);
      appendUserMessage(sessionId, `[delete] deleted session ${target}`);
      return;
    }

    if (action === 'fork-session' || action === 'rewind-session') {
      const session = state.sessions.find((candidate) => candidate.sessionId === sessionId);
      const operation = action === 'fork-session' ? 'fork' : 'rewind';
      if (!session) {
        const message = window.kodaxSpace
          ? 'current session is not in the renderer list'
          : 'IPC unavailable';
        appendUserMessage(sessionId, `[${operation}] ${message}`);
        return;
      }
      const selector = commandHistoryTurnSelector(args, operation);
      if (!selector) {
        appendUserMessage(sessionId, t('session.turnInvalidIndex'));
        return;
      }
      return performHistoryTurnAction(session, operation, selector, t);
    }

    if (action === 'list-skills') {
      if (!window.kodaxSpace || !currentProjectPath) {
        appendUserMessage(sessionId, '[skills] no project / IPC unavailable');
        return;
      }
      const [skillsResult, commandsResult] = await Promise.all([
        readCatalog('skill.discover', {
          projectRoot: currentProjectPath,
          forceReload: true,
        }),
        readCatalog('slash.discover', { projectRoot: currentProjectPath }),
      ]);
      if (!skillsResult.ok) {
        appendUserMessage(
          sessionId,
          `[skills] discover failed: ${skillsResult.error?.message ?? 'unknown'}`,
        );
        return;
      }
      const commands = commandsResult.ok ? commandsResult.data.commands : null;
      const lines = [`[skills] ${skillsResult.data.skills.length} skill(s):`];
      if (!commands) lines.push(t('catalog.slashFailed'));
      if (skillsResult.data.skills.length === 0) lines.push('  none found');
      for (const skill of skillsResult.data.skills.slice(0, 40)) {
        const hint = skill.argumentHint ? ` ${skill.argumentHint}` : '';
        lines.push(`  ${safeSkillSlashText(skill.name, commands)}${hint}  ${skill.description}`);
      }
      if (skillsResult.data.skills.length > 40) {
        lines.push(`  ... ${skillsResult.data.skills.length - 40} more`);
      }
      appendUserMessage(sessionId, lines.join('\n'));
      return;
    }

    appendUserMessage(sessionId, `[unknown action: ${action}]`);
  }

  async function handleSend(
    queueMode: QueueMode = 'interrupt',
    promptOverride?: string,
  ): Promise<void> {
    if (!window.kodaxSpace) return;
    if (skillActive || busy || workModeBusyRef.current || attachmentGateRef.current!.isPending()) return;
    skill.invalidate();
    if (partnerExpertBusy) {
      setErr(t('extensions.expertSaving'));
      return;
    }
    const effectiveQueueMode = queueModeForRuntimePhase(
      queueMode,
      currentRuntimePhase,
      runtimeActiveRun?.waiting?.kind,
    );
    // The editor's committed text, not the last rendered draft: Enter can arrive before React
    // renders a paste.
    const promptAtSend = promptOverride ?? textareaRef.current?.value ?? prompt;
    const trimmed = promptAtSend.trim();
    const fileRefPrompt = pendingFileReferencePrompt(trimmed, pendingFileRefs);
    const textAndFilePrompt = combinePromptAndFileReferences(trimmed, fileRefPrompt);
    const effectivePrompt =
      textAndFilePrompt !== ''
        ? textAndFilePrompt
        : pendingImages.length > 0
          ? '(image)'
          : pendingVideos.length > 0
            ? '(video)'
            : '';
    if (effectivePrompt === '') return;
    // Read now: once there is a conversation, the home page forgets what was chosen on it.
    const firstTask =
      currentSurface === 'partner' && trimmed !== '' && currentSessionId === null
        ? usePartnerRequest.getState().task
        : null;
    invalidateVoiceDraft();
    let resolvedSessionId: string | null = null;
    if (trimmed.startsWith('/')) {
      const head = trimmed.slice(1);
      const spaceIdx = head.search(/\s/);
      const token = (spaceIdx === -1 ? head : head.slice(0, spaceIdx)).trim();
      const rest = spaceIdx === -1 ? '' : head.slice(spaceIdx + 1).trim();
      const args =
        rest === ''
          ? []
          : token.toLowerCase() === 'workflow'
            ? tokenizeWorkflowArgs(rest)
            : tokenizeArgs(rest);
      const legacySkillName = parseLegacySkillToken(token);
      setBusy(true);
      let sid: string | null = null;
      try {
        sid = await ensureSession();
      } finally {
        setBusy(false);
      }
      if (!sid) return; // err is already set
      // 提交即清空（与普通消息发送同一契约）：命令文本已捕获在 promptAtSend/effectivePrompt，
      // 后续路由不依赖输入框内容。清空不能等 slash.exec 返回——/compact 要等整段压缩完成才
      // 返回，等返回再清空会让命令文本在整个压缩期间残留（v0.1.45 回归）。
      setPrompt('');
      draftRef.current = '';
      const imagesAtSubmit = pendingImages;
      const videosAtSubmit = pendingVideos;
      const fileRefsAtSubmit = pendingFileRefs;
      const shouldSendThroughSession =
        legacySkillName !== null || (await execSlashOrSkill(sid, token, args));
      if (!shouldSendThroughSession) {
        for (const ownerSessionId of new Set(imagesAtSubmit.map((image) => image.sessionId))) {
          void invokeComposerIpc('clipboard.cleanupSession', {
            sessionId: ownerSessionId,
          }).then((result) => {
            if (!result.ok) {
              setImageErr(
                `${result.error?.code ?? 'ERR_UNKNOWN'}: ${
                  result.error?.message ?? 'draft cleanup failed'
                }`,
              );
            }
          });
        }
        // 快照守卫：慢命令执行期间新附的图片/文件引用属于下一次提交，不能误清。
        setPendingImages((prev) => (prev === imagesAtSubmit ? [] : prev));
        setPendingVideos((prev) => (prev === videosAtSubmit ? [] : prev));
        setPendingFileRefs((prev) => (prev === fileRefsAtSubmit ? [] : prev));
        setImageErr(null);
        return;
      }
      resolvedSessionId = sid;
    }
    setErr(null);
    setBusy(true);
    try {
      const sid = resolvedSessionId ?? (await ensureSession());
      if (!sid) return;
      const resultOwnsComposer = (): boolean =>
        composerResultOwnsCurrentSession(sid, useAppStore.getState().currentSessionId);
      const attachmentPathsForSend = collectAbsoluteAttachmentPaths(
        effectivePrompt,
        pendingFileRefs,
        window.kodaxSpace.platform,
      );
      if (!(await attachPendingPartnerSourcesForSend(sid))) return;
      // What the user pointed at goes to the agent beside their words, never as their words: text on
      // a slide must not read as something they typed, nor grant access to a path it mentions.
      const slides = currentSurface === 'partner' && trimmed !== '' ? slideContext(sid) : null;
      const paper = currentSurface === 'partner' && trimmed !== '' ? docContext(sid) : null;
      const table = currentSurface === 'partner' && trimmed !== '' ? sheetContext(sid) : null;
      const board = currentSurface === 'partner' && trimmed !== '' ? boardContext(sid) : null;
      // A template belongs to the request that starts a conversation.
      const template =
        currentSurface === 'partner' && trimmed !== '' && currentSessionId === null
          ? useSlideTemplate.getState().chosen
          : null;
      const paperTemplate =
        currentSurface === 'partner' && trimmed !== '' && currentSessionId === null
          ? useDocTemplate.getState().chosen
          : null;
      const tableTemplate =
        currentSurface === 'partner' && trimmed !== '' && currentSessionId === null
          ? useSheetTemplate.getState().chosen
          : null;
      const boardTemplate =
        currentSurface === 'partner' && trimmed !== '' && currentSessionId === null
          ? useBoardTemplate.getState().chosen
          : null;
      const beside = slides
        ? slideContextPrompt(slides)
        : paper
          ? docContextPrompt(paper)
          : table
            ? sheetContextPrompt(table)
            : board
              ? boardContextPrompt(board)
              : template
                ? slideTemplatePrompt(template, effectiveLocale)
                : paperTemplate
                  ? docTemplatePrompt(paperTemplate, effectiveLocale)
                  : tableTemplate
                    ? sheetTemplatePrompt(tableTemplate, effectiveLocale)
                    : boardTemplate
                      ? boardTemplatePrompt(boardTemplate, effectiveLocale)
                      : partnerTaskPrompt(firstTask);
      const promptForAI = effectivePrompt;
      const imagesAtSend = pendingImages;
      const videosAtSend = pendingVideos;
      const optimisticAttachmentNonce = Date.now();
      const optimisticAttachments: readonly UserImageAttachment[] = imagesAtSend.map(
        (image, index) => ({
          id: `optimistic-${optimisticAttachmentNonce}-${index}`,
          kind: 'image',
          mediaType: image.mediaType,
          label: image.label,
          bytes: image.bytes,
          status: 'available',
          thumbnailUrl: image.dataUrl,
          previewUrl: image.dataUrl,
        }),
      );
      const fileRefsAtSend = pendingFileRefs;
      const combinedArtifacts: InputArtifact[] = [
        ...imagesAtSend.map((img) => ({
          kind: 'image' as const,
          path: img.path,
          mediaType: img.mediaType,
          source: img.source,
        })),
        ...videosAtSend.map((video) => ({
          kind: 'video' as const,
          path: video.path,
          mediaType: video.mediaType,
          source: video.source,
        })),
      ].slice(0, 8);
      const artifactsForSend: InputArtifact[] | undefined =
        combinedArtifacts.length > 0 ? combinedArtifacts : undefined;
      setPrompt('');
      setPendingImages([]);
      setPendingVideos([]);
      setPendingFileRefs([]);
      if (slides) useSlideSelection.getState().pick([]);
      if (paper) useDocSelection.setState({ picked: null });
      if (table) useSheetSelection.setState({ picked: null });
      if (board) pickOnBoard([]);
      if (template) useSlideTemplate.getState().choose(null);
      if (paperTemplate) useDocTemplate.getState().choose(null);
      if (tableTemplate) useSheetTemplate.getState().choose(null);
      if (boardTemplate) useBoardTemplate.getState().choose(null);
      setImageErr(null);
      // Set an initial title only for untitled sessions.
      const sessNow = useAppStore.getState().sessions.find((s) => s.sessionId === sid);
      if (sessNow && !sessNow.title) {
        const title = deriveTitle(effectivePrompt);
        if (title) {
          void invokeComposerIpc('session.setTitle', { sessionId: sid, title }).then((r) => {
            if (!r.ok) return;
            if (currentSurface === 'partner') rememberAutomaticTitle(sid, title);
            upsertSession({ ...sessNow, title });
          });
        }
      }

      // Store real text sends and file-reference-only sends in input history.
      if (trimmed !== '' || fileRefPrompt !== '') {
        appendInputHistory(sid, effectivePrompt);
      }
      setHistoryIdx(-1);
      draftRef.current = '';

      const pendingSendGeneration = setPendingSend(sid, true);
      if (pendingSendGeneration === undefined) {
        throw new Error('setPendingSend(true) did not allocate a request generation');
      }
      if (template || firstTask === 'slides')
        usePartnerRequest.setState({
          deckStart: { work: 'slides', sessionId: sid, request: trimmed, template },
        });
      else if (paperTemplate || firstTask === 'document')
        usePartnerRequest.setState({
          deckStart: {
            ...{ work: 'document', sessionId: sid, request: trimmed },
            template: paperTemplate,
          },
        });
      else if (tableTemplate || firstTask === 'spreadsheet')
        usePartnerRequest.setState({
          deckStart: {
            ...{ work: 'spreadsheet', sessionId: sid, request: trimmed },
            template: tableTemplate,
          },
        });
      else if (boardTemplate || firstTask === 'whiteboard')
        usePartnerRequest.setState({
          deckStart: {
            ...{ work: 'whiteboard', sessionId: sid, request: trimmed },
            template: boardTemplate,
          },
        });
      const sendPayloadWithoutOperation = buildComposerSessionSendPayload({
        sessionId: sid,
        rawPrompt: promptForAI,
        queueMode: effectiveQueueMode,
        ...(currentProjectPath ? { expectedProjectRoot: currentProjectPath } : {}),
        expectedSurface: currentSurface,
        ...(beside ? { partnerPromptOverlay: beside } : {}),
        ...(attachmentPathsForSend.length > 0
          ? { attachmentPaths: [...attachmentPathsForSend] }
          : {}),
        ...(artifactsForSend ? { artifacts: artifactsForSend } : {}),
      });
      let sendOperation = retainComposerSendOperation(
        retainedSendOperationRef.current,
        JSON.stringify(sendPayloadWithoutOperation),
        () => `space-send-${crypto.randomUUID()}`,
      );
      retainedSendOperationRef.current = sendOperation.retainedOperations;
      // One idempotent operation owns one local bubble even when an exact retry happens after
      // the Session crosses from idle to running (or back). Reserving across both buckets avoids
      // rendering the retry as a second user turn before the shared Runtime acknowledgement lands.
      let localSendMessage = reserveSendOperationMessage(sid, {
        content: effectivePrompt,
        matchContent: promptForAI,
        queueMode: effectiveQueueMode,
        attachments: optimisticAttachments,
        operationId: sendOperation.operationId,
        requestGeneration: pendingSendGeneration,
        queued: isStreaming,
      });
      if (localSendMessage?.kind === 'settled') {
        sendOperation = rotateSettledComposerSendOperation(
          retainedSendOperationRef.current,
          sendOperation,
          () => `space-send-${crypto.randomUUID()}`,
        );
        retainedSendOperationRef.current = sendOperation.retainedOperations;
        localSendMessage = reserveSendOperationMessage(sid, {
          content: effectivePrompt,
          matchContent: promptForAI,
          queueMode: effectiveQueueMode,
          attachments: optimisticAttachments,
          operationId: sendOperation.operationId,
          requestGeneration: pendingSendGeneration,
          queued: isStreaming,
        });
      }
      const queuedLocalId = localSendMessage?.kind === 'queued' ? localSendMessage.id : null;
      const optimisticMessageId = localSendMessage?.kind === 'user' ? localSendMessage.id : null;
      const settleRetainedSendOperation = (outcome: ComposerSendOperationSettlement): void => {
        retainedSendOperationRef.current = reconcileRetainedComposerSendOperation(
          retainedSendOperationRef.current,
          sendOperation,
          outcome,
        );
      };
      const sendPayload: ChannelInput<'session.send'> = {
        ...sendPayloadWithoutOperation,
        operationId: sendOperation.operationId,
      };
      const restoreUnacceptedSend = (
        message: string,
        late: boolean,
        failureDisposition: 'ambiguous' | 'definitive',
      ): void => {
        const rollback = rollbackSendOperationMessage(
          sid,
          sendOperation.operationId,
          pendingSendGeneration,
          failureDisposition,
        );
        settleRetainedSendOperation(rollback);
        if (rollback === 'settled' || rollback === 'stale') {
          return;
        }
        routeComposerFailure(
          sid,
          useAppStore.getState().currentSessionId,
          { late, currentComposerOccupied: composerDraftIsOccupied() },
          () => {
            if (!late) {
              setPrompt(promptAtSend);
              draftRef.current = promptAtSend;
            } else {
              setPrompt((current) => (current.length === 0 ? promptAtSend : current));
              if (draftRef.current.length === 0) draftRef.current = promptAtSend;
            }
            if (imagesAtSend.length > 0) {
              setPendingImages((prev) => (prev.length === 0 ? imagesAtSend : prev));
            }
            if (videosAtSend.length > 0) {
              setPendingVideos((prev) => (prev.length === 0 ? videosAtSend : prev));
            }
            if (fileRefsAtSend.length > 0) {
              setPendingFileRefs((prev) => (prev.length === 0 ? fileRefsAtSend : prev));
            }
            if (slides && useSlideSelection.getState().picked.length === 0) {
              useSlideSelection.getState().pick(slides.picked);
            }
            if (template && !useSlideTemplate.getState().chosen) {
              useSlideTemplate.getState().choose(template);
            }
            if (paper?.picked) useDocSelection.setState({ picked: paper.picked });
            if (paperTemplate) useDocTemplate.getState().choose(paperTemplate);
            if (table?.picked) useSheetSelection.setState({ picked: table.picked });
            if (tableTemplate) useSheetTemplate.getState().choose(tableTemplate);
            if (board) pickOnBoard(board.picked.map((item) => item.id));
            if (boardTemplate) useBoardTemplate.getState().choose(boardTemplate);
            setErr(message);
          },
          () => {
            const imageNote =
              imagesAtSend.length > 0
                ? `\n\nUnsent image attachments: ${imagesAtSend.map((image) => image.label).join(', ')}`
                : '';
            appendLocalNotice(
              sid,
              `[send failed] ${message}\n\nUnsent input:\n${effectivePrompt}${imageNote}`,
            );
          },
        );
      };

      const restoreFailedSend = (
        result: Extract<IpcResult<ChannelOutput<'session.send'>>, { ok: false }>,
        late: boolean,
      ): void => {
        restoreUnacceptedSend(
          `${result.error?.code ?? 'ERR_UNKNOWN'}: ${result.error?.message ?? t('common.unknownError')}`,
          late,
          'ambiguous',
        );
      };

      const applySendResult = (data: ChannelOutput<'session.send'>, late: boolean): void => {
        if (!data.accepted) {
          restoreUnacceptedSend(rejectedSessionSendText(data, t), late, 'definitive');
          return;
        }
        if (data.attachments) {
          updateSendOperationAttachments(sid, sendOperation.operationId, data.attachments);
        }
        if (late) {
          if (resultOwnsComposer()) setErr(null);
          pushToast(t('bottom.sendAcceptedInBackground'), 'info');
        }
        const pendingAcknowledgement = pendingSendAcknowledgement(data);
        if (pendingAcknowledgement.kind === 'clear') {
          setPendingSend(sid, false, pendingSendGeneration);
        } else if (pendingAcknowledgement.kind === 'run') {
          acknowledgePendingSendRun(sid, pendingAcknowledgement.runId, pendingSendGeneration);
        }
        if (data.queued) {
          // The turn is already running; main accepted the prompt into the requested
          // queue mode. Keep the current spinner and show a toast.
          const acceptedQueueMode = data.queueMode ?? effectiveQueueMode;
          if (queuedLocalId) {
            markQueuedUserMessageAccepted(sid, queuedLocalId, data.queueId, acceptedQueueMode);
          } else {
            const convertedLocalId = optimisticMessageId
              ? convertUserMessageToQueued(sid, optimisticMessageId, {
                  content: effectivePrompt,
                  matchContent: promptForAI,
                  queueMode: acceptedQueueMode,
                })
              : null;
            if (convertedLocalId) {
              markQueuedUserMessageAccepted(sid, convertedLocalId, data.queueId, acceptedQueueMode);
            }
          }
          pushToast(queuedToastText(acceptedQueueMode, t), 'info');
        } else {
          const admittedMessageId = queuedLocalId
            ? promoteQueuedUserMessage(sid, queuedLocalId)
            : optimisticMessageId;
          if (data.runId && admittedMessageId) {
            bindUserMessageRuntimeRun(sid, admittedMessageId, data.runId);
          }
        }
        settleSendOperationMessage(sid, sendOperation.operationId);
        settleRetainedSendOperation('accepted');
      };

      const result = await invokeComposerIpc('session.send', sendPayload, {
        onLateResult: (lateResult) => {
          if (lateResult.ok) applySendResult(lateResult.data, true);
          else restoreFailedSend(lateResult, true);
        },
      });
      if (!result.ok) {
        if (isComposerTimeoutResult(result)) {
          if (resultOwnsComposer()) setErr(result.error.message);
          return;
        }
        restoreFailedSend(result, false);
      } else {
        applySendResult(result.data, false);
      }
    } finally {
      setBusy(false);
    }
  }

  handleSendRef.current = handleSend;

  function submitDraft(queueMode: QueueMode): void {
    const ready = !skillActive && !partnerExpertBusy && !attachmentGateRef.current!.isPending();
    const draft = textareaRef.current?.value ?? prompt;
    if (ready && (draft.trim() !== '' || !hasAttachments) && onSubmit?.(draft)) return;
    void handleSend(queueMode);
  }

  function onSlashPick(item: SlashPickerItem | null): void {
    if (item === null) {
      if (activeSlash) {
        setDismissedSlash({ start: activeSlash.start, query: activeSlash.query });
      }
      return;
    }
    // Insert the selected command into the composer so the user can add arguments.
    const insertText =
      item.kind === 'workflow'
        ? item.insertText
        : item.kind === 'slash-arg'
          ? item.insertText
          : item.kind === 'skill'
            ? item.insertText
            : `/${item.meta.name} `;
    const replacement =
      activeSlash !== null
        ? replaceActiveSlashCompletion(prompt, activeSlash, insertText)
        : { text: insertText, caret: insertText.length };
    setDismissedSlash(null);
    if ((item.kind === 'slash' || item.kind === 'skill') && textareaRef.current) {
      textareaRef.current.insertToken(
        activeSlash?.start ?? 0,
        activeSlash?.end ?? prompt.length,
        item.kind === 'skill'
          ? item.token
          : {
              kind: 'command',
              label: `/${item.meta.name}`,
              value: insertText.trimEnd(),
              detail: item.meta.description,
            },
      );
      return;
    }
    setPrompt(replacement.text);
    requestAnimationFrame(() => {
      const ta = textareaRef.current;
      if (ta) {
        ta.focus();
        ta.setSelectionRange(replacement.caret, replacement.caret);
        setCaret(replacement.caret);
      }
    });
  }

  function handleCancel(
    pointerDownRunId?: string | null,
    pointerDownGeneration?: string,
    pointerDownSessionId?: string | null,
    pendingRequestId?: string,
  ): void {
    const sid = currentSessionId;
    if (!sid || !window.kodaxSpace) return;
    if (pointerDownSessionId && pointerDownSessionId !== sid) return;
    const recordsAtClick = readPendingSessionStops(localStorage);
    const pending = pendingRequestId
      ? recordsAtClick[pendingRequestId]
      : Object.values(recordsAtClick).find(
          (request) => request.sessionId === sid && request.runId === currentRuntimeStopRunId,
        );
    if (pendingRequestId && !pending) return;
    if (pending && pending.sessionId !== sid) return;
    const target =
      pendingRequestId && pending
        ? { allowed: true as const, runId: pending.runId }
        : resolveComposerStopTarget(
            pointerDownRunId,
            currentRuntimeStopRunId,
            runtimeStopIdentity.requiresExactRunId,
            pointerDownGeneration,
            activityGeneration,
            pointerDownSessionId,
            sid,
          );
    if (!target.allowed) return;
    const requestId = pending?.requestId ?? crypto.randomUUID();
    if (target.runId) {
      const records = {
        ...readPendingSessionStops(localStorage),
        [requestId]: {
          sessionId: sid,
          runId: target.runId,
          requestId,
          accepted: pending?.accepted ?? false,
        },
      };
      writePendingSessionStops(localStorage, records);
      setPendingStops(records);
    }
    // #13 fix: session.cancel 是异步 IPC——结果回来时用户可能已经切到别的 session。之前的
    // toast 只有 "Stop signal sent"/"Cancel failed"，看不出说的是哪个 session，容易被
    // 误当成"当前 session 出错了"。带上 session 标题消歧义。
    const sessionTitle =
      useAppStore.getState().sessions.find((s) => s.sessionId === sid)?.title ??
      t('bottom.thisSession');
    void window.kodaxSpace
      .invoke('session.cancel', {
        sessionId: sid,
        requestId,
        ...(pending
          ? { retry: pending.accepted ? ('accepted' as const) : ('unconfirmed' as const) }
          : {}),
        ...(target.runId !== undefined ? { runId: target.runId } : {}),
      })
      .then((r) => {
        if (!r.ok) {
          pushToast(
            t('bottom.cancelFailed', {
              session: sessionTitle,
              message: r.error?.message ?? t('common.unknownError'),
            }),
            'error',
          );
          return;
        }

        const stop = r.data.stop;
        const unknown =
          stop &&
          (stop.state === 'unknown' ||
            stop.outcome === 'unknown' ||
            stop.sessionCancellation?.receipts.some((receipt) => receipt.state === 'unknown'));
        if (!unknown) {
          const records = readPendingSessionStops(localStorage);
          delete records[requestId];
          writePendingSessionStops(localStorage, records);
          setPendingStops(records);
        }
        if (unknown) {
          const records = readPendingSessionStops(localStorage);
          if (records[requestId] && stop?.sessionCancellation) {
            records[requestId] = { ...records[requestId]!, accepted: true };
            writePendingSessionStops(localStorage, records);
            setPendingStops(records);
          }
          pushToast(t('bottom.stopOutcomeUnknown', { session: sessionTitle }), 'info', 4000);
        } else if (r.data.cancelled) {
          pushToast(t('bottom.stopConfirmed', { session: sessionTitle }), 'info', 2000);
        } else if (stop) {
          pushToast(t('bottom.runAlreadyTerminal', { session: sessionTitle }), 'info', 2500);
        } else {
          pushToast(t('bottom.noActiveRun', { session: sessionTitle }), 'info', 2500);
        }
      })
      .catch((err: unknown) => {
        pushToast(
          t('bottom.cancelFailed', {
            session: sessionTitle,
            message: err instanceof Error ? err.message : t('common.unknownError'),
          }),
          'error',
        );
      });
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>): void {
    if (e.key === 'Escape' && isStreaming && !compactingSlash && !slashMode && !attachOpen) {
      e.preventDefault();
      handleCancel();
      return;
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      if (busy || attachmentGateRef.current!.isPending()) {
        e.preventDefault();
        return;
      }
      const requestedQueueMode: QueueMode = e.ctrlKey || e.metaKey ? 'after-turn' : 'interrupt';
      const queueMode = queueModeForRuntimePhase(
        requestedQueueMode,
        currentRuntimePhase,
        runtimeActiveRun?.waiting?.kind,
      );
      e.preventDefault();
      submitDraft(queueMode);
      return;
    }

    // Let the textarea handle movement between visual lines (including soft wraps). History
    // navigation starts only after the collapsed caret reaches the absolute text boundary.
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && inputHistory.length > 0) {
      const ta = textareaRef.current;
      if (!ta) return;
      const value = ta.value;
      const direction: InputHistoryDirection = e.key === 'ArrowUp' ? 'up' : 'down';
      const selectionStart = ta.selectionStart ?? 0;
      const selectionEnd = ta.selectionEnd ?? selectionStart;

      if (isAtInputHistoryBoundary(direction, value, selectionStart, selectionEnd)) {
        const nextIdx = inputHistoryTargetIndex(direction, historyIdx, inputHistory.length);
        if (nextIdx === null) return;
        e.preventDefault();

        if (direction === 'up' && historyIdx === -1) draftRef.current = value;
        const nextPrompt = nextIdx === -1 ? draftRef.current : inputHistory[nextIdx];
        setHistoryIdx(nextIdx);
        setPrompt(nextPrompt);
        const nextCaret = direction === 'up' ? 0 : nextPrompt.length;
        requestAnimationFrame(() => {
          const live = textareaRef.current;
          if (!live) return;
          live.setSelectionRange(nextCaret, nextCaret);
          setCaret(nextCaret);
        });
        return;
      }
    }

    if (historyIdx !== -1 && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      setHistoryIdx(-1);
    }
  }

  const compactingSlash = busy && compactSessionId !== null;
  const runControls = composerRunControls(isStreaming, compactingSlash, currentRuntimePhase);
  const composerReadOnly = busy && !compactingSlash;
  const oversizedVideo = pendingVideos.find(
    (video) => video.bytes > modelVideoSupport.maxVideoBytes,
  );
  const mascotInputActive = prompt.trim().length > 0 || hasAttachments;
  const mascotInputActivityKey = `${prompt.length}:${pendingImages.length}:${pendingVideos.length}:${pendingFileRefs.length}`;
  // Send is enabled for text, inline images/videos, or pending file references.
  const canSend =
    !busy &&
    !workModeBusy &&
    !partnerExpertBusy &&
    !isAttaching &&
    runControls.canSendDuringActivity &&
    !!currentProjectPath &&
    (mascotInputActive || standIn);
  const sendButtonTitle =
    currentRuntimePhase === 'unknown'
      ? t('bottom.sendTitle.afterTurn')
      : canSend
        ? t('bottom.sendTitle.ready')
        : !currentProjectPath
          ? t('bottom.openFolderFirst')
          : busy || isAttaching
            ? t('bottom.sendTitle.busy')
            : t('bottom.sendTitle.empty');
  const placeholderText = !currentProjectPath
    ? t('bottom.placeholder.openFolder')
    : currentSurface === 'partner'
      ? currentSessionId
        ? t('bottom.placeholder.partnerWithSession')
        : t('bottom.placeholder.partnerNewSession')
      : currentSessionId
        ? t('bottom.placeholder.withSession')
        : t('bottom.placeholder.newSession');

  return (
    <div
      className="workspace-composer ix-zone px-5 pt-2 pb-4 flex-shrink-0 space-y-2"
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      {err && (
        <ComposerNotice
          tone="danger"
          role="alert"
          onDismiss={() => setErr(null)}
          dismissLabel={t('notification.dismissAria')}
        >
          {err}
        </ComposerNotice>
      )}
      {!err && currentRuntimePhase === 'unknown' && (
        <ComposerNotice tone="warning" role="status">
          {t('bottom.runUnconfirmed')}
        </ComposerNotice>
      )}

      <NotificationsSurface />

      <AskUserDockBar />

      <ComposerRunLifecycleBar />

      {(currentSurface === 'partner' && hasPartnerCapabilities) ||
      (spaceExtensions?.snapshot.uiCatalog.length ?? 0) > 0 ? (
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {currentSurface === 'partner' && <PartnerCapabilityBar onInsertDraft={insertAtCaret} />}
          {spaceExtensions && (
            <ExtensionQuickActionsBar
              uiCatalog={spaceExtensions.snapshot.uiCatalog}
              surface={currentSurface}
              compact={currentSurface === 'partner' && hasPartnerCapabilities}
              onInsertTemplate={(text) => insertDraftTemplate(text)}
            />
          )}
        </div>
      ) : null}

      {skill.recover.length > 0 && (
        <div className="flex max-h-24 flex-wrap gap-2 overflow-y-auto">
          {skill.recover.map((item, index) => (
            <button key={item.key} type="button" className="text-xs underline" onClick={item.open}>
              {t(item.pending ? 'extensions.skill.reviewPending' : 'extensions.skill.recover')}
              {skill.recover.length > 1 && ` · ${item.name} (${index + 1})`}
            </button>
          ))}
        </div>
      )}
      {skill.draft && (
        <SkillDraftEditor
          draft={skill.draft}
          send={skill.send}
          check={skill.check}
          update={skill.update}
          recheck={skill.recheck}
          onClose={(keep) => {
            skill.close();
            if (keep !== undefined) setPrompt((current) => mergeRestoredDraft(current, keep));
            focusComposerSoon();
          }}
        />
      )}
      <div
        className="relative"
        hidden={skillActive}
        onCompositionStartCapture={() => {
          composing.current = true;
          skill.invalidate();
        }}
        onCompositionEndCapture={() => {
          composing.current = false;
        }}
      >
        {mascotMode === 'legacy' && (
          <KodaXDogMascot
            className="pointer-events-none absolute -top-[27px] right-3 z-10 h-7 w-[35px] opacity-90 drop-shadow-[0_4px_6px_rgb(0_0_0_/_0.10)]"
            inputActive={mascotInputActive}
            working={busy || isAttaching || isStreaming}
          />
        )}
        {mascotMode === 'sprite' && (
          <KodaXDogSpriteMascot
            className="pointer-events-none absolute -top-[39px] right-3 z-10 h-10 w-10 opacity-90 drop-shadow-[0_4px_6px_rgb(0_0_0_/_0.10)]"
            inputActive={mascotInputActive}
            inputActivityKey={mascotInputActivityKey}
            working={busy || isStreaming}
          />
        )}

        <div
          onMouseDownCapture={(e) => focusComposerFromContainer(e.target)}
          className={[
            'composer-surface glass lift rounded-xl border bg-surface-2 px-4 pt-3 pb-3 space-y-2 transition-colors',
            currentSurface === 'partner' ? 'partner-composer-panel' : '',
            draggingFiles
              ? 'border-accent/70 bg-accent/5'
              : 'border-border-default focus-within:border-accent/50',
          ].join(' ')}
        >
          <div
            className={
              header ? 'flex flex-wrap items-center justify-between gap-x-4 gap-y-2' : 'contents'
            }
          >
            {header}
            <div
              data-testid="composer-context-toolbar"
              className="composer-context-toolbar flex items-center gap-1.5"
            >
              <ChipBar />
              {currentSurface === 'partner' && <SlideSelectionChip sessionId={currentSessionId} />}
              {currentSurface === 'partner' && currentSessionId === null && <SlideTemplateChip />}
              {currentSurface === 'partner' && <DocSelectionChip sessionId={currentSessionId} />}
              {currentSurface === 'partner' && currentSessionId === null && <DocTemplateChip />}
              {currentSurface === 'partner' && <SheetSelectionChip sessionId={currentSessionId} />}
              {currentSurface === 'partner' && currentSessionId === null && <SheetTemplateChip />}
              {currentSurface === 'partner' && <BoardSelectionChip sessionId={currentSessionId} />}
              {currentSurface === 'partner' && currentSessionId === null && <BoardTemplateChip />}
              {currentSurface === 'partner' && <PartnerConnectorChips />}
              {currentSurface === 'partner' && <PartnerExpertChip running={isStreaming} />}
            </div>
          </div>
          {(pendingImages.length > 0 ||
            pendingVideos.length > 0 ||
            pendingFileRefs.length > 0 ||
            imageErr) && (
            <div className="space-y-1">
              {pendingImages.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {pendingImages.map((img, idx) => (
                    <div
                      key={img.path}
                      className="group relative inline-flex items-center gap-1.5 bg-surface-3 border border-border-default rounded-md pl-1 pr-1.5 py-0.5 text-xs text-fg-secondary"
                      title={`${img.label} - ${formatBytes(img.bytes)}`}
                    >
                      <img
                        src={img.dataUrl}
                        alt={img.label}
                        className="w-7 h-7 rounded object-cover flex-shrink-0"
                      />
                      <FileNameText name={img.label} className="max-w-[120px]" />
                      <span className="text-fg-muted">{formatBytes(img.bytes)}</span>
                      <button
                        type="button"
                        onClick={() => removePendingImage(idx)}
                        className="ml-0.5 w-4 h-4 rounded-full text-fg-muted hover:bg-hover-bg hover:text-fg-primary flex items-center justify-center leading-none"
                        aria-label={t('bottom.removeAttachment', { name: img.label })}
                        title={t('bottom.remove')}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              {pendingVideos.length > 0 && (
                <div
                  className="flex flex-wrap gap-1.5"
                  aria-label={t('bottom.videoAttachmentsAria')}
                >
                  {pendingVideos.map((video, idx) => (
                    <div
                      key={`${video.path}:${idx}`}
                      data-testid="pending-video-chip"
                      className="group inline-flex min-w-0 max-w-full items-center gap-1.5 bg-surface-3 border border-border-default rounded-md px-1.5 py-1 text-xs text-fg-secondary"
                      title={`${video.path} - ${formatBytes(video.bytes)}`}
                    >
                      <Film className="w-3.5 h-3.5 text-info flex-shrink-0" aria-hidden />
                      <FileNameText name={video.name} className="max-w-[160px] font-medium" />
                      <span className="shrink-0 text-fg-muted">{formatBytes(video.bytes)}</span>
                      <button
                        type="button"
                        onClick={() => removePendingVideo(idx)}
                        className="ml-0.5 w-4 h-4 rounded-full text-fg-muted hover:bg-hover-bg hover:text-fg-primary flex items-center justify-center leading-none"
                        aria-label={t('bottom.removeAttachment', { name: video.name })}
                        title={t('bottom.remove')}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              {pendingFileRefs.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {pendingFileRefs.map((file, idx) => {
                    const Icon = file.kind === 'directory' ? Folder : FileText;
                    const detail =
                      file.scope === 'project'
                        ? file.reference
                        : compactPathForDisplay(file.path, 54);
                    return (
                      <div
                        key={`${file.path}:${idx}`}
                        className="group inline-flex min-w-0 max-w-full items-center gap-1.5 bg-surface-3 border border-border-default rounded-md px-1.5 py-1 text-xs text-fg-secondary"
                        title={`${file.path}${file.bytes !== undefined ? ` - ${formatBytes(file.bytes)}` : ''}`}
                      >
                        <Icon className="w-3.5 h-3.5 text-fg-muted flex-shrink-0" />
                        <span className="min-w-0 max-w-[220px]">
                          <FileNameText
                            name={file.name}
                            className="font-medium text-fg-secondary"
                          />
                          <span className="block truncate text-[11px] text-fg-muted">{detail}</span>
                        </span>
                        {file.bytes !== undefined && (
                          <span className="shrink-0 text-fg-muted">{formatBytes(file.bytes)}</span>
                        )}
                        <button
                          type="button"
                          onClick={() => removePendingFileRef(idx)}
                          className="ml-0.5 w-4 h-4 rounded-full text-fg-muted hover:bg-hover-bg hover:text-fg-primary flex items-center justify-center leading-none"
                          aria-label={t('bottom.removeAttachment', { name: file.name })}
                          title={t('bottom.remove')}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
              {imageErr && <div className="text-xs text-warn">{imageErr}</div>}
              {modelRejectsImages && pendingImages.length > 0 && (
                <div className="text-xs text-warn">{t('bottom.imageInputUnsupported')}</div>
              )}
              {modelVideoSupport.rejects && pendingVideos.length > 0 && (
                <div className="text-xs text-warn">{t('bottom.videoInputUnsupported')}</div>
              )}
              {!modelVideoSupport.rejects && oversizedVideo && (
                <div className="text-xs text-warn">
                  {t('bottom.videoTooLarge', {
                    name: oversizedVideo.name,
                    size: formatBytes(oversizedVideo.bytes),
                    max: formatBytes(modelVideoSupport.maxVideoBytes),
                  })}
                </div>
              )}
            </div>
          )}

          <div className="relative">
            <ComposerEditor
              key={currentProjectPath ?? ''}
              ref={textareaRef}
              removeLabel={t('bottom.remove')}
              closeLabel={t('common.close')}
              copyLabel={t('composer.copyReference')}
              onCopyReference={(value) => {
                void navigator.clipboard.writeText(value).then(
                  () => pushToast(t('composer.referenceCopied'), 'success'),
                  () => pushToast(t('fileActions.copyFailed'), 'error'),
                );
              }}
              value={prompt}
              onChange={(value) => {
                skill.invalidate();
                setPrompt(value);
                maybePrewarmRepoIntel(value, currentProjectPath);
              }}
              onSelectionChange={setCaret}
              onKeyDown={(e) => {
                if (slashKeyHandlerRef.current) {
                  const consumed = slashKeyHandlerRef.current(e.nativeEvent);
                  if (consumed) {
                    return;
                  }
                }
                if (atPathKeyHandlerRef.current) {
                  const consumed = atPathKeyHandlerRef.current(e.nativeEvent);
                  if (consumed) {
                    return;
                  }
                }
                onKeyDown(e);
                requestAnimationFrame(() => {
                  const ta = textareaRef.current;
                  if (ta) setCaret(ta.selectionStart === ta.selectionEnd ? ta.selectionStart : -1);
                });
              }}
              onPaste={(e) => {
                if (composerReadOnly) {
                  e.preventDefault();
                  return;
                }
                const data = e.clipboardData;
                if (!data) return;
                const copiedFiles = Array.from(data.files);
                if (copiedFiles.some(isCopiedLocalNonImageFile)) {
                  e.preventDefault();
                  startAttachmentOperation(() => attachLocalFiles(copiedFiles, 'clipboard'));
                  return;
                }
                const images = clipboardImageFiles(data);
                if (images.length > 0) {
                  e.preventDefault();
                  startAttachmentOperation(() => attachImages(images, 'clipboard'));
                  return;
                }
                if (!shouldTryNativeClipboardImageFallback(data)) return;
                e.preventDefault();
                startAttachmentOperation(attachNativeClipboardImage);
              }}
              readOnly={composerReadOnly}
              placeholder={placeholderText}
            />
            {slashMode && activeSlash && (
              <SlashCommandPopover
                query={activeSlash.query}
                onPick={onSlashPick}
                registerKeyHandler={(h) => {
                  slashKeyHandlerRef.current = h;
                }}
              />
            )}
            {!slashMode && (
              <AtPathPopover
                text={prompt}
                caret={caret}
                projectRoot={currentProjectPath}
                onAccept={(replacement, tokenStart, tokenEnd) => {
                  // Folder candidates end with `/`; the slash stays on the wire so history knows.
                  const folder = replacement.endsWith('/');
                  const relative = folder ? replacement.slice(0, -1) : replacement;
                  textareaRef.current?.insertToken(tokenStart, tokenEnd, {
                    kind: folder ? 'folder' : 'file',
                    label: relative.split('/').at(-1) ?? relative,
                    detail: `${currentProjectPath}/${relative}`,
                    value: projectFileReference(
                      currentProjectPath ?? '',
                      replacement,
                      window.kodaxSpace?.platform ?? 'win32',
                    ),
                  });
                }}
                registerKeyHandler={(h) => {
                  atPathKeyHandlerRef.current = h;
                }}
              />
            )}
          </div>

          <div
            data-testid="composer-footer-toolbar"
            className={[
              'flex min-w-0 flex-wrap items-center gap-2 text-[11px]',
              currentSurface === 'partner' ? 'partner-composer-footer' : '',
            ].join(' ')}
          >
            <div
              className={[
                'flex min-w-0 flex-wrap items-center gap-2',
                currentSurface === 'partner' ? 'partner-composer-footer__primary' : '',
              ].join(' ')}
            >
              <div className="relative">
                <input
                  ref={fileInputRef}
                  data-testid="file-attachment-input"
                  type="file"
                  multiple
                  className="hidden"
                  tabIndex={-1}
                  onChange={(event) => {
                    const files = Array.from(event.currentTarget.files ?? []);
                    event.currentTarget.value = '';
                    startAttachmentOperation(() => attachLocalFiles(files, 'file-picker'));
                  }}
                />
                <button
                  type="button"
                  data-testid="composer-attach-menu-trigger"
                  onClick={() => setAttachOpen((v) => !v)}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-fg-muted hover:bg-hover-bg hover:text-fg-primary"
                  title={t('bottom.attachCommands')}
                  aria-label={t('bottom.openAttachMenu')}
                >
                  <Plus className="h-4 w-4" />
                </button>
                {currentSurface === 'partner' ? (
                  <PartnerAttachMenu
                    open={attachOpen}
                    onClose={() => setAttachOpen(false)}
                    onAddFiles={() => {
                      const input = fileInputRef.current;
                      if (!input) return;
                      input.value = '';
                      input.click();
                    }}
                    onAddFolder={() => startAttachmentOperation(attachFolder)}
                    onInsertText={(text, token) => {
                      if (token && textareaRef.current) {
                        const end = textareaRef.current.value.length;
                        textareaRef.current.insertToken(end, end, token);
                      } else setPrompt((p) => (p ? `${p} ${text}` : text));
                    }}
                    partnerConnectorContent={
                      <PartnerConnectorMenuContent
                        onClose={() => setAttachOpen(false)}
                        showHeading={false}
                      />
                    }
                    partnerExpertContent={
                      <PartnerExpertMenuContent onClose={() => setAttachOpen(false)} />
                    }
                  />
                ) : (
                  <AttachMenu
                    open={attachOpen}
                    onClose={() => setAttachOpen(false)}
                    onAddFiles={() => {
                      const input = fileInputRef.current;
                      if (!input) return;
                      input.value = '';
                      input.click();
                    }}
                    onAddFolder={() => startAttachmentOperation(attachFolder)}
                    onInsertText={(text, token) => {
                      if (token && textareaRef.current) {
                        const end = textareaRef.current.value.length;
                        textareaRef.current.insertToken(end, end, token);
                      } else setPrompt((p) => (p ? `${p} ${text}` : text));
                    }}
                  />
                )}
              </div>
              {currentSurface !== 'partner' && <AgentPicker insertAtCaret={insertAtCaret} />}
              <ModeSelector />
              <ExecutionFactsIndicator />
              {currentSurface === 'partner' && <PartnerWorkModeIndicator />}
              {currentSurface !== 'partner' && (
                <AgentModeSelector
                  ensureSession={ensureSession}
                  disabled={busy || isAttaching || workModeBusy}
                  onBusyChange={setWorkModeBusy}
                />
              )}
            </div>
            <div
              className={[
                'ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2',
                currentSurface === 'partner' ? 'partner-composer-footer__secondary' : '',
              ].join(' ')}
            >
              <ContextWindowIndicator
                compacting={
                  isCompacting || (compactingSlash && compactSessionId === currentSessionId)
                }
                attentionOnly={currentSurface === 'partner'}
              />
              <VoiceInputButton
                key={JSON.stringify([
                  currentSurface,
                  currentProjectPath,
                  currentSessionId,
                  voiceDraftEpoch,
                ])}
                disabled={busy || partnerExpertBusy}
                onText={(text) => {
                  const state = useAppStore.getState();
                  if (
                    voiceDraftEpochRef.current !== voiceDraftEpoch ||
                    state.currentSessionId !== currentSessionId ||
                    state.currentProjectPath !== currentProjectPath ||
                    useSurfaceStore.getState().currentSurface !== currentSurface
                  )
                    return;
                  setPrompt((value) =>
                    value ? `${value}${/\s$/.test(value) ? '' : ' '}${text}` : text,
                  );
                  focusComposerSoon();
                }}
              />
              <ModelEffortSelector />
              {sessionPendingStops
                .filter((request) => request.runId !== currentRuntimeStopRunId)
                .map((request) => (
                  <button
                    type="button"
                    className="text-xs text-danger underline"
                    key={request.requestId}
                    onClick={() =>
                      handleCancel(undefined, undefined, currentSessionId, request.requestId)
                    }
                  >
                    {t('bottom.retryPendingStop')}
                  </button>
                ))}
              {runControls.showStop && runtimeActiveRun && (
                <ComposerPauseResumeButton
                  sessionId={currentSessionId}
                  runId={runtimeActiveRun.runId}
                  waitingKind={runtimeActiveRun.waiting?.kind}
                />
              )}
              {runControls.showStop && (
                <button
                  key={`${currentSessionId ?? 'no-session'}:${
                    currentRuntimeStopRunId ??
                    activityGeneration ??
                    (runtimeStopIdentity.requiresExactRunId
                      ? 'runtime-unresolved'
                      : 'session-unanchored')
                  }`}
                  type="button"
                  onPointerDown={() => {
                    stopPointerRunIdRef.current = currentRuntimeStopRunId ?? null;
                    stopPointerGenerationRef.current = activityGeneration;
                    stopPointerSessionIdRef.current = currentSessionId;
                  }}
                  onPointerCancel={() => {
                    stopPointerRunIdRef.current = undefined;
                    stopPointerGenerationRef.current = undefined;
                    stopPointerSessionIdRef.current = undefined;
                  }}
                  onPointerLeave={() => {
                    stopPointerRunIdRef.current = undefined;
                    stopPointerGenerationRef.current = undefined;
                    stopPointerSessionIdRef.current = undefined;
                  }}
                  onBlur={() => {
                    stopPointerRunIdRef.current = undefined;
                    stopPointerGenerationRef.current = undefined;
                    stopPointerSessionIdRef.current = undefined;
                  }}
                  onClick={(event) => {
                    const keyboardActivation = event.detail === 0;
                    const pointerDownRunId = keyboardActivation
                      ? undefined
                      : stopPointerRunIdRef.current;
                    const pointerDownGeneration = keyboardActivation
                      ? undefined
                      : stopPointerGenerationRef.current;
                    const pointerDownSessionId = keyboardActivation
                      ? undefined
                      : stopPointerSessionIdRef.current;
                    stopPointerRunIdRef.current = undefined;
                    stopPointerGenerationRef.current = undefined;
                    stopPointerSessionIdRef.current = undefined;
                    handleCancel(pointerDownRunId, pointerDownGeneration, pointerDownSessionId);
                  }}
                  disabled={
                    !pendingStop &&
                    ((runtimeStopIdentity.requiresExactRunId &&
                      currentRuntimeStopRunId === undefined) ||
                      (!runtimeStopIdentity.requiresExactRunId && activityGeneration === undefined))
                  }
                  className="ml-1 w-8 h-8 rounded-lg bg-danger hover:brightness-110 text-white flex items-center justify-center shadow-sm transition-[filter]"
                  title={pendingStop ? t('bottom.retryPendingStop') : t('bottom.stopTitle')}
                  aria-label={
                    pendingStop ? t('bottom.retryPendingStop') : t('bottom.stopGeneration')
                  }
                >
                  <span aria-hidden className="block w-2.5 h-2.5 bg-white rounded-[2px]" />
                </button>
              )}
              {runControls.showSend && (
                <button
                  type="button"
                  onClick={() => submitDraft('interrupt')}
                  disabled={!canSend}
                  className={[
                    'composer-send ml-1 w-8 h-8 rounded-lg flex items-center justify-center disabled:cursor-not-allowed',
                    canSend ? 'btn-accent' : 'bg-surface-3 text-fg-muted',
                  ].join(' ')}
                  title={sendButtonTitle}
                  aria-label={t('bottom.sendMessage')}
                >
                  <ArrowUp className="w-4 h-4" strokeWidth={2.25} />
                </button>
              )}
            </div>
          </div>
          <span className="composer-focus-light" aria-hidden="true" />
        </div>
      </div>
    </div>
  );
}
