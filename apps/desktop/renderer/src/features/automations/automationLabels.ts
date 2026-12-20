import type {
  AutomationRunStatusT,
  AutomationStateT,
  AutomationSurfaceT,
  AutomationToolProfileT,
  AutomationTriggerKindT,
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
