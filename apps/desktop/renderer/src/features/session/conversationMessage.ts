// One rendered bubble/card in the conversation stream. The Product projection
// (productConversation.ts) is the only producer.

import type {
  LocalNoticeMarker,
  SessionProductItem,
  SpaceRuntimeFailureDetailT,
  SpaceRuntimeRunFailureKindT,
  SpaceRuntimeRunProjectionT,
} from '@kodax-space/space-ipc-schema';
import type { QueuedUserMessage, UserMessage } from '../../store/appStore.js';
import type { DocReference } from '../docs/docSelection.js';
import type { BoardReference } from '../boards/boardSelection.js';
import type { SheetReference } from '../sheets/sheetSelection.js';
import type { SlideReference } from '../slides/slideSelection.js';
import type { TranscriptGap } from '../../store/productSessionView.js';

export interface VideoAttachmentRef {
  readonly path: string;
  readonly mediaType?: string;
}

export type ConversationMessage =
  | {
      kind: 'user';
      productItem?: SessionProductItem;
      id: string;
      /** SDK item id when the bubble keeps the id of the locally sent query. */
      sourceItemId?: string;
      content: string;
      /** What this message was about: an element of a slide, words of a document, cells of a table, things on a board. */
      about?: SlideReference | DocReference | SheetReference | BoardReference;
      /** The template this request started from. */
      template?: string;
      attachments?: UserMessage['attachments'];
      videoAttachments?: readonly VideoAttachmentRef[];
      sentAt: number;
    }
  | {
      kind: 'local_notice';
      id: string;
      content: string;
      sentAt: number;
      variant: 'echo' | 'output';
      marker?: LocalNoticeMarker;
    }
  | {
      kind: 'queued_user';
      queueId?: string;
      admissionError?: QueuedUserMessage['admissionError'];
      recovery?: QueuedUserMessage['recovery'];
      id: string;
      content: string;
      attachments?: QueuedUserMessage['attachments'];
      queueMode: 'interrupt' | 'after-turn';
      status: 'pending-ack' | 'queued' | 'failed';
      withdrawn?: true;
      sentAt: number;
    }
  | {
      kind: 'assistant_text';
      productItem?: SessionProductItem;
      id: string;
      /** 累积的 text_delta 拼接结果；用于 markdown 渲染。*/
      text: string;
      /** 累积的 thinking_delta 拼接（如果有）。*/
      thinking?: string;
      /** Epoch ms when the thinking block ended (v2 ViewItem.endedAt). */
      thinkingEndedAt?: number;
      turnIndex?: number;
      completed?: boolean;
      /**
       * 该轮对话的近似时间戳——继承自触发本轮的 user message sentAt。
       * 用于 message footer 显示 "6d ago" 之类相对时间。assistant 实际完成时间没存
       * （events 没时间戳），用 user 时间近似在 dashboard 视角无感差异。
       */
      sentAt?: number;
    }
  | {
      kind: 'tool_call';
      id: string;
      toolId: string;
      toolName: string;
      productItem?: SessionProductItem;
      attachments?: UserMessage['attachments'];
      videoAttachments?: readonly VideoAttachmentRef[];
      input?: Record<string, unknown>;
      result?: string;
      progress?: string;
      status: 'running' | 'done' | 'interrupted';
      /** The SDK reported an error result for this execution. */
      failed?: true;
      /** Still running from the Run's view, but held until the user approves it. */
      awaitingApproval?: true;
      /** SDK product tool timing (epoch ms); absent on legacy event-composed history. */
      startedAt?: number;
      endedAt?: number;
    }
  | {
      kind: 'system_notice';
      productItem?: SessionProductItem;
      id: string;
      variant: 'iteration' | 'error' | 'sidecar' | 'workflow' | 'lineage' | 'info' | 'gap';
      /** gap variant: transcript rows between two loaded segments that are not read yet. */
      transcriptGap?: TranscriptGap;
      /** SDK display-item glyph (✨ compaction, ⏳ wait, ⚠ warning…); picks the info presentation. */
      icon?: string;
      /** Structured Host notice code (e.g. output_limit_continuing, output_limit_exhausted, rate_limit). */
      noticeCode?: string;
      /** iteration: "iter 1/30 · 1280 tokens"; error: 错误文本；sidecar: verifier 可读消息；
       *  lineage: fork/rewind branch_summary 或 compaction 的历史提示条（v0.1.x）。
       *  v0.1.x: 'complete' variant 已废弃——assistant bubble footer 自带 "Xd ago"，
       *  原来的横条 "✓ complete" 视觉太重、对每轮都打断阅读节奏。 */
      text: string;
      /** lineage variant 专用。compaction 的内部累计摘要不会进入可见 text。 */
      lineageKind?: 'branch_summary' | 'compaction' | 'history_truncation';
      historyTruncationScope?: 'history' | 'turn';
      omittedItems?: number;
      /** sidecar variant 专用：true 表示这条是 session.history 回放（main 无法持久化真实
       *  verdict/delivery），渲染方应该用中性"历史记录"标签而非断言具体 verdict（v0.1.x #12）。*/
      historical?: boolean;
      /** OC-11: error variant 携带的 wrapSdkError 分类。SystemNotice 据此渲染按钮。*/
      action?: 'retry' | 'open_provider_settings' | 'check_network' | 'change_model';
      retriable?: boolean;
      /** Credential-safe Runtime classification and exact Run provenance for error details. */
      failureKind?: SpaceRuntimeRunFailureKindT;
      failureDetail?: SpaceRuntimeFailureDetailT;
      terminal?: SpaceRuntimeRunProjectionT['terminal'];
      runtimeRunId?: string;
      /** OC-23 倒计时：retry 按钮在此 epoch ms 之前 disabled + 显示 "Retry in Ns"。
       *  Main 端仅在 Runtime terminal endedAt 与 retryAfterMs 都合法时计算绝对时间，
       *  selector 直接透传 evt.retryAvailableAt，不再加工，避免每次重跑导致倒计时漂移。*/
      retryAvailableAt?: number;
      /** Renderer-local notices (workflow) keep their own wall-clock timestamp for footer UI. */
      sentAt?: number;
    };
