import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { I18nProvider } from '../../i18n/I18nProvider.js';
import { ExtensionSettingsContent } from './ExtensionSettingsPanel.js';
import {
  ExtensionApplicationMenuPreview,
  ExtensionHomeLayoutPreview,
} from './ExtensionHomeLayoutSettings.js';
import { projectExtensionMenuPreviews } from './extensionMenus.js';
import { EMPTY_HOME_PREFS } from './extensionHomePrefs.js';
import { ExtensionFrame } from './PartnerExtensionView.js';
import {
  createEmptySurfaceHomePrefs,
  SPACE_EXTENSION_FRAME_URL,
} from '@kodax-space/space-ipc-schema';

const browserPath = [
  chromium.executablePath(),
  ...(process.platform === 'darwin'
    ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
    : []),
].find(existsSync);
const darwinCi = process.platform === 'darwin' && Boolean(process.env.CI);

const actions = {
  onInstall: () => undefined,
  onRefresh: () => undefined,
  onSetEnabled: () => undefined,
  onUninstall: () => undefined,
};

test('core extension settings retain an install action when no package is installed', () => {
  const html = renderToStaticMarkup(
    createElement(
      I18nProvider,
      null,
      createElement(ExtensionSettingsContent, {
        snapshot: { extensions: [], uiCatalog: [], loading: false, error: null },
        busy: null,
        actionError: null,
        ...actions,
      }),
    ),
  );
  assert.match(html, /data-testid="extension-install"/);
  assert.match(html, /data-testid="extensions-empty"/);
  assert.doesNotMatch(html, /data-testid="extension-uninstall"/);
});

test('settings show installed identity and lifecycle controls while surfacing errors', () => {
  const html = renderToStaticMarkup(
    createElement(
      I18nProvider,
      null,
      createElement(ExtensionSettingsContent, {
        snapshot: {
          extensions: [
            {
              installationId: '11111111-1111-4111-8111-111111111111',
              id: 'partner-library',
              name: 'Installed package',
              description: 'From an archive',
              version: '1.0.0',
              enabled: false,
              status: 'disabled',
              source: 'user',
              firstInstalledAt: 1,
              installedAt: 1,
              hasView: true,
              commandCount: 0,
              expertCount: 0,
              connectorCount: 0,
            },
            {
              installationId: '22222222-2222-4222-8222-222222222222',
              id: 'kodax.office-essentials',
              name: 'Office Essentials',
              description: 'Quick actions',
              version: '0.1.0',
              enabled: true,
              status: 'invalid',
              statusReason: 'Duplicate extension ID conflict across registries',
              source: 'user',
              firstInstalledAt: 2,
              installedAt: 2,
              hasView: false,
              commandCount: 7,
              expertCount: 0,
              connectorCount: 0,
            },
          ],
          uiCatalog: [],
          loading: false,
          error: null,
        },
        busy: null,
        actionError: 'Failed to uninstall',
        ...actions,
      }),
    ),
  );
  assert.match(html, /Installed package/);
  assert.match(html, /partner-library/);
  assert.match(html, /role="switch" aria-checked="false"/);
  assert.match(html, /data-testid="extension-uninstall"/);
  assert.match(html, /role="alert"/);
  assert.match(html, /Failed to uninstall/);
  assert.match(html, /Duplicate extension ID conflict across registries/);
  assert.match(html, /data-installation-id="22222222-2222-4222-8222-222222222222"/);
});

test('package UI uses only the dedicated opaque sandbox frame, never srcDoc or same-origin', () => {
  const html = renderToStaticMarkup(
    createElement(ExtensionFrame, { html: '<h1>From package</h1>', title: 'Plugin library' }),
  );
  assert.ok(html.includes(`src="${SPACE_EXTENSION_FRAME_URL}"`));
  assert.match(html, /sandbox="allow-scripts"/);
  assert.match(html, /referrerPolicy="no-referrer"/i);
  assert.doesNotMatch(html, /allow-same-origin|allow-popups|allow-forms|srcdoc=/i);
  assert.doesNotMatch(html, /From package/);
});

test('AI authoring buttons render Create with AI, onboarding banner when no declarative pack exists, and Edit with AI only on declarative extensions', () => {
  const emptyHtml = renderToStaticMarkup(
    createElement(
      I18nProvider,
      null,
      createElement(ExtensionSettingsContent, {
        snapshot: { extensions: [], uiCatalog: [], loading: false, error: null },
        busy: null,
        actionError: null,
        ...actions,
        onCreateWithAi: () => undefined,
        onEditWithAi: () => undefined,
      }),
    ),
  );
  assert.match(emptyHtml, /data-testid="extension-create-with-ai"/);
  assert.match(emptyHtml, /data-testid="extensions-ai-banner"/);

  const mixedHtml = renderToStaticMarkup(
    createElement(
      I18nProvider,
      null,
      createElement(ExtensionSettingsContent, {
        snapshot: {
          extensions: [
            {
              installationId: '11111111-1111-4111-8111-111111111111',
              id: 'kodax.partner-library',
              name: 'Partner Library',
              description: 'Sandbox view',
              version: '0.4.0',
              enabled: true,
              status: 'active',
              source: 'bundled',
              firstInstalledAt: 1,
              installedAt: 1,
              hasView: true,
              commandCount: 0,
              expertCount: 1,
              connectorCount: 1,
            },
            {
              installationId: '22222222-2222-4222-8222-222222222222',
              id: 'user.dev-shortcuts',
              name: 'Dev Shortcuts',
              description: 'Declarative buttons',
              version: '0.1.0',
              enabled: true,
              status: 'active',
              source: 'user',
              firstInstalledAt: 2,
              installedAt: 2,
              hasView: false,
              commandCount: 4,
              expertCount: 0,
              connectorCount: 0,
            },
          ],
          uiCatalog: [],
          loading: false,
          error: null,
        },
        busy: null,
        actionError: null,
        ...actions,
        onCreateWithAi: () => undefined,
        onEditWithAi: () => undefined,
      }),
    ),
  );
  assert.match(mixedHtml, /data-testid="extension-create-with-ai"/);
  assert.doesNotMatch(mixedHtml, /data-testid="extensions-ai-banner"/);
  const editButtons = mixedHtml.match(/data-testid="extension-edit-with-ai"/g) ?? [];
  assert.equal(editButtons.length, 1);
});

test('settings render homeLayouts summary, per-surface apply/reset controls, and static placeholder-only preview', () => {
  const digest = 'a'.repeat(64);
  const installationId = '33333333-3333-4333-8333-333333333333';
  const html = renderToStaticMarkup(
    createElement(
      I18nProvider,
      null,
      createElement(ExtensionSettingsContent, {
        snapshot: {
          extensions: [
            {
              installationId,
              id: 'example.brand-home',
              name: 'Brand Home',
              description: 'Zero-command brand layout',
              version: '1.0.0',
              enabled: true,
              status: 'active',
              source: 'user',
              firstInstalledAt: 1,
              installedAt: 1,
              hasView: false,
              commandCount: 0,
              homeLayoutCount: 2,
              manifestSha256: digest,
              expertCount: 0,
              connectorCount: 0,
            },
          ],
          uiCatalog: [
            {
              installationId,
              extensionId: 'example.brand-home',
              extensionName: 'Brand Home',
              extensionVersion: '1.0.0',
              firstInstalledAt: 1,
              installedAt: 1,
              manifestSha256: digest,
              commands: [],
              contributes: {
                composerQuickActions: [],
                composerMenus: [],
                commandPalette: [],
                homeLayouts: [
                  {
                    id: 'office-centered',
                    title: 'Office Centered',
                    layout: 'centered',
                    hero: { title: 'Welcome to Office', description: 'Docs & collaboration' },
                    sections: ['hero', 'composer', 'sharedCards', 'builtIn'],
                    surfaces: ['partner'],
                  },
                  {
                    id: 'dev-compact',
                    title: 'Dev Compact',
                    layout: 'compact',
                    hero: { title: 'Engineering Home' },
                    sections: ['hero', 'composer', 'sharedCards'],
                    surfaces: ['code'],
                  },
                ],
              },
            },
          ],
          loading: false,
          error: null,
        },
        homePrefs: {
          code: createEmptySurfaceHomePrefs('code'),
          partner: {
            ...createEmptySurfaceHomePrefs('partner'),
            revision: 1,
            selectedHomeLayout: {
              installationId,
              extensionId: 'example.brand-home',
              layoutId: 'office-centered',
              manifestSha256: digest,
            },
          },
        },
        busy: null,
        actionError: null,
        ...actions,
        onEditWithAi: () => undefined,
        onApplyHomeLayout: () => undefined,
        onResetHomeDefault: () => undefined,
      }),
    ),
  );

  // Summary bar shows per-surface status and reset buttons
  assert.match(html, /data-testid="home-layout-summary"/);
  assert.match(html, /data-testid="home-layout-reset-code"/);
  assert.match(html, /data-testid="home-layout-reset-partner"/);
  // Zero-command v7 layout pack must NOT expose a dead Edit with AI button (proposals.ts supports v5/v6 only)
  assert.doesNotMatch(html, /data-testid="extension-edit-with-ai"/);
  // Per-layout preview & surface-scoped Apply buttons
  assert.match(html, /data-testid="home-layout-preview-example\.brand-home-office-centered"/);
  assert.match(html, /data-testid="home-layout-apply-partner-example\.brand-home-office-centered"/);
  assert.doesNotMatch(html, /data-testid="home-layout-apply-code-example\.brand-home-office-centered"/);
  assert.match(html, /data-testid="home-layout-apply-code-example\.brand-home-dev-compact"/);
  assert.doesNotMatch(html, /data-testid="home-layout-apply-partner-example\.brand-home-dev-compact"/);

  // Static placeholder-only preview renders wireframe without live draft or business data
  const previewHtml = renderToStaticMarkup(
    createElement(
      I18nProvider,
      null,
      createElement(ExtensionHomeLayoutPreview, {
        option: {
          installationId,
          extensionId: 'example.brand-home',
          extensionName: 'Brand Home',
          manifestSha256: digest,
          layout: {
            id: 'office-centered',
            title: 'Office Centered',
            layout: 'centered',
            hero: { title: 'Welcome to Office', description: 'Docs & collaboration' },
            sections: ['hero', 'composer', 'sharedCards', 'builtIn'],
            surfaces: ['partner'],
          },
          featuredCardCount: 0,
          surfaces: ['partner'],
        },
        prefs: EMPTY_HOME_PREFS,
        busy: null,
        onClose: () => undefined,
        onApply: () => undefined,
      }),
    ),
  );
  assert.match(previewHtml, /data-testid="home-layout-preview-panel"/);
  assert.match(previewHtml, /data-testid="preview-section-hero"/);
  assert.match(previewHtml, /data-testid="preview-section-composer"/);
  assert.match(previewHtml, /data-testid="preview-section-sharedCards"/);
  assert.match(previewHtml, /data-testid="preview-section-builtIn"/);
  assert.match(previewHtml, /Welcome to Office/);
});

test('settings render read-only applicationMenus group and command preview with zero execute buttons', () => {
  const installationId = '44444444-4444-4444-8444-444444444444';
  const html = renderToStaticMarkup(
    createElement(
      I18nProvider,
      null,
      createElement(ExtensionSettingsContent, {
        snapshot: {
          extensions: [
            {
              installationId,
              id: 'example.sales-menus',
              name: '销售菜单包',
              description: '仅应用菜单',
              version: '1.0.0',
              enabled: true,
              status: 'active',
              source: 'user',
              firstInstalledAt: 1,
              installedAt: 1,
              hasView: false,
              commandCount: 2,
              applicationMenuCount: 1,
              expertCount: 0,
              connectorCount: 0,
            },
          ],
          uiCatalog: [
            {
              installationId,
              extensionId: 'example.sales-menus',
              extensionName: '销售菜单包',
              extensionVersion: '1.0.0',
              firstInstalledAt: 1,
              installedAt: 1,
              commands: [
                {
                  id: 'follow-up',
                  title: '客户跟进',
                  action: { type: 'composer.insertText', text: '跟进模板' },
                },
                {
                  id: 'quote-skill',
                  title: '核对报价',
                  action: {
                    type: 'composer.prepareSkill',
                    target: { kind: 'skill', provider: 'org.sales', key: 'quote' },
                    text: '核对报价',
                  },
                },
              ],
              contributes: {
                composerQuickActions: [],
                composerMenus: [],
                commandPalette: [],
                applicationMenus: [
                  {
                    id: 'clients',
                    title: '客户管理',
                    surfaces: ['partner'],
                    commands: ['follow-up', 'quote-skill'],
                  },
                ],
              },
            },
          ],
          loading: false,
          error: null,
        },
        busy: null,
        actionError: null,
        ...actions,
      }),
    ),
  );

  assert.match(html, /data-testid="extension-application-menus-preview"/);
  assert.match(html, /data-testid="extension-menu-preview-group-clients"/);
  assert.match(html, /客户管理/);
  assert.match(html, /客户跟进/);
  assert.match(html, /核对报价/);
  // Render the preview component directly and verify it contains ZERO interactive <button> elements (strictly read-only!)
  const menuGroups = projectExtensionMenuPreviews([
    {
      installationId,
      extensionId: 'example.sales-menus',
      extensionName: '销售菜单包',
      extensionVersion: '1.0.0',
      firstInstalledAt: 1,
      installedAt: 1,
      commands: [
        {
          id: 'follow-up',
          title: '客户跟进',
          action: { type: 'composer.insertText', text: '跟进模板' },
        },
        {
          id: 'quote-skill',
          title: '核对报价',
          action: {
            type: 'composer.prepareSkill',
            target: { kind: 'skill', provider: 'org.sales', key: 'quote' },
            text: '核对报价',
          },
        },
      ],
      contributes: {
        composerQuickActions: [],
        composerMenus: [],
        commandPalette: [],
        applicationMenus: [
          {
            id: 'clients',
            title: '客户管理',
            surfaces: ['partner'],
            commands: ['follow-up', 'quote-skill'],
          },
        ],
      },
    },
  ]).get(installationId)!;
  const previewOnlyHtml = renderToStaticMarkup(
    createElement(
      I18nProvider,
      null,
      createElement(ExtensionApplicationMenuPreview, { groups: menuGroups }),
    ),
  );
  assert.equal(/<button\b/i.test(previewOnlyHtml), false);
});

const organizeSettingsBrowserFixture = `
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nProvider } from '../../i18n/I18nProvider.tsx';
import { useAppStore } from '../../store/appStore.ts';
import { useSurfaceStore } from '../../store/surface.ts';
import { BottomBar } from '../../shell/BottomBar.tsx';
import { SpaceExtensionsProvider, useSpaceExtensions } from './SpaceExtensionsProvider.tsx';
import { ExtensionSettingsPanel } from './ExtensionSettingsPanel.tsx';
import { ExtensionHomeSections } from './ExtensionHomeSections.tsx';
import { ExtensionTitlebarMenu } from './ExtensionTitlebarMenu.tsx';
import { useLiveHomeComposition } from './ExtensionHomeLayout.tsx';

const digestA = '${'a'.repeat(64)}';
const digestB = '${'b'.repeat(64)}';

const extA = {
  installationId: '11111111-1111-4111-8111-111111111111',
  id: 'org.alpha.sales',
  name: 'Sales Helper',
  description: 'Alpha pack',
  version: '1.0.0',
  enabled: true,
  status: 'active',
  source: 'user',
  firstInstalledAt: 100,
  installedAt: 100,
  hasView: false,
  commandCount: 2,
  homeLayoutCount: 1,
  applicationMenuCount: 1,
  manifestSha256: digestA,
  expertCount: 0,
  connectorCount: 0,
};
const extB = {
  installationId: '22222222-2222-4222-8222-222222222222',
  id: 'org.beta.sales',
  name: 'Sales Helper',
  description: 'Beta pack',
  version: '1.0.0',
  enabled: true,
  status: 'active',
  source: 'user',
  firstInstalledAt: 200,
  installedAt: 200,
  hasView: false,
  commandCount: 1,
  applicationMenuCount: 1,
  manifestSha256: digestB,
  expertCount: 0,
  connectorCount: 0,
};

const catalogA = {
  installationId: extA.installationId,
  extensionId: extA.id,
  extensionName: extA.name,
  extensionVersion: extA.version,
  firstInstalledAt: 100,
  installedAt: 100,
  manifestSha256: digestA,
  commands: [
    { id: 'follow-up', title: 'Follow Up', description: 'Alpha follow-up', action: { type: 'composer.insertText', text: 'Alpha follow-up\\n' } },
    { id: 'summary', title: 'Summary', description: 'Alpha summary', action: { type: 'composer.insertText', text: 'Alpha summary\\n' } },
  ],
  contributes: {
    composerQuickActions: [],
    composerMenus: [],
    commandPalette: [],
    homeSections: [{ id: 'leads', title: 'Alpha Leads', commands: ['follow-up', 'summary'] }],
    homeLayouts: [
      {
        id: 'alpha-home',
        title: 'Alpha Home',
        layout: 'centered',
        hero: { title: 'Alpha Brand Hero' },
        sections: ['hero', 'composer', 'sharedCards', 'builtIn'],
      },
    ],
    applicationMenus: [{ id: 'clients', title: 'Alpha Clients', commands: ['follow-up', 'summary'] }],
  },
};
const catalogB = {
  installationId: extB.installationId,
  extensionId: extB.id,
  extensionName: extB.name,
  extensionVersion: extB.version,
  firstInstalledAt: 200,
  installedAt: 200,
  manifestSha256: digestB,
  commands: [
    { id: 'follow-up', title: 'Follow Up', description: 'Beta follow-up', action: { type: 'composer.insertText', text: 'Beta follow-up\\n' } },
  ],
  contributes: {
    composerQuickActions: [],
    composerMenus: [],
    commandPalette: [],
    homeSections: [{ id: 'deals', title: 'Beta Deals', commands: ['follow-up'] }],
    applicationMenus: [{ id: 'deals-menu', title: 'Beta Deals Menu', commands: ['follow-up'] }],
  },
};

const emptySurface = (surface) => ({
  surface,
  revision: 0,
  selectedHomeLayout: null,
  minimalMode: false,
  hiddenEntries: [],
  sectionOrder: { homeSections: [], applicationMenus: [] },
  itemOrder: { homeSections: [], applicationMenus: [] },
});

let prefs = {
  code: {
    ...emptySurface('code'),
    revision: 1,
    selectedHomeLayout: {
      installationId: extA.installationId,
      extensionId: extA.id,
      layoutId: 'alpha-home',
      manifestSha256: digestA,
    },
  },
  partner: emptySurface('partner'),
};

const prefsListeners = new Set();
window.__simulateRemoteWindowWrite = () => {
  // Another window increments code revision without notifying this window yet
  prefs = {
    ...prefs,
    code: {
      ...prefs.code,
      revision: prefs.code.revision + 1,
    },
  };
};
window.__getPrefs = () => prefs;
window.__getExtensions = () => [extA, extB];

function broadcast(surface) {
  const payload = { surface, revision: prefs[surface].revision, prefs: structuredClone(prefs) };
  for (const cb of prefsListeners) cb(payload);
}

window.kodaxSpace = {
  platform: 'win32',
  on: (channel, cb) => {
    if (channel === 'extension.homePrefs.changed') {
      prefsListeners.add(cb);
      return () => prefsListeners.delete(cb);
    }
    return () => {};
  },
  invoke: async (channel, input) => {
    if (channel === 'space.extensions.list') return { ok: true, data: { extensions: [extA, extB] } };
    if (channel === 'space.extensions.uiCatalog') return { ok: true, data: { entries: [catalogA, catalogB] } };
    if (channel === 'extension.homePrefs.get') return { ok: true, data: { prefs: structuredClone(prefs) } };
    if (channel === 'extension.homePrefs.set') {
      const cur = prefs[input.surface];
      if (cur.revision !== input.expectedRevision) {
        return { ok: false, error: { code: 'HANDLER_ERROR', message: 'Home preferences revision conflict on ' + input.surface } };
      }
      prefs = { ...prefs, [input.surface]: { ...cur, revision: cur.revision + 1, selectedHomeLayout: input.selectedHomeLayout } };
      broadcast(input.surface);
      return { ok: true, data: { surfacePrefs: structuredClone(prefs[input.surface]), prefs: structuredClone(prefs) } };
    }
    if (channel === 'extension.homePrefs.resetDefault') {
      const cur = prefs[input.surface];
      if (cur.revision !== input.expectedRevision) {
        return { ok: false, error: { code: 'HANDLER_ERROR', message: 'Home preferences revision conflict on ' + input.surface } };
      }
      prefs = { ...prefs, [input.surface]: { ...cur, revision: cur.revision + 1, selectedHomeLayout: null } };
      broadcast(input.surface);
      return { ok: true, data: { surfacePrefs: structuredClone(prefs[input.surface]), prefs: structuredClone(prefs) } };
    }
    if (channel === 'extension.homePrefs.setMinimalMode') {
      const cur = prefs[input.surface];
      if (cur.revision !== input.expectedRevision) {
        return { ok: false, error: { code: 'HANDLER_ERROR', message: 'Home preferences revision conflict on ' + input.surface } };
      }
      prefs = {
        ...prefs,
        [input.surface]: {
          ...cur,
          revision: cur.revision + 1,
          minimalMode: input.minimalMode,
          selectedHomeLayout: input.minimalMode ? null : cur.selectedHomeLayout,
        },
      };
      broadcast(input.surface);
      return { ok: true, data: { surfacePrefs: structuredClone(prefs[input.surface]), prefs: structuredClone(prefs) } };
    }
    if (channel === 'extension.homePrefs.update') {
      const cur = prefs[input.surface];
      if (cur.revision !== input.expectedRevision) {
        return { ok: false, error: { code: 'HANDLER_ERROR', message: 'Home preferences revision conflict on ' + input.surface } };
      }
      prefs = {
        ...prefs,
        [input.surface]: {
          ...cur,
          revision: cur.revision + 1,
          ...(input.hiddenEntries !== undefined ? { hiddenEntries: input.hiddenEntries } : {}),
          ...(input.sectionOrder !== undefined ? { sectionOrder: input.sectionOrder } : {}),
          ...(input.itemOrder !== undefined ? { itemOrder: input.itemOrder } : {}),
        },
      };
      broadcast(input.surface);
      return { ok: true, data: { surfacePrefs: structuredClone(prefs[input.surface]), prefs: structuredClone(prefs) } };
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

function LiveWorkspaceHarness() {
  const { snapshot, homePrefsSnapshot } = useSpaceExtensions();
  const [menuOpen, setMenuOpen] = useState(false);
  const { composition } = useLiveHomeComposition('code', false);
  return (
    <div style={{ width: '960px' }}>
      <div data-testid="live-titlebar-area">
        <ExtensionTitlebarMenu
          isMac={false}
          uiCatalog={snapshot.uiCatalog}
          surface="code"
          eligible={true}
          surfacePrefs={homePrefsSnapshot.prefs.code}
          open={menuOpen}
          onOpenChange={setMenuOpen}
          onSelectCommand={() => undefined}
        />
      </div>
      <div data-testid="live-home-mode">{composition.mode}</div>
      <div data-testid="live-composer-slot">
        <BottomBar />
      </div>
      <ExtensionHomeSections surface="code" sections={composition.sharedSections} />
      <ExtensionSettingsPanel active={true} />
    </div>
  );
}

createRoot(document.getElementById('root')).render(
  <I18nProvider>
    <SpaceExtensionsProvider>
      <LiveWorkspaceHarness />
    </SpaceExtensionsProvider>
  </I18nProvider>,
);
`;

test(
  'browser: Settings organize UI supports hide, restore, move up/down, minimal toggle preserving preferences without remounting BottomBar, and displays conflict notice',
  { skip: !browserPath || darwinCi },
  async (t) => {
    const bundled = await build({
      stdin: {
        contents: organizeSettingsBrowserFixture,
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
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 }, locale: 'en-US' });
    page.setDefaultTimeout(5000);
    try {
      await page.route('**/*', (route) =>
        route.fulfill({ body: '<div id="root"></div>', contentType: 'text/html' }),
      );
      await page.goto('https://settings-organize.test/');
      await page.evaluate(() => localStorage.setItem('kodax-space.languageMode', 'en-US'));
      await page.addScriptTag({ content: bundled.outputFiles[0]!.text });

      // Wait for organize UI and live home cards
      await page.getByTestId('home-organize-panel').waitFor();
      await page.getByTestId('extension-home-card-org.alpha.sales:leads-follow-up').waitFor();
      await page.getByTestId('extension-home-card-org.beta.sales:deals-follow-up').waitFor();

      // Mark persistent composer DOM node
      await page.evaluate(() => {
        const el = document.querySelector('[data-testid="composer-input"]') as HTMLElement & {
          __marker?: string;
        };
        el.__marker = 'single-composer';
      });

      // Same-title items from two packs are distinguished by source label in Settings
      const organizeText = await page.getByTestId('home-organize-panel').textContent();
      assert.match(organizeText ?? '', /Sales Helper \(org\.alpha\.sales\)/);
      assert.match(organizeText ?? '', /Sales Helper \(org\.beta\.sales\)/);

      // 1. Move Beta group UP above Alpha group -> live home section DOM order flips
      await page.getByTestId('organize-group-up-homeSections-org.beta.sales-deals').click();
      await page.waitForFunction(() => {
        const sections = Array.from(
          document.querySelectorAll('[data-testid^="extension-home-section-"]'),
        ).map((el) => el.getAttribute('data-testid'));
        return (
          sections[0] === 'extension-home-section-org.beta.sales:deals' &&
          sections[1] === 'extension-home-section-org.alpha.sales:leads'
        );
      });

      // 2. Move 'Summary' UP above 'Follow Up' inside Alpha -> card order flips
      await page.getByTestId('organize-item-up-homeSections-org.alpha.sales-leads-summary').click();
      await page.waitForFunction(() => {
        const alphaCards = Array.from(
          document.querySelectorAll(
            '[data-testid="extension-home-section-org.alpha.sales:leads"] [data-command-id]',
          ),
        ).map((el) => el.getAttribute('data-command-id'));
        return alphaCards[0] === 'summary' && alphaCards[1] === 'follow-up';
      });

      // 3. Hide Alpha's 'Follow Up' card in homeSections -> removed from home cards,
      //    Beta's same-title 'Follow Up' remains, AND Alpha's 'Follow Up' stays in applicationMenus!
      await page.getByTestId('organize-item-hide-homeSections-org.alpha.sales-leads-follow-up').click();
      await page
        .getByTestId('extension-home-card-org.alpha.sales:leads-follow-up')
        .waitFor({ state: 'detached' });
      assert.equal(
        await page.getByTestId('extension-home-card-org.beta.sales:deals-follow-up').isVisible(),
        true,
      );
      await page.getByTestId('titlebar-extensions-menu-trigger').click();
      assert.equal(
        await page.getByTestId('titlebar-extension-cmd-org.alpha.sales-follow-up').isVisible(),
        true,
      );
      await page.keyboard.press('Escape');

      // 4. Enable Restore Minimal -> clears custom layout, hides all home cards & titlebar menu,
      //    keeps BottomBar un-remounted, and preserves hiddenEntries & sectionOrder!
      await page.getByTestId('home-minimal-enable-code').click();
      await page.getByTestId('extension-home-sections').waitFor({ state: 'detached' });
      await page.getByTestId('titlebar-extensions-menu-trigger').waitFor({ state: 'detached' });
      assert.equal(await page.getByTestId('live-home-mode').textContent(), 'default');
      assert.equal(
        await page.evaluate(() => {
          const el = document.querySelector('[data-testid="composer-input"]') as HTMLElement & {
            __marker?: string;
          };
          return el.__marker;
        }),
        'single-composer',
      );

      // 5. Show extension entries (exit minimal) -> restores Beta-first order & Alpha follow-up still hidden,
      //    while home layout remains built-in 'default'!
      await page.getByTestId('home-minimal-disable-code').click();
      await page.getByTestId('extension-home-card-org.beta.sales:deals-follow-up').waitFor();
      assert.equal(await page.getByTestId('live-home-mode').textContent(), 'default');
      assert.equal(
        await page.getByTestId('extension-home-card-org.alpha.sales:leads-follow-up').count(),
        0,
      );

      // 6. Expand collapsible hidden items list and restore Alpha's 'Follow Up' card
      await page.getByTestId('organize-hidden-toggle-homeSections').click();
      await page
        .getByTestId(
          'organize-restore-homeSections-11111111-1111-4111-8111-111111111111-leads-follow-up',
        )
        .click();
      await page.getByTestId('extension-home-card-org.alpha.sales:leads-follow-up').waitFor();

      // 7. Concurrent modification from another window -> displays localized conflict notice
      await page.evaluate(() =>
        (window as unknown as { __simulateRemoteWindowWrite: () => void }).__simulateRemoteWindowWrite(),
      );
      await page.getByTestId('home-minimal-enable-code').click();
      const conflictNotice = page.getByTestId('home-prefs-conflict-notice');
      await conflictNotice.waitFor();
      assert.equal(await page.getByTestId('extension-home-sections').isVisible(), true);
    } finally {
      await page.close();
    }
  },
);
