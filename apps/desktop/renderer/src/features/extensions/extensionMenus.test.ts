import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import type {
  ExtensionMenuDispatchPayloadT,
  SpaceExtensionUiCatalogEntryT,
} from '@kodax-space/space-ipc-schema';
import { I18nProvider } from '../../i18n/I18nProvider.js';
import {
  ExtensionMenuDispatchGuard,
  buildExtensionMenuModel,
  computeExtensionMenuEligibility,
  projectExtensionMenuPreviews,
  type ExtensionMenuLiveTargetState,
} from './extensionMenus.js';
import { ExtensionTitlebarMenu } from './ExtensionTitlebarMenu.js';

const browserPath = [
  chromium.executablePath(),
  ...(process.platform === 'darwin'
    ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
    : []),
].find(existsSync);
const darwinCi = process.platform === 'darwin' && Boolean(process.env.CI);

function makeEntry(
  index: number,
  overrides: Partial<SpaceExtensionUiCatalogEntryT> = {},
): SpaceExtensionUiCatalogEntryT {
  const num = String(index).padStart(2, '0');
  return {
    installationId: `10000000-0000-4000-8000-0000000000${num}`,
    extensionId: `example.menu-${num}`,
    extensionName: `Menu Pack ${num}`,
    extensionVersion: '1.0.0',
    firstInstalledAt: index * 100,
    installedAt: index * 100,
    commands: [
      {
        id: `cmd-${num}`,
        title: `Command ${num}`,
        description: `Desc ${num}`,
        action: { type: 'composer.insertText', text: `Inserted template ${num}\n` },
      },
    ],
    contributes: {
      composerQuickActions: [],
      composerMenus: [],
      commandPalette: [],
      applicationMenus: [
        {
          id: `grp-${num}`,
          title: `Group ${num}`,
          commands: [`cmd-${num}`],
        },
      ],
    },
    ...overrides,
  };
}

test('computeExtensionMenuEligibility fails closed for unfocused window, any blocking modal/overlay, or non-editable composer', () => {
  const clean = {
    windowFocused: true,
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
  };
  assert.equal(computeExtensionMenuEligibility(clean), true);

  for (const key of Object.keys(clean) as Array<keyof typeof clean>) {
    const mutated = { ...clean, [key]: !clean[key] };
    assert.equal(
      computeExtensionMenuEligibility(mutated),
      false,
      `expected ineligible when toggling ${key}`,
    );
  }
});

test('ExtensionMenuDispatchGuard enforces once-only dispatchId, live context/focus/modal/session match, existing-session insertion, and T5 Skill fail-closed', () => {
  const entry = makeEntry(1, {
    commands: [
      {
        id: 'tmpl',
        title: 'Insert Template',
        action: { type: 'composer.insertText', text: 'Follow-up summary:\n' },
      },
      {
        id: 'skill-op',
        title: 'Run Finance Skill',
        action: {
          type: 'composer.prepareSkill',
          target: { kind: 'skill', provider: 'org.finance', key: 'expense' },
          text: 'Check expense claim',
        },
      },
    ],
    contributes: {
      composerQuickActions: [],
      composerMenus: [],
      commandPalette: [],
      applicationMenus: [{ id: 'ops', title: 'Operations', commands: ['tmpl', 'skill-op'] }],
    },
  });

  const guard = new ExtensionMenuDispatchGuard();
  let liveState: ExtensionMenuLiveTargetState = {
    contextGeneration: 3,
    windowFocused: true,
    eligible: true,
    surface: 'code',
    sessionId: 'sess-active-99',
    projectRoot: '/workspace/app',
  };
  let liveCatalog: SpaceExtensionUiCatalogEntryT[] = [entry];
  const inserted: string[] = [];
  const skillUnavailable: string[] = [];
  const rejected: string[] = [];

  const dispatch = (payload: ExtensionMenuDispatchPayloadT) =>
    guard.consumeDispatch(payload, {
      getLiveState: () => liveState,
      getCatalog: () => ({ uiCatalog: liveCatalog, error: null }),
      onInsertTemplate: (text) => {
        inserted.push(text);
        return true;
      },
      onSkillUnavailable: (cmd) => {
        skillUnavailable.push(cmd.commandId);
      },
      onRejected: (reason) => {
        rejected.push(reason);
      },
    });

  // 1. Valid dispatch in an EXISTING active session inserts once
  const payload1: ExtensionMenuDispatchPayloadT = {
    dispatchId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    menuRevision: 10,
    installationId: entry.installationId,
    installedAt: entry.installedAt,
    commandId: 'tmpl',
    expectedContextGeneration: 3,
    expectedSurface: 'code',
    expectedSessionId: 'sess-active-99',
  };
  const r1 = dispatch(payload1);
  assert.equal(r1.ok, true);
  assert.deepEqual(inserted, ['Follow-up summary:\n']);

  // 2. Replay of exact same dispatchId is rejected with zero write
  const r1Replay = dispatch(payload1);
  assert.equal(r1Replay.ok, false);
  if (!r1Replay.ok) assert.equal(r1Replay.reason, 'replayed-dispatch');
  assert.equal(inserted.length, 1);

  // 3. Valid dispatch on new-conversation home (sessionId: null) also works
  liveState = { ...liveState, contextGeneration: 4, surface: 'partner', sessionId: null };
  const rHome = dispatch({
    ...payload1,
    dispatchId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    expectedContextGeneration: 4,
    expectedSurface: 'partner',
    expectedSessionId: null,
  });
  assert.equal(rHome.ok, true);
  assert.equal(inserted.length, 2);

  // 4. Session switch between menu open and dispatch -> context mismatch, zero write
  liveState = { ...liveState, contextGeneration: 5, sessionId: 'sess-other' };
  const rSessionSwitched = dispatch({
    ...payload1,
    dispatchId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    expectedContextGeneration: 4,
    expectedSurface: 'partner',
    expectedSessionId: null,
  });
  assert.equal(rSessionSwitched.ok, false);
  assert.equal(inserted.length, 2);

  // 5. Window unfocused or modal open -> zero write
  liveState = { ...liveState, windowFocused: false };
  const rBlurred = dispatch({
    ...payload1,
    dispatchId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    expectedContextGeneration: 5,
    expectedSurface: 'partner',
    expectedSessionId: 'sess-other',
  });
  assert.equal(rBlurred.ok, false);
  assert.equal(inserted.length, 2);

  liveState = { ...liveState, windowFocused: true, eligible: false };
  const rModal = dispatch({
    ...payload1,
    dispatchId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    expectedContextGeneration: 5,
    expectedSurface: 'partner',
    expectedSessionId: 'sess-other',
  });
  assert.equal(rModal.ok, false);
  assert.equal(inserted.length, 2);

  // 6. T5 Skill command fails closed with toast (zero insert, zero execute)
  liveState = { ...liveState, eligible: true };
  const rSkill = dispatch({
    ...payload1,
    dispatchId: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
    commandId: 'skill-op',
    expectedContextGeneration: 5,
    expectedSurface: 'partner',
    expectedSessionId: 'sess-other',
  });
  assert.equal(rSkill.ok, false);
  if (!rSkill.ok) assert.equal(rSkill.reason, 'skill-not-enabled');
  assert.deepEqual(skillUnavailable, ['skill-op']);
  assert.equal(inserted.length, 2);

  // 7. Disabled extension removed from live catalog -> zero write
  liveCatalog = [];
  const rDisabled = dispatch({
    ...payload1,
    dispatchId: '99999999-9999-4999-8999-999999999999',
    expectedContextGeneration: 5,
    expectedSurface: 'partner',
    expectedSessionId: 'sess-other',
  });
  assert.equal(rDisabled.ok, false);
  assert.equal(inserted.length, 2);
  assert.ok(rejected.length >= 4);
});

test('ExtensionTitlebarMenu omits on macOS and empty catalog, renders on non-macOS, and projectExtensionMenuPreviews returns read-only preview data', () => {
  const entries = [makeEntry(1), makeEntry(2)];
  const model = buildExtensionMenuModel({
    uiCatalog: entries,
    surface: 'code',
    eligible: true,
    locale: 'en-US',
  });
  assert.ok(model);

  // macOS MUST NOT render duplicate titlebar Extensions menu
  const macHtml = renderToStaticMarkup(
    createElement(
      I18nProvider,
      null,
      createElement(ExtensionTitlebarMenu, {
        isMac: true,
        uiCatalog: entries,
        surface: 'code',
        eligible: true,
        open: false,
        onOpenChange: () => undefined,
        onSelectCommand: () => undefined,
      }),
    ),
  );
  assert.equal(macHtml, '');

  // Empty catalog renders nothing on non-macOS
  const emptyHtml = renderToStaticMarkup(
    createElement(
      I18nProvider,
      null,
      createElement(ExtensionTitlebarMenu, {
        isMac: false,
        uiCatalog: [],
        surface: 'code',
        eligible: true,
        open: false,
        onOpenChange: () => undefined,
        onSelectCommand: () => undefined,
      }),
    ),
  );
  assert.equal(emptyHtml, '');

  // Non-macOS with active entries renders keyboard-accessible Extensions menu trigger
  const winHtml = renderToStaticMarkup(
    createElement(
      I18nProvider,
      null,
      createElement(ExtensionTitlebarMenu, {
        isMac: false,
        uiCatalog: entries,
        surface: 'code',
        eligible: true,
        open: true,
        onOpenChange: () => undefined,
        onSelectCommand: () => undefined,
      }),
    ),
  );
  assert.match(winHtml, /data-testid="titlebar-extensions-menu-trigger"/);
  assert.match(winHtml, /data-testid="titlebar-extensions-menu-dropdown"/);
  assert.match(winHtml, /Menu Pack 01/);
  assert.match(winHtml, /Group 01/);
  assert.match(winHtml, /Command 01/);

  // Preview helper returns read-only groups & commands for Settings
  const previews = projectExtensionMenuPreviews(entries);
  assert.equal(previews.get(entries[0]!.installationId)?.length, 1);
  assert.equal(previews.get(entries[0]!.installationId)?.[0]?.commands[0]?.title, 'Command 01');

  // Minimal mode hides titlebar menu completely
  const minimalPrefs = {
    surface: 'code' as const,
    revision: 1,
    selectedHomeLayout: null,
    minimalMode: true,
    hiddenEntries: [],
    sectionOrder: { homeSections: [], applicationMenus: [] },
    itemOrder: { homeSections: [], applicationMenus: [] },
  };
  const minimalHtml = renderToStaticMarkup(
    createElement(
      I18nProvider,
      null,
      createElement(ExtensionTitlebarMenu, {
        isMac: false,
        uiCatalog: entries,
        surface: 'code',
        eligible: true,
        surfacePrefs: minimalPrefs,
        open: true,
        onOpenChange: () => undefined,
        onSelectCommand: () => undefined,
      }),
    ),
  );
  assert.equal(minimalHtml, '');

  // Dispatch guard rejects when minimalMode is true or command is hidden in applicationMenus
  const guard = new ExtensionMenuDispatchGuard();
  const inserted: string[] = [];
  const resMinimal = guard.consumeDispatch(
    {
      dispatchId: 'aaaa0000-0000-4000-8000-000000000001',
      menuRevision: 1,
      installationId: entries[0]!.installationId,
      installedAt: entries[0]!.installedAt,
      commandId: 'cmd-01',
      expectedContextGeneration: 1,
      expectedSurface: 'code',
      expectedSessionId: null,
    },
    {
      getLiveState: () => ({
        contextGeneration: 1,
        windowFocused: true,
        eligible: true,
        surface: 'code',
        sessionId: null,
        projectRoot: '/repo',
      }),
      getCatalog: () => ({ uiCatalog: entries, error: null }),
      getSurfacePrefs: () => minimalPrefs,
      onInsertTemplate: (text) => {
        inserted.push(text);
        return true;
      },
    },
  );
  assert.equal(resMinimal.ok, false);
  assert.equal(inserted.length, 0);

  const hiddenPrefs = {
    ...minimalPrefs,
    minimalMode: false,
    hiddenEntries: [
      {
        placement: 'applicationMenus' as const,
        installationId: entries[0]!.installationId,
        contributionKind: 'menuItem' as const,
        localId: 'grp-01',
        commandId: 'cmd-01',
      },
    ],
  };
  const resHidden = guard.consumeDispatch(
    {
      dispatchId: 'aaaa0000-0000-4000-8000-000000000002',
      menuRevision: 1,
      installationId: entries[0]!.installationId,
      installedAt: entries[0]!.installedAt,
      commandId: 'cmd-01',
      expectedContextGeneration: 1,
      expectedSurface: 'code',
      expectedSessionId: null,
    },
    {
      getLiveState: () => ({
        contextGeneration: 1,
        windowFocused: true,
        eligible: true,
        surface: 'code',
        sessionId: null,
        projectRoot: '/repo',
      }),
      getCatalog: () => ({ uiCatalog: entries, error: null }),
      getSurfacePrefs: () => hiddenPrefs,
      onInsertTemplate: (text) => {
        inserted.push(text);
        return true;
      },
    },
  );
  assert.equal(resHidden.ok, false);
  assert.equal(inserted.length, 0);
});

test(
  'browser: non-macOS ExtensionTitlebarMenu supports keyboard navigation, >8 overflow toggle, duplicate-name disambiguation, ineligible zero-write, and existing-session template insertion',
  { skip: !browserPath || darwinCi },
  async (t) => {
    const tenEntries = Array.from({ length: 10 }, (_, idx) =>
      idx === 0 || idx === 1
        ? makeEntry(idx + 1, {
            extensionName: 'Shared Name',
            commands: [
              {
                id: `cmd-${String(idx + 1).padStart(2, '0')}`,
                title: 'Same Title',
                action: { type: 'composer.insertText', text: `From pack ${idx + 1}\n` },
              },
            ],
          })
        : makeEntry(idx + 1),
    );

    const entryCode = `
      import React, { useRef, useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import { I18nProvider } from ${JSON.stringify(fileURLToPath(new URL('../../i18n/I18nProvider.tsx', import.meta.url)))};
      import { ExtensionTitlebarMenu } from ${JSON.stringify(fileURLToPath(new URL('./ExtensionTitlebarMenu.tsx', import.meta.url)))};
      import { ExtensionMenuDispatchGuard, createExtensionMenuDispatchId } from ${JSON.stringify(fileURLToPath(new URL('./extensionMenus.ts', import.meta.url)))};
      import { applyDraftTemplateInsertion } from ${JSON.stringify(fileURLToPath(new URL('./extensionQuickActions.ts', import.meta.url)))};

      const entries = ${JSON.stringify(tenEntries)};

      function Harness() {
        const [open, setOpen] = useState(false);
        const [eligible, setEligible] = useState(true);
        const [draft, setDraft] = useState('Existing note');
        const guardRef = useRef(new ExtensionMenuDispatchGuard());
        const genRef = useRef(1);

        const handleSelect = (item) => {
          const payload = {
            dispatchId: createExtensionMenuDispatchId(),
            menuRevision: 1,
            installationId: item.installationId,
            installedAt: item.installedAt,
            commandId: item.commandId,
            expectedContextGeneration: genRef.current,
            expectedSurface: 'code',
            expectedSessionId: 'existing-sess-1',
          };
          guardRef.current.consumeDispatch(payload, {
            getLiveState: () => ({
              contextGeneration: genRef.current,
              windowFocused: true,
              eligible,
              surface: 'code',
              sessionId: 'existing-sess-1',
              projectRoot: '/repo',
            }),
            getCatalog: () => ({ uiCatalog: entries, error: null }),
            onInsertTemplate: (text) => {
              setDraft((prev) => {
                const res = applyDraftTemplateInsertion(prev, prev.length, prev.length, text);
                return res.kind === 'inserted' ? res.nextValue : prev;
              });
              return true;
            },
          });
        };

        return React.createElement(
          I18nProvider,
          null,
          React.createElement('div', null,
            React.createElement('button', {
              type: 'button',
              'data-testid': 'toggle-eligible',
              onClick: () => { genRef.current += 1; setEligible((v) => !v); },
            }, 'toggle'),
            React.createElement(ExtensionTitlebarMenu, {
              isMac: false,
              uiCatalog: entries,
              surface: 'code',
              eligible,
              open,
              onOpenChange: setOpen,
              onSelectCommand: handleSelect,
            }),
            React.createElement('textarea', {
              'data-testid': 'draft-box',
              value: draft,
              onChange: (e) => setDraft(e.target.value),
            }),
          ),
        );
      }

      createRoot(document.getElementById('root')).render(React.createElement(Harness));
    `;

    const bundled = await build({
      stdin: {
        contents: entryCode,
        resolveDir: fileURLToPath(new URL('.', import.meta.url)),
        loader: 'tsx',
      },
      bundle: true,
      format: 'iife',
      write: false,
      jsx: 'automatic',
      define: { 'process.env.NODE_ENV': '"test"' },
    });

    const browser = await chromium.launch({ executablePath: browserPath, headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 900, height: 640 } });
    await page.setContent(
      '<!doctype html><html><body><div id="root"></div></body></html>',
    );
    await page.addScriptTag({ content: bundled.outputFiles[0]!.text });

    const trigger = page.getByTestId('titlebar-extensions-menu-trigger');
    await trigger.focus();
    // Keyboard open with ArrowDown
    await page.keyboard.press('ArrowDown');
    const dropdown = page.getByTestId('titlebar-extensions-menu-dropdown');
    await dropdown.waitFor({ state: 'visible' });

    // Duplicate extension names disambiguated with IDs, same titles preserved
    const text = await dropdown.textContent();
    assert.match(text ?? '', /Shared Name \(example\.menu-01\)/);
    assert.match(text ?? '', /Shared Name \(example\.menu-02\)/);

    // Overflow toggle reveals 9th & 10th sources
    const moreBtn = page.getByTestId('titlebar-extensions-more-toggle');
    await moreBtn.click();
    const textAfterMore = await dropdown.textContent();
    assert.match(textAfterMore ?? '', /Menu Pack 09/);
    assert.match(textAfterMore ?? '', /Menu Pack 10/);

    // Activate first command via keyboard Enter
    const firstCmd = page.getByTestId('titlebar-extension-cmd-example.menu-01-cmd-01');
    await firstCmd.focus();
    await page.keyboard.press('Enter');
    const draftValue = await page.getByTestId('draft-box').inputValue();
    assert.equal(draftValue, 'Existing note\nFrom pack 1\n');

    // Active slash draft is protected (zero overwrite)
    await page.getByTestId('draft-box').fill('/clear');
    await trigger.click();
    await dropdown.waitFor({ state: 'visible' });
    await firstCmd.click();
    assert.equal(await page.getByTestId('draft-box').inputValue(), '/clear');

    // Toggle ineligible -> menu items are disabled and produce zero write
    await page.getByTestId('toggle-eligible').click();
    await trigger.click();
    await dropdown.waitFor({ state: 'visible' });
    assert.equal(await firstCmd.isDisabled(), true);
    await page.keyboard.press('Escape');
    await dropdown.waitFor({ state: 'hidden' });
  },
);

test(
  'browser: useExtensionMenuBridge reports monotonic context updates, consumes native menuDispatch push once-only, inserts into BottomBar bridge, and blocks stale/replayed/Skill dispatches',
  { skip: !browserPath || darwinCi },
  async (t) => {
    const entry = makeEntry(1, {
      commands: [
        {
          id: 'cmd-01',
          title: 'Insert Note',
          action: { type: 'composer.insertText', text: 'Native menu draft\n' },
        },
        {
          id: 'skill-01',
          title: 'Skill Action',
          action: {
            type: 'composer.prepareSkill',
            target: { kind: 'skill', provider: 'org.demo', key: 'run' },
            text: 'Run skill',
          },
        },
      ],
      contributes: {
        composerQuickActions: [],
        composerMenus: [],
        commandPalette: [],
        applicationMenus: [{ id: 'grp-01', title: 'Group 01', commands: ['cmd-01', 'skill-01'] }],
      },
    });

    const entryCode = `
      import React, { useEffect, useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import { I18nProvider } from ${JSON.stringify(fileURLToPath(new URL('../../i18n/I18nProvider.tsx', import.meta.url)))};
      import { useExtensionMenuBridge } from ${JSON.stringify(fileURLToPath(new URL('./useExtensionMenuBridge.ts', import.meta.url)))};
      import { registerDraftTemplateReceiver } from ${JSON.stringify(fileURLToPath(new URL('../../shell/inputBridge.ts', import.meta.url)))};
      import { useToastStore } from ${JSON.stringify(fileURLToPath(new URL('../../store/toastStore.ts', import.meta.url)))};

      const entry = ${JSON.stringify(entry)};
      const updates = [];
      const inserted = [];
      let dispatchListener = null;

      window.__menuBridgeTest = {
        updates,
        inserted,
        fireDispatch: (payload) => dispatchListener && dispatchListener(payload),
        getToasts: () => useToastStore.getState().toasts.map((x) => x.text),
      };

      window.kodaxSpace = {
        platform: 'darwin',
        invoke: async (channel, input) => {
          if (channel === 'extension.menuContext.update') {
            updates.push(input);
            return { ok: true, data: { accepted: true, menuRevision: updates.length } };
          }
          return { ok: false, error: { code: 'ERR_TEST_UNAVAILABLE', message: 'not needed' } };
        },
        on: (channel, listener) => {
          if (channel === 'extension.menuDispatch') {
            dispatchListener = listener;
          }
          return () => {
            if (dispatchListener === listener) dispatchListener = null;
          };
        },
      };

      const fakeCatalog = {
        getSnapshot: () => ({
          extensions: [],
          uiCatalog: [entry],
          loading: false,
          error: null,
          generation: 1,
        }),
      };

      function Harness() {
        const [sessionId, setSessionId] = useState('sess-1');
        const [settingsOpen, setSettingsOpen] = useState(false);

        useEffect(() => registerDraftTemplateReceiver((text) => inserted.push(text)), []);

        useExtensionMenuBridge({
          catalog: fakeCatalog,
          surface: 'code',
          sessionId,
          projectRoot: '/repo',
          eligibility: {
            settingsOpen,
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
          },
        });

        return React.createElement('div', null,
          React.createElement('button', { 'data-testid': 'switch-sess', onClick: () => setSessionId('sess-2') }, 'switch'),
          React.createElement('button', { 'data-testid': 'open-settings', onClick: () => setSettingsOpen(true) }, 'settings'),
        );
      }

      createRoot(document.getElementById('root')).render(
        React.createElement(I18nProvider, null, React.createElement(Harness)),
      );
    `;

    const bundled = await build({
      stdin: {
        contents: entryCode,
        resolveDir: fileURLToPath(new URL('.', import.meta.url)),
        loader: 'tsx',
      },
      bundle: true,
      format: 'iife',
      write: false,
      jsx: 'automatic',
      define: { 'process.env.NODE_ENV': '"test"', 'import.meta.env': '{}' },
    });

    const browser = await chromium.launch({ executablePath: browserPath, headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
    page.on('pageerror', (err) => t.diagnostic(`pageerror: ${err.message}`));
    await page.route('**/*', (route) =>
      route.fulfill({
        body: '<!doctype html><html><body><div id="root"></div></body></html>',
        contentType: 'text/html',
      }),
    );
    await page.goto('https://menu-bridge.test/');
    await page.addScriptTag({ content: bundled.outputFiles[0]!.text });
    await page.getByTestId('switch-sess').waitFor({ state: 'visible' });

    const initialUpdates = await page.evaluate(
      () => (window as unknown as { __menuBridgeTest: { updates: Array<Record<string, unknown>> } }).__menuBridgeTest.updates,
    );
    assert.ok(initialUpdates.length >= 1);
    const latestGen = initialUpdates[initialUpdates.length - 1]!.contextGeneration as number;
    assert.equal(initialUpdates[initialUpdates.length - 1]!.eligible, true);
    assert.equal(initialUpdates[initialUpdates.length - 1]!.sessionId, 'sess-1');

    // Valid native push inserts once; exact replay is ignored
    const result1 = await page.evaluate(
      ({ gen, instId, instAt }) => {
        const api = (window as unknown as {
          __menuBridgeTest: {
            fireDispatch: (p: unknown) => void;
            inserted: string[];
          };
        }).__menuBridgeTest;
        const payload = {
          dispatchId: '11111111-1111-4111-8111-111111111111',
          menuRevision: 1,
          installationId: instId,
          installedAt: instAt,
          commandId: 'cmd-01',
          expectedContextGeneration: gen,
          expectedSurface: 'code',
          expectedSessionId: 'sess-1',
        };
        api.fireDispatch(payload);
        api.fireDispatch(payload); // replay MUST be ignored
        return [...api.inserted];
      },
      { gen: latestGen, instId: entry.installationId, instAt: entry.installedAt },
    );
    assert.deepEqual(result1, ['Native menu draft\n']);

    // T5 Skill command fails closed with toast & zero insert
    const skillResult = await page.evaluate(
      ({ gen, instId, instAt }) => {
        const api = (window as unknown as {
          __menuBridgeTest: {
            fireDispatch: (p: unknown) => void;
            inserted: string[];
            getToasts: () => string[];
          };
        }).__menuBridgeTest;
        api.fireDispatch({
          dispatchId: '22222222-2222-4222-8222-222222222222',
          menuRevision: 1,
          installationId: instId,
          installedAt: instAt,
          commandId: 'skill-01',
          expectedContextGeneration: gen,
          expectedSurface: 'code',
          expectedSessionId: 'sess-1',
        });
        return { inserted: [...api.inserted], toasts: api.getToasts() };
      },
      { gen: latestGen, instId: entry.installationId, instAt: entry.installedAt },
    );
    assert.equal(skillResult.inserted.length, 1);
    assert.ok(skillResult.toasts.length >= 1);

    // Switch session -> contextGeneration advances, old dispatch rejected
    await page.getByTestId('switch-sess').click();
    const afterSwitch = await page.evaluate(
      ({ oldGen, instId, instAt }) => {
        const api = (window as unknown as {
          __menuBridgeTest: {
            updates: Array<{ contextGeneration: number; sessionId: string | null; eligible: boolean }>;
            fireDispatch: (p: unknown) => void;
            inserted: string[];
          };
        }).__menuBridgeTest;
        api.fireDispatch({
          dispatchId: '33333333-3333-4333-8333-333333333333',
          menuRevision: 1,
          installationId: instId,
          installedAt: instAt,
          commandId: 'cmd-01',
          expectedContextGeneration: oldGen,
          expectedSurface: 'code',
          expectedSessionId: 'sess-1',
        });
        return {
          lastUpdate: api.updates[api.updates.length - 1],
          insertedCount: api.inserted.length,
        };
      },
      { oldGen: latestGen, instId: entry.installationId, instAt: entry.installedAt },
    );
    assert.equal(afterSwitch.lastUpdate?.sessionId, 'sess-2');
    assert.ok((afterSwitch.lastUpdate?.contextGeneration ?? 0) > latestGen);
    assert.equal(afterSwitch.insertedCount, 1);

    // Open Settings modal -> eligible becomes false & dispatch produces zero write
    await page.getByTestId('open-settings').click();
    const afterModal = await page.evaluate(
      ({ instId, instAt }) => {
        const api = (window as unknown as {
          __menuBridgeTest: {
            updates: Array<{ contextGeneration: number; eligible: boolean }>;
            fireDispatch: (p: unknown) => void;
            inserted: string[];
          };
        }).__menuBridgeTest;
        const latest = api.updates[api.updates.length - 1]!;
        api.fireDispatch({
          dispatchId: '44444444-4444-4444-8444-444444444444',
          menuRevision: 2,
          installationId: instId,
          installedAt: instAt,
          commandId: 'cmd-01',
          expectedContextGeneration: latest.contextGeneration,
          expectedSurface: 'code',
          expectedSessionId: 'sess-2',
        });
        return { eligible: latest.eligible, insertedCount: api.inserted.length };
      },
      { instId: entry.installationId, instAt: entry.installedAt },
    );
    assert.equal(afterModal.eligible, false);
    assert.equal(afterModal.insertedCount, 1);
  },
);
