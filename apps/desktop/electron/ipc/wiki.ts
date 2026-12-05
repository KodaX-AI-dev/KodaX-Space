// Wiki Knowledge Base IPC handlers (F154 T3).

import { promises as fs } from 'node:fs';
import { createRequire } from 'node:module';
import type { ChannelInput, ChannelOutput } from '@kodax-space/space-ipc-schema';
import { projectStore } from '../projects/store.js';
import { wikiRegistryStore, type WikiRegistryStore } from '../wiki/registry-store.js';
import { registerChannel } from './register.js';
import { validateProjectRoot } from './validate.js';

export interface WikiHandlerDeps {
  readonly store: WikiRegistryStore;
  readonly assertProjectAllowed: (projectRoot: string) => Promise<string>;
  readonly openPath: (target: string) => Promise<string>;
}

function getShell(): typeof import('electron').shell {
  // Lazy require keeps node:test importable without an Electron runtime.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const meta = typeof require !== 'undefined' ? null : (import.meta as any);
  const req = meta ? createRequire(meta.url) : require;
  return (req('electron') as typeof import('electron')).shell;
}

function validateLocalDirectoryPath(rawPath: string): string {
  if (rawPath.startsWith('\\\\') || rawPath.startsWith('//')) {
    throw new Error('Wiki directory cannot be a network path');
  }
  return validateProjectRoot(rawPath);
}

export interface WikiHandlers {
  readonly list: () => Promise<ChannelOutput<'wiki.list'>>;
  readonly create: (input: ChannelInput<'wiki.create'>) => Promise<ChannelOutput<'wiki.create'>>;
  readonly registerExternal: (
    input: ChannelInput<'wiki.registerExternal'>,
  ) => Promise<ChannelOutput<'wiki.registerExternal'>>;
  readonly unregister: (
    input: ChannelInput<'wiki.unregister'>,
  ) => Promise<ChannelOutput<'wiki.unregister'>>;
  readonly policyUpdate: (
    input: ChannelInput<'wiki.policy.update'>,
  ) => Promise<ChannelOutput<'wiki.policy.update'>>;
  readonly openFolder: (
    input: ChannelInput<'wiki.openFolder'>,
  ) => Promise<ChannelOutput<'wiki.openFolder'>>;
  readonly mountsList: (
    input: ChannelInput<'wiki.mounts.list'>,
  ) => Promise<ChannelOutput<'wiki.mounts.list'>>;
  readonly mountsSet: (
    input: ChannelInput<'wiki.mounts.set'>,
  ) => Promise<ChannelOutput<'wiki.mounts.set'>>;
}

export function createWikiHandlers(deps: WikiHandlerDeps): WikiHandlers {
  return {
    async list() {
      return { wikis: await deps.store.listWikis() };
    },

    async create(input) {
      const projectRoot = input.projectRoot
        ? await deps.assertProjectAllowed(input.projectRoot)
        : undefined;
      const customDir = input.customDir ? validateLocalDirectoryPath(input.customDir) : undefined;
      const created = await deps.store.createWiki({
        name: input.name,
        description: input.description,
        template: input.template,
        scope: input.scope,
        ...(projectRoot ? { projectRoot } : {}),
        ...(customDir ? { customDir } : {}),
      });
      return {
        wiki: created.wiki,
        createdFiles: [...created.createdFiles],
        existingFiles: [...created.existingFiles],
      };
    },

    async registerExternal(input) {
      const rootDir = validateLocalDirectoryPath(input.rootDir);
      const registered = await deps.store.registerExternalWiki({
        rootDir,
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
      });
      return {
        wiki: registered.wiki,
        createdFiles: [...registered.createdFiles],
        existingFiles: [...registered.existingFiles],
        alreadyRegistered: registered.alreadyRegistered,
      };
    },

    async unregister(input) {
      return deps.store.unregisterWiki(input.wikiId);
    },

    async policyUpdate(input) {
      const wiki = await deps.store.updateWikiPolicy(input.wikiId, {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.allowedProviders !== undefined
          ? { allowedProviders: input.allowedProviders }
          : {}),
      });
      return { wiki };
    },

    async openFolder(input) {
      const wiki = await deps.store.getWiki(input.wikiId);
      if (!wiki || !wiki.exists) {
        return { opened: false, reason: 'not-found' };
      }
      try {
        const stat = await fs.stat(wiki.rootDir);
        if (!stat.isDirectory()) return { opened: false, reason: 'not-found' };
        const errorMessage = await deps.openPath(wiki.rootDir);
        return errorMessage.length === 0 ? { opened: true } : { opened: false, reason: 'failed' };
      } catch {
        return { opened: false, reason: 'failed' };
      }
    },

    async mountsList(input) {
      const projectRoot = await deps.assertProjectAllowed(input.projectRoot);
      return { mounts: await deps.store.listProjectMounts(projectRoot) };
    },

    async mountsSet(input) {
      const projectRoot = await deps.assertProjectAllowed(input.projectRoot);
      return { mounts: await deps.store.setProjectMounts(projectRoot, input.mounts) };
    },
  };
}

function defaultWikiDeps(): WikiHandlerDeps {
  return {
    store: wikiRegistryStore,
    assertProjectAllowed: (projectRoot) => projectStore.assertAllowed(projectRoot),
    openPath: (target) => getShell().openPath(target),
  };
}

export function registerWikiChannels(): void {
  const handlers = createWikiHandlers(defaultWikiDeps());

  registerChannel('wiki.list', () => handlers.list());
  registerChannel('wiki.create', (input) => handlers.create(input));
  registerChannel('wiki.registerExternal', (input) => handlers.registerExternal(input));
  registerChannel('wiki.unregister', (input) => handlers.unregister(input));
  registerChannel('wiki.policy.update', (input) => handlers.policyUpdate(input));
  registerChannel('wiki.openFolder', (input) => handlers.openFolder(input));
  registerChannel('wiki.mounts.list', (input) => handlers.mountsList(input));
  registerChannel('wiki.mounts.set', (input) => handlers.mountsSet(input));
}
