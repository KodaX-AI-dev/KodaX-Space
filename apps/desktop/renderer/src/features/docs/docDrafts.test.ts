import assert from 'node:assert/strict';
import test from 'node:test';
import { blockWords, parseDoc, type Doc, type DocBlock } from '@kodax-space/space-ipc-schema';
import {
  changeDoc,
  docSaved,
  openDoc,
  setAgentWriting,
  typeDoc,
  undoChange,
  useDocDrafts,
  watchTyping,
} from './docDrafts.js';

const line = (id: string, text: string): DocBlock => ({ type: 'text', id, runs: [{ text }] });
const doc = (...blocks: DocBlock[]): Doc => ({ version: 1, title: 'D', style: 'plain', blocks });

/** The artifact store as the page sees it: refuses a save made from an older version. */
function fakeStore(id: string, first: Doc) {
  const versions = [JSON.stringify(first)];
  /** What happens while the other version is on its way. */
  const during: { read?: () => void } = {};
  const bridge = {
    invoke: async (channel: string, input: Record<string, unknown>) => {
      await Promise.resolve();
      const version = versions.length;
      if (channel === 'artifact.read') during.read?.();
      if (channel === 'artifact.read')
        return { ok: true, data: { version, content: versions.at(-1) } };
      const { baseVersion, amend, content } = input as {
        baseVersion: number;
        amend: boolean;
        content: string;
      };
      if (baseVersion !== version) return { ok: true, data: { id, version, outdated: true } };
      if (amend) versions[version - 1] = content;
      else versions.push(content);
      return { ok: true, data: { id, version: versions.length } };
    },
  };
  Object.assign(globalThis, { window: { kodaxSpace: bridge } });
  const said = (): string[] => parseDoc(versions.at(-1)!)!.blocks.map(blockWords);
  return { versions, during, said };
}
const draft = (id: string) => useDocDrafts.getState().drafts[id]!;

test('typing is one version, however often it is stored', async () => {
  const { versions, said } = fakeStore('one', doc(line('b1', 'a'), line('b2', 'b')));
  openDoc('one', 's', 1, versions[0]!);
  typeDoc('one', [{ op: 'put', block: line('b1', 'a1') }]);
  typeDoc('one', [{ op: 'put', block: line('b1', 'a12') }]);
  await docSaved('one');
  typeDoc('one', [{ op: 'put', block: line('b2', 'b1') }]);
  await docSaved('one');
  assert.deepEqual(said(), ['a12', 'b1']);
  assert.equal(versions.length, 2);
  // The editor has it already, so it is not told to show it.
  assert.equal(draft('one').turn, 1);
});

test('what is typed while the agent writes elsewhere lands on top of its version', async () => {
  const { versions, said } = fakeStore('two', doc(line('b1', 'a'), line('b2', 'b')));
  openDoc('two', 's', 1, versions[0]!);
  setAgentWriting('two', false);
  setAgentWriting('two', true);
  versions.push(JSON.stringify(doc(line('b1', 'a'), line('b2', 'B by the agent'))));
  typeDoc('two', [{ op: 'put', block: line('b1', 'mine') }]);
  await docSaved('two');
  assert.deepEqual(said(), ['mine', 'B by the agent']);
  // The agent's part is there to be gone over, and can be put back alone.
  assert.deepEqual(Object.keys(draft('two').changed), ['b2']);
  undoChange('two', 'b2');
  await docSaved('two');
  assert.deepEqual(said(), ['mine', 'b']);
  assert.deepEqual(draft('two').changed, {});
});

test('what the editor still holds is stored before anything else changes the document', async () => {
  const { versions, said } = fakeStore('three', doc(line('b1', 'a')));
  openDoc('three', 's', 1, versions[0]!);
  let held = true;
  const stop = watchTyping('three', () => {
    if (held) typeDoc('three', [{ op: 'put', block: line('b1', 'just typed') }]);
    held = false;
  });
  changeDoc('three', [{ op: 'comment', block: 'b1', quote: 'typed', text: 'why?' }]);
  await docSaved('three');
  stop();
  assert.deepEqual(said(), ['just typed']);
  assert.equal(draft('three').doc.comments?.[0]?.quote, 'typed');
});

test('sections written for the first time are not changes to go over', () => {
  const planned = doc(line('b1', 'a'), { type: 'pending', id: 'b2', about: 'x' });
  openDoc('four', 's', 1, JSON.stringify(planned));
  openDoc('four', 's', 2, JSON.stringify(doc(line('b1', 'a'), line('b2', 'x'), line('b3', 'y'))));
  assert.deepEqual(draft('four').changed, {});
  openDoc('four', 's', 3, JSON.stringify(doc(line('b1', 'a!'), line('b2', 'x'), line('b4', 'z'))));
  assert.deepEqual(Object.keys(draft('four').changed), ['b1', 'b4']);
  // A second change in the same answer adds to the first, which is still compared with the start.
  openDoc('four', 's', 4, JSON.stringify(doc(line('b1', 'a!!'), line('b2', 'X'), line('b4', 'z'))));
  assert.deepEqual(draft('four').changed, {
    ...{ b1: line('b1', 'a'), b2: line('b2', 'x'), b4: null },
  });
});

test('what is typed while the other version is on its way is kept too', async () => {
  const { versions, during, said } = fakeStore('late', doc(line('b1', 'a'), line('b2', 'b')));
  openDoc('late', 's', 1, versions[0]!);
  versions.push(JSON.stringify(doc(line('b1', 'a'), line('b2', 'b'), line('b3', 'agent'))));
  typeDoc('late', [{ op: 'put', block: line('b1', 'one') }]);
  during.read = () => void typeDoc('late', [{ op: 'put', block: line('b2', 'two') }]);
  await docSaved('late');
  assert.deepEqual(said(), ['one', 'two', 'agent']);
});
