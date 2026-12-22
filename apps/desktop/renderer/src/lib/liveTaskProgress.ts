export type LiveTodoStatus =
  | 'pending'
  | 'in_progress'
  | 'completed'
  | 'failed'
  | 'skipped'
  | 'cancelled';

export interface LiveTodoItem {
  readonly status: LiveTodoStatus;
}

export interface TodoProgressSummary {
  readonly total: number;
  readonly completed: number;
  readonly settled: number;
  readonly active: number;
  readonly progressed: number;
}

export function summarizeTodoProgress(todos: readonly LiveTodoItem[]): TodoProgressSummary {
  let completed = 0;
  let settled = 0;
  let active = 0;

  for (const todo of todos) {
    if (todo.status === 'completed') completed++;
    if (isSettledTodoStatus(todo.status)) settled++;
    if (todo.status === 'in_progress') active++;
  }

  return {
    total: todos.length,
    completed,
    settled,
    active,
    progressed: Math.min(todos.length, settled + active),
  };
}

export function isSettledTodoStatus(status: LiveTodoStatus): boolean {
  return status === 'completed' || status === 'skipped' || status === 'cancelled';
}

export function isOpenTodoStatus(status: LiveTodoStatus): boolean {
  return status === 'pending' || status === 'in_progress' || status === 'failed';
}
