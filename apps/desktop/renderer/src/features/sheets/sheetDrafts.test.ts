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
  const bridge = {
    invoke: async (channel: string, input: Record<string, unknown>) => {
      await Promise.resolve();
      const version = versions.length;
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
  return { versions, agent, stored: () => parseBook(versions.at(-1)!)! };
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
