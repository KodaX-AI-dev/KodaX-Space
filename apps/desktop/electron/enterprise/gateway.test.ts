import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ENTERPRISE_API_KEY_ENV, gatewayProvider, gatewaySchema } from './gateway.js';

const GATEWAY = gatewaySchema.parse({
  baseUrl: 'https://hub.example.com',
  openaiBaseUrl: 'https://hub.example.com/v1',
  protocol: 'anthropic',
  apiKey: 'sk-1',
  models: [{ name: 'glm' }, { name: 'kimi' }],
  defaultModel: 'kimi',
});

test('a gateway becomes an OpenAI provider named after the enterprise', () => {
  assert.deepEqual(gatewayProvider(GATEWAY, '海致科技'), {
    displayName: '企业-海致科技',
    protocol: 'openai',
    baseUrl: 'https://hub.example.com/v1',
    skipBaseUrlValidation: true,
    apiKeyEnv: ENTERPRISE_API_KEY_ENV,
    defaultModel: 'kimi',
    models: ['glm', 'kimi'],
  });
});

test('more models than a provider can hold keep the default one', () => {
  const models = Array.from({ length: 80 }, (_, i) => ({ name: `m${i}` }));
  const provider = gatewayProvider({ ...GATEWAY, models, defaultModel: 'm79' }, 'X');
  assert.equal(provider.models?.length, 64);
  assert.ok(provider.models?.includes('m79'));
  assert.equal(gatewayProvider({ ...GATEWAY, models, defaultModel: '' }, 'X').defaultModel, 'm0');
});

test('a gateway without models, over plain http, or with an unsafe key is refused', () => {
  assert.equal(gatewaySchema.safeParse({ ...GATEWAY, models: [] }).success, false);
  const http = { ...GATEWAY, openaiBaseUrl: 'http://hub.example.com/v1' };
  assert.equal(gatewaySchema.safeParse(http).success, false);
  assert.equal(gatewaySchema.safeParse({ ...GATEWAY, apiKey: 'a\r\nb' }).success, false);
  const local = { ...GATEWAY, openaiBaseUrl: 'http://127.0.0.1:8080/v1' };
  assert.equal(gatewaySchema.safeParse(local).success, true);
});
