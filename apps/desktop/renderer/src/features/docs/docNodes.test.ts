import assert from 'node:assert/strict';
import test from 'node:test';
import { $isTableNode, $isTableRowNode, $isTableCellNode } from '@lexical/table';
import {
  $getRoot,
  $getSelection,
  $isNodeSelection,
  $isRangeSelection,
  createEditor,
  type LexicalEditor,
} from 'lexical';
import {
  blockWords,
  DOC_MARKS,
  docDifference,
  docWordsMarkdown,
  isWritten,
  type Doc,
  type DocBlock,
} from '@kodax-space/space-ipc-schema';
import {
  $blockById,
  $changeLabel,
  $changeTable,
  $insertBlocks,
  $insertLabel,
  $insertWords,
  $setFoot,
} from './docCommands.js';
import {
  $docBlocks,
  $isDocLine,
  $keepFoot,
  $passFoot,
  $showBlocks,
  DOC_NODES,
  DocFootNode,
} from './docNodes.js';
import { DOC_TEMPLATES, docOfTemplate } from './templates/index.js';

function editorWith(blocks: readonly DocBlock[]): LexicalEditor {
  const editor = createEditor({
    nodes: DOC_NODES,
    onError: (error) => {
      throw error;
    },
  });
  editor.update(() => $showBlocks(blocks), { discrete: true });
  return editor;
}
const read = (editor: LexicalEditor): DocBlock[] => editor.getEditorState().read($docBlocks);

test('every template stands in the editor exactly as it was written', () => {
  for (const { id, style } of DOC_TEMPLATES)
    for (const locale of ['zh-CN', 'en-US'] as const) {
      const doc: Doc = docOfTemplate(id, style, locale);
      assert.deepEqual(
        docDifference(doc.blocks, read(editorWith(doc.blocks))),
        [],
        `${id} ${locale}`,
      );
    }
});

test('a block the agent changes keeps the caret, and nothing else is drawn anew', () => {
  const line = (id: string, text: string): DocBlock => ({ type: 'text', id, runs: [{ text }] });
  const editor = editorWith([
    line('b1', '第一段'),
    line('b2', '收入比目标多 2.2%'),
    line('b3', '最后'),
  ]);
  const keys = (): string[] =>
    editor.getEditorState().read(() =>
      $getRoot()
        .getChildren()
        .map((node) => node.getKey()),
    );
  const before = keys();
  editor.update(
    () => {
      const node = $blockById('b2');
      if ($isDocLine(node)) node.select(0, 1);
    },
    { discrete: true },
  );
  editor.update(
    () => $showBlocks([line('b1', '第一段'), line('b2', '收入超出'), line('b3', '最后')]),
    {
      discrete: true,
    },
  );
  assert.deepEqual([keys()[0], keys()[2]], [before[0], before[2]]);
  const at = editor.getEditorState().read(() => {
    const selection = $getSelection();
    return $isRangeSelection(selection) && selection.focus.offset;
  });
  assert.equal(at, 4);
  // Gone altogether, there is nothing to hold on to.
  editor.update(() => $showBlocks([line('b1', '第一段')]), { discrete: true });
  assert.deepEqual(read(editor), [line('b1', '第一段')]);
});

test('a new row is set like the rows around it', () => {
  const editor = editorWith([
    {
      ...{ type: 'table', id: 'b1', aligns: ['left', 'right'] },
      rows: [
        [[{ text: '渠道' }], [{ text: '收入' }]],
        [[{ text: '门店' }], [{ text: '12' }]],
      ],
    },
  ]);
  editor.update(
    () => {
      const [text] = $getRoot().getAllTextNodes().slice(-1);
      text!.select();
      $changeTable('rowBelow');
    },
    { discrete: true },
  );
  const [table] = read(editor);
  assert.ok(table?.type === 'table');
  assert.equal(table.rows.length, 3);
  const cells = editor.getEditorState().read(() => {
    const node = $getRoot().getFirstChild();
    const row = $isTableNode(node) ? node.getLastChild() : null;
    const all = $isTableRowNode(row) ? row.getChildren().filter($isTableCellNode) : [];
    return all.map((cell) => {
      const line = cell.getFirstChild();
      return $isDocLine(line) ? (line.getLine().align ?? 'left') : null;
    });
  });
  assert.deepEqual(cells, ['left', 'right']);
});

test('after putting something in, writing goes on where one expects', () => {
  const editor = editorWith([
    { type: 'text', id: 'b1', runs: [{ text: '上文' }] },
    { type: 'text', id: 'b2', runs: [] },
  ]);
  const put = (block: Parameters<typeof $insertBlocks>[0][number]): void =>
    editor.update(() => $insertBlocks([block]), { discrete: true });
  const type = (text: string): void =>
    editor.update(() => $getSelection()?.insertText(text), { discrete: true });
  const kinds = (): string[] =>
    read(editor).map((block) => `${block.type} ${blockWords(block)}`.trim());
  editor.update(() => void $getRoot().selectEnd(), { discrete: true });
  // The empty line becomes it, and there is a new line to write in.
  put({ type: 'break' });
  type('下一页');
  assert.deepEqual(kinds(), ['text 上文', 'break', 'text 下一页']);
  put({ type: 'chart', chart: 'bar', categories: ['A'], series: [{ name: 'S', values: [1] }] });
  assert.deepEqual(
    editor.getEditorState().read(() => $isNodeSelection($getSelection())),
    true,
  );
  assert.equal(read(editor).at(-1)!.type, 'text');
});

test('a footnote stays with its words, whatever is done around it', () => {
  const editor = editorWith([
    { type: 'text', id: 'b1', runs: [{ text: '收入增长' }] },
    {
      type: 'table',
      id: 'b2',
      rows: [[[{ text: '门店' }], [{ link: 'https://a.b', text: '见' }]]],
    },
  ]);
  editor.registerNodeTransform(DocFootNode, $keepFoot);
  const act = (change: () => void): void => editor.update(change, { discrete: true });
  const words = (at = 0): string => {
    const block = read(editor)[at]!;
    const runs = isWritten(block)
      ? block.runs
      : block.type === 'table'
        ? block.rows[0]!.flat()
        : [];
    return docWordsMarkdown(runs);
  };
  const [first, , link] = editor.getEditorState().read(() => $getRoot().getAllTextNodes());
  act(() => {
    first!.select(2, 2);
    $setFoot('不含税');
  });
  assert.equal(words(), '收入^[不含税]增长');
  // Where the caret is right before the number, writing goes on behind it.
  act(() => {
    $getRoot().getAllTextNodes()[0]!.select(2, 2);
    $passFoot();
    $insertWords('同比');
  });
  assert.equal(words(), '收入^[不含税]同比增长');
  act(() => {
    link!.selectEnd();
    $setFoot('附表');
  });
  assert.equal(words(1), '门店[见](https://a.b)^[附表]');
  // With the words between them gone, two become one; with all words before it gone, it goes too.
  act(() => {
    $getRoot().getAllTextNodes()[1]!.select(2, 2);
    $setFoot('按季');
    $getRoot().getAllTextNodes()[1]!.remove();
  });
  assert.equal(words(), '收入^[不含税<br>按季]增长');
  act(() => $getRoot().getAllTextNodes()[0]!.remove());
  assert.equal(words(), '增长');
  // The document says the same after it was drawn anew.
  const noted: DocBlock[] = [
    { type: 'text', id: 'b1', runs: [{ text: '增' }, { text: '长', foot: 'x' }, { text: '。' }] },
  ];
  assert.deepEqual(read(editorWith(noted)), noted);
});

test('a label has room behind it, and can say something else', () => {
  const editor = editorWith([{ type: 'text', id: 'b1', runs: [{ text: '进度：' }] }]);
  const act = (change: () => void): void => editor.update(change, { discrete: true });
  const words = (): string => {
    const [block] = read(editor);
    return block && isWritten(block) ? docWordsMarkdown(block.runs) : '';
  };
  act(() => {
    $getRoot().selectEnd();
    $insertLabel('进行中', DOC_MARKS.blue);
    $insertWords('下周再看');
  });
  assert.equal(words(), '进度：==进行中=={blue} 下周再看');
  const key = editor.getEditorState().read(() => $getRoot().getAllTextNodes()[1]!.getKey());
  act(() => $changeLabel(key, '已完成', DOC_MARKS.green));
  assert.equal(words(), '进度：==已完成=={green} 下周再看');
  act(() => $changeLabel(key, '已完成', null));
  assert.equal(words(), '进度：已完成 下周再看');
});
