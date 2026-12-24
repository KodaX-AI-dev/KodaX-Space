import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyDocChanges,
  DocChangeError,
  docBlocks,
  docDifference,
  docIds,
  type DocChange,
} from './doc-changes.js';
import {
  DOC_MARKS,
  docBlockMarkdown,
  docMarkdown,
  docNumbers,
  docWordsMarkdown,
  parseDocMarkdown,
  parseDocWords,
} from './doc-markdown.js';
import {
  blockWords,
  docFeet,
  docSchema,
  parseDoc,
  plainWords,
  replaceInRuns,
  withFoot,
  type Doc,
  type DocBlock,
} from './docs.js';

const doc = (markdown: string): Doc => ({
  ...{ version: 1, title: 'Doc', style: 'plain' },
  blocks: docBlocks(markdown, docIds({ blocks: [] })),
});
const say = (blocks: readonly DocBlock[]): string[] =>
  blocks.map((block) => `${block.id} ${block.type} ${blockWords(block)}`);

test('emphasis works next to Chinese punctuation, and stays away from sums and names', () => {
  assert.deepEqual(parseDocWords('**“增长”**来自*老客户*，见[附件](https://a.b/c)。'), [
    { bold: true, text: '“增长”' },
    { text: '来自' },
    { italic: true, text: '老客户' },
    { text: '，见' },
    { link: 'https://a.b/c', text: '附件' },
    { text: '。' },
  ]);
  assert.deepEqual(parseDocWords('5*3*2 = 30, snake_case_name, a ** b'), [
    { text: '5*3*2 = 30, snake_case_name, a ** b' },
  ]);
  assert.deepEqual(parseDocWords('***both*** <u>line</u> ~~gone~~ `x*y`'), [
    { bold: true, italic: true, text: 'both' },
    { text: ' ' },
    { underline: true, text: 'line' },
    { text: ' ' },
    { strike: true, text: 'gone' },
    { text: ' ' },
    { code: true, text: 'x*y' },
  ]);
});

test('words come back from Markdown as they went in', () => {
  const texts = [
    'C:\\Users\\me and \\*',
    '*not* _this_ either',
    'a [b](c) d',
    '1 < 2, <u>, <br>',
    '~~ == `code`',
    ' spaces ',
    'two\nlines',
  ];
  for (const text of texts) {
    assert.equal(plainWords(parseDocWords(docWordsMarkdown([{ text }]))), text, text);
    const bold = parseDocWords(docWordsMarkdown([{ text: 'x ' }, { bold: true, text }]));
    assert.equal(plainWords(bold), `x ${text}`, text);
  }
});

test('blocks are read one line at a time', () => {
  const blocks = parseDocMarkdown(`# 季度汇报
{small right} 市场部 · 10 月
## 一、收入
甲方：山屿咖啡
乙方：某公司
- 门店
   - 华东
     1. 上海
- [x] 已核对
- [ ] 未核对
1. 第一
2、第二
> 第一句
> 第二句
> [!WARNING] 注意
| 渠道 | 收入 |
| --- | ---: |
| 门店 | **1,246** |
| 电商 | 1\\|2 |

---
[[toc]]
[[pagebreak]]
[[pending: 风险与应对]]
![门店照片](asset-1){60%}
3.5 倍增长`);
  assert.deepEqual(
    blocks.map((block) => ('level' in block ? `${block.type}${block.level}` : `${block.type}`)),
    [
      ...['heading0', 'text', 'heading1', 'text', 'text', 'item0', 'item1', 'item2', 'item0'],
      ...['item0', 'item0', 'item0', 'quote', 'table', 'rule', 'toc', 'break', 'pending'],
      ...['image', 'text'],
    ],
  );
  assert.deepEqual(blocks[1], {
    ...{ type: 'text', small: true, align: 'right' },
    runs: [{ text: '市场部 · 10 月' }],
  });
  const lists = blocks.flatMap((block) => (block.type === 'item' ? [block.list] : []));
  assert.deepEqual(lists, ['bullet', 'bullet', 'number', 'check', 'check', 'number', 'number']);
  const table = blocks.find((block) => block.type === 'table');
  assert.ok(table?.type === 'table');
  assert.deepEqual(table.aligns, ['left', 'right']);
  assert.deepEqual(table.rows[1]![1], [{ bold: true, text: '1,246' }]);
  assert.equal(plainWords(table.rows[2]![1]!), '1|2');
});

test('a label keeps its color, and a file for others has none of it', () => {
  const said = '==有风险=={red} 和 ==重点== 和 ==x=={pie}';
  const runs = parseDocWords(said);
  assert.deepEqual(
    runs.map(({ text, highlight }) => [text, highlight]),
    [
      ...[
        ['有风险', DOC_MARKS.red],
        [' 和 ', undefined],
        ['重点', DOC_MARKS.yellow],
      ],
      ...[
        [' 和 ', undefined],
        ['x', DOC_MARKS.yellow],
        ['{pie}', undefined],
      ],
    ],
  );
  assert.equal(docWordsMarkdown(runs), said);
  const { blocks } = doc('# T\n| a |\n| --- |\n| ==好=={green} |');
  assert.equal(docMarkdown(blocks), '# T\n\n| a |\n| --- |\n| 好 |\n');
});

test('a note, a quote and a chart keep what they are', () => {
  const [note, quote, chart] = parseDocMarkdown(
    '> [!TIP] Good\n\n> Said\n> twice\n\n```chart\n{"chart":"bar","categories":["A"],"series":[{"name":"S","values":[1]}]}\n```',
  );
  assert.deepEqual(note, { type: 'note', tone: 'good', runs: [{ text: 'Good' }] });
  assert.deepEqual(quote, { type: 'quote', runs: [{ text: 'Said\ntwice' }] });
  assert.equal(chart?.type, 'chart');
  assert.throws(() => parseDocMarkdown('```chart\n{"chart":"bar"}\n```'), /chart categories/);
  assert.throws(() => parseDocMarkdown('```chart\nnope\n```'), /one JSON object/);
});

test('a footnote stands behind a character, and stays when the words around it change', () => {
  const said = '收入^[不含税，见 \\[附表\\]] **增长**^[同比] 了';
  const runs = parseDocWords(said);
  assert.deepEqual(runs, [
    ...[{ text: '收' }, { text: '入', foot: '不含税，见 [附表]' }, { text: ' ' }],
    ...[{ bold: true, text: '增' }, { bold: true, text: '长', foot: '同比' }, { text: ' 了' }],
  ]);
  assert.equal(plainWords(runs), '收入 增长 了');
  assert.equal(docWordsMarkdown(runs), said);
  for (const foot of ['a [b](c) \\] ^[d', 'x\ny', '*q* `r`', '\\'])
    assert.equal(parseDocWords(docWordsMarkdown(withFoot([{ text: 'w' }], foot)))[0]!.foot, foot);
  // Without words before it there is nothing it could belong to.
  assert.deepEqual(parseDocWords('^[x] y'), [{ text: '^[x] y' }]);
  assert.deepEqual(parseDocWords('a^[x]^[y]'), [{ text: 'a', foot: 'x\ny' }]);
  assert.deepEqual(replaceInRuns(runs, 0, 2, '营收'), [
    ...[{ text: '营' }, { text: '收', foot: '不含税，见 [附表]' }],
    ...runs.slice(2),
  ]);
  const { blocks } = doc('a^[one]\n| h |\n| --- |\n| c^[two] |\n- d');
  assert.deepEqual(docFeet(blocks), [
    { block: 'b1', text: 'one' },
    { block: 'b2', text: 'two' },
  ]);
  assert.equal(
    docMarkdown(blocks),
    'a[^1]\n\n| h |\n| --- |\n| c[^2] |\n\n- d\n\n[^1]: one\n[^2]: two\n',
  );
});

test('code keeps its lines, its signs and its spaces', () => {
  const text = 'if (a) {\n  **b**\n}\n```\n# c';
  const [block] = doc(`\`\`\`\`js\n${text}\n\`\`\`\``).blocks;
  assert.deepEqual(block, { type: 'code', id: 'b1', runs: [{ text }] });
  assert.deepEqual(doc(docBlockMarkdown(block!)).blocks, [block]);
});

test('a document reads the same after it was written as Markdown', () => {
  const before = doc(
    '# T\n{center} mid\n1. a\n2. b\n   - c\n3. d\n\n> [!INFO] n\n\n| a | b |\n|---|:---:|\n| 1 | 2 |\n\n[[toc]]',
  );
  const numbers = docNumbers(before.blocks);
  const written = (blocks: readonly DocBlock[]): string =>
    blocks.map((block) => docBlockMarkdown(block, numbers.get(block.id))).join('\n');
  assert.deepEqual(doc(written(before.blocks)).blocks, before.blocks);
  const plain: DocBlock[] = [
    '1. not a list',
    '# not a heading',
    '- no',
    '> no',
    '{no}',
    '| no',
  ].map((text, at) => ({ type: 'text', id: `b${at + 1}`, runs: [{ text }] }));
  assert.deepEqual(doc(written(plain)).blocks, plain);
  assert.deepEqual([...docNumbers(before.blocks).values()], [1, 2, 3]);
  assert.equal(docBlockMarkdown(before.blocks[5]!, 3), '3. d');
});

test('the Markdown for a file has nothing in it that only Space understands', () => {
  const { blocks } = doc(
    [
      ...['# T', '{small center} sub', '> [!TIP] keep', '- a', '- b', '[[pagebreak]]', '[[toc]]'],
      ...['```chart', '{"chart":"bar","categories":["Q1"],"series":[{"name":"In","values":[3]}],'],
      ...['"caption":"Sums"}', '```', '![Shop](asset_1){60%}', 'end'],
    ].join('\n'),
  );
  assert.equal(
    docMarkdown(blocks),
    '# T\n\nsub\n\n> keep\n\n- a\n- b\n\n|  | In |\n| --- | ---: |\n| Q1 | 3 |\n\n*Sums*\n\n*Shop*\n\nend\n',
  );
});

test('the agent changes what it names and nothing else', () => {
  const before = doc('# 汇报\n## 收入\n收入 **2,760** 万\n[[pending: 风险]]');
  const change = (...changes: DocChange[]): string[] =>
    say(applyDocChanges(before, changes).blocks);
  assert.deepEqual(change({ op: 'write', block: 'b4', markdown: '两件事。\n- 门店\n- 供应' }), [
    ...['b1 heading 汇报', 'b2 heading 收入', 'b3 text 收入 2,760 万'],
    ...['b4 text 两件事。', 'b5 item 门店', 'b6 item 供应'],
  ]);
  const swapped = applyDocChanges(before, [
    { op: 'text', block: 'b3', find: '2,760', replace: '2,810' },
  ]).blocks[2]!;
  assert.deepEqual(swapped.type === 'text' && swapped.runs[1], { bold: true, text: '2,810' });
  assert.deepEqual(change({ op: 'insert', after: 'b2', markdown: '新的' })[2], 'b5 text 新的');
  assert.deepEqual(change({ op: 'move', block: 'b3', after: 'b1' })[1], 'b3 text 收入 2,760 万');
  assert.equal(change({ op: 'finish' }).length, 3);
  assert.throws(
    () => change({ op: 'text', block: 'b3', find: '三千', replace: 'x' }),
    (error: Error) =>
      error instanceof DocChangeError && /which says: "收入 2,760 万"/.test(error.message),
  );
  assert.throws(() => change({ op: 'remove', block: 'b9' }), DocChangeError);
});

test('some words are dressed, and undressed again', () => {
  const before = doc('按时完成交付');
  const red = applyDocChanges(before, [
    { op: 'format', block: 'b1', part: '完成', bold: true, color: '#C0392B' },
  ]);
  assert.deepEqual(red.blocks[0], {
    ...{ type: 'text', id: 'b1' },
    runs: [{ text: '按时' }, { bold: true, color: '#C0392B', text: '完成' }, { text: '交付' }],
  });
  const plain = applyDocChanges(red, [{ op: 'format', block: 'b1', bold: false, color: null }]);
  assert.deepEqual(plain.blocks, before.blocks);
});

test('the title of the document is its title line', () => {
  const before = doc('# One\ntext');
  assert.equal(
    applyDocChanges(before, [{ op: 'write', block: 'b1', markdown: '# Two' }]).title,
    'Two',
  );
  assert.equal(applyDocChanges(before, [{ op: 'remove', block: 'b1' }]).title, 'Doc');
});

test('comments hang on their block, and go with it', () => {
  const before = doc('# One\ntext');
  const said = applyDocChanges(before, [
    { op: 'comment', block: 'b2', quote: 'text', text: 'Shorter' },
    { op: 'reply', comment: 'c1', by: 'agent', text: 'Done' },
  ]);
  assert.deepEqual(said.comments, [
    {
      ...{ id: 'c1', block: 'b2', quote: 'text' },
      thread: [
        { by: 'user', text: 'Shorter' },
        { by: 'agent', text: 'Done' },
      ],
    },
  ]);
  assert.deepEqual(applyDocChanges(said, [{ op: 'remove', block: 'b2' }]).comments, []);
  // A new block never gets the id of one that a comment still names.
  assert.throws(() =>
    applyDocChanges(before, [{ op: 'reply', comment: 'c7', by: 'user', text: 'x' }]),
  );
});

test('typing becomes the fewest changes, which fit onto what the agent did meanwhile', () => {
  const before = doc('# One\na\nb\nc\nd');
  const [one, a, b, c, d] = before.blocks as [DocBlock, DocBlock, DocBlock, DocBlock, DocBlock];
  const typed: DocBlock = { type: 'text', id: 'bx1', runs: [{ text: 'new' }] };
  const longer: DocBlock = { type: 'text', id: b.id, runs: [{ text: 'b and more' }] };
  const after = [one, a, longer, typed, d, c];
  const changes = docDifference(before.blocks, after);
  assert.deepEqual(applyDocChanges(before, changes).blocks, after);
  assert.equal(changes.length, 3);
  const theirs = applyDocChanges(before, [{ op: 'write', block: a.id, markdown: 'rewritten' }]);
  assert.deepEqual(say(applyDocChanges(theirs, changes).blocks), [
    ...['b1 heading One', 'b2 text rewritten', 'b3 text b and more', 'bx1 text new'],
    ...['b5 text d', 'b4 text c'],
  ]);
  assert.deepEqual(docDifference(before.blocks, before.blocks), []);
  assert.deepEqual(applyDocChanges(before, docDifference(before.blocks, [d, one])).blocks, [
    d,
    one,
  ]);
});

test('only a document that can be shown is read', () => {
  const good = doc('# One');
  assert.deepEqual(parseDoc(JSON.stringify(good)), good);
  assert.equal(parseDoc('{"version":2}'), null);
  assert.equal(parseDoc('nope'), null);
  // A style from a newer version falls back to the usual one.
  assert.equal(docSchema.parse({ ...good, style: 'later' }).style, 'plain');
});

test('blanks to be filled in are written as they stand', () => {
  for (const text of ['甲方：________', '____年____月', '姓名____（签字）', '________'])
    for (const block of docBlocks(
      text.startsWith('_') ? `\\${text}` : text,
      docIds({ blocks: [] }),
    )) {
      assert.equal(blockWords(block), text);
      assert.equal(docBlockMarkdown(block).replace(/^\\/, ''), text);
    }
  assert.deepEqual(parseDocWords('__粗__ 和 ____'), [
    { text: '粗', bold: true },
    { text: ' 和 ____' },
  ]);
});
