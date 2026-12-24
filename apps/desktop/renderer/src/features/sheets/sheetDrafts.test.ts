import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applySheetChanges,
  bookText,
  parseBook,
  parseCell,
  type SheetBook,
  type SheetChange,
} from '@kodax-space/space-ipc-schema';
import {
  acceptSheet,
  bookSaved,
  changeBook,
  openBook,
  putBack,
  redoBook,
  setAgentCounting,
  undoBook,
  useSheetDrafts,
} from './sheetDrafts.js';

const START: SheetBook = applySheetChanges(
  {
    ...{ version: 1, title: '表', style: 'blue', looks: [{}] },
    tabs: [
      { id: 's1', name: '甲', shape: 0, cells: [] },
      { id: 's2', name: '乙', shape: 0, cells: [] },
    ],
  },
  [
    {
      op: 'write',
      tab: 's1',
      at: 'A1',
      rows: [
        ['a', 1],
        ['b', 2],
        ['c', 3],
      ],
    },
  ],
);
const write = (at: string, value: string | number, tab = 's1'): SheetChange => ({
  ...{ op: 'write', tab, at, rows: [[value]] },
});

/** The artifact store as the page sees it: refuses a save made from an older version. */
function fakeStore(first: SheetBook) {
  const versions = [bookText(first)];
  /** What happens while a call is under way. */
  const during: Record<string, (() => void) | undefined> = {};
  const bridge = {
    invoke: async (channel: string, input: Record<string, unknown>) => {
      await Promise.resolve();
      const [act, version] = [during[channel], versions.length];
      during[channel] = undefined;
      act?.();
      if (channel === 'artifact.read')
        return { ok: true, data: { version, content: versions.at(-1) } };
      const { baseVersion, amend, content } = input as {
        baseVersion: number;
        amend: boolean;
        content: string;
      };
      if (baseVersion !== version) return { ok: true, data: { id: 'x', version, outdated: true } };
      if (amend) versions[version - 1] = content;
      else versions.push(content);
      return { ok: true, data: { id: 'x', version: versions.length } };
    },
  };
  Object.assign(globalThis, { window: { kodaxSpace: bridge } });
  const agent = (...changes: SheetChange[]): void => {
    versions.push(bookText(applySheetChanges(parseBook(versions.at(-1)!)!, changes)));
  };
  return { versions, during, agent, stored: () => parseBook(versions.at(-1)!)! };
}
const draft = (id: string) => useSheetDrafts.getState().drafts[id]!;
const valueIn = (book: SheetBook, name: string, tab = 0) => {
  const { r, c } = parseCell(name)!;
  return book.tabs[tab]!.cells[r]?.[c]?.v;
};

test('editing is one version, however often it is stored, and can be undone and redone', async () => {
  const { versions, stored } = fakeStore(START);
  openBook('one', 's', 1, versions[0]!);
  assert.equal(changeBook('one', [write('A1', 'x')]), null);
  changeBook('one', [write('B1', 9)]);
  await bookSaved('one');
  changeBook('one', [write('B2', 8)]);
  await bookSaved('one');
  assert.equal(versions.length, 2);
  assert.deepEqual([valueIn(stored(), 'A1'), valueIn(stored(), 'B2')], ['x', 8]);
  undoBook('one');
  undoBook('one');
  await bookSaved('one');
  assert.deepEqual(
    [valueIn(stored(), 'A1'), valueIn(stored(), 'B1'), valueIn(stored(), 'B2')],
    ['x', 1, 2],
  );
  redoBook('one');
  await bookSaved('one');
  assert.equal(valueIn(stored(), 'B1'), 9);
  assert.match(changeBook('one', [write('A1', '=SUM(')])!, /cannot be read/);
});

test('what is typed while the agent works elsewhere lands on top of its version', async () => {
  const { versions, agent, stored } = fakeStore(START);
  openBook('two', 's', 1, versions[0]!);
  setAgentCounting('two', false);
  setAgentCounting('two', true);
  agent(write('B3', 30));
  changeBook('two', [write('A1', 'mine')]);
  await bookSaved('two');
  assert.deepEqual([valueIn(stored(), 'A1'), valueIn(stored(), 'B3')], ['mine', 30]);
  assert.deepEqual(draft('two').changed!.tabs, { s1: ['B3'] });
});

test('an edit is not put on other rows than it was meant for', async () => {
  const { versions, agent, stored } = fakeStore(START);
  openBook('three', 's', 1, versions[0]!);
  agent({ op: 'insert_rows', tab: 's1', at: 1, count: 2 });
  changeBook('three', [write('A1', 'mine')]);
  await bookSaved('three');
  assert.equal(valueIn(stored(), 'A1'), undefined);
  assert.equal(valueIn(stored(), 'A3'), 'a');
});

test('own rows put in meanwhile do not stand in the way of saving', async () => {
  const { versions, agent, stored } = fakeStore(START);
  openBook('four', 's', 1, versions[0]!);
  agent(write('A1', 'agent', 's2'));
  changeBook('four', [{ op: 'insert_rows', tab: 's1', at: 1, count: 1 }]);
  changeBook('four', [write('A1', 'top')]);
  await bookSaved('four');
  assert.deepEqual(
    [valueIn(stored(), 'A1'), valueIn(stored(), 'A2'), valueIn(stored(), 'A1', 1)],
    ['top', 'a', 'agent'],
  );
});

test('what the agent changed can be put back cell by cell, or all at once', async () => {
  const { versions, agent, stored } = fakeStore(START);
  openBook('five', 's', 1, versions[0]!);
  agent(write('B1', 100), write('B2', 200), write('A1', 'new', 's2'));
  openBook('five', 's', 2, versions[1]!);
  assert.deepEqual(draft('five').changed!.tabs, { s1: ['B1', 'B2'], s2: ['A1'] });
  // Typing over one of them settles it.
  changeBook('five', [write('B2', 222)]);
  assert.deepEqual(draft('five').changed!.tabs, { s1: ['B1'], s2: ['A1'] });
  putBack('five', { tab: 's1', cell: 'B1' });
  assert.deepEqual(draft('five').changed!.tabs, { s2: ['A1'] });
  putBack('five');
  await bookSaved('five');
  assert.deepEqual(
    [valueIn(stored(), 'B1'), valueIn(stored(), 'B2'), valueIn(stored(), 'A1', 1)],
    [1, 222, undefined],
  );
  assert.equal(draft('five').changed, null);
});

test('rows the agent put in are taken back as a whole, and accepting keeps them', () => {
  const { versions, agent } = fakeStore(START);
  openBook('six', 's', 1, versions[0]!);
  agent({ op: 'insert_rows', tab: 's1', at: 1, count: 1 }, write('A1', 'head'));
  openBook('six', 's', 2, versions[1]!);
  assert.deepEqual(draft('six').changed!.tabs, { s1: null });
  putBack('six');
  assert.equal(valueIn(draft('six').book, 'A1'), 'a');
  agent(write('A1', 'again'));
  openBook('seven', 's', 1, versions[0]!);
  openBook('seven', 's', 3, versions[2]!);
  acceptSheet('seven');
  assert.equal(draft('seven').changed, null);
  assert.equal(valueIn(draft('seven').book, 'A1'), 'again');
});

test('tables that come and go are undone as well', async () => {
  const { versions, stored } = fakeStore(START);
  openBook('eight', 's', 1, versions[0]!);
  changeBook('eight', [{ op: 'remove_tab', tab: 's2' }]);
  await bookSaved('eight');
  assert.equal(stored().tabs.length, 1);
  undoBook('eight');
  await bookSaved('eight');
  assert.deepEqual(
    stored().tabs.map((tab) => tab.name),
    ['甲', '乙'],
  );
});

test('what is typed while the other version is on its way is kept too', async () => {
  const { versions, agent, stored, during } = fakeStore(START);
  openBook('nine', 's', 1, versions[0]!);
  agent(write('B3', 30));
  changeBook('nine', [write('A1', 'one')]);
  during['artifact.read'] = () => void changeBook('nine', [write('A2', 'two')]);
  await bookSaved('nine');
  assert.deepEqual(
    ['A1', 'A2', 'B3'].map((name) => valueIn(stored(), name)),
    ['one', 'two', 30],
  );
});

test('undoing while the agent saves takes back only what was undone', async () => {
  const { versions, agent, stored } = fakeStore(START);
  openBook('ten', 's', 1, versions[0]!);
  changeBook('ten', [write('A1', 'mine')]);
  await bookSaved('ten');
  agent(write('B3', 30), { op: 'size', tab: 's1', sizes: { A: 222 } });
  undoBook('ten');
  await bookSaved('ten');
  assert.deepEqual([valueIn(stored(), 'A1'), valueIn(stored(), 'B3')], ['a', 30]);
  assert.equal(stored().tabs[0]!.widths![0], 222);
});

test('rows that move in one table do not cost the edits in another', async () => {
  const { versions, agent, stored } = fakeStore(START);
  openBook('eleven', 's', 1, versions[0]!);
  agent({ op: 'insert_rows', tab: 's2', at: 1, count: 1 });
  changeBook('eleven', [write('A1', 'kept')]);
  changeBook('eleven', [write('A1', 'dropped', 's2')]);
  await bookSaved('eleven');
  assert.deepEqual([valueIn(stored(), 'A1'), valueIn(stored(), 'A1', 1)], ['kept', undefined]);
});

test('a table brought back while its removal is being stored stays', async () => {
  const { versions, stored, during } = fakeStore(START);
  openBook('twelve', 's', 1, versions[0]!);
  changeBook('twelve', [{ op: 'remove_tab', tab: 's2' }]);
  during['artifact.create'] = () => undoBook('twelve');
  await bookSaved('twelve');
  assert.equal(stored().tabs.length, 2);
});

test('an edit that could not be stored is stored with the next try', async () => {
  const { versions, stored, during } = fakeStore(START);
  openBook('thirteen', 's', 1, versions[0]!);
  changeBook('thirteen', [write('A1', 'late')]);
  during['artifact.create'] = () => {
    throw new Error('disk full');
  };
  assert.equal(await bookSaved('thirteen'), false);
  assert.equal(await bookSaved('thirteen'), true);
  assert.equal(valueIn(stored(), 'A1'), 'late');
});

test('own edits are neither taken for the agent’s nor lost by putting those back', async () => {
  const { versions, agent } = fakeStore(START);
  const cells = (name: string) => draft('fourteen').changed?.tabs[name];
  openBook('fourteen', 's', 1, versions[0]!);
  agent(write('B1', 100));
  openBook('fourteen', 's', 2, versions[1]!);
  changeBook('fourteen', [{ op: 'insert_rows', tab: 's1', at: 1, count: 1 }]);
  assert.deepEqual(cells('s1'), ['B2']);
  changeBook('fourteen', [write('A1', 'mine')]);
  await bookSaved('fourteen');
  agent(write('B4', 300));
  openBook('fourteen', 's', versions.length, versions.at(-1)!);
  assert.deepEqual(cells('s1'), ['B2', 'B4']);
  changeBook('fourteen', [write('A4', 'x')]);
  undoBook('fourteen');
  assert.deepEqual(cells('s1'), ['B2', 'B4']);
  putBack('fourteen');
  const { book, changed } = draft('fourteen');
  assert.deepEqual(
    ['A1', 'B2', 'B4'].map((name) => valueIn(book, name)),
    ['mine', 1, 3],
  );
  assert.equal(changed, null);
});

test('a table the agent rearranged and someone edited since is not put back over that', () => {
  const { versions, agent } = fakeStore(START);
  openBook('fifteen', 's', 1, versions[0]!);
  agent({ op: 'insert_rows', tab: 's1', at: 1, count: 1 });
  openBook('fifteen', 's', 2, versions[1]!);
  changeBook('fifteen', [write('A1', 'mine')]);
  putBack('fifteen');
  assert.equal(valueIn(draft('fifteen').book, 'A1'), 'mine');
  assert.deepEqual(draft('fifteen').changed!.tabs, { s1: null });
});

test('what the agent does while it is still making a workbook is not marked as a change', () => {
  const { versions, agent } = fakeStore(START);
  openBook('new', 's', 1, versions[0]!);
  setAgentCounting('new', true);
  agent(write('B1', 100));
  openBook('new', 's', 2, versions[1]!);
  assert.equal(draft('new').changed, null);
  setAgentCounting('new', false);
  setAgentCounting('new', true);
  agent(write('B2', 200));
  openBook('new', 's', 3, versions[2]!);
  assert.deepEqual(draft('new').changed!.tabs, { s1: ['B2'] });
});
