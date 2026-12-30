import assert from 'node:assert/strict';
import test, { afterEach, beforeEach, mock } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type {
  ProviderInfo,
  WikiDeterministicLintResultT,
  WikiIngestEstimateT,
  WikiLintFixResultT,
  WikiLogContentT,
  WikiMaintenanceProgressT,
  WikiMountEvaluationT,
  WikiPageContentT,
  WikiPageEntryT,
  WikiProjectMountT,
  WikiSemanticLintResultT,
  WikiSnapshotMetaT,
  WikiSourceUpdateItemT,
  WikiSummaryT,
} from '@kodax-space/space-ipc-schema';
import { I18nProvider } from '../../i18n/I18nProvider.js';
import { messages } from '../../i18n/messages.js';
import { AssistantBubble } from '../session/messages/bubbles.js';
import {
  buildProviderOptions,
  resolveAllowedProvidersPatch,
  setProjectMountReadOnly,
  toggleProjectMount,
} from './wikiPanelModel.js';
import {
  canGoBack,
  canGoForward,
  createWikiHistory,
  groupWikiPages,
  pickDefaultWikiPage,
  pushWikiHistory,
  stepWikiHistoryBack,
  stepWikiHistoryForward,
} from './wikiReaderModel.js';
import { selectWritableWikis } from './wikiMountsStore.js';
import { SaveToWikiButton } from './SaveToWikiButton.js';
import { WikiIngestModal } from './WikiIngestModal.js';
import {
  WikiLintView,
  buildDeterministicFixItem,
  buildSemanticFixItem,
  isDeterministicIssueFixable,
  isNavigableWikiPagePath,
} from './WikiLintView.js';
import { WikiReaderView } from './WikiReaderView.js';
import { WikiPanel, undoRecordedWikiChange } from './WikiPanel.js';

beforeEach(() => mock.getter(globalThis, 'navigator', () => ({ languages: ['en-US'] })));
afterEach(() => mock.restoreAll());

const sampleWikis: readonly WikiSummaryT[] = [
  {
    id: 'research-notes',
    rootDir: '/Users/demo/.kodax/wikis/research-notes',
    scope: 'user',
    name: 'Research Notes',
    description: 'Literature reviews and benchmarks',
    template: 'research',
    exists: true,
    policyMissing: false,
    reservedNameWarnings: [],
    registeredAt: '2026-12-06T00:00:00.000Z',
  },
  {
    id: 'deal-dossier',
    rootDir: '/workspace/repo/.agent/wiki',
    scope: 'project',
    projectRoot: '/workspace/repo',
    name: 'Deal Dossier',
    description: 'Due diligence files',
    template: 'dossier',
    allowedProviders: ['anthropic'],
    exists: false,
    policyMissing: false,
    reservedNameWarnings: [
      {
        relPath: 'wiki/.env',
        absolutePath: '/workspace/repo/.agent/wiki/wiki/.env',
        message: 'Protected name inside KODAX_HOME',
      },
    ],
    registeredAt: '2026-12-06T00:01:00.000Z',
  },
];

const sampleMounts: readonly WikiProjectMountT[] = [{ wikiId: 'research-notes', readOnly: true }];

const sampleProviders: readonly ProviderInfo[] = [
  {
    id: 'anthropic',
    displayName: 'Anthropic',
    apiKeyEnv: 'ANTHROPIC_API_KEY',
    protocol: 'anthropic',
    defaultModel: 'claude-sonnet-4-5',
    configured: true,
    configuredSource: 'keychain',
    isCustom: false,
    isDefault: true,
  },
  {
    id: 'openai',
    displayName: 'OpenAI',
    apiKeyEnv: 'OPENAI_API_KEY',
    protocol: 'openai',
    defaultModel: 'gpt-5',
    configured: false,
    configuredSource: 'none',
    isCustom: false,
    isDefault: false,
  },
];

test('en-US and zh-CN i18n message catalogs have exact key parity including wiki keys', () => {
  const enKeys = Object.keys(messages['en-US']).sort();
  const zhKeys = Object.keys(messages['zh-CN']).sort();
  assert.deepEqual(enKeys, zhKeys);
  assert.ok(enKeys.includes('popout.title.wiki'));
  assert.ok(enKeys.includes('wiki.title'));
  assert.ok(enKeys.includes('wiki.unregisterConfirmBody'));
  assert.ok(enKeys.includes('wiki.browsePages'));
  assert.ok(enKeys.includes('wiki.tabLog'));
  assert.ok(enKeys.includes('wiki.redlinkNotice'));
  assert.ok(enKeys.includes('wiki.unresolvedLinkToast'));
  assert.ok(enKeys.includes('wiki.tabChanges'));
  assert.ok(enKeys.includes('wiki.undoButton'));
  assert.ok(enKeys.includes('wiki.saveToKb'));
  assert.ok(enKeys.includes('wiki.mountStatusProviderBlocked'));
  assert.ok(enKeys.includes('wiki.mountStatusDegradedReadOnly'));
  assert.ok(enKeys.includes('wiki.ingest.addSources'));
  assert.ok(enKeys.includes('wiki.ingest.modalTitle'));
  assert.ok(enKeys.includes('wiki.ingest.organizeCheckbox'));
  assert.ok(enKeys.includes('wiki.sourceUpdates.banner'));
  assert.ok(enKeys.includes('wiki.sourceUpdates.reingestAction'));
  assert.ok(enKeys.includes('wiki.tabLint'));
  assert.ok(enKeys.includes('wiki.lint.button'));
  assert.ok(enKeys.includes('wiki.lint.nudgeBadge'));
  assert.ok(enKeys.includes('wiki.lint.runSemantic'));
  assert.ok(enKeys.includes('wiki.lint.fixSelected'));
  assert.ok(enKeys.includes('wiki.lint.viewChanges'));
});

test('wikiPanelModel toggles mounts, switches readOnly, and normalizes provider allowlists', () => {
  const initial: readonly WikiProjectMountT[] = [{ wikiId: 'a', readOnly: false }];

  const mounted = toggleProjectMount(initial, 'b');
  assert.deepEqual(mounted, [
    { wikiId: 'a', readOnly: false },
    { wikiId: 'b', readOnly: false },
  ]);

  const toggledReadOnly = setProjectMountReadOnly(mounted, 'b', true);
  assert.deepEqual(toggledReadOnly, [
    { wikiId: 'a', readOnly: false },
    { wikiId: 'b', readOnly: true },
  ]);

  const unmounted = toggleProjectMount(toggledReadOnly, 'a');
  assert.deepEqual(unmounted, [{ wikiId: 'b', readOnly: true }]);

  const options = buildProviderOptions(sampleProviders, ['anthropic', 'custom-private']);
  assert.deepEqual(
    options.map((opt) => opt.id),
    ['anthropic', 'openai', 'custom-private'],
  );

  assert.equal(resolveAllowedProvidersPatch(false, ['anthropic']), null);
  assert.equal(resolveAllowedProvidersPatch(true, []), null);
  assert.deepEqual(resolveAllowedProvidersPatch(true, ['anthropic', 'openai', 'anthropic']), [
    'anthropic',
    'openai',
  ]);
});

test('WikiPanel renders empty state with create and register-folder actions', () => {
  const html = renderToStaticMarkup(
    <I18nProvider>
      <WikiPanel initialWikis={[]} initialMounts={[]} projectRootOverride="/workspace/repo" />
    </I18nProvider>,
  );

  assert.match(html, /data-testid="wiki-panel"/);
  assert.match(html, /data-testid="wiki-create-open"/);
  assert.match(html, /data-testid="wiki-register-external"/);
  assert.match(html, /data-testid="wiki-empty-launcher"/);
  assert.match(html, /LLM Wiki/);
  assert.match(html, /data-testid="wiki-template-card-general"/);
  assert.match(html, /data-testid="wiki-template-card-project"/);
  assert.match(html, /data-testid="wiki-template-card-research"/);
  assert.match(html, /data-testid="wiki-template-card-dossier"/);
  assert.match(html, /No knowledge bases yet/);
});

test('WikiPanel renders wiki cards with template, mount readOnly toggle, provider policy, and missing warning', () => {
  const html = renderToStaticMarkup(
    <I18nProvider>
      <WikiPanel
        initialWikis={sampleWikis}
        initialMounts={sampleMounts}
        projectRootOverride="/workspace/repo"
        projectsOverride={[
          { path: '/workspace/repo', name: 'repo', addedAt: 1, lastUsedAt: 2 },
          { path: '/workspace/kbot', name: 'KBot', addedAt: 1, lastUsedAt: 1 },
        ]}
        providersOverride={sampleProviders}
      />
    </I18nProvider>,
  );

  assert.match(html, /Research Notes/);
  assert.match(html, /Deal Dossier/);
  assert.match(html, /data-testid="wiki-project-selector"/);
  assert.match(html, /KBot/);
  assert.match(html, /Mount to &quot;repo&quot;/);
  assert.match(html, /data-testid="wiki-mount-toggle-research-notes"/);
  assert.match(html, /data-testid="wiki-readonly-research-notes"/);
  assert.match(html, /data-testid="wiki-writable-research-notes"/);
  assert.match(html, /data-testid="wiki-open-folder-research-notes"/);
  assert.match(html, /data-testid="wiki-browse-research-notes"/);
  assert.match(html, /data-testid="wiki-unregister-research-notes"/);
  assert.match(html, /data-testid="wiki-missing-warning-deal-dossier"/);
  assert.match(html, /All providers/);
  assert.match(html, /Anthropic/);
});

test('wikiReaderModel manages back/forward history stack, grouping, filtering, and default page selection', () => {
  const empty = createWikiHistory();
  assert.equal(canGoBack(empty), false);
  assert.equal(canGoForward(empty), false);

  const s1 = pushWikiHistory(empty, { wikiId: 'w1', relPath: 'index.md' });
  const s1Dup = pushWikiHistory(s1, { wikiId: 'w1', relPath: 'index.md' });
  assert.equal(s1Dup.entries.length, 1);

  const s2 = pushWikiHistory(s1, { wikiId: 'w1', relPath: 'wiki/Architecture.md' });
  const s3 = pushWikiHistory(s2, {
    wikiId: 'w2',
    relPath: 'Notes/Caching.md',
    heading: 'TTL',
  });
  assert.equal(canGoBack(s3), true);
  assert.equal(canGoForward(s3), false);

  const back1 = stepWikiHistoryBack(s3);
  assert.equal(back1.entries[back1.index]?.relPath, 'wiki/Architecture.md');
  assert.equal(canGoForward(back1), true);

  const forward1 = stepWikiHistoryForward(back1);
  assert.equal(forward1.entries[forward1.index]?.relPath, 'Notes/Caching.md');
  assert.equal(forward1.entries[forward1.index]?.heading, 'TTL');

  // Pushing after stepping back truncates forward branch
  const branched = pushWikiHistory(back1, { wikiId: 'w1', relPath: 'wiki/Decisions.md' });
  assert.equal(branched.entries.length, 3);
  assert.equal(canGoForward(branched), false);
  assert.equal(branched.entries[branched.index]?.relPath, 'wiki/Decisions.md');

  const pages: readonly WikiPageEntryT[] = [
    {
      relPath: 'schema.md',
      title: 'Schema',
      sizeBytes: 100,
      updatedAt: '2026-12-06T00:00:00.000Z',
      group: 'root',
    },
    {
      relPath: 'index.md',
      title: 'Index',
      sizeBytes: 200,
      updatedAt: '2026-12-06T00:00:00.000Z',
      group: 'root',
    },
    {
      relPath: 'wiki/架构设计.md',
      title: '系统架构',
      sizeBytes: 400,
      updatedAt: '2026-12-06T00:00:00.000Z',
      group: 'wiki',
    },
  ];
  assert.equal(pickDefaultWikiPage(pages)?.relPath, 'index.md');
  assert.equal(pickDefaultWikiPage([]), null);

  const groupedAll = groupWikiPages(pages, '');
  assert.deepEqual(
    groupedAll.map((g) => g.group),
    ['root', 'wiki'],
  );

  const filtered = groupWikiPages(pages, '架构');
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0]?.pages[0]?.relPath, 'wiki/架构设计.md');
});

test('WikiReaderView renders out-of-project page Markdown, wikilinks, redlink notice, and log.md tab', () => {
  const pages: readonly WikiPageEntryT[] = [
    {
      relPath: 'index.md',
      title: 'Research Index',
      sizeBytes: 120,
      updatedAt: '2026-12-06T00:00:00.000Z',
      group: 'root',
    },
    {
      relPath: 'wiki/LLM Wiki.md',
      title: 'LLM Wiki Pattern',
      sizeBytes: 340,
      updatedAt: '2026-12-06T00:05:00.000Z',
      group: 'wiki',
    },
  ];
  const activePage: WikiPageContentT = {
    wikiId: 'research-notes',
    relPath: 'wiki/LLM Wiki.md',
    title: 'LLM Wiki Pattern',
    content: '# LLM Wiki Pattern\n\nSee [[index|Index Page]] and `[[CodeLiteral]]`.',
    sizeBytes: 340,
    updatedAt: '2026-12-06T00:05:00.000Z',
  };
  const log: WikiLogContentT = {
    wikiId: 'research-notes',
    exists: true,
    content: '# Log\n\n## [2026-12-06 00:05:00] ingest | Added paper\n- Changes: +12 / -0',
    totalBytes: 80,
    truncated: true,
    entryCount: 1,
    updatedAt: '2026-12-06T00:05:00.000Z',
  };

  const pageHtml = renderToStaticMarkup(
    <I18nProvider>
      <WikiReaderView
        wikis={sampleWikis}
        activeWikiId="research-notes"
        projectRoot="/workspace/repo"
        onBackToLibrary={() => undefined}
        initialPages={pages}
        initialPage={activePage}
        initialHeading="Overview"
        initialRedlink="Missing Concept"
      />
    </I18nProvider>,
  );

  assert.match(pageHtml, /data-testid="wiki-reader"/);
  assert.match(pageHtml, /data-testid="wiki-tab-pages"/);
  assert.match(pageHtml, /data-testid="wiki-tab-log"/);
  assert.match(pageHtml, /data-testid="wiki-history-back"/);
  assert.match(pageHtml, /data-testid="wiki-history-forward"/);
  assert.match(pageHtml, /data-testid="wiki-redlink-notice"/);
  assert.match(pageHtml, /Missing Concept/);
  assert.match(pageHtml, /wiki\/LLM Wiki\.md/);
  assert.match(pageHtml, /data-wikilink-target="index"[^>]*>Index Page<\/a>/);
  assert.doesNotMatch(pageHtml, /data-wikilink-target="CodeLiteral"/);
  assert.match(pageHtml, /#Overview/);

  const logHtml = renderToStaticMarkup(
    <I18nProvider>
      <WikiReaderView
        wikis={sampleWikis}
        activeWikiId="research-notes"
        projectRoot="/workspace/repo"
        onBackToLibrary={() => undefined}
        initialTab="log"
        initialLog={log}
      />
    </I18nProvider>,
  );

  assert.match(logHtml, /data-testid="wiki-log-view"/);
  assert.match(logHtml, /Added paper/);
  assert.match(logHtml, /data-testid="wiki-log-truncated"/);
});

test('WikiPanel renders provider-blocked and degraded-to-read-only badges and Changes button', () => {
  const mountedBoth: readonly WikiProjectMountT[] = [
    { wikiId: 'research-notes', readOnly: false },
    { wikiId: 'deal-dossier', readOnly: false },
  ];
  const evaluations: readonly WikiMountEvaluationT[] = [
    {
      wikiId: 'research-notes',
      requestedReadOnly: false,
      effectiveReadOnly: true,
      active: true,
      status: 'degraded_read_only',
      reason: 'Writable limit 16 reached',
    },
    {
      wikiId: 'deal-dossier',
      requestedReadOnly: false,
      effectiveReadOnly: true,
      active: false,
      status: 'provider_disallowed',
      reason: 'Provider openai is not permitted',
    },
  ];
  const html = renderToStaticMarkup(
    <I18nProvider>
      <WikiPanel
        initialWikis={sampleWikis}
        initialMounts={mountedBoth}
        initialEvaluations={evaluations}
        projectRootOverride="/workspace/repo"
        providersOverride={sampleProviders}
        activeProviderOverride="openai"
      />
    </I18nProvider>,
  );

  assert.match(html, /data-testid="wiki-changes-research-notes"/);
  assert.match(html, /data-testid="wiki-degraded-readonly-research-notes"/);
  assert.match(html, /data-testid="wiki-provider-blocked-deal-dossier"/);
  assert.match(html, /openai/);
});

test('WikiReaderView Changes tab renders snapshot diffs, raw/schema warning badges, and Undo buttons', () => {
  const snapshots: readonly WikiSnapshotMetaT[] = [
    {
      version: 1,
      snapshotId: 'snap-active-1',
      kind: 'save',
      summary: 'Save benchmark insights',
      createdAt: '2026-12-06T01:00:00.000Z',
      changes: [
        { relPath: 'wiki/Latency.md', status: 'modified', addedLines: 14, removedLines: 3 },
        { relPath: 'raw/bench.csv', status: 'added', addedLines: 20, removedLines: 0 },
      ],
      rawModified: true,
      schemaModified: true,
      autoRegisteredRaw: ['raw/bench.csv'],
      usage: { inputTokens: 400, outputTokens: 120, totalTokens: 520 },
      hasBaselineManifest: true,
    },
    {
      version: 1,
      snapshotId: 'snap-reverted-2',
      kind: 'ingest',
      summary: 'Old ingest',
      createdAt: '2026-12-05T20:00:00.000Z',
      changes: [{ relPath: 'wiki/Old.md', status: 'added', addedLines: 5, removedLines: 0 }],
      rawModified: false,
      schemaModified: false,
      autoRegisteredRaw: [],
      hasBaselineManifest: false,
      undoneAt: '2026-12-05T21:00:00.000Z',
    },
  ];

  const html = renderToStaticMarkup(
    <I18nProvider>
      <WikiReaderView
        wikis={sampleWikis}
        activeWikiId="research-notes"
        projectRoot="/workspace/repo"
        onBackToLibrary={() => undefined}
        initialTab="changes"
        initialSnapshots={snapshots}
      />
    </I18nProvider>,
  );

  assert.match(html, /data-testid="wiki-tab-changes"/);
  assert.match(html, /data-testid="wiki-changes-view"/);
  assert.match(html, /data-testid="wiki-snapshot-snap-active-1"/);
  assert.match(html, /data-testid="wiki-snapshot-raw-warning-snap-active-1"/);
  assert.match(html, /data-testid="wiki-snapshot-schema-warning-snap-active-1"/);
  assert.match(html, /data-testid="wiki-undo-snap-active-1"/);
  assert.match(html, /\+14/);
  assert.match(html, /-3/);
  assert.match(html, /wiki\/Latency\.md/);
  assert.match(html, /520 tokens/);
  assert.match(html, /data-testid="wiki-snapshot-undone-snap-reverted-2"/);
});

test('selectWritableWikis and SaveToWikiButton handle 0, 1, and multiple writable wikis and AssistantBubble footer renders Save to KB', () => {
  const wikis: readonly WikiSummaryT[] = [
    sampleWikis[0]!,
    { ...sampleWikis[1]!, exists: true },
  ];
  const mounts: readonly WikiProjectMountT[] = [
    { wikiId: 'research-notes', readOnly: false },
    { wikiId: 'deal-dossier', readOnly: false },
  ];
  const evaluations: readonly WikiMountEvaluationT[] = [
    {
      wikiId: 'research-notes',
      requestedReadOnly: false,
      effectiveReadOnly: false,
      active: true,
      status: 'writable',
    },
    {
      wikiId: 'deal-dossier',
      requestedReadOnly: false,
      effectiveReadOnly: true,
      active: false,
      status: 'provider_disallowed',
    },
  ];

  const filtered = selectWritableWikis(wikis, mounts, evaluations);
  assert.deepEqual(
    filtered.map((item) => item.id),
    ['research-notes'],
  );

  const disabledHtml = renderToStaticMarkup(
    <I18nProvider>
      <SaveToWikiButton
        text="Answer body"
        className="btn"
        sessionIdOverride="sess-1"
        writableWikisOverride={[]}
      />
    </I18nProvider>,
  );
  assert.match(disabledHtml, /data-testid="message-save-to-wiki"[^>]*disabled=""/);

  const singleHtml = renderToStaticMarkup(
    <I18nProvider>
      <SaveToWikiButton
        text="Answer body"
        className="btn"
        sessionIdOverride="sess-1"
        writableWikisOverride={[{ id: 'research-notes', name: 'Research Notes', description: 'Notes' }]}
      />
    </I18nProvider>,
  );
  assert.match(singleHtml, /data-testid="message-save-to-wiki"/);
  assert.doesNotMatch(singleHtml, /disabled=""/);

  const multiHtml = renderToStaticMarkup(
    <I18nProvider>
      <SaveToWikiButton
        text="Answer body"
        className="btn"
        sessionIdOverride="sess-1"
        writableWikisOverride={[
          { id: 'research-notes', name: 'Research Notes', description: 'Notes' },
          { id: 'deal-dossier', name: 'Deal Dossier', description: 'Deals' },
        ]}
        initialMenuOpen
      />
    </I18nProvider>,
  );
  assert.match(multiHtml, /data-testid="message-save-to-wiki-menu"/);
  assert.match(multiHtml, /data-testid="message-save-to-wiki-option-research-notes"/);
  assert.match(multiHtml, /data-testid="message-save-to-wiki-option-deal-dossier"/);

  const bubbleHtml = renderToStaticMarkup(
    <I18nProvider>
      <AssistantBubble text="Verified latency result." completed messageId="msg-1" />
    </I18nProvider>,
  );
  assert.match(bubbleHtml, /data-testid="message-save-to-wiki"/);
});

test('WikiIngestModal renders file list, binary extraction badges, token estimate, and checked-by-default Organize checkbox for >=3 files', () => {
  const estimate: WikiIngestEstimateT = {
    wikiId: 'research-notes',
    wikiName: 'Research Notes',
    files: [
      {
        filePath: '/docs/paper.pdf',
        fileName: 'paper.pdf',
        bytes: 48_000,
        needsBinaryExtraction: true,
        binaryFormat: 'PDF',
        needsChunking: true,
        estimatedInputTokens: 12_000,
        estimatedOutputTokens: 2_500,
        estimatedTotalTokens: 14_500,
      },
      {
        filePath: '/docs/notes.md',
        fileName: 'notes.md',
        bytes: 4_200,
        needsBinaryExtraction: false,
        needsChunking: false,
        estimatedInputTokens: 3_000,
        estimatedOutputTokens: 900,
        estimatedTotalTokens: 3_900,
      },
      {
        filePath: '/docs/.env',
        fileName: '.env',
        bytes: 120,
        needsBinaryExtraction: false,
        needsChunking: false,
        estimatedInputTokens: 1_500,
        estimatedOutputTokens: 500,
        estimatedTotalTokens: 2_000,
        reservedNameWarning: 'Protected ADR-091 filename',
      },
    ],
    totalBytes: 52_320,
    ingestEstimatedInputTokens: 16_500,
    ingestEstimatedOutputTokens: 3_900,
    ingestEstimatedTotalTokens: 20_400,
    organizeRecommended: true,
    organizeEstimatedInputTokens: 6_600,
    organizeEstimatedOutputTokens: 1_800,
    organizeEstimatedTotalTokens: 8_400,
    totalEstimatedTokens: 28_800,
    reservedNameWarnings: [
      {
        relPath: 'raw/.env',
        absolutePath: '/Users/demo/.kodax/wikis/research-notes/raw/.env',
        message: 'Protected ADR-091 filename',
      },
    ],
  };

  const html = renderToStaticMarkup(
    <I18nProvider>
      <WikiIngestModal
        estimate={estimate}
        runOrganize={true}
        reingestAsNewVersion={true}
        submitting={false}
        onToggleOrganize={() => undefined}
        onConfirm={() => undefined}
        onCancel={() => undefined}
      />
    </I18nProvider>,
  );

  assert.match(html, /data-testid="wiki-ingest-modal"/);
  assert.match(html, /paper\.pdf/);
  assert.match(html, /PDF/);
  assert.match(html, /data-testid="wiki-ingest-organize-checkbox"[^>]*checked=""/);
  assert.match(html, /28,800|28800/);
  assert.match(html, /data-testid="wiki-ingest-reingest-note"/);
  assert.match(html, /data-testid="wiki-ingest-confirm"/);
});

test('WikiIngestModal marks unchanged duplicate sources as skipped and disables confirm when all files are unchanged', () => {
  const estimate: WikiIngestEstimateT = {
    wikiId: 'research-notes',
    wikiName: 'Research Notes',
    files: [
      {
        filePath: '/docs/budget.csv',
        fileName: 'budget.csv',
        bytes: 1_200,
        needsBinaryExtraction: false,
        needsChunking: false,
        estimatedInputTokens: 0,
        estimatedOutputTokens: 0,
        estimatedTotalTokens: 0,
        unchanged: true,
        existingRawRelPath: 'raw/budget.csv',
      },
    ],
    totalBytes: 1_200,
    ingestEstimatedInputTokens: 0,
    ingestEstimatedOutputTokens: 0,
    ingestEstimatedTotalTokens: 0,
    organizeRecommended: false,
    organizeEstimatedInputTokens: 3_000,
    organizeEstimatedOutputTokens: 1_500,
    organizeEstimatedTotalTokens: 4_500,
    totalEstimatedTokens: 0,
    reservedNameWarnings: [],
  };

  const html = renderToStaticMarkup(
    <I18nProvider>
      <WikiIngestModal
        estimate={estimate}
        runOrganize={false}
        reingestAsNewVersion={false}
        submitting={false}
        onToggleOrganize={() => undefined}
        onConfirm={() => undefined}
        onCancel={() => undefined}
      />
    </I18nProvider>,
  );

  assert.match(html, /data-testid="wiki-ingest-unchanged-badge"/);
  assert.match(html, /data-testid="wiki-ingest-all-unchanged"/);
  assert.match(html, /raw\/budget\.csv/);
  assert.match(html, /data-testid="wiki-ingest-confirm"[^>]*disabled=""/);
});

test('WikiPanel renders Add Sources button, source update banner, live ingest progress, and completion summary with Changes link', () => {
  const sourceUpdates: Record<string, readonly WikiSourceUpdateItemT[]> = {
    'research-notes': [
      {
        relPath: 'raw/spec.pdf',
        fileName: 'spec.pdf',
        origin: '/docs/spec.pdf',
        currentOriginSha256: 'hash-v2',
        bytes: 12_000,
        mtimeMs: 1_700_000_000_000,
      },
    ],
  };
  const runningProgress: WikiMaintenanceProgressT = {
    jobId: 'job-run-1',
    wikiId: 'research-notes',
    wikiName: 'Research Notes',
    kind: 'ingest',
    phase: 'ingesting',
    currentIndex: 1,
    totalFiles: 3,
    currentFileName: 'paper.pdf',
    currentRawRelPath: 'raw/paper.pdf',
    completedFiles: 1,
    failedFiles: 0,
    pagesChanged: 2,
    totalAddedLines: 25,
    totalRemovedLines: 3,
    snapshotIds: ['snap-1'],
  };

  const runningHtml = renderToStaticMarkup(
    <I18nProvider>
      <WikiPanel
        initialWikis={sampleWikis}
        initialMounts={sampleMounts}
        projectRootOverride="/workspace/repo"
        providersOverride={sampleProviders}
        initialSourceUpdatesByWikiId={sourceUpdates}
        initialMaintenanceProgress={runningProgress}
      />
    </I18nProvider>,
  );

  assert.match(runningHtml, /data-testid="wiki-add-sources-research-notes"/);
  assert.match(runningHtml, /data-testid="wiki-source-updates-research-notes"/);
  assert.match(runningHtml, /data-testid="wiki-reingest-updates-research-notes"/);
  assert.match(runningHtml, /data-testid="wiki-ingest-progress"/);
  assert.match(runningHtml, /data-testid="wiki-ingest-cancel"/);
  assert.match(runningHtml, /paper\.pdf/);

  const doneProgress: WikiMaintenanceProgressT = {
    ...runningProgress,
    phase: 'done',
    currentIndex: 3,
    completedFiles: 3,
    pagesChanged: 4,
    totalAddedLines: 88,
    totalRemovedLines: 12,
    snapshotIds: ['snap-1', 'snap-2', 'snap-3'],
    usage: { inputTokens: 1200, outputTokens: 400, totalTokens: 1600 },
  };
  const doneHtml = renderToStaticMarkup(
    <I18nProvider>
      <WikiPanel
        initialWikis={sampleWikis}
        initialMounts={sampleMounts}
        projectRootOverride="/workspace/repo"
        providersOverride={sampleProviders}
        initialMaintenanceProgress={doneProgress}
      />
    </I18nProvider>,
  );

  assert.match(doneHtml, /data-testid="wiki-ingest-summary"/);
  assert.match(doneHtml, /data-testid="wiki-ingest-open-changes"/);
  assert.match(doneHtml, /\+88/);
  assert.match(doneHtml, /-12/);
  assert.match(doneHtml, /1,600|1600/);

  const readerHtml = renderToStaticMarkup(
    <I18nProvider>
      <WikiReaderView
        wikis={sampleWikis}
        activeWikiId="research-notes"
        projectRoot="/workspace/repo"
        onBackToLibrary={() => undefined}
        onAddSources={() => undefined}
      />
    </I18nProvider>,
  );
  assert.match(readerHtml, /data-testid="wiki-reader-add-sources"/);
});

test('WikiPanel and WikiReaderView render Health Check button/tab and subtle nudge badge when lintNudgeRecommended is true', () => {
  const nudgedWikis: readonly WikiSummaryT[] = [
    {
      ...sampleWikis[0]!,
      ingestsSinceLastLint: 5,
      lintNudgeRecommended: true,
    },
    sampleWikis[1]!,
  ];

  const panelHtml = renderToStaticMarkup(
    <I18nProvider>
      <WikiPanel
        initialWikis={nudgedWikis}
        initialMounts={sampleMounts}
        projectRootOverride="/workspace/repo"
        providersOverride={sampleProviders}
      />
    </I18nProvider>,
  );

  assert.match(panelHtml, /data-testid="wiki-lint-research-notes"/);
  assert.match(panelHtml, /data-testid="wiki-lint-nudge-research-notes"/);
  assert.match(panelHtml, /Health check suggested/);

  const readerHtml = renderToStaticMarkup(
    <I18nProvider>
      <WikiReaderView
        wikis={nudgedWikis}
        activeWikiId="research-notes"
        projectRoot="/workspace/repo"
        onBackToLibrary={() => undefined}
      />
    </I18nProvider>,
  );

  assert.match(readerHtml, /data-testid="wiki-tab-lint"/);
  assert.match(readerHtml, /data-testid="wiki-reader-lint-nudge"/);
});

test('WikiLintView renders Layer 1 grouped issues (separating frontier_redlink), Layer 2 semantic findings, checkboxes, and fix summary', () => {
  const detReport: WikiDeterministicLintResultT = {
    wikiId: 'research-notes',
    pageCount: 6,
    indexEstimatedTokens: 450,
    ingestsSinceLastLint: 6,
    nudgeThreshold: 5,
    nudgeRecommended: true,
    issues: [
      {
        code: 'broken_link',
        severity: 'error',
        relPath: 'wiki/Architecture.md',
        target: 'Missing Page',
        message: 'Broken wikilink "[[Missing Page]]" in wiki/Architecture.md.',
      },
      {
        code: 'raw_integrity',
        severity: 'error',
        relPath: 'raw/spec.pdf',
        detail: 'raw_modified',
        message: 'Immutable raw source "raw/spec.pdf" SHA-256 mismatch.',
      },
      {
        code: 'orphan_page',
        severity: 'warning',
        relPath: 'wiki/Orphan.md',
        message: 'Page "wiki/Orphan.md" has no inbound links.',
      },
      {
        code: 'frontier_redlink',
        severity: 'info',
        relPath: 'wiki/open_questions.md',
        target: 'Future Roadmap',
        message: 'Unresolved frontier topic "[[Future Roadmap]]" tracked in wiki/open_questions.md.',
      },
    ],
  };

  const semanticResult: WikiSemanticLintResultT = {
    wikiId: 'research-notes',
    wikiName: 'Research Notes',
    status: 'completed',
    findings: [
      {
        id: 'sem-1',
        kind: 'contradiction',
        title: 'Conflicting timeout value',
        summary: 'API page says 30s while Spec says 60s.',
        pages: ['wiki/API.md', 'wiki/Spec.md'],
        suggestedFix: 'Reconcile timeout with raw/spec.pdf.',
      },
      {
        id: 'sem-2',
        kind: 'missing_crosslink',
        title: 'Link Auth to Session',
        summary: 'Auth discusses session rotation without linking [[Session]].',
        pages: ['wiki/Auth.md'],
        suggestedFix: 'Add [[Session]] reference.',
      },
    ],
    usage: { inputTokens: 300, outputTokens: 120, totalTokens: 420 },
  };

  const fixResult: WikiLintFixResultT = {
    wikiId: 'research-notes',
    wikiName: 'Research Notes',
    status: 'completed',
    fixedItemCount: 2,
    snapshotId: '20261206T000000000Z-00001-abc123',
    changes: [{ relPath: 'wiki/Architecture.md', status: 'modified', addedLines: 5, removedLines: 2 }],
    totalAddedLines: 5,
    totalRemovedLines: 2,
    rawModified: false,
    schemaModified: false,
    usage: { inputTokens: 200, outputTokens: 80, totalTokens: 280 },
  };

  // Pure helper assertions
  assert.equal(isDeterministicIssueFixable(detReport.issues[0]!), true);
  assert.equal(isDeterministicIssueFixable(detReport.issues[1]!), false, 'raw_integrity is not LLM-fixable');
  assert.equal(isNavigableWikiPagePath('wiki/Architecture.md'), true);
  assert.equal(isNavigableWikiPagePath('index.md'), true);
  assert.equal(isNavigableWikiPagePath('raw/spec.pdf'), false);

  const detFixItem = buildDeterministicFixItem(detReport.issues[0]!, 0);
  assert.equal(detFixItem.layer, 'deterministic');
  assert.equal(detFixItem.code, 'broken_link');
  assert.deepEqual(detFixItem.pages, ['wiki/Architecture.md']);

  const semFixItem = buildSemanticFixItem(semanticResult.findings[0]!);
  assert.equal(semFixItem.layer, 'semantic');
  assert.equal(semFixItem.code, 'contradiction');
  assert.deepEqual(semFixItem.pages, ['wiki/API.md', 'wiki/Spec.md']);

  const html = renderToStaticMarkup(
    <I18nProvider>
      <WikiLintView
        wikiId="research-notes"
        onOpenPage={() => undefined}
        onOpenChanges={() => undefined}
        initialDeterministic={detReport}
        initialSemantic={semanticResult}
        initialFixResult={fixResult}
        initialSelectedIds={[detFixItem.id, semFixItem.id]}
      />
    </I18nProvider>,
  );

  assert.match(html, /data-testid="wiki-lint-view"/);
  assert.match(html, /data-testid="wiki-lint-nudge-banner"/);
  assert.match(html, /data-testid="wiki-lint-errors"/);
  assert.match(html, /data-testid="wiki-lint-warnings"/);
  assert.match(html, /data-testid="wiki-lint-frontier"/);
  assert.match(html, /Future Roadmap/);
  assert.match(html, /data-testid="wiki-lint-run-semantic"/);
  assert.match(html, /Conflicting timeout value/);
  assert.match(html, /Link Auth to Session/);
  assert.match(html, /420/);
  assert.match(html, /data-testid="wiki-lint-fix-selected"/);
  assert.match(html, /data-testid="wiki-lint-fix-result"/);
  assert.match(html, /data-testid="wiki-lint-view-changes"/);
  assert.match(html, /\+5/);
  assert.match(html, /-2/);
  assert.match(html, /280/);
});

test('WikiPanel renders wiki.changes.recorded banner with summary, actual token usage, view changes, and undo action', async () => {
  const recordedEvent: import('@kodax-space/space-ipc-schema').WikiChangesRecordedT = {
    sessionId: 'sess-q8',
    runId: 'run-q8',
    changes: [
      {
        wikiId: 'research-notes',
        wikiName: 'Research Notes',
        changeId: '20261206T000000000Z-00001-abc123',
        operation: 'save',
        summary: 'Save assistant reply to Research Notes',
        filesChanged: 2,
        addedLines: 18,
        removedLines: 3,
        tokenUsage: { inputTokens: 310, outputTokens: 90, totalTokens: 400 },
        createdAt: '2026-12-06T00:00:00.000Z',
      },
    ],
  };

  const html = renderToStaticMarkup(
    <I18nProvider>
      <WikiPanel
        initialWikis={sampleWikis}
        initialMounts={sampleMounts}
        initialRecordedChanges={recordedEvent}
        projectRootOverride="/workspace/repo"
        providersOverride={sampleProviders}
      />
    </I18nProvider>,
  );

  assert.match(html, /data-testid="wiki-changes-recorded-banner"/);
  assert.match(html, /Save assistant reply to Research Notes/);
  assert.match(html, /2 file\(s\)/);
  assert.match(html, /\+18/);
  assert.match(html, /-3/);
  assert.match(html, /400 tokens \(310 in \/ 90 out\)/);
  assert.match(html, /data-testid="wiki-recorded-view-20261206T000000000Z-00001-abc123"/);
  assert.match(html, /data-testid="wiki-recorded-undo-20261206T000000000Z-00001-abc123"/);
  assert.match(html, /data-testid="wiki-recorded-dismiss"/);

  // Verify one-click undo helper invokes wiki.snapshot.undo with exact wikiId + snapshotId
  const undoCalls: Array<{ wikiId: string; snapshotId: string }> = [];
  const outcome = await undoRecordedWikiChange(recordedEvent.changes[0]!, {
    confirm: async () => true,
    invokeUndo: async (wikiId, snapshotId) => {
      undoCalls.push({ wikiId, snapshotId });
      return {
        ok: true,
        data: { restoredFiles: ['index.md'], deletedFiles: ['wiki/Saved.md'] },
      };
    },
  });
  assert.deepEqual(outcome, { status: 'undone', restored: 1, deleted: 1 });
  assert.deepEqual(undoCalls, [
    { wikiId: 'research-notes', snapshotId: '20261206T000000000Z-00001-abc123' },
  ]);
});
