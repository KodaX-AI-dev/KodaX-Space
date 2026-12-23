import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronRight,
  Eye,
  EyeOff,
  Loader2,
  Plus,
  Save,
  Trash2,
} from 'lucide-react';
import {
  CUSTOM_PROVIDER_CONTEXT_WINDOW_MAX,
  CUSTOM_PROVIDER_CONTEXT_WINDOW_MIN,
  CUSTOM_PROVIDER_IMAGE_PIXEL_CAP_MAX,
  CUSTOM_PROVIDER_IMAGE_PIXEL_CAP_MIN,
  CUSTOM_PROVIDER_MAX_VIDEO_BYTES_DEFAULT,
  CUSTOM_PROVIDER_MAX_VIDEO_BYTES_MAX,
  CUSTOM_PROVIDER_MAX_VIDEO_BYTES_MIN,
  type CustomProviderApi,
  type CustomProviderModelCapabilityPresets,
  type CustomProviderReasoning,
  type ProviderInfo,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import type { MessageKey } from '../../i18n/messages.js';
import { useAppStore } from '../../store/appStore.js';
import { requestConfirm } from '../../store/confirmStore.js';

interface CustomProviderFormProps {
  readonly provider?: ProviderInfo;
  readonly onAdded?: (providerId: string) => Promise<void>;
  readonly onPartialAdded?: (providerId: string) => Promise<void>;
  readonly onSaved?: (providerId: string) => Promise<void>;
  readonly onPartialSaved?: (providerId: string) => Promise<void>;
  readonly onDeleted?: () => Promise<void>;
  readonly onCancel: () => void;
}
type CustomProtocol = 'openai' | 'anthropic';
type CredentialMode = 'apiKey' | 'env';
type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;
type TestState =
  | { kind: 'idle' }
  | { kind: 'testing' }
  | { kind: 'ok'; latencyMs: number }
  | { kind: 'fail'; error: string };

function providerProtocol(provider: ProviderInfo | undefined): CustomProtocol {
  return provider?.protocol === 'anthropic' ? 'anthropic' : 'openai';
}

function providerCredentialMode(provider: ProviderInfo | undefined): CredentialMode {
  return provider?.configuredSource === 'env' ? 'env' : 'apiKey';
}

function providerHasManagedKey(provider: ProviderInfo | undefined): boolean {
  return (
    provider?.configuredSource === 'keychain' ||
    provider?.configuredSource === 'file' ||
    provider?.configuredSource === 'both'
  );
}

function providerModelsCsv(provider: ProviderInfo | undefined): string {
  return provider?.inheritedModels ? '' : (provider?.models ?? []).join(', ');
}

function suggestedApiKeyEnv(displayName: string): string {
  const stem = displayName
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const namedStem = stem.length > 0 ? stem : 'CUSTOM_PROVIDER';
  const safeStem = /^[A-Z_]/.test(namedStem) ? namedStem : `CUSTOM_${namedStem}`;
  const suffix = safeStem.endsWith('_API_KEY') ? '' : '_API_KEY';
  return `${safeStem.slice(0, 128 - suffix.length)}${suffix}`;
}

function reasoningEffortsCsv(reasoning: CustomProviderReasoning | undefined): string {
  return reasoning && reasoning !== 'none' ? reasoning.efforts.join(', ') : '';
}

function reasoningDefaultOf(reasoning: CustomProviderReasoning | undefined): string {
  return reasoning && reasoning !== 'none' ? (reasoning.default ?? '') : '';
}

function buildReasoning(
  none: boolean,
  effortsCsv: string,
  defaultEffort: string,
): CustomProviderReasoning | undefined {
  if (none) return 'none';
  const efforts = effortsCsv
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (efforts.length === 0) return undefined;
  const def = defaultEffort.trim();
  return { efforts, ...(def.length > 0 ? { default: def } : {}) };
}

function normalizeModels(defaultModel: string, csv: string): string[] | undefined {
  const rawModels = csv
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (rawModels.length === 0) return undefined;

  const models: string[] = [];
  const seen = new Set<string>();
  const add = (model: string): void => {
    if (model.length === 0 || seen.has(model)) return;
    seen.add(model);
    models.push(model);
  };

  add(defaultModel);
  rawModels.forEach(add);
  return models;
}

function parseWholeNumber(value: string, min: number, max: number): number | undefined {
  if (value.trim().length === 0) return undefined;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : undefined;
}

function parseContextWindow(value: string): number | undefined {
  return parseWholeNumber(
    value,
    CUSTOM_PROVIDER_CONTEXT_WINDOW_MIN,
    CUSTOM_PROVIDER_CONTEXT_WINDOW_MAX,
  );
}

function parseImagePixelCap(value: string): number | undefined {
  return parseWholeNumber(
    value,
    CUSTOM_PROVIDER_IMAGE_PIXEL_CAP_MIN,
    CUSTOM_PROVIDER_IMAGE_PIXEL_CAP_MAX,
  );
}

function parseMaxVideoBytes(value: string): number | undefined {
  return parseWholeNumber(
    value,
    CUSTOM_PROVIDER_MAX_VIDEO_BYTES_MIN,
    CUSTOM_PROVIDER_MAX_VIDEO_BYTES_MAX,
  );
}

function isOfficialAnthropicBaseUrl(value: string): boolean {
  try {
    return new URL(value.trim()).hostname.toLowerCase() === 'api.anthropic.com';
  } catch {
    return false;
  }
}

const MODEL_PLACEHOLDERS: Record<
  CustomProtocol,
  { readonly defaultModel: string; readonly models: string }
> = {
  openai: {
    defaultModel: 'gpt-6.2-sol',
    models: 'gpt-6.2-sol, gpt-6.2-astra',
  },
  anthropic: {
    defaultModel: 'claude-sonnet-5-5',
    models: 'claude-sonnet-5-5, claude-opus-5-5',
  },
};

const FIELD_IDS = {
  displayName: 'custom-provider-display-name',
  displayNameHint: 'custom-provider-display-name-hint',
  protocolLabel: 'custom-provider-protocol-label',
  protocolHint: 'custom-provider-protocol-hint',
  apiLabel: 'custom-provider-api-label',
  apiHint: 'custom-provider-api-hint',
  baseProvider: 'custom-provider-base-provider',
  baseProviderHint: 'custom-provider-base-provider-hint',
  baseUrl: 'custom-provider-base-url',
  baseUrlHint: 'custom-provider-base-url-hint',
  skipBaseUrlValidation: 'custom-provider-skip-base-url-validation',
  skipBaseUrlValidationHint: 'custom-provider-skip-base-url-validation-hint',
  promptCacheAffinity: 'custom-provider-prompt-cache-affinity',
  promptCacheAffinityHint: 'custom-provider-prompt-cache-affinity-hint',
  imageInput: 'custom-provider-image-input',
  imageInputHint: 'custom-provider-image-input-hint',
  videoInput: 'custom-provider-video-input',
  videoInputHint: 'custom-provider-video-input-hint',
  maxVideoBytes: 'custom-provider-max-video-bytes',
  maxVideoBytesHint: 'custom-provider-max-video-bytes-hint',
  credentialModeLabel: 'custom-provider-credential-mode-label',
  credentialModeHint: 'custom-provider-credential-mode-hint',
  apiKeyEnv: 'custom-provider-api-key-env',
  apiKeyEnvHint: 'custom-provider-api-key-env-hint',
  defaultModel: 'custom-provider-default-model',
  defaultModelHint: 'custom-provider-default-model-hint',
  contextWindow: 'custom-provider-context-window',
  contextWindowHint: 'custom-provider-context-window-hint',
  imagePixelCap: 'custom-provider-image-pixel-cap',
  imagePixelCapHint: 'custom-provider-image-pixel-cap-hint',
  models: 'custom-provider-models',
  modelsHint: 'custom-provider-models-hint',
  tierSuggestions: 'custom-provider-tier-suggestions',
  fastModel: 'custom-provider-fast-model',
  fastModelHint: 'custom-provider-fast-model-hint',
  deepModel: 'custom-provider-deep-model',
  deepModelHint: 'custom-provider-deep-model-hint',
  capabilityPresetsLabel: 'custom-provider-capability-presets-label',
  capabilityPresetsHint: 'custom-provider-capability-presets-hint',
  reasoningHint: 'custom-provider-reasoning-hint',
  reasoningEfforts: 'custom-provider-reasoning-efforts',
  reasoningDefault: 'custom-provider-reasoning-default',
  apiKey: 'custom-provider-api-key',
  apiKeyHint: 'custom-provider-api-key-hint',
} as const;

export function CustomProviderForm({
  provider,
  onAdded,
  onPartialAdded,
  onSaved,
  onPartialSaved,
  onDeleted,
  onCancel,
}: CustomProviderFormProps): JSX.Element {
  const { t } = useI18n();
  const providers = useAppStore((s) => s.providers);
  const mountedRef = useRef(true);
  const isEditing = provider !== undefined;
  const initialProtocol = useMemo(() => providerProtocol(provider), [provider]);
  const initialCredentialMode = useMemo(() => providerCredentialMode(provider), [provider]);
  const initialModelsCsv = useMemo(() => providerModelsCsv(provider), [provider]);
  const [displayName, setDisplayName] = useState(provider?.displayName ?? '');
  const [protocol, setProtocol] = useState<CustomProtocol>(initialProtocol);
  const [api, setApi] = useState<CustomProviderApi>(
    initialProtocol === 'openai' && provider?.api === 'responses'
      ? 'responses'
      : 'chat-completions',
  );
  const [baseProvider, setBaseProvider] = useState(provider?.baseProvider ?? '');
  const [credentialMode, setCredentialMode] = useState<CredentialMode>(initialCredentialMode);
  const [baseUrl, setBaseUrl] = useState(provider?.baseUrl ?? '');
  const [skipBaseUrlValidation, setSkipBaseUrlValidation] = useState(
    provider?.skipBaseUrlValidation ?? false,
  );
  const [promptCacheAffinity, setPromptCacheAffinity] = useState(
    provider?.promptCacheAffinity ?? false,
  );
  const [imageInput, setImageInput] = useState(provider?.imageInput ?? false);
  const [videoInput, setVideoInput] = useState(provider?.videoInput ?? false);
  const [maxVideoBytes, setMaxVideoBytes] = useState(
    provider?.maxVideoBytes !== undefined ? String(provider.maxVideoBytes) : '',
  );
  const [apiKeyEnv, setApiKeyEnv] = useState(provider?.apiKeyEnv ?? '');
  const [defaultModel, setDefaultModel] = useState(provider?.defaultModel ?? '');
  const [fastModel, setFastModel] = useState(provider?.fastModel ?? '');
  const [deepModel, setDeepModel] = useState(provider?.deepModel ?? '');
  const [contextWindow, setContextWindow] = useState(
    provider?.contextWindow !== undefined ? String(provider.contextWindow) : '',
  );
  const [imagePixelCap, setImagePixelCap] = useState(
    provider?.imagePixelCap !== undefined ? String(provider.imagePixelCap) : '',
  );
  const [modelsCsv, setModelsCsv] = useState(initialModelsCsv);
  const [modelCapabilityPresets, setModelCapabilityPresets] = useState<
    Record<string, { readonly provider: string; readonly model: string }>
  >(() => ({ ...(provider?.modelCapabilityPresets ?? {}) }));
  const [reasoningNone, setReasoningNone] = useState(provider?.reasoning === 'none');
  const [reasoningEfforts, setReasoningEfforts] = useState(
    reasoningEffortsCsv(provider?.reasoning),
  );
  const [reasoningDefault, setReasoningDefault] = useState(reasoningDefaultOf(provider?.reasoning));
  const [apiKey, setApiKey] = useState('');
  const [revealKey, setRevealKey] = useState(false);
  const [setAsDefault, setSetAsDefault] = useState(!isEditing);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [test, setTest] = useState<TestState>({ kind: 'idle' });
  const [step, setStep] = useState<'idle' | 'provider' | 'key' | 'removeKey' | 'default'>('idle');
  const [createdProviderId, setCreatedProviderId] = useState<string | null>(null);

  useEffect(
    () => () => {
      mountedRef.current = false;
    },
    [],
  );

  async function handleTestConnection(): Promise<void> {
    if (!window.kodaxSpace || !provider || test.kind === 'testing') return;
    setTest({ kind: 'testing' });
    setErr(null);
    try {
      const result = await window.kodaxSpace.invoke('provider.test', { providerId: provider.id });
      if (!result.ok) {
        setTest({ kind: 'fail', error: `${result.error.code}: ${result.error.message}` });
        return;
      }
      if (result.data.ok) {
        setTest({ kind: 'ok', latencyMs: result.data.latencyMs ?? 0 });
      } else {
        setTest({ kind: 'fail', error: result.data.error ?? 'unknown error' });
      }
    } catch (e) {
      setTest({ kind: 'fail', error: e instanceof Error ? e.message : String(e) });
    }
  }

  async function handleDeleteCustom(): Promise<void> {
    if (!window.kodaxSpace || !provider) return;
    const confirmed = await requestConfirm({
      message: t('provider.deleteConfirm', { name: provider.displayName }),
      danger: true,
      confirmLabel: t('common.delete'),
    });
    if (!confirmed) return;
    setBusy(true);
    setErr(null);
    try {
      const result = await window.kodaxSpace.invoke('provider.removeCustom', {
        providerId: provider.id,
        expected: provider.credentialState,
      });
      if (!result.ok) {
        setErr(`${result.error.code}: ${result.error.message}`);
        return;
      }
      if (!result.data.ok) {
        setErr(t('provider.deleteFailed'));
        return;
      }
      await onDeleted?.();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }

  async function handleSubmit(e: FormEvent): Promise<void> {
    e.preventDefault();
    if (!window.kodaxSpace || createdProviderId) return;

    setBusy(true);
    setErr(null);
    setStep('provider');

    const submittedKey = credentialMode === 'apiKey' ? apiKey.trim() : '';
    setApiKey('');
    setRevealKey(false);

    try {
      const trimmedDefaultModel = defaultModel.trim();
      const trimmedFastModel = fastModel.trim();
      const trimmedDeepModel = deepModel.trim();
      const models = normalizeModels(trimmedDefaultModel, modelsCsv);
      const parsedContextWindow = parseContextWindow(contextWindow);
      if (contextWindow.trim().length > 0 && parsedContextWindow === undefined) {
        throw new Error(
          t('customProvider.contextWindow.invalid', {
            min: CUSTOM_PROVIDER_CONTEXT_WINDOW_MIN,
            max: CUSTOM_PROVIDER_CONTEXT_WINDOW_MAX,
          }),
        );
      }
      const parsedImagePixelCap = parseImagePixelCap(imagePixelCap);
      if (imagePixelCap.trim().length > 0 && parsedImagePixelCap === undefined) {
        throw new Error(
          t('customProvider.imagePixelCap.invalid', {
            min: CUSTOM_PROVIDER_IMAGE_PIXEL_CAP_MIN,
            max: CUSTOM_PROVIDER_IMAGE_PIXEL_CAP_MAX,
          }),
        );
      }
      const parsedMaxVideoBytes = parseMaxVideoBytes(maxVideoBytes);
      if (maxVideoBytes.trim().length > 0 && parsedMaxVideoBytes === undefined) {
        throw new Error(
          t('customProvider.maxVideoBytes.invalid', {
            min: CUSTOM_PROVIDER_MAX_VIDEO_BYTES_MIN,
            max: CUSTOM_PROVIDER_MAX_VIDEO_BYTES_MAX,
          }),
        );
      }
      const reasoning = buildReasoning(reasoningNone, reasoningEfforts, reasoningDefault);
      const trimmedBaseProvider = baseProvider.trim();
      const effectiveApi: CustomProviderApi | undefined =
        protocol === 'openai' && api === 'responses' ? 'responses' : undefined;
      const effectiveVideoInput = videoInput && !videoInputBlocked;
      const effectiveModelCapabilityPresets = buildEffectiveModelCapabilityPresets(
        declaredModels,
        modelCapabilityPresets,
        presetProviderChoices,
        presetsBlockedByResponses,
      );
      const config = {
        displayName: displayName.trim(),
        protocol,
        ...(effectiveApi !== undefined ? { api: effectiveApi } : {}),
        ...(trimmedBaseProvider.length > 0 ? { baseProvider: trimmedBaseProvider } : {}),
        baseUrl: baseUrl.trim(),
        skipBaseUrlValidation: skipBaseUrlValidation ? true : undefined,
        apiKeyEnv: effectiveApiKeyEnv,
        defaultModel: trimmedDefaultModel,
        ...(trimmedFastModel.length > 0 ? { fastModel: trimmedFastModel } : {}),
        ...(trimmedDeepModel.length > 0 ? { deepModel: trimmedDeepModel } : {}),
        models,
        ...(effectiveModelCapabilityPresets !== undefined
          ? { modelCapabilityPresets: effectiveModelCapabilityPresets }
          : {}),
        promptCacheAffinity: promptCacheAffinity ? true : undefined,
        imageInput: imageInput ? true : undefined,
        videoInput: effectiveVideoInput ? true : undefined,
        ...(parsedMaxVideoBytes !== undefined ? { maxVideoBytes: parsedMaxVideoBytes } : {}),
        ...(parsedContextWindow !== undefined ? { contextWindow: parsedContextWindow } : {}),
        ...(parsedImagePixelCap !== undefined ? { imagePixelCap: parsedImagePixelCap } : {}),
        ...(reasoning !== undefined ? { reasoning } : {}),
      };

      if (isEditing) {
        if (!provider) return;
        const result = await window.kodaxSpace.invoke('provider.updateCustom', {
          providerId: provider.id,
          expectedCredential: provider.credentialState,
          ...config,
        });
        if (!result.ok) {
          setErr(`${result.error.code}: ${result.error.message}`);
          return;
        }

        const providerId = result.data.providerId;
        if (submittedKey.length > 0) {
          setStep('key');
          const keyResult = await window.kodaxSpace.invoke('provider.setKey', {
            providerId,
            apiKey: submittedKey,
            expected: result.data.credentialState,
          });
          if (!keyResult.ok) {
            await onPartialSaved?.(providerId);
            setErr(
              t('customProvider.error.updateKeyNotSaved', {
                code: keyResult.error.code,
                message: keyResult.error.message,
              }),
            );
            return;
          }
        }

        if (credentialMode === 'env' && providerHasManagedKey(provider)) {
          setStep('removeKey');
          const removeResult = await window.kodaxSpace.invoke('provider.removeKey', {
            providerId,
            expected: result.data.credentialState,
          });
          if (!removeResult.ok) {
            await onPartialSaved?.(providerId);
            setErr(`${removeResult.error.code}: ${removeResult.error.message}`);
            return;
          }
        }

        await onSaved?.(providerId);
        return;
      }

      const result = await window.kodaxSpace.invoke('provider.addCustom', config);
      if (!result.ok) {
        setErr(`${result.error.code}: ${result.error.message}`);
        return;
      }

      const providerId = result.data.providerId;

      if (submittedKey.length > 0) {
        setStep('key');
        const keyResult = await window.kodaxSpace.invoke('provider.setKey', {
          providerId,
          apiKey: submittedKey,
          expected: result.data.credentialState,
        });
        if (!keyResult.ok) {
          setCreatedProviderId(providerId);
          await onPartialAdded?.(providerId);
          setErr(
            t('customProvider.error.keyNotSaved', {
              code: keyResult.error.code,
              message: keyResult.error.message,
            }),
          );
          return;
        }
      }

      if (setAsDefault && submittedKey.length > 0) {
        setStep('default');
        const defaultResult = await window.kodaxSpace.invoke('provider.setDefault', { providerId });
        if (!defaultResult.ok) {
          setCreatedProviderId(providerId);
          await onPartialAdded?.(providerId);
          setErr(
            t('customProvider.error.defaultNotSet', {
              code: defaultResult.error.code,
              message: defaultResult.error.message,
            }),
          );
          return;
        }
      }

      await onAdded?.(providerId);
    } catch (e2) {
      if (mountedRef.current) setErr(e2 instanceof Error ? e2.message : String(e2));
    } finally {
      if (mountedRef.current) {
        setStep('idle');
        setBusy(false);
      }
    }
  }

  const isDirty =
    !createdProviderId &&
    (displayName !== (provider?.displayName ?? '') ||
      protocol !== initialProtocol ||
      api !==
        (initialProtocol === 'openai' && provider?.api === 'responses'
          ? 'responses'
          : 'chat-completions') ||
      baseProvider !== (provider?.baseProvider ?? '') ||
      credentialMode !== initialCredentialMode ||
      baseUrl !== (provider?.baseUrl ?? '') ||
      skipBaseUrlValidation !== (provider?.skipBaseUrlValidation ?? false) ||
      promptCacheAffinity !== (provider?.promptCacheAffinity ?? false) ||
      imageInput !== (provider?.imageInput ?? false) ||
      videoInput !== (provider?.videoInput ?? false) ||
      maxVideoBytes !==
        (provider?.maxVideoBytes !== undefined ? String(provider.maxVideoBytes) : '') ||
      apiKeyEnv !== (provider?.apiKeyEnv ?? '') ||
      defaultModel !== (provider?.defaultModel ?? '') ||
      fastModel !== (provider?.fastModel ?? '') ||
      deepModel !== (provider?.deepModel ?? '') ||
      contextWindow !==
        (provider?.contextWindow !== undefined ? String(provider.contextWindow) : '') ||
      imagePixelCap !==
        (provider?.imagePixelCap !== undefined ? String(provider.imagePixelCap) : '') ||
      modelsCsv !== initialModelsCsv ||
      apiKey.length > 0);

  async function requestCancel(): Promise<void> {
    if (busy) return;
    if (isDirty) {
      const ok = await requestConfirm({
        message: t('common.unsavedDiscardConfirm'),
        danger: true,
        confirmLabel: t('common.discard'),
      });
      if (!ok) return;
    }
    onCancel();
  }

  useEffect(() => {
    const onWindowKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented || busy) return;
      const visibleModal = Array.from(
        document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]'),
      ).some((node) => !node.closest('[inert]') && node.getClientRects().length > 0);
      if (visibleModal) return;
      event.preventDefault();
      event.stopPropagation();
      void requestCancel();
    };
    window.addEventListener('keydown', onWindowKeyDown, true);
    return () => window.removeEventListener('keydown', onWindowKeyDown, true);
    // requestCancel reads latest dirty state on Escape.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, isDirty, onCancel]);

  function handleKeyDown(e: KeyboardEvent<HTMLFormElement>): void {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    void requestCancel();
  }

  const hasExistingManagedKey = providerHasManagedKey(provider);
  const hasDraftKey = apiKey.trim().length > 0;
  const effectiveApiKeyEnv =
    credentialMode === 'apiKey'
      ? apiKeyEnv.trim() || suggestedApiKeyEnv(displayName)
      : apiKeyEnv.trim();
  const credentialValid =
    credentialMode === 'apiKey'
      ? hasDraftKey || (isEditing && hasExistingManagedKey)
      : apiKeyEnv.trim().length > 0;
  const contextWindowValid =
    contextWindow.trim().length === 0 || parseContextWindow(contextWindow) !== undefined;
  const imagePixelCapValid =
    imagePixelCap.trim().length === 0 || parseImagePixelCap(imagePixelCap) !== undefined;
  const maxVideoBytesValid =
    maxVideoBytes.trim().length === 0 || parseMaxVideoBytes(maxVideoBytes) !== undefined;
  const videoBlockedByResponses = protocol === 'openai' && api === 'responses';
  const presetsBlockedByResponses = protocol === 'openai' && api === 'responses';
  const videoBlockedByOfficialAnthropic =
    protocol === 'anthropic' &&
    (baseProvider.trim() === 'anthropic' || isOfficialAnthropicBaseUrl(baseUrl));
  const videoInputBlocked = videoBlockedByResponses || videoBlockedByOfficialAnthropic;
  const presetProviderChoices = useMemo(
    () => providers.filter((item) => !item.isCustom && item.protocol === protocol),
    [providers, protocol],
  );
  const declaredModels = useMemo(() => {
    const trimmedDefault = defaultModel.trim();
    const list: string[] = [];
    const seen = new Set<string>();
    const add = (value: string): void => {
      if (value.length === 0 || seen.has(value)) return;
      seen.add(value);
      list.push(value);
    };
    add(trimmedDefault);
    for (const part of modelsCsv.split(',')) add(part.trim());
    return list;
  }, [defaultModel, modelsCsv]);
  const baseProviderChoices = useMemo(() => {
    const builtins = presetProviderChoices;
    const trimmed = baseProvider.trim();
    if (trimmed.length > 0 && !builtins.some((item) => item.id === trimmed)) {
      return [...builtins, { id: trimmed, displayName: trimmed }];
    }
    return builtins;
  }, [presetProviderChoices, baseProvider]);

  const advancedCustomCount =
    (baseProvider.trim().length > 0 ? 1 : 0) +
    (skipBaseUrlValidation ? 1 : 0) +
    (promptCacheAffinity ? 1 : 0) +
    (imageInput ? 1 : 0) +
    (videoInput && !videoInputBlocked ? 1 : 0) +
    (imagePixelCap.trim().length > 0 ? 1 : 0) +
    (maxVideoBytes.trim().length > 0 ? 1 : 0) +
    (Object.keys(modelCapabilityPresets).length > 0 && !presetsBlockedByResponses ? 1 : 0) +
    (reasoningNone || reasoningEfforts.trim().length > 0 ? 1 : 0);

  const valid =
    displayName.trim().length > 0 &&
    baseUrl.trim().length > 0 &&
    credentialValid &&
    defaultModel.trim().length > 0 &&
    contextWindowValid &&
    imagePixelCapValid &&
    maxVideoBytesValid;
  const canSubmit = valid && !createdProviderId;
  const formLocked = busy || createdProviderId !== null;
  const modelPlaceholders = MODEL_PLACEHOLDERS[protocol];

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      onKeyDown={handleKeyDown}
      className="space-y-6 rounded-xl border border-border-default bg-surface p-6"
    >
      {/* Breadcrumb & Sub-view Header */}
      <div className="space-y-2 border-b border-border-default pb-4">
        <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs text-fg-muted">
          <button
            type="button"
            onClick={() => void requestCancel()}
            disabled={busy}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-fg-secondary hover:bg-surface-2 hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info disabled:opacity-50"
          >
            <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden />
            {t('provider.backToList')}
          </button>
          <ChevronRight className="h-3.5 w-3.5 text-fg-muted" strokeWidth={1.8} aria-hidden />
          <span>{t('provider.badge.custom')}</span>
        </nav>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-xl font-semibold tracking-tight text-fg-primary">
            {isEditing ? provider.displayName : t('customProvider.title')}
          </h2>
          <p className="text-xs text-fg-muted">
            {isEditing ? t('customProvider.editDescription') : t('customProvider.description')}
          </p>
        </div>
      </div>

      {/* Two-Column KBot-inspired Editor + Sticky Context Sidebar */}
      <div className="grid gap-6 lg:grid-cols-12 lg:items-start">
        <div className="min-w-0 space-y-6 lg:col-span-8">
          {/* Section 1: Connection */}
          <section className="space-y-4">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-fg-muted">
              {t('customProvider.section.connection')}
            </h3>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label={t('customProvider.displayName.label')}
                hint={t('customProvider.displayName.hint')}
                inputId={FIELD_IDS.displayName}
                hintId={FIELD_IDS.displayNameHint}
                requiredLabel={t('common.required')}
              >
                <input
                  id={FIELD_IDS.displayName}
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="OpenRouter / DeepSeek / Ollama"
                  className={inputClass}
                  required
                  disabled={formLocked}
                  aria-describedby={FIELD_IDS.displayNameHint}
                />
              </Field>

              <Field
                label={t('customProvider.protocol.label')}
                hint={t('customProvider.protocol.hint')}
                labelId={FIELD_IDS.protocolLabel}
                hintId={FIELD_IDS.protocolHint}
                requiredLabel={t('common.required')}
              >
                <div
                  role="group"
                  aria-labelledby={FIELD_IDS.protocolLabel}
                  aria-describedby={FIELD_IDS.protocolHint}
                  className="grid grid-cols-2 gap-1 rounded-lg border border-border-default bg-surface-2 p-1"
                >
                  <SegmentedButton
                    active={protocol === 'openai'}
                    label={t('customProvider.protocol.openai')}
                    onClick={() => setProtocol('openai')}
                    disabled={formLocked}
                  />
                  <SegmentedButton
                    active={protocol === 'anthropic'}
                    label={t('customProvider.protocol.anthropic')}
                    onClick={() => {
                      setProtocol('anthropic');
                      setApi('chat-completions');
                    }}
                    disabled={formLocked}
                  />
                </div>
              </Field>
            </div>

            {protocol === 'openai' && (
              <Field
                label={t('customProvider.api.label')}
                hint={t('customProvider.api.hint')}
                labelId={FIELD_IDS.apiLabel}
                hintId={FIELD_IDS.apiHint}
              >
                <div
                  role="group"
                  aria-labelledby={FIELD_IDS.apiLabel}
                  aria-describedby={FIELD_IDS.apiHint}
                  className="grid max-w-md grid-cols-2 gap-1 rounded-lg border border-border-default bg-surface-2 p-1"
                >
                  <SegmentedButton
                    active={api === 'chat-completions'}
                    label={t('customProvider.api.chatCompletions')}
                    onClick={() => setApi('chat-completions')}
                    disabled={formLocked}
                  />
                  <SegmentedButton
                    active={api === 'responses'}
                    label={t('customProvider.api.responses')}
                    onClick={() => setApi('responses')}
                    disabled={formLocked}
                  />
                </div>
              </Field>
            )}

            <Field
              label={t('customProvider.baseUrl.label')}
              hint={t('customProvider.baseUrl.hint')}
              inputId={FIELD_IDS.baseUrl}
              hintId={FIELD_IDS.baseUrlHint}
              requiredLabel={t('common.required')}
            >
              <input
                id={FIELD_IDS.baseUrl}
                type="url"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder={
                  protocol === 'anthropic'
                    ? 'https://api.example.com/anthropic'
                    : 'https://api.example.com/v1'
                }
                className={`${inputClass} font-mono`}
                required
                disabled={formLocked}
                aria-describedby={FIELD_IDS.baseUrlHint}
              />
            </Field>

            <div className="space-y-3">
              <Field
                label={t('customProvider.credentialMode.label')}
                hint={t('customProvider.credentialMode.hint')}
                labelId={FIELD_IDS.credentialModeLabel}
                hintId={FIELD_IDS.credentialModeHint}
              >
                <div
                  role="group"
                  aria-labelledby={FIELD_IDS.credentialModeLabel}
                  aria-describedby={FIELD_IDS.credentialModeHint}
                  className="grid max-w-md grid-cols-2 gap-1 rounded-lg border border-border-default bg-surface-2 p-1"
                >
                  <SegmentedButton
                    active={credentialMode === 'apiKey'}
                    label={t('customProvider.credentialMode.apiKey')}
                    onClick={() => {
                      setCredentialMode('apiKey');
                      if (!isEditing) setApiKeyEnv('');
                    }}
                    disabled={formLocked}
                  />
                  <SegmentedButton
                    active={credentialMode === 'env'}
                    label={t('customProvider.credentialMode.env')}
                    onClick={() => {
                      setCredentialMode('env');
                      setApiKey('');
                      setRevealKey(false);
                    }}
                    disabled={formLocked}
                  />
                </div>
              </Field>

              {credentialMode === 'apiKey' ? (
                <Field
                  label={
                    isEditing && hasExistingManagedKey
                      ? `${t('customProvider.apiKey.label')} (${t('provider.keySavedKeepBlank')})`
                      : t('customProvider.apiKey.label')
                  }
                  hint={t('customProvider.apiKey.storageHint', { env: effectiveApiKeyEnv })}
                  inputId={FIELD_IDS.apiKey}
                  hintId={FIELD_IDS.apiKeyHint}
                  requiredLabel={!isEditing && !hasExistingManagedKey ? t('common.required') : undefined}
                >
                  <div className="flex gap-2">
                    <input
                      id={FIELD_IDS.apiKey}
                      type={revealKey ? 'text' : 'password'}
                      value={apiKey}
                      onChange={(e) => setApiKey(e.target.value)}
                      placeholder={t('customProvider.apiKey.placeholder')}
                      className={`${inputClass} flex-1 font-mono`}
                      autoComplete="off"
                      required={!isEditing && !hasExistingManagedKey}
                      disabled={formLocked}
                      aria-describedby={FIELD_IDS.apiKeyHint}
                    />
                    <button
                      type="button"
                      onClick={() => setRevealKey((v) => !v)}
                      disabled={formLocked}
                      className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border-default bg-surface text-fg-secondary hover:bg-surface-2 hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info disabled:opacity-50"
                      aria-label={
                        revealKey ? t('customProvider.hideApiKey') : t('customProvider.showApiKey')
                      }
                      title={
                        revealKey ? t('customProvider.hideApiKey') : t('customProvider.showApiKey')
                      }
                    >
                      {revealKey ? (
                        <EyeOff className="h-4 w-4" strokeWidth={1.8} aria-hidden />
                      ) : (
                        <Eye className="h-4 w-4" strokeWidth={1.8} aria-hidden />
                      )}
                    </button>
                  </div>
                </Field>
              ) : (
                <Field
                  label={t('customProvider.apiKeyEnv.label')}
                  hint={t('customProvider.apiKeyEnv.hint')}
                  inputId={FIELD_IDS.apiKeyEnv}
                  hintId={FIELD_IDS.apiKeyEnvHint}
                  requiredLabel={t('common.required')}
                >
                  <input
                    id={FIELD_IDS.apiKeyEnv}
                    type="text"
                    value={apiKeyEnv}
                    onChange={(e) => setApiKeyEnv(e.target.value.toUpperCase())}
                    placeholder="OPENROUTER_API_KEY"
                    className={`${inputClass} font-mono`}
                    required
                    disabled={formLocked}
                    aria-describedby={FIELD_IDS.apiKeyEnvHint}
                  />
                </Field>
              )}
            </div>
          </section>

          {/* Section 2: Models & Tiers */}
          <section className="space-y-4 border-t border-border-default pt-5">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-fg-muted">
              {t('customProvider.section.models')}
            </h3>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label={t('customProvider.defaultModel.label')}
                hint={t('customProvider.defaultModel.hint')}
                inputId={FIELD_IDS.defaultModel}
                hintId={FIELD_IDS.defaultModelHint}
                requiredLabel={t('common.required')}
              >
                <input
                  id={FIELD_IDS.defaultModel}
                  type="text"
                  value={defaultModel}
                  onChange={(e) => setDefaultModel(e.target.value)}
                  placeholder={modelPlaceholders.defaultModel}
                  className={`${inputClass} font-mono`}
                  required
                  disabled={formLocked}
                  aria-describedby={FIELD_IDS.defaultModelHint}
                />
              </Field>

              <Field
                label={t('customProvider.contextWindow.label')}
                hint={t('customProvider.contextWindow.hint')}
                inputId={FIELD_IDS.contextWindow}
                hintId={FIELD_IDS.contextWindowHint}
              >
                <input
                  id={FIELD_IDS.contextWindow}
                  type="number"
                  min={CUSTOM_PROVIDER_CONTEXT_WINDOW_MIN}
                  max={CUSTOM_PROVIDER_CONTEXT_WINDOW_MAX}
                  step={1}
                  value={contextWindow}
                  onChange={(e) => setContextWindow(e.target.value)}
                  placeholder="131072"
                  className={`${inputClass} font-mono`}
                  disabled={formLocked}
                  aria-describedby={FIELD_IDS.contextWindowHint}
                />
              </Field>
            </div>

            <Field
              label={t('customProvider.models.label')}
              hint={t('customProvider.models.hint')}
              inputId={FIELD_IDS.models}
              hintId={FIELD_IDS.modelsHint}
            >
              <input
                id={FIELD_IDS.models}
                type="text"
                value={modelsCsv}
                onChange={(e) => setModelsCsv(e.target.value)}
                placeholder={modelPlaceholders.models}
                className={`${inputClass} font-mono`}
                disabled={formLocked}
                aria-describedby={FIELD_IDS.modelsHint}
              />
            </Field>

            {declaredModels.length > 0 && (
              <datalist id={FIELD_IDS.tierSuggestions}>
                {declaredModels.map((modelId) => (
                  <option key={modelId} value={modelId} />
                ))}
              </datalist>
            )}

            <div className="space-y-3 border-t border-border-default/70 pt-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-xs font-semibold text-fg-primary">
                  {t('customProvider.tiers.title')}
                </span>
                {(fastModel.trim().length > 0 || deepModel.trim().length > 0) && (
                  <button
                    type="button"
                    onClick={() => {
                      setFastModel('');
                      setDeepModel('');
                    }}
                    disabled={formLocked}
                    className="text-xs text-fg-secondary underline decoration-border-strong underline-offset-2 hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info disabled:opacity-50"
                  >
                    {t('provider.tierModels.reset')}
                  </button>
                )}
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field
                  label={t('customProvider.fastModel.label')}
                  hint={t('customProvider.fastModel.hint')}
                  inputId={FIELD_IDS.fastModel}
                  hintId={FIELD_IDS.fastModelHint}
                >
                  <input
                    id={FIELD_IDS.fastModel}
                    type="text"
                    list={declaredModels.length > 0 ? FIELD_IDS.tierSuggestions : undefined}
                    value={fastModel}
                    onChange={(e) => setFastModel(e.target.value)}
                    placeholder={protocol === 'anthropic' ? 'claude-haiku-5-5' : 'gpt-5-mini'}
                    className={`${inputClass} font-mono`}
                    disabled={formLocked}
                    aria-describedby={FIELD_IDS.fastModelHint}
                  />
                </Field>

                <Field
                  label={t('customProvider.deepModel.label')}
                  hint={t('customProvider.deepModel.hint')}
                  inputId={FIELD_IDS.deepModel}
                  hintId={FIELD_IDS.deepModelHint}
                >
                  <input
                    id={FIELD_IDS.deepModel}
                    type="text"
                    list={declaredModels.length > 0 ? FIELD_IDS.tierSuggestions : undefined}
                    value={deepModel}
                    onChange={(e) => setDeepModel(e.target.value)}
                    placeholder={protocol === 'anthropic' ? 'claude-opus-5-5' : 'gpt-6.2-sol'}
                    className={`${inputClass} font-mono`}
                    disabled={formLocked}
                    aria-describedby={FIELD_IDS.deepModelHint}
                  />
                </Field>
              </div>
            </div>
          </section>

          {/* Section 3: Collapsible Advanced Settings (KBot pvAdvDetails pattern) */}
          <details
            open={advancedCustomCount > 0}
            className="group border-t border-border-default pt-4"
          >
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-lg py-1 text-xs font-semibold text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info">
              <span className="inline-flex items-center gap-1.5">
                <ChevronRight
                  className="h-3.5 w-3.5 text-fg-muted transition-transform group-open:rotate-90 motion-reduce:transition-none"
                  strokeWidth={1.8}
                  aria-hidden
                />
                {t('customProvider.section.advanced')}
              </span>
              <span className="font-normal text-fg-muted">
                {advancedCustomCount > 0
                  ? t('customProvider.section.advancedCount', { count: advancedCustomCount })
                  : t('customProvider.section.advancedDefault')}
              </span>
            </summary>

            <div className="mt-4 space-y-5">
              <Field
                label={t('customProvider.baseProvider.label')}
                hint={t('customProvider.baseProvider.hint')}
                inputId={FIELD_IDS.baseProvider}
                hintId={FIELD_IDS.baseProviderHint}
              >
                <select
                  id={FIELD_IDS.baseProvider}
                  value={baseProvider}
                  onChange={(e) => setBaseProvider(e.target.value)}
                  className={inputClass}
                  disabled={formLocked}
                  aria-describedby={FIELD_IDS.baseProviderHint}
                >
                  <option value="">{t('customProvider.baseProvider.none')}</option>
                  {baseProviderChoices.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.displayName} ({item.id})
                    </option>
                  ))}
                </select>
              </Field>

              <div className="grid gap-4 sm:grid-cols-2">
                <Field
                  label={t('customProvider.imagePixelCap.label')}
                  hint={t('customProvider.imagePixelCap.hint')}
                  inputId={FIELD_IDS.imagePixelCap}
                  hintId={FIELD_IDS.imagePixelCapHint}
                >
                  <input
                    id={FIELD_IDS.imagePixelCap}
                    type="number"
                    min={CUSTOM_PROVIDER_IMAGE_PIXEL_CAP_MIN}
                    max={CUSTOM_PROVIDER_IMAGE_PIXEL_CAP_MAX}
                    step={1}
                    value={imagePixelCap}
                    onChange={(e) => setImagePixelCap(e.target.value)}
                    placeholder="6100000"
                    className={`${inputClass} font-mono`}
                    disabled={formLocked}
                    aria-describedby={FIELD_IDS.imagePixelCapHint}
                  />
                </Field>

                <Field
                  label={t('customProvider.maxVideoBytes.label')}
                  hint={t('customProvider.maxVideoBytes.hint')}
                  inputId={FIELD_IDS.maxVideoBytes}
                  hintId={FIELD_IDS.maxVideoBytesHint}
                >
                  <input
                    id={FIELD_IDS.maxVideoBytes}
                    type="number"
                    min={CUSTOM_PROVIDER_MAX_VIDEO_BYTES_MIN}
                    max={CUSTOM_PROVIDER_MAX_VIDEO_BYTES_MAX}
                    step={1}
                    value={maxVideoBytes}
                    onChange={(e) => setMaxVideoBytes(e.target.value)}
                    placeholder={String(CUSTOM_PROVIDER_MAX_VIDEO_BYTES_DEFAULT)}
                    className={`${inputClass} font-mono`}
                    disabled={formLocked}
                    aria-describedby={FIELD_IDS.maxVideoBytesHint}
                  />
                </Field>
              </div>

              {/* Clean Borderless Toggle Rows (replaces loud blue boxes) */}
              <div className="divide-y divide-border-default/70 rounded-lg border border-border-default bg-surface-2/50 px-3">
                <ToggleRow
                  id={FIELD_IDS.imageInput}
                  hintId={FIELD_IDS.imageInputHint}
                  checked={imageInput}
                  onChange={setImageInput}
                  disabled={formLocked}
                  title={t('customProvider.imageInput.title')}
                  description={t('customProvider.imageInput.description')}
                />
                <ToggleRow
                  id={FIELD_IDS.videoInput}
                  hintId={FIELD_IDS.videoInputHint}
                  checked={videoInput && !videoInputBlocked}
                  onChange={setVideoInput}
                  disabled={formLocked || videoInputBlocked}
                  title={t('customProvider.videoInput.title')}
                  description={
                    videoBlockedByResponses
                      ? t('customProvider.videoInput.unavailableResponses')
                      : videoBlockedByOfficialAnthropic
                        ? t('customProvider.videoInput.unavailableAnthropic')
                        : t('customProvider.videoInput.description')
                  }
                />
                <ToggleRow
                  id={FIELD_IDS.promptCacheAffinity}
                  hintId={FIELD_IDS.promptCacheAffinityHint}
                  checked={promptCacheAffinity}
                  onChange={setPromptCacheAffinity}
                  disabled={formLocked}
                  title={t('customProvider.promptCacheAffinity.title')}
                  description={t('customProvider.promptCacheAffinity.description')}
                />
                <ToggleRow
                  id={FIELD_IDS.skipBaseUrlValidation}
                  hintId={FIELD_IDS.skipBaseUrlValidationHint}
                  checked={skipBaseUrlValidation}
                  onChange={setSkipBaseUrlValidation}
                  disabled={formLocked}
                  title={t('customProvider.skipBaseUrlValidation.title')}
                  description={t('customProvider.skipBaseUrlValidation.description')}
                />
              </div>

              {declaredModels.length > 0 && (
                <Field
                  label={t('customProvider.capabilityPresets.label')}
                  hint={
                    presetsBlockedByResponses
                      ? t('customProvider.capabilityPresets.unavailableResponses')
                      : t('customProvider.capabilityPresets.hint')
                  }
                  labelId={FIELD_IDS.capabilityPresetsLabel}
                  hintId={FIELD_IDS.capabilityPresetsHint}
                >
                  {!presetsBlockedByResponses && (
                    <div className="space-y-2">
                      {declaredModels.map((modelId) => {
                        const rawPreset = modelCapabilityPresets[modelId];
                        const matchedBuiltin = rawPreset
                          ? presetProviderChoices.find((item) => item.id === rawPreset.provider)
                          : undefined;
                        const fallbackPresetProvider =
                          rawPreset && !matchedBuiltin && presetProviderChoices.length === 0
                            ? {
                                id: rawPreset.provider,
                                displayName: rawPreset.provider,
                                defaultModel: rawPreset.model,
                                models: [rawPreset.model],
                              }
                            : undefined;
                        const effectiveProvider = matchedBuiltin ?? fallbackPresetProvider;
                        const rowProviderChoices = fallbackPresetProvider
                          ? [...presetProviderChoices, fallbackPresetProvider]
                          : presetProviderChoices;
                        const presetProviderId = effectiveProvider ? effectiveProvider.id : '';
                        const presetModelOptions = effectiveProvider
                          ? effectiveProvider.models?.length
                            ? effectiveProvider.models
                            : [effectiveProvider.defaultModel]
                          : [];
                        const presetModelId =
                          effectiveProvider && rawPreset
                            ? presetModelOptions.includes(rawPreset.model)
                              ? rawPreset.model
                              : (presetModelOptions[0] ?? effectiveProvider.defaultModel)
                            : '';
                        return (
                          <div
                            key={modelId}
                            className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)] sm:items-center"
                          >
                            <span
                              className="truncate font-mono text-xs text-fg-primary"
                              title={modelId}
                            >
                              {modelId}
                            </span>
                            <select
                              value={presetProviderId}
                              onChange={(e) => {
                                const nextProviderId = e.target.value;
                                setModelCapabilityPresets((prev) => {
                                  const next = { ...prev };
                                  if (!nextProviderId) {
                                    delete next[modelId];
                                    return next;
                                  }
                                  const target = rowProviderChoices.find(
                                    (item) => item.id === nextProviderId,
                                  );
                                  if (!target) return prev;
                                  const nextModel = target.models?.[0] ?? target.defaultModel;
                                  next[modelId] = { provider: target.id, model: nextModel };
                                  return next;
                                });
                              }}
                              className={inputClass}
                              disabled={formLocked}
                              aria-label={t('customProvider.capabilityPresets.providerAria', {
                                model: modelId,
                              })}
                            >
                              <option value="">{t('customProvider.capabilityPresets.none')}</option>
                              {rowProviderChoices.map((item) => (
                                <option key={item.id} value={item.id}>
                                  {item.displayName} ({item.id})
                                </option>
                              ))}
                            </select>
                            <select
                              value={presetModelId}
                              onChange={(e) => {
                                const nextModel = e.target.value;
                                if (!presetProviderId || !nextModel) return;
                                setModelCapabilityPresets((prev) => ({
                                  ...prev,
                                  [modelId]: { provider: presetProviderId, model: nextModel },
                                }));
                              }}
                              className={`${inputClass} font-mono`}
                              disabled={formLocked || !effectiveProvider}
                              aria-label={t('customProvider.capabilityPresets.modelAria', {
                                model: modelId,
                              })}
                            >
                              {!effectiveProvider ? (
                                <option value="">—</option>
                              ) : (
                                presetModelOptions.map((optionModel) => (
                                  <option key={optionModel} value={optionModel}>
                                    {optionModel}
                                  </option>
                                ))
                              )}
                            </select>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </Field>
              )}

              <Field
                label={t('customProvider.reasoning.label')}
                hint={t('customProvider.reasoning.hint')}
                hintId={FIELD_IDS.reasoningHint}
                labelId="custom-provider-reasoning-label"
              >
                <label className="mb-2 flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={reasoningNone}
                    onChange={(e) => setReasoningNone(e.target.checked)}
                    className="h-4 w-4 accent-fg-primary"
                    disabled={formLocked}
                  />
                  <span className="text-xs text-fg-secondary">
                    {t('customProvider.reasoning.none')}
                  </span>
                </label>
                {!reasoningNone && (
                  <div className="grid gap-2 sm:grid-cols-2">
                    <input
                      id={FIELD_IDS.reasoningEfforts}
                      type="text"
                      value={reasoningEfforts}
                      onChange={(e) => setReasoningEfforts(e.target.value)}
                      placeholder="off, low, medium, high, xhigh, max"
                      className={`${inputClass} font-mono`}
                      disabled={formLocked}
                      aria-label={t('customProvider.reasoning.efforts.label')}
                    />
                    <input
                      id={FIELD_IDS.reasoningDefault}
                      type="text"
                      value={reasoningDefault}
                      onChange={(e) => setReasoningDefault(e.target.value)}
                      placeholder={t('customProvider.reasoning.default.placeholder')}
                      className={`${inputClass} font-mono`}
                      disabled={formLocked}
                      aria-label={t('customProvider.reasoning.default.label')}
                    />
                  </div>
                )}
              </Field>
            </div>
          </details>
        </div>

        {/* Right Sticky Context Sidebar (KBot v2-provider-light.png pattern) */}
        <aside className="space-y-4 lg:sticky lg:top-4 lg:col-span-4">
          <div className="rounded-xl border border-border-default bg-surface-2 p-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-fg-primary">
                {t('customProvider.sidebar.testTitle')}
              </h3>
              {isEditing && provider.configured && (
                <span className="inline-flex items-center gap-1.5 text-xs text-fg-secondary">
                  <span className="h-2 w-2 rounded-full bg-ok" aria-hidden />
                  {t('provider.connected')}
                </span>
              )}
            </div>

            {isEditing ? (
              <div className="mt-3 space-y-3">
                <p className="text-xs leading-5 text-fg-secondary">
                  {t('customProvider.sidebar.testReady')}
                </p>
                <button
                  type="button"
                  onClick={() => void handleTestConnection()}
                  disabled={busy || test.kind === 'testing'}
                  className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-border-default bg-surface px-3 text-xs font-medium text-fg-primary hover:bg-hover-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info disabled:opacity-50"
                >
                  {test.kind === 'testing' && (
                    <Loader2
                      className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
                      strokeWidth={1.8}
                      aria-hidden
                    />
                  )}
                  {t('provider.test')}
                </button>
                {test.kind === 'ok' && (
                  <p className="flex items-center gap-1.5 text-xs text-fg-primary">
                    <CheckCircle2 className="h-3.5 w-3.5 text-ok" strokeWidth={1.8} aria-hidden />
                    {t('provider.connectionOk', { ms: test.latencyMs })}
                  </p>
                )}
                {test.kind === 'fail' && (
                  <p role="alert" className="flex items-start gap-1.5 text-xs text-fg-primary">
                    <AlertCircle
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger"
                      strokeWidth={1.8}
                      aria-hidden
                    />
                    <span>{test.error}</span>
                  </p>
                )}
              </div>
            ) : (
              <div className="mt-3 space-y-3">
                <p className="text-xs leading-5 text-fg-secondary">
                  {t('customProvider.sidebar.testEmpty')}
                </p>
                {credentialMode === 'apiKey' && (
                  <label className="flex cursor-pointer items-start gap-2.5 border-t border-border-default pt-3">
                    <input
                      type="checkbox"
                      checked={setAsDefault && hasDraftKey}
                      onChange={(e) => setSetAsDefault(e.target.checked)}
                      className="mt-0.5 h-4 w-4 accent-fg-primary"
                      disabled={formLocked || !hasDraftKey}
                    />
                    <span className="min-w-0">
                      <span className="block text-xs font-medium text-fg-primary">
                        {t('customProvider.setDefault.title')}
                      </span>
                      <span className="mt-0.5 block text-xs leading-4 text-fg-secondary">
                        {hasDraftKey
                          ? t('customProvider.setDefault.withKey')
                          : t('customProvider.setDefault.noKey')}
                      </span>
                    </span>
                  </label>
                )}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-border-default bg-surface-2 p-4">
            <h3 className="text-xs font-semibold text-fg-primary">
              {t('customProvider.sidebar.routingTitle')}
            </h3>
            <dl className="mt-3 space-y-2 text-xs">
              <div className="flex items-baseline justify-between gap-2">
                <dt className="shrink-0 text-fg-secondary">
                  {t('customProvider.sidebar.defaultRoute')}
                </dt>
                <dd className="truncate font-mono text-fg-primary">
                  {defaultModel.trim() || '—'}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <dt className="shrink-0 text-fg-secondary">{t('provider.meta.fastModel')}</dt>
                <dd
                  className={
                    fastModel.trim()
                      ? 'truncate font-mono text-fg-primary'
                      : 'truncate text-fg-secondary'
                  }
                >
                  {fastModel.trim() || t('provider.meta.tiersDefault')}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <dt className="shrink-0 text-fg-secondary">{t('provider.meta.deepModel')}</dt>
                <dd
                  className={
                    deepModel.trim()
                      ? 'truncate font-mono text-fg-primary'
                      : 'truncate text-fg-secondary'
                  }
                >
                  {deepModel.trim() || t('provider.meta.tiersDefault')}
                </dd>
              </div>
            </dl>
            <p className="mt-3 border-t border-border-default pt-2.5 text-xs leading-5 text-fg-secondary">
              {t('provider.tierModels.precedence')}
            </p>
          </div>
        </aside>
      </div>

      {createdProviderId && !isEditing && (
        <div className="rounded-lg border border-border-strong bg-surface-2 px-3 py-2 text-xs leading-5 text-fg-primary">
          {t('customProvider.created')}
        </div>
      )}
      {err && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-danger/40 bg-surface-2 px-3 py-2 text-xs text-fg-primary"
        >
          <AlertCircle
            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger"
            strokeWidth={1.8}
            aria-hidden
          />
          <span>{err}</span>
        </div>
      )}

      {/* Footer Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-default pt-4">
        <div>
          {isEditing && onDeleted && (
            <button
              type="button"
              onClick={() => void handleDeleteCustom()}
              disabled={busy}
              className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-border-default bg-surface px-3 text-xs text-fg-secondary hover:border-danger/60 hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5 text-danger" strokeWidth={1.8} aria-hidden />
              {t('common.delete')}
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!busy && valid && !createdProviderId && (
            <span className="mr-1 inline-flex items-center gap-1.5 text-xs text-fg-secondary">
              <Check className="h-3.5 w-3.5 text-ok" strokeWidth={2} aria-hidden />
              {t('common.ready')}
            </span>
          )}
          <button
            type="button"
            onClick={() => void requestCancel()}
            disabled={busy}
            className="inline-flex min-h-9 items-center justify-center rounded-lg border border-border-default bg-surface px-4 text-xs font-medium text-fg-primary hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info disabled:opacity-50"
          >
            {t('common.cancel')}
          </button>
          <button
            type="submit"
            disabled={!canSubmit || busy}
            className="btn-accent inline-flex min-h-9 items-center justify-center gap-2 rounded-lg px-4 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? (
              <Loader2
                className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
                strokeWidth={1.8}
                aria-hidden
              />
            ) : createdProviderId ? (
              <Check className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden />
            ) : isEditing ? (
              <Save className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden />
            ) : (
              <Plus className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden />
            )}
            {busy
              ? progressLabel(step, t, isEditing)
              : createdProviderId
                ? t('customProvider.providerAdded')
                : isEditing
                  ? t('customProvider.updateProvider')
                  : t('customProvider.addProvider')}
          </button>
        </div>
      </div>
    </form>
  );
}

function buildEffectiveModelCapabilityPresets(
  declaredModels: readonly string[],
  presets: Readonly<Record<string, { readonly provider: string; readonly model: string }>>,
  eligibleProviders: readonly ProviderInfo[],
  blocked: boolean,
): CustomProviderModelCapabilityPresets | undefined {
  if (blocked) return undefined;
  const providerById = new Map(eligibleProviders.map((item) => [item.id, item]));
  const out: Record<string, { provider: string; model: string }> = {};
  for (const modelId of declaredModels) {
    const preset = presets[modelId];
    if (!preset) continue;
    const provider = providerById.get(preset.provider);
    if (!provider) continue;
    const models = provider.models?.length ? provider.models : [provider.defaultModel];
    if (!models.includes(preset.model)) continue;
    out[modelId] = { provider: preset.provider, model: preset.model };
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function progressLabel(
  step: 'idle' | 'provider' | 'key' | 'removeKey' | 'default',
  t: Translate,
  isEditing: boolean,
): string {
  if (step === 'key') return t('customProvider.progress.savingKey');
  if (step === 'removeKey') return t('customProvider.progress.removingStoredKey');
  if (step === 'default') return t('customProvider.progress.settingDefault');
  if (step === 'provider') {
    return isEditing
      ? t('customProvider.progress.updatingProvider')
      : t('customProvider.progress.creatingProvider');
  }
  return t('customProvider.progress.adding');
}

function SegmentedButton({
  active,
  label,
  onClick,
  disabled,
}: {
  readonly active: boolean;
  readonly label: string;
  readonly onClick: () => void;
  readonly disabled: boolean;
}): JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      className={[
        'min-h-8 rounded-md px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-50',
        active
          ? 'bg-surface text-fg-primary shadow-sm'
          : 'bg-transparent text-fg-secondary hover:text-fg-primary',
      ].join(' ')}
    >
      {label}
    </button>
  );
}

function ToggleRow({
  id,
  hintId,
  checked,
  onChange,
  disabled,
  title,
  description,
}: {
  readonly id: string;
  readonly hintId: string;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly disabled: boolean;
  readonly title: string;
  readonly description: string;
}): JSX.Element {
  return (
    <label
      htmlFor={id}
      className={[
        'flex items-start gap-3 py-3',
        disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
      ].join(' ')}
    >
      <input
        id={id}
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 h-4 w-4 accent-fg-primary"
        disabled={disabled}
        aria-describedby={hintId}
      />
      <span className="min-w-0">
        <span className="block text-xs font-medium text-fg-primary">{title}</span>
        <span id={hintId} className="mt-0.5 block text-xs leading-5 text-fg-muted">
          {description}
        </span>
      </span>
    </label>
  );
}

function Field({
  label,
  hint,
  inputId,
  labelId,
  hintId,
  className,
  requiredLabel,
  children,
}: {
  readonly label: string;
  readonly hint: string;
  readonly inputId?: string;
  readonly labelId?: string;
  readonly hintId?: string;
  readonly className?: string;
  readonly requiredLabel?: string;
  readonly children: ReactNode;
}): JSX.Element {
  const labelNode = inputId ? (
    <label htmlFor={inputId} className="text-xs font-medium text-fg-primary">
      {label}
    </label>
  ) : (
    <span id={labelId} className="text-xs font-medium text-fg-primary">
      {label}
    </span>
  );

  return (
    <div className={`block ${className ?? ''}`}>
      <span className="flex items-baseline justify-between gap-2">
        {labelNode}
        {requiredLabel && (
          <span aria-hidden className="text-[11px] font-medium text-fg-muted">
            {requiredLabel}
          </span>
        )}
      </span>
      <span className="mt-1.5 block">{children}</span>
      <span id={hintId} className="mt-1 block text-xs leading-5 text-fg-muted">
        {hint}
      </span>
    </div>
  );
}

const inputClass =
  'h-9 w-full rounded-lg border border-border-strong bg-surface-2 px-3 text-xs text-fg-primary outline-none placeholder:text-fg-muted focus-visible:border-info focus-visible:ring-2 focus-visible:ring-info/30 disabled:cursor-not-allowed disabled:opacity-60';
