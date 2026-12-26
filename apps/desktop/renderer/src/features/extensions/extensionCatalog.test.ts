import assert from 'node:assert/strict';
import test from 'node:test';
import type {
  SpaceExtensionT,
  SpaceExtensionUiCatalogEntryT,
} from '@kodax-space/space-ipc-schema';
import { createExtensionCatalog, type ExtensionCatalogApi } from './extensionCatalog.js';

const extension: SpaceExtensionT = {
  installationId: '11111111-1111-4111-8111-111111111111',
  id: 'partner-library',
  name: 'Partner library',
  description: 'Experts and connectors',
  version: '1.0.0',
  enabled: true,
  status: 'active',
  source: 'user',
  firstInstalledAt: 1788134400000,
  installedAt: 1788134400000,
  hasView: true,
  commandCount: 0,
  expertCount: 0,
  connectorCount: 0,
};

const uiEntry: SpaceExtensionUiCatalogEntryT = {
  installationId: '22222222-2222-4222-8222-222222222222',
  extensionId: 'kodax.office-essentials',
  extensionName: 'Office Essentials',
  extensionVersion: '0.1.0',
  firstInstalledAt: 100,
  installedAt: 100,
  commands: [
    { id: 'sum', title: '总结', action: { type: 'composer.insertText', text: '请总结：' } },
  ],
  contributes: {
    composerQuickActions: [{ command: 'sum' }],
    composerMenus: [],
    commandPalette: [{ command: 'sum' }],
  },
};

function fixture() {
  let entries: SpaceExtensionT[] = [];
  let uiEntries: SpaceExtensionUiCatalogEntryT[] = [];
  let listener: ((extensions: SpaceExtensionT[]) => void) | undefined;
  const calls: string[] = [];
  const api: ExtensionCatalogApi = {
    list: async () => entries,
    listUiCatalog: async () => uiEntries,
    install: async () => {
      calls.push('install');
      entries = [extension];
      return { extension };
    },
    setEnabled: async (extensionId, enabled, installationId) => {
      calls.push(
        `enabled:${extensionId}:${enabled}${installationId ? `:${installationId}` : ''}`,
      );
      const updated = {
        ...extension,
        enabled,
        status: enabled ? ('active' as const) : ('disabled' as const),
      };
      entries = [updated];
      return updated;
    },
    uninstall: async (extensionId, installationId) => {
      calls.push(`uninstall:${extensionId}${installationId ? `:${installationId}` : ''}`);
      entries = installationId
        ? entries.filter((item) => item.installationId !== installationId)
        : [];
    },
    subscribe: (next) => {
      listener = next;
      return () => {
        listener = undefined;
      };
    },
  };
  return {
    api,
    calls,
    setUiEntries: (next: SpaceExtensionUiCatalogEntryT[]) => {
      uiEntries = next;
    },
    publish: (next: SpaceExtensionT[]) => listener?.(next),
  };
}

test('catalog lifecycle exposes the installed package and removes its navigation on disable/uninstall', async () => {
  const { api, calls } = fixture();
  const catalog = createExtensionCatalog(api);
  await catalog.refresh();
  assert.deepEqual(catalog.getSnapshot().extensions, []);
  assert.equal(catalog.getSnapshot().loading, false);

  await catalog.install();
  assert.equal(catalog.getSnapshot().extensions[0]?.id, extension.id);
  await catalog.setEnabled(extension.id, false);
  assert.equal(catalog.getSnapshot().extensions[0]?.enabled, false);
  await catalog.uninstall(extension.id);
  assert.deepEqual(catalog.getSnapshot().extensions, []);
  assert.deepEqual(calls, [
    'install',
    'enabled:partner-library:false',
    'uninstall:partner-library',
  ]);
});

test('a cancelled file picker leaves the installed library unchanged', async () => {
  const { api } = fixture();
  api.list = async () => [extension];
  api.install = async () => ({ cancelled: true });
  const catalog = createExtensionCatalog(api);
  await catalog.refresh();
  assert.deepEqual(await catalog.install(), { cancelled: true });
  assert.deepEqual(catalog.getSnapshot().extensions, [extension]);
});

test('a failed lifecycle request does not pretend the extension was changed', async () => {
  const { api } = fixture();
  api.list = async () => [extension];
  api.uninstall = async () => {
    throw new Error('package is in use');
  };
  const catalog = createExtensionCatalog(api);
  await catalog.refresh();
  await assert.rejects(catalog.uninstall(extension.id), /package is in use/);
  assert.deepEqual(catalog.getSnapshot().extensions, [extension]);
});

test('an extension change event wins over an older list response', async () => {
  const { api, publish } = fixture();
  let resolveList!: (entries: SpaceExtensionT[]) => void;
  api.list = () =>
    new Promise((resolve) => {
      resolveList = resolve;
    });
  const catalog = createExtensionCatalog(api);
  const stop = catalog.connect();
  publish([{ ...extension, enabled: false }]);
  resolveList([extension]);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(catalog.getSnapshot().extensions[0]?.enabled, false);
  assert.equal(catalog.getSnapshot().loading, false);
  stop();
});

test('catalog reports load failures and can retry without a page reload', async () => {
  const { api } = fixture();
  api.list = async () => {
    throw new Error('offline');
  };
  const catalog = createExtensionCatalog(api);
  await catalog.refresh();
  assert.equal(catalog.getSnapshot().error, 'offline');
  assert.equal(catalog.getSnapshot().loading, false);
  api.list = async () => [extension];
  await catalog.refresh();
  assert.equal(catalog.getSnapshot().error, null);
  assert.deepEqual(catalog.getSnapshot().extensions, [extension]);
});

test('disconnect ignores a late response and unregisters the change listener', async () => {
  const { api, publish } = fixture();
  let resolveList!: (entries: SpaceExtensionT[]) => void;
  api.list = () =>
    new Promise((resolve) => {
      resolveList = resolve;
    });
  const catalog = createExtensionCatalog(api);
  const stop = catalog.connect();
  stop();
  const snapshot = catalog.getSnapshot();
  publish([extension]);
  resolveList([extension]);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(catalog.getSnapshot(), snapshot);
});

test('catalog loads uiCatalog alongside list and uninstalls conflicting duplicates by installationId', async () => {
  const { api, calls, setUiEntries } = fixture();
  const conflictA: SpaceExtensionT = {
    ...extension,
    installationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    id: 'com.company.office',
    status: 'invalid',
    statusReason: 'Duplicate extension ID conflict',
  };
  const conflictB: SpaceExtensionT = {
    ...extension,
    installationId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    id: 'com.company.office',
    status: 'invalid',
    statusReason: 'Duplicate extension ID conflict',
    hasView: false,
  };
  api.list = async () => [conflictA, conflictB];
  setUiEntries([uiEntry]);

  const catalog = createExtensionCatalog(api);
  await catalog.refresh();
  assert.equal(catalog.getSnapshot().uiCatalog.length, 1);
  assert.equal(catalog.getSnapshot().extensions.length, 2);

  await catalog.uninstall('com.company.office', conflictA.installationId);
  assert.equal(
    calls.includes(`uninstall:com.company.office:${conflictA.installationId}`),
    true,
  );
  assert.deepEqual(
    catalog.getSnapshot().extensions.map((item) => item.installationId),
    [conflictB.installationId],
  );
});

test('uiCatalog load failure clears stale entries and surfaces the error instead of swallowing it', async () => {
  const { api } = fixture();
  api.list = async () => [extension];
  api.listUiCatalog = async () => {
    throw new Error('ui catalog unavailable');
  };
  const catalog = createExtensionCatalog(api);
  await catalog.refresh();
  assert.deepEqual(catalog.getSnapshot().uiCatalog, []);
  assert.equal(catalog.getSnapshot().error, 'ui catalog unavailable');
});

test('an unavailable extension subscription is reported without crashing the core shell', () => {
  const { api } = fixture();
  api.subscribe = () => {
    throw new Error('extension channel unavailable');
  };
  const catalog = createExtensionCatalog(api);
  assert.doesNotThrow(() => catalog.connect());
  assert.equal(catalog.getSnapshot().error, 'extension channel unavailable');
  assert.equal(catalog.getSnapshot().loading, false);
  assert.deepEqual(catalog.getSnapshot().extensions, []);
});

test('catalog works without listUiCatalog, notifies subscribers, and refreshes on concurrent revision', async () => {
  const { api, publish } = fixture();
  delete api.listUiCatalog;
  let notifications = 0;
  const catalog = createExtensionCatalog(api);
  const stopListen = catalog.subscribe(() => {
    notifications += 1;
  });

  await catalog.refresh();
  assert.deepEqual(catalog.getSnapshot().uiCatalog, []);
  assert.ok(notifications >= 1);

  // Concurrent change during install / setEnabled / uninstall triggers a full refresh.
  let refreshCount = 0;
  const origList = api.list;
  api.list = async () => {
    refreshCount += 1;
    return origList();
  };
  const stop = catalog.connect();
  api.install = async () => {
    publish([extension]);
    return { extension };
  };
  await catalog.install();
  api.setEnabled = async () => {
    publish([{ ...extension, enabled: false, status: 'disabled' }]);
    return { ...extension, enabled: false, status: 'disabled' };
  };
  await catalog.setEnabled(extension.id, false);
  api.uninstall = async () => {
    publish([]);
  };
  await catalog.uninstall(extension.id);
  assert.ok(refreshCount >= 4);
  stop();
  stopListen();
});

test('push-triggered uiCatalog refresh failure clears stale quick actions and records error', async () => {
  const { api, publish, setUiEntries } = fixture();
  setUiEntries([uiEntry]);
  const catalog = createExtensionCatalog(api);
  const stop = catalog.connect();
  await catalog.refresh();
  assert.equal(catalog.getSnapshot().uiCatalog.length, 1);

  api.listUiCatalog = async () => {
    throw new Error('ui refresh broke');
  };
  publish([extension]);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(catalog.getSnapshot().uiCatalog, []);
  assert.equal(catalog.getSnapshot().error, 'ui refresh broke');
  stop();
});

test('confirmed same-ID replacement immediately evicts displaced installation from extensions and uiCatalog', async () => {
  const { api, setUiEntries } = fixture();
  const activeV1: SpaceExtensionT = {
    ...extension,
    installationId: uiEntry.installationId,
    id: uiEntry.extensionId,
    name: uiEntry.extensionName,
    version: '1.0.0',
    enabled: true,
    status: 'active',
    hasView: false,
    commandCount: 1,
  };
  const replacedV2: SpaceExtensionT = {
    ...activeV1,
    installationId: '33333333-3333-4333-8333-333333333333',
    version: '2.0.0',
    enabled: false,
    status: 'disabled',
  };
  api.list = async () => [activeV1];
  setUiEntries([uiEntry]);
  let resolveUiRefresh!: (entries: SpaceExtensionUiCatalogEntryT[]) => void;
  let refreshStarted = false;
  api.install = async () => {
    setUiEntries([]);
    api.listUiCatalog = () => {
      refreshStarted = true;
      return new Promise((resolve) => {
        resolveUiRefresh = resolve;
      });
    };
    return { extension: replacedV2 };
  };

  const catalog = createExtensionCatalog(api);
  await catalog.refresh();
  assert.equal(catalog.getSnapshot().uiCatalog.length, 1);

  await catalog.install({
    filePath: '/tmp/office-v2.space-extension',
    replaceConfirmation: {
      expectedArchiveSha256: 'a'.repeat(64),
      expectedInstallationId: activeV1.installationId,
      expectedVersion: '1.0.0',
      expectedInstalledAt: activeV1.installedAt,
    },
  });
  // Synchronously evicted BEFORE the background listUiCatalog refresh even resolves!
  assert.equal(refreshStarted, true);
  assert.deepEqual(
    catalog.getSnapshot().extensions.map((item) => item.installationId),
    [replacedV2.installationId],
  );
  assert.deepEqual(catalog.getSnapshot().uiCatalog, []);
  resolveUiRefresh([]);
  await Promise.resolve();
  assert.deepEqual(catalog.getSnapshot().uiCatalog, []);
});
