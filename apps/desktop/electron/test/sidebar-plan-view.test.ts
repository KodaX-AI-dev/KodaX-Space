import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSidebarPlanView,
  type SidebarTodoItem,
} from '../../renderer/src/shell/sidebarPlanView.js';

function todo(id: string, status: SidebarTodoItem['status']): SidebarTodoItem {
  return { id, content: `Task ${id}`, status };
}

function visibleItemIds(vm: ReturnType<typeof buildSidebarPlanView>): string[] {
  return vm.rows.flatMap((row) => (row.kind === 'item' ? [row.item.id] : []));
}

test('sidebar plan shows all items when the plan is already compact', () => {
  const vm = buildSidebarPlanView([
    todo('a', 'completed'),
    todo('b', 'in_progress'),
    todo('c', 'pending'),
  ]);

  assert.equal(vm.completed, 1);
  assert.equal(vm.total, 3);
  assert.deepEqual(
    vm.rows.map((row) => row.kind),
    ['item', 'item', 'item'],
  );
  assert.deepEqual(visibleItemIds(vm), ['a', 'b', 'c']);
});

test('sidebar plan keeps the latest three completions and all current work visible', () => {
  const vm = buildSidebarPlanView([
    todo('a', 'completed'),
    todo('b', 'completed'),
    todo('c', 'completed'),
    todo('d', 'in_progress'),
    todo('e', 'pending'),
    todo('f', 'completed'),
    todo('g', 'pending'),
    todo('h', 'failed'),
    todo('i', 'pending'),
  ]);

  assert.deepEqual(vm.rows[0], { kind: 'done-summary', count: 1 });
  assert.deepEqual(visibleItemIds(vm), ['b', 'c', 'd', 'e', 'f', 'g', 'h', 'i']);
});

test('sidebar plan shows every item after the compact summary is expanded', () => {
  const todos = [
    todo('a', 'completed'),
    todo('b', 'completed'),
    todo('c', 'completed'),
    todo('d', 'completed'),
    todo('e', 'pending'),
    todo('f', 'pending'),
    todo('g', 'pending'),
    todo('h', 'pending'),
  ];

  const vm = buildSidebarPlanView(todos, { expanded: true });

  assert.deepEqual(
    visibleItemIds(vm),
    todos.map((item) => item.id),
  );
  assert.deepEqual(vm.rows[0], { kind: 'done-summary', count: 1 });
});
