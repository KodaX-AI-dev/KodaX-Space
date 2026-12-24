import { ProductItemBody, useProductBodyPreview } from './ProductItemBody.js';
import { ThinkingText } from './ThinkingText.js';
import { QueuedInputRecovery } from './QueuedInputRecovery.js';
import { ProductToolOriginal } from './ProductToolOriginal.js';
import {
  isSdkMarkerNotice,
  LineageMarker,
  LocalNoticeMarkerView,
  SdkNoticeMarker,
} from './TimelineMarker.js';
// Bubble + ToolCallCard + SystemNotice 组件集合。
// 单文件聚合：每个组件 < 80 行，共享 ConversationMessage 类型，拆分反而提高复杂度。

import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  CornerDownRight,
  Film,
  GitFork,
  ImageOff,
  Maximize2,
  LayoutTemplate,
  MousePointer2,
  Undo2,
  UserRound,
  Wrench,
} from 'lucide-react';
import {
  isSessionAttachmentPreviewUrl,
  type SlashCommandMeta,
} from '@kodax-space/space-ipc-schema';
import type { ConversationMessage, VideoAttachmentRef } from '../conversationMessage.js';
import { isCancelledNotice, terminalNoticeTitle, terminalNoticeTitles } from '../sessionError.js';
import { useAppStore, type UserImageAttachment } from '../../../store/appStore.js';
import { Markdown } from './Markdown.js';
import { Caret } from '../../../components/Caret.js';
import { Collapse } from '../../../components/Collapse.js';
import { ScrollCapBox } from '../../../components/ScrollCapBox.js';
import { FileNameText } from '../../../components/FileNameText.js';
import { ViewportTooltip } from '../../../components/ViewportTooltip.js';
import { EASE_EXPO, usePrefersReducedMotion } from '../../../lib/motion.js';
import { openFileSmart, looksLikeFilePath } from '../../../lib/openPath.js';
import { recoverSessionFromSummary } from '../../../lib/recoverSession.js';
import { parseFileReferences, type ParsedFileReference } from '../../../lib/fileReferences.js';
import { useI18n } from '../../../i18n/I18nProvider.js';
import { slideElementsLabel } from '../../slides/slideLabels.js';
import type { DocReference } from '../../docs/docSelection.js';
import type { BoardReference } from '../../boards/boardSelection.js';
import type { SheetReference } from '../../sheets/sheetSelection.js';
import type { SlideReference } from '../../slides/slideSelection.js';
import type { MessageKey } from '../../../i18n/messages.js';
import { dispatchOpenFileViewer } from '../../artifact/transientArtifact.js';
import { commandReferenceLabel, inlineSlashReferences } from '../../../shell/skillSlash.js';
import { loadHistoryCommands, peekSlashCommands } from '../../../shell/SlashCommandPopover.js';
// OC-21: side-effect import 让内置 tool renderers (write/edit/multi_edit) 注册到 registry
import './toolRenderers.js';
import { DisclosurePart, RowDisclosureOwner, useRowDisclosure } from './rowDisclosure.js';
import { getToolInputRenderer, getToolResultRenderer } from './toolRegistry.js';
import { SaveToWikiButton } from '../../wiki/SaveToWikiButton.js';

// ---- P4c: tool result 收窄渲染 ----

const DIFF_MIDDLE_COLLAPSE_LINES = 16;
const DIFF_HEAD_TAIL_LINES = 8;
const NORMAL_MIDDLE_COLLAPSE_LINES = 32;
const NORMAL_HEAD_TAIL_LINES = 5;
/** 超过此行数：极端守门 — 只显示头 5 行 + N 行折叠，不做对称的尾巴避免拉爆视窗。*/
const EXTREME_LINE_THRESHOLD = 200;
const EXTREME_HEAD_LINES = 5;

function isDiffLike(text: string): boolean {
  // 启发式：unified diff 必含 "@@ " hunk 头，或 >40% 行以 +/- 起头（排除 ---/+++ 头部
  // 与 "- " 这种 markdown bullet / "  - " yaml 列表项 → 通常列表也是 dash-space，但
  // 真实 diff 的 -/+ 后多直接跟代码字符，少见空格）。0.4 比 0.3 抗"shell log 列表型输出"的
  // false-positive 更稳。
  if (text.includes('\n@@ ') || text.startsWith('@@ ')) return true;
  const lines = text.split('\n');
  if (lines.length < 4) return false;
  let diffLines = 0;
  for (const l of lines) {
    if (l.startsWith('+++') || l.startsWith('---')) continue;
    // "+ " / "- " 前缀通常是 markdown / shell log，不视为 diff
    if (l.startsWith('+ ') || l.startsWith('- ')) continue;
    if (l.startsWith('+') || l.startsWith('-')) diffLines++;
  }
  return diffLines / lines.length > 0.4;
}

interface CollapseResult {
  body: string;
  collapsed: boolean;
  /** 极端守门触发；renderer 可考虑禁用 "show full" 钮 */
  extreme: boolean;
  totalLines: number;
}

function collapseLargeText(text: string, t: Translate): CollapseResult {
  const lines = text.split('\n');
  const total = lines.length;
  const isDiff = isDiffLike(text);
  const threshold = isDiff ? DIFF_MIDDLE_COLLAPSE_LINES : NORMAL_MIDDLE_COLLAPSE_LINES;
  if (total <= threshold) {
    return { body: text, collapsed: false, extreme: false, totalLines: total };
  }
  if (total > EXTREME_LINE_THRESHOLD) {
    const head = lines.slice(0, EXTREME_HEAD_LINES).join('\n');
    const omitted = total - EXTREME_HEAD_LINES;
    return {
      body: `${head}\n${t('message.moreLinesExtremelyLarge', { count: omitted })}`,
      collapsed: true,
      extreme: true,
      totalLines: total,
    };
  }
  const headN = isDiff ? DIFF_HEAD_TAIL_LINES : NORMAL_HEAD_TAIL_LINES;
  const tailN = headN;
  const head = lines.slice(0, headN).join('\n');
  const tail = lines.slice(-tailN).join('\n');
  const omitted = total - headN - tailN;
  return {
    body: `${head}\n…(${omitted} lines collapsed)…\n${tail}`,
    collapsed: true,
    extreme: false,
    totalLines: total,
  };
}

// ---- Message footer (copy + relative time) ----
//
// 替代之前的 "✓ complete" 横条——视觉更轻，对每个 user/assistant message 都挂一个
// 尾巴：[复制 icon] + "Xd ago"。鼠标在整条消息（带 group/message 的外层）任意位置或
// 键盘聚焦时才显示，最新一条回复常显（pinned）。
interface TurnFooterActions {
  readonly savedTurn?: boolean;
  readonly onFork?: () => void;
  readonly onRewind?: () => void;
  readonly rewindDisabled?: boolean;
}

function MessageFooter({
  text,
  sentAt,
  turnActions,
  showSaveToWiki = false,
  messageId,
  inline = false,
  pinned = false,
}: {
  text: string;
  sentAt?: number;
  turnActions?: TurnFooterActions;
  /** F154 Q8: show explicit user-triggered "Save to KB" action on assistant replies. */
  showSaveToWiki?: boolean;
  messageId?: string;
  /** Sits at the end of a one-line notice row and only shows on hover / keyboard focus. */
  inline?: boolean;
  /** Stays visible without hover; otherwise it shows while the enclosing `group/message` is hovered. */
  pinned?: boolean;
}): JSX.Element {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const preview = useProductBodyPreview();

  async function copyToClipboard(): Promise<void> {
    try {
      const fullText = preview ? await preview.read() : text;
      if (fullText === undefined) return;
      await navigator.clipboard.writeText(fullText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // 极少数情况 clipboard API 不可用——静默失败，不打扰用户
    }
  }

  const timeStr = sentAt !== undefined ? formatRelativeTime(sentAt, t) : null;
  const forkLabel = t(turnActions?.savedTurn ? 'session.turnForkHere' : 'message.forkFromHere');
  const rewindLabel = t(turnActions?.savedTurn ? 'session.turnRewindHere' : 'message.rewindToHere');

  // 只放图标，名称由 tooltip 给出：hover 不改变任何按钮的宽度，指针下的目标不会移动。
  // 每个目标固定 24×24（WCAG 2.2 最小目标尺寸），相邻按钮只隔 2px，不重叠也几乎没有空隙；
  // hover 底色把可点范围画出来。tooltip 不接收指针，不会挡住相邻按钮。
  const actionButtonClass =
    'inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-surface-3 hover:text-fg-primary';
  const rewindName = turnActions?.rewindDisabled ? t('message.alreadyAtTurn') : rewindLabel;
  const copyName = copied ? t('message.copied') : t('message.copyMessage');

  return (
    <div
      className={`conversation-message-footer flex min-h-6 items-center gap-2 text-xs leading-none ${
        inline
          ? 'shrink-0 opacity-0 transition-opacity group-hover/notice:opacity-100 focus-within:opacity-100'
          : pinned
            ? 'mt-1.5'
            : 'mt-1.5 opacity-0 transition-opacity group-hover/message:opacity-100 focus-within:opacity-100'
      }`}
    >
      <div className={`flex items-center gap-0.5 ${inline ? '' : '-ml-1.5'}`}>
        <ViewportTooltip content={copyName} className="inline-flex">
          <button
            type="button"
            disabled={preview !== undefined && !preview.copyable}
            onClick={() => void copyToClipboard()}
            className={actionButtonClass}
            aria-label={copyName}
          >
            {/* The icon swap removes the node under the pointer, and the browser then never sends
                the button's mouseleave; keeping the pointer on the button lets the tooltip close. */}
            {copied ? (
              <Check
                className="copy-pulse w-3 h-3 text-ok"
                strokeWidth={2.5}
                pointerEvents="none"
                aria-hidden
              />
            ) : (
              <Copy className="w-3 h-3" strokeWidth={2} pointerEvents="none" aria-hidden />
            )}
          </button>
        </ViewportTooltip>
        {showSaveToWiki && (
          <SaveToWikiButton
            text={text}
            messageId={messageId}
            className={actionButtonClass}
          />
        )}
        {turnActions && (
          <>
            <ViewportTooltip content={forkLabel} className="inline-flex">
              <button
                type="button"
                onClick={turnActions.onFork}
                className={actionButtonClass}
                aria-label={forkLabel}
              >
                <GitFork className="w-3 h-3" strokeWidth={2} aria-hidden />
              </button>
            </ViewportTooltip>
            <ViewportTooltip content={rewindName} className="inline-flex">
              <button
                type="button"
                onClick={turnActions.rewindDisabled ? undefined : turnActions.onRewind}
                disabled={turnActions.rewindDisabled}
                className={`${actionButtonClass} disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-fg-muted`}
                aria-label={rewindName}
              >
                <Undo2 className="w-3 h-3" strokeWidth={2} aria-hidden />
              </button>
            </ViewportTooltip>
          </>
        )}
      </div>
      {timeStr && (
        <span className="text-fg-muted leading-none" title={new Date(sentAt!).toLocaleString()}>
          {timeStr}
        </span>
      )}
    </div>
  );
}

/**
 * 相对时间格式：~now / 5m ago / 2h ago / 3d ago / 2w ago / 4mo ago / 1y ago
 * 跟 Claude Desktop 同款"短英文"风格，避免本地化里中英混杂。
 */
type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

function formatRelativeTime(ts: number, t: Translate): string {
  const diff = Date.now() - ts;
  if (diff < 0) return t('message.justNow');
  const s = Math.floor(diff / 1000);
  if (s < 30) return t('message.justNow');
  if (s < 60) return t('message.secondsAgo', { count: s });
  const m = Math.floor(s / 60);
  if (m < 60) return t('message.minutesAgo', { count: m });
  const h = Math.floor(m / 60);
  if (h < 24) return t('message.hoursAgo', { count: h });
  const d = Math.floor(h / 24);
  if (d < 7) return t('message.daysAgo', { count: d });
  const w = Math.floor(d / 7);
  if (w < 5) return t('message.weeksAgo', { count: w });
  const mo = Math.floor(d / 30);
  if (mo < 12) return t('message.monthsAgo', { count: mo });
  const y = Math.floor(d / 365);
  return t('message.yearsAgo', { count: y });
}

/** A long name truncates its stem, never the extension that tells what kind of file it is. */
function FileReferenceLink({ file }: { file: ParsedFileReference }): JSX.Element {
  const { t } = useI18n();
  const dot = file.label.lastIndexOf('.');
  const extensionAt = dot > 0 && file.label.length - dot <= 10 ? dot : file.label.length;
  return (
    <button
      type="button"
      onClick={() => void openFileSmart(file.path)}
      // The button sheen draws on ::before, which is where the token icon lives.
      className="composer-token conversation-reference conversation-file-reference no-button-sheen !cursor-pointer"
      data-composer-token="file"
      title={file.path}
      aria-label={t('message.openFile', { label: file.label })}
    >
      <span className="conversation-reference-stem">{file.label.slice(0, extensionAt)}</span>
      {extensionAt < file.label.length && (
        <span className="conversation-reference-ext">{file.label.slice(extensionAt)}</span>
      )}
    </button>
  );
}

/** The command catalog tells a leading `/name` skill from a command; null until it has loaded. */
function useSlashCommands(): readonly SlashCommandMeta[] | null {
  const root = useAppStore((s) => s.currentProjectPath);
  const [history, setHistory] = useState(() => ({ root, commands: peekSlashCommands(root) }));
  const commands = history.root === root ? history.commands : peekSlashCommands(root);
  useEffect(() => {
    if (commands) return;
    let live = true;
    loadHistoryCommands(root).then(
      (loaded) => {
        if (live && window.kodaxSpace) setHistory({ root, commands: loaded });
      },
      (error: unknown) => console.error('[slash.discover] history reference kind failed', error),
    );
    return () => {
      live = false;
    };
  }, [commands, root]);
  return commands;
}


/** Shows only the label like a composer token, while the DOM keeps the sent text verbatim. */
function WireReference({ value, label }: { value: string; label: string }): JSX.Element {
  const at = value.lastIndexOf(label);
  if (at < 0) return <>{label}</>;
  const after = at + label.length;
  return (
    <>
      {at > 0 && <span className="composer-token-wire">{value.slice(0, at)}</span>}
      {label}
      {after < value.length && <span className="composer-token-wire">{value.slice(after)}</span>}
    </>
  );
}

/** Read-only wire references shown like composer tokens; no editor or prompt expansion. */
function InlineTextReferences({ text, leading }: { text: string; leading: boolean }): JSX.Element {
  const commands = useSlashCommands();
  const refs: { start: number; value: string; kind: 'skill' | 'command' | 'file' | 'folder' }[] =
    inlineSlashReferences(text, commands).filter(
      (ref) => leading || ref.value.toLowerCase().startsWith('/skill:'),
    );
  for (const match of text.matchAll(/(^|\s)(@[^\s<>()[\]"'\x60,;!?，。；！？]+)/g)) {
    const value = match[2]!;
    refs.push({
      start: match.index + match[1]!.length,
      value,
      kind: value.endsWith('/') ? 'folder' : 'file',
    });
  }
  const nodes: React.ReactNode[] = [];
  let end = 0;
  for (const { start, value, kind } of refs.sort((a, b) => a.start - b.start)) {
    nodes.push(text.slice(end, start));
    nodes.push(
      <span
        key={start}
        className="composer-token conversation-reference"
        data-composer-token={kind}
        title={value}
      >
        <WireReference
          value={value}
          label={
            value.startsWith('@')
              ? value.slice(1).split('/').filter(Boolean).at(-1) || value
              : commandReferenceLabel(value)
          }
        />
      </span>,
    );
    end = start + value.length;
  }
  nodes.push(text.slice(end));
  return <>{nodes}</>;
}

function UserMessageContent({ content }: { content: string }): JSX.Element {
  const platform =
    typeof window === 'undefined' ? 'win32' : (window.kodaxSpace?.platform ?? 'win32');
  const parts = useMemo(() => parseFileReferences(content, platform), [content, platform]);
  return (
    <>
      {parts.map((part, idx) =>
        part.kind === 'file' ? (
          <FileReferenceLink key={`${part.href}:${idx}`} file={part} />
        ) : part.text.length > 0 ? (
          <InlineTextReferences key={`text:${idx}`} text={part.text} leading={idx === 0} />
        ) : null,
      )}
    </>
  );
}

// ---- User Bubble ----

const USER_QUERY_PREVIEW_LINES = 4;
const QUERY_REVEAL_MARGIN_PX = 8;

function CollapsibleUserMessageContent({ content }: { content: string }): JSX.Element {
  const { t } = useI18n();
  const contentId = useId();
  const contentRef = useRef<HTMLDivElement>(null);
  const measuredContentRef = useRef<HTMLDivElement>(null);
  const [expandedChoice, setExpanded] = useRowDisclosure(DisclosurePart.userQuery, false);
  const [layout, setLayout] = useState({
    fullHeight: 0,
    previewHeight: 0,
    collapsible: false,
  });

  useLayoutEffect(() => {
    const element = measuredContentRef.current;
    if (!element) return;

    const measure = (): void => {
      const style = getComputedStyle(element);
      const parsedLineHeight = Number.parseFloat(style.lineHeight);
      const parsedFontSize = Number.parseFloat(style.fontSize);
      const lineHeight = Number.isFinite(parsedLineHeight)
        ? parsedLineHeight
        : (Number.isFinite(parsedFontSize) ? parsedFontSize : 13) * 1.6;
      const previewHeight = Math.ceil(lineHeight * USER_QUERY_PREVIEW_LINES);
      const fullHeight = Math.ceil(element.scrollHeight);
      const collapsible = fullHeight > previewHeight + 1;

      setLayout((current) =>
        current.fullHeight === fullHeight &&
        current.previewHeight === previewHeight &&
        current.collapsible === collapsible
          ? current
          : { fullHeight, previewHeight, collapsible },
      );
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [content]);

  const expanded = layout.collapsible && expandedChoice;
  const maxHeight = layout.collapsible
    ? expanded
      ? layout.fullHeight
      : layout.previewHeight
    : undefined;
  const toggleLabel = t(expanded ? 'message.collapseQuery' : 'message.expandQuery');
  const toggle = (atEnd: boolean): JSX.Element => (
    <button
      type="button"
      data-testid={atEnd ? 'user-query-collapse-end' : 'user-query-toggle'}
      onClick={() => {
        // Collapsing from the end would leave the reader below a now-short query; bring its
        // start back. Its top does not move while the content shrinks, so measure now.
        if (expanded) revealQueryStart(contentRef.current);
        setExpanded((current) => !current);
      }}
      aria-controls={contentId}
      aria-expanded={expanded}
      aria-label={toggleLabel}
      className="ml-auto my-1 inline-flex h-5 items-center gap-0.5 rounded-md px-1.5 text-[11px] font-medium text-info/75 transition-colors hover:bg-info/10 hover:text-info focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-info/55"
    >
      {toggleLabel}
      {expanded ? (
        <ChevronUp className="h-3 w-3" strokeWidth={1.8} aria-hidden />
      ) : (
        <ChevronDown className="h-3 w-3" strokeWidth={1.8} aria-hidden />
      )}
    </button>
  );

  return (
    <>
      {layout.collapsible && expanded && toggle(false)}
      <div
        ref={contentRef}
        id={contentId}
        data-testid="user-query-content"
        data-preview-lines={USER_QUERY_PREVIEW_LINES}
        className="min-w-0 overflow-hidden transition-[max-height] duration-200 ease-out motion-reduce:transition-none"
        style={maxHeight === undefined ? undefined : { maxHeight: `${maxHeight}px` }}
      >
        <div ref={measuredContentRef} className="min-w-0 leading-[1.6]">
          <UserMessageContent content={content} />
        </div>
      </div>
      {layout.collapsible && toggle(expanded)}
    </>
  );
}

/** Scrolls the transcript up so the query's bubble starts in view, if it starts above it. */
function revealQueryStart(content: HTMLElement | null): void {
  const bubble = content?.closest<HTMLElement>('[data-testid="user-message-bubble"]') ?? content;
  const scroller = content?.closest<HTMLElement>('[data-testid="conversation-scroll-container"]');
  if (!bubble || !scroller) return;
  const above = scroller.getBoundingClientRect().top - bubble.getBoundingClientRect().top;
  if (above > 0) scroller.scrollTop -= above + QUERY_REVEAL_MARGIN_PX;
}

function isSafeUserImageUrl(url: string): boolean {
  return /^data:image\/(?:png|jpeg|webp);base64,/i.test(url) || isSessionAttachmentPreviewUrl(url);
}

function UserImageAttachments({
  attachments,
}: {
  attachments: readonly UserImageAttachment[];
}): JSX.Element {
  const [failedIds, setFailedIds] = useState<ReadonlySet<string>>(new Set());
  const currentSessionId = useAppStore((state) => state.currentSessionId);
  const currentProjectPath = useAppStore((state) => state.currentProjectPath);

  return (
    <div
      className="flex max-w-full flex-wrap gap-2"
      data-testid="user-image-attachments"
      aria-label="Image attachments"
    >
      {attachments.map((attachment, index) => {
        const label = attachment.label ?? `Image ${index + 1}`;
        const available =
          attachment.status === 'available' &&
          isSafeUserImageUrl(attachment.thumbnailUrl) &&
          isSafeUserImageUrl(attachment.previewUrl) &&
          !failedIds.has(attachment.id);

        if (!available) {
          return (
            <div
              key={attachment.id}
              className="flex h-24 w-32 items-center justify-center gap-1.5 rounded-lg border border-info/25 bg-surface-2/60 px-2 text-center text-[10px] text-fg-muted"
              data-testid="user-image-unavailable"
              title={`${label} unavailable`}
            >
              <ImageOff className="h-4 w-4 shrink-0" aria-hidden />
              <span className="truncate">{label}</span>
            </div>
          );
        }

        return (
          <button
            key={attachment.id}
            type="button"
            className="group/image relative h-24 w-32 overflow-hidden rounded-lg border border-info/30 bg-surface-2/60 text-left outline-none transition-colors hover:border-info/70 focus-visible:ring-2 focus-visible:ring-info/60"
            data-testid="user-image-thumbnail"
            title={`Open ${label}`}
            aria-label={`Open ${label}`}
            onClick={() =>
              dispatchOpenFileViewer({
                id: `session-attachment:${attachment.id}`,
                kind: 'image',
                title: label,
                source: 'session-attachment-preview',
                content: attachment.previewUrl,
                ...(currentProjectPath ? { projectRoot: currentProjectPath } : {}),
                ...(currentSessionId ? { sessionId: currentSessionId } : {}),
              })
            }
          >
            <img
              src={attachment.thumbnailUrl}
              alt={label}
              loading="lazy"
              decoding="async"
              className="h-full w-full object-cover"
              onError={() =>
                setFailedIds((current) => {
                  const next = new Set(current);
                  next.add(attachment.id);
                  return next;
                })
              }
            />
            <span className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-1 bg-black/55 px-1.5 py-1 text-[10px] text-white opacity-0 transition-opacity group-hover/image:opacity-100 group-focus-visible/image:opacity-100">
              <span className="truncate">{label}</span>
              <Maximize2 className="h-3 w-3 shrink-0" aria-hidden />
            </span>
          </button>
        );
      })}
    </div>
  );
}

function UserVideoAttachments({
  videos,
}: {
  videos: readonly VideoAttachmentRef[];
}): JSX.Element {
  const { t } = useI18n();
  const currentProjectPath = useAppStore((state) => state.currentProjectPath);

  return (
    <div
      className="flex max-w-full flex-wrap gap-1.5"
      data-testid="user-video-attachments"
      aria-label={t('bottom.videoAttachmentsAria')}
    >
      {videos.map((video, index) => {
        const name = video.path.split(/[\\/]/).at(-1) || `Video ${index + 1}`;
        return (
          <button
            key={`${video.path}:${index}`}
            type="button"
            onClick={() => void openFileSmart(video.path, { projectRoot: currentProjectPath })}
            className="inline-flex max-w-[260px] items-center gap-1.5 rounded-lg border border-info/25 bg-surface-2/75 px-2 py-1 text-xs text-fg-secondary transition-colors hover:border-info/50 hover:bg-hover-bg hover:text-fg-primary"
            title={video.path}
          >
            <Film className="h-3.5 w-3.5 shrink-0 text-info" aria-hidden />
            <FileNameText name={name} className="truncate font-medium" />
          </button>
        );
      })}
    </div>
  );
}

export function UserBubble({
  content,
  about,
  template,
  attachments = [],
  videoAttachments = [],
  sentAt,
  turnActions,
}: {
  content: string;
  about?: SlideReference | DocReference | SheetReference | BoardReference;
  template?: string;
  attachments?: readonly UserImageAttachment[];
  videoAttachments?: readonly VideoAttachmentRef[];
  turnActions?: TurnFooterActions;
  sentAt?: number;
}): JSX.Element {
  const { t } = useI18n();
  const trimmed = content.trim();
  const visibleContent =
    (attachments.length > 0 && trimmed === '(image)') ||
    (videoAttachments.length > 0 && trimmed === '(video)')
      ? ''
      : content;
  const senderLabel = t('message.userQueryLabel');
  // Chat-style query: left-aligned bubble in the reply's reading column, no label row. The
  // sender avatar sits on the transcript rail beside the first line. The footer shows while
  // the pointer is anywhere on the query, like every other message.
  return (
    <div
      className="group/message relative flex flex-col items-start pt-3"
      data-testid="user-message-bubble"
    >
      <span
        data-testid="user-query-label"
        title={senderLabel}
        className="conversation-timeline-decoration rail-node rail-node--user top-6"
      >
        <UserRound className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
        <span className="sr-only">{senderLabel}</span>
      </span>
      <div className="conversation-user-content min-w-0 max-w-[min(44rem,85%)] overflow-hidden rounded-2xl rounded-tl-md px-4 py-2.5 whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-fg-primary">
        {about && (
          <div className="mb-1 flex items-center gap-1 text-xs text-fg-muted">
            <MousePointer2 className="h-3 w-3 shrink-0" aria-hidden />
            {'cells' in about ? (
              <span className="max-w-[320px] truncate">
                {t('sheets.about', { cells: about.cells })}
              </span>
            ) : 'ids' in about ? (
              <span className="max-w-[320px] truncate">
                {about.words
                  ? t('boards.about', { words: about.words })
                  : t('boards.aboutCount', { count: about.ids.length })}
              </span>
            ) : 'words' in about ? (
              <span className="max-w-[320px] truncate">
                {t('docs.about', { words: about.words ? `“${about.words}”` : t('docs.thing') })}
              </span>
            ) : (
              t('slides.about', {
                page: about.pageNumber,
                element: slideElementsLabel(t, about.elementIds),
              })
            )}
          </div>
        )}
        {template && (
          <div className="mb-1 flex items-center gap-1 text-xs text-fg-muted">
            <LayoutTemplate className="h-3 w-3 shrink-0" aria-hidden />
            {t('templates.using', { name: template })}
          </div>
        )}
        {visibleContent.length > 0 && <CollapsibleUserMessageContent content={visibleContent} />}
        {attachments.length > 0 && (
          <div className={visibleContent.length > 0 ? 'mt-2' : undefined}>
            <UserImageAttachments attachments={attachments} />
          </div>
        )}
        {videoAttachments.length > 0 && (
          <div className={visibleContent.length > 0 || attachments.length > 0 ? 'mt-2' : undefined}>
            <UserVideoAttachments videos={videoAttachments} />
          </div>
        )}
      </div>
      <MessageFooter text={visibleContent} sentAt={sentAt} turnActions={turnActions} />
    </div>
  );
}

export function LocalNoticeBubble({
  content,
  sentAt,
  variant,
  marker,
}: Extract<ConversationMessage, { kind: 'local_notice' }>): JSX.Element {
  const { t } = useI18n();
  if (marker) return <LocalNoticeMarkerView marker={marker} />;
  if (variant === 'echo') {
    // A command receipt: a compact chip in the composer's token style, not a log box.
    return (
      <div
        className="group/notice flex items-center gap-2"
        data-testid="local-notice-bubble"
        data-notice-variant="echo"
      >
        <span className="inline-flex max-w-[88%] items-center rounded-lg border border-border-default bg-surface-2 px-2.5 py-1 text-xs text-fg-secondary shadow-sm">
          <span className="sr-only">{t('session.localNoticeSlashLabel')}</span>
          <span className="min-w-0 whitespace-pre-wrap break-words">
            <UserMessageContent content={content} />
          </span>
        </span>
        <MessageFooter text={content} sentAt={sentAt} inline />
      </div>
    );
  }
  return (
    <div
      className="group/message flex flex-col items-start"
      data-testid="local-notice-bubble"
      data-notice-variant="output"
    >
      <div className="max-w-[88%] overflow-hidden rounded-lg border border-border-default bg-surface-2/60 text-xs">
        <div className="flex items-center gap-1.5 border-b border-border-default/60 px-3 py-1 text-[11px] text-fg-muted">
          <CornerDownRight className="h-3 w-3" aria-hidden />
          {t('session.localNoticeOutputLabel')}
        </div>
        <div className="px-3 py-2 font-mono leading-relaxed whitespace-pre-wrap break-words text-fg-secondary">
          {content}
        </div>
      </div>
      <MessageFooter text={content} sentAt={sentAt} />
    </div>
  );
}

// ---- Assistant Bubble (markdown + 可选 thinking) ----

export function QueuedUserBubble({
  id,
  queueId,
  recovery,
  admissionError,
  content,
  attachments = [],
  queueMode,
  status,
  withdrawn,
  sentAt,
}: Extract<ConversationMessage, { kind: 'queued_user' }>): JSX.Element {
  const { t } = useI18n();
  const failed = status === 'failed';
  const label = withdrawn
    ? t('message.queue.withdrawn')
    : failed
      ? t('message.queue.failed')
      : queueMode === 'after-turn'
        ? t('message.queue.afterTurn')
        : t('message.queue.interrupt');
  const detail = withdrawn
    ? t('message.queue.withdrawnDetail')
    : admissionError
      ? t('message.queue.bindingBlocked')
      : failed
        ? t('message.queue.failedDetail')
        : status === 'pending-ack'
          ? t('message.queue.sending')
          : queueMode === 'after-turn'
            ? t('message.queue.waitingTurn')
            : t('message.queue.waitingSafePoint');
  const visibleContent = attachments.length > 0 && content.trim() === '(image)' ? '' : content;
  return (
    <div
      className="group/message flex flex-col items-start"
      data-testid="queued-user-message-bubble"
      data-status={status}
    >
      <div
        className={[
          'inline-block min-w-0 max-w-[min(80%,100%)] overflow-hidden rounded-2xl px-3 py-2 text-[13px] whitespace-pre-wrap break-words [overflow-wrap:anywhere] border border-dashed',
          failed
            ? 'bg-danger/10 border-danger/55 text-fg-secondary'
            : 'bg-warn/10 border-warn/45 text-fg-secondary',
        ].join(' ')}
      >
        <div
          className={[
            'mb-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] font-mono',
            failed ? 'text-danger' : 'text-warn',
          ].join(' ')}
        >
          <span className="uppercase tracking-[0.12em]">{label}</span>
          <span className="text-fg-muted normal-case">{detail}</span>
        </div>
        {visibleContent.length > 0 && (
          <div className="min-w-0">
            <UserMessageContent content={visibleContent} />
          </div>
        )}
        {attachments.length > 0 && (
          <div className={visibleContent.length > 0 ? 'mt-2' : undefined}>
            <UserImageAttachments attachments={attachments} />
          </div>
        )}
        {admissionError && <div className="mt-2 text-xs text-danger">{admissionError.code}</div>}
        {queueId && status === 'queued' && (
          <QueuedInputRecovery localId={id} inputId={queueId} recovery={recovery} />
        )}
      </div>
      <MessageFooter text={visibleContent} sentAt={sentAt} />
    </div>
  );
}

export function AssistantBubble({
  text,
  thinking,
  thinkingEndedAt,
  sentAt,
  completed,
  savedActions,
  messageId,
  latest = false,
}: {
  text: string;
  thinking?: string;
  thinkingEndedAt?: number;
  sentAt?: number;
  completed?: boolean;
  savedActions?: TurnFooterActions;
  messageId?: string;
  /** The newest reply in the conversation keeps its actions visible without hover. */
  latest?: boolean;
}): JSX.Element {
  const { t } = useI18n();
  const [showThinking, setShowThinking] = useRowDisclosure(DisclosurePart.assistantThinking, false);
  const thinkingDurationMs =
    thinkingEndedAt !== undefined && sentAt !== undefined && thinkingEndedAt > sentAt
      ? thinkingEndedAt - sentAt
      : undefined;
  const thinkingTokenLabel =
    thinkingDurationMs !== undefined
      ? `${t('transcript.view.thinking')} · ${(thinkingDurationMs / 1000).toFixed(1)}s`
      : t('transcript.view.thinking');
  // 「对话即文档」—— assistant 不包 bubble，直接 markdown 进入文档流。
  // thinking 改成一行折叠摘要 (▸ Thinking)，跟外层 ToolCluster header 视觉一致。
  return (
    <div className="conversation-assistant group/message">
      {thinking !== undefined && (
        <button
          type="button"
          onClick={() => setShowThinking((v) => !v)}
          className={[
            'mb-1.5 inline-flex max-w-full items-center gap-1.5 rounded-md border px-2 py-1',
            'border-border-default/70 bg-surface-2/45 font-mono text-[11px] text-fg-muted',
            'transition-colors hover:border-thinking/35 hover:bg-hover-bg hover:text-fg-primary',
            'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-strong',
          ].join(' ')}
          aria-expanded={showThinking}
        >
          <Caret open={showThinking} />
          <span className="rounded border border-thinking/20 bg-thinking/10 px-1.5 py-0.5 text-thinking/90">
            {thinkingTokenLabel}
          </span>
        </button>
      )}
      {thinking !== undefined && (
        <Collapse open={showThinking} lazyMount>
          <ScrollCapBox
            onCollapse={() => setShowThinking(false)}
            followTail={completed === false}
            labels={{
              collapse: t('message.collapse'),
              expandAll: t('message.expandAll'),
              restoreCap: t('message.restoreCap'),
            }}
            className={[
              'mb-2 ml-3 pl-2 border-l text-xs whitespace-pre-wrap',
              'dark:border-thinking/60 dark:text-thinking/80',
              'border-thinking/50 text-thinking/90',
            ].join(' ')}
          >
            <ThinkingText text={thinking} />
          </ScrollCapBox>
        </Collapse>
      )}
      <div className="leading-relaxed text-fg-primary">
        {text.length > 0 ? (
          <Markdown content={text} />
        ) : (
          <span className="dark:text-fg-faint text-fg-muted italic">…</span>
        )}
      </div>
      {text.length > 0 && (
        <MessageFooter
          text={text}
          sentAt={sentAt}
          turnActions={savedActions}
          showSaveToWiki={completed !== false}
          messageId={messageId}
          pinned={latest}
        />
      )}
    </div>
  );
}

// ---- Tool Call Card ----

// Keep tool bodies neutral. The status badge carries completion color; active work adds a quiet border.
const TOOL_STATUS_COLOR: Record<'running' | 'done', string> = {
  running: 'border-warn/30 bg-surface-2/45',
  done: 'border-border-default/70 bg-surface-2/45',
};

// v0.1.9 fix: 文件修改类工具默认展开 — 用户期望对话流里直接看到 diff 摘要 (path + ±N),
// 不用再点一次卡片才看到。其它工具 (bash / grep / read 等) 保持默认折叠避免噪音。
// ToolDiffView 自己还有第二层折叠 — Monaco 大块 viewer 仍点开才加载,不影响性能。
const FILE_MUTATION_TOOLS_DEFAULT_EXPANDED: ReadonlySet<string> = new Set([
  'write',
  'edit',
  'multi_edit',
  'str_replace',
  'insert_after_anchor',
  // F059c: 产物卡片要在对话里直接可见可点，默认展开（input 已紧凑、不 dump content）。
  'create_artifact',
  'write_partner_deliverable',
  'write_partner_workspace_file',
  'run_partner_helper',
]);

type ToolCallCardProps = Extract<ConversationMessage, { kind: 'tool_call' }> & { reveal?: boolean };

/** Scopes the card's own disclosures (and its nested diffs) to the tool identity. */
export function ToolCallCard(props: ToolCallCardProps): JSX.Element {
  return (
    <RowDisclosureOwner id={props.id}>
      <ToolCallCardBody {...props} />
    </RowDisclosureOwner>
  );
}

function ToolCallCardBody({
  id,
  reveal = false,
  productItem,
  toolName,
  attachments,
  videoAttachments,
  input,
  result,
  progress,
  status,
  failed,
}: ToolCallCardProps): JSX.Element {
  const { t } = useI18n();
  const [manualExpanded, setManualExpanded] = useRowDisclosure(DisclosurePart.toolDetails, () =>
    FILE_MUTATION_TOOLS_DEFAULT_EXPANDED.has(toolName),
  );
  const [revealedExpanded, setRevealedExpanded] = useState(true);
  const expanded = reveal ? revealedExpanded : manualExpanded;
  const [showFullResult, setShowFullResult] = useRowDisclosure('tool-full-result', false);
  useEffect(() => {
    if (reveal) setRevealedExpanded(true);
  }, [reveal]);
  // F068: 运行→完成瞬间触发 WAAPI 一次性高光闪（比 CSS class 更适合一次性效果，无需 cleanup）
  const prevStatusRef = useRef(status);
  const cardRef = useRef<HTMLDivElement>(null);
  // 门控：与 CSS 一致——极简档 (q-minimal) 或 prefers-reduced-motion 下跳过 WAAPI 动画（瞬切）。
  // WAAPI 绕过 CSS 门控，必须在 JS 侧显式判断，否则极简档/减弱动效用户仍会看到一次高光闪。
  const prefersReducedMotion = usePrefersReducedMotion();
  useEffect(() => {
    if (prevStatusRef.current === 'running' && status === 'done' && cardRef.current) {
      const isMinimal =
        typeof document !== 'undefined' && document.documentElement.classList.contains('q-minimal');
      if (!prefersReducedMotion && !isMinimal) {
        cardRef.current.animate(
          [
            { boxShadow: '0 0 0 0 rgb(var(--ok) / 0.5)' },
            { boxShadow: '0 0 0 8px rgb(var(--ok) / 0)' },
          ],
          { duration: 600, easing: EASE_EXPO },
        );
      }
    }
    prevStatusRef.current = status;
  }, [status, prefersReducedMotion]);
  // showFullInput / inputPretty / inputCollapse 状态已搬进 ToolEditInputView —
  // OC-21 之后 raw-JSON fallback 由那边统一处理
  const colorClass =
    TOOL_STATUS_COLOR[status === 'interrupted' ? 'running' : status] ??
    'border-border-strong bg-surface-2/50';
  const argSummary = summarizeInput(input);

  // P4c: result 走行级折叠（diff middle-collapse / 极端守门）
  const resultCollapse = useMemo<CollapseResult | null>(() => {
    if (result === undefined) return null;
    return collapseLargeText(result, t);
  }, [result, t]);

  return (
    <div
      ref={cardRef}
      data-testid="tool-call-card"
      data-source-item={id}
      tabIndex={-1}
      className={`conversation-tool-card tool-card-anim rounded-xl border ${colorClass} text-sm`}
    >
      {attachments?.length ? <UserImageAttachments attachments={attachments} /> : null}
      {videoAttachments?.length ? <UserVideoAttachments videos={videoAttachments} /> : null}
      {/* 2026-06-18: header 拆成「折叠 toggle」+「文件路径打开」两个**并列** button（不再把可点
          span 嵌进 button —— 嵌套 interactive 在部分浏览器键盘不可达）。input 含文件路径字段时
          右侧渲染裸路径可点击按钮（argSummary 带 "path: " 前缀+空格，不能直接判路径）；否则
          argSummary 文字并入 toggle 内。 */}
      {(() => {
        const pathArg = pathArgOf(input);
        return (
          <div className="conversation-tool-header w-full px-3 py-3 flex items-center gap-2">
            <Wrench className="h-4 w-4 shrink-0 text-fg-muted" strokeWidth={1.7} aria-hidden />
            <button
              type="button"
              onClick={() => {
                if (reveal) setRevealedExpanded((value) => !value);
                else setManualExpanded((value) => !value);
              }}
              aria-expanded={expanded}
              className={`flex items-center gap-2 text-left rounded hover:bg-hover-bg ${
                pathArg ? 'flex-shrink-0' : 'min-w-0 flex-1'
              }`}
            >
              <Caret open={expanded} className="text-fg-muted" />
              <span className="font-medium text-fg-primary">{toolName}</span>
              {!pathArg && (
                <span className="font-mono text-[13px] text-fg-muted truncate flex-1">
                  {argSummary}
                </span>
              )}
            </button>
            {pathArg && (
              <button
                type="button"
                onClick={() => void openFileSmart(pathArg)}
                title={t('markdown.openInlinePath', { path: pathArg })}
                className="min-w-0 flex-1 font-mono text-[13px] text-left text-info/80 hover:text-info underline decoration-info/40 underline-offset-2 cursor-pointer"
              >
                <FileNameText name={pathArg} />
              </button>
            )}
            <StatusBadge status={status} failed={failed} />
          </div>
        );
      })()}

      <Collapse open={expanded} lazyMount>
        <div
          data-testid="tool-call-card-details"
          className="border-t border-border-default/60 px-4 py-3 space-y-3 font-mono text-[13px]"
        >
          {/* OC-21 (v0.1.8): tool input 渲染走 toolRegistry 查表分发。任意 toolName 都进
              ToolEditInputView，registry 找不到 / 返 null 就回退到 raw-JSON collapse 视图。
              新 tool 加自己的 renderer 只需 registerToolInputRenderer，不再改本文件。 */}
          <ProductItemBody item={expanded ? productItem : undefined} part="input">
            <ToolEditInputView toolName={toolName} input={input} />
          </ProductItemBody>

          {progress !== undefined && (
            <section>
              <div className="text-[11px] text-fg-muted uppercase mb-0.5">
                {t('message.progress')}
              </div>
              <div className="text-xs text-info">{progress}</div>
            </section>
          )}
          {productItem?.tool?.outputSaved && <ProductToolOriginal item={productItem} />}
          {result !== undefined && (
            <ProductItemBody item={expanded ? productItem : undefined}>
              <ToolResultView
                toolName={toolName}
                result={result}
                input={input}
                resultCollapse={resultCollapse}
                showFullResult={showFullResult}
                setShowFullResult={setShowFullResult}
              />
            </ProductItemBody>
          )}
        </div>
      </Collapse>
    </div>
  );
}

function StatusBadge({
  status,
  failed,
}: {
  status: 'running' | 'done' | 'interrupted';
  failed?: boolean;
}): JSX.Element {
  const { t } = useI18n();
  if (status === 'done' && failed) {
    return (
      <span className="text-[11px] uppercase px-1.5 py-0.5 rounded border text-danger bg-danger/12 border-danger/30">
        {t('message.status.failed')}
      </span>
    );
  }
  if (status !== 'done') {
    return (
      <span
        className={[
          'text-[11px] uppercase px-1.5 py-0.5 rounded border',
          // soft badge：token 主题感知，bg 用 /12 浅衬底 + 同色文字两主题都够对比
          'text-warn bg-warn/12 border-warn/30',
        ].join(' ')}
      >
        {t(status === 'interrupted' ? 'message.status.interrupted' : 'message.status.running')}
      </span>
    );
  }
  return (
    <span
      className={[
        'text-[11px] uppercase px-1.5 py-0.5 rounded border',
        'text-ok bg-ok/12 border-ok/30',
      ].join(' ')}
    >
      {t('message.status.done')}
    </span>
  );
}

// 从 tool input 里取"可点击打开"的裸文件路径（write/edit 用 file_path，多数工具用 path/file）。
// 与 summarizeInput 分开：后者返回带 "key: " 前缀的展示串（含空格），不能直接判路径/传 openFileSmart。
function pathArgOf(input?: Record<string, unknown>): string | null {
  if (!input) return null;
  const key = ['file_path', 'path', 'file'].find((k) => k in input);
  if (!key) return null;
  const v = input[key];
  if (typeof v !== 'string') return null;
  return looksLikeFilePath(v) ? v : null;
}

function summarizeInput(input?: Record<string, unknown>): string {
  if (!input) return '';
  const entries = Object.entries(input);
  if (entries.length === 0) return '';
  // 优先显示常见关键字段
  const primary = ['path', 'file', 'pattern', 'command', 'query'].find((k) => k in input);
  if (primary) {
    const value = String(input[primary]).slice(0, 60);
    return `${primary}: ${value}${String(input[primary]).length > 60 ? '…' : ''}`;
  }
  // 否则取第一个字段
  const [k, v] = entries[0];
  return `${k}: ${String(v).slice(0, 60)}`;
}

// ---- System Notice (iteration_end / error) ----

// OC-11 SystemNotice action button：
//   - retry                  → focus textarea (用户按 Send 重发上次 prompt)
//   - open_provider_settings → 打开 Provider settings 模态
//
// change_model / check_network 当前没有干净的 renderer 入口，文案已经告诉用户该做什么，
// 不强行加按钮：错的按钮比没按钮更恼人。
const ACTION_BUTTONS: Partial<
  Record<
    NonNullable<Extract<ConversationMessage, { kind: 'system_notice' }>['action']>,
    { labelKey: MessageKey; event: string }
  >
> = {
  retry: { labelKey: 'message.action.retry', event: 'kodax-space.focus-textarea' },
  open_provider_settings: {
    labelKey: 'message.action.providerSettings',
    event: 'kodax-space.open-provider-settings',
  },
};

/**
 * OC-23 倒计时 hook：把绝对时间戳 retryAvailableAt 转成"剩余秒数"。0 表示已可重试。
 * 每秒 tick；retryAvailableAt 未设/已过期 → 返 0，组件不渲染倒计时态。
 */
function useRetryCountdown(retryAvailableAt: number | undefined): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (retryAvailableAt === undefined) return;
    const remaining = retryAvailableAt - Date.now();
    if (remaining <= 0) return;
    // 每秒 tick；倒计时归零时主动停 interval，避免 SystemNotice 长期 mount 时
    // 一直每秒空转 setState (review MEDIUM)
    const id = window.setInterval(() => {
      const tickNow = Date.now();
      setNow(tickNow);
      if (tickNow >= retryAvailableAt) window.clearInterval(id);
    }, 1000);
    return () => window.clearInterval(id);
  }, [retryAvailableAt]);
  if (retryAvailableAt === undefined) return 0;
  const remainingMs = retryAvailableAt - now;
  return remainingMs > 0 ? Math.ceil(remainingMs / 1000) : 0;
}

type SystemNoticeMessage = Extract<ConversationMessage, { kind: 'system_notice' }>;
type RuntimeFailureRow = { readonly label: MessageKey; readonly value: string };
type RuntimeFailureDetailsProps = Pick<
  SystemNoticeMessage,
  'failureDetail' | 'failureKind' | 'runtimeRunId' | 'terminal'
>;

export function runtimeFailureRows(message: RuntimeFailureDetailsProps): RuntimeFailureRow[] {
  const { failureDetail, failureKind, runtimeRunId, terminal } = message;
  const rows: RuntimeFailureRow[] = [];
  const add = (label: MessageKey, value: string | number | undefined): void => {
    if (value !== undefined && value !== '') rows.push({ label, value: String(value) });
  };
  add('message.runtimeFailure.runId', runtimeRunId);
  add('message.runtimeFailure.terminalKind', terminal?.kind);
  add('message.runtimeFailure.terminalCode', terminal?.code);
  add('message.runtimeFailure.signal', terminal?.signal);
  add('message.runtimeFailure.signalReason', terminal?.signalReason);
  add('message.runtimeFailure.terminalRevision', terminal?.revision);
  add('message.runtimeFailure.kind', failureDetail?.failureKind ?? failureKind);
  add('message.runtimeFailure.stage', failureDetail?.stage);
  add('message.runtimeFailure.code', failureDetail?.providerErrorCode);
  add('message.runtimeFailure.httpStatus', failureDetail?.httpStatus);
  add('message.runtimeFailure.upstreamCode', failureDetail?.upstreamErrorCode);
  add('message.runtimeFailure.requestId', failureDetail?.requestId);
  add('message.runtimeFailure.detail', failureDetail?.detail);
  add(
    'message.runtimeFailure.retryAfterMs',
    failureDetail?.retryAfterMs === undefined ? undefined : `${failureDetail.retryAfterMs} ms`,
  );
  add(
    'message.runtimeFailure.contextTokens',
    failureDetail?.contextTokens === undefined
      ? undefined
      : `${failureDetail.contextTokens.required} / ${failureDetail.contextTokens.available}`,
  );
  return rows;
}

function RuntimeFailureTable({
  id,
  hidden,
  rows,
  terminal,
}: {
  readonly id: string;
  readonly hidden: boolean;
  readonly rows: readonly RuntimeFailureRow[];
  readonly terminal: SystemNoticeMessage['terminal'];
}): JSX.Element {
  const { t } = useI18n();
  return (
    <div id={id} hidden={hidden} className="basis-full pl-7 text-xs text-fg-secondary">
      {terminal && terminal.effectOutcome !== 'unknown' && (
        <p>{t(`message.runtimeFailure.effects.${terminal.effectOutcome}`)}</p>
      )}
      <dl className="mt-1 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-0.5 rounded-md border border-border-default px-2 py-1.5">
        {rows.map((row) => (
          <Fragment key={row.label}>
            <dt className="text-fg-muted">{t(row.label)}</dt>
            <dd className="min-w-0 whitespace-pre-wrap break-all text-fg-primary">{row.value}</dd>
          </Fragment>
        ))}
      </dl>
    </div>
  );
}

function InformationNotice({
  text,
  sentAt,
  noticeCode,
}: Pick<SystemNoticeMessage, 'text' | 'sentAt' | 'noticeCode'>): JSX.Element {
  const { t } = useI18n();
  const collapsed = text.length > 1000 || text.split('\n').length > 8;
  const [detailsOpen, setDetailsOpen] = useRowDisclosure(DisclosurePart.noticeDetails, false);
  const body = text;
  return (
    <div
      className={`conversation-notice notice-in group/notice group/message flex gap-3 rounded-xl border border-border-default px-4 text-left text-fg-secondary ${
        collapsed ? 'items-start py-3' : 'items-center py-2.5'
      }`}
      data-testid="system-notice"
      data-notice-variant="info"
      {...(noticeCode !== undefined ? { 'data-notice-code': noticeCode } : {})}
    >
      <div className="min-w-0 flex-1">
        {collapsed ? (
          <details
            open={detailsOpen}
            onToggle={(event) => setDetailsOpen(event.currentTarget.open)}
          >
            <summary className="cursor-pointer">{t('message.information')}</summary>
            <div className="mt-3 whitespace-pre-wrap break-words">{body}</div>
          </details>
        ) : (
          <div className="whitespace-pre-wrap break-words">{body}</div>
        )}
        {collapsed && <MessageFooter text={body} sentAt={sentAt} />}
      </div>
      {!collapsed && <MessageFooter text={body} sentAt={sentAt} inline />}
    </div>
  );
}

export function SystemNotice(message: SystemNoticeMessage): JSX.Element {
  const { t } = useI18n();
  const { variant, text, lineageKind, sentAt } = message;

  if (variant === 'info' && message.icon !== undefined && isSdkMarkerNotice(message.icon, text))
    return <SdkNoticeMarker icon={message.icon} text={text} />;
  if (variant === 'info') {
    const title = message.terminal && terminalNoticeTitles[message.terminal.code];
    const body = title ? [t(title), text].filter(Boolean).join(' · ') : text;
    return <InformationNotice text={body} sentAt={sentAt} noticeCode={message.noticeCode} />;
  }
  if (variant === 'lineage' && lineageKind !== undefined) {
    const label =
      lineageKind === 'compaction'
        ? t('session.compactionHistoryLabel')
        : lineageKind === 'branch_summary'
          ? t('session.branchSummaryHistoryLabel')
          : t(
              message.historyTruncationScope === 'turn'
                ? 'session.turnHistoryTruncatedLabel'
                : 'session.historyTruncatedLabel',
              { count: message.omittedItems ?? 0 },
            );
    return (
      <LineageMarker
        kind={lineageKind}
        label={label}
        {...(lineageKind === 'branch_summary' && text ? { detail: text } : {})}
      />
    );
  }
  if (variant === 'error') return <ErrorNotice {...message} />;

  // #12 fix: 消息投影是纯函数、拿不到 i18n context，只透传 content + historical 标记
  // 而不烤入英文标签；这里（有 useI18n）按 locale 拼出中性的"历史记录"前缀。
  const displayText =
    variant === 'sidecar' && message.historical === true
      ? `${t('session.sidecarHistoricalLabel')}: ${text}`
      : text;
  return (
    <div
      className="conversation-notice notice-in group/notice flex items-center gap-3 rounded-xl border border-border-default px-4 py-2.5 text-left text-fg-secondary"
      data-testid="system-notice"
      data-notice-variant={variant}
      {...(message.noticeCode !== undefined ? { 'data-notice-code': message.noticeCode } : {})}
    >
      <div className="min-w-0 flex-1 whitespace-pre-wrap break-words">{displayText}</div>
      {variant === 'workflow' && <MessageFooter text={displayText} sentAt={sentAt} inline />}
    </div>
  );
}

function ErrorNotice(message: SystemNoticeMessage): JSX.Element {
  const { text, action, retryAvailableAt, terminal } = message;
  const { t } = useI18n();
  const [detailsOpen, setDetailsOpen] = useRowDisclosure(DisclosurePart.errorDetails, false);
  const detailsId = useId();
  const rows = runtimeFailureRows(message);
  // SDK actorSettlementConvergence v3: the Stop finished but the Session is fenced while Runtime
  // heals it. This is not a model error, and an immediate resend would be rejected.
  const recovering = terminal?.code === 'actor_settlement_not_persisted';
  // A user Stop arrives through the error channel; it is an outcome, not a failure.
  const cancelled = !recovering && isCancelledNotice(message);
  const timeLimit = terminal?.code === 'time_limit';
  const outputLimit = terminal?.code === 'output_limit';
  const neutral = recovering || cancelled || timeLimit || terminal?.kind === 'completed';
  const body = recovering
    ? t('message.sessionRecovering')
    : cancelled
      ? t('message.runCancelled')
      : timeLimit
        ? ''
        : outputLimit && (!text || text === 'Runtime run interrupted')
          ? t('message.runtimeFailure.outputLimitBody')
          : text;
  const title = recovering
    ? 'message.sessionRecoveringTitle'
    : cancelled
      ? 'message.runCancelledTitle'
      : terminalNoticeTitle(terminal);
  const actionDef = action && !recovering ? ACTION_BUTTONS[action] : undefined;
  // SDK rc.5: the same content rejection ended two Runs, so the history is the likely cause.
  const historyRejected = !neutral && message.failureDetail?.historyRejected === true;
  const currentSessionId = useAppStore((state) => state.currentSessionId);
  const secondsLeft = useRetryCountdown(retryAvailableAt);
  const countdownActive = action === 'retry' && secondsLeft > 0;
  // Lines follow content length: title, message and actions share one row and only wrap when
  // the text is long or the column is narrow.
  return (
    <div
      className={`conversation-notice notice-in flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border px-4 py-2.5 text-left ${
        neutral ? 'border-border-default' : 'border-danger/25'
      }`}
      data-testid="system-notice"
      data-notice-variant={cancelled ? 'cancelled' : 'error'}
    >
      <div className="min-w-0 flex-1 basis-[16rem] break-words">
        <span className={`font-medium ${neutral ? 'text-fg-primary' : 'text-danger'}`}>
          {t(title)}
        </span>
        {body && (
          <>
            <span className="text-fg-muted" aria-hidden>
              {' · '}
            </span>
            <span className="whitespace-pre-wrap text-fg-secondary">{body}</span>
          </>
        )}
        {terminal?.effectOutcome === 'unknown' && (
          <div className={cancelled ? 'text-xs text-fg-muted' : 'text-fg-secondary'}>
            {t('message.runtimeFailure.effects.unknown')}
          </div>
        )}
        {historyRejected && (
          <div className="text-fg-secondary" data-testid="history-rejected-hint">
            {t('message.historyRejected')}
          </div>
        )}
      </div>
      {(rows.length > 0 || actionDef || historyRejected) && (
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {rows.length > 0 && (
            <button
              type="button"
              aria-expanded={detailsOpen}
              aria-controls={detailsId}
              onClick={() => setDetailsOpen((open) => !open)}
              className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-1 text-xs text-fg-muted hover:bg-hover-bg hover:text-fg-secondary"
            >
              {t('message.runtimeFailure.details')}
              <ChevronRight
                className={`h-3 w-3 transition-transform ${detailsOpen ? 'rotate-90' : ''}`}
                aria-hidden
              />
            </button>
          )}
          {historyRejected && currentSessionId && (
            <button
              type="button"
              onClick={() => void recoverSessionFromSummary(currentSessionId, t)}
              className="inline-flex h-7 items-center rounded-md border border-border-default bg-surface-1 px-2.5 text-xs font-medium text-fg-primary shadow-sm transition-colors hover:bg-hover-bg"
            >
              {t('message.action.recoverSession')}
            </button>
          )}
          {actionDef && (
            <button
              type="button"
              disabled={countdownActive}
              onClick={() => window.dispatchEvent(new CustomEvent(actionDef.event))}
              className="tnum inline-flex h-7 items-center rounded-md border border-border-default bg-surface-1 px-2.5 text-xs font-medium text-fg-primary shadow-sm transition-colors hover:bg-hover-bg disabled:cursor-not-allowed disabled:text-fg-secondary disabled:hover:bg-surface-1"
              title={
                countdownActive ? t('message.retryWaitTitle', { seconds: secondsLeft }) : undefined
              }
            >
              {countdownActive
                ? t('message.retryIn', { seconds: secondsLeft })
                : t(actionDef.labelKey)}
            </button>
          )}
        </div>
      )}
      {rows.length > 0 && (
        <RuntimeFailureTable id={detailsId} hidden={!detailsOpen} rows={rows} terminal={terminal} />
      )}
    </div>
  );
}

// ---- OC-21 (v0.1.8): tool input 视图 ----
//
// `ToolEditInputView` 是所有工具 input 渲染的统一入口（不再按 toolName 走 if-chain）。
// 实际渲染由 toolRegistry 查表分发：
//   - 内置 write / edit / multi_edit 在 toolRenderers.tsx 注册，渲染 Monaco diff
//   - 新工具想自定义渲染，调 registerToolInputRenderer，不再要改本文件
//   - 查不到 / renderer 返 null（shape 不对）→ 回退到 raw-JSON collapse 视图

interface ToolEditInputViewProps {
  toolName: string;
  input: Record<string, unknown> | undefined;
}

/**
 * OC-21 ToolRegistry 入口。
 * - 从 toolRegistry 查 toolName 对应的 renderer（pure function）
 * - 没注册 / renderer 返 null（shape 不对）→ 回退到 raw-JSON collapse 视图
 *   （承接旧 bubbles.tsx else-branch 的 Show full / Collapse UX）
 * - 内置 write / edit / multi_edit 在 toolRenderers.tsx 里 register
 *
 * 新 tool 想自定义渲染：在 toolRenderers.tsx 或自己模块里 `registerToolInputRenderer`，
 * 不再要改本文件。
 */
function ToolEditInputView({ toolName, input }: ToolEditInputViewProps): JSX.Element | null {
  const { t } = useI18n();
  // collapse 状态搬到这里 — 让 fallback 也享有 Show full / Collapse UX
  const [showFullInput, setShowFullInput] = useState(false);
  const inputPretty = useMemo<string | null>(() => {
    if (!input || Object.keys(input).length === 0) return null;
    return JSON.stringify(input, null, 2);
  }, [input]);
  const inputCollapse = useMemo<CollapseResult | null>(() => {
    if (inputPretty === null) return null;
    return collapseLargeText(inputPretty, t);
  }, [inputPretty, t]);

  const renderer = getToolInputRenderer(toolName);
  if (renderer !== null) {
    const rendered = renderer({ toolName, input });
    if (rendered !== null) return rendered;
    // renderer 返 null = shape 不对，fallback 到 raw-JSON collapse
  }

  // Fallback — raw JSON with collapse / Show full UX
  if (inputCollapse === null || inputPretty === null) return null;
  return (
    <section>
      <div className="text-[11px] text-fg-muted uppercase mb-0.5 flex justify-between items-center">
        <span>{t('message.input')}</span>
        {inputCollapse.collapsed && (
          <button
            type="button"
            onClick={() => setShowFullInput((v) => !v)}
            className="text-[11px] text-info/80 hover:text-info normal-case"
          >
            {showFullInput
              ? t('message.collapse')
              : t('message.showFull', { lines: inputCollapse.totalLines })}
          </button>
        )}
      </div>
      <pre className="text-xs text-fg-secondary whitespace-pre-wrap break-all max-h-96 overflow-auto">
        {showFullInput ? inputPretty : inputCollapse.body}
      </pre>
    </section>
  );
}

// ---- OC-21 v0.1.9 result-side dispatch ----
//
// 跟 ToolEditInputView 对称：toolName 查 result registry → 自定义渲染；
// 找不到或返 null → 回退到原 raw-text collapse 视图（绿色 pre + Show full/Collapse）。

interface ToolResultViewProps {
  readonly toolName: string;
  readonly result: string;
  readonly input: Record<string, unknown> | undefined;
  readonly resultCollapse: CollapseResult | null;
  readonly showFullResult: boolean;
  readonly setShowFullResult: (updater: (v: boolean) => boolean) => void;
}

function ToolResultView({
  toolName,
  result,
  input,
  resultCollapse,
  showFullResult,
  setShowFullResult,
}: ToolResultViewProps): JSX.Element | null {
  const { t } = useI18n();
  const renderer = getToolResultRenderer(toolName);
  if (renderer !== null) {
    const rendered = renderer({ toolName, result, input });
    if (rendered !== null) return rendered;
  }
  // Fallback — raw-text collapse 视图
  if (resultCollapse === null) return null;
  return (
    <section>
      <div className="text-[11px] text-fg-muted uppercase mb-0.5 flex justify-between items-center">
        <span>{t('message.result')}</span>
        {resultCollapse.collapsed && (
          <button
            type="button"
            onClick={() => setShowFullResult((v) => !v)}
            className="text-[11px] text-info/80 hover:text-info normal-case"
          >
            {showFullResult
              ? t('message.collapse')
              : t('message.showFull', { lines: resultCollapse.totalLines })}
          </button>
        )}
      </div>
      <pre
        className={['text-xs whitespace-pre-wrap break-all max-h-64 overflow-auto', 'text-ok'].join(
          ' ',
        )}
      >
        {showFullResult ? result : resultCollapse.body}
      </pre>
    </section>
  );
}
