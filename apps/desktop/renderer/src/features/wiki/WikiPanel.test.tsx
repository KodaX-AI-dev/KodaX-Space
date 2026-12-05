import assert from 'node:assert/strict';
import test, { afterEach, beforeEach, mock } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ProviderInfo, WikiProjectMountT, WikiSummaryT } from '@kodax-space/space-ipc-schema';
import { I18nProvider } from '../../i18n/I18nProvider.js';
import { messages } from '../../i18n/messages.js';
import {
  buildProviderOptions,
  resolveAllowedProvidersPatch,
  setProjectMountReadOnly,
  toggleProjectMount,
} from './wikiPanelModel.js';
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
  assert.match(html, /data-testid="wiki-unregister-research-notes"/);
  assert.match(html, /data-testid="wiki-missing-warning-deal-dossier"/);
  assert.match(html, /All providers/);
  assert.match(html, /Anthropic/);
});
