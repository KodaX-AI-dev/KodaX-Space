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
