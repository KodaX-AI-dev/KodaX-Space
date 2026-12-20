// IPC handlers for F097 Local Automations.

import type { ChannelInput, ChannelOutput } from '@kodax-space/space-ipc-schema';
import {
  AutomationController,
  type AutomationNotificationEvent,
} from '../automation/controller.js';
import { sessionFlagStore } from '../projects/session-flag-store.js';
import { showNativeNotification } from './notification.js';
import { pushToRenderer } from './push.js';
import { registerChannel } from './register.js';

export interface AutomationHandlers {
  readonly list: (
    input: ChannelInput<'automation.list'>,
  ) => Promise<ChannelOutput<'automation.list'>>;
  readonly get: (input: ChannelInput<'automation.get'>) => Promise<ChannelOutput<'automation.get'>>;
  readonly create: (
    input: ChannelInput<'automation.create'>,
  ) => Promise<ChannelOutput<'automation.create'>>;
  readonly update: (
    input: ChannelInput<'automation.update'>,
  ) => Promise<ChannelOutput<'automation.update'>>;
  readonly delete: (
    input: ChannelInput<'automation.delete'>,
  ) => Promise<ChannelOutput<'automation.delete'>>;
  readonly setEnabled: (
    input: ChannelInput<'automation.setEnabled'>,
  ) => Promise<ChannelOutput<'automation.setEnabled'>>;
  readonly runNow: (
    input: ChannelInput<'automation.runNow'>,
  ) => Promise<ChannelOutput<'automation.runNow'>>;
  readonly listRuns: (
    input: ChannelInput<'automation.listRuns'>,
  ) => Promise<ChannelOutput<'automation.listRuns'>>;
  readonly previewSchedule: (
    input: ChannelInput<'automation.previewSchedule'>,
  ) => Promise<ChannelOutput<'automation.previewSchedule'>>;
  readonly dryRunTrigger: (
    input: ChannelInput<'automation.dryRunTrigger'>,
  ) => Promise<ChannelOutput<'automation.dryRunTrigger'>>;
  readonly resolveReview: (
    input: ChannelInput<'automation.resolveReview'>,
  ) => Promise<ChannelOutput<'automation.resolveReview'>>;
}

export function createAutomationHandlers(controller: AutomationController): AutomationHandlers {
  return {
    list: async (input) => ({
      automations: await controller.list(input),
    }),
    get: async (input) => ({
      automation: await controller.get(input.id),
    }),
    create: async (input) => ({
      automation: await controller.create(input),
    }),
    update: async (input) => ({
      automation: await controller.update(input),
    }),
    delete: async (input) => ({
      deleted: await controller.delete(input.id),
    }),
    setEnabled: async (input) => ({
      automation: await controller.setEnabled(input),
    }),
    runNow: async (input) => controller.runNow(input.id),
    listRuns: async (input) => ({
      runs: await controller.listRuns(input.definitionId, input.limit),
    }),
    previewSchedule: async (input) => controller.previewSchedule(input),
    dryRunTrigger: async (input) => controller.dryRunTrigger(input),
    resolveReview: async (input) => ({
      definition: await controller.resolveReview(input.definitionId, input.action),
    }),
  };
}

function truncateNotificationText(text: string, maxLen: number): string {
  const trimmed = text.trim();
  return trimmed.length <= maxLen ? trimmed : `${trimmed.slice(0, maxLen - 1)}…`;
}

function formatAutomationNotificationBody(event: AutomationNotificationEvent): string {
  if (event.kind === 'waiting_interaction') {
    return 'Action required: approval or input needed.';
  }
  if (event.kind === 'needs_review') {
    return truncateNotificationText(
      event.message ?? event.definition.reviewReason ?? 'Automation paused for review.',
      280,
    );
  }
  if (event.kind === 'warning') {
    return truncateNotificationText(event.message ?? 'Automation probe warning.', 280);
  }
  if (event.kind === 'failed') {
    return truncateNotificationText(event.run?.errorMessage ?? event.message ?? 'Automation run failed.', 280);
  }
  return truncateNotificationText(event.run?.summary ?? 'Automation run completed.', 280);
}

let sharedController: AutomationController | null = null;

function getSharedAutomationController(): AutomationController {
  if (sharedController === null) {
    sharedController = new AutomationController({
      onChanged: (payload) => {
        pushToRenderer('automation.changed', payload);
      },
      archiveSession: async (sessionId) => {
        const flags = await sessionFlagStore.set(sessionId, { archived: true });
        pushToRenderer('session.flags.changed', {
          flags,
          clearUnreadSessionIds: [sessionId],
        });
      },
      notify: (event) => {
        void showNativeNotification({
          title: truncateNotificationText(event.definition.name, 80),
          body: formatAutomationNotificationBody(event),
          ...(event.run?.sessionId ? { sessionId: event.run.sessionId } : {}),
          surface: event.definition.surface,
          projectRoot: event.definition.projectRoot,
          silent: false,
        }).catch(() => {
          // Best-effort OS notification; automation lifecycle must continue regardless.
        });
      },
    });
  }
  return sharedController;
}

export function registerAutomationChannels(
  controller: AutomationController = getSharedAutomationController(),
): void {
  const handlers = createAutomationHandlers(controller);
  registerChannel('automation.list', handlers.list);
  registerChannel('automation.get', handlers.get);
  registerChannel('automation.create', handlers.create);
  registerChannel('automation.update', handlers.update);
  registerChannel('automation.delete', handlers.delete);
  registerChannel('automation.setEnabled', handlers.setEnabled);
  registerChannel('automation.runNow', handlers.runNow);
  registerChannel('automation.listRuns', handlers.listRuns);
  registerChannel('automation.previewSchedule', handlers.previewSchedule);
  registerChannel('automation.dryRunTrigger', handlers.dryRunTrigger);
  registerChannel('automation.resolveReview', handlers.resolveReview);
}

export function recoverAutomationOnBoot(): void {
  getSharedAutomationController().recoverOnBoot();
}

export function startAutomationScheduler(): void {
  getSharedAutomationController().start();
}

export function notifyAutomationSystemResume(): void {
  sharedController?.notifySystemResume();
}

export async function disposeAutomationController(): Promise<void> {
  if (sharedController === null) return;
  const controller = sharedController;
  sharedController = null;
  await controller.close();
}
