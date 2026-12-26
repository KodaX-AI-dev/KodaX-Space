import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { SpaceExtensionUiCatalogEntryT } from '@kodax-space/space-ipc-schema';
import { I18nProvider } from '../../i18n/I18nProvider.js';
import {
  applyDraftTemplateInsertion,
  buildExtensionPaletteCommands,
  computeVisibleQuickActionCount,
  projectQuickActions,
} from './extensionQuickActions.js';
import { ExtensionQuickActionsBar } from './ExtensionQuickActionsBar.js';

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
      icon: 'file-text',
      action: { type: 'composer.insertText', text: '请帮我撰写文档：\n' },
    },
    {
      id: 'slides',
      title: '做 PPT',
      icon: 'presentation',
      action: { type: 'composer.insertText', text: '请帮我生成演示大纲：\n' },
    },
    {
      id: 'data',
      title: '数据分析',
      icon: 'bar-chart',
      action: { type: 'composer.insertText', text: '请分析以下数据：\n' },
    },
    {
      id: 'translate',
      title: '翻译',
      icon: 'languages',
      action: { type: 'composer.insertText', text: '请翻译以下内容：\n' },
    },
    {
      id: 'weekly',
      title: '生成周报',
      icon: 'clipboard-list',
      surfaces: ['partner'],
      action: { type: 'composer.insertText', text: '请整理本周周报：\n' },
    },
  ],
  contributes: {
    composerQuickActions: [
      { command: 'write-doc' },
      { command: 'slides' },
      { command: 'data' },
      { command: 'translate' },
      { command: 'weekly' },
    ],
    composerMenus: [
      {
        id: 'office-helper',
        title: '办公助手',
        commands: ['write-doc', 'slides', 'data', 'translate', 'weekly'],
      },
    ],
    commandPalette: [{ command: 'write-doc' }, { command: 'weekly' }],
  },
};

const devEntry: SpaceExtensionUiCatalogEntryT = {
  installationId: '22222222-2222-4222-8222-222222222222',
  extensionId: 'kodax.developer-essentials',
  extensionName: 'Developer Essentials',
  extensionVersion: '0.1.0',
  firstInstalledAt: 200,
  installedAt: 200,
  commands: [
    {
      id: 'review',
      title: '代码审查',
      icon: 'code',
      surfaces: ['code'],
      action: { type: 'composer.insertText', text: '请审查以下改动：\n' },
    },
    {
      id: 'tests',
      title: '生成测试',
      icon: 'test-tube',
      action: { type: 'composer.insertText', text: '请补充单元测试：\n' },
    },
  ],
  contributes: {
    composerQuickActions: [{ command: 'review' }, { command: 'tests' }],
    composerMenus: [{ id: 'dev-helper', title: '研发助手', commands: ['review', 'tests'] }],
    commandPalette: [{ command: 'review' }, { command: 'tests' }],
  },
};

test('projectQuickActions enforces M1 default cap of 4 primary buttons, deterministic order, namespaced keys, and surface filtering', () => {
  const empty = projectQuickActions([], 'code');
  assert.equal(empty.hasAny, false);
  assert.deepEqual(empty.primaryActions, []);

  // Pass entries in reverse order -> MUST sort by firstInstalledAt ASC
  const coder = projectQuickActions([devEntry, officeEntry], 'code', 4);
  assert.equal(coder.hasAny, true);
  assert.deepEqual(
    coder.primaryActions.map((item) => item.qualifiedId),
    [
      'kodax.office-essentials:write-doc',
      'kodax.office-essentials:slides',
      'kodax.office-essentials:data',
      'kodax.office-essentials:translate',
    ],
  );
  // 'weekly' is partner-only so excluded in code; devEntry's 2 actions land in overflow
  assert.deepEqual(
    coder.overflowActions.map((item) => item.qualifiedId),
    ['kodax.developer-essentials:review', 'kodax.developer-essentials:tests'],
  );
  assert.equal(coder.menus.length, 2);
  assert.equal(coder.menus[0]?.title, '办公助手');
  assert.equal(coder.menus[0]?.commands.some((c) => c.commandId === 'weekly'), false);
  assert.equal(coder.menus[1]?.title, '研发助手');

  // Partner surface excludes code-only 'review' and includes partner-only 'weekly'
  const partner = projectQuickActions([devEntry, officeEntry], 'partner', 4);
  assert.equal(
    partner.overflowActions.some((item) => item.commandId === 'weekly'),
    true,
  );
  assert.equal(
    partner.overflowActions.some((item) => item.commandId === 'review'),
    false,
  );
});

test('only declared text templates appear in the bar, menus and palette of a mixed catalog', () => {
  const entry = structuredClone(officeEntry);
  // Simulate an incompatible catalog response where other actions also carry text.
  const [write, slides, data, translate] = entry.commands;
  assert.ok(write && slides && data && translate);
  Object.assign(write, { action: { type: 'composer.unknown', text: 'Never insert' } });
  Object.assign(slides, { action: undefined });
  Object.assign(data, { action: { text: 'Missing type' } });
  Object.assign(translate, { action: { type: 'composer.insertText' } });

  const projection = projectQuickActions([entry], 'partner');
  assert.deepEqual(projection.primaryActions.map((item) => item.title), ['生成周报']);
  assert.deepEqual(projection.overflowActions, []);
  assert.deepEqual(projection.menus[0]?.commands.map((item) => item.title), ['生成周报']);

  const inserted: string[] = [];
  const palette = buildExtensionPaletteCommands({
    uiCatalog: [entry],
    surface: 'partner',
    isStillActive: () => true,
    onInsertTemplate: (text) => inserted.push(text),
    skillDetail: () => 'Unsupported',
    onPrepareSkill: () => assert.fail('unexpected preparation'),
    onUnavailable: () => assert.fail('weekly is available'),
    close: () => undefined,
  });
  assert.deepEqual(palette.map((item) => item.label), ['生成周报']);
  void palette[0]?.onPick();
  assert.deepEqual(inserted, ['请整理本周周报：\n']);
});

test('applyDraftTemplateInsertion protects active slash drafts and highlighted user selections', () => {
  // Active slash drafts are blocked without mutating draft
  assert.deepEqual(applyDraftTemplateInsertion('/review ', 8, 8, '请总结：'), {
    kind: 'blocked-slash',
  });
  assert.deepEqual(applyDraftTemplateInsertion('  /compact', 10, 10, '请总结：'), {
    kind: 'blocked-slash',
  });

  // Empty draft
  const onEmpty = applyDraftTemplateInsertion('', 0, 0, '请总结：\n');
  assert.equal(onEmpty.kind, 'inserted');
  if (onEmpty.kind === 'inserted') {
    assert.equal(onEmpty.nextValue, '请总结：\n');
    assert.equal(onEmpty.caretPos, '请总结：\n'.length);
  }

  // Highlighted selection MUST NOT be overwritten and MUST insert at selectionEnd
  const withSelection = applyDraftTemplateInsertion('AA BB CC', 3, 5, '模板');
  assert.equal(withSelection.kind, 'inserted');
  if (withSelection.kind === 'inserted') {
    assert.equal(withSelection.nextValue, 'AA BB\n模板 CC');
    assert.equal(withSelection.caretPos, 'AA BB\n模板'.length);
  }

  // Collapsed caret preserves existing text
  const atCaret = applyDraftTemplateInsertion('已有草稿', 4, 4, '新模板');
  assert.equal(atCaret.kind, 'inserted');
  if (atCaret.kind === 'inserted') {
    assert.equal(atCaret.nextValue, '已有草稿\n新模板');
  }
});

test('computeVisibleQuickActionCount dynamically collapses buttons for narrow containers', () => {
  assert.equal(computeVisibleQuickActionCount(640, 4), 4);
  assert.equal(computeVisibleQuickActionCount(440, 4), 3);
  assert.equal(computeVisibleQuickActionCount(310, 4), 2);
  assert.equal(computeVisibleQuickActionCount(200, 4), 1);
  assert.equal(computeVisibleQuickActionCount(120, 4), 0);
  assert.equal(computeVisibleQuickActionCount(null, 4), 4);
});

test('ExtensionQuickActionsBar renders nothing when empty, 4 primary + More normally, and single compact trigger when coexisting', () => {
  const emptyHtml = renderToStaticMarkup(
    createElement(
      I18nProvider,
      null,
      createElement(ExtensionQuickActionsBar, {
        uiCatalog: [],
        surface: 'code',
        onInsertTemplate: () => undefined,
      }),
    ),
  );
  assert.equal(emptyHtml, '');

  const normalHtml = renderToStaticMarkup(
    createElement(
      I18nProvider,
      null,
      createElement(ExtensionQuickActionsBar, {
        uiCatalog: [officeEntry, devEntry],
        surface: 'code',
        onInsertTemplate: () => undefined,
      }),
    ),
  );
  assert.match(normalHtml, /data-testid="extension-quick-actions-bar"/);
  assert.match(normalHtml, /写文档/);
  assert.match(normalHtml, /翻译/);
  assert.match(normalHtml, /data-testid="extension-quick-actions-more"/);
  assert.doesNotMatch(normalHtml, /代码审查/); // overflowed into More menu

  const compactHtml = renderToStaticMarkup(
    createElement(
      I18nProvider,
      null,
      createElement(ExtensionQuickActionsBar, {
        uiCatalog: [officeEntry],
        surface: 'partner',
        compact: true,
        onInsertTemplate: () => undefined,
      }),
    ),
  );
  assert.match(compactHtml, /data-testid="extension-quick-actions-compact"/);
  assert.doesNotMatch(compactHtml, /写文档/);
});

test('a template that changes action type before the palette pick cannot insert its text', () => {
  const entry = structuredClone(devEntry);
  const review = entry.commands[0];
  assert.ok(review);
  let unavailable = false;
  const [item] = buildExtensionPaletteCommands({
    uiCatalog: [entry],
    surface: 'code',
    isStillActive: () => true,
    onInsertTemplate: () => assert.fail('unexpected insertion'),
    skillDetail: () => 'Unsupported',
    onPrepareSkill: () => assert.fail('unexpected preparation'),
    onUnavailable: () => {
      unavailable = true;
    },
    close: () => undefined,
  });
  Object.assign(review.action, { type: 'composer.unknown' });
  void item?.onPick();
  assert.equal(unavailable, true);
});

test('buildExtensionPaletteCommands re-checks live active state on pick and blocks stale disabled commands', () => {
  const inserted: string[] = [];
  let unavailableCount = 0;
  let closed = 0;
  let active = true;

  const items = buildExtensionPaletteCommands({
    uiCatalog: [officeEntry],
    surface: 'code',
    isStillActive: (installationId, installedAt) =>
      active && installationId === officeEntry.installationId && installedAt === officeEntry.installedAt,
    onInsertTemplate: (text) => inserted.push(text),
    skillDetail: () => 'Unsupported',
    onPrepareSkill: () => assert.fail('unexpected preparation'),
    onUnavailable: () => {
      unavailableCount += 1;
    },
    close: () => {
      closed += 1;
    },
  });

  assert.equal(items.length, 1); // 'weekly' is partner-only
  assert.equal(items[0]?.id, 'extension:kodax.office-essentials:write-doc');
  assert.equal(items[0]?.kind, 'extension');
  assert.ok(items[0]?.hint?.includes('Office Essentials'));

  // Active -> inserts template
  void items[0]?.onPick();
  assert.deepEqual(inserted, ['请帮我撰写文档：\n']);
  assert.equal(closed, 1);

  // Extension disabled while palette stayed open -> MUST reject and NOT insert!
  active = false;
  void items[0]?.onPick();
  assert.equal(inserted.length, 1);
  assert.equal(unavailableCount, 1);
});

test('placement isolation and minimalMode: hiding in homeSections never hides quickActions/palette, while minimalMode hides all on that surface', () => {
  const hiddenInHomeOnly = {
    surface: 'code' as const,
    revision: 1,
    selectedHomeLayout: null,
    minimalMode: false,
    hiddenEntries: [
      {
        placement: 'homeSections' as const,
        installationId: officeEntry.installationId,
        contributionKind: 'card' as const,
        localId: 'office-sec',
        commandId: 'write-doc',
      },
      {
        placement: 'applicationMenus' as const,
        installationId: officeEntry.installationId,
        contributionKind: 'menuItem' as const,
        localId: 'office-menu',
        commandId: 'write-doc',
      },
    ],
    sectionOrder: { homeSections: [], applicationMenus: [] },
    itemOrder: { homeSections: [], applicationMenus: [] },
  };

  // Hiding write-doc in homeSections and applicationMenus MUST NOT hide it in composerQuickActions/composerMenus/commandPalette
  const qa = projectQuickActions([officeEntry], 'code', 4, hiddenInHomeOnly);
  assert.equal(qa.primaryActions.some((a) => a.commandId === 'write-doc'), true);
  assert.equal(qa.menus[0]?.commands.some((a) => a.commandId === 'write-doc'), true);

  let liveSurfacePrefs = hiddenInHomeOnly;
  const inserted: string[] = [];
  let unavailable = 0;
  const palette = buildExtensionPaletteCommands({
    uiCatalog: [officeEntry],
    surface: 'code',
    surfacePrefs: liveSurfacePrefs,
    getLiveSurfacePrefs: () => liveSurfacePrefs,
    onInsertTemplate: (text) => inserted.push(text),
    skillDetail: () => '',
    onPrepareSkill: () => undefined,
    onUnavailable: () => {
      unavailable += 1;
    },
    close: () => undefined,
  });
  assert.equal(palette.length, 1);
  void palette[0]?.onPick();
  assert.equal(inserted.length, 1);

  // Toggling minimalMode while palette is open blocks onPick immediately!
  liveSurfacePrefs = { ...hiddenInHomeOnly, minimalMode: true };
  void palette[0]?.onPick();
  assert.equal(inserted.length, 1);
  assert.equal(unavailable, 1);

  // minimalMode hides quick actions bar, menus, and palette entries
  const qaMinimal = projectQuickActions([officeEntry], 'code', 4, liveSurfacePrefs);
  assert.equal(qaMinimal.hasAny, false);
  assert.deepEqual(qaMinimal.primaryActions, []);
  assert.deepEqual(qaMinimal.menus, []);

  const paletteMinimal = buildExtensionPaletteCommands({
    uiCatalog: [officeEntry],
    surface: 'code',
    surfacePrefs: liveSurfacePrefs,
    onInsertTemplate: () => undefined,
    skillDetail: () => '',
    onPrepareSkill: () => undefined,
    onUnavailable: () => undefined,
    close: () => undefined,
  });
  assert.deepEqual(paletteMinimal, []);
});
