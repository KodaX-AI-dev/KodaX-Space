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
