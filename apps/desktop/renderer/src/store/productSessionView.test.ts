import assert from 'node:assert/strict';
import test from 'node:test';
import type { SessionProductItem } from '@kodax-space/space-ipc-schema';
import { useAppStore } from './appStore.js';
import {
  forgetProductHistoryCursors,
  installProductHistoryPage,
  installProductItemContent,
  productTranscriptSnapshot,
  replaceProductSessionView,
  resetProductSessionViews,
} from './productSessionView.js';

const item = (id: string, fields: Partial<SessionProductItem> = {}): SessionProductItem => ({
  id,
  type: 'assistant',
  text: id,
  ...fields,
});
const draft = (id: string) => item(id, { outputState: 'draft' });
const view = (ids: readonly (string | SessionProductItem)[], revision: number, epoch = 'e1') => ({
  sessionId: 's',
  runtimeId: 'rt',
  epoch,
  revision,
  items: ids.map((id) => (typeof id === 'string' ? item(id) : id)),
});
const page = (ids: readonly string[], nextCursor?: string, newerCursor?: string) => ({
  items: ids.map((id) => item(id)),
  ...(nextCursor ? { nextCursor } : {}),
  ...(newerCursor ? { newerCursor } : {}),
});
const ids = () => productTranscriptSnapshot('s')?.items.map(({ id }) => id);
const segments = () =>
  productTranscriptSnapshot('s')?.segments.map((s) => s.items.map(({ id }) => id));
const gaps = () => productTranscriptSnapshot('s')?.gaps;

test('a settled item that leaves the view stays; a draft that leaves it is dropped', () => {
  resetProductSessionViews();
  replaceProductSessionView(view([item('u', { type: 'user' }), 'a1', draft('a2')], 1));
  replaceProductSessionView(view(['a1', 'a3'], 2));
  assert.deepEqual(ids(), ['u', 'a1', 'a3']);
  assert.deepEqual(gaps(), []);
});

test('a view frame replaces its items in place, even when the text changes', () => {
  resetProductSessionViews();
  replaceProductSessionView(view([item('in', { type: 'user' }), draft('out')], 1));
  replaceProductSessionView(
    view([item('in', { type: 'user', text: 'prompt\npaths' }), item('out', { text: 'done' })], 2),
  );
  assert.deepEqual(
    productTranscriptSnapshot('s')?.items.map(({ text }) => text),
    ['prompt\npaths', 'done'],
  );
});

test('a late frame cannot roll back the view and items with equal text stay distinct', () => {
  resetProductSessionViews();
  replaceProductSessionView(view([item('1', { text: 'again' }), item('2', { text: 'again' })], 2));
  replaceProductSessionView(view([], 1));
  assert.deepEqual(ids(), ['1', '2']);
});

test('a settled Host view reorders parallel tools before the answer and preserves older pages', () => {
  resetProductSessionViews();
  replaceProductSessionView(view(['question', 'read', 'grep', 'missing', 'bash'], 1));
  installProductHistoryPage('s', page(['older', 'question'], 'cursor'), 'newest', 'e1');
  replaceProductSessionView(view(['question', 'read', 'grep', 'bash', 'missing', 'answer'], 2));
  assert.deepEqual(ids(), ['older', 'question', 'read', 'grep', 'bash', 'missing', 'answer']);
  assert.equal(productTranscriptSnapshot('s')?.segments[0]?.olderCursor, 'cursor');
});

test('a new epoch rebuilds the transcript from the view and drops loaded pages', () => {
  resetProductSessionViews();
  assert.equal(replaceProductSessionView(view(['x'], 1)), false);
  installProductHistoryPage('s', page(['a', 'x'], 'k'), 'newest', 'e1');
  assert.deepEqual(ids(), ['a', 'x']);
  assert.equal(replaceProductSessionView(view(['y'], 2, 'e2')), true);
  assert.deepEqual(segments(), [['y']]);
  assert.equal(productTranscriptSnapshot('s')?.epoch, 'e2');
  assert.equal(installProductHistoryPage('s', page(['old']), 'newest', 'e1'), false);
  assert.deepEqual(ids(), ['y']);
});

test('the newest page joins the view by id and an older cursor page extends it to the start', () => {
  resetProductSessionViews();
  replaceProductSessionView(view(['c', draft('d')], 1));
  installProductHistoryPage('s', page(['a', 'b', 'c'], 'k'), 'newest', 'e1');
  assert.deepEqual(segments(), [['a', 'b', 'c', 'd']]);
  assert.equal(productTranscriptSnapshot('s')?.segments[0]?.olderCursor, 'k');
  assert.equal(productTranscriptSnapshot('s')?.segments[0]?.start, undefined);
  installProductHistoryPage('s', page(['z']), { older: 'a' }, 'e1');
  assert.deepEqual(segments(), [['z', 'a', 'b', 'c', 'd']]);
  assert.equal(productTranscriptSnapshot('s')?.segments[0]?.start, true);
  assert.equal(productTranscriptSnapshot('s')?.segments[0]?.olderCursor, undefined);
});

test('within the view only its items show; a saved item read under a revision-scoped id is dropped', () => {
  resetProductSessionViews();
  // The SDK names an item without input/output ids by the saved revision; the view names it otherwise.
  replaceProductSessionView(view(['q', 'a', 'view-report'], 1));
  installProductHistoryPage('s', page(['old', 'q', 'a', 'rev1-report'], 'older'), 'newest', 'e1');
  installProductHistoryPage('s', page(['old', 'q', 'a', 'rev2-report'], 'older'), 'newest', 'e1');
  assert.deepEqual(ids(), ['old', 'q', 'a', 'view-report']);
  assert.deepEqual(gaps(), []);
});

test('a page that starts at the same item as the view keeps the page cursor above it', () => {
  resetProductSessionViews();
  replaceProductSessionView(view(['n'], 1));
  installProductHistoryPage('s', page(['n'], 'k'), 'newest', 'e1');
  assert.equal(productTranscriptSnapshot('s')?.segments[0]?.olderCursor, 'k');
  installProductHistoryPage('s', page(['m', 'n']), { older: 'n' }, 'e1');
  assert.deepEqual(segments(), [['m', 'n']]);
  assert.equal(productTranscriptSnapshot('s')?.segments[0]?.start, true);
});

test('a newest page that cannot reach the view leaves an unjoinable gap until a page bridges it', () => {
  resetProductSessionViews();
  replaceProductSessionView(view(['x', 'y'], 1));
  installProductHistoryPage('s', page(['a', 'b'], 'k'), 'newest', 'e1');
  assert.deepEqual(segments(), [
    ['a', 'b'],
    ['x', 'y'],
  ]);
  assert.deepEqual(gaps(), [{ at: 2, afterId: 'b', beforeId: 'x', unjoinable: true }]);
  installProductHistoryPage('s', page(['b', 'm', 'x']), 'around', 'e1');
  assert.deepEqual(segments(), [['a', 'b', 'm', 'x', 'y']]);
  assert.deepEqual(gaps(), []);
});

test('a located page without overlap replaces other saved segments and fills toward the view', () => {
  resetProductSessionViews();
  replaceProductSessionView(view(['x', 'y'], 1));
  installProductHistoryPage('s', page(['a', 'b'], 'k'), 'newest', 'e1');
  installProductHistoryPage('s', page(['p', 'q'], 'o', 'n'), 'around', 'e1');
  assert.deepEqual(segments(), [
    ['p', 'q'],
    ['x', 'y'],
  ]);
  assert.deepEqual(gaps(), [{ at: 2, afterId: 'q', beforeId: 'x', unjoinable: false }]);
  installProductHistoryPage('s', page(['r'], undefined, 'n2'), { newer: 'q' }, 'e1');
  assert.deepEqual(segments(), [
    ['p', 'q', 'r'],
    ['x', 'y'],
  ]);
  assert.equal(productTranscriptSnapshot('s')?.segments[0]?.newerCursor, 'n2');
  installProductHistoryPage('s', page(['s1', 'x']), { newer: 'r' }, 'e1');
  assert.deepEqual(segments(), [['p', 'q', 'r', 's1', 'x', 'y']]);
});

test('a cursor page whose edge item is gone is discarded', () => {
  resetProductSessionViews();
  replaceProductSessionView(view(['x'], 1));
  assert.equal(installProductHistoryPage('s', page(['w']), { older: 'gone' }, 'e1'), false);
  assert.deepEqual(ids(), ['x']);
});

test('a view that no longer overlaps the tail starts a new tail; the old one keeps settled items', () => {
  resetProductSessionViews();
  replaceProductSessionView(view(['a', draft('b')], 1));
  replaceProductSessionView(view(['x'], 2));
  assert.deepEqual(segments(), [['a'], ['x']]);
  assert.deepEqual(gaps(), [{ at: 1, afterId: 'a', beforeId: 'x', unjoinable: false }]);
});

test('without a view, an empty conversation and a trailing gap are explicit', () => {
  resetProductSessionViews();
  installProductHistoryPage('s', page([]), 'newest', undefined);
  assert.deepEqual(productTranscriptSnapshot('s')?.segments, [
    { items: [], start: true, end: true },
  ]);
  assert.deepEqual(gaps(), []);
  installProductHistoryPage('s', page(['p', 'q'], 'o', 'n'), 'around', undefined);
  assert.deepEqual(segments(), [['p', 'q']]);
  assert.deepEqual(gaps(), [{ at: 2, afterId: 'q', unjoinable: false }]);
});

test('a rebuild replaces every saved segment with the newest page and keeps the view tail', () => {
  resetProductSessionViews();
  replaceProductSessionView(view(['x', 'y'], 1));
  installProductHistoryPage('s', page(['a', 'b'], 'k'), 'newest', 'e1');
  installProductHistoryPage('s', page(['n', 'x'], 'k2'), 'rebuild', 'e1');
  assert.deepEqual(segments(), [['n', 'x', 'y']]);
  resetProductSessionViews();
  installProductHistoryPage('s', page(['p', 'q'], 'o', 'n'), 'around', undefined);
  installProductHistoryPage('s', page(['z']), 'rebuild', undefined);
  assert.deepEqual(segments(), [['z']]);
  assert.deepEqual(gaps(), []);
});

test('an expired saved revision forgets every cursor but keeps the loaded items', () => {
  resetProductSessionViews();
  installProductHistoryPage('s', page(['p', 'q'], 'o', 'n'), 'around', undefined);
  forgetProductHistoryCursors('s');
  const [segment] = productTranscriptSnapshot('s')?.segments ?? [];
  assert.deepEqual(segment, { items: [item('p'), item('q')] });
});

test('a completed body follows its item across the view and pages until a new epoch', () => {
  resetProductSessionViews();
  const output = item('out', { text: 'tail', textOffset: 4, totalTextLength: 8 });
  replaceProductSessionView(view([output], 1));
  installProductItemContent('s', output, 'text', 'headtail');
  replaceProductSessionView(view([output], 2));
  assert.equal(productTranscriptSnapshot('s')?.items[0]?.text, 'headtail');
  replaceProductSessionView(view(['next'], 3));
  installProductHistoryPage('s', { items: [output, item('next')] }, 'newest', 'e1');
  assert.equal(productTranscriptSnapshot('s')?.items[0]?.text, 'headtail');
  replaceProductSessionView(view([{ ...output, outputState: 'draft' }], 4, 'e2'));
  assert.equal(productTranscriptSnapshot('s')?.items[0]?.text, 'tail');
});

test('a tool input body completes a saved page and a reply for a removed item is ignored', () => {
  resetProductSessionViews();
  const tool = item('tool', {
    type: 'tool',
    tool: { callId: 'c', name: 'write', status: 'success', inputText: '{', totalInputLength: 4 },
  });
  installProductHistoryPage('s', { items: [tool] }, 'newest', undefined);
  installProductItemContent('s', tool, 'input', '{}{}');
  assert.equal(productTranscriptSnapshot('s')?.items[0]?.tool?.inputText, '{}{}');
  installProductItemContent('s', item('gone'), 'text', 'late');
  assert.deepEqual(ids(), ['tool']);
  resetProductSessionViews('s');
  assert.equal(productTranscriptSnapshot('s'), undefined);
});

test('removing a session releases its SDK transcript and full bodies', () => {
  resetProductSessionViews();
  replaceProductSessionView({ ...view(['output'], 1), sessionId: 'removed' });
  useAppStore.getState().removeSession('removed');
  assert.equal(productTranscriptSnapshot('removed'), undefined);
});
