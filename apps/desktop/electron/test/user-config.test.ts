// user-config tests — v0.1.6 cleanup
//
// loader 是 SDK loadConfig 的薄包装；测试用 setUserConfigImpl 注入 mock 验证：
//   - 默认值字段映射 (provider/model/thinking/reasoningMode/permissionMode/customProvidersCount)
//   - permissionMode 四档规范值与旧别名迁移
//   - reasoningCeiling > reasoningMode 优先 (v0.7.29 兼容)
//   - registerKodaxCustomProviders 把数组传给 SDK；空 / undefined skip
//   - SDK loadConfig 抛异常 fallback 全 undefined + count=0
//
// 不测 SDK 端 loadConfig 真行为—— DI mock 隔离。

import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  loadKodaxCompactionConfig,
  loadKodaxConfigOverview,
  loadKodaxCustomProviders,
  loadKodaxProviderModelTiers,
  loadKodaxRunConfig,
  loadKodaxUserDefaults,
  normalizeSpaceCustomProviderForSdk,
  registerKodaxCustomProviders,
  removeKodaxConfigCustomProvider,
  setUserConfigImpl,
  updateKodaxCompactionConfig,
  updateKodaxConfigCustomProvider,
  updateKodaxProviderModelTiers,
  type KodaxUserConfigImpl,
} from '../kodax/user-config.js';

afterEach(() => {
  setUserConfigImpl(null); // 恢复 default
});

function mockUserConfig(
  config: Record<string, unknown>,
  hooks: Partial<{
    registerCalls: Array<{ customProviders?: unknown[] }>;
    throwOnLoad: Error;
    throwOnRegister: Error;
    saveCalls: unknown[];
    beforeSave: (current: Record<string, unknown>, patch: Record<string, unknown>) => void;
  }> = {},
): void {
  const impl: KodaxUserConfigImpl = {
    loadConfig: (() => {
      if (hooks.throwOnLoad) throw hooks.throwOnLoad;
      return config;
    }) as never,
    saveConfig: ((next: Record<string, unknown>) => {
      hooks.saveCalls?.push(next);
      hooks.beforeSave?.(config, next);
      // Match KodaX saveConfig: lock-protected shallow merge, with explicit
      // undefined deleting a top-level key.
      for (const [key, value] of Object.entries(next)) {
        if (value === undefined) delete config[key];
        else config[key] = value;
      }
    }) as never,
    registerCustomProviders: ((cfg: { customProviders?: unknown[] }) => {
      if (hooks.throwOnRegister) throw hooks.throwOnRegister;
      hooks.registerCalls?.push(cfg);
    }) as never,
  };
  setUserConfigImpl(impl);
}

test('empty config leaves optional user fields undefined', async () => {
  mockUserConfig({});
  const d = await loadKodaxUserDefaults();
  assert.equal(d.provider, undefined);
  assert.equal(d.model, undefined);
  assert.equal(d.thinking, undefined);
  assert.equal(d.reasoningMode, undefined);
  assert.equal(d.permissionMode, undefined);
  assert.equal(d.autoModeClassifierModel, undefined);
  assert.equal(d.customProvidersCount, 0);
});

test('full config maps all scalars', async () => {
  mockUserConfig({
    provider: 'ark-coding',
    model: 'glm-5.1',
    thinking: true,
    reasoningMode: 'auto',
    permissionMode: 'accept-edits',
    customProviders: [{ name: 'a' }, { name: 'b' }],
  });
  const d = await loadKodaxUserDefaults();
  assert.equal(d.provider, 'ark-coding');
  assert.equal(d.model, 'glm-5.1');
  assert.equal(d.thinking, true);
  assert.equal(d.reasoningMode, 'auto');
  assert.equal(d.permissionMode, 'accept-edits');
  assert.equal(d.customProvidersCount, 2);
});

test('reasoningCeiling preferred over reasoningMode when both set (v0.7.29+ compat)', async () => {
  mockUserConfig({
    reasoningMode: 'quick',
    reasoningCeiling: 'deep',
  });
  const d = await loadKodaxUserDefaults();
  assert.equal(d.reasoningMode, 'max');
});

test('reasoningCeiling alone is used', async () => {
  mockUserConfig({ reasoningCeiling: 'balanced' });
  const d = await loadKodaxUserDefaults();
  assert.equal(d.reasoningMode, 'medium');
});

test('effort preferred over legacy reasoning fields (v0.7.57 compat)', async () => {
  mockUserConfig({
    effort: 'medium',
    reasoningCeiling: 'deep',
    reasoningMode: 'quick',
  });
  const d = await loadKodaxUserDefaults();
  assert.equal(d.reasoningMode, 'medium');
});

test('effort aliases map to Space reasoning defaults', async () => {
  mockUserConfig({ effort: 'off' });
  assert.equal((await loadKodaxUserDefaults()).reasoningMode, 'off');

  mockUserConfig({ effort: 'max' });
  assert.equal((await loadKodaxUserDefaults()).reasoningMode, 'max');

  mockUserConfig({ effort: 'xhigh' });
  assert.equal((await loadKodaxUserDefaults()).reasoningMode, 'xhigh');

  mockUserConfig({ effort: 'vendor-custom' });
  assert.equal((await loadKodaxUserDefaults()).reasoningMode, 'vendor-custom');
});

test('reasoning unsafe value → undefined', async () => {
  mockUserConfig({ reasoningMode: '../max' });
  const d = await loadKodaxUserDefaults();
  assert.equal(d.reasoningMode, undefined);
});

test('retired KodaX permission aliases migrate to canonical profiles', async () => {
  mockUserConfig({ permissionMode: 'default' });
  assert.equal((await loadKodaxUserDefaults()).permissionMode, 'accept-edits');
  mockUserConfig({ permissionMode: 'bypass-permissions' });
  assert.equal((await loadKodaxUserDefaults()).permissionMode, 'full-access');
  mockUserConfig({ permissionMode: 'auto-in-project' });
  assert.equal((await loadKodaxUserDefaults()).permissionMode, 'auto');
});

test('KodaX canonical permission profiles map 1:1', async () => {
  for (const permissionMode of ['plan', 'accept-edits', 'auto', 'full-access'] as const) {
    mockUserConfig({ permissionMode });
    assert.equal((await loadKodaxUserDefaults()).permissionMode, permissionMode);
  }
});

test('SDK loadConfig throws → safe fallback', async () => {
  mockUserConfig({}, { throwOnLoad: new Error('SDK boom') });
  const d = await loadKodaxUserDefaults();
  assert.equal(d.provider, undefined);
  assert.equal(d.customProvidersCount, 0);
});

test('empty / non-string provider → undefined', async () => {
  mockUserConfig({ provider: '' });
  assert.equal((await loadKodaxUserDefaults()).provider, undefined);
  mockUserConfig({ provider: 123 });
  assert.equal((await loadKodaxUserDefaults()).provider, undefined);
});

test('loadKodaxCustomProviders exposes SDK config custom providers as Space summaries', async () => {
  mockUserConfig({
    customProviders: [
      {
        name: 'newapi-anthropic',
        protocol: 'anthropic',
        baseUrl: 'https://llm.example.com/v1',
        apiKeyEnv: 'NEWAPI_API_KEY',
        model: 'claude-sonnet-4-6',
        models: ['claude-sonnet-4-6', { id: 'claude-opus-4-7' }],
        promptCacheAffinity: true,
        contextWindow: 131_072,
      },
      {
        name: 'unsafe/provider',
        protocol: 'openai',
        baseUrl: 'https://llm.example.com/v1',
        apiKeyEnv: 'UNSAFE_API_KEY',
        model: 'gpt-5',
      },
      {
        name: 'node-options-injection',
        protocol: 'openai',
        baseUrl: 'https://llm.example.com/v1',
        apiKeyEnv: 'NODE_OPTIONS',
        model: 'gpt-5',
      },
      {
        name: 'metadata-ssrf',
        protocol: 'openai',
        baseUrl: 'https://169.254.169.254/latest/meta-data',
        apiKeyEnv: 'METADATA_API_KEY',
        model: 'gpt-5',
      },
    ],
  });

  const providers = await loadKodaxCustomProviders();
  assert.deepEqual(providers, [
    {
      id: 'newapi-anthropic',
      displayName: 'newapi-anthropic',
      protocol: 'anthropic',
      baseUrl: 'https://llm.example.com/v1',
      skipBaseUrlValidation: true,
      apiKeyEnv: 'NEWAPI_API_KEY',
      defaultModel: 'claude-sonnet-4-6',
      models: ['claude-sonnet-4-6', 'claude-opus-4-7'],
      promptCacheAffinity: true,
      contextWindow: 131_072,
    },
    {
      id: 'metadata-ssrf',
      displayName: 'metadata-ssrf',
      protocol: 'openai',
      baseUrl: 'https://169.254.169.254/latest/meta-data',
      skipBaseUrlValidation: true,
      apiKeyEnv: 'METADATA_API_KEY',
      defaultModel: 'gpt-5',
    },
  ]);
});

test('registerKodaxCustomProviders forwards customProviders array to SDK', async () => {
  const calls: Array<{ customProviders?: unknown[] }> = [];
  mockUserConfig(
    {
      customProviders: [
        {
          name: 'p1',
          protocol: 'anthropic',
          baseUrl: 'https://p1.example.com/v1/',
          apiKeyEnv: 'P1_API_KEY',
          model: 'claude-sonnet-4-6',
          promptCacheAffinity: true,
          contextWindow: 200_000,
        },
        {
          name: 'bad-env',
          protocol: 'anthropic',
          baseUrl: 'https://p2.example.com/v1',
          apiKeyEnv: 'NODE_OPTIONS',
          model: 'claude-sonnet-4-6',
        },
        {
          name: 'bad-url',
          protocol: 'anthropic',
          baseUrl: 'http://169.254.169.254/latest/meta-data',
          apiKeyEnv: 'P3_API_KEY',
          model: 'claude-sonnet-4-6',
        },
      ],
    },
    { registerCalls: calls },
  );
  await registerKodaxCustomProviders();
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].customProviders, [
    {
      name: 'p1',
      protocol: 'anthropic',
      baseUrl: 'https://p1.example.com/v1',
      apiKeyEnv: 'P1_API_KEY',
      model: 'claude-sonnet-4-6',
      promptCacheAffinity: true,
      contextWindow: 200_000,
    },
    {
      name: 'bad-url',
      protocol: 'anthropic',
      baseUrl: 'http://169.254.169.254/latest/meta-data',
      apiKeyEnv: 'P3_API_KEY',
      model: 'claude-sonnet-4-6',
    },
  ]);
});

test('registerKodaxCustomProviders preserves image-input capability from KodaX config', async () => {
  const calls: Array<{ customProviders?: unknown[] }> = [];
  mockUserConfig(
    {
      customProviders: [
        {
          name: 'vision-gateway',
          protocol: 'openai',
          baseUrl: 'https://vision.example.com/v1',
          apiKeyEnv: 'VISION_GATEWAY_API_KEY',
          model: 'qwen-vl',
          imageInput: true,
        },
      ],
    },
    { registerCalls: calls },
  );

  assert.deepEqual(await loadKodaxCustomProviders(), [
    {
      id: 'vision-gateway',
      displayName: 'vision-gateway',
      protocol: 'openai',
      baseUrl: 'https://vision.example.com/v1',
      skipBaseUrlValidation: true,
      apiKeyEnv: 'VISION_GATEWAY_API_KEY',
      defaultModel: 'qwen-vl',
      imageInput: true,
    },
  ]);

  await registerKodaxCustomProviders();
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].customProviders, [
    {
      name: 'vision-gateway',
      protocol: 'openai',
      baseUrl: 'https://vision.example.com/v1',
      apiKeyEnv: 'VISION_GATEWAY_API_KEY',
      model: 'qwen-vl',
      imageInput: true,
    },
  ]);
});

test('registerKodaxCustomProviders merges Space custom providers into SDK registry config', async () => {
  const calls: Array<{ customProviders?: unknown[] }> = [];
  mockUserConfig(
    {
      customProviders: [
        {
          name: 'sdk-custom',
          protocol: 'openai',
          baseUrl: 'https://sdk.example.com/v1',
          apiKeyEnv: 'SDK_API_KEY',
          model: 'sdk-model',
          models: [{ id: 'sdk-model', contextWindow: 64_000 }],
          verifyStrategy: 'openai-models',
        },
        {
          name: 'custom_0123456789abcdef',
          protocol: 'openai',
          baseUrl: 'https://old-space.example.com/v1',
          apiKeyEnv: 'OLD_SPACE_API_KEY',
          model: 'space-model',
          models: [
            { id: 'space-model', contextWindow: 262_144, maxOutputTokens: 16_384 },
            { id: 'removed-space-model', contextWindow: 32_768 },
          ],
          capabilityProfile: { supportsTools: true },
          maxOutputTokens: 32_768,
          reasoning: { effortStrategy: 'openai-chat-effort', defaultEffort: 'high' },
        },
      ],
    },
    { registerCalls: calls },
  );

  await registerKodaxCustomProviders([
    {
      id: 'custom_0123456789abcdef',
      protocol: 'anthropic',
      baseUrl: 'https://space.example.com/v1/',
      apiKeyEnv: 'SPACE_API_KEY',
      defaultModel: 'space-model',
      models: ['space-model', 'space-alt'],
      promptCacheAffinity: true,
      imageInput: true,
      contextWindow: 131_072,
    },
    {
      id: 'custom_1111111111111111',
      protocol: 'anthropic',
      baseUrl: 'https://space.example.com/v1',
      apiKeyEnv: 'NODE_OPTIONS',
      defaultModel: 'space-model',
    },
    {
      id: 'custom_2222222222222222',
      protocol: 'anthropic',
      baseUrl: 'https://127.0.0.1/v1',
      apiKeyEnv: 'SPACE_LOCAL_API_KEY',
      defaultModel: 'space-model',
    },
  ]);

  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].customProviders, [
    {
      name: 'sdk-custom',
      protocol: 'openai',
      baseUrl: 'https://sdk.example.com/v1',
      apiKeyEnv: 'SDK_API_KEY',
      model: 'sdk-model',
      models: [{ id: 'sdk-model', contextWindow: 64_000 }],
      verifyStrategy: 'openai-models',
    },
    {
      name: 'custom_0123456789abcdef',
      protocol: 'anthropic',
      baseUrl: 'https://space.example.com/v1',
      apiKeyEnv: 'SPACE_API_KEY',
      model: 'space-model',
      models: [{ id: 'space-model', contextWindow: 262_144, maxOutputTokens: 16_384 }, 'space-alt'],
      promptCacheAffinity: true,
      imageInput: true,
      contextWindow: 131_072,
      capabilityProfile: { supportsTools: true },
      maxOutputTokens: 32_768,
      reasoning: { effortStrategy: 'openai-chat-effort', defaultEffort: 'high' },
    },
  ]);
});

test('registerKodaxCustomProviders skips when customProviders empty', async () => {
  const calls: Array<{ customProviders?: unknown[] }> = [];
  mockUserConfig({ customProviders: [] }, { registerCalls: calls });
  await registerKodaxCustomProviders();
  assert.equal(calls.length, 0);
});

test('registerKodaxCustomProviders skips when customProviders absent', async () => {
  const calls: Array<{ customProviders?: unknown[] }> = [];
  mockUserConfig({}, { registerCalls: calls });
  await registerKodaxCustomProviders();
  assert.equal(calls.length, 0);
});

test('registerKodaxCustomProviders silent on SDK loadConfig throw', async () => {
  const calls: Array<{ customProviders?: unknown[] }> = [];
  mockUserConfig(
    { customProviders: [{ name: 'p1' }] },
    { throwOnLoad: new Error('config corrupt'), registerCalls: calls },
  );
  // 不应抛
  await registerKodaxCustomProviders();
  assert.equal(calls.length, 0);
});

test('registerKodaxCustomProviders silent when registerCustomProviders throws after successful loadConfig (reviewer LOW-B)', async () => {
  const calls: Array<{ customProviders?: unknown[] }> = [];
  mockUserConfig(
    { customProviders: [{ name: 'p1', protocol: 'anthropic' }] },
    { throwOnRegister: new Error('LLM registry rejected'), registerCalls: calls },
  );
  // SDK loadConfig 成功，registerCustomProviders 抛 — Space 应当吞掉异常不阻塞启动
  await registerKodaxCustomProviders();
  // calls 数组没 push (因为 throw 在 push 前)，但更重要是 await 完成不向上抛
  assert.equal(calls.length, 0);
});
test('updateKodaxConfigCustomProvider writes back custom provider and renames selected default', async () => {
  const config: Record<string, unknown> = {
    provider: 'sdk-custom',
    model: 'keep-model',
    customProviders: [
      {
        name: 'sdk-custom',
        protocol: 'openai',
        baseUrl: 'https://old.example.com/v1',
        apiKeyEnv: 'OLD_API_KEY',
        model: 'old-model',
      },
    ],
  };
  const saveCalls: unknown[] = [];
  mockUserConfig(config, { saveCalls });

  const result = await updateKodaxConfigCustomProvider('sdk-custom', {
    displayName: 'sdk-renamed',
    protocol: 'anthropic',
    baseUrl: 'https://new.example.com/v1',
    apiKeyEnv: 'NEW_API_KEY',
    defaultModel: 'new-model',
    models: ['new-model', 'new-alt'],
    imageInput: true,
    contextWindow: 262_144,
  });

  assert.deepEqual(result, { updated: true, providerId: 'sdk-renamed' });
  assert.equal(saveCalls.length, 1);
  assert.equal(config.provider, 'sdk-renamed');
  assert.equal(config.model, 'keep-model');
  assert.deepEqual(config.customProviders, [
    {
      name: 'sdk-renamed',
      protocol: 'anthropic',
      baseUrl: 'https://new.example.com/v1',
      apiKeyEnv: 'NEW_API_KEY',
      model: 'new-model',
      models: ['new-model', 'new-alt'],
      imageInput: true,
      contextWindow: 262_144,
    },
  ]);
});
test('updateKodaxConfigCustomProvider clears modeled opt-ins but preserves unmodeled CLI fields', async () => {
  // Space-form-modeled fields must disappear when omitted by an update (the user cleared
  // them); unmodeled fields the KodaX CLI set (reasoningProfile, custom headers,
  // supportsThinking) must survive the merge.
  const config: Record<string, unknown> = {
    customProviders: [
      {
        name: 'sdk-custom',
        protocol: 'openai',
        baseUrl: 'https://old.example.com/v1',
        apiKeyEnv: 'OLD_API_KEY',
        model: 'old-model',
        models: [
          { id: 'old-model', contextWindow: 131_072, maxOutputTokens: 8_192 },
          { id: 'removed-model', contextWindow: 16_384 },
        ],
        promptCacheAffinity: true,
        imageInput: true,
        contextWindow: 200_000,
        reasoning: { efforts: ['low', 'high'], default: 'high' },
        reasoningProfile: { effortStrategy: 'openai-chat-effort' },
        supportsThinking: true,
        headers: { 'x-cli-only': '1' },
      },
    ],
  };
  const saveCalls: unknown[] = [];
  mockUserConfig(config, { saveCalls });

  // update omits both modeled opt-ins → user cleared them in the form
  const result = await updateKodaxConfigCustomProvider('sdk-custom', {
    displayName: 'sdk-custom',
    protocol: 'openai',
    baseUrl: 'https://old.example.com/v1',
    apiKeyEnv: 'OLD_API_KEY',
    defaultModel: 'old-model',
    models: ['old-model'],
  });

  assert.deepEqual(result, { updated: true, providerId: 'sdk-custom' });
  const providers = config.customProviders as Array<Record<string, unknown>>;
  assert.equal(providers.length, 1);
  const p = providers[0];
  assert.equal('reasoning' in p, false, 'reasoning must be cleared, not preserved');
  assert.equal(
    'promptCacheAffinity' in p,
    false,
    'promptCacheAffinity must be cleared, not preserved',
  );
  assert.equal('imageInput' in p, false, 'imageInput must be cleared, not preserved');
  assert.equal('contextWindow' in p, false, 'contextWindow must be cleared, not preserved');
  assert.deepEqual(p.models, [{ id: 'old-model', contextWindow: 131_072, maxOutputTokens: 8_192 }]);
  // unmodeled CLI fields survive:
  assert.deepEqual(p.reasoningProfile, { effortStrategy: 'openai-chat-effort' });
  assert.equal(p.supportsThinking, true);
  assert.deepEqual(p.headers, { 'x-cli-only': '1' });
});

test('updateKodaxConfigCustomProvider rejects duplicate KodaX config provider names', async () => {
  const config: Record<string, unknown> = {
    customProviders: [
      {
        name: 'sdk-custom',
        protocol: 'openai',
        baseUrl: 'https://old.example.com/v1',
        apiKeyEnv: 'OLD_API_KEY',
        model: 'old-model',
      },
      {
        name: 'existing-custom',
        protocol: 'openai',
        baseUrl: 'https://existing.example.com/v1',
        apiKeyEnv: 'EXISTING_API_KEY',
        model: 'existing-model',
      },
    ],
  };
  const saveCalls: unknown[] = [];
  mockUserConfig(config, { saveCalls });

  await assert.rejects(
    () =>
      updateKodaxConfigCustomProvider('sdk-custom', {
        displayName: 'existing-custom',
        protocol: 'openai',
        baseUrl: 'https://new.example.com/v1',
        apiKeyEnv: 'NEW_API_KEY',
        defaultModel: 'new-model',
      }),
    /already exists/,
  );
  assert.equal(saveCalls.length, 0);
});

test('removeKodaxConfigCustomProvider writes back customProviders and clears selected default', async () => {
  const config: Record<string, unknown> = {
    provider: 'sdk-custom',
    customProviders: [
      {
        name: 'sdk-custom',
        protocol: 'openai',
        baseUrl: 'https://old.example.com/v1',
        apiKeyEnv: 'OLD_API_KEY',
        model: 'old-model',
      },
      {
        name: 'keep-custom',
        protocol: 'openai',
        baseUrl: 'https://keep.example.com/v1',
        apiKeyEnv: 'KEEP_API_KEY',
        model: 'keep-model',
      },
    ],
  };
  mockUserConfig(config);

  assert.equal(await removeKodaxConfigCustomProvider('sdk-custom'), true);
  assert.equal(config.provider, undefined);
  assert.deepEqual(config.customProviders, [
    {
      name: 'keep-custom',
      protocol: 'openai',
      baseUrl: 'https://keep.example.com/v1',
      apiKeyEnv: 'KEEP_API_KEY',
      model: 'keep-model',
    },
  ]);
});

test('load/update KodaX compaction config preserves unrelated config fields', async () => {
  const config: Record<string, unknown> = {
    provider: 'zhipu-coding',
    model: 'glm-5.2',
    compaction: {
      enabled: true,
      triggerPercent: 75,
      contextWindow: 1_000_000,
      pruningGapRatio: 0.8,
      customFutureField: 'keep-me',
    },
    mcpServers: {
      filesystem: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem'] },
    },
  };
  const saveCalls: unknown[] = [];
  mockUserConfig(config, { saveCalls });

  assert.deepEqual(await loadKodaxCompactionConfig(), {
    enabled: true,
    triggerPercent: 75,
    contextWindow: 1_000_000,
  });

  const overview = await updateKodaxCompactionConfig({
    enabled: false,
    triggerPercent: 60,
  } as unknown as Parameters<typeof updateKodaxCompactionConfig>[0]);

  assert.equal(saveCalls.length, 1);
  assert.deepEqual(Object.keys(saveCalls[0] as object), ['compaction']);
  assert.equal(config.provider, 'zhipu-coding');
  assert.equal(config.model, 'glm-5.2');
  assert.deepEqual(config.compaction, {
    pruningGapRatio: 0.8,
    customFutureField: 'keep-me',
    enabled: true,
    triggerPercent: 60,
  });
  assert.equal(overview.compaction.enabled, true);
  assert.equal(overview.compaction.triggerPercent, 60);
  assert.equal(overview.mcp.globalServers, 1);
  assert.equal(overview.mcp.globalSource, 'legacy-user');
  assert.match(overview.mcp.globalPath, /integrations[\\/]mcp\.json$/);
});

test('KodaX 0.7.96 Run config ignores legacy sandbox envPass', async () => {
  const names = Array.from({ length: 129 }, (_, index) => `SPACE_ENV_${index}`);
  mockUserConfig({ sandbox: { envPass: names } });

  assert.deepEqual(await loadKodaxRunConfig(), { compaction: { enabled: true } });
  const overview = await loadKodaxConfigOverview();
  assert.equal(overview.sandbox.totalEnvPass, 129);
  assert.equal(overview.sandbox.editable, false);
});

test('compaction patches preserve concurrent unrelated config writes', async () => {
  const config: Record<string, unknown> = {
    model: 'before-compaction-write',
    compaction: { enabled: true, triggerPercent: 75, futurePolicy: 'keep-me' },
  };
  const saveCalls: unknown[] = [];
  mockUserConfig(config, {
    saveCalls,
    beforeSave: (current) => {
      current.model = 'written-concurrently';
      current.sandbox = { envPass: ['GH_TOKEN'] };
    },
  });

  await updateKodaxCompactionConfig({ enabled: true, triggerPercent: 60 });
  assert.equal(config.model, 'written-concurrently');
  assert.deepEqual(config.sandbox, { envPass: ['GH_TOKEN'] });
  assert.deepEqual(Object.keys(saveCalls[0] as object), ['compaction']);
});

test('KodaX config overview reports the project split MCP integration source', async () => {
  const projectRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'kodax-space-overview-'));
  try {
    const integrationDir = path.join(projectRoot, '.kodax', 'integrations');
    await fsp.mkdir(integrationDir, { recursive: true });
    await fsp.writeFile(
      path.join(integrationDir, 'mcp.json'),
      JSON.stringify({
        version: 1,
        servers: {
          projectDocs: {
            command: 'node',
            args: ['project-docs.js'],
          },
        },
      }),
      'utf8',
    );
    mockUserConfig({});

    const overview = await loadKodaxConfigOverview(projectRoot);
    assert.equal(overview.mcp.projectConfigExists, true);
    assert.equal(overview.mcp.projectSource, 'user');
    assert.equal(overview.mcp.projectServers, 1);
    assert.equal(
      overview.mcp.projectPath,
      path.join(projectRoot, '.kodax', 'integrations', 'mcp.json'),
    );
  } finally {
    await fsp.rm(projectRoot, { recursive: true, force: true });
  }
});

test('KodaX compaction stays enabled and clamps thresholds to 15-90', async () => {
  mockUserConfig({
    compaction: {
      enabled: false,
      triggerPercent: 95,
    },
  });

  assert.deepEqual(await loadKodaxCompactionConfig(), { enabled: true, triggerPercent: 90 });
  const overview = await loadKodaxConfigOverview();
  assert.deepEqual(overview.compaction, { enabled: true, triggerPercent: 90 });
});

test('user defaults report the optional Auto[LLM] classifier model', async () => {
  mockUserConfig({
    autoMode: {
      engine: 'rules',
      classifierModel: ' fast-provider:classifier ',
      timeoutMs: 35_500,
      speculativeWindowMs: 750,
    },
  });

  assert.equal((await loadKodaxUserDefaults()).autoModeClassifierModel, 'fast-provider:classifier');
});

test('Auto[LLM] classifier environment override still wins', async () => {
  const previous = process.env.KODAX_AUTO_MODE_CLASSIFIER_MODEL;
  try {
    process.env.KODAX_AUTO_MODE_CLASSIFIER_MODEL = 'env-provider:classifier';
    mockUserConfig({ autoMode: { classifierModel: 'file-provider:classifier' } });
    assert.equal(
      (await loadKodaxUserDefaults()).autoModeClassifierModel,
      'env-provider:classifier',
    );
  } finally {
    if (previous === undefined) delete process.env.KODAX_AUTO_MODE_CLASSIFIER_MODEL;
    else process.env.KODAX_AUTO_MODE_CLASSIFIER_MODEL = previous;
    setUserConfigImpl(null);
  }
});

test('KodaX config overview clamps out-of-range compaction percentages', async () => {
  mockUserConfig({
    compaction: {
      enabled: true,
      triggerPercent: 101,
      contextWindow: 500,
    },
  });

  const overview = await loadKodaxConfigOverview();
  assert.deepEqual(overview.compaction, { enabled: true, triggerPercent: 90 });
});

// NOTE: reasoning is a Space-form-MODELED field (the form pre-fills it from the record and
// re-sends it on every save), so an omitted reasoning in an update means the user deliberately
// cleared it — see the "clears the reasoning declaration..." test above. Unmodeled fields the
// form never touches (customHeaders/reasoningProfile) are still preserved through the merge.
test('updateKodaxConfigCustomProvider keeps unmodeled CLI fields while updating modeled ones', async () => {
  const config: Record<string, unknown> = {
    customProviders: [
      {
        name: 'my-gw',
        protocol: 'openai',
        baseUrl: 'https://gw.example.com/v1',
        apiKeyEnv: 'MY_GW_API_KEY',
        model: 'm1',
        // unmodeled field set outside Space (e.g. hand-edited config.json / CLI)
        customHeaders: { 'x-team': 'a' },
        reasoning: { effortStrategy: 'openai-chat-effort', defaultEffort: 'high' },
      },
    ],
  };
  mockUserConfig(config);

  const res = await updateKodaxConfigCustomProvider('my-gw', {
    displayName: 'my-gw',
    protocol: 'openai',
    baseUrl: 'https://gw.example.com/v2',
    apiKeyEnv: 'MY_GW_API_KEY',
    defaultModel: 'm2',
  });
  assert.equal(res.updated, true);

  const saved = (config.customProviders as Array<Record<string, unknown>>)[0];
  assert.equal(saved.baseUrl, 'https://gw.example.com/v2');
  assert.equal(saved.model, 'm2');
  // Unmodeled field preserved (not clobbered by the rebuild):
  assert.deepEqual(saved.customHeaders, { 'x-team': 'a' });
  assert.deepEqual(saved.reasoning, {
    effortStrategy: 'openai-chat-effort',
    defaultEffort: 'high',
  });
});

test('updateKodaxConfigCustomProvider applies a form-supplied reasoning declaration', async () => {
  const config: Record<string, unknown> = {
    customProviders: [
      {
        name: 'gw',
        protocol: 'openai',
        baseUrl: 'https://x.example.com/v1',
        apiKeyEnv: 'GW_KEY',
        model: 'm',
        reasoning: 'none',
      },
    ],
  };
  mockUserConfig(config);

  await updateKodaxConfigCustomProvider('gw', {
    displayName: 'gw',
    protocol: 'openai',
    baseUrl: 'https://x.example.com/v1',
    apiKeyEnv: 'GW_KEY',
    defaultModel: 'm',
    reasoning: { efforts: ['low', 'high'], default: 'low' },
  });

  const saved = (config.customProviders as Array<Record<string, unknown>>)[0];
  assert.deepEqual(saved.reasoning, { efforts: ['low', 'high'], default: 'low' });
});

// rc.6 imagePixelCap lives on model descriptors only. Space shows one provider-level value
// when the default model and every listed model share it; per-model CLI caps stay untouched.
function glmProvider(models: unknown[]): Record<string, unknown> {
  return {
    name: 'glm-gateway',
    protocol: 'openai',
    baseUrl: 'https://glm.example.com/v1',
    apiKeyEnv: 'GLM_GATEWAY_API_KEY',
    model: 'glm-v',
    models,
  };
}

test('loadKodaxCustomProviders shows an image pixel cap only when every model shares it', async () => {
  mockUserConfig({
    customProviders: [
      glmProvider([
        { id: 'glm-v', imagePixelCap: 6_100_000 },
        { id: 'glm-v-alt', imagePixelCap: 6_100_000 },
      ]),
      { ...glmProvider([{ id: 'glm-v', imagePixelCap: 6_100_000 }, 'glm-v-alt']), name: 'mixed' },
    ],
  });
  const [shared, mixed] = await loadKodaxCustomProviders();
  assert.equal(shared?.imagePixelCap, 6_100_000);
  assert.equal(mixed !== undefined && 'imagePixelCap' in mixed, false);
});

test('registerKodaxCustomProviders forwards per-model image pixel caps unchanged', async () => {
  const calls: Array<{ customProviders?: unknown[] }> = [];
  const models = [{ id: 'glm-v', imagePixelCap: 6_100_000 }, 'glm-v-alt'];
  mockUserConfig({ customProviders: [glmProvider(models)] }, { registerCalls: calls });
  await registerKodaxCustomProviders();
  assert.deepEqual((calls[0]?.customProviders?.[0] as { models?: unknown }).models, models);
});

test('a Space provider image pixel cap is declared on the default model and every listed model', async () => {
  const calls: Array<{ customProviders?: unknown[] }> = [];
  mockUserConfig({}, { registerCalls: calls });
  await registerKodaxCustomProviders([
    {
      id: 'custom_0123456789abcdef',
      protocol: 'openai',
      baseUrl: 'https://glm.example.com/v1',
      apiKeyEnv: 'GLM_GATEWAY_API_KEY',
      defaultModel: 'glm-v',
      models: ['glm-v-alt'],
      imagePixelCap: 6_100_000,
    },
  ]);
  assert.deepEqual((calls[0]?.customProviders?.[0] as { models?: unknown }).models, [
    { id: 'glm-v', imagePixelCap: 6_100_000 },
    { id: 'glm-v-alt', imagePixelCap: 6_100_000 },
  ]);
});

const glmUpdate = {
  displayName: 'glm-gateway',
  protocol: 'openai' as const,
  baseUrl: 'https://glm.example.com/v1',
  apiKeyEnv: 'GLM_GATEWAY_API_KEY',
  defaultModel: 'glm-v',
  models: ['glm-v', 'glm-v-alt'],
};

async function updateGlmModels(existing: unknown[], imagePixelCap?: number): Promise<unknown> {
  const config: Record<string, unknown> = { customProviders: [glmProvider(existing)] };
  mockUserConfig(config);
  await updateKodaxConfigCustomProvider('glm-gateway', {
    ...glmUpdate,
    ...(imagePixelCap !== undefined ? { imagePixelCap } : {}),
  });
  return (config.customProviders as Array<{ models?: unknown }>)[0]?.models;
}

test('updating the image pixel cap writes it to every model and keeps CLI descriptor fields', async () => {
  const models = await updateGlmModels(
    [{ id: 'glm-v', contextWindow: 131_072, imagePixelCap: 1_000_000 }, 'glm-v-alt'],
    6_100_000,
  );
  assert.deepEqual(models, [
    { id: 'glm-v', contextWindow: 131_072, imagePixelCap: 6_100_000 },
    { id: 'glm-v-alt', imagePixelCap: 6_100_000 },
  ]);
});

test('clearing a shared image pixel cap removes it but leaves per-model CLI caps alone', async () => {
  const cleared = await updateGlmModels([
    { id: 'glm-v', contextWindow: 131_072, imagePixelCap: 6_100_000 },
    { id: 'glm-v-alt', imagePixelCap: 6_100_000 },
  ]);
  assert.deepEqual(cleared, [{ id: 'glm-v', contextWindow: 131_072 }, { id: 'glm-v-alt' }]);

  const perModel = [{ id: 'glm-v', imagePixelCap: 6_100_000 }, 'glm-v-alt'];
  assert.deepEqual(await updateGlmModels(perModel), perModel);
});

test('custom provider round-trips OpenAI Responses API, baseProvider, and video settings', async () => {
  const config: Record<string, unknown> = {
    customProviders: [
      {
        name: 'openai-resp',
        protocol: 'openai',
        api: 'responses',
        baseProvider: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        apiKeyEnv: 'OPENAI_ALT_KEY',
        model: 'gpt-6.2-sol',
      },
      {
        name: 'video-gw',
        protocol: 'openai',
        api: 'chat-completions',
        baseUrl: 'https://video.example.com/v1',
        apiKeyEnv: 'VIDEO_GW_KEY',
        model: 'video-model',
        videoInput: true,
        maxVideoBytes: 16 * 1024 * 1024,
      },
    ],
  };
  mockUserConfig(config);

  const loaded = await loadKodaxCustomProviders();
  assert.equal(loaded[0]?.api, 'responses');
  assert.equal(loaded[0]?.baseProvider, 'openai');
  assert.equal(loaded[1]?.api, 'chat-completions');
  assert.equal(loaded[1]?.videoInput, true);
  assert.equal(loaded[1]?.maxVideoBytes, 16 * 1024 * 1024);

  // Clearing videoInput and switching to Responses API replaces modeled keys cleanly.
  await updateKodaxConfigCustomProvider('video-gw', {
    displayName: 'video-gw',
    protocol: 'openai',
    api: 'responses',
    baseProvider: 'openai',
    baseUrl: 'https://video.example.com/v1',
    apiKeyEnv: 'VIDEO_GW_KEY',
    defaultModel: 'video-model',
  });
  const updated = (config.customProviders as Array<Record<string, unknown>>)[1];
  assert.equal(updated?.api, 'responses');
  assert.equal(updated?.baseProvider, 'openai');
  assert.equal('videoInput' in (updated ?? {}), false);
  assert.equal('maxVideoBytes' in (updated ?? {}), false);
});

test('custom provider without apiKeyEnv (FEATURE_329) loads and registers without injecting empty apiKeyEnv', async () => {
  const calls: Array<{ customProviders?: unknown[] }> = [];
  mockUserConfig(
    {
      customProviders: [
        {
          name: 'keyless-cli-gw',
          protocol: 'openai',
          baseUrl: 'https://cli-gw.example.com/v1',
          model: 'gpt-6.2-sol',
        },
      ],
    },
    { registerCalls: calls },
  );

  const loaded = await loadKodaxCustomProviders();
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0]?.id, 'keyless-cli-gw');
  assert.equal(loaded[0]?.apiKeyEnv, '');

  await registerKodaxCustomProviders();
  const registered = calls[0]?.customProviders?.[0] as Record<string, unknown> | undefined;
  assert.equal(registered?.name, 'keyless-cli-gw');
  assert.equal('apiKeyEnv' in (registered ?? {}), false);
});

test('loadKodaxCustomProviders and registerKodaxCustomProviders preserve baseProvider', async () => {
  const calls: Array<{ customProviders?: unknown[] }> = [];
  mockUserConfig(
    {
      customProviders: [
        {
          name: 'anthropic-team',
          protocol: 'anthropic',
          baseUrl: 'https://api.anthropic.com',
          baseProvider: 'anthropic',
          apiKeyEnv: 'ANTHROPIC_TEAM_API_KEY',
          model: 'claude-sonnet-5-5',
        },
      ],
    },
    { registerCalls: calls },
  );

  const loaded = await loadKodaxCustomProviders();
  assert.equal(loaded[0]?.baseProvider, 'anthropic');

  await registerKodaxCustomProviders([
    {
      id: 'custom_0123456789abcdef',
      protocol: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      baseProvider: 'openai',
      apiKeyEnv: 'OPENAI_SECOND_API_KEY',
      defaultModel: 'gpt-6.2-sol',
    },
  ]);

  assert.equal(
    (calls[0]?.customProviders?.[0] as { baseProvider?: unknown })?.baseProvider,
    'anthropic',
  );
  assert.equal(
    (calls[0]?.customProviders?.[1] as { baseProvider?: unknown })?.baseProvider,
    'openai',
  );
});

test('updateKodaxConfigCustomProvider sets and clears baseProvider cleanly', async () => {
  const config: Record<string, unknown> = {
    customProviders: [
      {
        name: 'anthropic-team',
        protocol: 'anthropic',
        baseUrl: 'https://api.anthropic.com',
        apiKeyEnv: 'ANTHROPIC_TEAM_API_KEY',
        model: 'claude-sonnet-5-5',
      },
    ],
  };
  mockUserConfig(config);

  await updateKodaxConfigCustomProvider('anthropic-team', {
    displayName: 'anthropic-team',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    baseProvider: 'anthropic',
    apiKeyEnv: 'ANTHROPIC_TEAM_API_KEY',
    defaultModel: 'claude-sonnet-5-5',
  });
  assert.equal(
    (config.customProviders as Array<{ baseProvider?: unknown }>)[0]?.baseProvider,
    'anthropic',
  );

  await updateKodaxConfigCustomProvider('anthropic-team', {
    displayName: 'anthropic-team',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    apiKeyEnv: 'ANTHROPIC_TEAM_API_KEY',
    defaultModel: 'claude-sonnet-5-5',
  });
  assert.equal(
    'baseProvider' in ((config.customProviders as Array<Record<string, unknown>>)[0] ?? {}),
    false,
  );
});

test('loadKodaxCustomProviders, registerKodaxCustomProviders, and updateKodaxConfigCustomProvider handle modelCapabilityPresets cleanly', async () => {
  const calls: Array<{ customProviders?: unknown[] }> = [];
  const config: Record<string, unknown> = {
    customProviders: [
      {
        name: 'glm-relay',
        protocol: 'openai',
        baseUrl: 'https://gateway.example.com/v1',
        apiKeyEnv: 'GLM_RELAY_KEY',
        model: 'relay-glm',
        models: [
          {
            id: 'relay-glm',
            wireModel: 'zai/glm-5.3',
            capabilityPreset: { provider: 'zhipu', model: 'glm-5.3' },
          },
          'relay-plain',
        ],
      },
    ],
  };
  mockUserConfig(config, { registerCalls: calls });

  const loaded = await loadKodaxCustomProviders();
  assert.deepEqual(loaded[0]?.models, ['relay-glm', 'relay-plain']);
  assert.deepEqual(loaded[0]?.modelCapabilityPresets, {
    'relay-glm': { provider: 'zhipu', model: 'glm-5.3' },
  });

  await registerKodaxCustomProviders([
    {
      id: 'custom_0123456789abcdef',
      protocol: 'openai',
      baseUrl: 'https://proxy.example.com/v1',
      apiKeyEnv: 'PROXY_KEY',
      defaultModel: 'relay-glm',
      models: ['relay-glm', 'relay-plain'],
      modelCapabilityPresets: {
        'relay-glm': { provider: 'zhipu', model: 'glm-5.3' },
      },
    },
  ]);

  const registeredSpace = calls[0]?.customProviders?.[1] as {
    models?: unknown[];
  };
  assert.deepEqual(registeredSpace?.models, [
    { id: 'relay-glm', capabilityPreset: { provider: 'zhipu', model: 'glm-5.3' } },
    'relay-plain',
  ]);

  // Verify the real KodaX SDK accepts the serialized Space custom provider config and applies the preset.
  const { createCustomProvider } = await import('@kodax-ai/kodax/llm');
  const sdkProvider = createCustomProvider(
    calls[0]?.customProviders?.[1] as Parameters<typeof createCustomProvider>[0],
  );
  assert.equal(sdkProvider.getEffectiveContextWindow('relay-glm'), 1_000_000);
  assert.equal(sdkProvider.getEffectiveMaxOutputTokens('relay-glm'), 131_072);

  // Clearing modelCapabilityPresets in Space strips capabilityPreset while preserving CLI-only wireModel.
  await updateKodaxConfigCustomProvider('glm-relay', {
    displayName: 'glm-relay',
    protocol: 'openai',
    baseUrl: 'https://gateway.example.com/v1',
    apiKeyEnv: 'GLM_RELAY_KEY',
    defaultModel: 'relay-glm',
    models: ['relay-glm', 'relay-plain'],
  });
  const updatedModels = (config.customProviders as Array<{ models?: unknown[] }>)[0]?.models;
  assert.deepEqual(updatedModels, [{ id: 'relay-glm', wireModel: 'zai/glm-5.3' }, 'relay-plain']);

  // Responses API rejects modelCapabilityPresets during SDK normalization.
  const rejected = normalizeSpaceCustomProviderForSdk({
    id: 'custom_1111111111111111',
    protocol: 'openai',
    api: 'responses',
    baseUrl: 'https://proxy.example.com/v1',
    apiKeyEnv: 'PROXY_KEY',
    defaultModel: 'relay-glm',
    modelCapabilityPresets: {
      'relay-glm': { provider: 'zhipu', model: 'glm-5.3' },
    },
  });
  assert.equal(rejected, null);
});

test('custom providers round-trip fastModel and deepModel through Space config and live SDK', async () => {
  const calls: Array<{ customProviders?: unknown[] }> = [];
  const config: Record<string, unknown> = {
    customProviders: [
      {
        name: 'tiered-relay',
        protocol: 'openai',
        baseUrl: 'https://relay.example.com/v1',
        apiKeyEnv: 'TIERED_RELAY_KEY',
        model: 'relay-main',
        fastModel: 'relay-fast',
        deepModel: 'relay-deep',
      },
    ],
  };
  mockUserConfig(config, { registerCalls: calls });

  const loaded = await loadKodaxCustomProviders();
  assert.equal(loaded[0]?.fastModel, 'relay-fast');
  assert.equal(loaded[0]?.deepModel, 'relay-deep');

  await registerKodaxCustomProviders([
    {
      id: 'custom_abcdef0123456789',
      protocol: 'openai',
      baseUrl: 'https://space-relay.example.com/v1',
      apiKeyEnv: 'SPACE_RELAY_KEY',
      defaultModel: 'space-main',
      fastModel: 'space-fast',
      deepModel: 'space-deep',
    },
  ]);

  const registered = calls[0]?.customProviders?.[1] as Record<string, unknown> | undefined;
  assert.equal(registered?.fastModel, 'space-fast');
  assert.equal(registered?.deepModel, 'space-deep');

  const { createCustomProvider } = await import('@kodax-ai/kodax/llm');
  const sdkProvider = createCustomProvider(
    registered as unknown as Parameters<typeof createCustomProvider>[0],
  );
  assert.deepEqual(sdkProvider.getTierModels(), { fast: 'space-fast', deep: 'space-deep' });

  // Clearing fastModel / deepModel on update removes them cleanly from config.json.
  await updateKodaxConfigCustomProvider('tiered-relay', {
    displayName: 'tiered-relay',
    protocol: 'openai',
    baseUrl: 'https://relay.example.com/v1',
    apiKeyEnv: 'TIERED_RELAY_KEY',
    defaultModel: 'relay-main',
  });
  const updated = (config.customProviders as Array<Record<string, unknown>>)[0];
  assert.equal('fastModel' in (updated ?? {}), false);
  assert.equal('deepModel' in (updated ?? {}), false);
});

test('providerModelTiers loads, merges per provider, and clears cleanly', async () => {
  const config: Record<string, unknown> = {
    providerModelTiers: {
      openai: { fast: 'gpt-5-mini', deep: 'gpt-6.2-sol' },
    },
  };
  mockUserConfig(config);

  assert.deepEqual(await loadKodaxProviderModelTiers(), {
    openai: { fast: 'gpt-5-mini', deep: 'gpt-6.2-sol' },
  });

  // Update anthropic without disturbing openai
  const added = await updateKodaxProviderModelTiers('anthropic', {
    fastModel: 'claude-haiku-5-5',
  });
  assert.equal(added.fastModel, 'claude-haiku-5-5');
  assert.equal(added.deepModel, undefined);
  assert.deepEqual(config.providerModelTiers, {
    openai: { fast: 'gpt-5-mini', deep: 'gpt-6.2-sol' },
    anthropic: { fast: 'claude-haiku-5-5' },
  });

  // Clear one tier on openai while preserving the other
  const partial = await updateKodaxProviderModelTiers('openai', { fastModel: null });
  assert.equal(partial.fastModel, undefined);
  assert.equal(partial.deepModel, 'gpt-6.2-sol');
  assert.deepEqual(config.providerModelTiers, {
    openai: { deep: 'gpt-6.2-sol' },
    anthropic: { fast: 'claude-haiku-5-5' },
  });

  // Clearing remaining tiers removes providerModelTiers completely
  await updateKodaxProviderModelTiers('openai', { deepModel: null });
  const empty = await updateKodaxProviderModelTiers('anthropic', { fastModel: null });
  assert.equal(empty.nextMap, null);
  assert.equal(config.providerModelTiers, undefined);
});
