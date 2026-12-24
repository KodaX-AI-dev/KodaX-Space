import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyBoardChanges,
  boardChangeSchema,
  describeBoard,
  withRoomFor,
} from './board-changes.js';
import { addBoardPart, arrangeBoard, canTidy } from './board-layout.js';
import { boardPartSchema, type BoardPartInput } from './board-parts.js';
import { boardExtent, boardRoute, boardThings } from './board-routes.js';
import {
  boardIds,
  boxAround,
  isBoxed,
  itemsIn,
  liesIn,
  parseBoard,
  type Board,
  type BoardBox,
  type BoardItem,
  type BoardOf,
} from './boards.js';

const boardOf = (items: readonly BoardItem[]): Board => ({
  ...{ version: 1, title: '板', style: 'clear', items: [...items] },
});
function made(...parts: BoardPartInput[]): BoardItem[] {
  const nextId = boardIds({ items: [] });
  return parts.reduce<BoardItem[]>(
    (items, part) => addBoardPart(items, boardPartSchema.parse(part), nextId),
    [],
  );
}
const dot = ({ x, y }: { readonly x: number; readonly y: number }): BoardBox => ({
  ...{ x: x - 2, y: y - 2 },
  ...{ w: 4, h: 4 },
});
const overlap = (a: BoardBox, b: BoardBox): boolean =>
  a.x < b.x + b.w - 1 && a.x + a.w > b.x + 1 && a.y < b.y + b.h - 1 && a.y + a.h > b.y + 1;
const solid = (items: readonly BoardItem[]) =>
  items.filter(isBoxed).filter((item) => item.type !== 'section');
const areas = (items: readonly BoardItem[]) =>
  items.filter((item): item is BoardOf<'section'> => item.type === 'section');
const byText = (items: readonly BoardItem[], text: string): BoardItem =>
  items.find((item) => 'text' in item && item.text === text)!;

const FLOW: BoardPartInput = {
  ...{ kind: 'flow', title: '审批' },
  steps: [
    { id: 'a', text: '提出申请', role: 'start' },
    { id: 'b', text: '主管同意吗', role: 'decision' },
    { id: 'c', text: '下单' },
    { id: 'd', text: '写明原因退回，并说明还缺哪些材料、什么时候之前要补齐' },
  ],
  links: [
    { from: 'a', to: 'b' },
    { from: 'b', to: 'c', text: '同意' },
    { from: 'b', to: 'd', text: '不同意' },
    { from: 'd', to: 'a', dash: true },
  ],
};
const PARTS: readonly BoardPartInput[] = [
  FLOW,
  {
    ...{ kind: 'flow', title: '跨部门' },
    steps: ['申请', '审核', '付款', '入库', '归档', '通知', '结束'].map((text, at) => ({
      ...{ text, lane: ['业务', '财务', '仓库'][at % 3]! },
    })),
  },
  {
    ...{ kind: 'mindmap', title: '导图', center: '新品上市' },
    branches: ['产品', '推广', '供应', '门店', '预算'].map((text) => ({
      text,
      children: [{ text: `${text}一` }, { text: `${text}二`, children: [{ text: '再细一点' }] }],
    })),
  },
  {
    ...{ kind: 'tree', title: '架构' },
    root: {
      text: '总经理',
      children: ['市场', '产品', '运营', '财务'].map((text) => ({
        text,
        children: [{ text: `${text}一组` }, { text: `${text}二组` }, { text: `${text}三组` }],
      })),
    },
  },
  {
    ...{ kind: 'timeline', title: '路线' },
    items: Array.from({ length: 9 }, (_, at) => ({
      ...{ when: `${at + 1} 月`, text: `第 ${at + 1} 件事`, about: '说明一下为什么是这个时候' },
    })),
  },
  {
    ...{ kind: 'columns', title: '复盘' },
    columns: [
      { name: '做得好', notes: ['一', '二'] },
      { name: '没做好', notes: Array.from({ length: 9 }, (_, at) => `第 ${at + 1} 条`) },
    ],
  },
  {
    ...{ kind: 'matrix', title: '先后', across: { name: '投入', low: '小', high: '大' } },
    ...{ up: { name: '效果' }, quarters: ['马上做', '安排', '顺手', '不做'] },
    notes: [1, 1, 1, 1, 1, 2, 3, 4].map((at) => ({ text: `事 ${at}`, in: at })),
  },
  {
    ...{ kind: 'grid', title: '旅程', columns: ['知道', '到店', '购买'] },
    rows: [{ name: '他在做', cells: ['刷视频', '看菜单', '付款'] }],
  },
  { kind: 'table', title: '进度', rows: [['事项', '状态'], ['包装'], ['海报', '好了']] },
  { kind: 'notes', title: '点子', notes: Array.from({ length: 11 }, (_, at) => `点子 ${at}`) },
  { kind: 'cycle', title: '循环', steps: ['计划', '执行', '检查', '改进'] },
  {
    ...{ kind: 'fishbone', title: '原因', problem: '交付晚了' },
    causes: ['人', '料', '法', '环'].map((name) => ({ name, items: ['其一', '其二'] })),
  },
];

test('every kind of part is laid out inside its area, with nothing over anything else', () => {
  for (const part of PARTS) {
    const items = made(part);
    const [area] = areas(items) as [BoardOf<'section'>];
    assert.equal(area.text, part.title, part.kind);
    const own = solid(items);
    assert.equal(itemsIn(items, area).length, items.filter(isBoxed).length - 1, part.kind);
    own.forEach((one, at) =>
      own
        .slice(at + 1)
        .forEach((other) =>
          assert.ok(
            !overlap(one, other),
            `${part.kind}: ${JSON.stringify([one, other].map((it) => ('text' in it ? it.text : it.type)))}`,
          ),
        ),
    );
    assert.ok(parseBoard(JSON.stringify(boardOf(items))), part.kind);
  }
});

test('parts are put into rows without touching, each with what belongs to it', () => {
  const items = made(...PARTS);
  const parts = areas(items).filter((area) => area.auto);
  assert.equal(parts.length, PARTS.length);
  parts.forEach((one, at) =>
    parts
      .slice(at + 1)
      .forEach((other) => assert.ok(!overlap(one, other), `${one.text} ${other.text}`)),
  );
  const first = parts.find((area) => area.text === '点子')!;
  assert.equal(itemsIn(items, first).length, 11);
  // Arranging what is arranged moves nothing.
  const again = arrangeBoard(items);
  assert.deepEqual(boxAround(again.filter(isBoxed)), boxAround(items.filter(isBoxed)));
});

test('an area someone has moved stays there, and the others keep clear of it', () => {
  const items = made(PARTS[8]!, PARTS[9]!);
  const [moved] = areas(items) as [BoardOf<'section'>];
  const { auto: _auto, ...free } = moved;
  const board = applyBoardChanges(boardOf(items), [
    { op: 'move', items: [moved.id], by: { x: 300, y: 900 } },
  ]);
  const put = board.items.map((item) =>
    item.id === moved.id ? { ...free, x: moved.x + 300, y: moved.y + 900 } : item,
  );
  const next = addBoardPart(put, boardPartSchema.parse(PARTS[10]), boardIds({ items: put }));
  const now = areas(next);
  assert.deepEqual([now.find((area) => area.id === moved.id)!.x], [moved.x + 300]);
  now.forEach((one, at) => now.slice(at + 1).forEach((other) => assert.ok(!overlap(one, other))));
});

test('a part added beside what someone put there moves nothing, and all of it can be laid out again', () => {
  const items = made(PARTS[8]!, PARTS[9]!);
  const [first] = areas(items) as [BoardOf<'section'>];
  const note: BoardItem = {
    ...{ type: 'note', id: 'mine', text: '我的', color: 'yellow', w: 172, h: 112 },
    ...{ x: first.x + 40, y: first.y + first.h + 10 },
  };
  const all = [...items, note];
  const next = addBoardPart(all, boardPartSchema.parse(PARTS[10]), boardIds({ items: all }));
  assert.deepEqual(next.slice(0, all.length), all);
  const [last] = areas(next).slice(-1) as [BoardOf<'section'>];
  assert.ok(all.filter(isBoxed).every((item) => !overlap(item, last)));
  const { items: tidy } = applyBoardChanges(boardOf(next), [{ op: 'arrange' }]);
  const mine = tidy.find((item) => item.id === 'mine') as BoardBox;
  const now = areas(tidy);
  now.forEach((one, at) =>
    [...now.slice(at + 1), mine].forEach((other) => assert.ok(!overlap(one, other))),
  );
});

test('lines leave and arrive square, around what is between, and hold on to what they join', () => {
  const items = made(FLOW);
  const things = boardThings(items);
  const lines = items.filter((item): item is BoardOf<'line'> => item.type === 'line');
  assert.equal(lines.length, 4);
  for (const line of lines) {
    const route = boardRoute(line, things.find, things.inTheWay(line))!;
    const { points } = route;
    points.slice(1).forEach((point, at) => {
      const before = points[at]!;
      assert.ok(Math.abs(point.x - before.x) < 1 || Math.abs(point.y - before.y) < 1);
      // Nothing but what it joins is crossed.
      for (const box of things.inTheWay(line)) {
        const leg = boxAround([
          { ...before, w: 0, h: 0 },
          { ...point, w: 0, h: 0 },
        ])!;
        assert.ok(!overlap({ ...leg, w: leg.w + 2, h: leg.h + 2 }, box), line.text);
      }
    });
  }
  const gone = applyBoardChanges(boardOf(items), [
    { op: 'remove', items: [byText(items, '主管同意吗').id] },
  ]);
  assert.equal(gone.items.filter((item) => item.type === 'line').length, 1);
});

test('the agent adds, says and moves things by name, and areas make room', () => {
  const items = made(PARTS[8]!, PARTS[9]!, FLOW);
  const [table, ideas] = [byText(items, '进度').id, byText(items, '点子').id];
  const board = applyBoardChanges(boardOf(items), [
    ...Array.from({ length: 8 }, (_, at) => ({
      ...{ op: 'add' as const, type: 'note' as const, text: `又一个 ${at}`, in: ideas },
    })),
    { op: 'text', item: byText(items, '点子 1').id, text: '很长的一句话。'.repeat(20) },
    { op: 'add', type: 'shape', text: '付款', from: byText(items, '下单').id },
    { op: 'look', items: [byText(items, '点子 2').id], color: 'red', bold: true },
  ]);
  const area = areas(board.items).find((one) => one.id === ideas)!;
  for (let at = 0; at < 8; at += 1)
    assert.ok(liesIn(byText(board.items, `又一个 ${at}`) as BoardBox & BoardItem, area));
  assert.ok((byText(board.items, '很长的一句话。'.repeat(20)) as unknown as BoardBox).h > 200);
  const paid = byText(board.items, '付款');
  assert.ok(
    board.items.some(
      (item) => item.type === 'line' && 'item' in item.to && item.to.item === paid.id,
    ),
  );
  const moved = applyBoardChanges(board, [{ op: 'move', items: [paid.id], to: table }]);
  const said = describeBoard(moved);
  assert.match(said, /area white "进度"\n(?: {2}.*\n)* {2}i\d+ shape blue "付款"/);
  assert.throws(
    () => applyBoardChanges(board, [{ op: 'text', item: 'nope', text: 'x' }]),
    /"nope" is not on the board/,
  );
  assert.throws(
    () => made({ ...FLOW, links: [{ from: 'a', to: 'z' }] } as BoardPartInput),
    /"z", which is no step \(steps: a, b, c, d\)/,
  );
});

test('an area that grows pushes aside what is beside it, and down what is below', () => {
  const items = made(PARTS[8]!, PARTS[10]!, PARTS[4]!);
  const [first, beside, below] = areas(items) as [
    BoardOf<'section'>,
    BoardOf<'section'>,
    BoardOf<'section'>,
  ];
  assert.ok(beside.y === first.y && below.y > first.y, 'two areas in a row, one below');
  const note: BoardItem = {
    ...{ type: 'note', id: 'new', text: '', color: 'yellow', w: 172, h: 112 },
    ...{ x: first.x + first.w - 60, y: first.y + first.h - 40 },
  };
  const next = withRoomFor([...items, note], first, 'new');
  const now = areas(next);
  now.forEach((one, at) => now.slice(at + 1).forEach((other) => assert.ok(!overlap(one, other))));
  const grown = now.find((area) => area.id === first.id)!;
  assert.ok(grown.w > first.w && grown.h > first.h);
  // What is in an area that went aside went with it.
  const steps = now.find((area) => area.id === below.id)!;
  assert.equal(itemsIn(next, steps).length, itemsIn(items, below).length);
});

test('an area goes with what is in it, comments outlive what they were about', () => {
  const items = made(PARTS[9]!, FLOW);
  const idea = byText(items, '点子 3');
  const board = applyBoardChanges(boardOf(items), [
    { op: 'comment', item: idea.id, x: 5, y: 6, text: '这个先不做' },
    boardChangeSchema.parse({ op: 'reply', comment: 'c1', text: '好，拿掉了' }),
    { op: 'remove', items: [byText(items, '点子').id] },
  ]);
  assert.equal(areas(board.items).length, 1);
  assert.equal(solid(board.items).length, 4);
  assert.deepEqual(board.comments, [
    {
      ...{ id: 'c1', x: 5, y: 6 },
      thread: [
        { by: 'user', text: '这个先不做' },
        { by: 'agent', text: '好，拿掉了' },
      ],
    },
  ]);
  const order = (list: readonly BoardItem[]) => list.map((item) => item.id);
  const before = order(board.items);
  const front = applyBoardChanges(board, [{ op: 'order', items: [before[1]!], to: 'front' }]);
  assert.equal(order(front.items).at(-1), before[1]);
  const back = applyBoardChanges(board, [{ op: 'order', items: [before[2]!], to: 'backward' }]);
  assert.deepEqual(order(back.items).slice(0, 3), [before[0], before[2], before[1]]);
});

test('an area is tidied along its lines, or in rows', () => {
  const items = made(FLOW, PARTS[9]!);
  const messy = items.map(
    (item, at): BoardItem =>
      isBoxed(item) && item.type !== 'section'
        ? { ...item, x: item.x + (at % 3) * 31, y: item.y + (at % 2) * 17 }
        : item,
  );
  for (const name of ['审批', '点子']) {
    const area = byText(messy, name).id;
    const board = applyBoardChanges(boardOf(messy), [{ op: 'tidy', section: area }]);
    const inside = itemsIn(board.items, areas(board.items).find((one) => one.id === area)!);
    inside.forEach((one, at) =>
      inside.slice(at + 1).forEach((other) => assert.ok(!overlap(one, other), name)),
    );
  }
});

test('in a flow the way on is straight, ways back go around, and no line runs through a step', () => {
  const steps = [
    { id: 'a', text: '收到客诉' },
    { id: 'b', text: '能当场解决吗', role: 'decision' as const },
    { id: 'c', text: '当场处理' },
    { id: 'd', text: '记录工单' },
    { id: 'e', text: '严重吗', role: 'decision' as const },
    { id: 'f', text: '主管跟进' },
    { id: 'g', text: '客服跟进' },
    { id: 'h', text: '回访' },
    { id: 'i', text: '满意吗', role: 'decision' as const },
    { id: 'j', text: '结案' },
  ];
  const links = ['ab', 'bc', 'bd', 'ch', 'de', 'ef', 'eg', 'fh', 'gh', 'hi', 'ij', 'id'].map(
    ([from, to]) => ({ from: from!, to: to! }),
  );
  for (const direction of ['right', 'down'] as const) {
    const items = made({ kind: 'flow', direction, steps, links });
    const { find, inTheWay } = boardThings(items);
    for (const line of items) {
      if (line.type !== 'line') continue;
      const { points } = boardRoute(line, find, inTheWay(line))!;
      const legs = points.slice(1).map((point, at) => boxAround([points[at]!, point].map(dot))!);
      const hit = inTheWay(line).filter((box) => legs.some((leg) => overlap(leg, box)));
      assert.deepEqual(hit, [], direction);
    }
    const along = direction === 'right' ? 'y' : 'x';
    const size = direction === 'right' ? 'h' : 'w';
    const middle = (text: string): number => {
      const box = byText(items, text) as BoardBox;
      return box[along] + box[size] / 2;
    };
    for (const text of ['能当场解决吗', '记录工单', '严重吗'])
      assert.ok(Math.abs(middle(text) - middle('收到客诉')) < 1, `${direction} ${text}`);
    assert.ok(middle('当场处理') > middle('记录工单'), 'the short way out leaves to the side');
  }
});

test('an area whose places mean something is not tidied into something else', () => {
  const canBe = PARTS.map((part) => {
    const items = made(part);
    return canTidy(items, areas(items)[0]!);
  });
  // The flow, the mind map, the tree and the loose notes; not lanes, columns, quarters or rings.
  assert.deepEqual(
    PARTS.flatMap((part, at) => (canBe[at] ? [part.title] : [])),
    ['审批', '导图', '架构', '点子'],
  );
  const lanes = made(PARTS[1]!);
  assert.throws(
    () => applyBoardChanges(boardOf(lanes), [{ op: 'tidy', section: areas(lanes)[0]!.id }]),
    /form of its own/,
  );
});

const overlaps = (items: readonly BoardItem[]): readonly string[] => {
  const all = solid(items);
  return all.flatMap((one, at) =>
    all
      .slice(at + 1)
      .filter((other) => overlap(one, other))
      .map((other) => `${JSON.stringify(one)} ${JSON.stringify(other)}`),
  );
};

test('long notes in a matrix and long steps in a ring keep clear of each other', () => {
  const long = '这条说明写得比别的都长一些，占了好几行，看看旁边的几条会不会被它压住';
  const matrix = made({
    ...{ kind: 'matrix', across: { name: '投入' }, up: { name: '效果' } },
    quarters: ['一', '二', '三', '四'],
    notes: [
      ...['甲', '乙', '丙', '丁', '戊'].map((text) => ({ text, in: 1 })),
      { text: long, in: 2 },
    ],
  });
  assert.deepEqual(overlaps(matrix), []);
  for (let count = 3; count <= 10; count += 1) {
    const steps = Array.from({ length: count }, (_, at) => `${at} ${long.slice(0, 26)}`);
    assert.deepEqual(overlaps(made({ kind: 'cycle', steps })), [], `${count} steps`);
  }
});

test('the causes of a fishbone keep clear of the problem', () => {
  const item = '是否超过三天需要人事经理和部门负责人一起批准';
  const causes = ['人', '料', '法'].map((name) => ({ name, items: [item, item, item] }));
  assert.deepEqual(overlaps(made({ kind: 'fishbone', problem: item, causes })), []);
});

test('a lane that needs more room takes all lanes and the area around them along', () => {
  const items = made(PARTS[1]!, PARTS[9]!);
  const names = ['业务', '财务', '仓库'];
  const lane = byText(items, '财务') as BoardOf<'section'>;
  const { items: next } = applyBoardChanges(boardOf(items), [
    { op: 'add', type: 'shape', text: '再核一遍', in: lane.id, from: byText(items, '通知').id },
    { op: 'add', type: 'shape', text: '盖章', in: lane.id, from: byText(items, '结束').id },
    { op: 'add', type: 'note', text: '记一笔', in: lane.id },
  ]);
  const outer = byText(next, '跨部门') as BoardOf<'section'>;
  const lanes = names.map((name) => byText(next, name) as BoardOf<'section'>);
  for (const one of lanes) {
    assert.deepEqual([one.x, one.w], [lanes[0]!.x, lanes[0]!.w]);
    assert.ok(one.x >= outer.x && one.x + one.w <= outer.x + outer.w);
    assert.ok(one.y >= outer.y && one.y + one.h <= outer.y + outer.h);
  }
  lanes.slice(1).forEach((one, at) => assert.ok(one.y >= lanes[at]!.y + lanes[at]!.h));
  for (const text of ['申请', '付款', '归档', '再核一遍', '盖章', '记一笔'])
    assert.equal(
      itemsIn(next, outer).filter((item) => 'text' in item && item.text === text).length,
      1,
    );
  assert.ok(!overlap(outer, byText(next, '点子') as BoardBox));
  assert.deepEqual(overlaps(next), []);
});

test('a new area lies over the one it is in, and goes to the front with what is in it', () => {
  const items = made(PARTS[9]!);
  const [outer] = areas(items) as [BoardOf<'section'>];
  const inner: BoardItem = {
    ...{ type: 'section', id: 'in', text: '里面', color: 'blue' },
    ...{ x: outer.x + 20, y: outer.y + 20, w: 120, h: 90 },
  };
  const { items: next } = applyBoardChanges(boardOf(items), [{ op: 'put', items: [inner] }]);
  const place = (id: string): number => next.findIndex((item) => item.id === id);
  assert.equal(place('in'), place(outer.id) + 1);
  const { items: front } = applyBoardChanges(boardOf(items), [
    { op: 'order', items: [outer.id], to: 'front' },
  ]);
  assert.equal(front[0]!.id, outer.id);
});

test('what is locked stays as it is, whoever asks, also when its area goes', () => {
  const items = made(PARTS[9]!, PARTS[8]!).map((item) =>
    'text' in item && item.text === '点子 3' ? ({ ...item, locked: true } as BoardItem) : item,
  );
  const held = byText(items, '点子 3');
  const board = boardOf(items);
  for (const change of [
    { op: 'text', item: held.id, text: '别的' },
    { op: 'look', items: [held.id], color: 'red' },
    { op: 'move', items: [held.id], by: { x: 9, y: 0 } },
    { op: 'remove', items: [held.id] },
  ] as const)
    assert.throws(() => applyBoardChanges(board, [change]), /locked by the user/);
  const area = byText(items, '点子');
  const { items: left } = applyBoardChanges(board, [{ op: 'remove', items: [area.id] }]);
  assert.deepEqual(byText(left, '点子 3'), held);
  assert.ok(!left.some((item) => item.id === area.id));
  // A locked area is not laid out anew when another part comes.
  const locked = items.map((item) =>
    item.id === area.id ? ({ ...item, locked: true } as BoardItem) : item,
  );
  const more = addBoardPart(locked, boardPartSchema.parse(FLOW), boardIds({ items: locked }));
  assert.deepEqual(
    more.find((item) => item.id === area.id),
    locked.find((item) => item.id === area.id),
  );
});

test('larger words get a larger box, and an area someone has moved stays where it is', () => {
  const items = made(PARTS[9]!, PARTS[8]!);
  const note = byText(items, '点子 3') as BoardOf<'note'>;
  const { items: big } = applyBoardChanges(boardOf(items), [
    { op: 'look', items: [note.id], size: 60 },
  ]);
  const grown = big.find((item) => item.id === note.id) as BoardOf<'note'>;
  assert.ok(grown.h > note.h);
  const area = areas(big)[0]!;
  assert.ok(grown.y + grown.h <= area.y + area.h);
  const [first] = areas(items) as [BoardOf<'section'>];
  const { items: moved } = applyBoardChanges(boardOf(items), [
    { op: 'move', items: [first.id], by: { x: 0, y: 700 } },
  ]);
  const next = addBoardPart(moved, boardPartSchema.parse(FLOW), boardIds({ items: moved }));
  assert.equal((next.find((item) => item.id === first.id) as BoardBox).y, first.y + 700);
});

test('a line pulled far out is still inside the picture', () => {
  const box = { type: 'note', text: '', color: 'yellow', w: 100, h: 60 } as const;
  const items: BoardItem[] = [
    { ...box, id: 'a', x: 0, y: 0 },
    { ...box, id: 'b', x: 0, y: 400 },
    {
      ...{ type: 'line', id: 'l', bend: 300 },
      ...{ from: { item: 'a', side: 'right' }, to: { item: 'b', side: 'right' } },
    },
  ];
  const { points } = boardRoute(items[2] as BoardOf<'line'>, boardThings(items).find)!;
  const all = boardExtent(items, 0)!;
  assert.ok(points.every(({ x }) => x >= all.x && x <= all.x + all.w));
  assert.ok(all.w > 300);
});

test('a long flow with branches goes on in the next row', () => {
  const steps = Array.from({ length: 15 }, (_, at) => ({ id: `s${at}`, text: `第 ${at} 步` }));
  const links = steps.slice(1).map((step, at) => ({ from: `s${at}`, to: step.id }));
  const items = made({ kind: 'flow', steps, links: [...links, { from: 's9', to: 's2' }] });
  const all = boxAround(solid(items))!;
  assert.ok(all.w < 1700 && all.h < 900, `${all.w} x ${all.h}`);
  assert.deepEqual(overlaps(items), []);
});
