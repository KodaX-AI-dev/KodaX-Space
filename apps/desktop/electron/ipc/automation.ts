// IPC handlers for F097 Local Automations.

import type { ChannelInput, ChannelOutput } from '@kodax-space/space-ipc-schema';
import { AutomationController } from '../automation/controller.js';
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
  };
}

let sharedController: AutomationController | null = null;

function getSharedAutomationController(): AutomationController {
  if (sharedController === null) {
    sharedController = new AutomationController({
      onChanged: (payload) => {
        pushToRenderer('automation.changed', payload);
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
