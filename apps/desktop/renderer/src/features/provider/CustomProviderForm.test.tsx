import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ProviderInfo } from '@kodax-space/space-ipc-schema';
import { I18nProvider } from '../../i18n/I18nProvider.js';
import { CustomProviderForm } from './CustomProviderForm.js';
import { ProviderCard } from './ProviderCard.js';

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

test('editing a custom provider pre-fills fastModel and deepModel and ProviderCard shows tiers', () => {
  const tieredCustom: ProviderInfo = {
    ...glm,
    fastModel: 'glm-fast',
    deepModel: 'glm-deep',
  };
  const formHtml = renderToStaticMarkup(
    <I18nProvider>
      <CustomProviderForm provider={tieredCustom} onCancel={() => {}} />
    </I18nProvider>,
  );
  assert.match(formHtml, /id="custom-provider-fast-model"[^>]*value="glm-fast"/);
  assert.match(formHtml, /id="custom-provider-deep-model"[^>]*value="glm-deep"/);
  assert.match(formHtml, /id="custom-provider-tier-suggestions"/);

  const builtinWithTiers: ProviderInfo = {
    id: 'openai',
    displayName: 'OpenAI',
    apiKeyEnv: 'OPENAI_API_KEY',
    protocol: 'openai',
    defaultModel: 'gpt-6.2-sol',
    models: ['gpt-6.2-sol', 'gpt-5-mini'],
    fastModel: 'gpt-5-mini',
    deepModel: 'gpt-6.2-sol',
    configured: true,
    configuredSource: 'file',
    isDefault: true,
    isCustom: false,
  };
  const cardHtml = renderToStaticMarkup(
    <I18nProvider>
      <ProviderCard
        provider={builtinWithTiers}
        onChanged={async () => {}}
        onEditCustom={() => {}}
        externallyEditing={false}
        defaultExpanded
      />
    </I18nProvider>,
  );
  assert.match(cardHtml, /gpt-5-mini/);
  assert.match(cardHtml, /data-provider-expanded="true"/);
  assert.match(cardHtml, /Fast tier|快速档/);
});
