import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import type {
  SpaceCoderConnectionProjectionT,
  SpaceExtensionManifestT,
  SpaceExtensionT,
  SpaceExtensionUiCatalogEntryT,
} from '@kodax-space/space-ipc-schema';
import { createExtensionCatalog, type ExtensionCatalogApi } from './extensionCatalog.js';
import { buildExtensionPaletteCommands } from './extensionQuickActions.js';
import {
  dispatchExtensionCommand,
  isCommandContributedOnSurface,
  resolveActiveExtensionCommand,
  toExtensionCommandRef,
  type ExtensionCommandCatalogSource,
  type ResolvedExtensionCommand,
} from './extensionCommands.js';
import {
  collectVisibleSkillCommandKeys,
  resolveSkillBindingStatus,
  skillScopeContextChanged,
  type SkillBindingStatus,
  type SkillScopeToken,
} from './SkillStatusProvider.js';

const repoRoot = fileURLToPath(new URL('../../../../../../', import.meta.url));

const officeEntry: SpaceExtensionUiCatalogEntryT = {
  installationId: '11111111-1111-4111-8111-111111111111',
  extensionId: 'kodax.office-essentials',
  extensionName: 'Office Essentials',
  extensionVersion: '0.1.0',
  firstInstalledAt: 100,
  installedAt: 200,
  commands: [
    {
      id: 'write-doc',
      title: '写文档',
      description: '起草文档',
      icon: 'file-text',
      action: { type: 'composer.insertText', text: '请帮我撰写文档：\n' },
    },
    {
      id: 'weekly',
      title: '生成周报',
      icon: 'clipboard-list',
      surfaces: ['partner'],
      action: { type: 'composer.insertText', text: '请整理本周周报：\n' },
    },
    {
      id: 'menu-only',
      title: '仅菜单模板',
      action: { type: 'composer.insertText', text: '仅来自菜单\n' },
    },
  ],
  contributes: {
    composerQuickActions: [{ command: 'write-doc' }, { command: 'weekly' }],
    composerMenus: [
      {
        id: 'office-helper',
        title: '办公助手',
        commands: ['write-doc', 'menu-only'],
      },
      {
        id: 'partner-only-menu',
        title: 'Partner 专属',
        surfaces: ['partner'],
        commands: ['weekly'],
      },
    ],
    commandPalette: [{ command: 'write-doc' }, { command: 'weekly', surfaces: ['partner'] }],
  },
};

const financeEntry: SpaceExtensionUiCatalogEntryT = {
  installationId: '33333333-3333-4333-8333-333333333333',
  extensionId: 'org.example.finance-actions',
  extensionName: '财务助手',
  extensionVersion: '1.0.0',
  firstInstalledAt: 150,
  installedAt: 300,
  commands: [
    {
      id: 'checklist',
      title: '填入报销清单模板',
      action: { type: 'composer.insertText', text: '请整理报销所需材料。' },
    },
    {
      id: 'expense',
      title: '用报销助手查询',
      action: {
        type: 'composer.prepareSkill',
        target: { kind: 'skill', provider: 'org.example.finance', key: 'expense-query' },
        text: '查询本月报销进度',
      },
    },
  ],
  contributes: {
    composerQuickActions: [{ command: 'expense' }],
    composerMenus: [{ id: 'finance-menu', title: '财务', commands: ['checklist', 'expense'] }],
    commandPalette: [{ command: 'checklist' }, { command: 'expense' }],
  },
};

const activeOfficeExtension: SpaceExtensionT = {
  installationId: officeEntry.installationId,
  id: officeEntry.extensionId,
  name: officeEntry.extensionName,
  description: 'Office templates',
  version: officeEntry.extensionVersion,
  enabled: true,
  status: 'active',
  source: 'user',
  firstInstalledAt: officeEntry.firstInstalledAt,
  installedAt: officeEntry.installedAt,
  hasView: false,
  commandCount: officeEntry.commands.length,
  expertCount: 0,
  connectorCount: 0,
};

test('unified command verification dispatches text templates and Skill bindings across all three entrypoints', () => {
  const catalog: ExtensionCommandCatalogSource = {
    uiCatalog: [officeEntry, financeEntry],
    extensions: [activeOfficeExtension],
    error: null,
    generation: 5,
  };

  for (const placement of ['composerQuickActions', 'composerMenus', 'commandPalette'] as const) {
    const inserted: Array<{ text: string; command: ResolvedExtensionCommand }> = [];
    const prepared: ResolvedExtensionCommand[] = [];
    const unavailable: string[] = [];

    const result = dispatchExtensionCommand({
      getCatalog: () => catalog,
      ref: {
        installationId: officeEntry.installationId,
        installedAt: officeEntry.installedAt,
        commandId: 'write-doc',
        surface: 'code',
        placement,
        expectedCatalogGeneration: 5,
      },
      onInsertTemplate: (text, command) => inserted.push({ text, command }),
      onPrepareSkill: (command) => prepared.push(command),
      onUnavailable: (reason) => unavailable.push(reason),
    });

    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.actionType, 'composer.insertText');
      assert.equal(result.command.qualifiedId, 'kodax.office-essentials:write-doc');
    }
    assert.deepEqual(
      inserted.map((item) => item.text),
      ['请帮我撰写文档：\n'],
    );
    assert.equal(prepared.length, 0);
    assert.deepEqual(unavailable, []);
  }

  for (const placement of ['composerQuickActions', 'composerMenus', 'commandPalette'] as const) {
    const inserted: string[] = [];
    const prepared: ResolvedExtensionCommand[] = [];
    const unavailable: string[] = [];

    const result = dispatchExtensionCommand({
      getCatalog: () => catalog,
      ref: {
        installationId: financeEntry.installationId,
        installedAt: financeEntry.installedAt,
        commandId: 'expense',
        surface: 'partner',
        placement,
      },
      onInsertTemplate: (text) => inserted.push(text),
      onPrepareSkill: (command) => prepared.push(command),
      onUnavailable: (reason) => unavailable.push(reason),
    });

    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.actionType, 'composer.prepareSkill');
      assert.equal(result.command.qualifiedId, 'org.example.finance-actions:expense');
    }
    assert.deepEqual(inserted, []);
    assert.equal(prepared.length, 1);
    assert.deepEqual(unavailable, []);
  }
});

test('disabled, uninstalled, replaced, or stale-generation command references fail closed with zero writes or prepares', () => {
  const baseRef = {
    installationId: officeEntry.installationId,
    installedAt: officeEntry.installedAt,
    commandId: 'write-doc',
    surface: 'code' as const,
    placement: 'composerMenus' as const,
  };

  const cases: Array<{
    readonly label: string;
    readonly catalog: ExtensionCommandCatalogSource | null;
    readonly expectedCatalogGeneration?: number;
    readonly expectedReason: string;
  }> = [
    {
      label: 'missing catalog',
      catalog: null,
      expectedReason: 'missing-catalog',
    },
    {
      label: 'catalog error',
      catalog: { uiCatalog: [officeEntry], error: 'ui catalog unavailable', generation: 2 },
      expectedReason: 'catalog-error',
    },
    {
      label: 'stale catalog generation',
      catalog: { uiCatalog: [officeEntry], error: null, generation: 9 },
      expectedCatalogGeneration: 8,
      expectedReason: 'stale-generation',
    },
    {
      label: 'disabled in extensions list even before uiCatalog prune',
      catalog: {
        uiCatalog: [officeEntry],
        extensions: [{ ...activeOfficeExtension, enabled: false, status: 'disabled' }],
        error: null,
      },
      expectedReason: 'inactive-extension',
    },
    {
      label: 'uninstalled (absent from uiCatalog)',
      catalog: { uiCatalog: [], error: null },
      expectedReason: 'stale-installation',
    },
    {
      label: 'replaced with new installationId',
      catalog: {
        uiCatalog: [{ ...officeEntry, installationId: '99999999-9999-4999-8999-999999999999' }],
        error: null,
      },
      expectedReason: 'stale-installation',
    },
    {
      label: 'replaced with new installedAt timestamp',
      catalog: {
        uiCatalog: [{ ...officeEntry, installedAt: officeEntry.installedAt + 1 }],
        error: null,
      },
      expectedReason: 'stale-installation',
    },
  ];

  for (const item of cases) {
    let inserted = 0;
    let prepared = 0;
    const reasons: string[] = [];
    const result = dispatchExtensionCommand({
      getCatalog: () => item.catalog,
      ref: {
        ...baseRef,
        ...(item.expectedCatalogGeneration !== undefined
          ? { expectedCatalogGeneration: item.expectedCatalogGeneration }
          : {}),
      },
      onInsertTemplate: () => {
        inserted += 1;
      },
      onPrepareSkill: () => {
        prepared += 1;
      },
      onUnavailable: (reason) => reasons.push(reason),
    });

    assert.equal(result.ok, false, item.label);
    if (!result.ok) {
      assert.equal(result.reason, item.expectedReason, item.label);
    }
    assert.equal(inserted, 0, item.label);
    assert.equal(prepared, 0, item.label);
    assert.deepEqual(reasons, [item.expectedReason], item.label);
  }
});

test('unknown, malformed, or slash-prefixed actions fail closed with zero writes or prepares', () => {
  const malformedActions: ReadonlyArray<{ readonly label: string; readonly action: unknown }> = [
    { label: 'unknown type', action: { type: 'composer.unknown', text: 'Never insert' } },
    { label: 'undefined action', action: undefined },
    { label: 'missing text on insertText', action: { type: 'composer.insertText' } },
    { label: 'empty text on insertText', action: { type: 'composer.insertText', text: '' } },
    {
      label: 'slash-prefixed template',
      action: { type: 'composer.insertText', text: '  /dangerous' },
    },
    {
      label: 'bang-prefixed template',
      action: { type: 'composer.insertText', text: '!rm -rf' },
    },
    {
      label: 'prepareSkill missing target',
      action: { type: 'composer.prepareSkill', text: 'hello' },
    },
    {
      label: 'prepareSkill wrong target kind',
      action: {
        type: 'composer.prepareSkill',
        text: 'hello',
        target: { kind: 'tool', provider: 'org.example', key: 'x' },
      },
    },
  ];

  for (const variant of malformedActions) {
    const mutated = structuredClone(officeEntry);
    Object.assign(mutated.commands[0]!, { action: variant.action });

    let inserted = 0;
    let prepared = 0;
    const reasons: string[] = [];
    const result = dispatchExtensionCommand({
      getCatalog: () => ({ uiCatalog: [mutated], error: null }),
      ref: {
        installationId: mutated.installationId,
        installedAt: mutated.installedAt,
        commandId: 'write-doc',
        surface: 'code',
        placement: 'composerQuickActions',
      },
      onInsertTemplate: () => {
        inserted += 1;
      },
      onPrepareSkill: () => {
        prepared += 1;
      },
      onUnavailable: (reason) => reasons.push(reason),
    });

    assert.equal(result.ok, false, variant.label);
    if (!result.ok) {
      assert.equal(result.reason, 'invalid-action', variant.label);
    }
    assert.equal(inserted, 0, variant.label);
    assert.equal(prepared, 0, variant.label);
    assert.deepEqual(reasons, ['invalid-action'], variant.label);
  }
});

test('surface scope and placement reachability are enforced on live resolution', () => {
  const catalog: ExtensionCommandCatalogSource = { uiCatalog: [officeEntry], error: null };

  // Partner-only command must fail closed on code surface.
  const wrongSurface = resolveActiveExtensionCommand(catalog, {
    installationId: officeEntry.installationId,
    installedAt: officeEntry.installedAt,
    commandId: 'weekly',
    surface: 'code',
    placement: 'composerQuickActions',
  });
  assert.deepEqual(wrongSurface, { ok: false, reason: 'surface-mismatch' });

  // Menu-only command must fail closed if invoked as composerQuickActions or commandPalette.
  const wrongPlacement = resolveActiveExtensionCommand(catalog, {
    installationId: officeEntry.installationId,
    installedAt: officeEntry.installedAt,
    commandId: 'menu-only',
    surface: 'code',
    placement: 'commandPalette',
  });
  assert.deepEqual(wrongPlacement, { ok: false, reason: 'not-contributed' });

  // Same menu-only command succeeds for composerMenus and generic reachability check.
  assert.equal(isCommandContributedOnSurface(officeEntry, 'menu-only', 'code', 'composerMenus'), true);
  assert.equal(isCommandContributedOnSurface(officeEntry, 'menu-only', 'code'), true);

  const okMenu = resolveActiveExtensionCommand(catalog, {
    installationId: officeEntry.installationId,
    installedAt: officeEntry.installedAt,
    commandId: 'menu-only',
    surface: 'code',
    placement: 'composerMenus',
  });
  assert.equal(okMenu.ok, true);
  if (okMenu.ok) {
    const ref = toExtensionCommandRef(okMenu.command, 'code', 'composerMenus', 3);
    assert.deepEqual(ref, {
      installationId: officeEntry.installationId,
      installedAt: officeEntry.installedAt,
      commandId: 'menu-only',
      surface: 'code',
      placement: 'composerMenus',
      expectedCatalogGeneration: 3,
    });
  }
});

test('same-connection health refresh keeps unexpired Skill binding clickable while real changes revoke it', () => {
  const baseConnection: SpaceCoderConnectionProjectionT = {
    state: 'ready',
    runtimeId: 'rt-1',
    changedAt: 1_000,
    stale: false,
    capabilities: [],
  };
  const healthRefreshConnection: SpaceCoderConnectionProjectionT = {
    ...baseConnection,
    changedAt: 5_000,
  };

  const baseCtx = {
    sessionId: 'sess-1',
    projectRoot: '/proj',
    surface: 'code' as const,
    permission: 'default',
    busy: false,
    runtimeId: baseConnection.runtimeId,
    state: baseConnection.state,
    stale: baseConnection.stale,
  };

  // Same connection health refresh (changedAt bumped, same runtimeId/state/stale) MUST NOT invalidate scope context.
  assert.equal(
    skillScopeContextChanged(baseCtx, {
      ...baseCtx,
      runtimeId: healthRefreshConnection.runtimeId,
      state: healthRefreshConnection.state,
      stale: healthRefreshConnection.stale,
    }),
    false,
  );

  // Real changes MUST invalidate scope context.
  assert.equal(skillScopeContextChanged(baseCtx, { ...baseCtx, runtimeId: 'rt-2' }), true);
  assert.equal(skillScopeContextChanged(baseCtx, { ...baseCtx, stale: true }), true);
  assert.equal(skillScopeContextChanged(baseCtx, { ...baseCtx, state: 'disconnected' }), true);
  assert.equal(skillScopeContextChanged(baseCtx, { ...baseCtx, permission: 'plan' }), true);
  assert.equal(skillScopeContextChanged(baseCtx, { ...baseCtx, sessionId: 'sess-2' }), true);
  assert.equal(skillScopeContextChanged(baseCtx, { ...baseCtx, surface: 'partner' }), true);

  const scope: SkillScopeToken = {
    input: { sessionId: 'sess-1', projectRoot: '/proj', surface: 'code' },
    needed: true,
    busy: false,
    refreshId: 0,
  };
  const readyBinding: SkillBindingStatus = {
    state: 'ready',
    target: { kind: 'skill', provider: 'org.example.finance', key: 'expense-query' },
    expiresAt: 10_000,
  };
  const result = {
    scope,
    bindings: [
      {
        installationId: financeEntry.installationId,
        commandId: 'expense',
        status: readyBinding,
      },
    ],
  };
  const command = { installationId: financeEntry.installationId, commandId: 'expense' };

  // During same-connection health refresh, unexpired ready status stays clickable.
  assert.deepEqual(
    resolveSkillBindingStatus({
      scope,
      connection: healthRefreshConnection,
      snapshotError: null,
      result,
      command,
      now: 5_000,
    }),
    readyBinding,
  );

  // Once expired (even before setTimeout clears state), status fails closed to unavailable.
  assert.deepEqual(
    resolveSkillBindingStatus({
      scope,
      connection: healthRefreshConnection,
      snapshotError: null,
      result,
      command,
      now: 10_000,
    }),
    { state: 'unavailable' },
  );

  // Real disconnect or stale authority immediately revokes ready status.
  assert.deepEqual(
    resolveSkillBindingStatus({
      scope,
      connection: { ...baseConnection, stale: true },
      snapshotError: null,
      result,
      command,
      now: 5_000,
    }),
    { state: 'unavailable' },
  );

  // Busy session blocks ready status.
  const busyScope: SkillScopeToken = { ...scope, busy: true };
  assert.deepEqual(
    resolveSkillBindingStatus({
      scope: busyScope,
      connection: healthRefreshConnection,
      snapshotError: null,
      result: { ...result, scope: busyScope },
      command,
      now: 5_000,
    }),
    { state: 'blocked' },
  );

  // Catalog error fails closed.
  assert.deepEqual(
    resolveSkillBindingStatus({
      scope,
      connection: healthRefreshConnection,
      snapshotError: 'catalog failed',
      result,
      command,
      now: 5_000,
    }),
    { state: 'unavailable' },
  );

  // Command not in active-surface visibleCommandKeys fails closed (hidden/minimalMode guard).
  const hiddenScope: SkillScopeToken = { ...scope, visibleCommandKeys: new Set() };
  assert.deepEqual(
    resolveSkillBindingStatus({
      scope: hiddenScope,
      connection: healthRefreshConnection,
      snapshotError: null,
      result: { ...result, scope: hiddenScope },
      command,
      now: 5_000,
    }),
    { state: 'unavailable' },
  );
});

test('collectVisibleSkillCommandKeys tracks v7 homeSections and applicationMenus with surface intersection, minimalMode, and per-placement hiding', () => {
  const instId = '77777777-7777-4777-8777-777777777777';
  const v7Entry: SpaceExtensionUiCatalogEntryT = {
    installationId: instId,
    extensionId: 'org.example.v7-skill',
    extensionName: 'Finance V7',
    extensionVersion: '1.0.0',
    firstInstalledAt: 100,
    installedAt: 100,
    commands: [
      {
        id: 'tmpl',
        title: 'Template',
        action: { type: 'composer.insertText', text: 'Template text\n' },
      },
      {
        id: 'home-only',
        title: 'Home Only Skill',
        surfaces: ['code'],
        action: {
          type: 'composer.prepareSkill',
          target: { kind: 'skill', provider: 'org.finance', key: 'expense' },
          text: 'code home',
        },
      },
      {
        id: 'both-shared',
        title: 'Shared Card + Menu Skill',
        action: {
          type: 'composer.prepareSkill',
          target: { kind: 'skill', provider: 'org.finance', key: 'expense' },
          text: 'shared',
        },
      },
      {
        id: 'partner-menu',
        title: 'Partner Menu Skill',
        surfaces: ['partner'],
        action: {
          type: 'composer.prepareSkill',
          target: { kind: 'skill', provider: 'org.finance', key: 'expense' },
          text: 'partner menu',
        },
      },
    ],
    contributes: {
      composerQuickActions: [],
      composerMenus: [],
      commandPalette: [],
      homeSections: [
        {
          id: 'cards',
          title: 'Finance Cards',
          surfaces: ['code'],
          commands: ['tmpl', 'home-only', 'both-shared'],
        },
      ],
      applicationMenus: [
        {
          id: 'menu-code',
          title: 'Finance Code',
          surfaces: ['code'],
          commands: ['both-shared'],
        },
        {
          id: 'menu-partner',
          title: 'Finance Partner',
          surfaces: ['partner'],
          commands: ['partner-menu'],
        },
      ],
    },
  };

  // Code surface sees home-only and both-shared (not template, not partner-menu)
  assert.deepEqual(
    [...collectVisibleSkillCommandKeys([v7Entry], 'code', null)].sort(),
    [`${instId}:both-shared`, `${instId}:home-only`],
  );
  // Partner surface sees only partner-menu
  assert.deepEqual(
    [...collectVisibleSkillCommandKeys([v7Entry], 'partner', null)].sort(),
    [`${instId}:partner-menu`],
  );

  // minimalMode suppresses all Skill commands on that surface
  assert.deepEqual(
    [
      ...collectVisibleSkillCommandKeys([v7Entry], 'code', {
        surface: 'code',
        revision: 1,
        selectedHomeLayout: null,
        minimalMode: true,
        hiddenEntries: [],
        sectionOrder: { homeSections: [], applicationMenus: [] },
        itemOrder: { homeSections: [], applicationMenus: [] },
      }),
    ],
    [],
  );

  // Hiding home-only card removes it; hiding both-shared card keeps both-shared visible via applicationMenus
  assert.deepEqual(
    [
      ...collectVisibleSkillCommandKeys([v7Entry], 'code', {
        surface: 'code',
        revision: 2,
        selectedHomeLayout: null,
        minimalMode: false,
        hiddenEntries: [
          {
            placement: 'homeSections',
            installationId: instId,
            contributionKind: 'card',
            localId: 'cards',
            commandId: 'home-only',
          },
          {
            placement: 'homeSections',
            installationId: instId,
            contributionKind: 'card',
            localId: 'cards',
            commandId: 'both-shared',
          },
        ],
        sectionOrder: { homeSections: [], applicationMenus: [] },
        itemOrder: { homeSections: [], applicationMenus: [] },
      }),
    ],
    [`${instId}:both-shared`],
  );

  // Hiding both-shared in applicationMenus too leaves zero visible Skill commands
  assert.deepEqual(
    [
      ...collectVisibleSkillCommandKeys([v7Entry], 'code', {
        surface: 'code',
        revision: 3,
        selectedHomeLayout: null,
        minimalMode: false,
        hiddenEntries: [
          {
            placement: 'homeSections',
            installationId: instId,
            contributionKind: 'section',
            localId: 'cards',
          },
          {
            placement: 'applicationMenus',
            installationId: instId,
            contributionKind: 'menuItem',
            localId: 'menu-code',
            commandId: 'both-shared',
          },
        ],
        sectionOrder: { homeSections: [], applicationMenus: [] },
        itemOrder: { homeSections: [], applicationMenus: [] },
      }),
    ],
    [],
  );

  // Also verify v6 composerQuickActions / composerMenus / commandPalette visibility & hiding
  const v6Inst = '88888888-8888-4888-8888-888888888888';
  const v6Entry: SpaceExtensionUiCatalogEntryT = {
    installationId: v6Inst,
    extensionId: 'org.example.v6-skill',
    extensionName: 'Finance V6',
    extensionVersion: '1.0.0',
    firstInstalledAt: 100,
    installedAt: 100,
    commands: [
      {
        id: 'qa-skill',
        title: 'Quick Action Skill',
        action: {
          type: 'composer.prepareSkill',
          target: { kind: 'skill', provider: 'org.finance', key: 'qa' },
          text: 'qa',
        },
      },
      {
        id: 'pal-skill',
        title: 'Palette Skill',
        action: {
          type: 'composer.prepareSkill',
          target: { kind: 'skill', provider: 'org.finance', key: 'pal' },
          text: 'pal',
        },
      },
      {
        id: 'cm-skill',
        title: 'Composer Menu Skill',
        action: {
          type: 'composer.prepareSkill',
          target: { kind: 'skill', provider: 'org.finance', key: 'cm' },
          text: 'cm',
        },
      },
    ],
    contributes: {
      composerQuickActions: [{ command: 'qa-skill' }],
      commandPalette: [{ command: 'pal-skill' }],
      composerMenus: [{ id: 'cm-grp', title: 'Menu', commands: ['cm-skill'] }],
    },
  };
  assert.deepEqual(
    [...collectVisibleSkillCommandKeys([v6Entry], 'code', null)].sort(),
    [`${v6Inst}:cm-skill`, `${v6Inst}:pal-skill`, `${v6Inst}:qa-skill`],
  );
  assert.deepEqual(
    [
      ...collectVisibleSkillCommandKeys([v6Entry], 'code', {
        surface: 'code',
        revision: 1,
        selectedHomeLayout: null,
        minimalMode: false,
        hiddenEntries: [
          {
            placement: 'composerQuickActions',
            installationId: v6Inst,
            contributionKind: 'card',
            localId: 'qa-skill',
            commandId: 'qa-skill',
          },
          {
            placement: 'commandPalette',
            installationId: v6Inst,
            contributionKind: 'card',
            localId: 'pal-skill',
            commandId: 'pal-skill',
          },
          {
            placement: 'composerMenus',
            installationId: v6Inst,
            contributionKind: 'menuGroup',
            localId: 'cm-grp',
          },
        ],
        sectionOrder: { homeSections: [], applicationMenus: [] },
        itemOrder: { homeSections: [], applicationMenus: [] },
      }),
    ],
    [],
  );
});

test('real F155 sample manifests resolve and dispatch across quick actions, menus, and palette', () => {
  const sampleFiles = [
    ['extensions/office-essentials/manifest.json', '11111111-1111-4111-8111-111111111111', 100],
    ['extensions/developer-essentials/manifest.json', '22222222-2222-4222-8222-222222222222', 200],
  ] as const;

  const uiCatalog: SpaceExtensionUiCatalogEntryT[] = sampleFiles.map(
    ([relPath, installationId, installedAt]) => {
      const manifest = JSON.parse(
        readFileSync(path.join(repoRoot, relPath), 'utf8'),
      ) as SpaceExtensionManifestT;
      return {
        installationId,
        extensionId: manifest.id,
        extensionName: manifest.name,
        extensionVersion: manifest.version,
        firstInstalledAt: installedAt,
        installedAt,
        commands: manifest.commands,
        contributes: manifest.contributes,
      };
    },
  );

  for (const surface of ['code', 'partner'] as const) {
    for (const entry of uiCatalog) {
      for (const cmd of entry.commands) {
        for (const placement of [
          'composerQuickActions',
          'composerMenus',
          'commandPalette',
        ] as const) {
          const inserted: string[] = [];
          const result = dispatchExtensionCommand({
            getCatalog: () => ({ uiCatalog, error: null, generation: 1 }),
            ref: {
              installationId: entry.installationId,
              installedAt: entry.installedAt,
              commandId: cmd.id,
              surface,
              placement,
            },
            onInsertTemplate: (text) => inserted.push(text),
            onPrepareSkill: () => assert.fail('F155 sample should not prepare Skill'),
            onUnavailable: (reason) => assert.fail(`Unexpected rejection: ${reason}`),
          });
          assert.equal(result.ok, true);
          assert.equal(inserted.length, 1);
        }
      }
    }
  }
});

test('live ExtensionCatalog disable, replace, and Skill action mutation block stale palette picks', async () => {
  let extensions: SpaceExtensionT[] = [
    {
      ...activeOfficeExtension,
      installationId: financeEntry.installationId,
      id: financeEntry.extensionId,
      name: financeEntry.extensionName,
      version: financeEntry.extensionVersion,
      firstInstalledAt: financeEntry.firstInstalledAt,
      installedAt: financeEntry.installedAt,
      commandCount: financeEntry.commands.length,
    },
  ];
  let uiEntries: SpaceExtensionUiCatalogEntryT[] = [structuredClone(financeEntry)];
  let listener: ((next: SpaceExtensionT[]) => void) | undefined;

  const api: ExtensionCatalogApi = {
    list: async () => extensions,
    listUiCatalog: async () => uiEntries,
    install: async () => ({ cancelled: true }),
    setEnabled: async (extensionId, enabled) => {
      const updated: SpaceExtensionT = {
        ...extensions[0]!,
        id: extensionId,
        enabled,
        status: enabled ? 'active' : 'disabled',
      };
      extensions = [updated];
      uiEntries = enabled ? [structuredClone(financeEntry)] : [];
      return updated;
    },
    uninstall: async () => {
      extensions = [];
      uiEntries = [];
    },
    subscribe: (next) => {
      listener = next;
      return () => {
        listener = undefined;
      };
    },
  };

  const catalog = createExtensionCatalog(api);
  const stop = catalog.connect();
  try {
    await catalog.refresh();
    const genAfterLoad = catalog.getSnapshot().generation ?? 0;
    assert.ok(genAfterLoad > 0);

    const inserted: string[] = [];
    const prepared: ResolvedExtensionCommand[] = [];
    let unavailable = 0;

    const items = buildExtensionPaletteCommands({
      uiCatalog: catalog.getSnapshot().uiCatalog,
      surface: 'code',
      getLiveCatalog: () => catalog.getSnapshot(),
      onInsertTemplate: (text) => inserted.push(text),
      skillDetail: () => 'Ready',
      onPrepareSkill: (cmd) => prepared.push(cmd),
      onUnavailable: () => {
        unavailable += 1;
      },
      close: () => undefined,
    });
    const checklist = items.find((i) => i.id.endsWith(':checklist'));
    const expense = items.find((i) => i.id.endsWith(':expense'));
    assert.ok(checklist && expense);

    // Active -> template inserts, Skill prepares.
    void checklist.onPick();
    void expense.onPick();
    assert.deepEqual(inserted, ['请整理报销所需材料。']);
    assert.equal(prepared.length, 1);
    assert.equal(unavailable, 0);

    // Mutate live Skill action to unknown -> previously cached `skill` flag would have bypassed!
    Object.assign(catalog.getSnapshot().uiCatalog[0]!.commands[1]!, {
      action: { type: 'composer.unknown', text: 'never' },
    });
    void expense.onPick();
    assert.equal(prepared.length, 1);
    assert.equal(unavailable, 1);

    // Disable extension -> generation advances and stale template & Skill picks fail closed.
    await catalog.setEnabled(financeEntry.extensionId, false);
    assert.ok((catalog.getSnapshot().generation ?? 0) > genAfterLoad);
    void checklist.onPick();
    void expense.onPick();
    assert.equal(inserted.length, 1);
    assert.equal(prepared.length, 1);
    assert.equal(unavailable, 3);

    // Push replacement installation -> old installationId still fails closed.
    const replacedExt: SpaceExtensionT = {
      ...extensions[0]!,
      installationId: '44444444-4444-4444-8444-444444444444',
      installedAt: financeEntry.installedAt + 100,
      enabled: true,
      status: 'active',
    };
    uiEntries = [
      {
        ...structuredClone(financeEntry),
        installationId: replacedExt.installationId,
        installedAt: replacedExt.installedAt,
      },
    ];
    extensions = [replacedExt];
    listener?.(extensions);
    await new Promise((resolve) => setTimeout(resolve, 10));
    void checklist.onPick();
    assert.equal(inserted.length, 1);
    assert.equal(unavailable, 4);
  } finally {
    stop();
  }
});

test('unified command seam resolves applicationMenus placement and enforces surface & placement boundaries', () => {
  const menuEntry: SpaceExtensionUiCatalogEntryT = {
    installationId: '55555555-5555-4555-8555-555555555555',
    extensionId: 'example.app-menus',
    extensionName: 'App Menus Pack',
    extensionVersion: '1.0.0',
    firstInstalledAt: 300,
    installedAt: 300,
    commands: [
      {
        id: 'code-only',
        title: '评审变更',
        surfaces: ['code'],
        action: { type: 'composer.insertText', text: '请评审当前改动。\n' },
      },
      {
        id: 'both-surfaces',
        title: '生成摘要',
        action: { type: 'composer.insertText', text: '请生成摘要。\n' },
      },
    ],
    contributes: {
      composerQuickActions: [],
      composerMenus: [],
      commandPalette: [],
      applicationMenus: [
        { id: 'dev-ops', title: '研发工具', surfaces: ['code'], commands: ['code-only'] },
        { id: 'common', title: '通用操作', commands: ['both-surfaces'] },
      ],
    },
  };

  const inserted: string[] = [];
  const okCode = dispatchExtensionCommand({
    getCatalog: () => ({ uiCatalog: [menuEntry], error: null }),
    ref: {
      installationId: menuEntry.installationId,
      installedAt: menuEntry.installedAt,
      commandId: 'code-only',
      surface: 'code',
      placement: 'applicationMenus',
    },
    onInsertTemplate: (text) => inserted.push(text),
    onPrepareSkill: () => undefined,
  });
  assert.equal(okCode.ok, true);
  assert.deepEqual(inserted, ['请评审当前改动。\n']);

  // Wrong surface -> rejected
  const wrongSurface = dispatchExtensionCommand({
    getCatalog: () => ({ uiCatalog: [menuEntry], error: null }),
    ref: {
      installationId: menuEntry.installationId,
      installedAt: menuEntry.installedAt,
      commandId: 'code-only',
      surface: 'partner',
      placement: 'applicationMenus',
    },
    onInsertTemplate: () => {
      throw new Error('must not insert on wrong surface');
    },
    onPrepareSkill: () => undefined,
  });
  assert.equal(wrongSurface.ok, false);

  // Command only in applicationMenus must NOT resolve for homeSections placement
  const wrongPlacement = dispatchExtensionCommand({
    getCatalog: () => ({ uiCatalog: [menuEntry], error: null }),
    ref: {
      installationId: menuEntry.installationId,
      installedAt: menuEntry.installedAt,
      commandId: 'both-surfaces',
      surface: 'partner',
      placement: 'homeSections',
    },
    onInsertTemplate: () => {
      throw new Error('must not insert from undeclared placement');
    },
    onPrepareSkill: () => undefined,
  });
  assert.equal(wrongPlacement.ok, false);
  if (!wrongPlacement.ok) assert.equal(wrongPlacement.reason, 'not-contributed');
});
