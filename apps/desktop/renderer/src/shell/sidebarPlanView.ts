import { summarizeTodoProgress } from '../lib/liveTaskProgress.js';

export type SidebarTodoStatus =
  | 'pending'
  | 'in_progress'
  | 'completed'
  | 'failed'
  | 'skipped'
  | 'cancelled';

export interface SidebarTodoItem {
  readonly id: string;
  readonly content: string;
  readonly status: SidebarTodoStatus;
  readonly activeForm?: string;
}

export type SidebarPlanRow =
  | { readonly kind: 'done-summary'; readonly count: number }
  | { readonly kind: 'item'; readonly item: SidebarTodoItem; readonly index: number };

export interface SidebarPlanViewModel {
  readonly total: number;
  readonly completed: number;
  readonly running?: SidebarTodoItem;
  readonly rows: readonly SidebarPlanRow[];
}

export interface SidebarPlanViewOptions {
  readonly expanded?: boolean;
}

const VISIBLE_COMPLETED_TODOS = 3;

export function buildSidebarPlanView(
  todos: readonly SidebarTodoItem[],
  options: SidebarPlanViewOptions = {},
): SidebarPlanViewModel {
  const { total, completed } = summarizeTodoProgress(todos);
  const running = todos.find((todo) => todo.status === 'in_progress');
  const earlierCompleted = Math.max(0, completed - VISIBLE_COMPLETED_TODOS);
  const rows: SidebarPlanRow[] = [];
  if (earlierCompleted > 0) rows.push({ kind: 'done-summary', count: earlierCompleted });
  let remainingHidden = options.expanded ? 0 : earlierCompleted;
  todos.forEach((item, index) => {
    if (item.status === 'completed' && remainingHidden > 0) {
      remainingHidden--;
      return;
    }
    rows.push({ kind: 'item', item, index });
  });
  return { total, completed, running, rows };
}
