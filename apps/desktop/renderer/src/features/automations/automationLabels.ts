import type {
  AutomationMissedPolicyT,
  AutomationOverlapPolicyT,
  AutomationRunStatusT,
  AutomationSessionModeT,
  AutomationStateT,
  AutomationSurfaceT,
  AutomationToolProfileT,
  AutomationTriggerKindT,
  AutomationTriggerT,
  PermissionMode,
} from '@kodax-space/space-ipc-schema';
import type { MessageKey } from '../../i18n/messages.js';

export const STATE_LABEL_KEY: Readonly<Record<AutomationStateT, MessageKey>> = {
  ready: 'automations.state.ready',
  running: 'automations.state.running',
  paused: 'automations.state.paused',
  completed: 'automations.state.completed',
  needs_review: 'automations.state.needs_review',
};

export const RUN_STATUS_LABEL_KEY: Readonly<Record<AutomationRunStatusT, MessageKey>> = {
  quiet_zero_token: 'automations.runStatus.quiet_zero_token',
  dispatched: 'automations.runStatus.dispatched',
  waiting_interaction: 'automations.runStatus.waiting_interaction',
  completed: 'automations.runStatus.completed',
  failed: 'automations.runStatus.failed',
  stopped: 'automations.runStatus.stopped',
  skipped_missed: 'automations.runStatus.skipped_missed',
  skipped_overlap: 'automations.runStatus.skipped_overlap',
  needs_review: 'automations.runStatus.needs_review',
};

export const TOOL_PROFILE_LABEL_KEY: Readonly<Record<AutomationToolProfileT, MessageKey>> = {
  monitor_readonly: 'automations.toolProfile.monitor_readonly',
  report_writer: 'automations.toolProfile.report_writer',
  full_automation: 'automations.toolProfile.full_automation',
};

export const PERMISSION_MODE_LABEL_KEY: Readonly<Record<PermissionMode, MessageKey>> = {
  plan: 'automations.permissionMode.plan',
  'accept-edits': 'automations.permissionMode.accept-edits',
  auto: 'automations.permissionMode.auto',
  'full-access': 'automations.permissionMode.full-access',
};

export const SURFACE_LABEL_KEY: Readonly<Record<AutomationSurfaceT, MessageKey>> = {
  code: 'automations.filter.code',
  partner: 'automations.filter.partner',
};

export const TRIGGER_KIND_LABEL_KEY: Readonly<Record<AutomationTriggerKindT, MessageKey>> = {
  manual: 'automations.triggerKind.manual',
  schedule: 'automations.triggerKind.schedule',
  timer: 'automations.triggerKind.timer',
  once: 'automations.triggerKind.once',
  watch: 'automations.triggerKind.watch',
  feed: 'automations.triggerKind.feed',
  data_watch: 'automations.triggerKind.data_watch',
};

export const MISSED_RUN_LABEL_KEY: Readonly<Record<AutomationMissedPolicyT, MessageKey>> = {
  skip: 'automations.missedRun.skip',
  'run-once': 'automations.missedRun.run-once',
};

export const OVERLAP_LABEL_KEY: Readonly<Record<AutomationOverlapPolicyT, MessageKey>> = {
  skip: 'automations.overlap.skip',
  serialize: 'automations.overlap.serialize',
};

export const SESSION_MODE_LABEL_KEY: Readonly<Record<AutomationSessionModeT, MessageKey>> = {
  isolated: 'automations.sessionMode.isolated',
  reuse_dedicated: 'automations.sessionMode.reuse_dedicated',
};

export const CONTINUITY_OPTION_LABEL_KEYS: readonly MessageKey[] = [
  'automations.form.continuityOption.0',
  'automations.form.continuityOption.1',
  'automations.form.continuityOption.2',
  'automations.form.continuityOption.3',
];

export const WEEKDAY_LABEL_KEYS: readonly MessageKey[] = [
  'automations.weekday.0',
  'automations.weekday.1',
  'automations.weekday.2',
  'automations.weekday.3',
  'automations.weekday.4',
  'automations.weekday.5',
  'automations.weekday.6',
];

export function stateBadgeClass(state: AutomationStateT): string {
  if (state === 'ready') return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400';
  if (state === 'running') return 'border-sky-500/30 bg-sky-500/10 text-sky-400';
  if (state === 'needs_review') return 'border-amber-500/30 bg-amber-500/10 text-amber-400';
  return 'border-border-default bg-surface-3 text-fg-muted';
}

export function runStatusBadgeClass(status: AutomationRunStatusT): string {
  if (status === 'completed') return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400';
  if (status === 'waiting_interaction' || status === 'needs_review') {
    return 'border-amber-500/30 bg-amber-500/10 text-amber-400';
  }
  if (status === 'failed') return 'border-red-500/30 bg-red-500/10 text-red-400';
  if (status === 'dispatched') return 'border-sky-500/30 bg-sky-500/10 text-sky-400';
  return 'border-border-default bg-surface-3 text-fg-muted';
}

export function formatProjectLabel(projectRoot: string): string {
  const normalized = projectRoot.replace(/\\/g, '/').replace(/\/+$/, '');
  const parts = normalized.split('/');
  return parts[parts.length - 1] || projectRoot;
}

export function formatShortTimestamp(iso: string): string {
  try {
    return new Date(iso).toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function formatEpochTimestamp(epochMs: number): string {
  try {
    return new Date(epochMs).toLocaleString([], {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return String(epochMs);
  }
}

function formatTimerInterval(seconds: number): string {
  if (seconds % 86_400 === 0) return `${seconds / 86_400}d`;
  if (seconds % 3_600 === 0) return `${seconds / 3_600}h`;
  if (seconds % 60 === 0) return `${seconds / 60}m`;
  return `${seconds}s`;
}

export function formatTriggersSummary(
  triggers: readonly AutomationTriggerT[],
  t: (key: MessageKey) => string,
): string {
  if (triggers.length === 0) return t('automations.detail.manualOnly');
  return triggers
    .map((trigger) => {
      if (trigger.kind === 'schedule') {
        const times = [...new Set(trigger.times)].sort().join(', ');
        if (trigger.cadence === 'daily') return `${t('automations.form.cadence.daily')} ${times}`;
        if (trigger.cadence === 'weekdays') {
          return `${t('automations.form.cadence.weekdays')} ${times}`;
        }
        const days = (trigger.weekdays ?? [])
          .slice()
          .sort((a, b) => a - b)
          .map((d) => t(WEEKDAY_LABEL_KEYS[d] ?? 'automations.weekday.0'))
          .join('/');
        return `${days} ${times}`;
      }
      if (trigger.kind === 'timer') {
        const base = `${t('automations.triggerKind.timer')} ${formatTimerInterval(trigger.seconds)}`;
        if (!trigger.window) return base;
        return `${base} (${trigger.window.start}–${trigger.window.end})`;
      }
      if (trigger.kind === 'once') {
        return `${t('automations.triggerKind.once')} ${formatShortTimestamp(trigger.at)}`;
      }
      if (trigger.kind === 'watch') {
        const streamLabel =
          trigger.stream === 'file_tail'
            ? t('automations.form.watchStream.file_tail')
            : t('automations.form.watchStream.directory');
        return `${t('automations.triggerKind.watch')} (${streamLabel}): ${trigger.path}`;
      }
      if (trigger.kind === 'feed') {
        return `${t('automations.triggerKind.feed')} (${formatTimerInterval(trigger.intervalSeconds)}): ${trigger.url}`;
      }
      const cond =
        trigger.condition.op === 'changed'
          ? 'changed'
          : `${trigger.condition.op} ${String(trigger.condition.value ?? '')}`.trim();
      return `${t('automations.triggerKind.data_watch')} (${trigger.extract.kind} · ${cond}): ${trigger.url}`;
    })
    .join(' · ');
}
