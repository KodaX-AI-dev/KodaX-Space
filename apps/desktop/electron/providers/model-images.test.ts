import assert from 'node:assert/strict';
import test from 'node:test';
import {
  modelImageSupport,
  modelRejectsImageInput,
  modelRejectsVideoInput,
  readModelImageSupport,
  readModelVideoSupport,
} from './model-images.js';
test('switching to a text-only model overrides provider vision without changing history', () => {
  const provider = { multimodalSupport: 'image-input' as const };
  assert.equal(modelImageSupport({ multimodalSupport: 'none' }, provider), 'none');
  assert.equal(modelImageSupport({ multimodalSupport: 'full' }, provider), 'full');
  assert.equal(modelImageSupport({}, provider), 'image-input');
  assert.equal(modelImageSupport(undefined, undefined), undefined);
});

test('image capability lookup resolves a configured custom provider and its text-only model', async (t) => {
  const sdk = await import('@kodax-ai/kodax/llm');
  sdk.registerCustomProviders([
    {
      name: 'custom-image-fixture',
      protocol: 'openai',
      baseUrl: 'https://image-fixture.invalid/v1',
      model: 'vision',
      apiKeyEnv: 'SPACE_IMAGE_FIXTURE_KEY',
      imageInput: true,
      models: [{ id: 'text', multimodalSupport: 'none' }],
    },
  ]);
  t.after(() => sdk.registerCustomProviders([]));
  assert.equal(await readModelImageSupport('custom-image-fixture', 'vision'), 'image-input');
  assert.equal(await readModelImageSupport('custom-image-fixture', 'text'), 'none');
  await assert.rejects(readModelImageSupport('unknown-image-fixture'), /Unknown provider/);
});

test('a text-only model rejects image input before admission instead of failing the send', async () => {
  const image = [{ kind: 'image' as const, path: '/tmp/a.png', mediaType: 'image/png' }];
  assert.equal(await modelRejectsImageInput(image, 'zhipu-coding', 'glm-5.3'), true);
  assert.equal(await modelRejectsImageInput(image, 'anthropic', 'claude-sonnet-4-5'), false);
  assert.equal(await modelRejectsImageInput([], 'zhipu-coding', 'glm-5.3'), false);
  assert.equal(await modelRejectsImageInput(undefined, 'zhipu-coding', 'glm-5.3'), false);
  assert.equal(await modelRejectsImageInput(image, 'mock'), false);
});

test('video capability lookup and pre-admission guard match built-in and custom video support', async (t) => {
  const video = [{ kind: 'video' as const, path: '/tmp/clip.mp4', mediaType: 'video/mp4' }];
  assert.equal((await readModelVideoSupport('kimi-code', 'k3')).supported, true);
  assert.equal(await modelRejectsVideoInput(video, 'kimi-code', 'k3'), false);
  assert.equal(await modelRejectsVideoInput(video, 'anthropic', 'claude-sonnet-4-5'), true);
  assert.equal(await modelRejectsVideoInput([], 'anthropic', 'claude-sonnet-4-5'), false);
  assert.equal(await modelRejectsVideoInput(video, 'mock'), false);

  const sdk = await import('@kodax-ai/kodax/llm');
  sdk.registerCustomProviders([
    {
      name: 'custom-video-fixture',
      protocol: 'openai',
      baseUrl: 'https://video-fixture.invalid/v1',
      model: 'video-v1',
      apiKeyEnv: 'SPACE_VIDEO_FIXTURE_KEY',
      videoInput: true,
      maxVideoBytes: 12 * 1024 * 1024,
    },
  ]);
  t.after(() => sdk.registerCustomProviders([]));

  const customSupport = await readModelVideoSupport('custom-video-fixture', 'video-v1');
  assert.equal(customSupport.supported, true);
  assert.equal(customSupport.maxVideoBytes, 12 * 1024 * 1024);
  assert.equal(await modelRejectsVideoInput(video, 'custom-video-fixture', 'video-v1'), false);
});

test('custom relay capabilityPreset resolves per-model image support against KodaX 0.8.0-alpha.2', async (t) => {
  const image = [{ kind: 'image' as const, path: '/tmp/a.png', mediaType: 'image/png' }];
  const sdk = await import('@kodax-ai/kodax/llm');
  sdk.registerCustomProviders([
    {
      name: 'custom-relay-openai-preset-fixture',
      protocol: 'openai',
      baseUrl: 'https://relay-openai-fixture.invalid/v1',
      model: 'relay-vision',
      apiKeyEnv: 'SPACE_RELAY_OPENAI_PRESET_KEY',
      reasoning: 'none',
      models: [
        { id: 'relay-vision', capabilityPreset: { provider: 'openai', model: 'gpt-6.2-sol' } },
        'relay-plain',
      ],
    },
    {
      name: 'custom-relay-anthropic-preset-fixture',
      protocol: 'anthropic',
      baseUrl: 'https://relay-anthropic-fixture.invalid/anthropic',
      model: 'relay-claude',
      apiKeyEnv: 'SPACE_RELAY_ANTHROPIC_PRESET_KEY',
      models: [
        { id: 'relay-claude', capabilityPreset: { provider: 'anthropic', model: 'claude-sonnet-5-5' } },
        { id: 'relay-deepseek', capabilityPreset: { provider: 'deepseek', model: 'deepseek-v4-pro' } },
      ],
    },
  ]);
  t.after(() => sdk.registerCustomProviders([]));

  assert.equal(await readModelImageSupport('custom-relay-openai-preset-fixture', 'relay-vision'), 'image-input');
  assert.equal(await modelRejectsImageInput(image, 'custom-relay-openai-preset-fixture', 'relay-vision'), false);
  assert.equal(await readModelImageSupport('custom-relay-openai-preset-fixture', 'relay-plain'), 'none');
  assert.equal(await modelRejectsImageInput(image, 'custom-relay-openai-preset-fixture', 'relay-plain'), true);

  assert.equal(await readModelImageSupport('custom-relay-anthropic-preset-fixture', 'relay-claude'), 'image-input');
  assert.equal(await modelRejectsImageInput(image, 'custom-relay-anthropic-preset-fixture', 'relay-claude'), false);
  assert.equal(await readModelImageSupport('custom-relay-anthropic-preset-fixture', 'relay-deepseek'), 'none');
  assert.equal(await modelRejectsImageInput(image, 'custom-relay-anthropic-preset-fixture', 'relay-deepseek'), true);
});

test('KodaX 0.8.0-alpha.5 multimodal routes handle Kimi K3.2 Flash and MiniMax DeepSeek-Flash videoInput: false', async () => {
  const image = [{ kind: 'image' as const, path: '/tmp/a.png', mediaType: 'image/png' }];
  const video = [{ kind: 'video' as const, path: '/tmp/clip.mp4', mediaType: 'video/mp4' }];

  assert.equal(await readModelImageSupport('kimi', 'kimi-k3.2-flash'), 'image-input');
  assert.equal(await modelRejectsImageInput(image, 'kimi', 'kimi-k3.2-flash'), false);
  assert.equal(await readModelImageSupport('kimi-code', 'k3.2-flash'), 'image-input');
  assert.equal(await modelRejectsImageInput(image, 'kimi-code', 'k3.2-flash'), false);

  assert.equal(await readModelImageSupport('minimax-coding', 'DeepSeek-Flash'), 'image-input');
  assert.equal(await modelRejectsImageInput(image, 'minimax-coding', 'DeepSeek-Flash'), false);
  assert.equal((await readModelVideoSupport('minimax-coding', 'DeepSeek-Flash')).supported, false);
  assert.equal(await modelRejectsVideoInput(video, 'minimax-coding', 'DeepSeek-Flash'), true);
  assert.equal((await readModelVideoSupport('minimax-coding', 'MiniMax-M4')).supported, true);
  assert.equal(await modelRejectsVideoInput(video, 'minimax-coding', 'MiniMax-M4'), false);
});
