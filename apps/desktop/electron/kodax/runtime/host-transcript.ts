/**
 * Pure projections from the SDK v2 Session view and history pages to the transcript
 * items Space sends over IPC. Item ids, text and order stay SDK-owned; one id names
 * the same message in the live view, in `history.read` and after compaction.
 */
import type { HostCallResult, HostSessionView } from '@kodax-ai/kodax/client';
import {
  MAX_TOOL_PROGRESS,
  sessionProductViewSchema,
  type SessionProductItem,
  type SessionProductView,
} from '@kodax-space/space-ipc-schema';

export type HostView = HostSessionView<'local'>;
export type HostViewItem = HostView['items'][number];
export type HostHistoryPage = HostCallResult<'history.read', 'local'>;
export type ProductItemFields = Omit<SessionProductItem, 'imageAttachments'>;
type ProductTool = NonNullable<SessionProductItem['tool']>;

const PRODUCT_ITEM_TYPES: ReadonlySet<string> = new Set<SessionProductItem['type']>([
  'user',
  'assistant',
  'thinking',
  'info',
  'error',
  'event',
  'hint',
  'sidecar',
  'system',
  'tool',
]);
const TOOL_STATUSES: ReadonlySet<string> = new Set<ProductTool['status']>([
  'running',
  'success',
  'error',
  'cancelled',
  'awaiting_approval',
]);
/** v2 names a notice by kind; Space still draws the glyph the v1 view carried. */
const NOTICE_ICONS: Readonly<Record<string, string>> = {
  retry: '⏳',
  compaction: '✨',
  output: '⚠',
};

/** Drops keys whose value is undefined, so the strict IPC schema sees absent fields. */
function defined<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T;
}

/** An item type or tool status this Space does not know reads as plain text by its state. */
export function toProductItem(item: HostViewItem): ProductItemFields {
  const [inputId, ...merged] = item.inputIds ?? [];
  const mediaAttachments =
    item.attachments?.filter(
      (attachment): attachment is HostViewItem['attachments'] extends readonly (infer A)[] | undefined
        ? A & { readonly kind: 'image' | 'video' }
        : never => attachment.kind === 'image' || attachment.kind === 'video',
    ) ?? [];
  return defined({
    id: item.id,
    type: (PRODUCT_ITEM_TYPES.has(item.type) ? item.type : 'info') as SessionProductItem['type'],
    text: item.text,
    inputId,
    inputIds: merged.length > 0 ? item.inputIds : undefined,
    outputState: item.state === 'live' ? ('draft' as const) : ('committed' as const),
    // v2 keeps the end of a long text; the offset says where that end starts.
    textOffset: item.textTotal !== undefined ? item.textTotal - item.text.length : undefined,
    totalTextLength: item.textTotal,
    timestamp: item.at,
    endedAt:
      item.type === 'thinking' && 'endedAt' in item && typeof item.endedAt === 'number'
        ? item.endedAt
        : undefined,
    sourceRunId: item.runId,
    icon: item.notice ? NOTICE_ICONS[item.notice.kind] : undefined,
    noticeCode: item.notice?.code,
    attachments:
      mediaAttachments.length > 0
        ? mediaAttachments.map(({ kind, path, mediaType }) =>
            defined({ kind, path, mediaType }),
          )
        : undefined,
    tool: item.tool && toProductTool(item.tool, item.state),
  });
}

export function formatToolProgress(
  tool: NonNullable<HostViewItem['tool']>,
  maxLength = MAX_TOOL_PROGRESS,
): string | undefined {
  const { progress, progressValue, progressTotal } = tool;
  if (progressValue === undefined) {
    if (progress === undefined) return undefined;
    return progress.length <= maxLength
      ? progress
      : progress.slice(0, maxLength).replace(/[\uD800-\uDBFF]$/, '');
  }
  const count =
    progressTotal === undefined ? String(progressValue) : `${progressValue}/${progressTotal}`;
  if (!progress) return count.slice(0, maxLength);
  const suffix = ` (${count})`;
  const prefixBudget = Math.max(0, maxLength - suffix.length);
  const prefix = progress.slice(0, prefixBudget).replace(/[\uD800-\uDBFF]$/, '');
  return (prefix + suffix).slice(0, maxLength);
}

function toProductTool(tool: NonNullable<HostViewItem['tool']>, state: HostViewItem['state']) {
  const status = TOOL_STATUSES.has(tool.status)
    ? (tool.status as ProductTool['status'])
    : state === 'live'
      ? 'running'
      : 'success';
  return defined({
    callId: tool.callId,
    name: tool.name,
    status,
    inputText: tool.inputText,
    totalInputLength: tool.inputTotal,
    outputSaved: tool.outputSaved ? (true as const) : undefined,
    progress: formatToolProgress(tool),
    startedAt: tool.startedAt,
    endedAt: tool.endedAt,
  });
}

/** Image attachments in item order, with the blob each one is read from. */
export function imageBlobs(item: HostViewItem): readonly { blobId: string; mediaType?: string }[] {
  return (item.attachments ?? []).filter((attachment) => attachment.kind === 'image');
}

const ADMISSION_ERROR_CODES = new Set([
  'execution_binding_unavailable',
  'execution_binding_rejected',
  'execution_binding_changed',
  'default_skill_unavailable',
  'execution_mode_mismatch',
  'ephemeral_media_unsupported',
  'ephemeral_context_unsupported',
] as const);
type AdmissionErrorCode = typeof ADMISSION_ERROR_CODES extends Set<infer Code> ? Code : never;

/**
 * The v2 queue in the shape the live projection reducer keys by `inputId`. Queue recovery
 * acts on the admission code, so a code this Space does not know is reported, not guessed.
 */
export interface ProductQueueItem {
  readonly inputId: string;
  readonly text: string;
  readonly enqueuedAt: number;
  readonly delivery: 'after-turn' | 'interrupt';
  readonly admissionError?: { readonly code: AdmissionErrorCode; readonly message: string };
}

export function toProductQueue(
  queue: HostView['queue'],
  onUnknownAdmission: (code: string) => void,
): ProductQueueItem[] {
  return queue.map(({ id, text, enqueuedAt, delivery, admissionError }) => {
    const known = ADMISSION_ERROR_CODES.has(admissionError?.code as AdmissionErrorCode);
    if (admissionError && !known) onUnknownAdmission(admissionError.code);
    return defined({
      inputId: id,
      text,
      enqueuedAt,
      // Space draws two queues: what waits for the turn to end, and what goes into it.
      delivery: delivery === 'after_turn' ? ('after-turn' as const) : ('interrupt' as const),
      admissionError:
        admissionError && known
          ? {
              code: admissionError.code as AdmissionErrorCode,
              message: admissionError.message.slice(0, 512),
            }
          : undefined,
    });
  });
}

const ACTIVITY = sessionProductViewSchema.innerType().shape.activity.unwrap().shape;

/**
 * Streaming, reasoning and root context facts of the active Run. v2 types some as open strings;
 * a part this Space cannot draw is left out rather than guessed.
 */
export function toProductActivity(activity: HostView['activity']): SessionProductView['activity'] {
  if (!activity) return undefined;
  const streaming = ACTIVITY.streaming.safeParse(activity.streaming);
  const reasoning = ACTIVITY.reasoning.safeParse(activity.reasoning);
  const context =
    activity.context?.scope === 'parent' ? ACTIVITY.context.safeParse(activity.context) : undefined;
  const providerRetry = ACTIVITY.providerRetry.safeParse(activity.providerRetry);
  const retryAt = ACTIVITY.retryAt.safeParse(activity.retryAt);
  const hasProviderRetry = providerRetry.success && providerRetry.data !== undefined;
  const value = defined({
    runId: activity.runId,
    streaming: streaming.success ? streaming.data : undefined,
    reasoning: reasoning.success ? reasoning.data : undefined,
    context: context?.success ? context.data : undefined,
    retryAt: hasProviderRetry && retryAt.success ? retryAt.data : undefined,
    providerRetry: hasProviderRetry ? providerRetry.data : undefined,
  });
  return value.streaming || value.reasoning || value.context || value.providerRetry
    ? value
    : undefined;
}
