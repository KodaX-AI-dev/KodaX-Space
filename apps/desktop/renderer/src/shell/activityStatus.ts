// activityStatus — how the spinner reads a status token and formats token counts.
//
// Status tokens are the English strings the snapshot selectors produce. They are translated here,
// and split into three kinds so the spinner can step back while the live group shows the work:
//   work  — what the live tool group / thinking chip already shows (Thinking, Running bash…)
//   phase — a Run phase the live group does not show (queued, waiting, stopping, compacting…)
//   task  — the active todo's own wording, always kept

import type { MessageKey } from '../i18n/messages.js';

type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;
export type ActivityStatusKind = 'work' | 'phase' | 'task';

const WORK_KEYS: Readonly<Record<string, MessageKey>> = {
  'Thinking…': 'activity.thinking',
  'Writing…': 'activity.writing',
  'Working…': 'activity.working',
  'Processing result…': 'activity.processingResult',
};

const PHASE_KEYS: Readonly<Record<string, MessageKey>> = {
  'Sending…': 'activity.sending',
  'Queued…': 'activity.queued',
  'Waiting for permission…': 'activity.waitingPermission',
  'Waiting for input…': 'activity.waitingInput',
  'Waiting for agents…': 'activity.waitingAgents',
  'Waiting for context capacity…': 'activity.waitingCapacity',
  'Waiting for Space…': 'activity.waitingSpace',
  'Recovering…': 'activity.recovering',
  'Recovering saved progress…': 'activity.savedRecovery',
  'Compacting context…': 'activity.compactingContext',
  'Stopping…': 'activity.stopping',
  'Stopping and repairing run state…': 'activity.stoppingRepair',
  'Stop status unknown…': 'taskDock.runUnconfirmed',
  'Run status unknown…': 'taskDock.runUnconfirmed',
};

const AGENT_COUNT = /^Waiting for (\d+) agents?…$/;
const RETRY_STATUS = /^Retrying (\d+)\/(\d+)…$/;
const TOOL_STATUS = /^(Running|Receiving) (.+)…$/;

export function activityStatusKind(status: string, isTaskStatus?: boolean): ActivityStatusKind {
  if (isTaskStatus) return 'task';
  if (WORK_KEYS[status] || TOOL_STATUS.test(status)) return 'work';
  if (PHASE_KEYS[status] || AGENT_COUNT.test(status) || RETRY_STATUS.test(status)) return 'phase';
  return 'task';
}

export function activityStatusText(
  status: string,
  sendingTooLong: boolean,
  t: Translate,
  isTaskStatus?: boolean,
): string {
  if (isTaskStatus) return status;
  if (sendingTooLong) return t('activity.sendingWaiting');
  const key = WORK_KEYS[status] ?? PHASE_KEYS[status];
  if (key) return t(key);
  const agents = AGENT_COUNT.exec(status);
  if (agents) return t('activity.waitingAgentCount', { count: Number(agents[1]) });
  const retry = RETRY_STATUS.exec(status);
  if (retry) {
    return t('activity.retryingProvider', {
      attempt: Number(retry[1]),
      maxAttempts: Number(retry[2]),
    });
  }
  const tool = TOOL_STATUS.exec(status);
  if (tool)
    return t(tool[1] === 'Running' ? 'activity.runningTool' : 'activity.receivingTool', {
      tool: tool[2]!,
    });
  return status;
}

export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}
