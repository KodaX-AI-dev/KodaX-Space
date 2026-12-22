import assert from 'node:assert/strict';
import test from 'node:test';
import {
  providerAddCustomChannel,
  providerModelContextWindowChannel,
  providerSetModelTiersChannel,
  providerUpdateCustomChannel,
} from './provider.js';

const baseCustomInput = {
  displayName: 'OpenAI Responses Gateway',
  protocol: 'openai' as const,
  baseUrl: 'https://gateway.example.com/v1',
  apiKeyEnv: 'OPENAI_GATEWAY_API_KEY',
  defaultModel: 'gpt-6.2-sol',
};

test('provider.addCustom accepts OpenAI Responses API and baseProvider', () => {
  const parsed = providerAddCustomChannel.input.parse({
    ...baseCustomInput,
    api: 'responses',
    baseProvider: 'openai',
  });
  assert.equal(parsed.api, 'responses');
  assert.equal(parsed.baseProvider, 'openai');
});

test('provider.addCustom accepts Chat Completions videoInput and maxVideoBytes', () => {
  const parsed = providerAddCustomChannel.input.parse({
    ...baseCustomInput,
    api: 'chat-completions',
    videoInput: true,
    maxVideoBytes: 15 * 1024 * 1024,
  });
  assert.equal(parsed.videoInput, true);
  assert.equal(parsed.maxVideoBytes, 15 * 1024 * 1024);
});

test('provider.addCustom rejects api on anthropic protocol', () => {
  const result = providerAddCustomChannel.input.safeParse({
    ...baseCustomInput,
    protocol: 'anthropic',
    api: 'responses',
  });
  assert.equal(result.success, false);
});

test('provider.addCustom rejects videoInput with api=responses or official Anthropic endpoint', () => {
  const responsesResult = providerAddCustomChannel.input.safeParse({
    ...baseCustomInput,
    api: 'responses',
    videoInput: true,
  });
  assert.equal(responsesResult.success, false);

  const anthropicUrlResult = providerUpdateCustomChannel.input.safeParse({
    ...baseCustomInput,
    providerId: 'custom_0123456789abcdef',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    videoInput: true,
  });
  assert.equal(anthropicUrlResult.success, false);

  const anthropicBaseResult = providerAddCustomChannel.input.safeParse({
    ...baseCustomInput,
    protocol: 'anthropic',
    baseProvider: 'anthropic',
    videoInput: true,
  });
  assert.equal(anthropicBaseResult.success, false);
});

test('provider.addCustom accepts modelCapabilityPresets on Chat Completions and Anthropic', () => {
  const parsed = providerAddCustomChannel.input.parse({
    ...baseCustomInput,
    defaultModel: 'relay-glm',
    models: ['relay-glm', 'relay-plain'],
    modelCapabilityPresets: {
      'relay-glm': { provider: 'zhipu', model: 'glm-5.3' },
    },
  });
  assert.deepEqual(parsed.modelCapabilityPresets, {
    'relay-glm': { provider: 'zhipu', model: 'glm-5.3' },
  });

  const rejected = providerAddCustomChannel.input.safeParse({
    ...baseCustomInput,
    api: 'responses',
    modelCapabilityPresets: {
      'gpt-6.2-sol': { provider: 'openai', model: 'gpt-6.2-sol' },
    },
  });
  assert.equal(rejected.success, false);
});

test('provider.modelContextWindow carries videoInput and maxVideoBytes', () => {
  const parsed = providerModelContextWindowChannel.output.parse({
    contextWindow: 256_000,
    source: 'provider',
    compactionTriggerPercent: 75,
    videoInput: true,
    maxVideoBytes: 20 * 1024 * 1024,
  });
  assert.equal(parsed.videoInput, true);
  assert.equal(parsed.maxVideoBytes, 20 * 1024 * 1024);
});

test('provider.addCustom and provider.updateCustom accept trimmed fastModel and deepModel', () => {
  const added = providerAddCustomChannel.input.parse({
    ...baseCustomInput,
    fastModel: '  gpt-5-mini  ',
    deepModel: '  gpt-6.2-sol  ',
  });
  assert.equal(added.fastModel, 'gpt-5-mini');
  assert.equal(added.deepModel, 'gpt-6.2-sol');

  const emptyFast = providerAddCustomChannel.input.safeParse({
    ...baseCustomInput,
    fastModel: '   ',
  });
  assert.equal(emptyFast.success, false);
});

test('provider.setModelTiers normalizes blank strings to null and rejects extra fields', () => {
  const parsed = providerSetModelTiersChannel.input.parse({
    providerId: 'openai',
    fastModel: '  gpt-5-mini  ',
    deepModel: '   ',
  });
  assert.equal(parsed.providerId, 'openai');
  assert.equal(parsed.fastModel, 'gpt-5-mini');
  assert.equal(parsed.deepModel, null);

  const rejected = providerSetModelTiersChannel.input.safeParse({
    providerId: 'openai',
    fastModel: 'gpt-5-mini',
    extra: true,
  });
  assert.equal(rejected.success, false);
});
