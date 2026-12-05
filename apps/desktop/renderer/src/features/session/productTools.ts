/**
 * The tool calls of a Session, read from its product transcript. Panels that react to what the
 * agent's tools did (files touched, artifacts minted, agents spawned) read these, never events.
 */
import type { SessionProductItem } from '@kodax-space/space-ipc-schema';
import {
  productTranscriptSnapshot,
  useProductTranscriptSelector,
} from '../../store/productSessionView.js';
import { toolInput } from './productConversation.js';

export interface ProductToolCall {
  /** The SDK tool call id. */
  readonly id: string;
  readonly name: string;
  readonly inputText?: string;
  readonly ended: boolean;
  /** The tool output, once the call ended. */
  readonly result?: string;
  readonly runId?: string;
}

/** `session` is every loaded call; `turn` only those after the last user input. */
export type ToolCallScope = 'session' | 'turn';

const EMPTY: readonly ProductToolCall[] = [];
const inputs = new WeakMap<ProductToolCall, Readonly<Record<string, unknown>>>();

function toolCall(item: SessionProductItem): ProductToolCall | undefined {
  const tool = item.tool;
  if (item.type !== 'tool' || !tool) return undefined;
  const ended = !['running', 'awaiting_approval'].includes(tool.status);
  return {
    id: tool.callId,
    name: tool.name,
    ...(tool.inputText !== undefined ? { inputText: tool.inputText } : {}),
    ended,
    ...(ended ? { result: item.text } : {}),
    ...(item.sourceRunId !== undefined ? { runId: item.sourceRunId } : {}),
  };
}

export function productToolCalls(
  items: readonly SessionProductItem[],
  scope: ToolCallScope = 'session',
): ProductToolCall[] {
  let start = 0;
  if (scope === 'turn') {
    for (let index = items.length - 1; index >= 0 && start === 0; index--) {
      if (items[index]?.type === 'user') start = index + 1;
    }
  }
  return items.slice(start).flatMap((item) => toolCall(item) ?? []);
}

/** The input as an object; a bounded preview keeps its complete leading string fields. */
export function toolCallInput(call: ProductToolCall): Readonly<Record<string, unknown>> {
  let input = inputs.get(call);
  if (!input) {
    input = toolInput(call.inputText) ?? {};
    inputs.set(call, input);
  }
  return input;
}

function sameCall(left: ProductToolCall, right: ProductToolCall): boolean {
  return (
    left.name === right.name &&
    left.ended === right.ended &&
    left.inputText === right.inputText &&
    left.result === right.result &&
    left.runId === right.runId
  );
}

/** `next`, reusing every unchanged call of `previous` — and `previous` itself when nothing changed. */
export function keepToolCalls(
  previous: readonly ProductToolCall[],
  next: readonly ProductToolCall[],
): readonly ProductToolCall[] {
  const before = new Map(previous.map((call) => [call.id, call]));
  const kept = next.map((call) => {
    const old = before.get(call.id);
    return old && sameCall(old, call) ? old : call;
  });
  return kept.length === previous.length && kept.every((call, index) => call === previous[index])
    ? previous
    : kept;
}

/** The calls `next` shows ended that `previous` did not; none without a previous frame. */
export function newlyEndedToolCalls(
  previous: readonly SessionProductItem[] | undefined,
  next: readonly SessionProductItem[],
): ProductToolCall[] {
  if (!previous) return [];
  const endedBefore = new Set(
    productToolCalls(previous)
      .filter((call) => call.ended)
      .map((call) => call.id),
  );
  return productToolCalls(next).filter((call) => call.ended && !endedBefore.has(call.id));
}

const DIFF_TOOLS = new Set(['write', 'edit']);

/** The tools that can change the project's files: when one ends, git state may have moved. */
export const WORKTREE_TOOLS: ReadonlySet<string> = new Set(['write', 'edit', 'bash', 'multiedit']);

/** The id of the last call that ended, or null while none has. */
export function lastEndedCallId(calls: readonly ProductToolCall[]): string | null {
  for (let index = calls.length - 1; index >= 0; index--) {
    if (calls[index]?.ended) return calls[index]!.id;
  }
  return null;
}

/** The file the last ended write or edit changed: the File panel shows its diff. */
export function editedPath(calls: readonly ProductToolCall[]): string | undefined {
  for (const call of [...calls].reverse()) {
    const path = toolCallInput(call).path;
    if (call.ended && DIFF_TOOLS.has(call.name) && typeof path === 'string') return path;
  }
  return undefined;
}

/**
 * The Session's tool calls, or only those of the `names` tools; re-renders only when one of them
 * starts, ends or changes.
 */
export function useProductToolCalls(
  sessionId: string | null,
  scope: ToolCallScope = 'session',
  names?: ReadonlySet<string>,
): readonly ProductToolCall[] {
  return useProductTranscriptSelector(sessionId, (transcript, previous) => {
    const calls = productToolCalls(transcript?.items ?? [], scope);
    return keepToolCalls(
      previous ?? EMPTY,
      names ? calls.filter((call) => names.has(call.name)) : calls,
    );
  });
}

/** The Session's tool calls now, for code that runs outside render. */
export function productToolCallsOf(sessionId: string | null): ProductToolCall[] {
  return productToolCalls(productTranscriptSnapshot(sessionId)?.items ?? []);
}
