import assert from 'node:assert/strict';
import test from 'node:test';
import type { MenuItemConstructorOptions } from 'electron';
import type {
  ExtensionMenuDispatchPayloadT,
  SpaceExtensionUiCatalogEntryT,
} from '@kodax-space/space-ipc-schema';
import {
  ExtensionApplicationMenuController,
  ExtensionMenuTargetRegistry,
  buildExtensionMenuModel,
  buildNativeApplicationMenuTemplate,
  type DispatchTargetWebContents,
} from './application-menu.js';

function makeMenuEntry(
  index: number,
  overrides: Partial<SpaceExtensionUiCatalogEntryT> = {},
): SpaceExtensionUiCatalogEntryT {
  const num = String(index).padStart(2, '0');
  return {
    installationId: `00000000-0000-4000-8000-0000000000${num}`,
    extensionId: `example.ext-${num}`,
    extensionName: `Ext ${num}`,
    extensionVersion: '1.0.0',
    firstInstalledAt: index * 100,
    installedAt: index * 100,
    commands: [
      {
        id: `cmd-${num}`,
        title: `Action ${num}`,
        action: { type: 'composer.insertText', text: `Template ${num}\n` },
      },
    ],
    contributes: {
      composerQuickActions: [],
      composerMenus: [],
      commandPalette: [],
      applicationMenus: [
        {
          id: `grp-${num}`,
          title: `Group ${num}`,
          commands: [`cmd-${num}`],
        },
      ],
    },
    ...overrides,
  };
}

function collectAllMenuItems(
  items: readonly MenuItemConstructorOptions[],
): MenuItemConstructorOptions[] {
  const out: MenuItemConstructorOptions[] = [];
  for (const item of items) {
    out.push(item);
    if (Array.isArray(item.submenu)) {
      out.push(...collectAllMenuItems(item.submenu));
    }
  }
  return out;
}

test('buildExtensionMenuModel groups by source order, caps top-level at 8 with overflow, disambiguates duplicate names, and returns null when empty', () => {
  // Empty catalog or non-menu catalog -> null
  assert.equal(
    buildExtensionMenuModel({
      uiCatalog: [],
      surface: 'code',
      eligible: true,
      locale: 'en-US',
    }),
    null,
  );
  assert.equal(
    buildExtensionMenuModel({
      uiCatalog: [
        makeMenuEntry(1, {
          contributes: {
            composerQuickActions: [{ command: 'cmd-01' }],
            composerMenus: [],
            commandPalette: [],
          },
        }),
      ],
      surface: 'code',
      eligible: true,
      locale: 'en-US',
    }),
    null,
  );

  // Wrong surface -> null
  assert.equal(
    buildExtensionMenuModel({
      uiCatalog: [
        makeMenuEntry(1, {
          contributes: {
            composerQuickActions: [],
            composerMenus: [],
            commandPalette: [],
            applicationMenus: [
              { id: 'partner-only', title: '办公菜单', surfaces: ['partner'], commands: ['cmd-01'] },
            ],
          },
        }),
      ],
      surface: 'code',
      eligible: true,
      locale: 'zh-CN',
    }),
    null,
  );

  // 10 active extensions in scrambled order, including two sharing the same extensionName & command title
  const entries: SpaceExtensionUiCatalogEntryT[] = [
    makeMenuEntry(10),
    makeMenuEntry(2, {
      extensionId: 'org.beta.sales',
      extensionName: 'Sales Helper',
      firstInstalledAt: 200,
      commands: [
        {
          id: 'follow-up',
          title: 'Follow Up',
          action: { type: 'composer.insertText', text: 'Beta follow-up' },
        },
      ],
      contributes: {
        composerQuickActions: [],
        composerMenus: [],
        commandPalette: [],
        applicationMenus: [{ id: 'g', title: 'Clients', commands: ['follow-up'] }],
      },
    }),
    makeMenuEntry(1, {
      extensionId: 'org.alpha.sales',
      extensionName: 'Sales Helper',
      firstInstalledAt: 100,
      commands: [
        {
          id: 'follow-up',
          title: 'Follow Up',
          action: { type: 'composer.insertText', text: 'Alpha follow-up' },
        },
      ],
      contributes: {
        composerQuickActions: [],
        composerMenus: [],
        commandPalette: [],
        applicationMenus: [{ id: 'g', title: 'Clients', commands: ['follow-up'] }],
      },
    }),
    makeMenuEntry(3),
    makeMenuEntry(4),
    makeMenuEntry(5),
    makeMenuEntry(6),
    makeMenuEntry(7),
    makeMenuEntry(8),
    makeMenuEntry(9),
  ];

  const modelEn = buildExtensionMenuModel({
    uiCatalog: entries,
    surface: 'code',
    eligible: true,
    locale: 'en-US',
  });
  assert.ok(modelEn);
  assert.equal(modelEn.label, 'Extensions');
  assert.equal(modelEn.overflowLabel, 'More Extensions');
  assert.equal(modelEn.primarySources.length, 8);
  assert.equal(modelEn.overflowSources.length, 2);

  // Ordered by firstInstalledAt ascending, same-name extensions disambiguated with ID, same-title commands never deduplicated
  assert.equal(modelEn.primarySources[0]?.extensionId, 'org.alpha.sales');
  assert.equal(modelEn.primarySources[0]?.displayLabel, 'Sales Helper (org.alpha.sales)');
  assert.equal(modelEn.primarySources[0]?.groups[0]?.items[0]?.title, 'Follow Up');
  assert.equal(modelEn.primarySources[1]?.extensionId, 'org.beta.sales');
  assert.equal(modelEn.primarySources[1]?.displayLabel, 'Sales Helper (org.beta.sales)');
  assert.equal(modelEn.primarySources[1]?.groups[0]?.items[0]?.title, 'Follow Up');
  assert.equal(modelEn.primarySources[2]?.displayLabel, 'Ext 03');
  assert.equal(modelEn.overflowSources[0]?.extensionId, 'example.ext-09');
  assert.equal(modelEn.overflowSources[1]?.extensionId, 'example.ext-10');

  // zh-CN locale & ineligible flag disables all command items
  const modelZh = buildExtensionMenuModel({
    uiCatalog: entries.slice(0, 2),
    surface: 'partner',
    eligible: false,
    locale: 'zh-CN',
  });
  assert.ok(modelZh);
  assert.equal(modelZh.label, '扩展');
  assert.equal(modelZh.overflowLabel, '更多扩展');
  assert.equal(modelZh.primarySources[0]?.groups[0]?.items[0]?.enabled, false);
});

test('buildNativeApplicationMenuTemplate preserves native roles on macOS, escapes mnemonics, never sets role/accelerator on extension items, and omits on non-macOS', () => {
  const clicked: Array<{
    menuRevision: number;
    installationId: string;
    installedAt: number;
    commandId: string;
  }> = [];
  const entries = [
    makeMenuEntry(1, {
      extensionName: 'Sales & Ops',
      commands: [
        {
          id: 'cmd-01',
          title: 'Draft & Send',
          action: { type: 'composer.insertText', text: 'Draft' },
        },
      ],
      contributes: {
        composerQuickActions: [],
        composerMenus: [],
        commandPalette: [],
        applicationMenus: [{ id: 'grp', title: 'Clients & Deals', commands: ['cmd-01'] }],
      },
    }),
  ];

  // macOS with active entries: preserves App, Edit, View, Window + appends Extensions
  const macTemplate = buildNativeApplicationMenuTemplate({
    platform: 'darwin',
    appName: 'KodaX Space',
    locale: 'en-US',
    uiCatalog: entries,
    surface: 'code',
    eligible: true,
    menuRevision: 7,
    onSelectCommand: (ref) => clicked.push(ref),
  });
  assert.deepEqual(
    macTemplate.map((m) => m.label),
    ['KodaX Space', 'Edit', 'View', 'Window', 'Extensions'],
  );

  // Edit menu retains native roles
  const editMenu = macTemplate.find((m) => m.label === 'Edit');
  assert.ok(editMenu && Array.isArray(editMenu.submenu));
  const editRoles = editMenu.submenu.map((item) => item.role).filter(Boolean);
  assert.ok(editRoles.includes('copy') && editRoles.includes('paste') && editRoles.includes('undo'));

  // Extension menu items escape `&`, never set `role` or `accelerator`, and wire click
  const extMenu = macTemplate.find((m) => m.label === 'Extensions');
  assert.ok(extMenu && Array.isArray(extMenu.submenu));
  const allExtItems = collectAllMenuItems(extMenu.submenu);
  assert.ok(allExtItems.length >= 3);
  for (const item of allExtItems) {
    assert.equal(item.role, undefined);
    assert.equal(item.accelerator, undefined);
  }
  const sourceItem = extMenu.submenu[0]!;
  assert.equal(sourceItem.label, 'Sales && Ops');
  const groupItem = (sourceItem.submenu as MenuItemConstructorOptions[])[0]!;
  assert.equal(groupItem.label, 'Clients && Deals');
  const leafItem = (groupItem.submenu as MenuItemConstructorOptions[])[0]!;
  assert.equal(leafItem.label, 'Draft && Send');
  assert.equal(leafItem.enabled, true);
  assert.equal(typeof leafItem.click, 'function');
  (leafItem.click as () => void)();
  assert.deepEqual(clicked, [
    {
      menuRevision: 7,
      installationId: entries[0]!.installationId,
      installedAt: 100,
      commandId: 'cmd-01',
    },
  ]);

  // Empty catalog removes top-level Extensions menu completely on macOS
  const macEmpty = buildNativeApplicationMenuTemplate({
    platform: 'darwin',
    appName: 'KodaX Space',
    locale: 'en-US',
    uiCatalog: [],
    surface: 'code',
    eligible: true,
    menuRevision: 8,
    onSelectCommand: () => undefined,
  });
  assert.deepEqual(
    macEmpty.map((m) => m.label),
    ['KodaX Space', 'Edit', 'View', 'Window'],
  );

  // Non-macOS (win32 / linux) never duplicates Extensions in native menu
  const winTemplate = buildNativeApplicationMenuTemplate({
    platform: 'win32',
    appName: 'KodaX Space',
    locale: 'en-US',
    uiCatalog: entries,
    surface: 'code',
    eligible: true,
    menuRevision: 9,
    onSelectCommand: () => undefined,
  });
  assert.equal(
    winTemplate.some((m) => m.label === 'Extensions' || m.label === '扩展'),
    false,
  );
});

test('ExtensionMenuTargetRegistry gates dispatch by focused main window, ignores auxiliary windows, rejects stale revisions/context, and guards async TOCTOU', async () => {
  const sentToA: ExtensionMenuDispatchPayloadT[] = [];
  const sentToB: ExtensionMenuDispatchPayloadT[] = [];
  const sentToAux: ExtensionMenuDispatchPayloadT[] = [];

  const makeTarget = (
    id: number,
    bucket: ExtensionMenuDispatchPayloadT[],
  ): DispatchTargetWebContents => ({
    id,
    isDestroyed: () => false,
    mainFrame: {
      send: (channel: string, payload: unknown) => {
        if (channel === 'extension.menuDispatch') {
          bucket.push(payload as ExtensionMenuDispatchPayloadT);
        }
      },
    },
    send: () => {
      throw new Error('must prefer mainFrame.send when available');
    },
  });

  const winA = makeTarget(101, sentToA);
  const winB = makeTarget(102, sentToB);
  const auxWin = makeTarget(999, sentToAux);

  const registry = new ExtensionMenuTargetRegistry();
  registry.registerMainWindow(winA.id);
  registry.registerMainWindow(winB.id);

  // Auxiliary window context updates are rejected
  const auxUpdate = registry.updateContext(auxWin.id, {
    contextGeneration: 1,
    surface: 'code',
    eligible: true,
    sessionId: 'sess-aux',
    projectRoot: '/aux',
  });
  assert.equal(auxUpdate.accepted, false);

  // Register valid context on Window A and focus Window A
  registry.setFocusedWindow(winA.id);
  const u1 = registry.updateContext(winA.id, {
    contextGeneration: 5,
    surface: 'code',
    eligible: true,
    sessionId: 'sess-a1',
    projectRoot: '/proj-a',
  });
  assert.equal(u1.accepted, true);

  // Stale lower contextGeneration is rejected
  const staleGen = registry.updateContext(winA.id, {
    contextGeneration: 4,
    surface: 'partner',
    eligible: false,
    sessionId: null,
    projectRoot: null,
  });
  assert.equal(staleGen.accepted, false);
  assert.equal(registry.getWindowContext(winA.id)?.contextGeneration, 5);

  const activeEntry = makeMenuEntry(1);
  let liveCatalog: SpaceExtensionUiCatalogEntryT[] = [activeEntry];
  let focused: DispatchTargetWebContents | null = winA;

  // 1. Valid dispatch sends strictly to focused Window A's mainFrame
  const revAtOpen = registry.menuRevision;
  const okRes = await registry.dispatchMenuItem({
    menuRevision: revAtOpen,
    installationId: activeEntry.installationId,
    installedAt: activeEntry.installedAt,
    commandId: 'cmd-01',
    getFocusedWebContents: () => focused,
    listUiCatalog: async () => liveCatalog,
  });
  assert.equal(okRes.dispatched, true);
  assert.equal(sentToA.length, 1);
  assert.equal(sentToB.length, 0);
  assert.equal(sentToA[0]?.expectedContextGeneration, 5);
  assert.equal(sentToA[0]?.expectedSurface, 'code');
  assert.equal(sentToA[0]?.expectedSessionId, 'sess-a1');
  assert.equal(sentToA[0]?.commandId, 'cmd-01');

  // 2. Focus moves to auxiliary window -> zero dispatch (never falls back to Window A)
  focused = auxWin;
  const auxRes = await registry.dispatchMenuItem({
    menuRevision: revAtOpen,
    installationId: activeEntry.installationId,
    installedAt: activeEntry.installedAt,
    commandId: 'cmd-01',
    getFocusedWebContents: () => focused,
    listUiCatalog: async () => liveCatalog,
  });
  assert.equal(auxRes.dispatched, false);
  assert.equal(sentToA.length, 1);
  assert.equal(sentToAux.length, 0);

  // 3. Focus moves to Window B -> stale menuRevision from Window A rejected
  registry.updateContext(winB.id, {
    contextGeneration: 1,
    surface: 'code',
    eligible: true,
    sessionId: 'sess-b1',
    projectRoot: '/proj-b',
  });
  registry.setFocusedWindow(winB.id);
  focused = winB;
  const switchedWinRes = await registry.dispatchMenuItem({
    menuRevision: revAtOpen,
    installationId: activeEntry.installationId,
    installedAt: activeEntry.installedAt,
    commandId: 'cmd-01',
    getFocusedWebContents: () => focused,
    listUiCatalog: async () => liveCatalog,
  });
  assert.equal(switchedWinRes.dispatched, false);
  assert.equal(sentToB.length, 0);

  // 4. Blocking modal opens (eligible=false) -> rejected
  const revBeforeModal = registry.menuRevision;
  registry.updateContext(winB.id, {
    contextGeneration: 2,
    surface: 'code',
    eligible: false,
    sessionId: 'sess-b1',
    projectRoot: '/proj-b',
  });
  const revWithModal = registry.menuRevision;
  assert.notEqual(revWithModal, revBeforeModal);
  const modalRes = await registry.dispatchMenuItem({
    menuRevision: revWithModal,
    installationId: activeEntry.installationId,
    installedAt: activeEntry.installedAt,
    commandId: 'cmd-01',
    getFocusedWebContents: () => focused,
    listUiCatalog: async () => liveCatalog,
  });
  assert.equal(modalRes.dispatched, false);
  assert.equal(sentToB.length, 0);

  // 5. Re-eligible, but extension disabled in live store -> rejected
  registry.updateContext(winB.id, {
    contextGeneration: 3,
    surface: 'code',
    eligible: true,
    sessionId: 'sess-b1',
    projectRoot: '/proj-b',
  });
  liveCatalog = [];
  const disabledRes = await registry.dispatchMenuItem({
    menuRevision: registry.menuRevision,
    installationId: activeEntry.installationId,
    installedAt: activeEntry.installedAt,
    commandId: 'cmd-01',
    getFocusedWebContents: () => focused,
    listUiCatalog: async () => liveCatalog,
  });
  assert.equal(disabledRes.dispatched, false);
  assert.equal(sentToB.length, 0);

  // 6. Async TOCTOU: focus switches from Window B to Window A while awaiting listUiCatalog() -> rejected
  liveCatalog = [activeEntry];
  const revBeforeRace = registry.menuRevision;
  const raceRes = await registry.dispatchMenuItem({
    menuRevision: revBeforeRace,
    installationId: activeEntry.installationId,
    installedAt: activeEntry.installedAt,
    commandId: 'cmd-01',
    getFocusedWebContents: () => focused,
    listUiCatalog: async () => {
      focused = winA;
      registry.setFocusedWindow(winA.id);
      return liveCatalog;
    },
  });
  assert.equal(raceRes.dispatched, false);
  assert.equal(sentToA.length, 1);
  assert.equal(sentToB.length, 0);
});

test('ExtensionApplicationMenuController builds overflow submenu (>8 sources), refreshes on catalog/focus/context changes, and dispatches via live store', async () => {
  const tenEntries = Array.from({ length: 10 }, (_, idx) => makeMenuEntry(idx + 1));
  let liveCatalog: SpaceExtensionUiCatalogEntryT[] = tenEntries;
  let lastTemplate: MenuItemConstructorOptions[] = [];
  const dispatched: ExtensionMenuDispatchPayloadT[] = [];
  const mainTarget: DispatchTargetWebContents = {
    id: 42,
    isDestroyed: () => false,
    mainFrame: {
      send: (_channel, payload) => dispatched.push(payload as ExtensionMenuDispatchPayloadT),
    },
    send: () => undefined,
  };
  let focused: DispatchTargetWebContents | null = mainTarget;

  const controller = new ExtensionApplicationMenuController({
    platform: 'darwin',
    getAppName: () => 'KodaX Space',
    getLocale: () => 'zh-CN',
    getFocusedWebContents: () => focused,
    listUiCatalog: async () => liveCatalog,
    applyMenuTemplate: (template) => {
      lastTemplate = template;
    },
  });
  controller.registry.registerMainWindow(mainTarget.id);
  controller.handleFocusChange(mainTarget.id);
  controller.handleContextUpdate(mainTarget.id, {
    contextGeneration: 1,
    surface: 'code',
    eligible: true,
    sessionId: 'sess-1',
    projectRoot: '/repo',
  });

  await controller.refreshCatalog();

  const extMenu = lastTemplate.find((m) => m.label === '扩展');
  assert.ok(extMenu && Array.isArray(extMenu.submenu));
  // 8 primary sources + 1 separator + 1 "更多扩展" overflow submenu = 10 entries
  assert.equal(extMenu.submenu.length, 10);
  const overflow = extMenu.submenu[9]!;
  assert.equal(overflow.label, '更多扩展');
  assert.ok(Array.isArray(overflow.submenu) && overflow.submenu.length === 2);

  // Trigger an item from overflow submenu
  const overflowGroup = (overflow.submenu[0]!.submenu as MenuItemConstructorOptions[])[0]!;
  const overflowLeaf = (overflowGroup.submenu as MenuItemConstructorOptions[])[0]!;
  (overflowLeaf.click as () => void)();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(dispatched.length, 1);
  assert.equal(dispatched[0]?.commandId, 'cmd-09');

  // After focus leaves main window, clicking old menu callback produces zero dispatch
  focused = null;
  controller.handleFocusChange(null);
  (overflowLeaf.click as () => void)();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(dispatched.length, 1);

  // Catalog cleared -> top-level Extensions menu disappears
  liveCatalog = [];
  await controller.refreshCatalog();
  assert.equal(
    lastTemplate.some((m) => m.label === '扩展'),
    false,
  );
});

test('ExtensionApplicationMenuController respects minimalMode, hiddenEntries, custom order, and rejects dispatch for minimal/hidden items', async () => {
  const entryA = makeMenuEntry(1, {
    extensionName: 'Alpha Pack',
    commands: [
      { id: 'cmd-1', title: 'First', action: { type: 'composer.insertText', text: 'First\n' } },
      { id: 'cmd-2', title: 'Second', action: { type: 'composer.insertText', text: 'Second\n' } },
    ],
    contributes: {
      composerQuickActions: [],
      composerMenus: [],
      commandPalette: [],
      applicationMenus: [{ id: 'grp-a', title: 'Group A', commands: ['cmd-1', 'cmd-2'] }],
    },
  });
  const entryB = makeMenuEntry(2, {
    extensionName: 'Beta Pack',
    commands: [
      { id: 'cmd-b', title: 'Beta Cmd', action: { type: 'composer.insertText', text: 'Beta\n' } },
    ],
    contributes: {
      composerQuickActions: [],
      composerMenus: [],
      commandPalette: [],
      applicationMenus: [{ id: 'grp-b', title: 'Group B', commands: ['cmd-b'] }],
    },
  });

  let lastTemplate: MenuItemConstructorOptions[] = [];
  const dispatched: ExtensionMenuDispatchPayloadT[] = [];
  const mainTarget: DispatchTargetWebContents = {
    id: 55,
    isDestroyed: () => false,
    mainFrame: {
      send: (_channel, payload) => dispatched.push(payload as ExtensionMenuDispatchPayloadT),
    },
    send: () => undefined,
  };
  let livePrefs = {
    code: {
      surface: 'code' as const,
      revision: 1,
      selectedHomeLayout: null,
      minimalMode: false,
      hiddenEntries: [
        {
          placement: 'applicationMenus' as const,
          installationId: entryA.installationId,
          contributionKind: 'menuItem' as const,
          localId: 'grp-a',
          commandId: 'cmd-1',
        },
      ],
      sectionOrder: {
        homeSections: [],
        applicationMenus: [
          { installationId: entryB.installationId, localId: 'grp-b' },
          { installationId: entryA.installationId, localId: 'grp-a' },
        ],
      },
      itemOrder: { homeSections: [], applicationMenus: [] },
    },
    partner: {
      surface: 'partner' as const,
      revision: 0,
      selectedHomeLayout: null,
      minimalMode: false,
      hiddenEntries: [],
      sectionOrder: { homeSections: [], applicationMenus: [] },
      itemOrder: { homeSections: [], applicationMenus: [] },
    },
  };

  const controller = new ExtensionApplicationMenuController({
    platform: 'darwin',
    getAppName: () => 'KodaX Space',
    getLocale: () => 'en-US',
    getFocusedWebContents: () => mainTarget,
    listUiCatalog: async () => [entryA, entryB],
    getHomePrefs: async () => livePrefs,
    applyMenuTemplate: (template) => {
      lastTemplate = template;
    },
  });
  controller.registry.registerMainWindow(mainTarget.id);
  controller.handleFocusChange(mainTarget.id);
  controller.handleContextUpdate(mainTarget.id, {
    contextGeneration: 1,
    surface: 'code',
    eligible: true,
    sessionId: 'sess-1',
    projectRoot: '/repo',
  });
  await controller.refreshCatalog();

  // Custom order puts Beta Pack first, Alpha Pack second; cmd-1 is hidden inside Alpha Pack
  const extMenu = lastTemplate.find((m) => m.label === 'Extensions');
  assert.ok(extMenu && Array.isArray(extMenu.submenu));
  assert.equal(extMenu.submenu[0]?.label, 'Beta Pack');
  assert.equal(extMenu.submenu[1]?.label, 'Alpha Pack');
  const alphaGroup = (extMenu.submenu[1]!.submenu as MenuItemConstructorOptions[])[0]!;
  const alphaItems = alphaGroup.submenu as MenuItemConstructorOptions[];
  assert.deepEqual(
    alphaItems.map((i) => i.label),
    ['Second'],
  );

  // Direct dispatch of hidden cmd-1 MUST be rejected with zero send
  const hiddenRes = await controller.registry.dispatchMenuItem({
    menuRevision: controller.registry.menuRevision,
    installationId: entryA.installationId,
    installedAt: entryA.installedAt,
    commandId: 'cmd-1',
    getFocusedWebContents: () => mainTarget,
    listUiCatalog: async () => [entryA, entryB],
    getHomePrefs: async () => livePrefs,
  });
  assert.equal(hiddenRes.dispatched, false);
  assert.equal(dispatched.length, 0);

  // Visible cmd-2 dispatches cleanly
  const visibleRes = await controller.registry.dispatchMenuItem({
    menuRevision: controller.registry.menuRevision,
    installationId: entryA.installationId,
    installedAt: entryA.installedAt,
    commandId: 'cmd-2',
    getFocusedWebContents: () => mainTarget,
    listUiCatalog: async () => [entryA, entryB],
    getHomePrefs: async () => livePrefs,
  });
  assert.equal(visibleRes.dispatched, true);
  assert.equal(dispatched.length, 1);

  // Enable minimalMode via applyHomePrefs -> native Extensions menu removed & dispatch rejected
  livePrefs = {
    ...livePrefs,
    code: { ...livePrefs.code, revision: 2, minimalMode: true },
  };
  controller.applyHomePrefs(livePrefs);
  assert.equal(
    lastTemplate.some((m) => m.label === 'Extensions'),
    false,
  );
  const minimalRes = await controller.registry.dispatchMenuItem({
    menuRevision: controller.registry.menuRevision,
    installationId: entryA.installationId,
    installedAt: entryA.installedAt,
    commandId: 'cmd-2',
    getFocusedWebContents: () => mainTarget,
    listUiCatalog: async () => [entryA, entryB],
    getHomePrefs: async () => livePrefs,
  });
  assert.equal(minimalRes.dispatched, false);
  assert.equal(dispatched.length, 1);
});

test('ExtensionApplicationMenuController dispatches controlled extension.menuDispatch for v7 composer.prepareSkill without executing directly', async () => {
  const dispatched: Array<{ channel: string; payload: ExtensionMenuDispatchPayloadT }> = [];
  const mainTarget: DispatchTargetWebContents = {
    id: 501,
    isDestroyed: () => false,
    mainFrame: {
      send: (channel, payload) => {
        dispatched.push({ channel, payload: payload as ExtensionMenuDispatchPayloadT });
      },
    },
    send: () => {
      assert.fail('must use mainFrame.send');
    },
  };

  const skillEntry = makeMenuEntry(1, {
    extensionId: 'org.example.finance',
    extensionName: 'Finance Helper',
    commands: [
      {
        id: 'expense-skill',
        title: 'Expense Query Skill',
        action: {
          type: 'composer.prepareSkill',
          target: { kind: 'skill', provider: 'org.example.finance', key: 'expense-query' },
          text: 'Check monthly expense',
        },
      },
    ],
    contributes: {
      composerQuickActions: [],
      composerMenus: [],
      commandPalette: [],
      applicationMenus: [
        {
          id: 'finance',
          title: 'Finance',
          commands: ['expense-skill'],
        },
      ],
    },
  });

  let lastTemplate: MenuItemConstructorOptions[] = [];
  const controller = new ExtensionApplicationMenuController({
    platform: 'darwin',
    getAppName: () => 'KodaX Space',
    getLocale: () => 'en-US',
    getFocusedWebContents: () => mainTarget,
    listUiCatalog: async () => [skillEntry],
    applyMenuTemplate: (tpl) => {
      lastTemplate = tpl;
    },
  });

  controller.registry.registerMainWindow(501);
  controller.handleFocusChange(501);
  controller.handleContextUpdate(501, {
    contextGeneration: 3,
    surface: 'partner',
    eligible: true,
    sessionId: 'partner-sess-42',
    projectRoot: '/workspace/finance',
  });
  await controller.refreshCatalog();

  const items = collectAllMenuItems(lastTemplate);
  const skillMenuItem = items.find((item) => item.label === 'Expense Query Skill');
  assert.ok(skillMenuItem && typeof skillMenuItem.click === 'function');
  assert.equal(skillMenuItem.enabled, true);

  skillMenuItem.click({} as never, undefined, {} as never);
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.equal(dispatched.length, 1);
  assert.equal(dispatched[0]!.channel, 'extension.menuDispatch');
  assert.equal(dispatched[0]!.payload.installationId, skillEntry.installationId);
  assert.equal(dispatched[0]!.payload.commandId, 'expense-skill');
  assert.equal(dispatched[0]!.payload.expectedSurface, 'partner');
  assert.equal(dispatched[0]!.payload.expectedSessionId, 'partner-sess-42');
  assert.equal(dispatched[0]!.payload.expectedContextGeneration, 3);
});

test('ExtensionApplicationMenuController fails closed when refreshHomePrefs or refreshCatalog rejects', async () => {
  let lastTemplate: MenuItemConstructorOptions[] = [];
  let failCatalog = false;
  let failPrefs = false;
  const entry = makeMenuEntry(1);
  const controller = new ExtensionApplicationMenuController({
    platform: 'darwin',
    getAppName: () => 'KodaX Space',
    getLocale: () => 'en-US',
    getFocusedWebContents: () => null,
    listUiCatalog: async () => {
      if (failCatalog) throw new Error('catalog read failure');
      return [entry];
    },
    getHomePrefs: async () => {
      if (failPrefs) throw new Error('prefs read failure');
      return {
        code: {
          surface: 'code',
          revision: 1,
          selectedHomeLayout: null,
          minimalMode: false,
          hiddenEntries: [],
          sectionOrder: { homeSections: [], applicationMenus: [] },
          itemOrder: { homeSections: [], applicationMenus: [] },
        },
        partner: {
          surface: 'partner',
          revision: 1,
          selectedHomeLayout: null,
          minimalMode: false,
          hiddenEntries: [],
          sectionOrder: { homeSections: [], applicationMenus: [] },
          itemOrder: { homeSections: [], applicationMenus: [] },
        },
      };
    },
    applyMenuTemplate: (tpl) => {
      lastTemplate = tpl;
    },
  });

  await controller.refreshCatalog();
  assert.equal(
    lastTemplate.some((m) => m.label === 'Extensions'),
    true,
  );

  // Failing refreshHomePrefs keeps existing menu intact without throwing
  failPrefs = true;
  await controller.refreshHomePrefs();
  assert.equal(
    lastTemplate.some((m) => m.label === 'Extensions'),
    true,
  );

  // Failing refreshCatalog clears cached catalog and removes Extensions menu fail-closed
  failPrefs = false;
  failCatalog = true;
  await controller.refreshCatalog();
  assert.equal(
    lastTemplate.some((m) => m.label === 'Extensions'),
    false,
  );
});

test('ExtensionApplicationMenuController handleMainFrameNavigation clears pre-reload context, invalidates stale menuRevision, and accepts fresh contextGeneration = 1', async () => {
  const dispatched: ExtensionMenuDispatchPayloadT[] = [];
  const mainTarget: DispatchTargetWebContents = {
    id: 707,
    isDestroyed: () => false,
    mainFrame: {
      send: (_channel, payload) => dispatched.push(payload as ExtensionMenuDispatchPayloadT),
    },
    send: () => {
      assert.fail('must prefer mainFrame.send');
    },
  };
  const entry = makeMenuEntry(1);
  let lastTemplate: MenuItemConstructorOptions[] = [];

  const controller = new ExtensionApplicationMenuController({
    platform: 'darwin',
    getAppName: () => 'KodaX Space',
    getLocale: () => 'en-US',
    getFocusedWebContents: () => mainTarget,
    listUiCatalog: async () => [entry],
    applyMenuTemplate: (tpl) => {
      lastTemplate = tpl;
    },
  });

  controller.registry.registerMainWindow(mainTarget.id);
  controller.handleFocusChange(mainTarget.id);
  const preReloadUpdate = controller.handleContextUpdate(mainTarget.id, {
    contextGeneration: 12,
    surface: 'code',
    eligible: true,
    sessionId: 'sess-before-reload',
    projectRoot: '/repo',
  });
  assert.equal(preReloadUpdate.accepted, true);
  await controller.refreshCatalog();

  const revBeforeReload = controller.registry.menuRevision;
  const itemBeforeReload = collectAllMenuItems(lastTemplate).find((item) => item.label === 'Action 01');
  assert.equal(itemBeforeReload?.enabled, true);

  // Unregistered window clear is a no-op
  assert.equal(controller.registry.clearWindowContext(9999), false);
  assert.equal(controller.registry.menuRevision, revBeforeReload);

  // Renderer reloads (non-in-place main-frame navigation)
  controller.handleMainFrameNavigation(mainTarget.id);
  assert.equal(controller.registry.isEligibleMainWindow(mainTarget.id), true);
  assert.equal(controller.registry.getWindowContext(mainTarget.id), undefined);
  assert.ok(controller.registry.menuRevision > revBeforeReload);

  // Rebuilt macOS menu reflects cleared (ineligible) context until reloaded renderer checks in
  const itemDuringReload = collectAllMenuItems(lastTemplate).find((item) => item.label === 'Action 01');
  assert.equal(itemDuringReload?.enabled, false);

  // Pre-reload menu click fails with stale-revision and produces zero dispatch
  const staleRes = await controller.registry.dispatchMenuItem({
    menuRevision: revBeforeReload,
    installationId: entry.installationId,
    installedAt: entry.installedAt,
    commandId: 'cmd-01',
    getFocusedWebContents: () => mainTarget,
    listUiCatalog: async () => [entry],
  });
  assert.deepEqual(staleRes, { dispatched: false, reason: 'stale-revision' });
  assert.equal(dispatched.length, 0);

  // Reloaded renderer starts fresh at contextGeneration = 1 -> accepted immediately and dispatches cleanly
  const postReloadUpdate = controller.handleContextUpdate(mainTarget.id, {
    contextGeneration: 1,
    surface: 'partner',
    eligible: true,
    sessionId: 'sess-after-reload',
    projectRoot: '/repo',
  });
  assert.equal(postReloadUpdate.accepted, true);
  assert.equal(controller.registry.getWindowContext(mainTarget.id)?.contextGeneration, 1);

  const itemAfterReload = collectAllMenuItems(lastTemplate).find((item) => item.label === 'Action 01');
  assert.equal(itemAfterReload?.enabled, true);

  const freshRes = await controller.registry.dispatchMenuItem({
    menuRevision: controller.registry.menuRevision,
    installationId: entry.installationId,
    installedAt: entry.installedAt,
    commandId: 'cmd-01',
    getFocusedWebContents: () => mainTarget,
    listUiCatalog: async () => [entry],
  });
  assert.equal(freshRes.dispatched, true);
  assert.equal(dispatched.length, 1);
  assert.equal(dispatched[0]?.expectedContextGeneration, 1);
  assert.equal(dispatched[0]?.expectedSurface, 'partner');
  assert.equal(dispatched[0]?.expectedSessionId, 'sess-after-reload');
});
