import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const browserPath = [
  chromium.executablePath(),
  ...(process.platform === 'darwin'
    ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
    : []),
].find(existsSync);
const darwinCi = process.platform === 'darwin' && Boolean(process.env.CI);

// Minimal valid 1x1 PNG data URL (matches host-sanitized format)
const BRAND_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const recoveryFixtureSource = `
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nProvider } from '../../i18n/I18nProvider.tsx';
import { useAppStore } from '../../store/appStore.ts';
import { useSurfaceStore } from '../../store/surface.ts';
import { BottomBar } from '../../shell/BottomBar.tsx';
import { SpaceExtensionsProvider, useSpaceExtensions } from './SpaceExtensionsProvider.tsx';
import {
  ExtensionHomeAfterComposer,
  ExtensionHomeBeforeComposer,
  useLiveHomeComposition,
} from './ExtensionHomeLayout.tsx';
import { ExtensionTitlebarMenu } from './ExtensionTitlebarMenu.tsx';
import { useExtensionMenuBridge } from './useExtensionMenuBridge.ts';

const DIGEST_V1 = '${'a'.repeat(64)}';
const DIGEST_V2 = '${'c'.repeat(64)}';
const SIBLING_DIGEST = '${'b'.repeat(64)}';

const officeExtV1 = {
  installationId: '11111111-1111-4111-8111-111111111111',
  id: 'example.office-home',
  name: 'Office Home',
  description: 'Branded office workspace',
  version: '1.0.0',
  enabled: true,
  status: 'active',
  source: 'user',
  firstInstalledAt: 100,
  installedAt: 100,
  hasView: false,
  commandCount: 1,
  homeLayoutCount: 1,
  applicationMenuCount: 1,
  manifestSha256: DIGEST_V1,
  expertCount: 0,
  connectorCount: 0,
};

const officeExtV2 = {
  ...officeExtV1,
  installationId: '22222222-2222-4222-8222-222222222222',
  version: '2.0.0',
  enabled: false,
  status: 'disabled',
  installedAt: 200,
  manifestSha256: DIGEST_V2,
};

const siblingExt = {
  installationId: '99999999-9999-4999-8999-999999999999',
  id: 'example.sibling-sales',
  name: 'Sales Helper',
  description: 'Sibling pack cards and menu',
  version: '1.0.0',
  enabled: true,
  status: 'active',
  source: 'user',
  firstInstalledAt: 150,
  installedAt: 150,
  hasView: false,
  commandCount: 1,
  applicationMenuCount: 1,
  manifestSha256: SIBLING_DIGEST,
  expertCount: 0,
  connectorCount: 0,
};

function makeOfficeCatalog(ext) {
  return {
    installationId: ext.installationId,
    extensionId: ext.id,
    extensionName: ext.name,
    extensionVersion: ext.version,
    firstInstalledAt: ext.firstInstalledAt,
    installedAt: ext.installedAt,
    manifestSha256: ext.manifestSha256,
    brandImageDataUrl: '${BRAND_DATA_URL}',
    commands: [
      {
        id: 'weekly-brief',
        title: 'Weekly Brief',
        description: 'Prepare weekly brief',
        action: { type: 'composer.insertText', text: ' [OFFICE-BRIEF]' },
      },
    ],
    contributes: {
      composerQuickActions: [],
      composerMenus: [],
      commandPalette: [],
      homeSections: [{ id: 'office-featured', title: 'Office Featured', commands: ['weekly-brief'] }],
      homeLayouts: [
        {
          id: 'office-centered',
          title: 'Office Centered',
          layout: 'centered',
          hero: {
            title: 'Enterprise Office Home',
            description: 'Branded offline layout',
            image: { path: 'assets/brand.png', sha256: '${'d'.repeat(64)}' },
          },
          sections: ['hero', 'composer', 'featured', 'sharedCards', 'builtIn'],
          featured: 'office-featured',
        },
      ],
      applicationMenus: [{ id: 'office-tools', title: 'Office Tools', commands: ['weekly-brief'] }],
    },
  };
}

const siblingCatalog = {
  installationId: siblingExt.installationId,
  extensionId: siblingExt.id,
  extensionName: siblingExt.name,
  extensionVersion: siblingExt.version,
  firstInstalledAt: siblingExt.firstInstalledAt,
  installedAt: siblingExt.installedAt,
  manifestSha256: SIBLING_DIGEST,
  commands: [
    {
      id: 'quick-pitch',
      title: 'Quick Pitch',
      description: 'Sibling sales pitch',
      action: { type: 'composer.insertText', text: ' [SIBLING-PITCH]' },
    },
  ],
  contributes: {
    composerQuickActions: [],
    composerMenus: [],
    commandPalette: [],
    homeSections: [{ id: 'sales-work', title: 'Sales Work', commands: ['quick-pitch'] }],
    applicationMenus: [{ id: 'sales-tools', title: 'Sales Tools', commands: ['quick-pitch'] }],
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

let activeExtensions = [officeExtV1, siblingExt];
let activeCatalog = [makeOfficeCatalog(officeExtV1), siblingCatalog];
let prefs = {
  code: emptySurface('code'),
  partner: {
    ...emptySurface('partner'),
    revision: 1,
    selectedHomeLayout: {
      installationId: officeExtV1.installationId,
      extensionId: officeExtV1.id,
      layoutId: 'office-centered',
      manifestSha256: officeExtV1.manifestSha256,
    },
  },
};

const extListeners = new Set();
const prefsListeners = new Set();
const menuDispatchListeners = new Set();
let lastContextGeneration = 1;

function emitExtensions() {
  for (const cb of extListeners) cb({ extensions: activeExtensions });
}

function clearPartnerLayoutAndEmit() {
  prefs = {
    ...prefs,
    partner: {
      ...prefs.partner,
      revision: prefs.partner.revision + 1,
      selectedHomeLayout: null,
    },
  };
  for (const cb of prefsListeners) {
    cb({ surface: 'partner', revision: prefs.partner.revision, prefs });
  }
}

function selectPartnerLayoutAndEmit(ext) {
  prefs = {
    ...prefs,
    partner: {
      ...prefs.partner,
      revision: prefs.partner.revision + 1,
      selectedHomeLayout: {
        installationId: ext.installationId,
        extensionId: ext.id,
        layoutId: 'office-centered',
        manifestSha256: ext.manifestSha256,
      },
    },
  };
  for (const cb of prefsListeners) {
    cb({ surface: 'partner', revision: prefs.partner.revision, prefs });
  }
}

window.__disableOffice = () => {
  activeExtensions = [{ ...officeExtV1, enabled: false, status: 'disabled' }, siblingExt];
  activeCatalog = [siblingCatalog];
  clearPartnerLayoutAndEmit();
  emitExtensions();
};

window.__reenableOfficeV1 = () => {
  activeExtensions = [officeExtV1, siblingExt];
  activeCatalog = [makeOfficeCatalog(officeExtV1), siblingCatalog];
  emitExtensions();
};

window.__reselectOfficeV1 = () => {
  selectPartnerLayoutAndEmit(officeExtV1);
};

window.__corruptOffice = () => {
  activeExtensions = [
    { ...officeExtV1, status: 'invalid', statusReason: 'Extension brand image is corrupted' },
    siblingExt,
  ];
  activeCatalog = [siblingCatalog];
  clearPartnerLayoutAndEmit();
  emitExtensions();
};

window.__restoreAndReselectOfficeV1 = () => {
  activeExtensions = [officeExtV1, siblingExt];
  activeCatalog = [makeOfficeCatalog(officeExtV1), siblingCatalog];
  emitExtensions();
  selectPartnerLayoutAndEmit(officeExtV1);
};

window.__replaceOfficeWithV2 = () => {
  activeExtensions = [officeExtV2, siblingExt];
  activeCatalog = [siblingCatalog];
  clearPartnerLayoutAndEmit();
  emitExtensions();
};

window.__enableOfficeV2 = () => {
  const activeV2 = { ...officeExtV2, enabled: true, status: 'active' };
  activeExtensions = [activeV2, siblingExt];
  activeCatalog = [makeOfficeCatalog(activeV2), siblingCatalog];
  emitExtensions();
};

window.__selectOfficeV2 = () => {
  selectPartnerLayoutAndEmit(officeExtV2);
};

window.__uninstallOffice = () => {
  activeExtensions = [siblingExt];
  activeCatalog = [siblingCatalog];
  clearPartnerLayoutAndEmit();
  emitExtensions();
};

window.__sendStaleOfficeDispatch = (installationId, installedAt) => {
  const payload = {
    dispatchId: crypto.randomUUID(),
    menuRevision: 1,
    installationId,
    installedAt,
    commandId: 'weekly-brief',
    expectedContextGeneration: lastContextGeneration,
    expectedSurface: 'partner',
    expectedSessionId: null,
  };
  for (const cb of menuDispatchListeners) cb(payload);
};

window.kodaxSpace = {
  platform: 'win32',
  on: (channel, cb) => {
    if (channel === 'space.extensions.changed') {
      extListeners.add(cb);
      return () => extListeners.delete(cb);
    }
    if (channel === 'extension.homePrefs.changed') {
      prefsListeners.add(cb);
      return () => prefsListeners.delete(cb);
    }
    if (channel === 'extension.menuDispatch') {
      menuDispatchListeners.add(cb);
      return () => menuDispatchListeners.delete(cb);
    }
    return () => {};
  },
  invoke: async (channel, input) => {
    if (channel === 'space.extensions.list') return { ok: true, data: { extensions: activeExtensions } };
    if (channel === 'space.extensions.uiCatalog') return { ok: true, data: { entries: activeCatalog } };
    if (channel === 'extension.homePrefs.get') return { ok: true, data: { prefs } };
    if (channel === 'extension.menuContext.update') {
      lastContextGeneration = input.contextGeneration;
      return { ok: true, data: { accepted: true, menuRevision: 1 } };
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

function RecoveryHarness() {
  const { catalog, snapshot, homePrefsSnapshot } = useSpaceExtensions();
  const [menuOpen, setMenuOpen] = useState(false);
  const [showBuiltInOverride, setShowBuiltInOverride] = useState(false);
  const { composition, resetDefault } = useLiveHomeComposition('partner', false);
  const menuBridge = useExtensionMenuBridge({
    catalog,
    getSurfacePrefs: (s) => homePrefsSnapshot.prefs[s],
    surface: 'partner',
    sessionId: null,
    projectRoot: '/repo',
    eligibility: {
      settingsOpen: false,
      automationsOpen: false,
      visibleExtensionOpen: false,
      connectorDialogOpen: false,
      wikiPopoutOpen: false,
      rightSidebarWorkspaceMode: false,
      commandPaletteOpen: false,
      helpOverlayOpen: false,
      permissionModalOpen: false,
      confirmDialogOpen: false,
      proposalDialogOpen: false,
      composerEditable: true,
    },
  });

  return (
    <div style={{ width: '900px' }}>
      <div data-testid="titlebar-slot">
        <ExtensionTitlebarMenu
          isMac={false}
          uiCatalog={snapshot.uiCatalog}
          surface="partner"
          eligible={menuBridge.eligible}
          surfacePrefs={homePrefsSnapshot.prefs.partner}
          open={menuOpen}
          onOpenChange={setMenuOpen}
          onSelectCommand={menuBridge.dispatchTitlebarCommand}
        />
      </div>
      {composition.mode === 'default' && (
        <div data-testid="default-home-marker">Built-in Partner Welcome</div>
      )}
      <ExtensionHomeBeforeComposer surface="partner" composition={composition} />
      <div data-testid="composer-slot">
        <BottomBar />
      </div>
      <ExtensionHomeAfterComposer
        surface="partner"
        composition={composition}
        builtInContent={<div data-testid="builtin-starters">Built-in Starters</div>}
        showBuiltInOverride={showBuiltInOverride}
        onToggleBuiltInOverride={() => setShowBuiltInOverride((v) => !v)}
        onResetDefault={resetDefault}
      />
    </div>
  );
}

createRoot(document.getElementById('root')).render(
  <I18nProvider>
    <SpaceExtensionsProvider>
      <RecoveryHarness />
    </SpaceExtensionsProvider>
  </I18nProvider>,
);
`;

test(
  'T7 live UI recovery: disabling, corrupting, replacing, or uninstalling an active v7 custom home pack immediately falls back to default home, drops its menu, rejects stale dispatch, and preserves sibling pack and composer draft/focus/DOM identity',
  { skip: !browserPath || darwinCi },
  async (t) => {
    const bundled = await build({
      stdin: {
        contents: recoveryFixtureSource,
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
      await page.goto('https://lifecycle-recovery.test/');
      await page.evaluate(() => localStorage.setItem('kodax-space.languageMode', 'en-US'));
      await page.addScriptTag({ content: bundled.outputFiles[0]!.text });

      // Initial active state: custom home hero + brand image + sibling card + both titlebar menu items
      await page.getByTestId('extension-home-hero').waitFor();
      await page.getByTestId('extension-home-hero-brand-image').waitFor();
      await page.getByTestId('extension-home-card-example.sibling-sales:sales-work-quick-pitch').waitFor();

      // Type a draft into composer, keep focus, and stamp DOM identity marker
      const composer = page.getByTestId('composer-input');
      await composer.click();
      await composer.fill('My unsent quarterly review draft');
      await page.evaluate(() => {
        const el = document.querySelector('[data-testid="composer-input"]') as HTMLElement & {
          __composerIdentity?: string;
        };
        el.__composerIdentity = 'live-composer';
        el.focus();
      });

      const assertComposerPreserved = async (expectedText: string): Promise<void> => {
        assert.equal((await composer.innerText()).trim(), expectedText);
        const state = await page.evaluate(() => {
          const el = document.querySelector('[data-testid="composer-input"]') as HTMLElement & {
            __composerIdentity?: string;
          };
          return {
            identity: el?.__composerIdentity ?? null,
            focused: document.activeElement === el,
          };
        });
        assert.equal(state.identity, 'live-composer');
        assert.equal(state.focused, true);
      };

      const assertFallbackAndSiblingIntact = async (staleInstId: string, staleInstalledAt: number) => {
        await page.getByTestId('extension-home-hero').waitFor({ state: 'detached' });
        await page.getByTestId('default-home-marker').waitFor();
        await page.getByTestId('extension-home-card-example.sibling-sales:sales-work-quick-pitch').waitFor();

        // Stale menu dispatch for deactivated office pack writes ZERO text to composer
        await page.evaluate(
          ([instId, ts]) =>
            (
              window as unknown as {
                __sendStaleOfficeDispatch: (id: string, installedAt: number) => void;
              }
            ).__sendStaleOfficeDispatch(instId, ts),
          [staleInstId, staleInstalledAt] as const,
        );
        await assertComposerPreserved('My unsent quarterly review draft');

        // Open titlebar menu: office command is gone, sibling command is present
        const trigger = page.getByTestId('titlebar-extensions-menu-trigger');
        await trigger.click();
        assert.equal(
          await page.getByTestId('titlebar-extension-cmd-example.office-home-weekly-brief').count(),
          0,
        );
        await page.getByTestId('titlebar-extension-cmd-example.sibling-sales-quick-pitch').waitFor();
        await trigger.click(); // close menu
      };

      // 1. DISABLE active home pack -> immediate fallback, zero resurrection on re-enable
      await page.evaluate(() =>
        (window as unknown as { __disableOffice: () => void }).__disableOffice(),
      );
      await assertFallbackAndSiblingIntact('11111111-1111-4111-8111-111111111111', 100);

      await page.evaluate(() =>
        (window as unknown as { __reenableOfficeV1: () => void }).__reenableOfficeV1(),
      );
      await page.getByTestId('default-home-marker').waitFor();
      assert.equal(await page.getByTestId('extension-home-hero').count(), 0);
      await assertComposerPreserved('My unsent quarterly review draft');

      // 2. CORRUPT active home pack -> immediate fallback, sibling & composer preserved
      await page.evaluate(() =>
        (window as unknown as { __reselectOfficeV1: () => void }).__reselectOfficeV1(),
      );
      await page.getByTestId('extension-home-hero-brand-image').waitFor();
      await page.evaluate(() =>
        (window as unknown as { __corruptOffice: () => void }).__corruptOffice(),
      );
      await assertFallbackAndSiblingIntact('11111111-1111-4111-8111-111111111111', 100);

      // 3. REPLACE active home pack with v2 -> immediate fallback, no resurrection on enable
      await page.evaluate(() =>
        (window as unknown as { __restoreAndReselectOfficeV1: () => void }).__restoreAndReselectOfficeV1(),
      );
      await page.getByTestId('extension-home-hero-brand-image').waitFor();
      await page.evaluate(() =>
        (window as unknown as { __replaceOfficeWithV2: () => void }).__replaceOfficeWithV2(),
      );
      await assertFallbackAndSiblingIntact('11111111-1111-4111-8111-111111111111', 100);

      await page.evaluate(() =>
        (window as unknown as { __enableOfficeV2: () => void }).__enableOfficeV2(),
      );
      assert.equal(await page.getByTestId('extension-home-hero').count(), 0);
      await assertComposerPreserved('My unsent quarterly review draft');

      // 4. UNINSTALL active v2 home pack -> immediate fallback, sibling card still clickable and appends cleanly
      await page.evaluate(() =>
        (window as unknown as { __selectOfficeV2: () => void }).__selectOfficeV2(),
      );
      await page.getByTestId('extension-home-hero-brand-image').waitFor();
      await page.evaluate(() =>
        (window as unknown as { __uninstallOffice: () => void }).__uninstallOffice(),
      );
      await assertFallbackAndSiblingIntact('22222222-2222-4222-8222-222222222222', 200);

      // Sibling titlebar menu command still works cleanly after all recovery transitions!
      await page.getByTestId('titlebar-extensions-menu-trigger').click();
      await page.getByTestId('titlebar-extension-cmd-example.sibling-sales-quick-pitch').click();
      const afterSibling = (await composer.innerText()).trim();
      assert.ok(afterSibling.includes('My unsent quarterly review draft'), afterSibling);
      assert.ok(afterSibling.includes('[SIBLING-PITCH]'), afterSibling);
    } finally {
      await page.close();
    }
  },
);
