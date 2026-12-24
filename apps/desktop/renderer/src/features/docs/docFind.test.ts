import assert from 'node:assert/strict';
import test from 'node:test';
import { applyDocChanges, type Doc, type DocBlock } from '@kodax-space/space-ipc-schema';
import { docDiff } from './docDiff.js';
import { findInDoc, replaceInDoc } from './docFind.js';

const blocks: readonly DocBlock[] = [
  { type: 'text', id: 'b1', runs: [{ text: '门店', bold: true }, { text: '收入，门店客流' }] },
  {
    ...{ type: 'table', id: 'b2' },
    rows: [
      [[{ text: '渠道' }], [{ text: 'Q3' }]],
      [[{ text: '线下门店' }], [{ text: '12' }]],
    ],
  },
  {
    ...{ type: 'chart', id: 'b3', chart: 'bar', categories: ['A'], caption: '门店月收入' },
    series: [{ name: 'S', values: [1] }],
  },
];

test('words are found in lines, cells and captions, and replaced without losing their looks', () => {
  const hits = findInDoc(blocks, '门店', false);
  assert.deepEqual(
    hits.map(({ block, part, start }) => [block, part, start]),
    [
      ['b1', 0, 0],
      ['b1', 0, 5],
      ['b2', 2, 2],
      ['b3', 0, 0],
    ],
  );
  const doc: Doc = { version: 1, title: 'D', style: 'plain', blocks: [...blocks] };
  const [line, table, chart] = applyDocChanges(doc, replaceInDoc(blocks, hits, 2, '店铺')).blocks;
  assert.deepEqual(line, {
    ...{ type: 'text', id: 'b1' },
    runs: [{ text: '店铺', bold: true }, { text: '收入，店铺客流' }],
  });
  assert.ok(table?.type === 'table' && chart?.type === 'chart');
  assert.deepEqual(table.rows[1], [[{ text: '线下店铺' }], [{ text: '12' }]]);
  assert.equal(chart.caption, '店铺月收入');
  assert.equal(findInDoc(blocks, 'q3', false).length, 1);
  assert.equal(findInDoc(blocks, 'q3', true).length, 0);
});

test('a comparison names what went and what came, or shows both when little is left', () => {
  assert.deepEqual(docDiff('收入增长 6.2%。', '收入增长 6.5%。'), [
    { kind: 'same', text: '收入增长 ' },
    { kind: 'gone', text: '6.2%' },
    { kind: 'new', text: '6.5%' },
    { kind: 'same', text: '。' },
  ]);
  assert.deepEqual(docDiff('一段很长的旧文字，讲的是门店', '电商领先'), [
    { kind: 'gone', text: '一段很长的旧文字，讲的是门店' },
    { kind: 'new', text: '电商领先' },
  ]);
});
