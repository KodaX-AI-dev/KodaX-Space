// The transcript rail: each row's own icon sits on the line in place of a coloured dot, so the
// line and the row never say the same thing twice. People get 24px avatars, process steps an
// unfilled 18px glyph (the working step spins), and only failures and artifacts are filled.
// Centred boundary markers cross the line without a node; a query places its own labelled avatar.

import type { CSSProperties, JSX } from 'react';
import {
  Brain,
  CircleAlert,
  CircleStop,
  CornerDownRight,
  FileOutput,
  Info,
  Sparkles,
  SquareSlash,
  UserRound,
  Workflow,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import type { ConversationMessage } from '../conversationMessage.js';
import { isCancelledNotice } from '../sessionError.js';
import { isSdkMarkerNotice } from './TimelineMarker.js';

export type RailNode =
  | { readonly kind: 'kodax' }
  | { readonly kind: 'queued' }
  | { readonly kind: 'glyph'; readonly icon: LucideIcon; readonly tone?: 'thinking' }
  | { readonly kind: 'live'; readonly paused: boolean }
  | { readonly kind: 'error' }
  | { readonly kind: 'artifact'; readonly busy: boolean };

type RailMessage =
  | Exclude<ConversationMessage, { kind: 'tool_call' }>
  | {
      readonly kind: 'artifact';
      readonly id: string;
      readonly status: 'running' | 'done' | 'interrupted';
      readonly artifactId: string | null;
    };

type NoticeMessage = Extract<ConversationMessage, { kind: 'system_notice' }>;

function noticeRailNode(message: NoticeMessage): RailNode | null {
  const { variant } = message;
  if (variant === 'info' && isSdkMarkerNotice(message.icon, message.text)) return null;
  if (variant === 'lineage' && message.lineageKind !== undefined) return null;
  if (variant === 'error') {
    if (isCancelledNotice(message)) return { kind: 'glyph', icon: CircleStop };
    // The Stop finished while Runtime heals the Session: not a model error.
    if (message.terminal?.code === 'actor_settlement_not_persisted')
      return { kind: 'glyph', icon: CircleAlert };
    return { kind: 'error' };
  }
  return { kind: 'glyph', icon: variant === 'workflow' ? Workflow : Info };
}

export function messageRailNode(message: RailMessage): RailNode | null {
  switch (message.kind) {
    case 'user':
      return null;
    case 'assistant_text':
      return { kind: 'kodax' };
    case 'queued_user':
      return { kind: 'queued' };
    case 'local_notice':
      if (message.marker) return null;
      return { kind: 'glyph', icon: message.variant === 'echo' ? SquareSlash : CornerDownRight };
    case 'system_notice':
      return noticeRailNode(message);
    case 'artifact':
      return { kind: 'artifact', busy: message.status === 'running' };
  }
}

/** Where the row's first line sits, so its node lines up with it: px from the row top, or a CSS length. */
export function messageRailCenter(message: RailMessage): number | string {
  switch (message.kind) {
    case 'assistant_text':
      // A reply led by its Thinking toggle lines up with the toggle, else with the first text line.
      return message.thinking !== undefined ? 13 : 20;
    case 'local_notice':
      return 13;
    case 'queued_user':
      return 15;
    case 'system_notice':
      return 21;
    case 'artifact':
      return '50%';
    default:
      return 16;
  }
}

/** `live` is set for the transcript's working tail; `working` is false while the Run waits. */
export function receiptRailNode(
  kinds: readonly ('thinking' | 'tool_cluster')[],
  live: { readonly working: boolean } | null,
): RailNode {
  if (live) return { kind: 'live', paused: !live.working };
  return kinds.every((kind) => kind === 'thinking')
    ? { kind: 'glyph', icon: Brain, tone: 'thinking' }
    : { kind: 'glyph', icon: Wrench };
}

const NODE_SIZE: Readonly<Record<RailNode['kind'], number>> = {
  kodax: 24,
  queued: 24,
  glyph: 18,
  live: 18,
  error: 20,
  artifact: 20,
};

function NodeContent({ node }: { readonly node: RailNode }): JSX.Element {
  switch (node.kind) {
    case 'kodax':
      return <Sparkles className="h-3.5 w-3.5" strokeWidth={2} />;
    case 'queued':
      return <UserRound className="h-3.5 w-3.5" strokeWidth={2} />;
    case 'glyph': {
      const Icon = node.icon;
      return <Icon className="h-3.5 w-3.5" strokeWidth={2} />;
    }
    case 'live':
      return <span className="tool-pulse-spin" />;
    case 'error':
      return <span className="text-[12px] font-bold leading-none">!</span>;
    case 'artifact':
      return node.busy ? (
        <span className="tool-pulse-spin" />
      ) : (
        <FileOutput className="h-3 w-3" strokeWidth={2.2} />
      );
  }
}

/** `center` comes from `messageRailCenter`; process rows centre on their 32px chip. */
export function TimelineRailNode({
  node,
  center = 16,
  animate,
}: {
  readonly node: RailNode;
  readonly center?: number | string;
  readonly animate: boolean;
}): JSX.Element {
  const size = NODE_SIZE[node.kind];
  const middle = typeof center === 'number' ? `${center}px` : center;
  const style: CSSProperties = { top: `calc(${middle} - ${size / 2}px)` };
  const tone =
    node.kind === 'glyph' && node.tone === 'thinking'
      ? ' text-thinking'
      : node.kind === 'live' && node.paused
        ? ' tool-pulse-paused'
        : '';
  return (
    <span
      aria-hidden
      className={`conversation-timeline-decoration rail-node rail-node--${node.kind}${tone}${animate ? ' reveal-marker' : ''}`}
      style={style}
    >
      <NodeContent node={node} />
    </span>
  );
}
