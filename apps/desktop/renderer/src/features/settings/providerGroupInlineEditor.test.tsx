import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement, type ComponentType, type PropsWithChildren } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ProviderInfo } from '@kodax-space/space-ipc-schema';
import { I18nProvider } from '../../i18n/I18nProvider.js';
import { ProviderGroup } from './SettingsModal.js';

const TestI18nProvider = I18nProvider as ComponentType<PropsWithChildren>;

function makeCustomProvider(id: string, displayName: string): ProviderInfo {
  return {
    id,
    displayName,
    apiKeyEnv: `${id.toUpperCase()}_API_KEY`,
    configured: true,
    configuredSource: 'file',
    isDefault: false,
    isCustom: true,
    protocol: 'openai',
    baseUrl: `https://${id}.example.com/v1`,
    defaultModel: 'model-1',
    models: ['model-1'],
  };
}

test('ProviderGroup renders the inline editor directly after the edited card in a dense grid', () => {
  const providers = [
    makeCustomProvider('first', 'First Hub'),
    makeCustomProvider('second', 'Second Hub'),
    makeCustomProvider('third', 'Third Hub'),
  ];

  const html = renderToStaticMarkup(
    createElement(
      TestI18nProvider,
      null,
      createElement(ProviderGroup, {
        title: 'Custom providers',
        description: 'User defined providers',
        providers,
        empty: 'None',
        onChanged: async () => undefined,
        onEditCustom: () => undefined,
        externallyEditingId: 'second',
        renderInlineEditor: () =>
          createElement(
            'div',
            { className: 'xl:col-span-2', 'data-testid': 'provider-inline-editor' },
            'EDIT_SECOND_FORM',
          ),
      }),
    ),
  );

  assert.match(html, /grid-flow-dense/);
  assert.match(html, /data-provider-editing="true"/);
  const firstIdx = html.indexOf('First Hub');
  const secondIdx = html.indexOf('Second Hub');
  const editorIdx = html.indexOf('EDIT_SECOND_FORM');
  const thirdIdx = html.indexOf('Third Hub');
  assert.ok(firstIdx >= 0 && secondIdx > firstIdx, 'cards keep their order');
  assert.ok(
    editorIdx > secondIdx && editorIdx < thirdIdx,
    'inline editor must sit right after the edited card, not above the list',
  );
});

test('ProviderGroup omits the inline editor when no visible card matches externallyEditingId', () => {
  const providers = [makeCustomProvider('first', 'First Hub')];

  const html = renderToStaticMarkup(
    createElement(
      TestI18nProvider,
      null,
      createElement(ProviderGroup, {
        title: 'Custom providers',
        description: 'User defined providers',
        providers,
        empty: 'None',
        onChanged: async () => undefined,
        onEditCustom: () => undefined,
        externallyEditingId: 'filtered-out',
        renderInlineEditor: () => createElement('div', null, 'SHOULD_NOT_APPEAR'),
      }),
    ),
  );

  assert.doesNotMatch(html, /SHOULD_NOT_APPEAR/);
  assert.doesNotMatch(html, /data-provider-editing="true"/);
});
