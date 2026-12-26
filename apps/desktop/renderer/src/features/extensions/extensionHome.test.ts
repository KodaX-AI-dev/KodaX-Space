import assert from 'node:assert/strict';
import test from 'node:test';
import type { SpaceExtensionUiCatalogEntryT } from '@kodax-space/space-ipc-schema';
import {
  dispatchExtensionCommand,
  isCommandContributedOnSurface,
  resolveActiveExtensionCommand,
} from './extensionCommands.js';
import {
  computeHomeCardColumns,
  DEFAULT_MAX_VISIBLE_FEATURED_ROWS,
  isHomeSectionCardVisible,
  isNewConversationHomeState,
  projectHomeLayoutOptions,
  projectHomeSections,
  reconcileComposingHomeComposition,
  resolveHomeComposition,
  sliceVisibleHomeSections,
} from './extensionHome.js';
import { isDeclarativeEditableExtension } from './extensionAuthoringPrompt.js';

const salesV7: SpaceExtensionUiCatalogEntryT = {
  installationId: 'aaaa1111-1111-4111-8111-111111111111',
  extensionId: 'example.sales',
  extensionName: '销售助手',
  extensionVersion: '1.0.0',
  firstInstalledAt: 200,
  installedAt: 250,
  commands: [
    {
      id: 'follow-up',
      title: '客户跟进',
      description: '整理沟通记录与下一步',
      icon: 'clipboard-list',
      action: { type: 'composer.insertText', text: '请整理以下客户沟通记录：\n' },
    },
    {
      id: 'partner-pitch',
      title: '方案提案',
      surfaces: ['partner'],
      action: { type: 'composer.insertText', text: '请生成方案提案大纲：\n' },
    },
    {
      id: 'code-crm',
      title: 'CRM 脚本',
      surfaces: ['code'],
      action: { type: 'composer.insertText', text: '请帮我编写 CRM 同步脚本：\n' },
    },
  ],
  contributes: {
    composerQuickActions: [],
    composerMenus: [],
    commandPalette: [],
    homeSections: [
      {
        id: 'leads',
        title: '销售工作',
        commands: ['follow-up', 'partner-pitch', 'code-crm'],
      },
      {
        id: 'partner-only',
        title: '客户沟通',
        surfaces: ['partner'],
        commands: ['partner-pitch'],
      },
    ],
  },
};

const earlierV7: SpaceExtensionUiCatalogEntryT = {
  installationId: 'bbbb2222-2222-4222-8222-222222222222',
  extensionId: 'example.alpha',
  extensionName: '办公模板',
  extensionVersion: '1.0.0',
  firstInstalledAt: 100,
  installedAt: 100,
  commands: [
    {
      id: 'follow-up',
      title: '客户跟进',
      description: '另一扩展的同名任务',
      icon: 'mail',
      action: { type: 'composer.insertText', text: '办公模板跟进：\n' },
    },
    {
      id: 'summary',
      title: '会议纪要',
      icon: 'file-text',
      action: { type: 'composer.insertText', text: '请整理会议纪要：\n' },
    },
  ],
  contributes: {
    composerQuickActions: [],
    composerMenus: [],
    commandPalette: [],
    homeSections: [
      {
        id: 'daily',
        title: '日常办公',
        commands: ['follow-up', 'summary'],
      },
    ],
  },
};

const sameTimeB: SpaceExtensionUiCatalogEntryT = {
  ...earlierV7,
  installationId: 'cccc3333-3333-4333-8333-333333333333',
  extensionId: 'example.beta',
  extensionName: 'Beta 扩展',
  firstInstalledAt: 100,
  installedAt: 100,
};

test('projectHomeSections sorts by firstInstalledAt -> extensionId -> manifest order, filters surfaces, and never deduplicates same-title cards across packs', () => {
  assert.deepEqual(projectHomeSections([], 'code'), {
    hasAny: false,
    sections: [],
    totalCardCount: 0,
  });

  // Pass entries out of order
  const code = projectHomeSections([salesV7, sameTimeB, earlierV7], 'code');
  assert.equal(code.hasAny, true);
  assert.deepEqual(
    code.sections.map((s) => `${s.extensionId}:${s.sectionId}`),
    ['example.alpha:daily', 'example.beta:daily', 'example.sales:leads'],
  );
  // partner-only section and partner-pitch command are excluded on code surface
  assert.deepEqual(
    code.sections[2]?.cards.map((c) => c.commandId),
    ['follow-up', 'code-crm'],
  );
  // Same-title cards from different extensions keep distinct qualifiedIds and source attribution
  assert.equal(code.sections[0]?.cards[0]?.title, '客户跟进');
  assert.equal(code.sections[0]?.cards[0]?.extensionName, '办公模板');
  assert.equal(code.sections[2]?.cards[0]?.title, '客户跟进');
  assert.equal(code.sections[2]?.cards[0]?.extensionName, '销售助手');

  // Partner surface includes partner-only section & partner-pitch, excludes code-crm
  const partner = projectHomeSections([salesV7], 'partner');
  assert.deepEqual(
    partner.sections.map((s) => s.sectionId),
    ['leads', 'partner-only'],
  );
  assert.deepEqual(
    partner.sections[0]?.cards.map((c) => c.commandId),
    ['follow-up', 'partner-pitch'],
  );
});

test('computeHomeCardColumns selects 1-3 columns with 200px minimum target card width and single-column narrow shrink', () => {
  assert.equal(computeHomeCardColumns(null), 3);
  assert.equal(computeHomeCardColumns(800), 3);
  assert.equal(computeHomeCardColumns(624), 3);
  assert.equal(computeHomeCardColumns(623), 2);
  assert.equal(computeHomeCardColumns(412), 2);
  assert.equal(computeHomeCardColumns(411), 1);
  assert.equal(computeHomeCardColumns(180), 1);
});

test('sliceVisibleHomeSections caps default visible area to 2 rows across sections and expands cleanly', () => {
  const makeSection = (id: string, count: number) => ({
    qualifiedId: `ext:${id}`,
    installationId: 'aaaa1111-1111-4111-8111-111111111111',
    installedAt: 100,
    extensionId: 'ext',
    extensionName: 'Ext',
    sectionId: id,
    title: id,
    cards: Array.from({ length: count }, (_, i) => ({
      qualifiedId: `ext:${id}-${i}`,
      installationId: 'aaaa1111-1111-4111-8111-111111111111',
      extensionId: 'ext',
      extensionName: 'Ext',
      installedAt: 100,
      commandId: `${id}-${i}`,
      title: `Card ${i}`,
      action: { type: 'composer.insertText' as const, text: `T${i}` },
    })),
  });

  // 2 sections: 2 cards (1 row at 3 cols) + 4 cards (only 1 row = 3 cards fit -> 1 hidden)
  const sections = [makeSection('a', 2), makeSection('b', 4)];
  const collapsed3 = sliceVisibleHomeSections(sections, 3, 2, false);
  assert.equal(collapsed3.hasOverflow, true);
  assert.equal(collapsed3.hiddenCardCount, 1);
  assert.equal(collapsed3.totalCardCount, 6);
  assert.deepEqual(
    collapsed3.visibleSections.map((s) => s.cards.length),
    [2, 3],
  );

  // At 1 column (narrow): 2 rows -> only first 2 cards of section a visible, section b hidden
  const collapsed1 = sliceVisibleHomeSections(sections, 1, 2, false);
  assert.equal(collapsed1.hasOverflow, true);
  assert.equal(collapsed1.hiddenCardCount, 4);
  assert.deepEqual(
    collapsed1.visibleSections.map((s) => s.cards.length),
    [2],
  );

  // Expanded shows all sections and all cards
  const expanded = sliceVisibleHomeSections(sections, 1, 2, true);
  assert.equal(expanded.hasOverflow, false);
  assert.equal(expanded.hiddenCardCount, 0);
  assert.deepEqual(
    expanded.visibleSections.map((s) => s.cards.length),
    [2, 4],
  );
});

test('isNewConversationHomeState strictly separates genuine new-conversation home from empty/loading/cleared sessions', () => {
  // Genuine new-conversation home (null session) on both surfaces
  assert.equal(isNewConversationHomeState({ surface: 'code', currentSessionId: null }), true);
  assert.equal(isNewConversationHomeState({ surface: 'partner', currentSessionId: null }), true);

  // Coder welcome draft session with no messages, no streaming, not loading history -> true
  assert.equal(
    isNewConversationHomeState({
      surface: 'code',
      currentSessionId: 'draft-1',
      welcomeDraftSessionId: 'draft-1',
      hasMessages: false,
      isStreaming: false,
      isHistoryLoading: false,
    }),
    true,
  );

  // Coder welcome draft once message sent or streaming or loading -> false
  assert.equal(
    isNewConversationHomeState({
      surface: 'code',
      currentSessionId: 'draft-1',
      welcomeDraftSessionId: 'draft-1',
      hasMessages: true,
    }),
    false,
  );
  assert.equal(
    isNewConversationHomeState({
      surface: 'code',
      currentSessionId: 'draft-1',
      welcomeDraftSessionId: 'draft-1',
      isStreaming: true,
    }),
    false,
  );
  assert.equal(
    isNewConversationHomeState({
      surface: 'code',
      currentSessionId: 'draft-1',
      welcomeDraftSessionId: 'draft-1',
      isHistoryLoading: true,
    }),
    false,
  );

  // Restoring/switching to an empty existing session, loading history, or clearing an active session -> FALSE
  for (const surface of ['code', 'partner'] as const) {
    assert.equal(
      isNewConversationHomeState({
        surface,
        currentSessionId: 'restored-empty-session',
        welcomeDraftSessionId: null,
        hasMessages: false,
        isStreaming: false,
        isHistoryLoading: false,
      }),
      false,
    );
    assert.equal(
      isNewConversationHomeState({
        surface,
        currentSessionId: 'loading-history-session',
        welcomeDraftSessionId: null,
        hasMessages: false,
        isHistoryLoading: true,
      }),
      false,
    );
  }
});

test('unified command seam resolves and dispatches homeSections placement and enforces surface/liveness', () => {
  assert.equal(isCommandContributedOnSurface(salesV7, 'follow-up', 'code', 'homeSections'), true);
  assert.equal(
    isCommandContributedOnSurface(salesV7, 'follow-up', 'code', 'composerQuickActions'),
    false,
  );
  assert.equal(isCommandContributedOnSurface(salesV7, 'partner-pitch', 'code', 'homeSections'), true);

  // Command surface mismatch on code still fails closed
  assert.deepEqual(
    resolveActiveExtensionCommand(
      { uiCatalog: [salesV7], error: null },
      {
        installationId: salesV7.installationId,
        installedAt: salesV7.installedAt,
        commandId: 'partner-pitch',
        surface: 'code',
        placement: 'homeSections',
      },
    ),
    { ok: false, reason: 'surface-mismatch' },
  );

  const inserted: string[] = [];
  const dispatched = dispatchExtensionCommand({
    getCatalog: () => ({ uiCatalog: [salesV7], error: null }),
    ref: {
      installationId: salesV7.installationId,
      installedAt: salesV7.installedAt,
      commandId: 'follow-up',
      surface: 'code',
      placement: 'homeSections',
    },
    onInsertTemplate: (text) => inserted.push(text),
    onPrepareSkill: () => assert.fail('unexpected skill prepare'),
    onUnavailable: (reason) => assert.fail(`unexpected rejection: ${reason}`),
  });
  assert.equal(dispatched.ok, true);
  assert.deepEqual(inserted, ['请整理以下客户沟通记录：\n']);
});

const layoutPackDigest = 'a'.repeat(64);
const officeLayoutPack: SpaceExtensionUiCatalogEntryT = {
  installationId: 'dddd4444-4444-4444-8444-444444444444',
  extensionId: 'example.office-home',
  extensionName: '办公工作台',
  extensionVersion: '1.0.0',
  firstInstalledAt: 300,
  installedAt: 300,
  manifestSha256: layoutPackDigest,
  commands: [
    {
      id: 'weekly',
      title: '周报起草',
      description: '生成周报大纲',
      action: { type: 'composer.insertText', text: '周报大纲：\n' },
    },
    {
      id: 'memo',
      title: '通知公告',
      action: { type: 'composer.insertText', text: '起草通知：\n' },
    },
  ],
  contributes: {
    composerQuickActions: [],
    composerMenus: [],
    commandPalette: [],
    homeSections: [
      { id: 'office-featured', title: '常用办公', commands: ['weekly'] },
      { id: 'office-extra', title: '行政公告', commands: ['memo'] },
    ],
    homeLayouts: [
      {
        id: 'office-centered',
        title: '办公居中首页',
        layout: 'centered',
        hero: { title: '今天处理哪项办公任务？', description: '文档、汇报与协作' },
        sections: ['hero', 'composer', 'featured', 'sharedCards', 'builtIn'],
        featured: 'office-featured',
        surfaces: ['partner'],
      },
      {
        id: 'dev-compact',
        title: '紧凑工作台',
        layout: 'compact',
        hero: { title: '研发工作台' },
        sections: ['hero', 'featured', 'composer', 'sharedCards'],
        featured: 'office-featured',
        surfaces: ['code'],
      },
    ],
  },
};

test('resolveHomeComposition promotes featured once, deduplicates from sharedSections, preserves third-party cards, and falls back to default on disable/replace/mismatch', () => {
  assert.equal(DEFAULT_MAX_VISIBLE_FEATURED_ROWS, 1);

  // 1. Null preference -> default mode with all sections in sharedSections
  const def = resolveHomeComposition({
    surface: 'partner',
    uiCatalog: [earlierV7, officeLayoutPack],
    preference: null,
  });
  assert.equal(def.mode, 'default');
  assert.equal(def.activeLayout, null);
  assert.equal(def.hero, null);
  assert.equal(def.featuredSection, null);
  assert.equal(def.showBuiltIn, true);
  assert.equal(def.fellBackToDefault, false);
  assert.deepEqual(
    def.sharedSections.map((s) => `${s.extensionId}:${s.sectionId}`),
    ['example.alpha:daily', 'example.office-home:office-featured', 'example.office-home:office-extra'],
  );

  // 2. Centered layout on partner -> promotes office-featured once, removes it from sharedSections, keeps office-extra & earlierV7!
  const partnerPref = {
    installationId: officeLayoutPack.installationId,
    extensionId: officeLayoutPack.extensionId,
    layoutId: 'office-centered',
    manifestSha256: layoutPackDigest,
  };
  const centered = resolveHomeComposition({
    surface: 'partner',
    uiCatalog: [earlierV7, officeLayoutPack],
    preference: partnerPref,
  });
  assert.equal(centered.mode, 'centered');
  assert.equal(centered.hero?.title, '今天处理哪项办公任务？');
  assert.equal(centered.hero?.description, '文档、汇报与协作');
  assert.equal(centered.featuredSection?.qualifiedId, 'example.office-home:office-featured');
  assert.deepEqual(
    centered.sharedSections.map((s) => `${s.extensionId}:${s.sectionId}`),
    ['example.alpha:daily', 'example.office-home:office-extra'],
  );
  assert.equal(centered.showBuiltIn, true);
  assert.equal(centered.fellBackToDefault, false);

  // 3. Compact layout on code -> featured before composer, builtIn omitted (showBuiltIn: false)
  const compact = resolveHomeComposition({
    surface: 'code',
    uiCatalog: [earlierV7, officeLayoutPack],
    preference: {
      installationId: officeLayoutPack.installationId,
      extensionId: officeLayoutPack.extensionId,
      layoutId: 'dev-compact',
      manifestSha256: layoutPackDigest,
    },
  });
  assert.equal(compact.mode, 'compact');
  assert.deepEqual(compact.sections, ['hero', 'featured', 'composer', 'sharedCards']);
  assert.equal(compact.showBuiltIn, false);
  assert.equal(compact.featuredSection?.sectionId, 'office-featured');
  assert.deepEqual(
    compact.sharedSections.map((s) => `${s.extensionId}:${s.sectionId}`),
    ['example.alpha:daily', 'example.office-home:office-extra'],
  );

  // 4. Fallback to default on disable/uninstall (pack removed from catalog)
  const afterDisable = resolveHomeComposition({
    surface: 'partner',
    uiCatalog: [earlierV7],
    preference: partnerPref,
  });
  assert.equal(afterDisable.mode, 'default');
  assert.equal(afterDisable.fellBackToDefault, true);
  assert.equal(afterDisable.hero, null);
  assert.equal(afterDisable.featuredSection, null);
  assert.deepEqual(
    afterDisable.sharedSections.map((s) => `${s.extensionId}:${s.sectionId}`),
    ['example.alpha:daily'],
  );

  // 5. Fallback to default on replacement (manifestSha256 mismatch)
  const afterReplace = resolveHomeComposition({
    surface: 'partner',
    uiCatalog: [earlierV7, { ...officeLayoutPack, manifestSha256: 'b'.repeat(64) }],
    preference: partnerPref,
  });
  assert.equal(afterReplace.mode, 'default');
  assert.equal(afterReplace.fellBackToDefault, true);

  // 6. Fallback to default on surface mismatch (partner-only layout evaluated on code)
  const wrongSurface = resolveHomeComposition({
    surface: 'code',
    uiCatalog: [earlierV7, officeLayoutPack],
    preference: partnerPref,
  });
  assert.equal(wrongSurface.mode, 'default');
  assert.equal(wrongSurface.fellBackToDefault, true);
});

test('reconcileComposingHomeComposition defers layout reflow during IME composition while immediately stripping disabled brand and commands', () => {
  const partnerPref = {
    installationId: officeLayoutPack.installationId,
    extensionId: officeLayoutPack.extensionId,
    layoutId: 'office-centered',
    manifestSha256: layoutPackDigest,
  };
  const activeCentered = resolveHomeComposition({
    surface: 'partner',
    uiCatalog: [earlierV7, officeLayoutPack],
    preference: partnerPref,
  });
  const afterDisable = resolveHomeComposition({
    surface: 'partner',
    uiCatalog: [earlierV7],
    preference: partnerPref,
  });

  // While composing: layout mode/sections reflow is deferred, BUT invalidated hero & disabled pack's cards are immediately stripped!
  const duringIme = reconcileComposingHomeComposition(activeCentered, afterDisable, true);
  assert.equal(duringIme.mode, 'centered');
  assert.deepEqual(duringIme.sections, activeCentered.sections);
  assert.equal(duringIme.hero, null);
  assert.equal(duringIme.activeLayout, null);
  assert.equal(duringIme.featuredSection, null);
  // Third-party valid cards stay intact; disabled pack's office-extra is immediately removed
  assert.deepEqual(
    duringIme.sharedSections.map((s) => `${s.extensionId}:${s.sectionId}`),
    ['example.alpha:daily'],
  );

  // Once composition ends (isComposing=false): incoming default composition commits immediately
  const afterIme = reconcileComposingHomeComposition(duringIme, afterDisable, false);
  assert.equal(afterIme, afterDisable);
});

test('isDeclarativeEditableExtension allows v5/v6 command packs while excluding v7 layout/menu packs, legacy views, and corrupt entries', () => {
  assert.equal(
    isDeclarativeEditableExtension({ hasView: false, commandCount: 0, homeLayoutCount: 1 }),
    false,
  );
  assert.equal(
    isDeclarativeEditableExtension({ hasView: false, commandCount: 2, homeLayoutCount: 1 }),
    false,
  );
  assert.equal(
    isDeclarativeEditableExtension({ hasView: false, commandCount: 2, applicationMenuCount: 1 }),
    false,
  );
  assert.equal(
    isDeclarativeEditableExtension({ hasView: false, commandCount: 3, homeLayoutCount: 0 }),
    true,
  );
  assert.equal(isDeclarativeEditableExtension({ hasView: false, commandCount: 0 }), false);
  assert.equal(isDeclarativeEditableExtension({ hasView: true, commandCount: 0 }), false);
});

test('brand image data URL is projected only to layouts declaring hero.image and stripped immediately when pack is invalidated', () => {
  const brandDigest = 'e'.repeat(64);
  const brandDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const brandPack: SpaceExtensionUiCatalogEntryT = {
    installationId: 'eeee5555-5555-4555-8555-555555555555',
    extensionId: 'example.brand-pack',
    extensionName: '企业品牌',
    extensionVersion: '1.0.0',
    firstInstalledAt: 400,
    installedAt: 400,
    manifestSha256: brandDigest,
    brandImageDataUrl: brandDataUrl,
    commands: [],
    contributes: {
      composerQuickActions: [],
      composerMenus: [],
      commandPalette: [],
      homeLayouts: [
        {
          id: 'with-brand',
          title: '品牌居中首页',
          layout: 'centered',
          hero: {
            title: '欢迎来到企业空间',
            description: '离线品牌图',
            image: { path: 'assets/brand.png', sha256: brandDigest },
          },
          sections: ['hero', 'composer', 'sharedCards'],
        },
        {
          id: 'without-brand',
          title: '纯文字紧凑首页',
          layout: 'compact',
          hero: { title: '纯文字工作台' },
          sections: ['hero', 'composer', 'sharedCards'],
        },
      ],
    },
  };

  // projectHomeLayoutOptions attaches brandImageDataUrl ONLY to layouts declaring hero.image
  const options = projectHomeLayoutOptions([brandPack]);
  assert.equal(options.length, 2);
  assert.equal(options[0]?.brandImageDataUrl, brandDataUrl);
  assert.equal(options[1]?.brandImageDataUrl, undefined);

  // resolveHomeComposition attaches hero.imageDataUrl for with-brand and omits it for without-brand
  const withBrand = resolveHomeComposition({
    surface: 'partner',
    uiCatalog: [earlierV7, brandPack],
    preference: {
      installationId: brandPack.installationId,
      extensionId: brandPack.extensionId,
      layoutId: 'with-brand',
      manifestSha256: brandDigest,
    },
  });
  assert.equal(withBrand.hero?.imageDataUrl, brandDataUrl);
  assert.equal(withBrand.hero?.title, '欢迎来到企业空间');

  const withoutBrand = resolveHomeComposition({
    surface: 'partner',
    uiCatalog: [earlierV7, brandPack],
    preference: {
      installationId: brandPack.installationId,
      extensionId: brandPack.extensionId,
      layoutId: 'without-brand',
      manifestSha256: brandDigest,
    },
  });
  assert.equal(withoutBrand.hero?.imageDataUrl, undefined);
  assert.equal(withoutBrand.hero?.title, '纯文字工作台');

  // When corrupted brand pack drops from uiCatalog, fallback immediately removes brand image while preserving sibling cards
  const afterCorruption = resolveHomeComposition({
    surface: 'partner',
    uiCatalog: [earlierV7],
    preference: {
      installationId: brandPack.installationId,
      extensionId: brandPack.extensionId,
      layoutId: 'with-brand',
      manifestSha256: brandDigest,
    },
  });
  assert.equal(afterCorruption.mode, 'default');
  assert.equal(afterCorruption.fellBackToDefault, true);
  assert.equal(afterCorruption.hero, null);
  assert.deepEqual(
    afterCorruption.sharedSections.map((s) => s.extensionId),
    ['example.alpha'],
  );

  // Even mid-IME composition, invalidated brand hero & image are immediately stripped
  const duringIme = reconcileComposingHomeComposition(withBrand, afterCorruption, true);
  assert.equal(duringIme.hero, null);
  assert.equal(duringIme.activeLayout, null);
});

test('projectHomeSections and resolveHomeComposition enforce minimalMode > hiddenEntries > user order > declaration order, same-title isolation, and featured-section hiding', () => {
  const basePrefs = {
    surface: 'partner' as const,
    revision: 1,
    selectedHomeLayout: null,
    minimalMode: false,
    hiddenEntries: [] as Array<{
      placement: 'homeSections' | 'applicationMenus' | 'composerQuickActions' | 'composerMenus' | 'commandPalette';
      installationId: string;
      contributionKind: 'section' | 'card' | 'menuGroup' | 'menuItem';
      localId: string;
      commandId?: string;
    }>,
    sectionOrder: {
      homeSections: [] as Array<{ installationId: string; localId: string }>,
      applicationMenus: [] as Array<{ installationId: string; localId: string }>,
    },
    itemOrder: {
      homeSections: [] as Array<{ installationId: string; localId: string; commandId: string }>,
      applicationMenus: [] as Array<{ installationId: string; localId: string; commandId: string }>,
    },
  };

  // 1. User sectionOrder and itemOrder override pack declaration order; hiding takes precedence over ordering;
  //    hiding '客户跟进' from earlierV7 does NOT hide '客户跟进' from salesV7!
  const orderedPrefs = {
    ...basePrefs,
    hiddenEntries: [
      {
        placement: 'homeSections' as const,
        installationId: earlierV7.installationId,
        contributionKind: 'card' as const,
        localId: 'daily',
        commandId: 'follow-up',
      },
      // Hiding in applicationMenus MUST NOT hide in homeSections
      {
        placement: 'applicationMenus' as const,
        installationId: salesV7.installationId,
        contributionKind: 'menuItem' as const,
        localId: 'leads',
        commandId: 'follow-up',
      },
    ],
    sectionOrder: {
      homeSections: [
        { installationId: salesV7.installationId, localId: 'leads' },
        { installationId: earlierV7.installationId, localId: 'daily' },
      ],
      applicationMenus: [],
    },
    itemOrder: {
      homeSections: [
        { installationId: salesV7.installationId, localId: 'leads', commandId: 'partner-pitch' },
        { installationId: salesV7.installationId, localId: 'leads', commandId: 'follow-up' },
        // follow-up in earlierV7 is ordered first, but hidden -> hiding wins!
        { installationId: earlierV7.installationId, localId: 'daily', commandId: 'follow-up' },
        { installationId: earlierV7.installationId, localId: 'daily', commandId: 'summary' },
      ],
      applicationMenus: [],
    },
  };

  const projected = projectHomeSections([earlierV7, salesV7], 'partner', orderedPrefs);
  assert.deepEqual(
    projected.sections.map((s) => `${s.extensionId}:${s.sectionId}`),
    ['example.sales:leads', 'example.alpha:daily', 'example.sales:partner-only'],
  );
  // salesV7:leads cards reordered by itemOrder
  assert.deepEqual(
    projected.sections[0]?.cards.map((c) => c.commandId),
    ['partner-pitch', 'follow-up'],
  );
  // earlierV7:daily has follow-up hidden, only summary visible; salesV7 still has its own '客户跟进'
  assert.deepEqual(
    projected.sections[1]?.cards.map((c) => c.commandId),
    ['summary'],
  );
  assert.equal(projected.sections[0]?.cards[1]?.title, '客户跟进');
  assert.equal(projected.sections[0]?.cards[1]?.extensionName, '销售助手');

  // 2. Layout's featured section hidden by user -> resolveHomeComposition gracefully sets featuredSection=null
  //    and layout provider CANNOT force-pin hidden cards back!
  const partnerPref = {
    installationId: officeLayoutPack.installationId,
    extensionId: officeLayoutPack.extensionId,
    layoutId: 'office-centered',
    manifestSha256: layoutPackDigest,
  };
  const hiddenFeatured = resolveHomeComposition({
    surface: 'partner',
    uiCatalog: [earlierV7, officeLayoutPack],
    surfacePrefs: {
      ...basePrefs,
      selectedHomeLayout: partnerPref,
      hiddenEntries: [
        {
          placement: 'homeSections',
          installationId: officeLayoutPack.installationId,
          contributionKind: 'section',
          localId: 'office-featured',
        },
      ],
    },
  });
  assert.equal(hiddenFeatured.mode, 'centered');
  assert.equal(hiddenFeatured.featuredSection, null);
  assert.deepEqual(
    hiddenFeatured.sharedSections.map((s) => `${s.extensionId}:${s.sectionId}`),
    ['example.alpha:daily', 'example.office-home:office-extra'],
  );

  // Hiding the only card inside featured section also drops featuredSection cleanly
  const hiddenFeaturedCard = resolveHomeComposition({
    surface: 'partner',
    uiCatalog: [earlierV7, officeLayoutPack],
    surfacePrefs: {
      ...basePrefs,
      selectedHomeLayout: partnerPref,
      hiddenEntries: [
        {
          placement: 'homeSections',
          installationId: officeLayoutPack.installationId,
          contributionKind: 'card',
          localId: 'office-featured',
          commandId: 'weekly',
        },
      ],
    },
  });
  assert.equal(hiddenFeaturedCard.featuredSection, null);

  // 3. minimalMode: true overrides everything on that surface -> default mode, zero extension cards
  const minimalComp = resolveHomeComposition({
    surface: 'partner',
    uiCatalog: [earlierV7, officeLayoutPack],
    surfacePrefs: {
      ...basePrefs,
      selectedHomeLayout: partnerPref,
      minimalMode: true,
    },
  });
  assert.equal(minimalComp.mode, 'default');
  assert.equal(minimalComp.minimalMode, true);
  assert.equal(minimalComp.activeLayout, null);
  assert.equal(minimalComp.hero, null);
  assert.equal(minimalComp.featuredSection, null);
  assert.deepEqual(minimalComp.sharedSections, []);
  assert.equal(minimalComp.showBuiltIn, true);
});

test('isHomeSectionCardVisible checks active catalog, surface intersection, minimalMode, and hidden sections/cards', () => {
  const basePrefs = {
    surface: 'partner' as const,
    revision: 1,
    selectedHomeLayout: null,
    minimalMode: false,
    hiddenEntries: [],
    sectionOrder: { homeSections: [], applicationMenus: [] },
    itemOrder: { homeSections: [], applicationMenus: [] },
  };
  assert.equal(
    isHomeSectionCardVisible(
      [salesV7],
      salesV7.installationId,
      salesV7.installedAt,
      'leads',
      'partner-pitch',
      'partner',
      basePrefs,
    ),
    true,
  );
  // Surface mismatch rejected
  assert.equal(
    isHomeSectionCardVisible(
      [salesV7],
      salesV7.installationId,
      salesV7.installedAt,
      'leads',
      'partner-pitch',
      'code',
      basePrefs,
    ),
    false,
  );
  // Stale installedAt rejected
  assert.equal(
    isHomeSectionCardVisible(
      [salesV7],
      salesV7.installationId,
      salesV7.installedAt + 1,
      'leads',
      'partner-pitch',
      'partner',
      basePrefs,
    ),
    false,
  );
  // minimalMode rejected
  assert.equal(
    isHomeSectionCardVisible(
      [salesV7],
      salesV7.installationId,
      salesV7.installedAt,
      'leads',
      'partner-pitch',
      'partner',
      { ...basePrefs, minimalMode: true },
    ),
    false,
  );
  // Hidden card rejected
  assert.equal(
    isHomeSectionCardVisible(
      [salesV7],
      salesV7.installationId,
      salesV7.installedAt,
      'leads',
      'partner-pitch',
      'partner',
      {
        ...basePrefs,
        hiddenEntries: [
          {
            placement: 'homeSections',
            installationId: salesV7.installationId,
            contributionKind: 'card',
            localId: 'leads',
            commandId: 'partner-pitch',
          },
        ],
      },
    ),
    false,
  );
  // Hidden section rejected
  assert.equal(
    isHomeSectionCardVisible(
      [salesV7],
      salesV7.installationId,
      salesV7.installedAt,
      'leads',
      'partner-pitch',
      'partner',
      {
        ...basePrefs,
        hiddenEntries: [
          {
            placement: 'homeSections',
            installationId: salesV7.installationId,
            contributionKind: 'section',
            localId: 'leads',
          },
        ],
      },
    ),
    false,
  );
});
