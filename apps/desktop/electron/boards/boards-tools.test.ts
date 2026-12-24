import assert from 'node:assert/strict';
import test from 'node:test';
import { parseBoard, type Board } from '@kodax-space/space-ipc-schema';
import type { SessionRunContext } from '../kodax/session-run-context.js';
import { withSessionRunContext } from '../kodax/session-run-context.js';
import {
  CREATE_BOARD_TOOL,
  makeBoardToolHandlers,
  READ_BOARD_TOOL,
  UPDATE_BOARD_TOOL,
} from './boards-tools.js';

const RETRO = {
  ...{ kind: 'columns', title: '复盘' },
  columns: [
    { name: '做得好', notes: ['提前上线'] },
    { name: '没做好', notes: ['改了两次方案'] },
  ],
};
const FLOW = {
  ...{ kind: 'flow', title: '流程' },
  steps: [
    { id: 'a', text: '申请' },
    { id: 'b', text: '审批' },
  ],
};

function setUp(template: Board | null = null) {
  const versions: string[] = [];
  const handlers = makeBoardToolHandlers({
    templates: { board: async () => template },
    assets: { list: async () => [], get: async () => null },
    store: {
      upsert: async (input) => {
        if (input.baseVersion !== undefined && input.baseVersion !== versions.length)
          return { id: 'a1', version: versions.length, created: false, outdated: true };
        versions.push(input.content!);
        return { id: 'a1', version: versions.length, created: versions.length === 1 };
      },
      read: async (_id, version = versions.length) =>
        ({
          ref: { kind: 'board', sessionId: 'one' },
          ...{ version, content: versions[version - 1] },
        }) as never,
    },
    notifyChanged: () => {},
  });
  const call = (
    name: string,
    input: Record<string, unknown>,
    sessionId = 'one',
  ): Promise<string> => {
    const ctx: SessionRunContext = { sessionId, surface: 'partner', projectRoot: '/project' };
    return withSessionRunContext(ctx, () => handlers[name]!(input));
  };
  return {
    call,
    versions,
    board: (): Board => parseBoard(versions.at(-1)!)!,
    update: (baseVersion: number, ...changes: readonly object[]) =>
      call('update_board', { artifactId: 'a1', baseVersion, changes }),
  };
}
const idOf = (board: Board, text: string): string =>
  board.items.find((item) => 'text' in item && item.text === text)!.id;

test('the descriptions fit what a model is given, and only reading is free of effects', () => {
  for (const tool of [CREATE_BOARD_TOOL, READ_BOARD_TOOL, UPDATE_BOARD_TOOL])
    assert.ok(tool.description.length <= 4096, `${tool.name} ${tool.description.length}`);
  assert.equal(READ_BOARD_TOOL.sideEffect, 'readonly');
});

test('a board is made part by part, and each answer names the next', async () => {
  const { call, board, update } = setUp();
  const made = await call('create_board', {
    ...{ title: '二季度', subtitle: '一起看', parts: [RETRO] },
    coming: ['流程', '计划'],
  });
  assert.match(made, /\(id=a1, v1\)/);
  assert.match(made, /Next: "流程"/);
  assert.deepEqual(board().coming, ['流程', '计划']);
  assert.match(await update(1, { op: 'add_part', part: FLOW }), /Next: "计划"/);
  assert.equal(board().items.filter((item) => item.type === 'line').length, 1);
  await update(2, { op: 'finish' });
  assert.equal(board().coming, undefined);
});

test('the user’s work on it is never written over, but another part still goes beside it', async () => {
  const { call, versions, board, update } = setUp();
  await call('create_board', { title: '二季度', parts: [RETRO] });
  const mine = board();
  const id = idOf(mine, '提前上线');
  // Someone has written on it meanwhile.
  versions.push(
    JSON.stringify({
      ...mine,
      items: mine.items.map((item) => (item.id === id ? { ...item, text: '我改过的' } : item)),
    }),
  );
  const refused = await update(1, { op: 'text', item: id, text: '别的' });
  assert.match(refused, /read_board/);
  assert.equal(versions.length, 2);
  await update(1, { op: 'add_part', part: FLOW });
  assert.equal(versions.length, 3);
  assert.ok(idOf(board(), '我改过的'));
  assert.ok(idOf(board(), '审批'));
});

test('changes that fit nothing are refused whole, and say why', async () => {
  const { call, versions, board, update } = setUp();
  assert.match(await call('create_board', { title: '空' }), /first part/);
  await call('create_board', { title: '二季度', parts: [RETRO] });
  const id = idOf(board(), '提前上线');
  const answer = await update(
    1,
    { op: 'text', item: id, text: '先改这个' },
    { op: 'remove', items: ['i999'] },
  );
  assert.match(answer, /^Error/);
  assert.match(answer, /i999/);
  assert.equal(versions.length, 1);
  assert.match(
    await update(1, {
      op: 'add_part',
      part: { ...FLOW, links: [{ from: 'a', to: 'z' }] },
    }),
    /"z", which is no step/,
  );
});

test('it is read with its ids, by its own conversation only', async () => {
  const { call } = setUp();
  await call('create_board', { title: '二季度', parts: [RETRO, FLOW] });
  const said = await call('read_board', { artifactId: 'a1' });
  for (const words of ['提前上线', '没做好', '审批', 'version=1']) assert.ok(said.includes(words));
  assert.match(await call('read_board', { artifactId: 'a1' }, 'two'), /^Error/);
});

test('a template of the user’s own is copied whole, under the new title', async () => {
  const source = setUp();
  await source.call('create_board', { title: '旧的', parts: [RETRO] });
  const { call, board } = setUp(source.board());
  const answer = await call('create_board', { title: '新的', template: 'mine' });
  assert.match(answer, /template/);
  assert.equal(board().title, '新的');
  assert.equal(board().items.length, source.board().items.length);
  assert.match(await setUp().call('create_board', { title: 'x', template: 'gone' }), /^Error/);
});

test('what the pointer does and what only the user says is not for the agent', async () => {
  const { call, versions, board, update } = setUp();
  await call('create_board', { title: '二季度', parts: [RETRO] });
  const [item] = board().items;
  assert.match(await update(1, { op: 'put', items: [item] }), /op must be one of add_part/);
  assert.match(await update(1, { op: 'comment', x: 0, y: 0, text: '好' }), /op must be one of/);
  assert.equal(versions.length, 1);
});

test('more than a board holds is refused when it is made, not when it is opened', async () => {
  const { call, versions } = setUp();
  const leaf = Array.from({ length: 24 }, (_, at) => ({ text: `${at}` }));
  const answer = await call('create_board', {
    title: '太多',
    parts: [
      {
        ...{ kind: 'mindmap', center: '全部' },
        branches: Array.from({ length: 12 }, () => ({
          text: '支',
          children: Array.from({ length: 12 }, () => ({ text: '叶', children: leaf })),
        })),
      },
    ],
  });
  assert.match(answer, /^Error/);
  assert.equal(versions.length, 0);
});
