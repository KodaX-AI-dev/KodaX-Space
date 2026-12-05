import assert from 'node:assert/strict';
import test, { afterEach, beforeEach, mock } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type {
  ProviderInfo,
  WikiLogContentT,
  WikiPageContentT,
  WikiPageEntryT,
  WikiProjectMountT,
  WikiSummaryT,
} from '@kodax-space/space-ipc-schema';
import { I18nProvider } from '../../i18n/I18nProvider.js';
import { messages } from '../../i18n/messages.js';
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
import { WikiReaderView } from './WikiReaderView.js';
import { WikiPanel } from './WikiPanel.js';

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
  assert.match(html, /No knowledge bases yet/);
});

test('WikiPanel renders wiki cards with template, mount readOnly toggle, provider policy, and missing warning', () => {
  const html = renderToStaticMarkup(
    <I18nProvider>
      <WikiPanel
        initialWikis={sampleWikis}
        initialMounts={sampleMounts}
        projectRootOverride="/workspace/repo"
        providersOverride={sampleProviders}
      />
    </I18nProvider>,
  );

  assert.match(html, /Research Notes/);
  assert.match(html, /Deal Dossier/);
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
