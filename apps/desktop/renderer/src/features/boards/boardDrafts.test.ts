import assert from 'node:assert/strict';
import test from 'node:test';
import type { Board, BoardItem } from '@kodax-space/space-ipc-schema';
import {
  boardSaved,
  changeBoard,
  openBoard,
  redoBoard,
  setAgentWorking,
  undoBoard,
  useBoardDrafts,
} from './boardDrafts.js';

const note = (id: string, text: string): BoardItem => ({
  ...{ type: 'note', id, text, color: 'yellow' },
  ...{ x: 0, y: 0, w: 172, h: 112 },
});
const board = (...items: readonly BoardItem[]): Board => ({
  ...{ version: 1, title: '板', style: 'clear', items: [...items] },
});

/** The artifact store as the page sees it: refuses a save made from an older version. */
function fakeStore(id: string, first = board(note('a', '一'), note('b', '二'))) {
  const versions = [JSON.stringify(first)];
  const amends: boolean[] = [];
  const bridge = {
    invoke: async (channel: string, input: Record<string, unknown>) => {
      await Promise.resolve();
      const version = versions.length;
      if (channel === 'artifact.read')
        return { ok: true, data: { version, content: versions.at(-1) } };
      if (input.baseVersion !== version) return { ok: true, data: { id, version, outdated: true } };
      amends.push(input.amend === true);
      if (input.amend) versions[version - 1] = input.content as string;
      else versions.push(input.content as string);
      return { ok: true, data: { id, version: versions.length } };
    },
  };
  (globalThis as { window?: unknown }).window = { kodaxSpace: bridge };
  openBoard(id, 's', 1, versions[0]!);
  const said = (content: string): string[] =>
    (JSON.parse(content) as Board).items.map((item) => ('text' in item ? (item.text ?? '') : ''));
  return { versions, amends, said };
}
const now = (id: string): Board => useBoardDrafts.getState().drafts[id]!.board;
const words = (id: string): string[] =>
  now(id).items.map((item) => ('text' in item ? (item.text ?? '') : ''));

test('one sitting is one new version, however much is done in it', async () => {
  const { versions, said } = fakeStore('one');
  changeBoard('one', [{ op: 'text', item: 'a', text: '一一' }]);
  await boardSaved('one');
  changeBoard('one', [{ op: 'put', items: [note('c', '三')] }]);
  undoBoard('one');
  assert.deepEqual(words('one'), ['一一', '二']);
  redoBoard('one');
  await boardSaved('one');
  assert.equal(versions.length, 2);
  assert.deepEqual(said(versions[1]!), ['一一', '二', '三']);
});

test('what is done while the agent works goes onto its version, and neither is lost', async () => {
  const { versions, said } = fakeStore('two');
  setAgentWorking('two', true);
  versions.push(JSON.stringify(board(note('a', '一'), note('b', '改过'), note('i9', '新的'))));
  changeBoard('two', [{ op: 'put', items: [note('h1', '我的')] }]);
  await boardSaved('two');
  assert.deepEqual(said(versions.at(-1)!), ['一', '改过', '新的', '我的']);
  assert.deepEqual(words('two'), ['一', '改过', '新的', '我的']);
  setAgentWorking('two', false);
});

test('what the agent has put there is known as new, and what was there is not', () => {
  fakeStore('three');
  openBoard(
    'three',
    's',
    2,
    JSON.stringify(board(note('a', '一'), note('b', '二'), note('i3', '三'))),
  );
  assert.deepEqual(useBoardDrafts.getState().drafts.three!.fresh, ['i3']);
  undoBoard('three');
  assert.deepEqual(words('three'), ['一', '二']);
});

test('more than can be stored is refused at once, and taking away still works', async () => {
  const long = '字'.repeat(3900);
  const many = Array.from({ length: 88 }, (_, at) => note(`n${at}`, long));
  const { versions } = fakeStore('four', board(...many));
  assert.equal(
    changeBoard('four', [{ op: 'put', items: [note('x', long), note('y', long)] }]),
    null,
  );
  assert.equal(now('four').items.length, 88);
  assert.ok(changeBoard('four', [{ op: 'remove', items: ['n0'] }]));
  await boardSaved('four');
  assert.equal(versions.length, 2);
});
