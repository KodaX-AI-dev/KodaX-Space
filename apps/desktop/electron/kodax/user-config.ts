// KodaX user-level config reader — v0.1.6 cleanup
//
// 读 ~/.kodax/config.json 的核心字段，作为 Space 的 session 默认值来源：
//   - provider / model / thinking / reasoningMode / permissionMode → 新 session preselect
//   - customProviders → 通过 SDK registerConfiguredCustomProviders 注册到运行时 LLM registry，
//                       让 `/provider <name>` 直接可切（即使 Space Provider 面板不展示）
//
// 与 mcp/config-reader.ts 同套路：
//   - lazy load + DI（避免在模块初始化阶段加载完整 SDK，并允许单元测试注入）
//   - prewarm 在 main boot 阶段触发，不阻塞窗口
//
// **安全契约**：
//   - customProviders 数组永不离开 main（含 apiKeyEnv 字段是引用 env 变量名，但保守起见
//     不投影到 renderer）；只暴露 count
//   - 默认值是 string / boolean / enum 标量，无 secret 风险

import { promises as fsp } from 'node:fs';
import path from 'node:path';
import {
  CUSTOM_PROVIDER_CONTEXT_WINDOW_MAX,
  CUSTOM_PROVIDER_CONTEXT_WINDOW_MIN,
  CUSTOM_PROVIDER_IMAGE_PIXEL_CAP_MAX,
  CUSTOM_PROVIDER_IMAGE_PIXEL_CAP_MIN,
  CUSTOM_PROVIDER_MAX_VIDEO_BYTES_MAX,
  CUSTOM_PROVIDER_MAX_VIDEO_BYTES_MIN,
  KODAX_COMPACTION_TRIGGER_PERCENT_MAX,
  KODAX_COMPACTION_TRIGGER_PERCENT_MIN,
  KODAX_SANDBOX_ENV_NAME_MAX,
  KODAX_SANDBOX_ENV_PASS_MAX,
  type CustomProviderApi,
  type CustomProviderModelCapabilityPresets,
  type CustomProviderReasoning,
  type KodaxCompactionSettingsT,
  type KodaxConfigOverviewT,
} from '@kodax-space/space-ipc-schema';
import { validateApiKeyEnv } from '../providers/env-guard.js';
import { validateBaseUrl } from '../providers/url-guard.js';
import {
  getKodaxMcpIntegrationPath,
  readKodaxMcpIntegration,
  type KodaxMcpIntegrationSnapshot,
} from '../mcp/kodax-user-config-loader.js';
import { getKodaxDir } from './data-paths.js';
import { effortToReasoningMode, isSpaceReasoningMode } from './reasoning-effort.js';
import type { PermissionMode, ReasoningMode } from '@kodax-space/space-ipc-schema';

type SdkRootModule = typeof import('@kodax-ai/kodax');
type SdkLoadConfigReturn = ReturnType<SdkRootModule['loadConfig']>;
type SdkWritableConfig = SdkLoadConfigReturn & Record<string, unknown>;
export type SdkCustomProviderConfig = NonNullable<SdkLoadConfigReturn['customProviders']>[number];

/** Space 关心的子集 — schema 暴露给 renderer 时只露这些标量。 */
export interface KodaxUserDefaults {
  readonly provider?: string;
  readonly model?: string;
  readonly thinking?: boolean;
  readonly reasoningMode?: ReasoningMode;
  readonly permissionMode?: PermissionMode;
  readonly autoModeClassifierModel?: string;
  /** customProviders 数量；具体配置不暴露给 renderer（SDK runtime 已注册可用）。*/
  readonly customProvidersCount: number;
}

export interface KodaxRunConfig {
  readonly compaction: KodaxCompactionSettingsT;
}

export interface KodaxProviderModelTierEntry {
  readonly fast?: string;
  readonly deep?: string;
}

export type KodaxProviderModelTiers = Readonly<Record<string, KodaxProviderModelTierEntry>>;

/** KodaX accepts an unbounded allow-list; IPC editing limits must not alter Run policy. */
export interface KodaxConfigCustomProvider {
  readonly id: string;
  readonly displayName: string;
  readonly protocol: SdkCustomProviderConfig['protocol'];
  readonly api?: CustomProviderApi;
  readonly baseProvider?: string;
  readonly baseUrl: string;
  readonly skipBaseUrlValidation?: boolean;
  readonly apiKeyEnv: string;
  readonly defaultModel: string;
  readonly fastModel?: string;
  readonly deepModel?: string;
  readonly models?: readonly string[];
  readonly modelCapabilityPresets?: CustomProviderModelCapabilityPresets;
  readonly promptCacheAffinity?: boolean;
  readonly imageInput?: boolean;
  readonly videoInput?: boolean;
  readonly maxVideoBytes?: number;
  readonly contextWindow?: number;
  readonly imagePixelCap?: number;
  readonly reasoning?: CustomProviderReasoning;
}

export interface KodaxConfigCustomProviderUpdate {
  readonly displayName: string;
  readonly protocol: 'anthropic' | 'openai';
  readonly api?: CustomProviderApi;
  readonly baseProvider?: string;
  readonly baseUrl: string;
  readonly skipBaseUrlValidation?: boolean;
  readonly apiKeyEnv: string;
  readonly defaultModel: string;
  readonly fastModel?: string;
  readonly deepModel?: string;
  readonly models?: readonly string[];
  readonly modelCapabilityPresets?: CustomProviderModelCapabilityPresets;
  readonly promptCacheAffinity?: boolean;
  readonly imageInput?: boolean;
  readonly videoInput?: boolean;
  readonly maxVideoBytes?: number;
  readonly contextWindow?: number;
  readonly imagePixelCap?: number;
  readonly reasoning?: CustomProviderReasoning;
}
export interface SpaceCustomProviderForSdk {
  readonly id: string;
  readonly protocol: SdkCustomProviderConfig['protocol'];
  readonly api?: CustomProviderApi;
  readonly baseProvider?: string;
  readonly baseUrl: string;
  readonly skipBaseUrlValidation?: boolean;
  readonly apiKeyEnv: string;
  readonly defaultModel: string;
  readonly fastModel?: string;
  readonly deepModel?: string;
  readonly models?: readonly string[];
  readonly modelCapabilityPresets?: CustomProviderModelCapabilityPresets;
  readonly promptCacheAffinity?: boolean;
  readonly imageInput?: boolean;
  readonly videoInput?: boolean;
  readonly maxVideoBytes?: number;
  readonly contextWindow?: number;
  readonly imagePixelCap?: number;
  readonly reasoning?: CustomProviderReasoning;
}

export interface KodaxUserConfigImpl {
  /** SDK loadConfig — 返回完整 config 对象（main 端使用） */
  readonly loadConfig: () => SdkLoadConfigReturn;
  /** SDK saveConfig — 写回 ~/.kodax/config.json */
  readonly saveConfig?: (config: SdkLoadConfigReturn) => void;
  /** SDK registerConfiguredCustomProviders — 注册到运行时 LLM registry */
  readonly registerCustomProviders: (config: {
    customProviders?: SdkCustomProviderConfig[];
  }) => void;
}

let sdkModuleCache: SdkRootModule | null = null;
async function loadSdkRootModule(): Promise<SdkRootModule> {
  if (sdkModuleCache === null) {
    sdkModuleCache = await import('@kodax-ai/kodax');
  }
  return sdkModuleCache;
}

const DEFAULT_IMPL: KodaxUserConfigImpl = {
  loadConfig: () => {
    if (sdkModuleCache === null) {
      void loadSdkRootModule(); // trigger lazy load 不 await
      return {};
    }
    return sdkModuleCache.loadConfig();
  },
  saveConfig: (config) => {
    if (sdkModuleCache === null) {
      throw new Error('SDK root module is not loaded');
    }
    sdkModuleCache.saveConfig(config);
  },
  registerCustomProviders: (config) => {
    if (sdkModuleCache === null) {
      void loadSdkRootModule();
      return; // 第一次冷调静默 skip，prewarm 后下次 OK
    }
    sdkModuleCache.registerConfiguredCustomProviders(config);
  },
};

let activeImpl: KodaxUserConfigImpl = DEFAULT_IMPL;

/** 测试用：注入 mock。 */
export function setUserConfigImpl(impl: KodaxUserConfigImpl | null): void {
  activeImpl = impl ?? DEFAULT_IMPL;
  invalidateUserDefaultsCache(); // 切 impl 必清缓存，否则 mock 之后还读到生产值
}

/**
 * 启动期把 SDK chunk 拉热——让首次 IPC `kodax.getDefaults` 不命中空 fallback。
 * 失败不致命，下次调用时 lazy load 还会重试。
 */
export async function prewarmKodaxUserConfig(): Promise<void> {
  if (sdkModuleCache !== null) return;
  try {
    await loadSdkRootModule();
  } catch (err) {
    console.warn('[kodax-user-config] prewarm failed:', err instanceof Error ? err.message : err);
  }
}

// 模块级缓存——KodaX config.json 不由 Space 进程写，所以"首次读 → 缓存"在
// Space 生命周期内安全（用户在 KodaX CLI 端改 config 必须 restart Space 才生效，
// 这与 KodaX CLI 自身行为一致：CLI 启动时 snapshot config，不监听 fs.watch）。
// 之前 session.list 每次都 await activeImpl.loadConfig() —— 命中 SDK 内部 fast
// path cache 后仍有 ~10-30ms 开销，再加 zod/normalize 计算几次/秒下来累 100ms+。
let userDefaultsCache: KodaxUserDefaults | null = null;
let userDefaultsPromise: Promise<KodaxUserDefaults> | null = null;

/** 测试钩子：mock setUserConfigImpl 后清缓存让下一次重读。 */
export function invalidateUserDefaultsCache(): void {
  userDefaultsCache = null;
  userDefaultsPromise = null;
}

/**
 * 读 ~/.kodax/config.json 投影成 Space 的默认值子集。
 *
 * **冷启动同步化**：与 mcp/config-reader 同 — mock (test) short-circuit；生产首次调用
 * 必要时 await SDK chunk load，防 prewarm 还没完就被 IPC 命中。
 *
 * **缓存**：首次调用结果在 module 级缓存命中后续所有调用。并发首调走同一 Promise
 * (避免 5 个 session.list 同时打过来发起 5 次 SDK loadConfig)。
 */
export async function loadKodaxUserDefaults(): Promise<KodaxUserDefaults> {
  if (userDefaultsCache !== null) return userDefaultsCache;
  if (userDefaultsPromise !== null) return userDefaultsPromise;
  userDefaultsPromise = computeUserDefaults().then((value) => {
    userDefaultsCache = value;
    userDefaultsPromise = null;
    return value;
  });
  return userDefaultsPromise;
}

async function computeUserDefaults(): Promise<KodaxUserDefaults> {
  // mock 注入 → 直接走；生产首调 await chunk
  if (activeImpl === DEFAULT_IMPL && sdkModuleCache === null) {
    try {
      await loadSdkRootModule();
    } catch (err) {
      console.warn(
        '[kodax-user-config] SDK load failed in loadKodaxUserDefaults:',
        err instanceof Error ? err.message : err,
      );
      return { customProvidersCount: 0 };
    }
  }

  let raw: SdkLoadConfigReturn;
  try {
    raw = activeImpl.loadConfig();
  } catch (err) {
    // SDK loadConfig 不应抛（损坏的 config.json SDK 自己 fallback {}），但保守 try/catch
    console.warn(
      '[kodax-user-config] SDK loadConfig threw:',
      err instanceof Error ? err.message : err,
    );
    return { customProvidersCount: 0 };
  }

  // KodaX 0.7.57 起首选 effort；reasoningCeiling/reasoningMode 仅作为旧配置兼容。
  // Space IPC 仍暴露旧 5 档枚举，因此这里先映射回现有字段。
  const reasoningMode =
    effortToReasoningMode(raw.effort) ??
    normalizeReasoningMode(raw.reasoningCeiling ?? raw.reasoningMode);
  const autoMode = (await loadSdkRootModule()).resolveAutoModeSettings({
    settings: raw.autoMode,
    env: process.env,
  });

  return {
    provider:
      typeof raw.provider === 'string' && raw.provider.length > 0 ? raw.provider : undefined,
    model: typeof raw.model === 'string' && raw.model.length > 0 ? raw.model : undefined,
    thinking: typeof raw.thinking === 'boolean' ? raw.thinking : undefined,
    reasoningMode,
    permissionMode: normalizePermissionMode(raw.permissionMode),
    ...(autoMode.classifierModelEnv !== undefined || autoMode.classifierModel !== undefined
      ? { autoModeClassifierModel: autoMode.classifierModelEnv ?? autoMode.classifierModel }
      : {}),
    customProvidersCount: Array.isArray(raw.customProviders) ? raw.customProviders.length : 0,
  };
}

/**
 * Boot 时调一次，把 KodaX config 的 customProviders 注册到 SDK 运行时 LLM registry。
 * 注册后 `/provider <name>` 能直接切到 KodaX-CLI 配的自定义 provider（如 newapi-anthropic）。
 *
 * **失败不阻塞启动**——customProviders 不可用最多让用户没法用那几个 provider，built-in 仍 OK。
 * **不打印 customProviders 详情**——apiKeyEnv 是变量名不是值，但保守起见只 log count。
 */
export async function loadKodaxCustomProviders(): Promise<readonly KodaxConfigCustomProvider[]> {
  if (activeImpl === DEFAULT_IMPL && sdkModuleCache === null) {
    try {
      await loadSdkRootModule();
    } catch (err) {
      console.warn(
        '[kodax-user-config] SDK load failed in loadKodaxCustomProviders:',
        err instanceof Error ? err.message : err,
      );
      return [];
    }
  }

  let raw: SdkLoadConfigReturn;
  try {
    raw = activeImpl.loadConfig();
  } catch (err) {
    console.warn(
      '[kodax-user-config] SDK loadConfig threw in loadKodaxCustomProviders:',
      err instanceof Error ? err.message : err,
    );
    return [];
  }

  return normalizeKodaxConfigCustomProviders(raw.customProviders);
}

export async function loadKodaxProviderModelTiers(): Promise<KodaxProviderModelTiers> {
  if (activeImpl === DEFAULT_IMPL && sdkModuleCache === null) {
    try {
      await loadSdkRootModule();
    } catch (err) {
      console.warn(
        '[kodax-user-config] SDK load failed in loadKodaxProviderModelTiers:',
        err instanceof Error ? err.message : err,
      );
      return {};
    }
  }

  let raw: SdkLoadConfigReturn;
  try {
    raw = activeImpl.loadConfig();
  } catch (err) {
    console.warn(
      '[kodax-user-config] SDK loadConfig threw in loadKodaxProviderModelTiers:',
      err instanceof Error ? err.message : err,
    );
    return {};
  }

  return normalizeProviderModelTiersRecord(
    (raw as unknown as { readonly providerModelTiers?: unknown }).providerModelTiers,
  );
}

export function computeNextKodaxProviderModelTiers(
  current: KodaxProviderModelTiers,
  providerId: string,
  update: { readonly fastModel?: string | null; readonly deepModel?: string | null },
): {
  readonly nextMap: Record<string, { readonly fast?: string; readonly deep?: string }> | null;
  readonly entry?: KodaxProviderModelTierEntry;
} {
  const next: Record<string, { readonly fast?: string; readonly deep?: string }> = {};
  for (const [id, entry] of Object.entries(current)) {
    const fast = normalizeOptionalModelId(entry.fast);
    const deep = normalizeOptionalModelId(entry.deep);
    if (fast !== undefined || deep !== undefined) {
      next[id] = {
        ...(fast !== undefined ? { fast } : {}),
        ...(deep !== undefined ? { deep } : {}),
      };
    }
  }

  const existing = next[providerId];
  const nextFast =
    update.fastModel === undefined
      ? existing?.fast
      : update.fastModel === null
        ? undefined
        : normalizeOptionalModelId(update.fastModel);
  const nextDeep =
    update.deepModel === undefined
      ? existing?.deep
      : update.deepModel === null
        ? undefined
        : normalizeOptionalModelId(update.deepModel);

  if (nextFast === undefined && nextDeep === undefined) {
    delete next[providerId];
  } else {
    next[providerId] = {
      ...(nextFast !== undefined ? { fast: nextFast } : {}),
      ...(nextDeep !== undefined ? { deep: nextDeep } : {}),
    };
  }

  const entry = next[providerId];
  return {
    nextMap: Object.keys(next).length > 0 ? next : null,
    ...(entry ? { entry } : {}),
  };
}

export async function updateKodaxProviderModelTiers(
  providerId: string,
  update: { readonly fastModel?: string | null; readonly deepModel?: string | null },
): Promise<{
  readonly fastModel?: string;
  readonly deepModel?: string;
  readonly nextMap: Record<string, { readonly fast?: string; readonly deep?: string }> | null;
}> {
  const raw = (await loadWritableKodaxConfig()) as SdkWritableConfig;
  const current = normalizeProviderModelTiersRecord(raw.providerModelTiers);
  const { nextMap, entry } = computeNextKodaxProviderModelTiers(current, providerId, update);
  saveWritableKodaxConfigPatch({
    providerModelTiers: nextMap ?? undefined,
  });
  return {
    ...(entry?.fast !== undefined ? { fastModel: entry.fast } : {}),
    ...(entry?.deep !== undefined ? { deepModel: entry.deep } : {}),
    nextMap,
  };
}

export async function loadKodaxConfigOverview(projectRoot?: string): Promise<KodaxConfigOverviewT> {
  const configPath = getKodaxConfigPath();
  const errors: KodaxConfigOverviewT['errors'] = [];
  const raw = await loadRawConfigForOverview(configPath, errors);
  return buildKodaxConfigOverview(raw, projectRoot, errors);
}

export async function updateKodaxCompactionConfig(
  compaction: KodaxCompactionSettingsT,
  projectRoot?: string,
): Promise<KodaxConfigOverviewT> {
  const raw = (await loadWritableKodaxConfig()) as SdkWritableConfig;
  const normalized = normalizeCompactionSettings(compaction);
  saveWritableKodaxConfigPatch({
    compaction: mergeCompactionSettings(raw.compaction, normalized),
  });
  return loadKodaxConfigOverview(projectRoot);
}

export async function loadKodaxCompactionConfig(): Promise<KodaxCompactionSettingsT | undefined> {
  return (await loadKodaxRunConfig()).compaction;
}

/**
 * Read the run-scoped KodaX config in one snapshot. Sandbox envPass is retired
 * in KodaX 0.7.96 and must not affect a Run.
 */
export async function loadKodaxRunConfig(): Promise<KodaxRunConfig> {
  try {
    const raw = (await loadWritableKodaxConfig()) as SdkWritableConfig;
    return {
      compaction: normalizeCompactionSettings(raw.compaction),
    };
  } catch (err) {
    console.warn(
      '[kodax-user-config] run config ignored:',
      err instanceof Error ? err.message : err,
    );
    return { compaction: { enabled: true } };
  }
}

export async function updateKodaxConfigCustomProvider(
  providerId: string,
  update: KodaxConfigCustomProviderUpdate,
  moveCredential?: (providerId: string) => Promise<void>,
): Promise<{ readonly updated: boolean; readonly providerId: string }> {
  const raw = await loadWritableKodaxConfig();
  const providers = Array.isArray(raw.customProviders) ? [...raw.customProviders] : [];
  const index = providers.findIndex((provider) => providerName(provider) === providerId);
  if (index < 0) return { updated: false, providerId };

  const nextProviderId = update.displayName.trim();
  if (!isSafeProviderId(nextProviderId)) {
    throw new Error('KodaX config custom provider name must be a safe provider id');
  }
  const duplicateConfigProvider = providers.some(
    (provider, providerIndex) =>
      providerIndex !== index && providerName(provider) === nextProviderId,
  );
  if (duplicateConfigProvider) {
    throw new Error(`KodaX config custom provider name already exists: ${nextProviderId}`);
  }

  // Merge, don't replace: this config record is shared with the KodaX CLI, which may
  // have set fields Space does not model (reasoningProfile / supportsThinking, custom
  // headers, etc.). A full rebuild from the narrow form field set would silently discard
  // them. Space's MODELED fields (CUSTOM_PROVIDER_MODELED_KEYS — incl. `reasoning`, which
  // the form owns) are fully replaced by the rebuild, so clearing them (e.g. emptying the
  // model list or the reasoning declaration) actually takes effect; every other field on
  // the existing record is preserved.
  providers[index] = mergeSdkCustomProviderConfig(
    providers[index],
    customProviderUpdateToSdk(nextProviderId, update),
  );
  const nextConfig = {
    ...raw,
    provider: raw.provider === providerId ? nextProviderId : raw.provider,
    customProviders: providers,
  };
  if (moveCredential) await commitProviderRename(raw, nextConfig, nextProviderId, moveCredential);
  else saveWritableKodaxConfig(nextConfig);
  return { updated: true, providerId: nextProviderId };
}

async function commitProviderRename(
  previous: SdkLoadConfigReturn,
  next: SdkLoadConfigReturn,
  name: string,
  moveCredential: (providerId: string) => Promise<void>,
): Promise<void> {
  const { withCoreConfigWriteLock, readCoreConfig, writeCoreConfigAtomically } =
    await import('@kodax-ai/kodax/repl');
  const file = getKodaxConfigPath();
  const read = (): Record<string, unknown> => {
    const value: unknown = readCoreConfig(file);
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new Error('Invalid provider configuration.');
    return value as Record<string, unknown>;
  };
  const matches = (value: Record<string, unknown>, expected: SdkLoadConfigReturn) =>
    JSON.stringify(value.customProviders ?? []) ===
      JSON.stringify(expected.customProviders ?? []) && value.provider === expected.provider;
  const apply = (expected: SdkLoadConfigReturn, value: SdkLoadConfigReturn) =>
    withCoreConfigWriteLock(file, () => {
      const current = read();
      if (!matches(current, expected))
        throw new Error('Provider configuration changed concurrently. Refresh before retrying.');
      writeCoreConfigAtomically(
        file,
        JSON.stringify(
          { ...current, provider: value.provider, customProviders: value.customProviders },
          null,
          2,
        ),
      );
      invalidateUserDefaultsCache();
    });
  apply(previous, next);
  try {
    await moveCredential(name);
  } catch (error) {
    try {
      apply(next, previous);
    } catch (rollback) {
      throw new AggregateError(
        [error, rollback],
        'Credential move failed and configuration rollback conflicted. Concurrent values were preserved.',
      );
    }
    throw error;
  }
}

export async function removeKodaxConfigCustomProvider(providerId: string): Promise<boolean> {
  const raw = await loadWritableKodaxConfig();
  const providers = Array.isArray(raw.customProviders) ? [...raw.customProviders] : [];
  const nextProviders = providers.filter((provider) => providerName(provider) !== providerId);
  if (nextProviders.length === providers.length) return false;

  const nextConfig = {
    ...raw,
    provider: raw.provider === providerId ? undefined : raw.provider,
    customProviders: nextProviders,
  };
  saveWritableKodaxConfig(nextConfig);
  return true;
}
export async function registerKodaxCustomProviders(
  spaceCustomProviders: readonly SpaceCustomProviderForSdk[] = [],
  options: { readonly force?: boolean } = {},
): Promise<void> {
  if (activeImpl === DEFAULT_IMPL && sdkModuleCache === null) {
    try {
      await loadSdkRootModule();
    } catch (err) {
      console.warn(
        '[kodax-user-config] SDK load failed in registerKodaxCustomProviders:',
        err instanceof Error ? err.message : err,
      );
      return;
    }
  }

  let rawProviders: SdkLoadConfigReturn['customProviders'];
  try {
    const raw = activeImpl.loadConfig();
    rawProviders = raw.customProviders;
  } catch (err) {
    console.warn(
      '[kodax-user-config] SDK loadConfig threw in registerCustomProviders:',
      err instanceof Error ? err.message : err,
    );
  }

  const mergedByName = new Map<string, SdkCustomProviderConfig>();
  for (const rawProvider of Array.isArray(rawProviders) ? rawProviders : []) {
    const provider = normalizeKodaxConfigCustomProvider(rawProvider);
    if (!provider) continue;
    mergedByName.set(
      provider.id,
      mergeSdkCustomProviderConfig(rawProvider, spaceCustomProviderToSdk(provider)),
    );
  }
  for (const provider of spaceCustomProviders) {
    const normalized = normalizeSpaceCustomProviderForSdk(provider);
    if (normalized) {
      mergedByName.set(
        provider.id,
        mergeSdkCustomProviderConfig(mergedByName.get(provider.id), normalized),
      );
    }
  }

  const customProviders = [...mergedByName.values()];
  if (customProviders.length === 0 && options.force !== true) return;

  try {
    activeImpl.registerCustomProviders({ customProviders });
    console.info(
      `[kodax-user-config] registered ${customProviders.length} custom provider(s) from KodaX config + Space store`,
    );
  } catch (err) {
    console.warn(
      '[kodax-user-config] registerConfiguredCustomProviders threw:',
      err instanceof Error ? err.message : err,
    );
  }
}

// ---- helpers ----

/** SDK 可能返回自定义 reasoningMode；保留规范化 token，并兼容旧版 Space 别名。 */
function normalizeReasoningMode(v: unknown): KodaxUserDefaults['reasoningMode'] {
  if (typeof v !== 'string') return undefined;
  return isSpaceReasoningMode(v) ? effortToReasoningMode(v) : undefined;
}

/**
 * KodaX permissionMode (string) → Space PermissionMode union。
 *
 * KodaX 0.7.96 canonical values map 1:1. Retired aliases are normalized once
 * so existing user config keeps its intended authority level.
 */
function normalizePermissionMode(v: unknown): PermissionMode | undefined {
  if (typeof v !== 'string') return undefined;
  if (v === 'plan' || v === 'accept-edits' || v === 'auto' || v === 'full-access') return v;
  if (v === 'auto-in-project') return 'auto';
  if (v === 'bypass-permissions') return 'full-access';
  if (v === 'default') return 'accept-edits';
  return undefined;
}

function normalizeKodaxConfigCustomProviders(
  providers: SdkLoadConfigReturn['customProviders'],
): readonly KodaxConfigCustomProvider[] {
  if (!Array.isArray(providers)) return [];
  const list: KodaxConfigCustomProvider[] = [];
  for (const provider of providers) {
    const normalized = normalizeKodaxConfigCustomProvider(provider);
    if (normalized) list.push(normalized);
  }
  return list;
}

function normalizeKodaxConfigCustomProvider(
  provider: SdkCustomProviderConfig,
): KodaxConfigCustomProvider | null {
  const raw = provider as unknown as Record<string, unknown>;
  const name = raw.name;
  const protocol = raw.protocol;
  const baseUrl = raw.baseUrl;
  const rawApiKeyEnv = raw.apiKeyEnv;
  const model = raw.model;
  if (
    !isNonEmptyString(name) ||
    !isSafeProviderId(name) ||
    !isSupportedCustomProtocol(protocol) ||
    !isNonEmptyString(baseUrl) ||
    !isNonEmptyString(model)
  ) {
    return null;
  }

  // KodaX FEATURE_329 makes apiKeyEnv optional when keys come from auth.json or a credential lease.
  let apiKeyEnv = '';
  if (rawApiKeyEnv !== undefined) {
    if (!isNonEmptyString(rawApiKeyEnv)) return null;
    if (validateApiKeyEnv(rawApiKeyEnv)) return null;
    apiKeyEnv = rawApiKeyEnv;
  }

  const urlCheck = validateBaseUrl(baseUrl, { skipValidation: true });
  if (!urlCheck.ok || !urlCheck.normalizedUrl) return null;

  const models = normalizeModelList(raw.models);
  const fastModel = normalizeOptionalModelId(raw.fastModel);
  const deepModel = normalizeOptionalModelId(raw.deepModel);
  const modelCapabilityPresets = normalizeModelCapabilityPresetsFromSdk(raw.models);
  const api = protocol === 'openai' ? normalizeCustomProviderApi(raw.api) : undefined;
  const baseProvider = normalizeBaseProvider(raw.baseProvider);
  const promptCacheAffinity = raw.promptCacheAffinity === true ? true : undefined;
  const imageInput = raw.imageInput === true ? true : undefined;
  const videoInput = raw.videoInput === true ? true : undefined;
  const maxVideoBytes = normalizeMaxVideoBytes(raw.maxVideoBytes);
  const contextWindow = normalizeCustomProviderContextWindow(raw.contextWindow);
  const imagePixelCap = sharedImagePixelCap(raw);
  const reasoning = normalizeReasoningConfig(raw.reasoning);
  return {
    id: name,
    displayName: name,
    protocol,
    ...(api ? { api } : {}),
    ...(baseProvider ? { baseProvider } : {}),
    baseUrl: urlCheck.normalizedUrl,
    skipBaseUrlValidation: true,
    apiKeyEnv,
    defaultModel: model,
    ...(fastModel ? { fastModel } : {}),
    ...(deepModel ? { deepModel } : {}),
    ...(models ? { models } : {}),
    ...(modelCapabilityPresets ? { modelCapabilityPresets } : {}),
    ...(promptCacheAffinity ? { promptCacheAffinity } : {}),
    ...(imageInput ? { imageInput } : {}),
    ...(videoInput ? { videoInput } : {}),
    ...(maxVideoBytes !== undefined ? { maxVideoBytes } : {}),
    ...(contextWindow !== undefined ? { contextWindow } : {}),
    ...(imagePixelCap !== undefined ? { imagePixelCap } : {}),
    ...(reasoning ? { reasoning } : {}),
  };
}

/**
 * Parse a raw config `reasoning` value into Space's friendly form. Accepts the
 * canonical `'none'` or `{ efforts: string[]; default?: string }`; anything else
 * (a raw `reasoningProfile` override, deprecated fields, garbage) → undefined so
 * it is treated as unmodeled and preserved verbatim by the update merge.
 */
function normalizeReasoningConfig(raw: unknown): CustomProviderReasoning | undefined {
  if (raw === 'none') return 'none';
  if (!raw || typeof raw !== 'object') return undefined;
  const efforts = (raw as { efforts?: unknown }).efforts;
  if (!Array.isArray(efforts)) return undefined;
  const cleaned = efforts.filter((e): e is string => isNonEmptyString(e)).slice(0, 16);
  if (cleaned.length === 0) return undefined;
  const rawDefault = (raw as { default?: unknown }).default;
  const defaultEffort = isNonEmptyString(rawDefault) ? rawDefault : undefined;
  return { efforts: cleaned, ...(defaultEffort ? { default: defaultEffort } : {}) };
}

function normalizeCustomProviderContextWindow(raw: unknown): number | undefined {
  return typeof raw === 'number' &&
    Number.isInteger(raw) &&
    raw >= CUSTOM_PROVIDER_CONTEXT_WINDOW_MIN &&
    raw <= CUSTOM_PROVIDER_CONTEXT_WINDOW_MAX
    ? raw
    : undefined;
}

function normalizeImagePixelCap(raw: unknown): number | undefined {
  return typeof raw === 'number' &&
    Number.isInteger(raw) &&
    raw >= CUSTOM_PROVIDER_IMAGE_PIXEL_CAP_MIN &&
    raw <= CUSTOM_PROVIDER_IMAGE_PIXEL_CAP_MAX
    ? raw
    : undefined;
}

function normalizeCustomProviderApi(raw: unknown): CustomProviderApi | undefined {
  return raw === 'chat-completions' || raw === 'responses' ? raw : undefined;
}

function normalizeBaseProvider(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return /^[a-z0-9][a-z0-9._-]{0,63}$/.test(trimmed) ? trimmed : undefined;
}

function normalizeOptionalModelId(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return trimmed.length >= 1 && trimmed.length <= 128 ? trimmed : undefined;
}

function normalizeProviderModelTiersRecord(
  raw: unknown,
): Record<string, { readonly fast?: string; readonly deep?: string }> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, { readonly fast?: string; readonly deep?: string }> = {};
  for (const [providerId, entry] of Object.entries(raw as Record<string, unknown>)) {
    const trimmedId = providerId.trim();
    if (!isSafeProviderId(trimmedId) || !entry || typeof entry !== 'object' || Array.isArray(entry)) {
      continue;
    }
    const record = entry as { readonly fast?: unknown; readonly deep?: unknown };
    const fast = normalizeOptionalModelId(record.fast);
    const deep = normalizeOptionalModelId(record.deep);
    if (fast !== undefined || deep !== undefined) {
      out[trimmedId] = {
        ...(fast !== undefined ? { fast } : {}),
        ...(deep !== undefined ? { deep } : {}),
      };
    }
  }
  return out;
}

function normalizeMaxVideoBytes(raw: unknown): number | undefined {
  return typeof raw === 'number' &&
    Number.isInteger(raw) &&
    raw >= CUSTOM_PROVIDER_MAX_VIDEO_BYTES_MIN &&
    raw <= CUSTOM_PROVIDER_MAX_VIDEO_BYTES_MAX
    ? raw
    : undefined;
}

/**
 * The provider-level cap Space edits: set only when the default model and every listed model
 * declare the same `imagePixelCap`. Per-model caps set in the KodaX CLI read as unset.
 */
function sharedImagePixelCap(record: Readonly<Record<string, unknown>>): number | undefined {
  const models: readonly unknown[] = Array.isArray(record.models) ? record.models : [];
  const capById = new Map<string, unknown>();
  for (const model of models) {
    const id = customProviderModelId(model);
    if (id && typeof model === 'object' && model !== null)
      capById.set(id, (model as { readonly imagePixelCap?: unknown }).imagePixelCap);
  }
  const ids = new Set([record.model, ...models.map(customProviderModelId)]);
  const caps = new Set(
    [...ids].map((id) => (typeof id === 'string' ? capById.get(id) : undefined)),
  );
  return caps.size === 1 ? normalizeImagePixelCap([...caps][0]) : undefined;
}

function normalizeModelCapabilityPresetsFromSdk(
  rawModels: unknown,
): CustomProviderModelCapabilityPresets | undefined {
  if (!Array.isArray(rawModels)) return undefined;
  const presets: Record<string, { provider: string; model: string }> = {};
  for (const item of rawModels) {
    if (!item || typeof item !== 'object') continue;
    const record = item as { readonly id?: unknown; readonly capabilityPreset?: unknown };
    if (!isNonEmptyString(record.id) || record.id.length > 128) continue;
    const rawPreset = record.capabilityPreset;
    if (!rawPreset || typeof rawPreset !== 'object') continue;
    const provider = normalizeBaseProvider((rawPreset as { readonly provider?: unknown }).provider);
    const model = (rawPreset as { readonly model?: unknown }).model;
    if (!provider || !isNonEmptyString(model) || model.length > 128) continue;
    if (Object.keys(presets).length >= 64) break;
    presets[record.id] = { provider, model };
  }
  return Object.keys(presets).length > 0 ? presets : undefined;
}

function normalizeSpaceModelCapabilityPresets(
  raw: CustomProviderModelCapabilityPresets | undefined,
): CustomProviderModelCapabilityPresets | null | undefined {
  if (raw === undefined) return undefined;
  const entries = Object.entries(raw);
  if (entries.length === 0) return undefined;
  if (entries.length > 64) return null;
  const out: Record<string, { provider: string; model: string }> = {};
  for (const [modelId, preset] of entries) {
    if (!isNonEmptyString(modelId) || modelId.length > 128) return null;
    const provider = normalizeBaseProvider(preset?.provider);
    if (!provider || !isNonEmptyString(preset?.model) || preset.model.length > 128) return null;
    out[modelId] = { provider, model: preset.model };
  }
  return out;
}

function spaceCustomProviderToSdk(provider: SpaceCustomProviderForSdk): SdkCustomProviderConfig {
  const config: Record<string, unknown> = {
    name: provider.id,
    protocol: provider.protocol,
    baseUrl: provider.baseUrl,
    ...(provider.apiKeyEnv.length > 0 ? { apiKeyEnv: provider.apiKeyEnv } : {}),
    model: provider.defaultModel,
    ...(provider.fastModel !== undefined ? { fastModel: provider.fastModel } : {}),
    ...(provider.deepModel !== undefined ? { deepModel: provider.deepModel } : {}),
  };
  const presets = provider.modelCapabilityPresets;
  const hasPresets = presets !== undefined && Object.keys(presets).length > 0;
  if (provider.imagePixelCap !== undefined || hasPresets) {
    // The SDK reads imagePixelCap and capabilityPreset per model descriptor, so include
    // defaultModel whenever a provider-level cap or default-model preset applies.
    const cap = provider.imagePixelCap;
    const ids = new Set<string>([
      ...(cap !== undefined || presets?.[provider.defaultModel] !== undefined
        ? [provider.defaultModel]
        : []),
      ...(provider.models ?? []),
      ...Object.keys(presets ?? {}),
    ]);
    config.models = [...ids].map((id) => {
      const preset = presets?.[id];
      if (cap === undefined && preset === undefined) return id;
      return {
        id,
        ...(cap !== undefined ? { imagePixelCap: cap } : {}),
        ...(preset !== undefined
          ? { capabilityPreset: { provider: preset.provider, model: preset.model } }
          : {}),
      };
    });
  } else if (provider.models && provider.models.length > 0) {
    config.models = [...provider.models];
  }
  if (provider.protocol === 'openai' && provider.api !== undefined) {
    config.api = provider.api;
  }
  if (provider.baseProvider !== undefined) {
    config.baseProvider = provider.baseProvider;
  }
  if (provider.promptCacheAffinity === true) {
    config.promptCacheAffinity = true;
  }
  if (provider.imageInput === true) {
    config.imageInput = true;
  }
  if (provider.videoInput === true) {
    config.videoInput = true;
  }
  if (provider.maxVideoBytes !== undefined) {
    config.maxVideoBytes = provider.maxVideoBytes;
  }
  if (provider.contextWindow !== undefined) {
    config.contextWindow = provider.contextWindow;
  }
  // Canonical SDK friendly form: reasoning: { efforts, default } | 'none'.
  if (provider.reasoning !== undefined) {
    config.reasoning =
      provider.reasoning === 'none'
        ? 'none'
        : {
            efforts: [...provider.reasoning.efforts],
            ...(provider.reasoning.default !== undefined
              ? { default: provider.reasoning.default }
              : {}),
          };
  }
  return config as unknown as SdkCustomProviderConfig;
}

export function normalizeSpaceCustomProviderForSdk(
  provider: SpaceCustomProviderForSdk,
): SdkCustomProviderConfig | null {
  if (provider.apiKeyEnv.length > 0 && validateApiKeyEnv(provider.apiKeyEnv)) return null;
  if (
    provider.contextWindow !== undefined &&
    normalizeCustomProviderContextWindow(provider.contextWindow) === undefined
  ) {
    return null;
  }
  if (
    provider.imagePixelCap !== undefined &&
    normalizeImagePixelCap(provider.imagePixelCap) === undefined
  ) {
    return null;
  }
  if (
    provider.maxVideoBytes !== undefined &&
    normalizeMaxVideoBytes(provider.maxVideoBytes) === undefined
  ) {
    return null;
  }
  if (
    provider.api !== undefined &&
    (provider.protocol !== 'openai' || normalizeCustomProviderApi(provider.api) === undefined)
  ) {
    return null;
  }
  if (
    provider.baseProvider !== undefined &&
    normalizeBaseProvider(provider.baseProvider) === undefined
  ) {
    return null;
  }
  const normalizedFastModel =
    provider.fastModel !== undefined ? normalizeOptionalModelId(provider.fastModel) : undefined;
  if (provider.fastModel !== undefined && normalizedFastModel === undefined) return null;
  const normalizedDeepModel =
    provider.deepModel !== undefined ? normalizeOptionalModelId(provider.deepModel) : undefined;
  if (provider.deepModel !== undefined && normalizedDeepModel === undefined) return null;
  const normalizedPresets = normalizeSpaceModelCapabilityPresets(provider.modelCapabilityPresets);
  if (normalizedPresets === null) return null;
  if (normalizedPresets !== undefined && provider.protocol === 'openai' && provider.api === 'responses') {
    return null;
  }
  const urlCheck = validateBaseUrl(provider.baseUrl, {
    skipValidation: provider.skipBaseUrlValidation === true,
  });
  if (!urlCheck.ok || !urlCheck.normalizedUrl) return null;
  return spaceCustomProviderToSdk({
    ...provider,
    ...(normalizedFastModel !== undefined ? { fastModel: normalizedFastModel } : {}),
    ...(normalizedDeepModel !== undefined ? { deepModel: normalizedDeepModel } : {}),
    ...(normalizedPresets !== undefined ? { modelCapabilityPresets: normalizedPresets } : {}),
    baseUrl: urlCheck.normalizedUrl,
  });
}

async function loadWritableKodaxConfig(): Promise<SdkLoadConfigReturn> {
  if (activeImpl === DEFAULT_IMPL && sdkModuleCache === null) {
    await loadSdkRootModule();
  }
  return activeImpl.loadConfig();
}

function saveWritableKodaxConfig(config: SdkLoadConfigReturn): void {
  if (!activeImpl.saveConfig) {
    throw new Error('KodaX config writer unavailable');
  }
  activeImpl.saveConfig(config);
  invalidateUserDefaultsCache();
}

/**
 * KodaX saveConfig performs a lock-protected shallow merge. Sending only the
 * domain being edited prevents a stale Space snapshot from overwriting newer
 * top-level fields written concurrently by the CLI or another Space action.
 */
function saveWritableKodaxConfigPatch(patch: Partial<SdkWritableConfig>): void {
  saveWritableKodaxConfig(patch as SdkLoadConfigReturn);
}

const MODELED_COMPACTION_KEYS = new Set([
  'enabled',
  'triggerPercent',
  'triggerTokens',
  'contextWindow',
]);

function getKodaxConfigPath(): string {
  return path.join(getKodaxDir(), 'config.json');
}

async function loadRawConfigForOverview(
  configPath: string,
  errors: KodaxConfigOverviewT['errors'],
): Promise<SdkWritableConfig> {
  if (activeImpl === DEFAULT_IMPL && sdkModuleCache === null) {
    try {
      await loadSdkRootModule();
    } catch (err) {
      errors.push({
        path: configPath,
        error: `SDK load failed: ${err instanceof Error ? err.message : String(err)}`,
      });
      return {};
    }
  }
  try {
    return activeImpl.loadConfig() as SdkWritableConfig;
  } catch (err) {
    errors.push({
      path: configPath,
      error: `loadConfig failed: ${err instanceof Error ? err.message : String(err)}`,
    });
    return {};
  }
}

async function buildKodaxConfigOverview(
  raw: SdkWritableConfig,
  projectRoot: string | undefined,
  errors: KodaxConfigOverviewT['errors'],
): Promise<KodaxConfigOverviewT> {
  const kodaxDir = getKodaxDir();
  const configPath = getKodaxConfigPath();
  const configExists = await pathIsFile(configPath);
  const globalMcpSummary = await readGlobalMcpConfigSummary(raw, errors);
  const projectSummary = await readProjectConfigSummary(
    projectRoot,
    globalMcpSummary.globalPath,
    errors,
  );

  return {
    configPath,
    configExists,
    compaction: normalizeCompactionSettings(raw.compaction),
    sandbox: projectSandboxOverview(raw.sandbox),
    mcp: {
      globalPath: globalMcpSummary.globalPath,
      ...(projectSummary.projectPath ? { projectPath: projectSummary.projectPath } : {}),
      globalSource: globalMcpSummary.globalSource,
      ...(projectSummary.projectSource ? { projectSource: projectSummary.projectSource } : {}),
      globalConfigExists: globalMcpSummary.globalConfigExists,
      ...(projectSummary.projectConfigExists !== undefined
        ? { projectConfigExists: projectSummary.projectConfigExists }
        : {}),
      globalServers: globalMcpSummary.globalServers,
      projectServers: projectSummary.projectServers,
    },
    skills: {
      userSkillsDir: path.join(kodaxDir, 'skills'),
      ...(projectSummary.projectRoot
        ? { projectSkillsDir: path.join(projectSummary.projectRoot, '.kodax', 'skills') }
        : {}),
    },
    errors: errors.slice(0, 8),
  };
}

function normalizeCompactionSettings(raw: unknown): KodaxCompactionSettingsT {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { enabled: true };
  const record = raw as Record<string, unknown>;
  const out: KodaxCompactionSettingsT = { enabled: true };
  if (typeof record.triggerPercent === 'number' && Number.isSafeInteger(record.triggerPercent)) {
    out.triggerPercent = Math.min(
      KODAX_COMPACTION_TRIGGER_PERCENT_MAX,
      Math.max(KODAX_COMPACTION_TRIGGER_PERCENT_MIN, record.triggerPercent),
    );
  }
  if (
    typeof record.contextWindow === 'number' &&
    Number.isInteger(record.contextWindow) &&
    record.contextWindow >= 1024 &&
    record.contextWindow <= 10_000_000
  ) {
    out.contextWindow = record.contextWindow;
  }
  if (
    typeof record.triggerTokens === 'number' &&
    Number.isInteger(record.triggerTokens) &&
    record.triggerTokens >= 0 &&
    record.triggerTokens <= 10_000_000
  ) {
    out.triggerTokens = record.triggerTokens;
  }
  return out;
}

function mergeCompactionSettings(
  currentRaw: unknown,
  modeled: KodaxCompactionSettingsT,
): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  if (currentRaw && typeof currentRaw === 'object' && !Array.isArray(currentRaw)) {
    for (const [key, value] of Object.entries(currentRaw as Record<string, unknown>)) {
      if (!MODELED_COMPACTION_KEYS.has(key)) out[key] = value;
    }
  }
  Object.assign(out, modeled);
  return Object.keys(out).length > 0 ? out : undefined;
}

function normalizeSandboxSettings(raw: unknown): { readonly envPass: readonly string[] } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { envPass: [] };
  const envPass = (raw as { readonly envPass?: unknown }).envPass;
  if (!Array.isArray(envPass)) return { envPass: [] };
  const seen = new Set<string>();
  for (const candidate of envPass) {
    if (typeof candidate !== 'string') continue;
    const name = candidate.trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) continue;
    seen.add(name);
  }
  return { envPass: [...seen] };
}

function projectSandboxOverview(raw: unknown): KodaxConfigOverviewT['sandbox'] {
  const normalized = normalizeSandboxSettings(raw);
  const envPass = normalized.envPass
    .filter((name) => name.length <= KODAX_SANDBOX_ENV_NAME_MAX)
    .slice(0, KODAX_SANDBOX_ENV_PASS_MAX);
  return {
    envPass: [...envPass],
    totalEnvPass: normalized.envPass.length,
    editable:
      normalized.envPass.length <= KODAX_SANDBOX_ENV_PASS_MAX &&
      normalized.envPass.every((name) => name.length <= KODAX_SANDBOX_ENV_NAME_MAX),
  };
}

async function pathIsFile(filePath: string): Promise<boolean> {
  return fsp
    .stat(filePath)
    .then((stat) => stat.isFile())
    .catch(() => false);
}

function countMcpServers(raw: unknown): number {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 0;
  return Math.min(128, Object.keys(raw as Record<string, unknown>).length);
}

type KodaxMcpConfigSource = KodaxMcpIntegrationSnapshot['source'];

async function readGlobalMcpConfigSummary(
  raw: SdkWritableConfig,
  errors: KodaxConfigOverviewT['errors'],
): Promise<{
  globalPath: string;
  globalSource: KodaxMcpConfigSource;
  globalConfigExists: boolean;
  globalServers: number;
}> {
  const configHome = getKodaxDir();
  const globalPath = getKodaxMcpIntegrationPath(configHome);
  const globalConfigExists = await pathIsFile(globalPath);

  // Unit-test implementations only mock the root SDK module. Preserve their
  // legacy fixture semantics without reading the developer's real config home.
  if (activeImpl !== DEFAULT_IMPL) {
    const globalServers = countMcpServers(raw.mcpServers);
    return {
      globalPath,
      globalSource: globalServers > 0 ? 'legacy-user' : 'default',
      globalConfigExists,
      globalServers,
    };
  }

  try {
    const snapshot = await readKodaxMcpIntegration(configHome);
    return {
      globalPath,
      globalSource: snapshot.source,
      globalConfigExists,
      globalServers: countMcpServers(snapshot.document.servers),
    };
  } catch (err) {
    errors.push({
      path: globalPath,
      error: `MCP integration load failed: ${err instanceof Error ? err.message : String(err)}`,
    });
    return {
      globalPath,
      globalSource: 'default',
      globalConfigExists,
      globalServers: 0,
    };
  }
}

async function readProjectConfigSummary(
  projectRoot: string | undefined,
  globalMcpPath: string,
  errors: KodaxConfigOverviewT['errors'],
): Promise<{
  projectRoot?: string;
  projectPath?: string;
  projectSource?: KodaxMcpConfigSource;
  projectConfigExists?: boolean;
  projectServers: number;
}> {
  if (!projectRoot || !path.isAbsolute(projectRoot)) return { projectServers: 0 };
  const normalizedProjectRoot = path.normalize(projectRoot);
  const projectConfigHome = path.join(normalizedProjectRoot, '.kodax');
  const projectPath = getKodaxMcpIntegrationPath(projectConfigHome);
  if (path.resolve(projectPath) === path.resolve(globalMcpPath)) {
    return { projectRoot: normalizedProjectRoot, projectServers: 0 };
  }

  const projectConfigExists = await pathIsFile(projectPath);
  try {
    const snapshot = await readKodaxMcpIntegration(projectConfigHome);
    return {
      projectRoot: normalizedProjectRoot,
      projectPath,
      projectSource: snapshot.source,
      projectConfigExists,
      projectServers: countMcpServers(snapshot.document.servers),
    };
  } catch (err) {
    errors.push({
      path: projectPath,
      error: `MCP integration load failed: ${err instanceof Error ? err.message : String(err)}`,
    });
    return {
      projectRoot: normalizedProjectRoot,
      projectPath,
      projectSource: 'default',
      projectConfigExists,
      projectServers: 0,
    };
  }
}

/**
 * The SdkCustomProviderConfig keys that {@link customProviderUpdateToSdk} /
 * {@link spaceCustomProviderToSdk} own (i.e. driven by Space's provider form).
 * On update these are fully REPLACED by the rebuild (so clearing one — e.g. emptying
 * the model list or the reasoning declaration — actually takes effect); every other key
 * on the existing record is preserved so CLI-set fields Space does NOT model
 * (`reasoningProfile` / `supportsThinking` / custom headers / …) survive an edit.
 * Keep in sync with `spaceCustomProviderToSdk`'s output shape.
 */
const CUSTOM_PROVIDER_MODELED_KEYS: ReadonlySet<string> = new Set([
  'name',
  'protocol',
  'api',
  'baseProvider',
  'baseUrl',
  'apiKeyEnv',
  'model',
  'fastModel',
  'deepModel',
  'models',
  'promptCacheAffinity',
  'imageInput',
  'videoInput',
  'maxVideoBytes',
  'contextWindow',
  // 'reasoning' 是 Space 表单建模并作为其权威编辑器的字段（表单会用现有值预填,见
  // CustomProviderForm reasoningNone/reasoningEfforts/reasoningDefault）。必须纳入 modeled
  // keys,否则 merge 永远保留旧值 → 用户清空 reasoning 无效（C3 bug）。注意：SDK 侧的
  // reasoningProfile / supportsThinking 是 **另外的** key,不由表单建模,仍走 preserved 保留。
  'reasoning',
]);

function customProviderModelId(model: unknown): string | undefined {
  if (typeof model === 'string') return model;
  if (!model || typeof model !== 'object') return undefined;
  const id = (model as { readonly id?: unknown }).id;
  return typeof id === 'string' ? id : undefined;
}

/**
 * Apply the fields owned by Space without discarding Runtime/CLI-only provider
 * metadata. Model descriptors are preserved for model ids that remain selected
 * in Space, while removed model ids are still removed authoritatively.
 */
export function mergeSdkCustomProviderConfig(
  existing: SdkCustomProviderConfig | undefined,
  rebuilt: SdkCustomProviderConfig,
): SdkCustomProviderConfig {
  if (!existing) return rebuilt;

  const existingRecord = existing as unknown as Record<string, unknown>;
  const rebuiltRecord = rebuilt as unknown as Record<string, unknown>;
  const preserved: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(existingRecord)) {
    if (!CUSTOM_PROVIDER_MODELED_KEYS.has(key)) preserved[key] = value;
  }
  const preserveAdvancedReasoning =
    existingRecord.reasoning !== undefined &&
    normalizeReasoningConfig(existingRecord.reasoning) === undefined &&
    !Object.prototype.hasOwnProperty.call(rebuiltRecord, 'reasoning');
  if (preserveAdvancedReasoning) {
    preserved.reasoning = existingRecord.reasoning;
  }

  const rebuiltModels = Array.isArray(rebuiltRecord.models) ? rebuiltRecord.models : undefined;
  const existingModels = Array.isArray(existingRecord.models) ? existingRecord.models : [];
  const existingModelsById = new Map<string, unknown>();
  for (const model of existingModels) {
    const id = customProviderModelId(model);
    if (id && typeof model === 'object' && model !== null) {
      existingModelsById.set(id, model);
    }
  }
  // A shared cap is Space's to clear; per-model CLI caps survive an edit that sets none.
  // capabilityPreset is modeled by Space per model, so clearing it removes the old preset.
  const clearSharedCap = sharedImagePixelCap(existingRecord) !== undefined;
  const mergedModels = rebuiltModels?.map((model) => {
    const id = customProviderModelId(model);
    const existingModel = id ? existingModelsById.get(id) : undefined;
    if (!existingModel || typeof existingModel !== 'object') return model;
    const { capabilityPreset: _clearedPreset, ...preservedModel } = existingModel as Record<
      string,
      unknown
    >;
    if (typeof model === 'object' && model !== null) return { ...preservedModel, ...model };
    const rest = clearSharedCap
      ? (() => {
          const { imagePixelCap: _clearedCap, ...withoutCap } = preservedModel;
          return withoutCap;
        })()
      : preservedModel;
    return rest;
  });

  return {
    ...preserved,
    ...rebuiltRecord,
    ...(mergedModels ? { models: mergedModels } : {}),
  } as unknown as SdkCustomProviderConfig;
}

function customProviderUpdateToSdk(
  providerId: string,
  update: KodaxConfigCustomProviderUpdate,
): SdkCustomProviderConfig {
  return spaceCustomProviderToSdk({
    id: providerId,
    protocol: update.protocol,
    ...(update.api !== undefined ? { api: update.api } : {}),
    ...(update.baseProvider !== undefined ? { baseProvider: update.baseProvider } : {}),
    baseUrl: update.baseUrl,
    skipBaseUrlValidation: update.skipBaseUrlValidation,
    apiKeyEnv: update.apiKeyEnv,
    defaultModel: update.defaultModel,
    ...(update.fastModel !== undefined ? { fastModel: update.fastModel } : {}),
    ...(update.deepModel !== undefined ? { deepModel: update.deepModel } : {}),
    models: update.models,
    ...(update.modelCapabilityPresets !== undefined
      ? { modelCapabilityPresets: update.modelCapabilityPresets }
      : {}),
    promptCacheAffinity: update.promptCacheAffinity,
    imageInput: update.imageInput,
    videoInput: update.videoInput,
    maxVideoBytes: update.maxVideoBytes,
    contextWindow: update.contextWindow,
    imagePixelCap: update.imagePixelCap,
    ...(update.reasoning !== undefined ? { reasoning: update.reasoning } : {}),
  });
}

function providerName(provider: SdkCustomProviderConfig): string | undefined {
  const name = (provider as unknown as { readonly name?: unknown }).name;
  return typeof name === 'string' ? name : undefined;
}
function normalizeModelList(models: unknown): readonly string[] | undefined {
  if (!Array.isArray(models)) return undefined;
  const seen = new Set<string>();
  for (const item of models) {
    const id =
      typeof item === 'string'
        ? item
        : item && typeof item === 'object'
          ? (item as { id?: unknown }).id
          : undefined;
    if (isNonEmptyString(id)) seen.add(id);
  }
  return seen.size > 0 ? [...seen] : undefined;
}

function isSupportedCustomProtocol(v: unknown): v is SdkCustomProviderConfig['protocol'] {
  return (
    typeof v === 'string' &&
    ['anthropic', 'openai', 'google', 'bedrock', 'mistral', 'pi-messages'].includes(v)
  );
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0;
}

function isSafeProviderId(v: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(v);
}
