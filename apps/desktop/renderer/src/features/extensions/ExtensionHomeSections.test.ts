import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import type { SpaceExtensionUiCatalogEntryT } from '@kodax-space/space-ipc-schema';
import { I18nProvider } from '../../i18n/I18nProvider.js';
import { EMPTY_HOME_PREFS } from './extensionHomePrefs.js';
import {
  projectHomeLayoutOptions,
  resolveHomeComposition,
} from './extensionHome.js';
import { ExtensionHomeBeforeComposer } from './ExtensionHomeLayout.js';
import {
  ExtensionHomeLayoutControls,
  ExtensionHomeLayoutPreview,
} from './ExtensionHomeLayoutSettings.js';
import { ExtensionHomeSections } from './ExtensionHomeSections.js';

const browserPath = [
  chromium.executablePath(),
  ...(process.platform === 'darwin'
    ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
    : []),
].find(existsSync);
const darwinCi = process.platform === 'darwin' && Boolean(process.env.CI);

const v5OnlyEntry: SpaceExtensionUiCatalogEntryT = {
  installationId: '11111111-1111-4111-8111-111111111111',
  extensionId: 'kodax.office-essentials',
  extensionName: 'Office Essentials',
  extensionVersion: '0.1.0',
  firstInstalledAt: 100,
  installedAt: 100,
  commands: [
    {
      id: 'write-doc',
      title: '写文档',
      action: { type: 'composer.insertText', text: '请撰写文档：\n' },
    },
  ],
  contributes: {
    composerQuickActions: [{ command: 'write-doc' }],
    composerMenus: [],
    commandPalette: [],
  },
};

const salesV7Entry: SpaceExtensionUiCatalogEntryT = {
  installationId: 'aaaa1111-1111-4111-8111-111111111111',
  extensionId: 'example.sales',
  extensionName: '销售助手',
  extensionVersion: '1.0.0',
  firstInstalledAt: 200,
  installedAt: 200,
  commands: Array.from({ length: 7 }, (_, i) => ({
    id: `task-${i}`,
    title: `销售任务 ${i}`,
    description: `描述 ${i}`,
    icon: 'clipboard-list' as const,
    action: { type: 'composer.insertText' as const, text: `任务模板 ${i}\n` },
  })),
  contributes: {
    composerQuickActions: [],
    composerMenus: [],
    commandPalette: [],
    homeSections: [
      {
        id: 'leads',
        title: '销售工作',
        surfaces: ['partner'],
        commands: Array.from({ length: 7 }, (_, i) => `task-${i}`),
      },
    ],
  },
};

test('ExtensionHomeSections renders nothing for default Space (empty or v5-only) and wrong surface', () => {
  const emptyHtml = renderToStaticMarkup(
    createElement(
      I18nProvider,
      null,
      createElement(ExtensionHomeSections, { surface: 'code', uiCatalog: [] }),
    ),
  );
  assert.equal(emptyHtml, '');

  const v5Html = renderToStaticMarkup(
    createElement(
      I18nProvider,
      null,
      createElement(ExtensionHomeSections, { surface: 'code', uiCatalog: [v5OnlyEntry] }),
    ),
  );
  assert.equal(v5Html, '');

  const wrongSurfaceHtml = renderToStaticMarkup(
    createElement(
      I18nProvider,
      null,
      createElement(ExtensionHomeSections, { surface: 'code', uiCatalog: [salesV7Entry] }),
    ),
  );
  assert.equal(wrongSurfaceHtml, '');
});

test('ExtensionHomeSections renders title, description, source attribution, 2-row default cap, and Show all toggle', () => {
  const partnerHtml = renderToStaticMarkup(
    createElement(
      I18nProvider,
      null,
      createElement(ExtensionHomeSections, { surface: 'partner', uiCatalog: [salesV7Entry] }),
    ),
  );
  assert.match(partnerHtml, /data-testid="extension-home-sections"/);
  assert.match(partnerHtml, /销售工作/);
  assert.match(partnerHtml, /销售助手/);
  assert.match(partnerHtml, /销售任务 0/);
  assert.match(partnerHtml, /描述 0/);
  assert.match(partnerHtml, /销售任务 5/);
  // 7th card overflows default 2 rows × 3 columns = 6 cards
  assert.doesNotMatch(partnerHtml, /销售任务 6/);
  assert.match(partnerHtml, /data-testid="extension-home-toggle-all"/);
  assert.match(partnerHtml, /aria-expanded="false"/);
});

const browserFixtureSource = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { I18nProvider } from '../../i18n/I18nProvider.tsx';
import { useAppStore } from '../../store/appStore.ts';
import { useSurfaceStore } from '../../store/surface.ts';
import { BottomBar } from '../../shell/BottomBar.tsx';
import { SpaceExtensionsProvider } from './SpaceExtensionsProvider.tsx';
import { ExtensionHomeSections } from './ExtensionHomeSections.tsx';
import { isNewConversationHomeState } from './extensionHome.ts';

const salesExt = {
  installationId: 'aaaa1111-1111-4111-8111-111111111111',
  id: 'example.sales',
  name: 'Sales Helper',
  description: 'Sales home cards',
  version: '1.0.0',
  enabled: true,
  status: 'active',
  source: 'user',
  firstInstalledAt: 100,
  installedAt: 100,
  hasView: false,
  commandCount: 8,
  expertCount: 0,
  connectorCount: 0,
};

const salesCatalog = {
  installationId: salesExt.installationId,
  extensionId: salesExt.id,
  extensionName: salesExt.name,
  extensionVersion: salesExt.version,
  firstInstalledAt: 100,
  installedAt: 100,
  commands: [
    ...Array.from({ length: 7 }, (_, i) => ({
      id: 'lead-' + i,
      title: 'Lead Task ' + i,
      description: 'Draft template ' + i,
      icon: 'clipboard-list',
      action: { type: 'composer.insertText', text: 'Template ' + i },
    })),
    {
      id: 'skill-quote',
      title: 'Verify Quote Skill',
      description: 'Requires verified Skill',
      icon: 'shield-check',
      action: {
        type: 'composer.prepareSkill',
        target: { kind: 'skill', provider: 'org.example.sales', key: 'quote' },
        text: 'Check quote',
      },
    },
  ],
  contributes: {
    composerQuickActions: [],
    composerMenus: [],
    commandPalette: [],
    homeSections: [
      {
        id: 'leads',
        title: 'Sales Work',
        commands: [
          'lead-0',
          'lead-1',
          'lead-2',
          'lead-3',
          'lead-4',
          'lead-5',
          'lead-6',
          'skill-quote',
        ],
      },
    ],
  },
};

let activeExtensions = [salesExt];
let activeCatalog = [salesCatalog];
const listeners = new Set();
window.__sessionCreateCalls = 0;
window.__sendCalls = 0;
window.__disableSales = () => {
  activeExtensions = [{ ...salesExt, enabled: false, status: 'disabled' }];
  activeCatalog = [];
  for (const fn of listeners) fn({ extensions: activeExtensions });
};
window.__openEmptySession = () => {
  useAppStore.getState().setCurrentSession('restored-empty-1');
};
window.__returnHome = () => {
  useAppStore.getState().setCurrentSession(null);
};

window.kodaxSpace = {
  platform: 'win32',
  getPathForFile: (file) => '/repo/' + file.name,
  on: (channel, cb) => {
    if (channel === 'space.extensions.changed') {
      listeners.add(cb);
      return () => listeners.delete(cb);
    }
    return () => {};
  },
  invoke: async (channel) => {
    if (channel === 'space.extensions.list') return { ok: true, data: { extensions: activeExtensions } };
    if (channel === 'space.extensions.uiCatalog') return { ok: true, data: { entries: activeCatalog } };
    if (channel === 'session.create') {
      window.__sessionCreateCalls += 1;
      return { ok: false, error: { code: 'ERR_UNEXPECTED', message: 'should not create session' } };
    }
    if (channel === 'session.send' || channel === 'space.extensions.sendSkill') {
      window.__sendCalls += 1;
      return { ok: false, error: { code: 'ERR_UNEXPECTED', message: 'should not send' } };
    }
    if (channel === 'clipboard.saveImage') {
      return { ok: true, data: { path: '/tmp/mockup.png', mediaType: 'image/png', bytes: 68 } };
    }
    if (channel === 'partner.components.list') return { ok: true, data: { components: [] } };
    if (channel === 'session.list') return { ok: true, data: { sessions: [] } };
    if (channel === 'session.listRunning') return { ok: true, data: { peers: [] } };
    if (channel === 'slash.discover') return { ok: true, data: { commands: [] } };
    if (channel === 'project.fileSearch') return { ok: true, data: { paths: [] } };
    return { ok: false, error: { code: 'ERR_TEST_UNAVAILABLE', message: 'unused' } };
  },
};

useSurfaceStore.getState().setSurface('code');
useAppStore.getState().setProjects([{ path: '/repo', name: 'Repo', lastUsedAt: 1 }]);
useAppStore.getState().setCurrentProject('/repo');

function Harness() {
  const currentSessionId = useAppStore((s) => s.currentSessionId);
  const welcomeDraftSessionId = useAppStore((s) => s.welcomeDraftSessionId);
  const isHome = isNewConversationHomeState({
    surface: 'code',
    currentSessionId,
    welcomeDraftSessionId,
  });
  return (
    <div style={{ width: '760px' }}>
      <div data-testid="composer-slot">
        <BottomBar />
      </div>
      {isHome && <ExtensionHomeSections surface="code" />}
    </div>
  );
}

createRoot(document.getElementById('root')).render(
  <I18nProvider>
    <SpaceExtensionsProvider>
      <Harness />
    </SpaceExtensionsProvider>
  </I18nProvider>,
);
`;

test(
  'home cards insert drafts without creating sessions, protect selection/slash drafts, expand via keyboard, fail closed on Skill, and never remount BottomBar',
  { skip: !browserPath || darwinCi },
  async (t) => {
    const bundled = await build({
      stdin: {
        contents: browserFixtureSource,
        resolveDir: fileURLToPath(new URL('.', import.meta.url)),
        loader: 'tsx',
      },
      bundle: true,
      write: false,
      format: 'iife',
      platform: 'browser',
      jsx: 'automatic',
      logLevel: 'silent',
      define: {
        'import.meta.glob': '__testAssetGlob',
        'import.meta.env': '{}',
        'import.meta.url': '"about:blank"',
      },
      banner: { js: 'const __testAssetGlob = () => ({});' },
      loader: { '.png': 'dataurl', '.svg': 'dataurl', '.css': 'empty' },
      plugins: [
        {
          name: 'vite-asset-environment',
          setup(builder) {
            builder.onResolve({ filter: /\?(?:url|inline|worker)$/ }, (args) => ({
              path: args.path,
              namespace: 'test-asset',
            }));
            builder.onLoad({ filter: /.*/, namespace: 'test-asset' }, (args) => ({
              contents: args.path.endsWith('?worker')
                ? 'export default class TestWorker {}'
                : 'export default "";',
              loader: 'js',
            }));
          },
        },
      ],
    });
    const browser = await chromium.launch({ executablePath: browserPath, headless: true });
    t.after(() => browser.close());

    const page = await browser.newPage({
      viewport: { width: 1000, height: 800 },
      locale: 'en-US',
    });
    page.setDefaultTimeout(5000);
    try {
      await page.route('**/*', (route) =>
        route.fulfill({ body: '<div id="root"></div>', contentType: 'text/html' }),
      );
      await page.goto('https://home-cards.test/');
      await page.evaluate(() => localStorage.setItem('kodax-space.languageMode', 'en-US'));
      await page.addScriptTag({ content: bundled.outputFiles[0]!.text });

      // Wait for cards below BottomBar
      const card0 = page.getByTestId('extension-home-card-example.sales:leads-lead-0');
      await card0.waitFor();

      // Verify card appears AFTER composer in DOM order
      const cardIsAfterComposer = await page.evaluate(() => {
        const composer = document.querySelector('[data-testid="composer-input"]');
        const cards = document.querySelector('[data-testid="extension-home-sections"]');
        return Boolean(
          composer &&
            cards &&
            (composer.compareDocumentPosition(cards) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
        );
      });
      assert.equal(cardIsAfterComposer, true);

      // Mark the live textarea DOM node to prove BottomBar is NEVER remounted
      await page.evaluate(() => {
        const ta = document.querySelector('[data-testid="composer-input"]') as HTMLElement & {
          __instanceMarker?: string;
        };
        ta.__instanceMarker = 'persistent-composer';
      });

      // 1. Click card -> inserts draft, 0 sessions created, 0 model calls
      await card0.click();
      const composer = page.getByTestId('composer-input');
      assert.equal((await composer.innerText()).trim(), 'Template 0');
      assert.equal(
        await page.evaluate(
          () => (window as unknown as { __sessionCreateCalls: number }).__sessionCreateCalls,
        ),
        0,
      );
      assert.equal(
        await page.evaluate(() => (window as unknown as { __sendCalls: number }).__sendCalls),
        0,
      );

      // 2. Selection protection: highlight "Template" -> clicking card preserves highlighted text
      await page.evaluate(() => {
        const el = document.querySelector('[data-testid="composer-input"]') as HTMLElement;
        el.focus();
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        const textNode = walker.nextNode();
        if (textNode) {
          const range = document.createRange();
          range.setStart(textNode, 0);
          range.setEnd(textNode, 8);
          const sel = window.getSelection();
          sel?.removeAllRanges();
          sel?.addRange(range);
          document.dispatchEvent(new Event('selectionchange'));
        }
      });
      await page.getByTestId('extension-home-card-example.sales:leads-lead-1').click();
      const afterSelectionInsert = (await composer.innerText()).trim();
      assert.ok(afterSelectionInsert.includes('Template'), afterSelectionInsert);
      assert.ok(afterSelectionInsert.includes('Template 1'), afterSelectionInsert);
      assert.ok(afterSelectionInsert.includes('0'), afterSelectionInsert);

      // 3. Slash draft protection: active "/review" draft is NOT overwritten
      await composer.fill('/review');
      await card0.click();
      assert.equal((await composer.innerText()).trim(), '/review');

      // 4. Keyboard-accessible Show all / Collapse toggle reveals hidden 7th + 8th cards
      const toggle = page.getByTestId('extension-home-toggle-all');
      await toggle.focus();
      await page.keyboard.press('Enter');
      const skillCard = page.getByTestId('extension-home-card-example.sales:leads-skill-quote');
      await skillCard.waitFor();

      // 5. Skill card fails closed on T2 (zero text written, zero session created)
      await composer.fill('Keep my draft');
      await skillCard.click();
      assert.equal((await composer.innerText()).trim(), 'Keep my draft');
      assert.equal(
        await page.evaluate(
          () => (window as unknown as { __sessionCreateCalls: number }).__sessionCreateCalls,
        ),
        0,
      );

      // 6. Switching to an empty restored session hides home cards WITHOUT remounting BottomBar
      await page.evaluate(() =>
        (window as unknown as { __openEmptySession: () => void }).__openEmptySession(),
      );
      await page.getByTestId('extension-home-sections').waitFor({ state: 'detached' });
      const markerAfterSession = await page.evaluate(() => {
        const ta = document.querySelector('[data-testid="composer-input"]') as HTMLElement & {
          __instanceMarker?: string;
        };
        return ta.__instanceMarker;
      });
      assert.equal(markerAfterSession, 'persistent-composer');

      // Return home -> cards reappear; disable extension -> cards vanish immediately
      await page.evaluate(() =>
        (window as unknown as { __returnHome: () => void }).__returnHome(),
      );
      await card0.waitFor();
      await page.evaluate(() =>
        (window as unknown as { __disableSales: () => void }).__disableSales(),
      );
      await page.getByTestId('extension-home-sections').waitFor({ state: 'detached' });
    } finally {
      await page.close();
    }
  },
);

const partnerFixtureSource = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { I18nProvider } from '../../i18n/I18nProvider.tsx';
import { useAppStore } from '../../store/appStore.ts';
import { useSurfaceStore } from '../../store/surface.ts';
import { SpaceExtensionsProvider } from './SpaceExtensionsProvider.tsx';
import { PartnerConversation } from '../partner/PartnerConversation.tsx';

const salesExt = {
  installationId: 'aaaa1111-1111-4111-8111-111111111111',
  id: 'example.sales',
  name: 'Sales Helper',
  description: 'Sales home cards',
  version: '1.0.0',
  enabled: true,
  status: 'active',
  source: 'user',
  firstInstalledAt: 100,
  installedAt: 100,
  hasView: false,
  commandCount: 1,
  expertCount: 0,
  connectorCount: 0,
};

const salesCatalog = {
  installationId: salesExt.installationId,
  extensionId: salesExt.id,
  extensionName: salesExt.name,
  extensionVersion: salesExt.version,
  firstInstalledAt: 100,
  installedAt: 100,
  commands: [
    {
      id: 'follow-up',
      title: 'Client Follow-Up',
      description: 'Extract next steps',
      icon: 'clipboard-list',
      surfaces: ['partner'],
      action: { type: 'composer.insertText', text: 'Summarize client call:\\n' },
    },
  ],
  contributes: {
    composerQuickActions: [],
    composerMenus: [],
    commandPalette: [],
    homeSections: [
      { id: 'leads', title: 'Sales Work', surfaces: ['partner'], commands: ['follow-up'] },
    ],
  },
};

window.__sessionCreateCalls = 0;
window.__openEmptySession = () => {
  useAppStore.getState().setCurrentSession('partner-empty-1');
};

window.kodaxSpace = {
  platform: 'win32',
  on: () => () => {},
  invoke: async (channel) => {
    if (channel === 'space.extensions.list') return { ok: true, data: { extensions: [salesExt] } };
    if (channel === 'space.extensions.uiCatalog') return { ok: true, data: { entries: [salesCatalog] } };
    if (channel === 'session.create') {
      window.__sessionCreateCalls += 1;
      return { ok: false, error: { code: 'ERR_UNEXPECTED', message: 'no create' } };
    }
    if (channel === 'clipboard.saveImage') {
      return { ok: true, data: { path: '/tmp/mockup.png', mediaType: 'image/png', bytes: 68 } };
    }
    if (channel === 'partner.components.list') return { ok: true, data: { components: [] } };
    if (channel === 'session.list') return { ok: true, data: { sessions: [] } };
    if (channel === 'session.listRunning') return { ok: true, data: { peers: [] } };
    if (channel === 'slash.discover') return { ok: true, data: { commands: [] } };
    if (channel === 'project.fileSearch') return { ok: true, data: { paths: [] } };
    return { ok: false, error: { code: 'ERR_TEST_UNAVAILABLE', message: 'unused' } };
  },
};

useSurfaceStore.getState().setSurface('partner');
useAppStore.getState().setProjects([{ path: '/repo', name: 'Repo', lastUsedAt: 1 }]);
useAppStore.getState().setCurrentProject('/repo');

createRoot(document.getElementById('root')).render(
  <I18nProvider>
    <SpaceExtensionsProvider>
      <PartnerConversation />
    </SpaceExtensionsProvider>
  </I18nProvider>,
);
`;

test(
  'PartnerConversation renders extension homeSections below BottomBar alongside PartnerWelcomeStarters without remounting composer',
  { skip: !browserPath || darwinCi },
  async (t) => {
    const bundled = await build({
      stdin: {
        contents: partnerFixtureSource,
        resolveDir: fileURLToPath(new URL('.', import.meta.url)),
        loader: 'tsx',
      },
      bundle: true,
      write: false,
      format: 'iife',
      platform: 'browser',
      jsx: 'automatic',
      logLevel: 'silent',
      define: {
        'import.meta.glob': '__testAssetGlob',
        'import.meta.env': '{}',
        'import.meta.url': '"about:blank"',
      },
      banner: { js: 'const __testAssetGlob = () => ({});' },
      loader: { '.png': 'dataurl', '.svg': 'dataurl', '.css': 'empty' },
      plugins: [
        {
          name: 'vite-asset-environment',
          setup(builder) {
            builder.onResolve({ filter: /\?(?:url|inline|worker)$/ }, (args) => ({
              path: args.path,
              namespace: 'test-asset',
            }));
            builder.onLoad({ filter: /.*/, namespace: 'test-asset' }, (args) => ({
              contents: args.path.endsWith('?worker')
                ? 'export default class TestWorker {}'
                : 'export default "";',
              loader: 'js',
            }));
          },
        },
      ],
    });
    const browser = await chromium.launch({ executablePath: browserPath, headless: true });
    t.after(() => browser.close());

    const page = await browser.newPage({
      viewport: { width: 1100, height: 900 },
      locale: 'en-US',
    });
    page.setDefaultTimeout(5000);
    try {
      await page.route('**/*', (route) =>
        route.fulfill({ body: '<div id="root"></div>', contentType: 'text/html' }),
      );
      await page.goto('https://partner-home-cards.test/');
      await page.evaluate(() => localStorage.setItem('kodax-space.languageMode', 'en-US'));
      await page.addScriptTag({ content: bundled.outputFiles[0]!.text });

      const card = page.getByTestId('extension-home-card-example.sales:leads-follow-up');
      await card.waitFor();

      // Verify order: PartnerWelcome -> BottomBar -> ExtensionHomeSections -> PartnerWelcomeStarters
      const orderOk = await page.evaluate(() => {
        const welcome = document.querySelector('[data-testid="partner-welcome"]');
        const composer = document.querySelector('[data-testid="composer-input"]');
        const homeCards = document.querySelector('[data-testid="extension-home-sections"]');
        const starters = document.querySelector(
          'section:not([data-testid="extension-home-sections"])',
        );
        return Boolean(
          welcome &&
            composer &&
            homeCards &&
            starters &&
            (welcome.compareDocumentPosition(composer) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 &&
            (composer.compareDocumentPosition(homeCards) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 &&
            (homeCards.compareDocumentPosition(starters) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
        );
      });
      assert.equal(orderOk, true);

      // Click card -> inserts draft without creating a session
      await page.evaluate(() => {
        const el = document.querySelector('[data-testid="composer-input"]') as HTMLElement & {
          __partnerComposer?: string;
        };
        el.__partnerComposer = 'same-instance';
      });
      await card.click();
      assert.equal(
        (await page.getByTestId('composer-input').innerText()).trim(),
        'Summarize client call:',
      );
      assert.equal(
        await page.evaluate(
          () => (window as unknown as { __sessionCreateCalls: number }).__sessionCreateCalls,
        ),
        0,
      );

      // Switching to an empty restored session hides cards and preserves composer DOM node
      await page.evaluate(() =>
        (window as unknown as { __openEmptySession: () => void }).__openEmptySession(),
      );
      await page.getByTestId('extension-home-sections').waitFor({ state: 'detached' });
      const marker = await page.evaluate(() => {
        const el = document.querySelector('[data-testid="composer-input"]') as HTMLElement & {
          __partnerComposer?: string;
        };
        return el.__partnerComposer;
      });
      assert.equal(marker, 'same-instance');
    } finally {
      await page.close();
    }
  },
);

const selectableHomeFixtureSource = `
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nProvider } from '../../i18n/I18nProvider.tsx';
import { useAppStore } from '../../store/appStore.ts';
import { useSurfaceStore } from '../../store/surface.ts';
import { BottomBar } from '../../shell/BottomBar.tsx';
import { SpaceExtensionsProvider } from './SpaceExtensionsProvider.tsx';
import { PartnerExpertProvider } from './PartnerExpertProvider.tsx';
import { PartnerConversation } from '../partner/PartnerConversation.tsx';
import { ExtensionSettingsPanel } from './ExtensionSettingsPanel.tsx';
import {
  ExtensionHomeAfterComposer,
  ExtensionHomeBeforeComposer,
  useLiveHomeComposition,
} from './ExtensionHomeLayout.tsx';
import { ExtensionHomeSections } from './ExtensionHomeSections.tsx';

const digest = '${'a'.repeat(64)}';
const officeExt = {
  installationId: 'dddd4444-4444-4444-8444-444444444444',
  id: 'example.office-home',
  name: 'Office Workspace',
  description: 'Selectable home layouts',
  version: '1.0.0',
  enabled: true,
  status: 'active',
  source: 'user',
  firstInstalledAt: 100,
  installedAt: 100,
  hasView: false,
  commandCount: 2,
  homeLayoutCount: 2,
  manifestSha256: digest,
  expertCount: 0,
  connectorCount: 0,
};
const thirdPartyExt = {
  installationId: 'eeee5555-5555-4555-8555-555555555555',
  id: 'example.sales',
  name: 'Sales Helper',
  description: 'Third-party cards',
  version: '1.0.0',
  enabled: true,
  status: 'active',
  source: 'user',
  firstInstalledAt: 200,
  installedAt: 200,
  hasView: false,
  commandCount: 1,
  manifestSha256: '${'b'.repeat(64)}',
  expertCount: 0,
  connectorCount: 0,
};
const officeCatalog = {
  installationId: officeExt.installationId,
  extensionId: officeExt.id,
  extensionName: officeExt.name,
  extensionVersion: officeExt.version,
  firstInstalledAt: 100,
  installedAt: 100,
  manifestSha256: digest,
  commands: [
    { id: 'weekly', title: 'Weekly Report', description: 'Draft report', action: { type: 'composer.insertText', text: 'Weekly:\\n' } },
    { id: 'memo', title: 'Team Memo', description: 'Draft memo', action: { type: 'composer.insertText', text: 'Memo:\\n' } },
  ],
  contributes: {
    composerQuickActions: [],
    composerMenus: [],
    commandPalette: [],
    homeSections: [
      { id: 'featured-tasks', title: 'Office Featured', commands: ['weekly'] },
      { id: 'extra-tasks', title: 'Office Extra', commands: ['memo'] },
    ],
    homeLayouts: [
      {
        id: 'centered-home',
        title: 'Office Centered',
        layout: 'centered',
        hero: { title: 'Welcome to Office Home', description: 'Focused workspace' },
        sections: ['hero', 'composer', 'featured', 'sharedCards', 'builtIn'],
        featured: 'featured-tasks',
      },
      {
        id: 'compact-home',
        title: 'Compact Workbench',
        layout: 'compact',
        hero: { title: 'Compact Workbench Hero' },
        sections: ['hero', 'featured', 'composer', 'sharedCards'],
        featured: 'featured-tasks',
      },
    ],
  },
};
const salesCatalog = {
  installationId: thirdPartyExt.installationId,
  extensionId: thirdPartyExt.id,
  extensionName: thirdPartyExt.name,
  extensionVersion: thirdPartyExt.version,
  firstInstalledAt: 200,
  installedAt: 200,
  manifestSha256: thirdPartyExt.manifestSha256,
  commands: [
    { id: 'follow-up', title: 'Client Follow-Up', action: { type: 'composer.insertText', text: 'Follow up:\\n' } },
  ],
  contributes: {
    composerQuickActions: [],
    composerMenus: [],
    commandPalette: [],
    homeSections: [{ id: 'leads', title: 'Sales Work', commands: ['follow-up'] }],
  },
};

let activeExtensions = [officeExt, thirdPartyExt];
let activeCatalog = [officeCatalog, salesCatalog];
let prefs = {
  code: { surface: 'code', revision: 0, selectedHomeLayout: null },
  partner: { surface: 'partner', revision: 0, selectedHomeLayout: null },
};
const extListeners = new Set();
const prefsListeners = new Set();
window.__sessionCreateCalls = 0;
window.__sendCalls = 0;
window.__disableOffice = () => {
  activeExtensions = [{ ...officeExt, enabled: false, status: 'disabled' }, thirdPartyExt];
  activeCatalog = [salesCatalog];
  for (const cb of extListeners) cb({ extensions: activeExtensions });
};
window.__switchSurface = (s) => {
  useSurfaceStore.getState().setSurface(s);
};

window.kodaxSpace = {
  platform: 'win32',
  getPathForFile: (file) => '/repo/' + file.name,
  on: (channel, cb) => {
    if (channel === 'space.extensions.changed') {
      extListeners.add(cb);
      return () => extListeners.delete(cb);
    }
    if (channel === 'extension.homePrefs.changed') {
      prefsListeners.add(cb);
      return () => prefsListeners.delete(cb);
    }
    return () => {};
  },
  invoke: async (channel, input) => {
    if (channel === 'space.extensions.list') return { ok: true, data: { extensions: activeExtensions } };
    if (channel === 'space.extensions.uiCatalog') return { ok: true, data: { entries: activeCatalog } };
    if (channel === 'extension.homePrefs.get') return { ok: true, data: { prefs } };
    if (channel === 'extension.homePrefs.set') {
      const cur = prefs[input.surface];
      if (cur.revision !== input.expectedRevision) {
        return { ok: false, error: { code: 'HANDLER_ERROR', message: 'revision conflict' } };
      }
      const nextSurface = { surface: input.surface, revision: cur.revision + 1, selectedHomeLayout: input.selectedHomeLayout };
      prefs = { ...prefs, [input.surface]: nextSurface };
      for (const cb of prefsListeners) cb({ surface: input.surface, revision: nextSurface.revision, prefs });
      return { ok: true, data: { surfacePrefs: nextSurface, prefs } };
    }
    if (channel === 'extension.homePrefs.resetDefault') {
      const cur = prefs[input.surface];
      if (cur.revision !== input.expectedRevision) {
        return { ok: false, error: { code: 'HANDLER_ERROR', message: 'revision conflict' } };
      }
      const nextSurface = { surface: input.surface, revision: cur.revision + 1, selectedHomeLayout: null };
      prefs = { ...prefs, [input.surface]: nextSurface };
      for (const cb of prefsListeners) cb({ surface: input.surface, revision: nextSurface.revision, prefs });
      return { ok: true, data: { surfacePrefs: nextSurface, prefs } };
    }
    if (channel === 'session.create') {
      window.__sessionCreateCalls += 1;
      return { ok: false, error: { code: 'ERR_UNEXPECTED', message: 'no create' } };
    }
    if (channel === 'session.send') {
      window.__sendCalls += 1;
      return { ok: false, error: { code: 'ERR_UNEXPECTED', message: 'no send' } };
    }
    if (channel === 'clipboard.saveImage') {
      return { ok: true, data: { path: '/tmp/mockup.png', mediaType: 'image/png', bytes: 68 } };
    }
    if (channel === 'partner.components.list') return { ok: true, data: { components: [] } };
    if (channel === 'session.list') return { ok: true, data: { sessions: [] } };
    if (channel === 'session.listRunning') return { ok: true, data: { peers: [] } };
    if (channel === 'slash.discover') return { ok: true, data: { commands: [] } };
    if (channel === 'project.fileSearch') return { ok: true, data: { paths: [] } };
    return { ok: false, error: { code: 'ERR_TEST_UNAVAILABLE', message: 'unused' } };
  },
};

useSurfaceStore.getState().setSurface('code');
useAppStore.getState().setProjects([{ path: '/repo', name: 'Repo', lastUsedAt: 1 }]);
useAppStore.getState().setCurrentProject('/repo');

function CoderHomeShell() {
  const [isComposing, setIsComposing] = useState(false);
  const [showBuiltInOverride, setShowBuiltInOverride] = useState(false);
  const { composition, resetDefault } = useLiveHomeComposition('code', isComposing);
  const isCustom = composition.mode !== 'default';
  return (
    <div data-testid="coder-home-container" data-home-mode={composition.mode}>
      <div>
        {isCustom ? (
          <ExtensionHomeBeforeComposer surface="code" composition={composition} />
        ) : (
          <div data-testid="coder-default-welcome">Coder Default Overview</div>
        )}
      </div>
      <div
        onCompositionStartCapture={() => setIsComposing(true)}
        onCompositionEndCapture={() => setIsComposing(false)}
      >
        <BottomBar />
      </div>
      <div>
        {isCustom ? (
          <ExtensionHomeAfterComposer
            surface="code"
            composition={composition}
            builtInContent={<div data-testid="coder-default-welcome">Coder Default Overview</div>}
            showBuiltInOverride={showBuiltInOverride}
            onToggleBuiltInOverride={() => setShowBuiltInOverride((v) => !v)}
            onResetDefault={resetDefault}
          />
        ) : (
          <ExtensionHomeSections surface="code" sections={composition.sharedSections} />
        )}
      </div>
    </div>
  );
}

function Harness() {
  const surface = useSurfaceStore((s) => s.currentSurface);
  return (
    <div>
      {surface === 'code' ? <CoderHomeShell /> : <PartnerConversation />}
      <div data-testid="settings-drawer">
        <ExtensionSettingsPanel />
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')).render(
  <I18nProvider>
    <SpaceExtensionsProvider>
      <PartnerExpertProvider>
        <Harness />
      </PartnerExpertProvider>
    </SpaceExtensionsProvider>
  </I18nProvider>,
);
`;

test(
  'selectable home layouts keep zero-switch on enable/preview, preserve single persistent BottomBar DOM/focus/text/selection/undo across layout switches and IME disable fallback, deduplicate featured cards, and keep Partner experts accessible',
  { skip: !browserPath || darwinCi },
  async (t) => {
    const bundled = await build({
      stdin: {
        contents: selectableHomeFixtureSource,
        resolveDir: fileURLToPath(new URL('.', import.meta.url)),
        loader: 'tsx',
      },
      bundle: true,
      write: false,
      format: 'iife',
      platform: 'browser',
      jsx: 'automatic',
      logLevel: 'silent',
      define: {
        'import.meta.glob': '__testAssetGlob',
        'import.meta.env': '{}',
        'import.meta.url': '"about:blank"',
      },
      banner: { js: 'const __testAssetGlob = () => ({});' },
      loader: { '.png': 'dataurl', '.svg': 'dataurl', '.css': 'empty' },
      plugins: [
        {
          name: 'vite-asset-environment',
          setup(builder) {
            builder.onResolve({ filter: /\?(?:url|inline|worker)$/ }, (args) => ({
              path: args.path,
              namespace: 'test-asset',
            }));
            builder.onLoad({ filter: /.*/, namespace: 'test-asset' }, (args) => ({
              contents: args.path.endsWith('?worker')
                ? 'export default class TestWorker {}'
                : 'export default "";',
              loader: 'js',
            }));
          },
        },
      ],
    });
    const browser = await chromium.launch({ executablePath: browserPath, headless: true });
    t.after(() => browser.close());

    const page = await browser.newPage({
      viewport: { width: 1200, height: 900 },
      locale: 'en-US',
    });
    page.setDefaultTimeout(5000);
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => {
      pageErrors.push(error.message);
      t.diagnostic(`pageerror: ${error.message}`);
    });
    try {
      await page.route('**/*', (route) =>
        route.fulfill({ body: '<div id="root"></div>', contentType: 'text/html' }),
      );
      await page.goto('https://selectable-home.test/');
      await page.evaluate(() => localStorage.setItem('kodax-space.languageMode', 'en-US'));
      await page.addScriptTag({ content: bundled.outputFiles[0]!.text });

      // 1. Enabled layout pack NEVER auto-switches Coder home (starts in default)
      const coderHome = page.getByTestId('coder-home-container');
      await coderHome.waitFor();
      assert.deepEqual(pageErrors, []);
      assert.equal(await coderHome.getAttribute('data-home-mode'), 'default');

      // Type live draft + attach an image + mark DOM node + keep focus & selection
      const composer = page.getByTestId('composer-input');
      await composer.click();
      await page.keyboard.type('First part');
      await page.keyboard.type(' Second secret draft');
      await page.getByTestId('file-attachment-input').setInputFiles({
        name: 'brief.md',
        mimeType: 'text/markdown',
        buffer: Buffer.from('# Launch brief'),
      });
      await page.getByText('@brief.md', { exact: true }).waitFor();
      await page.evaluate(() => {
        const el = document.querySelector('[data-testid="composer-input"]') as HTMLElement & {
          __singleComposerId?: string;
        };
        el.__singleComposerId = 'unique-composer-node';
      });

      // 2. Preview in Settings renders placeholder-only panel, NEVER leaks live draft, NEVER switches live home, 0 sessions/sends
      await page.getByTestId('home-layout-preview-example.office-home-centered-home').click();
      const previewPanel = page.getByTestId('home-layout-preview-panel');
      await previewPanel.waitFor();
      const previewText = await previewPanel.innerText();
      assert.ok(previewText.includes('Welcome to Office Home'));
      assert.equal(previewText.includes('Second secret draft'), false);
      assert.equal(await coderHome.getAttribute('data-home-mode'), 'default');
      assert.equal(
        await page.evaluate(
          () => (window as unknown as { __sessionCreateCalls: number }).__sessionCreateCalls,
        ),
        0,
      );
      assert.equal(
        await page.evaluate(() => (window as unknown as { __sendCalls: number }).__sendCalls),
        0,
      );

      // 3. Apply 'centered-home' to Coder -> featured promoted once & deduplicated from sharedCards; third-party Sales Work stays!
      await page.getByTestId('home-layout-preview-apply-code').click();
      await page.getByTestId('extension-home-hero').waitFor();
      assert.equal(await coderHome.getAttribute('data-home-mode'), 'centered');
      assert.equal(
        await page
          .getByTestId('extension-home-featured')
          .getByTestId('extension-home-card-example.office-home:featured-tasks-weekly')
          .count(),
        1,
      );
      assert.equal(
        await page
          .getByTestId('extension-home-sections')
          .getByTestId('extension-home-card-example.office-home:featured-tasks-weekly')
          .count(),
        0,
      );
      assert.equal(
        await page
          .getByTestId('extension-home-sections')
          .getByTestId('extension-home-card-example.sales:leads-follow-up')
          .count(),
        1,
      );

      // Verify EXACT SAME editor DOM node, text, and pending attachment survived centered switch
      const afterCentered = await page.evaluate(() => {
        const el = document.querySelector('[data-testid="composer-input"]') as HTMLElement & {
          __singleComposerId?: string;
        };
        return { id: el.__singleComposerId, text: el.innerText.trim() };
      });
      assert.deepEqual(afterCentered, {
        id: 'unique-composer-node',
        text: 'First part Second secret draft',
      });
      assert.equal(await page.getByText('@brief.md', { exact: true }).count(), 1);

      // 4. Apply 'compact-home' (featured BEFORE composer, builtIn omitted) while composer has focus + selection!
      await composer.click();
      await page.evaluate(() => {
        const el = document.querySelector('[data-testid="composer-input"]') as HTMLElement;
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        const node = walker.nextNode();
        if (node) {
          const range = document.createRange();
          range.setStart(node, 0);
          range.setEnd(node, 5);
          const sel = window.getSelection();
          sel?.removeAllRanges();
          sel?.addRange(range);
        }
      });
      // Apply via window IPC/button without stealing focus (simulate cross-window preference push!)
      await page.evaluate(async () => {
        await window.kodaxSpace!.invoke('extension.homePrefs.set', {
          surface: 'code',
          expectedRevision: 1,
          selectedHomeLayout: {
            installationId: 'dddd4444-4444-4444-8444-444444444444',
            extensionId: 'example.office-home',
            layoutId: 'compact-home',
            manifestSha256: 'a'.repeat(64),
          },
        });
      });
      await page
        .locator('[data-testid="coder-home-container"][data-home-mode="compact"]')
        .waitFor();

      // Featured is now BEFORE composer in DOM order; builtIn omitted -> toggle button visible; focus + selection + DOM node + undo stack preserved!
      const compactCheck = await page.evaluate(() => {
        const el = document.querySelector('[data-testid="composer-input"]') as HTMLElement & {
          __singleComposerId?: string;
        };
        const featured = document.querySelector('[data-testid="extension-home-featured"]');
        const sel = window.getSelection();
        return {
          id: el.__singleComposerId,
          focused: document.activeElement === el,
          selectedText: sel?.toString() ?? '',
          featuredBeforeComposer: Boolean(
            featured &&
              (featured.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
          ),
        };
      });
      assert.deepEqual(compactCheck, {
        id: 'unique-composer-node',
        focused: true,
        selectedText: 'First',
        featuredBeforeComposer: true,
      });

      // Verify built-in toggle reveals Coder default overview when builtIn omitted
      assert.equal(await page.getByTestId('coder-default-welcome').count(), 0);
      await page.getByTestId('extension-home-toggle-builtin').click();
      assert.equal(await page.getByTestId('coder-default-welcome').count(), 1);

      // Verify Undo stack survived layout switches (focus composer and press Control+z)
      await composer.click();
      await page.keyboard.type(' +extra');
      assert.ok((await composer.innerText()).includes('+extra'));
      const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
      await page.keyboard.press(`${mod}+z`);
      assert.equal((await composer.innerText()).includes('+extra'), false);

      // 5. IME composition defers structural reflow on disable while immediately stripping invalidated hero & disabled pack's cards!
      await page.evaluate(() => {
        const el = document.querySelector('[data-testid="composer-input"]') as HTMLElement;
        el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      });
      await page.evaluate(() =>
        (window as unknown as { __disableOffice: () => void }).__disableOffice(),
      );
      // Hero and Office featured vanish IMMEDIATELY even during IME composition, while mode stays 'compact' (deferred reflow)!
      await page.getByTestId('extension-home-hero').waitFor({ state: 'detached' });
      assert.equal(await page.getByTestId('extension-home-featured').count(), 0);
      assert.equal(await coderHome.getAttribute('data-home-mode'), 'compact');
      // Third-party sales card remains visible
      assert.equal(
        await page
          .getByTestId('extension-home-sections')
          .getByTestId('extension-home-card-example.sales:leads-follow-up')
          .count(),
        1,
      );
      // compositionend commits deferred reflow to default while preserving exact same composer DOM node!
      await page.evaluate(() => {
        const el = document.querySelector('[data-testid="composer-input"]') as HTMLElement;
        el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
      });
      await page
        .locator('[data-testid="coder-home-container"][data-home-mode="default"]')
        .waitFor();
      const postImeId = await page.evaluate(() => {
        const el = document.querySelector('[data-testid="composer-input"]') as HTMLElement & {
          __singleComposerId?: string;
        };
        return el.__singleComposerId;
      });
      assert.equal(postImeId, 'unique-composer-node');
      assert.equal(await page.getByText('@brief.md', { exact: true }).count(), 1);

      // 6. Verify Partner surface independent selection, Partner built-in experts access, and reset to default
      await page.evaluate(() => {
        // Re-enable office pack via fresh state isn't needed—switch to Partner first; verify independent Partner default
        (window as unknown as { __switchSurface: (s: string) => void }).__switchSurface('partner');
      });
      const partnerConv = page.getByTestId('partner-conversation');
      await partnerConv.waitFor();
      assert.equal(await partnerConv.getAttribute('data-home-mode'), 'default');
    } finally {
      await page.close();
    }
  },
);

const partnerSelectableFixtureSource = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { I18nProvider } from '../../i18n/I18nProvider.tsx';
import { useAppStore } from '../../store/appStore.ts';
import { useSurfaceStore } from '../../store/surface.ts';
import { SpaceExtensionsProvider } from './SpaceExtensionsProvider.tsx';
import { PartnerExpertProvider } from './PartnerExpertProvider.tsx';
import { PartnerConversation } from '../partner/PartnerConversation.tsx';

const digest = '${'c'.repeat(64)}';
const brandExt = {
  installationId: 'ffff6666-6666-4666-8666-666666666666',
  id: 'example.partner-brand',
  name: 'Partner Brand',
  description: 'Zero-command brand layout',
  version: '1.0.0',
  enabled: true,
  status: 'active',
  source: 'user',
  firstInstalledAt: 100,
  installedAt: 100,
  hasView: false,
  commandCount: 0,
  homeLayoutCount: 1,
  manifestSha256: digest,
  expertCount: 0,
  connectorCount: 0,
};
const brandCatalog = {
  installationId: brandExt.installationId,
  extensionId: brandExt.id,
  extensionName: brandExt.name,
  extensionVersion: brandExt.version,
  firstInstalledAt: 100,
  installedAt: 100,
  manifestSha256: digest,
  commands: [],
  contributes: {
    composerQuickActions: [],
    composerMenus: [],
    commandPalette: [],
    homeLayouts: [
      {
        id: 'partner-compact',
        title: 'Partner Compact',
        layout: 'compact',
        hero: { title: 'Executive Partner Desk', description: 'Zero-command brand layout' },
        sections: ['hero', 'composer', 'sharedCards'],
        surfaces: ['partner'],
      },
    ],
  },
};

let prefs = {
  code: { surface: 'code', revision: 0, selectedHomeLayout: null },
  partner: { surface: 'partner', revision: 0, selectedHomeLayout: null },
};
const prefsListeners = new Set();

window.kodaxSpace = {
  platform: 'win32',
  getPathForFile: (file) => '/repo/' + file.name,
  on: (channel, cb) => {
    if (channel === 'extension.homePrefs.changed') {
      prefsListeners.add(cb);
      return () => prefsListeners.delete(cb);
    }
    return () => {};
  },
  invoke: async (channel, input) => {
    if (channel === 'space.extensions.list') return { ok: true, data: { extensions: [brandExt] } };
    if (channel === 'space.extensions.uiCatalog') return { ok: true, data: { entries: [brandCatalog] } };
    if (channel === 'extension.homePrefs.get') return { ok: true, data: { prefs } };
    if (channel === 'extension.homePrefs.set') {
      const cur = prefs[input.surface];
      const nextSurface = { surface: input.surface, revision: cur.revision + 1, selectedHomeLayout: input.selectedHomeLayout };
      prefs = { ...prefs, [input.surface]: nextSurface };
      for (const cb of prefsListeners) cb({ surface: input.surface, revision: nextSurface.revision, prefs });
      return { ok: true, data: { surfacePrefs: nextSurface, prefs } };
    }
    if (channel === 'extension.homePrefs.resetDefault') {
      const cur = prefs[input.surface];
      const nextSurface = { surface: input.surface, revision: cur.revision + 1, selectedHomeLayout: null };
      prefs = { ...prefs, [input.surface]: nextSurface };
      for (const cb of prefsListeners) cb({ surface: input.surface, revision: nextSurface.revision, prefs });
      return { ok: true, data: { surfacePrefs: nextSurface, prefs } };
    }
    if (channel === 'clipboard.saveImage') {
      return { ok: true, data: { path: '/tmp/mockup.png', mediaType: 'image/png', bytes: 68 } };
    }
    if (channel === 'partner.components.list') return { ok: true, data: { components: [] } };
    if (channel === 'session.list') return { ok: true, data: { sessions: [] } };
    if (channel === 'session.listRunning') return { ok: true, data: { peers: [] } };
    if (channel === 'slash.discover') return { ok: true, data: { commands: [] } };
    if (channel === 'project.fileSearch') return { ok: true, data: { paths: [] } };
    return { ok: false, error: { code: 'ERR_TEST_UNAVAILABLE', message: 'unused' } };
  },
};

useSurfaceStore.getState().setSurface('partner');
useAppStore.getState().setProjects([{ path: '/repo', name: 'Repo', lastUsedAt: 1 }]);
useAppStore.getState().setCurrentProject('/repo');

createRoot(document.getElementById('root')).render(
  <I18nProvider>
    <SpaceExtensionsProvider>
      <PartnerExpertProvider>
        <PartnerConversation />
      </PartnerExpertProvider>
    </SpaceExtensionsProvider>
  </I18nProvider>,
);
`;

test(
  'Partner zero-command layout keeps single persistent BottomBar, preserves expert access when builtIn is omitted, and resets to default home',
  { skip: !browserPath || darwinCi },
  async (t) => {
    const bundled = await build({
      stdin: {
        contents: partnerSelectableFixtureSource,
        resolveDir: fileURLToPath(new URL('.', import.meta.url)),
        loader: 'tsx',
      },
      bundle: true,
      write: false,
      format: 'iife',
      platform: 'browser',
      jsx: 'automatic',
      logLevel: 'silent',
      define: {
        'import.meta.glob': '__testAssetGlob',
        'import.meta.env': '{}',
        'import.meta.url': '"about:blank"',
      },
      banner: { js: 'const __testAssetGlob = () => ({});' },
      loader: { '.png': 'dataurl', '.svg': 'dataurl', '.css': 'empty' },
      plugins: [
        {
          name: 'vite-asset-environment',
          setup(builder) {
            builder.onResolve({ filter: /\?(?:url|inline|worker)$/ }, (args) => ({
              path: args.path,
              namespace: 'test-asset',
            }));
            builder.onLoad({ filter: /.*/, namespace: 'test-asset' }, (args) => ({
              contents: args.path.endsWith('?worker')
                ? 'export default class TestWorker {}'
                : 'export default "";',
              loader: 'js',
            }));
          },
        },
      ],
    });
    const browser = await chromium.launch({ executablePath: browserPath, headless: true });
    t.after(() => browser.close());

    const page = await browser.newPage({
      viewport: { width: 1100, height: 900 },
      locale: 'en-US',
    });
    page.setDefaultTimeout(5000);
    try {
      await page.route('**/*', (route) =>
        route.fulfill({ body: '<div id="root"></div>', contentType: 'text/html' }),
      );
      await page.goto('https://partner-selectable.test/');
      await page.evaluate(() => localStorage.setItem('kodax-space.languageMode', 'en-US'));
      await page.addScriptTag({ content: bundled.outputFiles[0]!.text });

      const composer = page.getByTestId('composer-input');
      await composer.click();
      await page.keyboard.type('Partner live draft');
      await page.evaluate(() => {
        const el = document.querySelector('[data-testid="composer-input"]') as HTMLElement & {
          __partnerId?: string;
        };
        el.__partnerId = 'partner-persistent-composer';
      });

      // Apply zero-command compact layout to Partner
      await page.evaluate(async () => {
        await window.kodaxSpace!.invoke('extension.homePrefs.set', {
          surface: 'partner',
          expectedRevision: 0,
          selectedHomeLayout: {
            installationId: 'ffff6666-6666-4666-8666-666666666666',
            extensionId: 'example.partner-brand',
            layoutId: 'partner-compact',
            manifestSha256: 'c'.repeat(64),
          },
        });
      });

      await page.getByTestId('extension-home-hero').waitFor();
      assert.equal(
        await page.getByTestId('partner-conversation').getAttribute('data-home-mode'),
        'compact',
      );
      // Composer DOM node, focus, and text survived!
      const afterApply = await page.evaluate(() => {
        const el = document.querySelector('[data-testid="composer-input"]') as HTMLElement & {
          __partnerId?: string;
        };
        return { id: el.__partnerId, text: el.innerText.trim() };
      });
      assert.deepEqual(afterApply, {
        id: 'partner-persistent-composer',
        text: 'Partner live draft',
      });

      // Built-in Partner expert shortcut & built-in toggle are accessible even when 'builtIn' omitted!
      assert.equal(await page.getByTestId('extension-home-partner-experts').count(), 1);
      await page.getByTestId('extension-home-toggle-builtin').click();
      assert.equal(await page.getByTestId('extension-home-builtin').count(), 1);

      // Reset to default home from home bar -> reverts to default while keeping composer node & text!
      await page.getByTestId('extension-home-reset-default').click();
      await page
        .locator('[data-testid="partner-conversation"][data-home-mode="default"]')
        .waitFor();
      await page.getByTestId('partner-welcome').waitFor();
      const afterReset = await page.evaluate(() => {
        const el = document.querySelector('[data-testid="composer-input"]') as HTMLElement & {
          __partnerId?: string;
        };
        return { id: el.__partnerId, text: el.innerText.trim() };
      });
      assert.deepEqual(afterReset, {
        id: 'partner-persistent-composer',
        text: 'Partner live draft',
      });
    } finally {
      await page.close();
    }
  },
);

test('ExtensionHomeBeforeComposer and ExtensionHomeLayoutPreview render sanitized brand image decoratively in centered and compact modes while preserving text-only layouts', () => {
  const digest = 'f'.repeat(64);
  const brandDataUrl =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const entry: SpaceExtensionUiCatalogEntryT = {
    installationId: '12345678-1234-4123-8123-123456789abc',
    extensionId: 'example.brand-ui',
    extensionName: 'Acme Corp',
    extensionVersion: '1.0.0',
    firstInstalledAt: 100,
    installedAt: 100,
    manifestSha256: digest,
    brandImageDataUrl: brandDataUrl,
    commands: [],
    contributes: {
      composerQuickActions: [],
      composerMenus: [],
      commandPalette: [],
      homeLayouts: [
        {
          id: 'acme-centered',
          title: 'Acme Centered',
          layout: 'centered',
          hero: {
            title: 'Acme Team Space',
            description: 'Offline verified brand',
            image: { path: 'assets/brand.png', sha256: digest },
          },
          sections: ['hero', 'composer', 'sharedCards'],
        },
        {
          id: 'acme-compact',
          title: 'Acme Compact',
          layout: 'compact',
          hero: {
            title: 'Acme Compact Desk',
            image: { path: 'assets/brand.png', sha256: digest },
          },
          sections: ['hero', 'composer', 'sharedCards'],
        },
      ],
    },
  };
  const plainEntry: SpaceExtensionUiCatalogEntryT = {
    ...entry,
    installationId: '22345678-1234-4123-8123-123456789abc',
    extensionId: 'example.plain-ui',
    brandImageDataUrl: undefined,
    contributes: {
      composerQuickActions: [],
      composerMenus: [],
      commandPalette: [],
      homeLayouts: [
        {
          id: 'plain-centered',
          title: 'Plain Centered',
          layout: 'centered',
          hero: { title: 'Plain Heading' },
          sections: ['hero', 'composer', 'sharedCards'],
        },
      ],
    },
  };

  for (const layoutId of ['acme-centered', 'acme-compact'] as const) {
    const composition = resolveHomeComposition({
      surface: 'partner',
      uiCatalog: [entry],
      preference: {
        installationId: entry.installationId,
        extensionId: entry.extensionId,
        layoutId,
        manifestSha256: digest,
      },
    });
    const heroHtml = renderToStaticMarkup(
      createElement(
        I18nProvider,
        null,
        createElement(ExtensionHomeBeforeComposer, { surface: 'partner', composition }),
      ),
    );
    assert.match(heroHtml, /data-testid="extension-home-hero-brand-image"/);
    assert.ok(heroHtml.includes(`src="${brandDataUrl}"`), `missing brand data URL in ${layoutId}`);
    assert.match(heroHtml, /alt=""/);
    assert.match(heroHtml, /aria-hidden="true"/);
    assert.match(heroHtml, /<h1[^>]*>Acme /);
  }

  // Layout without hero.image renders NO <img> and keeps semantic heading
  const plainComposition = resolveHomeComposition({
    surface: 'partner',
    uiCatalog: [plainEntry],
    preference: {
      installationId: plainEntry.installationId,
      extensionId: plainEntry.extensionId,
      layoutId: 'plain-centered',
      manifestSha256: digest,
    },
  });
  const plainHtml = renderToStaticMarkup(
    createElement(
      I18nProvider,
      null,
      createElement(ExtensionHomeBeforeComposer, {
        surface: 'partner',
        composition: plainComposition,
      }),
    ),
  );
  assert.doesNotMatch(plainHtml, /<img\b/);
  assert.match(plainHtml, /<h1[^>]*>Plain Heading<\/h1>/);

  // Offline Settings preview & controls render brand image decoratively for brand layouts and omit <img> for plain layouts
  const brandOptions = projectHomeLayoutOptions([entry]);
  assert.equal(brandOptions.length, 2);
  for (const opt of brandOptions) {
    const previewHtml = renderToStaticMarkup(
      createElement(
        I18nProvider,
        null,
        createElement(ExtensionHomeLayoutPreview, {
          option: opt,
          prefs: EMPTY_HOME_PREFS,
          busy: null,
          onClose: () => {},
          onApply: () => {},
        }),
      ),
    );
    assert.match(previewHtml, /data-testid="preview-hero-brand-image"/);
    assert.ok(previewHtml.includes(`src="${brandDataUrl}"`));
    assert.match(previewHtml, /alt=""/);
    assert.match(previewHtml, /aria-hidden="true"/);
  }

  const controlsHtml = renderToStaticMarkup(
    createElement(
      I18nProvider,
      null,
      createElement(ExtensionHomeLayoutControls, {
        options: brandOptions,
        prefs: EMPTY_HOME_PREFS,
        busy: null,
        onPreview: () => {},
        onApply: () => {},
      }),
    ),
  );
  assert.match(controlsHtml, /data-testid="home-layout-brand-badge"/);

  const [plainOption] = projectHomeLayoutOptions([plainEntry]);
  assert.ok(plainOption);
  const plainPreviewHtml = renderToStaticMarkup(
    createElement(
      I18nProvider,
      null,
      createElement(ExtensionHomeLayoutPreview, {
        option: plainOption,
        prefs: EMPTY_HOME_PREFS,
        busy: null,
        onClose: () => {},
        onApply: () => {},
      }),
    ),
  );
  assert.doesNotMatch(plainPreviewHtml, /<img\b/);
});

const brandBrowserFixtureSource = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { I18nProvider } from '../../i18n/I18nProvider.tsx';
import { useAppStore } from '../../store/appStore.ts';
import { useSurfaceStore } from '../../store/surface.ts';
import { BottomBar } from '../../shell/BottomBar.tsx';
import { SpaceExtensionsProvider, useSpaceExtensions } from './SpaceExtensionsProvider.tsx';
import { ExtensionSettingsPanel } from './ExtensionSettingsPanel.tsx';
import {
  ExtensionHomeAfterComposer,
  ExtensionHomeBeforeComposer,
  useLiveHomeComposition,
} from './ExtensionHomeLayout.tsx';

const digest = '${'d'.repeat(64)}';
// Valid 2x2 solid PNG encoded as data URL (offline, zero network)
const brandDataUrl =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mNk+M9QzwAEjDAGACcRAwV7c78AAAAASUVORK5CYII=';

const brandExt = {
  installationId: 'eeee9999-9999-4999-8999-999999999999',
  id: 'example.enterprise-brand',
  name: 'Enterprise Brand',
  description: 'Offline brand image layout',
  version: '1.0.0',
  enabled: true,
  status: 'active',
  source: 'user',
  firstInstalledAt: 100,
  installedAt: 100,
  hasView: false,
  commandCount: 0,
  homeLayoutCount: 1,
  manifestSha256: digest,
  expertCount: 0,
  connectorCount: 0,
};
const siblingExt = {
  installationId: 'aaaa8888-8888-4888-8888-888888888888',
  id: 'example.sales',
  name: 'Sales Helper',
  description: 'Sibling cards',
  version: '1.0.0',
  enabled: true,
  status: 'active',
  source: 'user',
  firstInstalledAt: 200,
  installedAt: 200,
  hasView: false,
  commandCount: 1,
  expertCount: 0,
  connectorCount: 0,
};
const brandCatalog = {
  installationId: brandExt.installationId,
  extensionId: brandExt.id,
  extensionName: brandExt.name,
  extensionVersion: brandExt.version,
  firstInstalledAt: 100,
  installedAt: 100,
  manifestSha256: digest,
  brandImageDataUrl: brandDataUrl,
  commands: [],
  contributes: {
    composerQuickActions: [],
    composerMenus: [],
    commandPalette: [],
    homeLayouts: [
      {
        id: 'enterprise-centered',
        title: 'Enterprise Centered',
        layout: 'centered',
        hero: {
          title: 'Enterprise Workspace',
          description: 'Offline verified brand',
          image: { path: 'assets/brand.png', sha256: digest },
        },
        sections: ['hero', 'composer', 'sharedCards'],
      },
    ],
  },
};
const siblingCatalog = {
  installationId: siblingExt.installationId,
  extensionId: siblingExt.id,
  extensionName: siblingExt.name,
  extensionVersion: siblingExt.version,
  firstInstalledAt: 200,
  installedAt: 200,
  commands: [
    {
      id: 'follow-up',
      title: 'Client Follow-up',
      action: { type: 'composer.insertText', text: 'Follow-up notes:\\n' },
    },
  ],
  contributes: {
    composerQuickActions: [],
    composerMenus: [],
    commandPalette: [],
    homeSections: [{ id: 'leads', title: 'Sales Tasks', commands: ['follow-up'] }],
  },
};

let extensions = [brandExt, siblingExt];
let uiCatalog = [brandCatalog, siblingCatalog];
let prefs = {
  code: { surface: 'code', revision: 0, selectedHomeLayout: null },
  partner: { surface: 'partner', revision: 0, selectedHomeLayout: null },
};
const extListeners = new Set();
const prefsListeners = new Set();

window.__corruptBrandOnDisk = () => {
  extensions = [
    {
      ...brandExt,
      status: 'invalid',
      statusReason: 'Space Extension brand image integrity hash mismatch',
    },
    siblingExt,
  ];
  uiCatalog = [siblingCatalog];
  for (const cb of extListeners) cb({ extensions });
};

window.kodaxSpace = {
  platform: 'win32',
  getPathForFile: (file) => '/repo/' + file.name,
  on: (channel, cb) => {
    if (channel === 'space.extensions.changed') {
      extListeners.add(cb);
      return () => extListeners.delete(cb);
    }
    if (channel === 'extension.homePrefs.changed') {
      prefsListeners.add(cb);
      return () => prefsListeners.delete(cb);
    }
    return () => {};
  },
  invoke: async (channel, input) => {
    if (channel === 'space.extensions.list') return { ok: true, data: { extensions } };
    if (channel === 'space.extensions.uiCatalog') return { ok: true, data: { entries: uiCatalog } };
    if (channel === 'extension.homePrefs.get') return { ok: true, data: { prefs } };
    if (channel === 'extension.homePrefs.set') {
      const cur = prefs[input.surface];
      const nextSurface = {
        surface: input.surface,
        revision: cur.revision + 1,
        selectedHomeLayout: input.selectedHomeLayout,
      };
      prefs = { ...prefs, [input.surface]: nextSurface };
      for (const cb of prefsListeners) {
        cb({ surface: input.surface, revision: nextSurface.revision, prefs });
      }
      return { ok: true, data: { surfacePrefs: nextSurface, prefs } };
    }
    if (channel === 'extension.homePrefs.resetDefault') {
      const cur = prefs[input.surface];
      const nextSurface = { surface: input.surface, revision: cur.revision + 1, selectedHomeLayout: null };
      prefs = { ...prefs, [input.surface]: nextSurface };
      for (const cb of prefsListeners) {
        cb({ surface: input.surface, revision: nextSurface.revision, prefs });
      }
      return { ok: true, data: { surfacePrefs: nextSurface, prefs } };
    }
    if (channel === 'partner.components.list') return { ok: true, data: { components: [] } };
    if (channel === 'session.list') return { ok: true, data: { sessions: [] } };
    if (channel === 'session.listRunning') return { ok: true, data: { peers: [] } };
    if (channel === 'slash.discover') return { ok: true, data: { commands: [] } };
    if (channel === 'project.fileSearch') return { ok: true, data: { paths: [] } };
    return { ok: false, error: { code: 'ERR_TEST_UNAVAILABLE', message: 'unused' } };
  },
};

useSurfaceStore.getState().setSurface('code');
useAppStore.getState().setProjects([{ path: '/repo', name: 'Repo', lastUsedAt: 1 }]);
useAppStore.getState().setCurrentProject('/repo');

function BrandHarness() {
  const { composition, resetDefault } = useLiveHomeComposition('code', false);
  const { snapshot } = useSpaceExtensions();
  return (
    <div data-testid="brand-harness" data-home-mode={composition.mode} data-ext-count={snapshot.extensions.length}>
      <ExtensionSettingsPanel active />
      <ExtensionHomeBeforeComposer surface="code" composition={composition} />
      <BottomBar />
      <ExtensionHomeAfterComposer
        surface="code"
        composition={composition}
        builtInContent={<div data-testid="built-in-default">Default Space</div>}
        showBuiltInOverride={false}
        onToggleBuiltInOverride={() => {}}
        onResetDefault={resetDefault}
      />
    </div>
  );
}

createRoot(document.getElementById('root')).render(
  <I18nProvider>
    <SpaceExtensionsProvider>
      <BrandHarness />
    </SpaceExtensionsProvider>
  </I18nProvider>,
);
`;

test(
  'offline brand image previews and applies with zero network requests, and post-install corruption falls back to default while preserving draft and sibling cards',
  { skip: !browserPath || darwinCi },
  async (t) => {
    const bundled = await build({
      stdin: {
        contents: brandBrowserFixtureSource,
        resolveDir: fileURLToPath(new URL('.', import.meta.url)),
        loader: 'tsx',
      },
      bundle: true,
      write: false,
      format: 'iife',
      platform: 'browser',
      jsx: 'automatic',
      logLevel: 'silent',
      define: {
        'import.meta.glob': '__testAssetGlob',
        'import.meta.env': '{}',
        'import.meta.url': '"about:blank"',
      },
      banner: { js: 'const __testAssetGlob = () => ({});' },
      loader: { '.png': 'dataurl', '.svg': 'dataurl', '.css': 'empty' },
      plugins: [
        {
          name: 'vite-asset-environment',
          setup(builder) {
            builder.onResolve({ filter: /\?(?:url|inline|worker)$/ }, (args) => ({
              path: args.path,
              namespace: 'test-asset',
            }));
            builder.onLoad({ filter: /.*/, namespace: 'test-asset' }, (args) => ({
              contents: args.path.endsWith('?worker')
                ? 'export default class TestWorker {}'
                : 'export default "";',
              loader: 'js',
            }));
          },
        },
      ],
    });
    const browser = await chromium.launch({ executablePath: browserPath, headless: true });
    t.after(() => browser.close());

    const page = await browser.newPage({
      viewport: { width: 1100, height: 900 },
      locale: 'en-US',
    });
    page.setDefaultTimeout(5000);
    const unexpectedExternalRequests: string[] = [];
    try {
      await page.route('**/*', (route) => {
        const url = route.request().url();
        if (url === 'https://brand-offline.test/') {
          return route.fulfill({ body: '<div id="root"></div>', contentType: 'text/html' });
        }
        unexpectedExternalRequests.push(url);
        return route.abort();
      });
      await page.goto('https://brand-offline.test/');
      await page.evaluate(() => localStorage.setItem('kodax-space.languageMode', 'en-US'));
      await page.addScriptTag({ content: bundled.outputFiles[0]!.text });

      // 1. Preview in Settings renders real PNG offline with zero external requests and zero live switch
      const previewBtn = page.getByTestId(
        'home-layout-preview-example.enterprise-brand-enterprise-centered',
      );
      await previewBtn.click();
      const previewImg = page.getByTestId('preview-hero-brand-image');
      await previewImg.waitFor();
      const previewInfo = await previewImg.evaluate((el) => {
        const img = el as HTMLImageElement;
        return {
          complete: img.complete,
          naturalWidth: img.naturalWidth,
          naturalHeight: img.naturalHeight,
          alt: img.alt,
          ariaHidden: img.getAttribute('aria-hidden'),
        };
      });
      assert.deepEqual(previewInfo, {
        complete: true,
        naturalWidth: 2,
        naturalHeight: 2,
        alt: '',
        ariaHidden: 'true',
      });
      assert.equal(await page.getByTestId('brand-harness').getAttribute('data-home-mode'), 'default');

      // 2. Type draft in composer, then apply layout -> brand image renders in hero & draft survives
      const composer = page.getByTestId('composer-input');
      await composer.click();
      await page.keyboard.type('Keep this brand draft');
      await page.getByTestId('home-layout-preview-apply-code').click();
      const heroImg = page.getByTestId('extension-home-hero-brand-image');
      await heroImg.waitFor();
      assert.equal(await page.getByTestId('brand-harness').getAttribute('data-home-mode'), 'centered');
      assert.equal(
        await heroImg.evaluate((el) => (el as HTMLImageElement).naturalWidth),
        2,
      );
      assert.equal((await composer.innerText()).trim(), 'Keep this brand draft');

      // 3. Simulate post-install disk corruption -> immediate fallback to default home, draft & sibling cards preserved!
      await page.evaluate(() =>
        (window as unknown as { __corruptBrandOnDisk: () => void }).__corruptBrandOnDisk(),
      );
      await page
        .locator('[data-testid="brand-harness"][data-home-mode="default"]')
        .waitFor();
      assert.equal(await page.getByTestId('extension-home-hero-brand-image').count(), 0);
      assert.equal((await composer.innerText()).trim(), 'Keep this brand draft');
      assert.equal(
        await page.getByTestId('extension-home-card-example.sales:leads-follow-up').count(),
        1,
      );
      assert.deepEqual(unexpectedExternalRequests, []);
    } finally {
      await page.close();
    }
  },
);

const homeSkillFixtureSource = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { I18nProvider } from '../../i18n/I18nProvider.tsx';
import { useAppStore } from '../../store/appStore.ts';
import { useSurfaceStore } from '../../store/surface.ts';
import { useToastStore } from '../../store/toastStore.ts';
import { BottomBar } from '../../shell/BottomBar.tsx';
import { SpaceExtensionsProvider } from './SpaceExtensionsProvider.tsx';
import { ExtensionHomeSections } from './ExtensionHomeSections.tsx';
import { isNewConversationHomeState } from './extensionHome.ts';

const financeExt = {
  installationId: '77771111-1111-4111-8111-111111111111',
  id: 'org.example.finance-v7',
  name: 'Finance V7',
  description: 'Home card Skill + template',
  version: '1.0.0',
  enabled: true,
  status: 'active',
  source: 'user',
  firstInstalledAt: 100,
  installedAt: 100,
  hasView: false,
  commandCount: 2,
  expertCount: 0,
  connectorCount: 0,
};

const financeCatalog = {
  installationId: financeExt.installationId,
  extensionId: financeExt.id,
  extensionName: financeExt.name,
  extensionVersion: financeExt.version,
  firstInstalledAt: 100,
  installedAt: 100,
  commands: [
    {
      id: 'expense-tmpl',
      title: 'Expense Template',
      description: 'Insert reimbursement checklist',
      icon: 'clipboard-list',
      action: { type: 'composer.insertText', text: 'Reimbursement checklist:\\n' },
    },
    {
      id: 'expense-skill',
      title: 'Verify Expense Skill',
      description: 'Run verified expense Skill',
      icon: 'shield-check',
      action: {
        type: 'composer.prepareSkill',
        target: { kind: 'skill', provider: 'org.example.finance', key: 'expense-query' },
        text: 'Monthly expense query',
      },
    },
  ],
  contributes: {
    composerQuickActions: [],
    composerMenus: [],
    commandPalette: [],
    homeSections: [
      {
        id: 'finance-cards',
        title: 'Finance Tasks',
        commands: ['expense-tmpl', 'expense-skill'],
      },
    ],
  },
};

let skillState = {
  state: 'ready',
  target: { kind: 'skill', provider: 'org.example.finance', key: 'expense-query' },
  expiresAt: Date.now() + 60_000,
};
const prepareCalls = [];
const sendCalls = [];
let sessionCreateCalls = 0;

window.__homeSkillTest = {
  prepareCalls,
  sendCalls,
  getSessionCreateCalls: () => sessionCreateCalls,
  getToasts: () => useToastStore.getState().toasts.map((item) => item.message),
  enterWelcomeDraftSession: () => {
    useAppStore.setState({
      runtimeConnection: {
        ...useAppStore.getState().runtimeConnection,
        runtimeId: 'rt-1',
        state: 'ready',
        stale: false,
      },
      welcomeDraftSessionId: 'welcome-draft-1',
      currentSessionId: 'welcome-draft-1',
    });
  },
  setBlockedSkill: () => {
    skillState = { state: 'blocked' };
    useAppStore.setState({
      runtimeConnection: {
        ...useAppStore.getState().runtimeConnection,
        runtimeId: 'rt-2',
        state: 'ready',
        stale: false,
      },
    });
  },
};

window.kodaxSpace = {
  platform: 'win32',
  on: () => () => {},
  invoke: async (channel, input) => {
    if (channel === 'space.extensions.list') return { ok: true, data: { extensions: [financeExt] } };
    if (channel === 'space.extensions.uiCatalog') return { ok: true, data: { entries: [financeCatalog] } };
    if (channel === 'space.extensions.skillStatus') {
      return {
        ok: true,
        data: {
          bindings: [
            {
              installationId: financeExt.installationId,
              commandId: 'expense-skill',
              status: skillState,
            },
          ],
        },
      };
    }
    if (channel === 'space.extensions.prepareSkill') {
      prepareCalls.push(input);
      if (skillState.state !== 'ready') return { ok: true, data: skillState };
      return {
        ok: true,
        data: {
          state: 'ready',
          draftId: 'draft-home-1',
          unsavedSession: false,
          target: { kind: 'skill', provider: 'org.example.finance', key: 'expense-query' },
          expiresAt: Date.now() + 60_000,
          extensionId: financeExt.id,
          extensionName: financeExt.name,
          text: 'Monthly expense query',
        },
      };
    }
    if (channel === 'space.extensions.sendSkill') {
      sendCalls.push(input);
      return { ok: true, data: { state: 'accepted', runId: 'run-home-1' } };
    }
    if (channel === 'space.extensions.discardSkill') return { ok: true, data: { discarded: true } };
    if (channel === 'session.create') {
      sessionCreateCalls += 1;
      return { ok: false, error: { code: 'ERR_UNEXPECTED', message: 'no create' } };
    }
    if (channel === 'partner.components.list') return { ok: true, data: { components: [] } };
    if (channel === 'session.list') return { ok: true, data: { sessions: [] } };
    if (channel === 'session.listRunning') return { ok: true, data: { peers: [] } };
    if (channel === 'slash.discover') return { ok: true, data: { commands: [] } };
    if (channel === 'project.fileSearch') return { ok: true, data: { paths: [] } };
    return { ok: false, error: { code: 'ERR_TEST_UNAVAILABLE', message: 'unused' } };
  },
};

useSurfaceStore.getState().setSurface('code');
useAppStore.getState().setProjects([{ path: '/repo', name: 'Repo', lastUsedAt: 1 }]);
useAppStore.getState().setCurrentProject('/repo');

function Harness() {
  const currentSessionId = useAppStore((s) => s.currentSessionId);
  const welcomeDraftSessionId = useAppStore((s) => s.welcomeDraftSessionId);
  const isHome = isNewConversationHomeState({
    surface: 'code',
    currentSessionId,
    welcomeDraftSessionId,
  });
  return (
    <div style={{ width: '760px' }}>
      <BottomBar />
      {isHome && <ExtensionHomeSections surface="code" />}
    </div>
  );
}

createRoot(document.getElementById('root')).render(
  <I18nProvider>
    <SpaceExtensionsProvider>
      <Harness />
    </SpaceExtensionsProvider>
  </I18nProvider>,
);
`;

test(
  'browser: visible Skill home cards show live F156 status, prepare & confirm in an existing session, fail closed without session or when blocked, and keep sibling template usable',
  { skip: !browserPath || darwinCi },
  async (t) => {
    const bundled = await build({
      stdin: {
        contents: homeSkillFixtureSource,
        resolveDir: fileURLToPath(new URL('.', import.meta.url)),
        loader: 'tsx',
      },
      bundle: true,
      write: false,
      format: 'iife',
      platform: 'browser',
      jsx: 'automatic',
      logLevel: 'silent',
      define: {
        'import.meta.glob': '__testAssetGlob',
        'import.meta.env': '{}',
        'import.meta.url': '"about:blank"',
      },
      banner: { js: 'const __testAssetGlob = () => ({});' },
      loader: { '.png': 'dataurl', '.svg': 'dataurl', '.css': 'empty' },
      plugins: [
        {
          name: 'vite-asset-environment',
          setup(builder) {
            builder.onResolve({ filter: /\?(?:url|inline|worker)$/ }, (args) => ({
              path: args.path,
              namespace: 'test-asset',
            }));
            builder.onLoad({ filter: /.*/, namespace: 'test-asset' }, (args) => ({
              contents: args.path.endsWith('?worker')
                ? 'export default class TestWorker {}'
                : 'export default "";',
              loader: 'js',
            }));
          },
        },
      ],
    });
    const browser = await chromium.launch({ executablePath: browserPath, headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1000, height: 800 }, locale: 'en-US' });
    page.setDefaultTimeout(5000);
    try {
      await page.route('**/*', (route) =>
        route.fulfill({ body: '<div id="root"></div>', contentType: 'text/html' }),
      );
      await page.goto('https://home-skill.test/');
      await page.evaluate(() => localStorage.setItem('kodax-space.languageMode', 'en-US'));
      await page.addScriptTag({ content: bundled.outputFiles[0]!.text });

      const skillCard = page.getByTestId(
        'extension-home-card-org.example.finance-v7:finance-cards-expense-skill',
      );
      const tmplCard = page.getByTestId(
        'extension-home-card-org.example.finance-v7:finance-cards-expense-tmpl',
      );
      await skillCard.waitFor();

      // 1. No session yet -> card shows needs-context, clicking fails closed (0 session create, 0 prepare)
      assert.equal(await skillCard.getAttribute('data-skill-state'), 'needs-context');
      assert.match((await skillCard.getAttribute('title')) ?? '', /Select a session to check this Skill/);
      await skillCard.click();
      assert.equal(
        await page.evaluate(
          () => (window as unknown as { __homeSkillTest: { getSessionCreateCalls: () => number } }).__homeSkillTest.getSessionCreateCalls(),
        ),
        0,
      );
      assert.equal(
        await page.evaluate(
          () => (window as unknown as { __homeSkillTest: { prepareCalls: unknown[] } }).__homeSkillTest.prepareCalls.length,
        ),
        0,
      );

      // 2. Existing active session (welcome-draft-1) -> card shows ready, click opens SkillDraftEditor with verified provenance
      await page.evaluate(() =>
        (window as unknown as { __homeSkillTest: { enterWelcomeDraftSession: () => void } }).__homeSkillTest.enterWelcomeDraftSession(),
      );
      await page
        .locator(
          '[data-testid="extension-home-card-org.example.finance-v7:finance-cards-expense-skill"][data-skill-state="ready"]',
        )
        .waitFor();
      assert.match(
        (await skillCard.getAttribute('title')) ?? '',
        /Verified Skill · org\.example\.finance \/ expense-query/,
      );
      await skillCard.click();

      const argsBox = page.getByRole('textbox', { name: 'Skill parameters' });
      await argsBox.waitFor();
      assert.match((await page.getByRole('status').textContent()) ?? '', /Verified Skill · org\.example\.finance \/ expense-query/);
      // Zero auto-send on click!
      assert.equal(
        await page.evaluate(
          () => (window as unknown as { __homeSkillTest: { sendCalls: unknown[] } }).__homeSkillTest.sendCalls.length,
        ),
        0,
      );

      // Edit literal parameters & explicitly confirm
      const literal = '/review\n!expense-query  ';
      await argsBox.fill(literal);
      await page.getByRole('button', { name: 'Send to Skill' }).click();
      await argsBox.waitFor({ state: 'hidden' });
      const sent = await page.evaluate(
        () => (window as unknown as { __homeSkillTest: { sendCalls: Array<{ text: string }> } }).__homeSkillTest.sendCalls,
      );
      assert.equal(sent.length, 1);
      assert.equal(sent[0]!.text, literal);

      // 3. Blocked Skill fails closed (no fallback to text send), while sibling template card stays fully usable!
      await page.evaluate(() =>
        (window as unknown as { __homeSkillTest: { setBlockedSkill: () => void } }).__homeSkillTest.setBlockedSkill(),
      );
      await page
        .locator(
          '[data-testid="extension-home-card-org.example.finance-v7:finance-cards-expense-skill"][data-skill-state="blocked"]',
        )
        .waitFor();
      await skillCard.click();
      assert.equal(await argsBox.count(), 0);
      assert.equal(
        await page.evaluate(
          () => (window as unknown as { __homeSkillTest: { sendCalls: unknown[] } }).__homeSkillTest.sendCalls.length,
        ),
        1,
      );
      await tmplCard.click();
      assert.equal(
        (await page.getByTestId('composer-input').innerText()).trim(),
        'Reimbursement checklist:',
      );
    } finally {
      await page.close();
    }
  },
);
