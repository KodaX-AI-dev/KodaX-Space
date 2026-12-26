import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildExtensionMenuModel,
  isApplicationMenuCommandVisible,
} from './extension-menu.js';
import type {
  SpaceExtensionSurfaceHomePrefsT,
  SpaceExtensionUiCatalogEntryT,
} from './channels/space-extension.js';

function makePrefs(
  overrides: Partial<SpaceExtensionSurfaceHomePrefsT> = {},
): SpaceExtensionSurfaceHomePrefsT {
  return {
    surface: 'code',
    revision: 1,
    selectedHomeLayout: null,
    minimalMode: false,
    hiddenEntries: [],
    sectionOrder: { homeSections: [], applicationMenus: [] },
    itemOrder: { homeSections: [], applicationMenus: [] },
    ...overrides,
  };
}

const packA: SpaceExtensionUiCatalogEntryT = {
  installationId: '11111111-1111-4111-8111-111111111111',
  extensionId: 'org.alpha.pack',
  extensionName: 'Sales Helper',
  extensionVersion: '1.0.0',
  firstInstalledAt: 100,
  installedAt: 100,
  commands: [
    {
      id: 'follow-up',
      title: 'Follow Up',
      action: { type: 'composer.insertText', text: 'Alpha follow-up' },
    },
    {
      id: 'summary',
      title: 'Summary',
      action: { type: 'composer.insertText', text: 'Alpha summary' },
    },
  ],
  contributes: {
    composerQuickActions: [],
    composerMenus: [],
    commandPalette: [],
    applicationMenus: [
      { id: 'grp-1', title: 'Clients', commands: ['follow-up', 'summary'] },
      { id: 'grp-2', title: 'Reports', commands: [] as unknown as string[] },
    ].slice(0, 1),
  },
};

const packAWithTwoGroups: SpaceExtensionUiCatalogEntryT = {
  ...packA,
  commands: [
    ...packA.commands,
    {
      id: 'weekly',
      title: 'Weekly',
      action: { type: 'composer.insertText', text: 'Weekly report' },
    },
  ],
  contributes: {
    ...packA.contributes,
    applicationMenus: [
      { id: 'grp-1', title: 'Clients', commands: ['follow-up', 'summary'] },
      { id: 'grp-2', title: 'Reports', commands: ['weekly'] },
    ],
  },
};

const packB: SpaceExtensionUiCatalogEntryT = {
  installationId: '22222222-2222-4222-8222-222222222222',
  extensionId: 'org.beta.pack',
  extensionName: 'Sales Helper',
  extensionVersion: '1.0.0',
  firstInstalledAt: 200,
  installedAt: 200,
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
    applicationMenus: [{ id: 'grp-b', title: 'Deals', commands: ['follow-up'] }],
  },
};

test('buildExtensionMenuModel enforces precedence: minimalMode > hiddenEntries > user order > pack declaration order', () => {
  // 1. minimalMode hides entire application menu and marks command non-visible
  const minimalPrefs = makePrefs({ minimalMode: true });
  assert.equal(
    buildExtensionMenuModel({
      uiCatalog: [packAWithTwoGroups, packB],
      surface: 'code',
      eligible: true,
      locale: 'en-US',
      surfacePrefs: minimalPrefs,
    }),
    null,
  );
  assert.equal(
    isApplicationMenuCommandVisible(
      [packAWithTwoGroups, packB],
      packAWithTwoGroups.installationId,
      packAWithTwoGroups.installedAt,
      'follow-up',
      'code',
      minimalPrefs,
    ),
    false,
  );

  // 2. Hiding in homeSections does NOT hide the same command in applicationMenus (placement isolation!)
  const hiddenInHomeOnly = makePrefs({
    hiddenEntries: [
      {
        placement: 'homeSections',
        installationId: packAWithTwoGroups.installationId,
        contributionKind: 'card',
        localId: 'grp-1',
        commandId: 'follow-up',
      },
    ],
  });
  const modelAfterHomeHide = buildExtensionMenuModel({
    uiCatalog: [packAWithTwoGroups, packB],
    surface: 'code',
    eligible: true,
    locale: 'en-US',
    surfacePrefs: hiddenInHomeOnly,
  });
  assert.ok(modelAfterHomeHide);
  assert.deepEqual(
    modelAfterHomeHide.primarySources[0]?.groups[0]?.items.map((i) => i.commandId),
    ['follow-up', 'summary'],
  );
  assert.equal(
    isApplicationMenuCommandVisible(
      [packAWithTwoGroups, packB],
      packAWithTwoGroups.installationId,
      packAWithTwoGroups.installedAt,
      'follow-up',
      'code',
      hiddenInHomeOnly,
    ),
    true,
  );

  // 3. User ordering reorders sources, groups within a source, and items within a group; hiding beats ordering
  const orderedAndHidden = makePrefs({
    hiddenEntries: [
      {
        placement: 'applicationMenus',
        installationId: packAWithTwoGroups.installationId,
        contributionKind: 'menuItem',
        localId: 'grp-1',
        commandId: 'follow-up',
      },
    ],
    sectionOrder: {
      homeSections: [],
      applicationMenus: [
        { installationId: packB.installationId, localId: 'grp-b' },
        { installationId: packAWithTwoGroups.installationId, localId: 'grp-2' },
        { installationId: packAWithTwoGroups.installationId, localId: 'grp-1' },
      ],
    },
    itemOrder: {
      homeSections: [],
      applicationMenus: [
        // follow-up is ordered first, but hidden -> hiding takes precedence!
        { installationId: packAWithTwoGroups.installationId, localId: 'grp-1', commandId: 'follow-up' },
        { installationId: packAWithTwoGroups.installationId, localId: 'grp-1', commandId: 'summary' },
      ],
    },
  });
  const modelOrdered = buildExtensionMenuModel({
    uiCatalog: [packAWithTwoGroups, packB],
    surface: 'code',
    eligible: true,
    locale: 'en-US',
    surfacePrefs: orderedAndHidden,
  });
  assert.ok(modelOrdered);
  assert.deepEqual(
    modelOrdered.primarySources.map((s) => s.extensionId),
    ['org.beta.pack', 'org.alpha.pack'],
  );
  // Same-name sources remain disambiguated
  assert.equal(modelOrdered.primarySources[0]?.displayLabel, 'Sales Helper (org.beta.pack)');
  assert.equal(modelOrdered.primarySources[1]?.displayLabel, 'Sales Helper (org.alpha.pack)');
  // Pack A groups reordered: grp-2 before grp-1
  assert.deepEqual(
    modelOrdered.primarySources[1]?.groups.map((g) => g.id),
    ['grp-2', 'grp-1'],
  );
  // Pack A grp-1 has follow-up hidden -> only summary remains
  assert.deepEqual(
    modelOrdered.primarySources[1]?.groups[1]?.items.map((i) => i.commandId),
    ['summary'],
  );
  // Pack B's same-title 'follow-up' is untouched!
  assert.deepEqual(
    modelOrdered.primarySources[0]?.groups[0]?.items.map((i) => i.commandId),
    ['follow-up'],
  );
  assert.equal(
    isApplicationMenuCommandVisible(
      [packAWithTwoGroups, packB],
      packAWithTwoGroups.installationId,
      packAWithTwoGroups.installedAt,
      'follow-up',
      'code',
      orderedAndHidden,
    ),
    false,
  );
  assert.equal(
    isApplicationMenuCommandVisible(
      [packAWithTwoGroups, packB],
      packB.installationId,
      packB.installedAt,
      'follow-up',
      'code',
      orderedAndHidden,
    ),
    true,
  );

  // 4. Hiding an entire menuGroup drops it (and drops source if no groups remain)
  const hiddenGroup = makePrefs({
    hiddenEntries: [
      {
        placement: 'applicationMenus',
        installationId: packB.installationId,
        contributionKind: 'menuGroup',
        localId: 'grp-b',
      },
    ],
  });
  const modelWithoutPackB = buildExtensionMenuModel({
    uiCatalog: [packAWithTwoGroups, packB],
    surface: 'code',
    eligible: true,
    locale: 'en-US',
    surfacePrefs: hiddenGroup,
  });
  assert.ok(modelWithoutPackB);
  assert.deepEqual(
    modelWithoutPackB.primarySources.map((s) => s.extensionId),
    ['org.alpha.pack'],
  );
  assert.equal(
    isApplicationMenuCommandVisible(
      [packAWithTwoGroups, packB],
      packB.installationId,
      packB.installedAt,
      'follow-up',
      'code',
      hiddenGroup,
    ),
    false,
  );
});
