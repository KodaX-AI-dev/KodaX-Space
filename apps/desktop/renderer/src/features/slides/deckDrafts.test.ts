import assert from 'node:assert/strict';
import test from 'node:test';
import type { SlideDeck } from '@kodax-space/space-ipc-schema';
import {
  changeDeck,
  deckSaved,
  openDeck,
  redoDeck,
  seePage,
  setAgentWorking,
  undoDeck,
  useDeckDrafts,
} from './deckDrafts.js';
import { useSlideSelection } from './slideSelection.js';

const text = (id: string, words: string) =>
  ({
    type: 'text',
    id,
    x: 96,
    y: 96,
    w: 600,
    h: 80,
    text: words,
    size: 40,
    bold: false,
    color: 'ink',
    align: 'left',
    font: 'heading',
  }) as const;
const deck = (title: string, body = 'b'): SlideDeck => ({
  version: 1,
  title: 'D',
  style: 'mist',
  pages: [{ id: 'p1', layout: 'points', elements: [text('title', title), text('body', body)] }],
});

/** The artifact store as the page sees it: refuses a save made from an older version. */
function fakeStore(id: string) {
  const versions = [JSON.stringify(deck('A'))];
  const writes: { baseVersion: number; amend: boolean }[] = [];
  const state: { failing: boolean; reading?: () => void } = { failing: false };
  const bridge = {
    invoke: async (channel: string, input: Record<string, unknown>) => {
      await Promise.resolve();
      if (state.failing) return { ok: false, error: { message: 'disk full' } };
      const version = versions.length;
      if (channel === 'artifact.read') state.reading?.();
      if (channel === 'artifact.read')
        return { ok: true, data: { version, content: versions.at(-1) } };
      const { baseVersion, amend, content } = input as {
        baseVersion: number;
        amend: boolean;
        content: string;
      };
      writes.push({ baseVersion, amend });
      if (baseVersion !== version) return { ok: true, data: { id, version, outdated: true } };
      if (amend) versions[version - 1] = content;
      else versions.push(content);
      return { ok: true, data: { id, version: versions.length } };
    },
  };
  (globalThis as { window?: unknown }).window = { kodaxSpace: bridge };
  openDeck(id, 's', 1, versions[0]!);
  const words = (version: number): string[] =>
    (JSON.parse(versions[version - 1]!) as SlideDeck).pages[0]!.elements.map((element) =>
      element.type === 'text' ? element.text : '',
    );
  return { versions, writes, state, words };
}
const say = (id: string, element: string, words: string) =>
  changeDeck(id, [{ op: 'text', page: 'p1', element, text: words }]);
const shown = (id: string): string[] =>
  useDeckDrafts
    .getState()
    .drafts[
      id
    ]!.deck.pages[0]!.elements.map((element) => (element.type === 'text' ? element.text : ''));

test('one sitting is one new version, however many edits and undos it has', async () => {
  const store = fakeStore('one');
  say('one', 'title', 'B');
  await deckSaved('one');
  say('one', 'title', 'C');
  say('one', 'body', 'c');
  await deckSaved('one');
  assert.equal(store.versions.length, 2);
  assert.deepEqual(
    [store.words(1), store.words(2)],
    [
      ['A', 'b'],
      ['C', 'c'],
    ],
  );
  undoDeck('one');
  undoDeck('one');
  await deckSaved('one');
  assert.deepEqual(store.words(2), ['B', 'b']);
  redoDeck('one');
  await deckSaved('one');
  assert.deepEqual([store.versions.length, store.words(2)], [2, ['C', 'b']]);
});

test('once the agent works again, hand edits start a version it has not read', async () => {
  const store = fakeStore('seal');
  say('seal', 'title', 'B');
  await deckSaved('seal');
  setAgentWorking('seal', true);
  say('seal', 'title', 'C');
  await deckSaved('seal');
  say('seal', 'title', 'D');
  await deckSaved('seal');
  setAgentWorking('seal', false);
  assert.deepEqual(
    store.writes.map((write) => write.amend),
    [false, false, false],
  );
  assert.equal(store.versions.length, 4);
});

test('an edit made while the agent saved lands on top of what the agent did', async () => {
  const store = fakeStore('race');
  store.versions.push(JSON.stringify(deck('from the agent')));
  say('race', 'body', 'by hand');
  await deckSaved('race');
  assert.deepEqual(store.words(3), ['from the agent', 'by hand']);
  assert.deepEqual(shown('race'), ['from the agent', 'by hand']);
  // Undo takes back the hand edit first, and only then what the agent did.
  undoDeck('race');
  assert.deepEqual(shown('race'), ['from the agent', 'b']);
  await deckSaved('race');
});

test('an edit to something the agent has just removed is dropped, not forced', async () => {
  const store = fakeStore('gone');
  const without = deck('A');
  store.versions.push(
    JSON.stringify({
      ...without,
      pages: [{ ...without.pages[0]!, elements: [text('title', 'kept')] }],
    }),
  );
  say('gone', 'body', 'late');
  await deckSaved('gone');
  assert.deepEqual([shown('gone'), store.versions.length], [['kept'], 2]);
});

test('a failed save keeps the edit, and the next one saves both', async () => {
  const store = fakeStore('fail');
  store.state.failing = true;
  say('fail', 'title', 'B');
  await deckSaved('fail');
  assert.deepEqual([store.versions.length, shown('fail')], [1, ['B', 'b']]);
  store.state.failing = false;
  say('fail', 'body', 'c');
  await deckSaved('fail');
  assert.deepEqual(store.words(2), ['B', 'c']);
});

test('the selection follows hand edits and is dropped when the agent changed the deck', async () => {
  fakeStore('sel');
  const view = { sessionId: 's', artifactId: 'sel', version: 1, pageId: 'p1', pageNumber: 1 };
  const { look, pick } = useSlideSelection.getState();
  const now = () => {
    const state = useSlideSelection.getState();
    return [state.view?.version, state.picked];
  };
  look(view);
  pick([{ id: 'title', current: 'A' }]);
  say('sel', 'title', 'B');
  await deckSaved('sel');
  assert.deepEqual(now(), [2, [{ id: 'title', current: 'B' }]]);
  // The echo of the save just made changes nothing; a version from the agent does.
  openDeck('sel', 's', 2, JSON.stringify(deck('an older echo')));
  assert.deepEqual(shown('sel'), ['B', 'b']);
  openDeck('sel', 's', 3, JSON.stringify(deck('from the agent')));
  assert.deepEqual(shown('sel'), ['from the agent', 'b']);
  assert.deepEqual(now(), [3, []]);
});

test('what the agent changed is marked until its page has been looked at', () => {
  const fresh = () => useDeckDrafts.getState().drafts.marks!.fresh;
  const first = deck('A');
  openDeck('marks', 's', 1, JSON.stringify({ ...first, coming: ['B'] }));
  assert.deepEqual(fresh(), ['p1']);
  seePage('marks', 'p1');
  assert.deepEqual(fresh(), []);
  const second = { ...first.pages[0]!, id: 'p2' };
  openDeck(
    'marks',
    's',
    2,
    JSON.stringify({ ...deck('changed'), pages: [...deck('changed').pages, second] }),
  );
  assert.deepEqual(fresh(), ['p1', 'p1/title', 'p2']);
  seePage('marks', 'p1');
  assert.deepEqual(fresh(), ['p2']);
});

test('what is done while the other version is on its way is kept too', async () => {
  const store = fakeStore('late');
  store.versions.push(JSON.stringify({ ...deck('A'), title: 'By the agent' }));
  say('late', 'title', 'one');
  store.state.reading = () => void say('late', 'body', 'two');
  await deckSaved('late');
  assert.deepEqual(store.words(store.versions.length), ['one', 'two']);
});
