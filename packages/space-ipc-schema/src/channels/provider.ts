// Provider 配置 channels — FEATURE_004
//
// 数据流：
//   - 列出 catalog（built-in + custom） : provider.list
//   - 写 API key（renderer → main → SDK auth.json，**永不**回传 key）: provider.setKey
//   - 删 key                                                  : provider.removeKey
//   - 测连接（main 自己用 key 试调，renderer 只看结果）       : provider.test
//   - 设默认 provider                                         : provider.setDefault
//   - 加自定义 provider（OpenAI-compat / Anthropic-compat）   : provider.addCustom
//   - 删自定义 provider                                       : provider.removeCustom
//
// 重要安全约束：API key **绝不**通过 IPC 回传给 renderer。
//   - provider.list 只回 `configured: boolean`
//   - main 进程持有 key（process.env 注入），renderer 永远只知道"是否配置"
//   - 这是 contextIsolation + sandbox 之外的第三层防御：即使 renderer 被 XSS
//     污染，attacker 也拿不到 key（因为根本没经过 renderer）

import { z } from 'zod';

// --- 共享：自定义 provider 的 reasoning 声明 ---
//
// 对齐 SDK 的 friendly 形态 KodaXReasoningConfig：`{ efforts, default } | 'none'`
// （wire strategy 由 protocol 推导，用户不碰 preset/strategy 枚举）。'none' = 无思考能力。
// 这是 Space 表单可编辑的子集；SDK 还支持 advanced 的 raw profile，Space 表单不暴露。
export const customProviderReasoningSchema = z.union([
  z.literal('none'),
  z.object({
    efforts: z.array(z.string().min(1).max(32)).min(1).max(16),
    default: z.string().min(1).max(32).optional(),
  }),
]);
export type CustomProviderReasoning = z.infer<typeof customProviderReasoningSchema>;

export const CUSTOM_PROVIDER_CONTEXT_WINDOW_MIN = 1_024;
export const CUSTOM_PROVIDER_CONTEXT_WINDOW_MAX = 10_000_000;
const customProviderContextWindowSchema = z
  .number()
  .int()
  .min(CUSTOM_PROVIDER_CONTEXT_WINDOW_MIN)
  .max(CUSTOM_PROVIDER_CONTEXT_WINDOW_MAX);

// KodaX downscales attached images to this many pixels per model (SDK default ~1.15 MP; GLM 6.1 MP).
export const CUSTOM_PROVIDER_IMAGE_PIXEL_CAP_MIN = 65_536;
export const CUSTOM_PROVIDER_IMAGE_PIXEL_CAP_MAX = 100_000_000;
export const customProviderImagePixelCapSchema = z
  .number()
  .int()
  .min(CUSTOM_PROVIDER_IMAGE_PIXEL_CAP_MIN)
  .max(CUSTOM_PROVIDER_IMAGE_PIXEL_CAP_MAX);

export const customProviderApiSchema = z.enum(['chat-completions', 'responses']);
export type CustomProviderApi = z.infer<typeof customProviderApiSchema>;

export const customProviderBaseProviderSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9][a-z0-9._-]{0,63}$/, { message: 'baseProvider must be a built-in provider id' });

export const customProviderModelCapabilityPresetSchema = z.object({
  provider: customProviderBaseProviderSchema,
  model: z.string().min(1).max(128),
});
export type CustomProviderModelCapabilityPreset = z.infer<
  typeof customProviderModelCapabilityPresetSchema
>;

export const customProviderModelCapabilityPresetsSchema = z
  .record(z.string().min(1).max(128), customProviderModelCapabilityPresetSchema)
  .refine((value) => Object.keys(value).length <= 64, {
    message: 'modelCapabilityPresets supports at most 64 models',
  });
export type CustomProviderModelCapabilityPresets = z.infer<
  typeof customProviderModelCapabilityPresetsSchema
>;

export const CUSTOM_PROVIDER_MAX_VIDEO_BYTES_MIN = 1;
export const CUSTOM_PROVIDER_MAX_VIDEO_BYTES_DEFAULT = 20 * 1024 * 1024;
export const CUSTOM_PROVIDER_MAX_VIDEO_BYTES_MAX = 2_147_483_647;
export const customProviderMaxVideoBytesSchema = z
  .number()
  .int()
  .min(CUSTOM_PROVIDER_MAX_VIDEO_BYTES_MIN)
  .max(CUSTOM_PROVIDER_MAX_VIDEO_BYTES_MAX);

// --- 共享：单个 provider 描述 ---
//
// `id` 是稳定的标识符（如 'anthropic'、'zhipu-coding'）
// `displayName` 是 UI 显示用（如 'Anthropic'、'Zhipu Coding Plan'）
// `apiKeyEnv` 是 SDK 读 key 的 env var（如 'ANTHROPIC_API_KEY'）—— main 用它注入 env
// `isCustom` 区分 built-in 和用户加的自定义 provider
// `defaultModel` / `models` 给 SessionCreate 下拉选模型用
// `protocol` 标识 SDK 协议族（Anthropic / OpenAI / CLI-bridge）—— 自定义 provider 必填
const credentialStateSchema = z.object({
  binding: z.object({
    profile: z.string(),
    provider: z.string(),
    connectionFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  }),
  revision: z.string().nullable(),
  configured: z.boolean(),
  migration: z.enum([
    'none',
    'pending',
    'conflict',
    'unavailable',
    'connection-changed',
    'source-required',
  ]),
  origin: z.enum(['file', 'env', 'legacy', 'unresolved']).optional(),
  environmentName: z.string().max(128).optional(),
  environmentAvailable: z.boolean().optional(),
  scope: z.enum(['shared', 'space']).optional(),
  sharedRevision: z.string().nullable().optional(),
  selectionRevision: z.string().nullable().optional(),
  sharedConfigured: z.boolean().optional(),
  authentication: z.enum(['oauth', 'cloud', 'external']).optional(),
  authenticationConfigured: z.boolean().optional(),
});
const providerInfoSchema = z.object({
  id: z.string().min(1).max(64),
  displayName: z.string().min(1).max(128),
  // Empty string when a KodaX CLI custom provider omits apiKeyEnv (FEATURE_329; key stored via auth.json/lease).
  apiKeyEnv: z.string().max(128),
  protocol: z.enum([
    'anthropic',
    'openai',
    'google',
    'bedrock',
    'mistral',
    'pi-messages',
    'gemini-cli',
    'codex-cli',
  ]),
  defaultModel: z.string().min(1).max(128),
  fastModel: z.string().min(1).max(128).optional(),
  deepModel: z.string().min(1).max(128).optional(),
  models: z.array(z.string().min(1).max(128)).max(64).optional(),
  /** True when `models` was inherited from a verified `baseProvider` rather than set explicitly. */
  inheritedModels: z.boolean().optional(),
  configured: z.boolean(),
  configuredSource: z.enum([
    'none',
    'unknown',
    'keychain',
    'file',
    'env',
    'runtime',
    'both',
    'oauth',
    'cloud',
    'external',
  ]),
  credentialState: credentialStateSchema.optional(),
  credentialError: z.literal('unavailable').optional(),
  isDefault: z.boolean(),
  isCustom: z.boolean(),
  // 自定义 provider 才有；built-in 走 SDK 内置 baseUrl
  baseUrl: z.string().min(1).max(512).optional(),
  skipBaseUrlValidation: z.boolean().optional(),
  api: customProviderApiSchema.optional(),
  /** Optional official built-in provider id to inherit models, limits, reasoning, cache, and cost rates from. */
  baseProvider: customProviderBaseProviderSchema.optional(),
  /** Optional per-model built-in capability presets (custom relays/gateways; Chat Completions or Anthropic only). */
  modelCapabilityPresets: customProviderModelCapabilityPresetsSchema.optional(),
  promptCacheAffinity: z.boolean().optional(),
  imageInput: z.boolean().optional(),
  videoInput: z.boolean().optional(),
  maxVideoBytes: customProviderMaxVideoBytesSchema.optional(),
  contextWindow: customProviderContextWindowSchema.optional(),
  imagePixelCap: customProviderImagePixelCapSchema.optional(),
  // 自定义 provider 的 reasoning 声明（friendly 形态）；缺省 = 未声明（走 SDK 默认能力表）
  reasoning: customProviderReasoningSchema.optional(),
});

// --- Invoke: provider.list ---
//
// keychainBackend is a retained IPC field name. Current Provider storage is 'file':
// permission-protected plaintext SDK auth.json. Legacy values are compatibility facts,
// not a statement about connector storage or whole-application Keychain independence.
export const providerListChannel = {
  name: 'provider.list',
  direction: 'invoke',
  input: z.undefined().optional(),
  output: z.object({
    providers: z.array(providerInfoSchema),
    defaultProviderId: z.string().min(1).max(64).nullable(),
    keychainBackend: z.enum(['keychain', 'memory', 'file']),
  }),
} as const;

// --- Invoke: provider.setKey ---
//
// API key 上限 4096：足以承载所有已知 provider 的 key（最长的是 Anthropic OAuth token
// ~200 字符），同时挡 LLM 把整段文本当 key 提交的攻击向量
export const providerSetKeyChannel = {
  name: 'provider.setKey',
  direction: 'invoke',
  input: z.object({
    providerId: z.string().min(1).max(64),
    apiKey: z.string().min(1).max(4096),
    expected: credentialStateSchema.optional(),
  }),
  output: z.object({
    ok: z.boolean(),
  }),
} as const;

// --- Invoke: provider.removeKey ---
export const providerRemoveKeyChannel = {
  name: 'provider.removeKey',
  direction: 'invoke',
  input: z.object({
    providerId: z.string().min(1).max(64),
    expected: credentialStateSchema.optional(),
  }),
  output: z.object({
    ok: z.boolean(),
  }),
} as const;

export const providerShareKeyChannel = {
  name: 'provider.shareKey',
  direction: 'invoke',
  input: z.object({
    providerId: z.string().min(1).max(64),
    expected: credentialStateSchema,
    mode: z.enum(['publish', 'adopt']),
  }),
  output: z.object({ ok: z.boolean() }),
} as const;

export const providerRetryCredentialChannel = {
  name: 'provider.retryCredential',
  direction: 'invoke',
  input: z.object({ providerId: z.string().min(1).max(64), expected: credentialStateSchema }),
  output: z.object({ ok: z.boolean() }),
} as const;

export const providerUseEnvironmentChannel = {
  name: 'provider.useEnvironment',
  direction: 'invoke',
  input: z.object({ providerId: z.string().min(1).max(64), expected: credentialStateSchema }),
  output: z.object({ ok: z.boolean() }),
} as const;

// --- Invoke: provider.test ---
//
// "测连接" = main 用 key 发一个 minimal request（如 GET /v1/models）验证 401 vs 200。
// 不真发 LLM completion（每次测都烧 token 不合适；不同 provider 的最小调用也不一致）。
// latencyMs 取 fetch round-trip；error 是脱敏后的失败说明（"unauthorized" / "network error"），
// **不**回传 HTTP body（可能含 key 回显之类）。
export const providerTestChannel = {
  name: 'provider.test',
  direction: 'invoke',
  input: z.object({
    providerId: z.string().min(1).max(64),
  }),
  output: z.object({
    ok: z.boolean(),
    latencyMs: z.number().int().nonnegative().optional(),
    error: z.string().max(256).optional(),
  }),
} as const;

// --- Invoke: provider.setDefault ---
export const providerSetDefaultChannel = {
  name: 'provider.setDefault',
  direction: 'invoke',
  input: z.object({
    providerId: z.string().min(1).max(64),
  }),
  output: z.object({
    ok: z.boolean(),
  }),
} as const;

// --- Invoke: provider.setModelTiers ---
//
// 配置内置 Provider 在 ~/.kodax/config.json#providerModelTiers 中的 fast / deep 档位模型。
// 传 null 或空字符串表示清除该档位覆盖（回退到全局 tier 或当前活跃模型）。
const optionalTierModelInputSchema = z.preprocess(
  (value) => (typeof value === 'string' && value.trim().length === 0 ? null : value),
  z.string().trim().min(1).max(128).nullable().optional(),
);

export const providerSetModelTiersChannel = {
  name: 'provider.setModelTiers',
  direction: 'invoke',
  input: z
    .object({
      providerId: z.string().min(1).max(64),
      fastModel: optionalTierModelInputSchema,
      deepModel: optionalTierModelInputSchema,
    })
    .strict(),
  output: z.object({
    ok: z.boolean(),
    fastModel: z.string().min(1).max(128).optional(),
    deepModel: z.string().min(1).max(128).optional(),
  }),
} as const;

// --- Invoke: provider.addCustom ---

function isHttpsBaseUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

const customProviderConfigInputSchema = z.object({
  displayName: z.string().min(1).max(128),
  protocol: z.enum(['anthropic', 'openai']),
  api: customProviderApiSchema.optional(),
  baseProvider: customProviderBaseProviderSchema.optional(),
  baseUrl: z.string().min(1).max(512),
  skipBaseUrlValidation: z.boolean().optional(),
  apiKeyEnv: z
    .string()
    .min(1)
    .max(128)
    .regex(/^[A-Z_][A-Z0-9_]{0,127}$/, { message: 'apiKeyEnv must be uppercase snake_case' }),
  defaultModel: z.string().min(1).max(128),
  fastModel: z.string().trim().min(1).max(128).optional(),
  deepModel: z.string().trim().min(1).max(128).optional(),
  models: z.array(z.string().min(1).max(128)).max(64).optional(),
  modelCapabilityPresets: customProviderModelCapabilityPresetsSchema.optional(),
  promptCacheAffinity: z.boolean().optional(),
  imageInput: z.boolean().optional(),
  videoInput: z.boolean().optional(),
  maxVideoBytes: customProviderMaxVideoBytesSchema.optional(),
  contextWindow: customProviderContextWindowSchema.optional(),
  imagePixelCap: customProviderImagePixelCapSchema.optional(),
  reasoning: customProviderReasoningSchema.optional(),
});

function isOfficialAnthropicBaseUrl(value: string): boolean {
  try {
    return new URL(value).hostname.toLowerCase() === 'api.anthropic.com';
  } catch {
    return false;
  }
}

function validateCustomProviderInput(
  value: {
    readonly protocol: 'anthropic' | 'openai';
    readonly api?: CustomProviderApi;
    readonly baseProvider?: string;
    readonly baseUrl: string;
    readonly skipBaseUrlValidation?: boolean;
    readonly videoInput?: boolean;
    readonly modelCapabilityPresets?: CustomProviderModelCapabilityPresets;
  },
  ctx: z.RefinementCtx,
): void {
  if (value.skipBaseUrlValidation !== true && !isHttpsBaseUrl(value.baseUrl)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['baseUrl'],
      message: 'baseUrl must use https:// unless URL validation is skipped',
    });
  }
  if (value.api !== undefined && value.protocol !== 'openai') {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['api'],
      message: 'api is only valid for protocol="openai"',
    });
  }
  if (
    value.protocol === 'openai' &&
    value.api === 'responses' &&
    value.modelCapabilityPresets !== undefined &&
    Object.keys(value.modelCapabilityPresets).length > 0
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['modelCapabilityPresets'],
      message: 'modelCapabilityPresets is not supported with api="responses"',
    });
  }
  if (value.videoInput === true) {
    if (value.protocol === 'openai' && value.api === 'responses') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['videoInput'],
        message: 'videoInput is not supported with api="responses"',
      });
    } else if (
      value.protocol === 'anthropic' &&
      (value.baseProvider === 'anthropic' || isOfficialAnthropicBaseUrl(value.baseUrl))
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['videoInput'],
        message: 'videoInput is not supported for official Anthropic endpoints',
      });
    }
  }
}

const providerAddCustomInputSchema = customProviderConfigInputSchema.superRefine(
  validateCustomProviderInput,
);

const providerUpdateCustomInputSchema = customProviderConfigInputSchema
  .extend({
    providerId: z.string().min(1).max(64),
    expectedCredential: credentialStateSchema.optional(),
  })
  .superRefine(validateCustomProviderInput);

export const providerAddCustomChannel = {
  name: 'provider.addCustom',
  direction: 'invoke',
  input: providerAddCustomInputSchema,
  output: z.object({
    ok: z.boolean(),
    providerId: z.string().min(1).max(64),
    credentialState: credentialStateSchema.optional(),
  }),
} as const;

// --- Invoke: provider.updateCustom ---
export const providerUpdateCustomChannel = {
  name: 'provider.updateCustom',
  direction: 'invoke',
  input: providerUpdateCustomInputSchema,
  output: z.object({
    ok: z.boolean(),
    providerId: z.string().min(1).max(64),
    credentialState: credentialStateSchema.optional(),
  }),
} as const;

// --- Invoke: provider.removeCustom ---
export const providerRemoveCustomChannel = {
  name: 'provider.removeCustom',
  direction: 'invoke',
  input: z.object({
    providerId: z.string().min(1).max(64),
    expected: credentialStateSchema.optional(),
  }),
  output: z.object({
    ok: z.boolean(),
  }),
} as const;
// --- Invoke: provider.modelContextWindow ---
//
// SDK-driven 上下文窗口查询。替代 renderer 端 modelContextCaps.ts 的硬编码表。
// 主流程：
//   1. renderer ContextWindowIndicator 拿到 activeProviderId + activeModel
//   2. invoke('provider.modelContextWindow', { providerId, model })
//   3. main 调 `resolveProvider(providerId)` 拿 KodaXBaseProvider 实例
//   4. main 调 `resolveContextWindow({ enabled: true, triggerPercent: 80 }, provider, model)`
//      → SDK 内部四步级联：CompactionConfig.contextWindow → provider.getEffectiveContextWindow(model)
//        → provider.getContextWindow() → 200_000 hard fallback
//   5. renderer cache 在 Map<`${providerId}|${model}`, number> 里，model 切换时再查
//
// 为什么不一次性 `provider.list` 返回所有 model 的 contextWindow：
//   - resolveProvider 在每个 provider 实例上有 side-effect（注册到 runtime）
//   - per-model 查询响应 50ms 以内（micro-task），cache 后零成本
//   - "active model" 是稀疏访问，懒加载更合适
export const providerModelContextWindowChannel = {
  name: 'provider.modelContextWindow',
  direction: 'invoke',
  input: z.object({
    providerId: z.string().min(1).max(64),
    model: z.string().min(1).max(128),
  }),
  output: z.object({
    contextWindow: z.number().int().positive(),
    /** SDK fallback (200k) vs provider-advertised 区分；UI 显示用 "≈" 提示。*/
    source: z.enum(['provider', 'fallback']),
    /** Effective always-on percentage trigger, normalized to 15-90. */
    compactionTriggerPercent: z.number().int().min(15).max(90),
    compactionTriggerTokens: z.number().int().positive().max(10_000_000).optional(),
    /** Final threshold after percentage, absolute, and physical-capacity limits. */
    compactionEffectiveTriggerTokens: z.number().int().positive().max(10_000_000).optional(),
    supportedEfforts: z.array(z.string().min(1).max(32)).max(16).optional(),
    defaultEffort: z.string().min(1).max(32).optional(),
    /**
     * Whether the provider can actually disable thinking (honor an "Off"/none effort). False for
     * providers that hard-reject 'none' (kimi-code / minimax-coding) — the UI hides "Off" for those
     * so it doesn't mislabel a control the runtime would silently clamp up to the weakest rung.
     */
    canDisableThinking: z.boolean().optional(),
    multimodalSupport: z.enum(['none', 'image-input', 'full']).optional(),
    videoInput: z.boolean().optional(),
    maxVideoBytes: customProviderMaxVideoBytesSchema.optional(),
  }),
} as const;

export type ProviderInfo = z.infer<typeof providerInfoSchema>;
export type ProviderProtocol = ProviderInfo['protocol'];
