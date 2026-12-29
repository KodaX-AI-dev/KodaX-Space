import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SessionSearchIndex, indexRow, searchableMessages } from './session-search-index.js';

test('indexes only ordinary user and assistant text', () => {
  const texts = searchableMessages([
    { role: 'user', content: 'hello' },
    {
      role: 'assistant',
      content: [
        { type: 'text', text: 'world' },
        { type: 'thinking', thinking: 'secret' },
      ],
    },
    { role: 'system', content: 'private' },
    { role: 'user', _synthetic: true, content: 'injected' },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tool', content: 'ignored' }] },
  ]);
  assert.deepEqual(texts, [
    { role: 'user', text: 'hello' },
    { role: 'assistant', text: 'world' },
  ]);
});
test('index handles mixed CJK, replacements, deletion and unchanged revisions', (t) => {
  const db = new SessionSearchIndex(':memory:');
  t.after(() => db.close());
  const input = [
    { id: 'a', stamp: '1' },
    { id: 'b', stamp: '2' },
  ];
  assert.equal(db.reconcile(input, false).length, 2);
  db.replace(input[0]!, ['KVoice语音分段']);
  db.replace(input[1]!, ['C++ 中文语音']);
  assert.equal(db.reconcile(input, false).length, 0);
  assert.deepEqual(new Set(db.match('语音')), new Set(['a', 'b']));
  assert.deepEqual(db.match('oICe'), ['a']);
  assert.deepEqual(db.match('中文'), ['b']);
  const changed = [{ id: 'b', stamp: '3' }];
  assert.deepEqual(db.reconcile(changed, true), changed);
  assert.deepEqual(db.match('语音'), []);
  db.replace(changed[0]!, ['new text']);
  assert.deepEqual(db.match('new'), ['b']);
  db.remove('b');
  assert.deepEqual(db.match('new'), []);
});

test('a reopened index reuses file stamps containing null separators and detects an equal-size rewrite', async (t) => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const dir = await mkdtemp(join(tmpdir(), 'space-fts-'));
  const file = join(dir, 'index.sqlite');
  t.after(() => rm(dir, { recursive: true, force: true }));
  const source = { id: 'x', stamp: 'file.jsonl\x0012\x00200' };
  const db = new SessionSearchIndex(file);
  db.replace(source, ['语音']);
  db.close();
  const next = new SessionSearchIndex(file);
  try {
    assert.deepEqual(next.reconcile([source], true), []);
    assert.deepEqual(next.match('语音'), ['x']);
    const changed = { ...source, stamp: source.stamp + '1' };
    assert.deepEqual(next.reconcile([changed], true), [changed]);
    assert.deepEqual(next.match('语音'), []);
  } finally {
    next.close();
  }
});

test('a batch replaces old terms and commits its source stamps together', () => {
  const db = new SessionSearchIndex(':memory:');
  try {
    const first = { id: 'first', stamp: '1' };
    const second = { id: 'second', stamp: '2' };
    db.replace(first, ['obsolete']);
    const updated = { ...first, stamp: '3' };
    db.replaceMany([indexRow(updated, ['共同关键词']), indexRow(second, ['共同关键词'])]);
    assert.deepEqual(db.match('obsolete'), []);
    assert.deepEqual(new Set(db.match('共同')), new Set(['first', 'second']));
    assert.deepEqual(db.reconcile([updated, second], true), []);
  } finally {
    db.close();
  }
});

test('rebuilds only a corrupt disposable index and can search it again', async (t) => {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = await mkdtemp(join(tmpdir(), 'space-corrupt-index-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'session-search-v1.sqlite');
  await writeFile(file, 'bad header'.repeat(100));
  const db = new SessionSearchIndex(file);
  try {
    db.replace({ id: 'new', stamp: '2' }, ['你好']);
    assert.deepEqual(db.match('你好'), ['new']);
  } finally {
    db.close();
  }
});

test('body terms may be separated or reordered but must occur in one message', async () => {
  const { matchMessage } = await import('./session-search-index.js');
  const texts = searchableMessages([
    { role: 'user', content: '语音处理时如何分段 C++' },
    { role: 'assistant', content: '分段' },
  ]);
  assert.deepEqual(matchMessage(texts, '分段 语音'), {
    role: 'user',
    snippet: '语音处理时如何分段 C++',
  });
  assert.equal(matchMessage(texts, 'c++')?.role, 'user');
  assert.equal(matchMessage(texts, 'c#'), undefined);
  assert.equal(
    matchMessage(
      searchableMessages([
        { role: 'user', content: '语音' },
        { role: 'assistant', content: '分段' },
      ]),
      '语音 分段',
    ),
    undefined,
  );
});
