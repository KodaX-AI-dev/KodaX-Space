import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createEmptySurfaceHomePrefs,
  type SpaceExtensionUiCatalogEntryT,
} from '@kodax-space/space-ipc-schema';
import {
  buildHideGroupPatch,
  buildHideItemPatch,
  buildMoveGroupPatch,
  buildMoveItemPatch,
  buildRestoreHiddenPatch,
  projectOrganizableGroups,
} from './extensionHomeOrganize.js';

const packA: SpaceExtensionUiCatalogEntryT = {
  installationId: '11111111-1111-4111-8111-111111111111',
  extensionId: 'org.alpha.sales',
  extensionName: 'Sales Helper',
  extensionVersion: '1.0.0',
  firstInstalledAt: 100,
  installedAt: 100,
  commands: [
    { id: 'follow-up', title: 'Follow Up', action: { type: 'composer.insertText', text: 'A1' } },
    { id: 'summary', title: 'Summary', action: { type: 'composer.insertText', text: 'A2' } },
  ],
  contributes: {
    composerQuickActions: [],
    composerMenus: [],
    commandPalette: [],
    homeSections: [{ id: 'leads', title: 'Sales Leads', commands: ['follow-up', 'summary'] }],
    applicationMenus: [{ id: 'clients', title: 'Client Menu', commands: ['follow-up', 'summary'] }],
  },
};

const packB: SpaceExtensionUiCatalogEntryT = {
  installationId: '22222222-2222-4222-8222-222222222222',
  extensionId: 'org.beta.sales',
  extensionName: 'Sales Helper',
  extensionVersion: '1.0.0',
  firstInstalledAt: 200,
  installedAt: 200,
  commands: [
    { id: 'follow-up', title: 'Follow Up', action: { type: 'composer.insertText', text: 'B1' } },
  ],
  contributes: {
    composerQuickActions: [],
    composerMenus: [],
    commandPalette: [],
    homeSections: [{ id: 'deals', title: 'Deals', commands: ['follow-up'] }],
    applicationMenus: [{ id: 'deals-menu', title: 'Deals Menu', commands: ['follow-up'] }],
  },
};

test('projectOrganizableGroups disambiguates duplicate extension names, keeps same-title items separate, and builds hide/restore/move patches', () => {
  const initial = createEmptySurfaceHomePrefs('partner');
  const homeProj = projectOrganizableGroups([packA, packB], 'partner', initial, 'homeSections');

  assert.equal(homeProj.visibleGroups.length, 2);
  assert.equal(homeProj.visibleGroups[0]?.sourceDisplayLabel, 'Sales Helper (org.alpha.sales)');
  assert.equal(homeProj.visibleGroups[1]?.sourceDisplayLabel, 'Sales Helper (org.beta.sales)');
  assert.deepEqual(
    homeProj.visibleGroups[0]?.items.map((i) => i.commandId),
    ['follow-up', 'summary'],
  );
  assert.equal(homeProj.hiddenItems.length, 0);

  // Move packB's group UP above packA's group
  const moveGroupPatch = buildMoveGroupPatch(
    homeProj.visibleGroups,
    initial,
    'homeSections',
    1,
    'up',
  );
  assert.ok(moveGroupPatch);
  const afterGroupMove = {
    ...initial,
    sectionOrder: moveGroupPatch.sectionOrder!,
  };
  const projAfterGroupMove = projectOrganizableGroups(
    [packA, packB],
    'partner',
    afterGroupMove,
    'homeSections',
  );
  assert.deepEqual(
    projAfterGroupMove.visibleGroups.map((g) => g.extensionId),
    ['org.beta.sales', 'org.alpha.sales'],
  );

  // Move 'summary' UP before 'follow-up' inside packA
  const packAGroup = projAfterGroupMove.visibleGroups[1]!;
  const moveItemPatch = buildMoveItemPatch(
    packAGroup,
    afterGroupMove,
    'homeSections',
    1,
    'up',
  );
  assert.ok(moveItemPatch);
  const afterItemMove = {
    ...afterGroupMove,
    itemOrder: moveItemPatch.itemOrder!,
  };
  const projAfterItemMove = projectOrganizableGroups(
    [packA, packB],
    'partner',
    afterItemMove,
    'homeSections',
  );
  assert.deepEqual(
    projAfterItemMove.visibleGroups[1]?.items.map((i) => i.commandId),
    ['summary', 'follow-up'],
  );

  // Hide packA's 'follow-up' card -> hidden in homeSections, packB's same-title 'follow-up' stays visible,
  // and applicationMenus is completely unaffected!
  const hideCardPatch = buildHideItemPatch(
    afterItemMove,
    'homeSections',
    packA.installationId,
    'leads',
    'follow-up',
  );
  const afterHideCard = {
    ...afterItemMove,
    hiddenEntries: hideCardPatch.hiddenEntries!,
  };
  const projAfterHide = projectOrganizableGroups(
    [packA, packB],
    'partner',
    afterHideCard,
    'homeSections',
  );
  assert.deepEqual(
    projAfterHide.visibleGroups[1]?.items.map((i) => i.commandId),
    ['summary'],
  );
  assert.deepEqual(
    projAfterHide.visibleGroups[0]?.items.map((i) => i.commandId),
    ['follow-up'],
  );
  assert.equal(projAfterHide.hiddenItems.length, 1);
  assert.equal(projAfterHide.hiddenItems[0]?.title, 'Follow Up');
  assert.equal(
    projAfterHide.hiddenItems[0]?.sourceDisplayLabel,
    'Sales Helper (org.alpha.sales)',
  );

  // applicationMenus still shows both items in packA
  const menuProj = projectOrganizableGroups(
    [packA, packB],
    'partner',
    afterHideCard,
    'applicationMenus',
  );
  assert.deepEqual(
    menuProj.visibleGroups[0]?.items.map((i) => i.commandId),
    ['follow-up', 'summary'],
  );
  assert.equal(menuProj.hiddenItems.length, 0);

  // Hide entire group in applicationMenus -> appears in hiddenItems for applicationMenus
  const hideMenuGroupPatch = buildHideGroupPatch(
    afterHideCard,
    'applicationMenus',
    packB.installationId,
    'deals-menu',
  );
  const afterHideGroup = {
    ...afterHideCard,
    hiddenEntries: hideMenuGroupPatch.hiddenEntries!,
  };
  const menuAfterHideGroup = projectOrganizableGroups(
    [packA, packB],
    'partner',
    afterHideGroup,
    'applicationMenus',
  );
  assert.equal(menuAfterHideGroup.visibleGroups.length, 1);
  assert.equal(menuAfterHideGroup.hiddenItems.length, 1);
  assert.equal(menuAfterHideGroup.hiddenItems[0]?.title, 'Deals Menu');

  // Restore hidden card in homeSections
  const restorePatch = buildRestoreHiddenPatch(
    afterHideGroup,
    projAfterHide.hiddenItems[0]!.entry,
  );
  const afterRestore = {
    ...afterHideGroup,
    hiddenEntries: restorePatch.hiddenEntries!,
  };
  const projAfterRestore = projectOrganizableGroups(
    [packA, packB],
    'partner',
    afterRestore,
    'homeSections',
  );
  assert.deepEqual(
    projAfterRestore.visibleGroups[1]?.items.map((i) => i.commandId),
    ['summary', 'follow-up'],
  );
  assert.equal(projAfterRestore.hiddenItems.length, 0);
});
