// IPC handlers for F097 Local Automations.

import type {
  AutomationSessionModeT,
  ChannelInput,
  ChannelOutput,
} from '@kodax-space/space-ipc-schema';
import {
  AutomationController,
  type AutomationNotificationEvent,
} from '../automation/controller.js';
import { AutomationProposalService } from '../automation/proposals.js';
import { sessionFlagStore } from '../projects/session-flag-store.js';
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
  readonly proposalList: (
    input: ChannelInput<'automation.proposal.list'>,
  ) => Promise<ChannelOutput<'automation.proposal.list'>>;
  readonly proposalApply: (
    input: ChannelInput<'automation.proposal.apply'>,
  ) => Promise<ChannelOutput<'automation.proposal.apply'>>;
  readonly proposalDismiss: (
    input: ChannelInput<'automation.proposal.dismiss'>,
  ) => Promise<ChannelOutput<'automation.proposal.dismiss'>>;
}

export function createAutomationHandlers(
  controller: AutomationController,
  proposals?: AutomationProposalService,
): AutomationHandlers {
  const proposalService = proposals ?? new AutomationProposalService({ controller });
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
    proposalList: async () => ({
      proposals: proposalService.list(),
    }),
    proposalApply: async (input) => proposalService.apply(input),
    proposalDismiss: async (input) => ({
      dismissed: proposalService.dismiss(input.proposalId),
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
let sharedProposalService: AutomationProposalService | null = null;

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
      notify: async (event) => {
        const { showNativeNotification } = await import('./notification.js');
        await showNativeNotification({
          title: truncateNotificationText(event.definition.name, 80),
          body: formatAutomationNotificationBody(event),
          ...(event.run?.sessionId ? { sessionId: event.run.sessionId } : {}),
          surface: event.definition.surface,
          projectRoot: event.definition.projectRoot,
          silent: false,
        });
      },
    });
  }
  return sharedController;
}

export function lookupAutomationSessionForQuiet(
  sessionId: string,
): { readonly sessionMode: AutomationSessionModeT } | null {
  return sharedController ? sharedController.lookupAutomationSession(sessionId) : null;
}

export async function archiveAutomationQuietSession(sessionId: string): Promise<void> {
  if (sharedController) {
    await sharedController.archiveQuietSession(sessionId);
  }
}

export function getSharedAutomationProposalService(): AutomationProposalService {
  if (sharedProposalService === null) {
    sharedProposalService = new AutomationProposalService({
      controller: getSharedAutomationController(),
      onChange: (proposals) => {
        pushToRenderer('automation.proposal.updated', { proposals: [...proposals] });
      },
    });
  }
  return sharedProposalService;
}

export function registerAutomationChannels(
  controller: AutomationController = getSharedAutomationController(),
  proposals: AutomationProposalService = getSharedAutomationProposalService(),
): void {
  const handlers = createAutomationHandlers(controller, proposals);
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
  registerChannel('automation.proposal.list', handlers.proposalList);
  registerChannel('automation.proposal.apply', handlers.proposalApply);
  registerChannel('automation.proposal.dismiss', handlers.proposalDismiss);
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
  if (sharedProposalService !== null) {
    sharedProposalService.dispose();
    sharedProposalService = null;
  }
  if (sharedController === null) return;
  const controller = sharedController;
  sharedController = null;
  await controller.close();
}
