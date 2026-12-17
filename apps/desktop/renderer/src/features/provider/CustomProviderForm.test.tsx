import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ProviderInfo } from '@kodax-space/space-ipc-schema';
import { I18nProvider } from '../../i18n/I18nProvider.js';
import { CustomProviderForm } from './CustomProviderForm.js';

const glm: ProviderInfo = {
  id: 'glm-gateway',
  displayName: 'glm-gateway',
  apiKeyEnv: 'GLM_GATEWAY_API_KEY',
  protocol: 'openai',
  defaultModel: 'glm-v',
  configured: true,
  configuredSource: 'env',
  isDefault: false,
  isCustom: true,
  baseUrl: 'https://glm.example.com/v1',
  imagePixelCap: 6_100_000,
};

test('editing a custom provider pre-fills its image pixel cap', () => {
  const html = renderToStaticMarkup(
    <I18nProvider>
      <CustomProviderForm provider={glm} onCancel={() => {}} />
    </I18nProvider>,
  );
  assert.match(html, /id="custom-provider-image-pixel-cap"[^>]*value="6100000"/);
});

test('editing a custom provider with baseProvider pre-fills baseProvider and keeps inherited models blank', () => {
  const alias: ProviderInfo = {
    id: 'anthropic-team',
    displayName: 'anthropic-team',
    apiKeyEnv: 'ANTHROPIC_TEAM_API_KEY',
    protocol: 'anthropic',
    defaultModel: 'claude-sonnet-5-5',
    models: ['claude-sonnet-5-5', 'claude-opus-5-5'],
    inheritedModels: true,
    baseProvider: 'anthropic',
    configured: true,
    configuredSource: 'file',
    isDefault: false,
    isCustom: true,
    baseUrl: 'https://api.anthropic.com',
  };
  const html = renderToStaticMarkup(
    <I18nProvider>
      <CustomProviderForm provider={alias} onCancel={() => {}} />
    </I18nProvider>,
  );
  assert.match(html, /id="custom-provider-base-provider"/);
  assert.match(html, /<option value="anthropic" selected=""/);
  assert.match(html, /id="custom-provider-models"[^>]*value=""/);
});

test('editing a custom relay pre-fills modelCapabilityPresets and disables presets on Responses API', () => {
  const relay: ProviderInfo = {
    ...glm,
    id: 'glm-relay',
    displayName: 'glm-relay',
    defaultModel: 'relay-glm',
    models: ['relay-glm', 'relay-plain'],
    modelCapabilityPresets: {
      'relay-glm': { provider: 'zhipu', model: 'glm-5.3' },
    },
  };
  const html = renderToStaticMarkup(
    <I18nProvider>
      <CustomProviderForm provider={relay} onCancel={() => {}} />
    </I18nProvider>,
  );
  assert.match(html, /id="custom-provider-capability-presets-label"/);
  assert.match(html, /relay-glm/);
  assert.match(html, /<option value="zhipu" selected=""/);
  assert.match(html, /<option value="glm-5\.3" selected=""/);

  const responsesHtml = renderToStaticMarkup(
    <I18nProvider>
      <CustomProviderForm provider={{ ...relay, api: 'responses' }} onCancel={() => {}} />
    </I18nProvider>,
  );
  assert.match(responsesHtml, /id="custom-provider-capability-presets-hint"/);
  assert.doesNotMatch(responsesHtml, /<option value="zhipu" selected=""/);
});
