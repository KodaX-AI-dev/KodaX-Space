import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nProvider } from '../../i18n/I18nProvider.js';
import { ExtensionSettingsContent } from './ExtensionSettingsPanel.js';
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
