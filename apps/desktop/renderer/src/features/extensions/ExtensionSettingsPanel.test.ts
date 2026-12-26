import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nProvider } from '../../i18n/I18nProvider.js';
import { ExtensionSettingsContent } from './ExtensionSettingsPanel.js';
import {
  ExtensionApplicationMenuPreview,
  ExtensionHomeLayoutPreview,
} from './ExtensionHomeLayoutSettings.js';
import { projectExtensionMenuPreviews } from './extensionMenus.js';
import { EMPTY_HOME_PREFS } from './extensionHomePrefs.js';
import { ExtensionFrame } from './PartnerExtensionView.js';
import { SPACE_EXTENSION_FRAME_URL } from '@kodax-space/space-ipc-schema';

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
          code: { surface: 'code', revision: 0, selectedHomeLayout: null },
          partner: {
            surface: 'partner',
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
  // Zero-command layout pack gets Edit with AI button
  assert.match(html, /data-testid="extension-edit-with-ai"/);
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
