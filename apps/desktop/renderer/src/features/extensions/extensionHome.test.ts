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
  isNewConversationHomeState,
  projectHomeSections,
  sliceVisibleHomeSections,
} from './extensionHome.js';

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
