import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { Brain, Info, Wrench } from 'lucide-react';
import {
  TimelineRailNode,
  messageRailNode,
  receiptRailNode,
  type RailNode,
} from './TimelineRail.js';

const notice = (fields: Record<string, unknown>) =>
  ({ kind: 'system_notice', id: 'n', text: 'x', ...fields }) as Parameters<
    typeof messageRailNode
  >[0];

test('a reply puts the KodaX avatar on the rail; a query keeps its own avatar there', () => {
  assert.deepEqual(messageRailNode({ kind: 'assistant_text', id: 'a', text: 'Done' }), {
    kind: 'kodax',
  });
  // UserBubble places its own labelled avatar on the rail, so the row adds nothing.
  assert.equal(messageRailNode({ kind: 'user', id: 'u', content: 'Hi', sentAt: 1 }), null);
});

test('centred boundary markers cross the rail without a node of their own', () => {
  assert.equal(
    messageRailNode(notice({ variant: 'info', icon: '✨', text: 'Context compacted' })),
    null,
  );
  assert.equal(messageRailNode(notice({ variant: 'lineage', lineageKind: 'compaction' })), null);
  assert.equal(
    messageRailNode({
      kind: 'local_notice',
      id: 'm',
      content: '',
      sentAt: 1,
      variant: 'output',
      marker: { kind: 'model_change', to: { provider: 'p' } },
    } as Parameters<typeof messageRailNode>[0]),
    null,
  );
});

test('a failure is a solid danger badge; a stop is a quiet glyph', () => {
  assert.deepEqual(messageRailNode(notice({ variant: 'error' })), { kind: 'error' });
  const stopped = messageRailNode(
    notice({ variant: 'error', failureDetail: { failureKind: 'cancelled' } }),
  );
  assert.equal(stopped?.kind, 'glyph');
  assert.deepEqual(messageRailNode(notice({ variant: 'info' })), { kind: 'glyph', icon: Info });
});

test('an artifact is a solid accent badge that spins only while it is being created', () => {
  assert.deepEqual(
    messageRailNode({ kind: 'artifact', id: 'f', status: 'running', artifactId: null }),
    { kind: 'artifact', busy: true },
  );
  assert.deepEqual(
    messageRailNode({ kind: 'artifact', id: 'f', status: 'interrupted', artifactId: null }),
    { kind: 'artifact', busy: false },
  );
});

test('process rows show their type on the rail, and the working step turns into a spinning arc', () => {
  assert.deepEqual(receiptRailNode(['thinking'], null), {
    kind: 'glyph',
    icon: Brain,
    tone: 'thinking',
  });
  assert.deepEqual(receiptRailNode(['thinking', 'tool_cluster'], null), {
    kind: 'glyph',
    icon: Wrench,
  });
  assert.deepEqual(receiptRailNode(['tool_cluster'], { working: true }), {
    kind: 'live',
    paused: false,
  });
  assert.deepEqual(receiptRailNode(['tool_cluster'], { working: false }), {
    kind: 'live',
    paused: true,
  });
});

test('rail nodes are opaque decorations centred on the line', () => {
  const render = (node: RailNode) =>
    renderToStaticMarkup(<TimelineRailNode node={node} animate={false} />);
  for (const node of [
    { kind: 'kodax' },
    { kind: 'queued' },
    { kind: 'error' },
    { kind: 'artifact', busy: false },
    { kind: 'glyph', icon: Wrench },
    { kind: 'live', paused: false },
  ] as const) {
    const markup = render(node);
    assert.match(markup, /^<span aria-hidden="true"/, 'hidden from assistive tech');
    assert.match(markup, /conversation-timeline-decoration/, 'opts out of scroll anchoring');
    assert.match(markup, new RegExp(`rail-node--${node.kind}`));
  }
  assert.match(render({ kind: 'glyph', icon: Brain, tone: 'thinking' }), /text-thinking/);
  assert.match(render({ kind: 'live', paused: true }), /tool-pulse-paused/);
});
