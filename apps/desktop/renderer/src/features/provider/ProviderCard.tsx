import { useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Eye,
  EyeOff,
  Loader2,
  Star,
  Trash2,
} from 'lucide-react';
import type { ProviderInfo } from '@kodax-space/space-ipc-schema';
import { SearchableSelect, type SearchableSelectOption } from '../../components/SearchableSelect.js';
import { useI18n } from '../../i18n/I18nProvider.js';
import type { MessageKey } from '../../i18n/messages.js';
import { requestConfirm } from '../../store/confirmStore.js';
import { suggestFastModel } from './fastModelSuggestion.js';

interface ProviderCardProps {
  readonly provider: ProviderInfo;
  readonly onChanged: () => Promise<void>;
  readonly onEditCustom: (provider: ProviderInfo) => void;
  readonly externallyEditing: boolean;
  readonly defaultExpanded?: boolean;
}

type TestState =
  | { kind: 'idle' }
  | { kind: 'testing' }
  | { kind: 'ok'; latencyMs: number }
  | { kind: 'fail'; error: string };
type TierSaveState = 'idle' | 'saving' | 'saved';
type CredentialSource = ProviderInfo['configuredSource'];
type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

function providerMonogram(displayName: string, id: string): string {
  const trimmed = displayName.trim() || id.trim();
  if (!trimmed) return '?';
  const first = Array.from(trimmed)[0] ?? '?';
  return /^[a-z]$/.test(first) ? first.toUpperCase() : first;
}

function protocolSubtitle(provider: ProviderInfo): string {
  if (provider.protocol === 'openai') {
    return provider.api === 'responses' ? 'OpenAI Responses API' : 'OpenAI Compatible';
  }
  if (provider.protocol === 'anthropic') return 'Anthropic Compatible';
  return provider.protocol;
}

export function ProviderCard({
  provider,
  onChanged,
  onEditCustom,
  externallyEditing,
  defaultExpanded = false,
}: ProviderCardProps): JSX.Element {
  const { t } = useI18n();
  const headerTriggerRef = useRef<HTMLButtonElement>(null);
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [draft, setDraft] = useState('');
  const [reveal, setReveal] = useState(false);
  const [fastTier, setFastTier] = useState(provider.fastModel ?? '');
  const [deepTier, setDeepTier] = useState(provider.deepModel ?? '');
  const [tierSaveState, setTierSaveState] = useState<TierSaveState>('idle');
  const [busy, setBusy] = useState(false);
  const [test, setTest] = useState<TestState>({ kind: 'idle' });
  const [err, setErr] = useState<string | null>(null);

  const credentialSource: CredentialSource =
    provider.configuredSource ?? (provider.configured ? 'unknown' : 'none');
  const canSetDefault = provider.configured && !provider.isDefault;
  const canRemoveKey =
    credentialSource === 'keychain' || credentialSource === 'file' || credentialSource === 'both';
  const canEditKey = credentialSource !== 'oauth' && credentialSource !== 'external';
  const isEditableCustom =
    provider.isCustom && (provider.protocol === 'openai' || provider.protocol === 'anthropic');

  const tierModelOptions = (() => {
    const out: string[] = [];
    const seen = new Set<string>();
    const add = (value: string | undefined): void => {
      if (!value || seen.has(value)) return;
      seen.add(value);
      out.push(value);
    };
    for (const model of provider.models ?? []) add(model);
    add(provider.defaultModel);
    add(provider.fastModel);
    add(provider.deepModel);
    return out;
  })();
  const recommendedFastModel = !provider.isCustom
    ? suggestFastModel(tierModelOptions, provider.defaultModel)
    : undefined;
  const singleModelOnly = tierModelOptions.length < 2;
  const fastTierSelectOptions: SearchableSelectOption[] = (() => {
    const orderedModels = recommendedFastModel
      ? [recommendedFastModel, ...tierModelOptions.filter((id) => id !== recommendedFastModel)]
      : tierModelOptions;
    return [
      { value: '', label: t('provider.tierModels.inherit'), muted: true },
      ...orderedModels.map((modelId) => ({
        value: modelId,
        label: modelId,
        mono: true,
        ...(modelId === recommendedFastModel
          ? { badge: t('provider.tierModels.recommended') }
          : {}),
      })),
    ];
  })();
  const deepTierSelectOptions: SearchableSelectOption[] = [
    { value: '', label: t('provider.tierModels.inherit'), muted: true },
    ...tierModelOptions.map((modelId) => ({
      value: modelId,
      label: modelId,
      mono: true,
    })),
  ];

  const modelCount = provider.models?.length ?? 1;
  const subtitle = provider.isCustom
    ? protocolSubtitle(provider)
    : provider.configured
      ? t('provider.modelCount', { count: modelCount })
      : t('provider.unconfigured');

  function toggleExpanded(): void {
    if (isEditableCustom) {
      onEditCustom(provider);
      return;
    }
    setExpanded((prev) => {
      const next = !prev;
      if (next) {
        setFastTier(provider.fastModel ?? '');
        setDeepTier(provider.deepModel ?? '');
        setTierSaveState('idle');
        setErr(null);
      } else {
        setDraft('');
        setReveal(false);
      }
      return next;
    });
  }

  async function handleSaveKey(): Promise<void> {
    if (!window.kodaxSpace) return;
    const trimmed = draft.trim();
    if (trimmed.length === 0) return;

    setBusy(true);
    setErr(null);
    const submitted = trimmed;
    setDraft('');
    setReveal(false);

    try {
      const result = await window.kodaxSpace.invoke('provider.setKey', {
        providerId: provider.id,
        apiKey: submitted,
        expected: provider.credentialState,
      });
      if (!result.ok) {
        setErr(`${result.error.code}: ${result.error.message}`);
        return;
      }
      setTest({ kind: 'idle' });
      await onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleTierChange(nextFast: string, nextDeep: string): Promise<void> {
    if (!window.kodaxSpace || provider.isCustom) return;
    const prevFast = fastTier;
    const prevDeep = deepTier;
    setFastTier(nextFast);
    setDeepTier(nextDeep);
    setTierSaveState('saving');
    setErr(null);
    try {
      const result = await window.kodaxSpace.invoke('provider.setModelTiers', {
        providerId: provider.id,
        fastModel: nextFast.trim() || null,
        deepModel: nextDeep.trim() || null,
      });
      if (!result.ok) {
        setFastTier(prevFast);
        setDeepTier(prevDeep);
        setTierSaveState('idle');
        setErr(`${result.error.code}: ${result.error.message}`);
        return;
      }
      setTierSaveState('saved');
      await onChanged();
    } catch (e) {
      setFastTier(prevFast);
      setDeepTier(prevDeep);
      setTierSaveState('idle');
      setErr(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleRemoveKey(): Promise<void> {
    if (!window.kodaxSpace) return;
    const confirmed = await requestConfirm({
      message: t('provider.removeKeyConfirm', { name: provider.displayName }),
      danger: true,
      confirmLabel: t('provider.removeKey'),
    });
    if (!confirmed) return;
    setBusy(true);
    setErr(null);
    try {
      const result = await window.kodaxSpace.invoke('provider.removeKey', {
        providerId: provider.id,
        expected: provider.credentialState,
      });
      if (!result.ok) {
        setErr(`${result.error.code}: ${result.error.message}`);
        return;
      }
      setTest({ kind: 'idle' });
      await onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleShare(mode: 'publish' | 'adopt'): Promise<void> {
    if (!window.kodaxSpace || !provider.credentialState) return;
    setBusy(true);
    setErr(null);
    try {
      const result = await window.kodaxSpace.invoke('provider.shareKey', {
        providerId: provider.id,
        expected: provider.credentialState,
        mode,
      });
      if (!result.ok) {
        setErr(`${result.error.code}: ${result.error.message}`);
        return;
      }
      setTest({ kind: 'idle' });
      await onChanged();
    } catch (error) {
      setErr(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function handleRetryCredential(): Promise<void> {
    if (!window.kodaxSpace || !provider.credentialState || busy) return;
    setBusy(true);
    setErr(null);
    try {
      const result = await window.kodaxSpace.invoke('provider.retryCredential', {
        providerId: provider.id,
        expected: provider.credentialState,
      });
      if (!result.ok) throw new Error(result.error.message);
      await onChanged();
    } catch (error) {
      setErr(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function handleEnvironment(): Promise<void> {
    if (!window.kodaxSpace || !provider.credentialState || busy) return;
    setBusy(true);
    setErr(null);
    try {
      const result = await window.kodaxSpace.invoke('provider.useEnvironment', {
        providerId: provider.id,
        expected: provider.credentialState,
      });
      if (!result.ok) throw new Error(result.error.message);
      setTest({ kind: 'idle' });
      await onChanged();
    } catch (error) {
      setErr(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function handleTest(): Promise<void> {
    if (!window.kodaxSpace || test.kind === 'testing') return;
    setBusy(true);
    setTest({ kind: 'testing' });
    setErr(null);
    try {
      const result = await window.kodaxSpace.invoke('provider.test', { providerId: provider.id });
      if (!result.ok) {
        setErr(`${result.error.code}: ${result.error.message}`);
        setTest({ kind: 'idle' });
        return;
      }
      if (result.data.ok) {
        setTest({ kind: 'ok', latencyMs: result.data.latencyMs ?? 0 });
      } else {
        setTest({ kind: 'fail', error: result.data.error ?? 'unknown error' });
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setTest({ kind: 'idle' });
    } finally {
      setBusy(false);
    }
  }

  async function handleSetDefault(): Promise<void> {
    if (!window.kodaxSpace) return;
    setBusy(true);
    setErr(null);
    try {
      const result = await window.kodaxSpace.invoke('provider.setDefault', {
        providerId: provider.id,
      });
      if (!result.ok) {
        setErr(`${result.error.code}: ${result.error.message}`);
        return;
      }
      await onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveCustom(): Promise<void> {
    if (!window.kodaxSpace || !provider.isCustom) return;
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
      await onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const monogram = providerMonogram(provider.displayName, provider.id);
  const isExpandedDrawer = expanded && !isEditableCustom;

  return (
    <article
      data-provider-id={provider.id}
      data-provider-editing={externallyEditing ? 'true' : undefined}
      data-provider-expanded={isExpandedDrawer ? 'true' : undefined}
      onKeyDown={(e) => {
        if (isExpandedDrawer && e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          setExpanded(false);
          setDraft('');
          setReveal(false);
          requestAnimationFrame(() => headerTriggerRef.current?.focus());
        }
      }}
      className={[
        'transition-colors',
        isExpandedDrawer
          ? 'my-2 rounded-xl border border-border-strong bg-surface p-5 shadow-sm'
          : externallyEditing
            ? 'my-1 rounded-xl border border-info/50 bg-surface px-4 py-3'
            : 'border-b border-border-default/70 bg-surface px-4 py-3 last:border-b-0 hover:bg-surface-2/60',
      ].join(' ')}
    >
      {/* Collapsed / Accordion Header Row — full row is clickable */}
      <div
        onClick={toggleExpanded}
        className="flex cursor-pointer flex-wrap items-center gap-3 md:grid md:grid-cols-[minmax(0,1.05fr)_minmax(0,0.6fr)_minmax(0,2.35fr)_auto] md:items-center md:gap-4"
      >
        <button
          ref={headerTriggerRef}
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            toggleExpanded();
          }}
          aria-expanded={isEditableCustom ? undefined : isExpandedDrawer}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info md:flex-none"
        >
          <span
            aria-hidden
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border-default bg-surface-2 text-xs font-semibold text-fg-primary"
          >
            {monogram}
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-1.5">
              <span className="truncate text-sm font-semibold text-fg-primary">
                {provider.displayName}
              </span>
              {provider.isDefault && (
                <span className="inline-flex shrink-0 items-center rounded-md bg-fg-primary px-1.5 py-0.5 text-[11px] font-medium text-surface">
                  {t('provider.badge.default')}
                </span>
              )}
            </span>
            <span className="mt-0.5 block truncate text-xs text-fg-muted">{subtitle}</span>
          </span>
        </button>

        {/* Status Indicator */}
        <div className="flex items-center gap-2 text-xs">
          <span
            aria-hidden
            className={[
              'h-2 w-2 shrink-0 rounded-full',
              provider.configured ? 'bg-ok' : 'border border-fg-muted bg-transparent',
            ].join(' ')}
          />
          <span className={provider.configured ? 'text-fg-primary' : 'text-fg-muted'}>
            {provider.configured ? t('provider.connected') : t('provider.needsApiKey')}
          </span>
        </div>

        {/* Default Model & Tier Summary */}
        <div className="hidden min-w-0 items-center gap-2 md:flex">
          <span
            className="max-w-[13rem] shrink-0 truncate font-mono text-xs text-fg-secondary"
            title={provider.defaultModel}
          >
            {provider.defaultModel}
          </span>
          {provider.fastModel && (
            <span
              className="inline-flex max-w-[11rem] shrink-0 items-center gap-1 rounded-md border border-border-default bg-surface-2 px-1.5 py-0.5 text-[11px] text-fg-primary"
              title={`${t('provider.meta.fastModel')}: ${provider.fastModel}`}
            >
              <span className="text-fg-secondary">{t('provider.meta.fastModel')}</span>
              <span className="truncate font-mono">{provider.fastModel}</span>
            </span>
          )}
          {provider.deepModel && (
            <span
              className="inline-flex max-w-[11rem] shrink-0 items-center gap-1 rounded-md border border-border-default bg-surface-2 px-1.5 py-0.5 text-[11px] text-fg-primary"
              title={`${t('provider.meta.deepModel')}: ${provider.deepModel}`}
            >
              <span className="text-fg-secondary">{t('provider.meta.deepModel')}</span>
              <span className="truncate font-mono">{provider.deepModel}</span>
            </span>
          )}
        </div>

        {/* Trailing Action / Chevron */}
        <div className="ml-auto flex shrink-0 items-center gap-2 md:ml-0">
          {!provider.configured && !isExpandedDrawer && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                toggleExpanded();
              }}
              className="inline-flex min-h-8 items-center justify-center rounded-lg border border-border-default bg-surface px-3 text-xs font-medium text-fg-primary hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info"
            >
              {t('provider.configure')}
            </button>
          )}
          <span
            aria-hidden
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-fg-muted group-hover:text-fg-primary"
          >
            {isEditableCustom ? (
              <ChevronRight className="h-4 w-4" strokeWidth={1.8} aria-hidden />
            ) : isExpandedDrawer ? (
              <ChevronUp className="h-4 w-4" strokeWidth={1.8} aria-hidden />
            ) : (
              <ChevronDown className="h-4 w-4" strokeWidth={1.8} aria-hidden />
            )}
          </span>
        </div>
      </div>

      {/* Expanded Unified Detail Drawer (Built-in & Read-only Custom Providers) */}
      {isExpandedDrawer && (
        <div className="mt-4 space-y-5 border-t border-border-default pt-4">
          {provider.credentialError && (
            <p
              role="alert"
              className="flex items-center gap-2 rounded-lg border border-danger/40 bg-surface-2 px-3 py-2 text-xs text-fg-primary"
            >
              <AlertCircle className="h-4 w-4 shrink-0 text-danger" strokeWidth={1.8} aria-hidden />
              {t('provider.credentialReadFailed')}
            </p>
          )}

          {/* Row 1: Endpoint / Metadata + API Key Input */}
          <div className="grid gap-5 md:grid-cols-2">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-xs">
              <div>
                <dt className="text-fg-muted">{t('provider.meta.model')}</dt>
                <dd
                  className="mt-1 truncate font-mono text-fg-primary"
                  title={provider.defaultModel}
                >
                  {provider.defaultModel}
                </dd>
              </div>
              <div>
                <dt className="text-fg-muted">{t('provider.meta.key')}</dt>
                <dd className="mt-1 truncate text-fg-primary">
                  {provider.credentialState?.scope === 'space' &&
                  provider.credentialState.configured
                    ? t('provider.keySource.space')
                    : credentialSourceLabel(credentialSource, t)}
                </dd>
              </div>
              {provider.apiKeyEnv && (
                <div>
                  <dt className="text-fg-muted">{t('provider.meta.env')}</dt>
                  <dd className="mt-1 truncate font-mono text-fg-secondary">
                    {provider.apiKeyEnv}
                  </dd>
                </div>
              )}
              {provider.baseUrl && (
                <div>
                  <dt className="text-fg-muted">URL</dt>
                  <dd
                    className="mt-1 truncate font-mono text-fg-secondary"
                    title={provider.baseUrl}
                  >
                    {provider.baseUrl}
                  </dd>
                </div>
              )}
            </dl>

            {canEditKey && (
              <div>
                <div className="flex items-baseline justify-between gap-2">
                  <label
                    htmlFor={`provider-key-${provider.id}`}
                    className="text-xs font-medium text-fg-primary"
                  >
                    {t('provider.apiKey')}
                    {provider.configured && (
                      <span className="ml-1.5 font-normal text-fg-muted">
                        ({t('provider.keySavedKeepBlank')})
                      </span>
                    )}
                  </label>
                </div>
                <div className="mt-1.5 flex gap-2">
                  <input
                    id={`provider-key-${provider.id}`}
                    type={reveal ? 'text' : 'password'}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        e.stopPropagation();
                        void handleSaveKey();
                      }
                    }}
                    placeholder={t('provider.pasteKey', {
                      env: provider.apiKeyEnv || provider.displayName,
                    })}
                    className="h-9 min-w-0 flex-1 rounded-lg border border-border-strong bg-surface-2 px-3 font-mono text-xs text-fg-primary outline-none placeholder:text-fg-muted focus-visible:border-info focus-visible:ring-2 focus-visible:ring-info/30 disabled:opacity-60"
                    autoComplete="off"
                    disabled={busy}
                  />
                  <button
                    type="button"
                    onClick={() => setReveal((v) => !v)}
                    disabled={busy}
                    title={reveal ? t('provider.hideKey') : t('provider.showKey')}
                    aria-label={reveal ? t('provider.hideKey') : t('provider.showKey')}
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border-default bg-surface text-fg-secondary hover:bg-surface-2 hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info disabled:opacity-50"
                  >
                    {reveal ? (
                      <EyeOff className="h-4 w-4" strokeWidth={1.8} aria-hidden />
                    ) : (
                      <Eye className="h-4 w-4" strokeWidth={1.8} aria-hidden />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSaveKey()}
                    disabled={busy || draft.trim() === ''}
                    className="btn-accent inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {busy && (
                      <Loader2
                        className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
                        strokeWidth={1.8}
                      />
                    )}
                    {t('provider.saveKey')}
                  </button>
                </div>
                <p className="mt-1.5 text-right text-xs text-fg-muted">
                  {t('provider.savedToAuthJson')}
                </p>
              </div>
            )}
          </div>

          {/* Credential Migration / Scope Notices (Only shown when relevant) */}
          {(provider.credentialState?.migration !== undefined &&
            provider.credentialState.migration !== 'none') ||
          (provider.credentialState?.scope === 'space' &&
            credentialSource !== 'oauth' &&
            credentialSource !== 'external') ||
          provider.credentialState?.scope === 'shared' ||
          (provider.credentialState?.origin === 'env' &&
            !provider.credentialState.environmentAvailable) ||
          (provider.credentialState?.origin === 'file' &&
            !provider.credentialState.configured &&
            provider.credentialState.revision !== null &&
            !provider.credentialState.authentication) ||
          (provider.credentialState?.environmentAvailable &&
            provider.credentialState.origin !== 'env' &&
            !provider.credentialState.authentication) ||
          credentialSource === 'both' ? (
            <div className="space-y-2 border-t border-border-default/70 pt-3 text-xs text-fg-secondary">
              {provider.credentialState?.migration !== undefined &&
                provider.credentialState.migration !== 'none' && (
                  <p className="text-fg-primary">
                    {t(
                      provider.credentialState.migration === 'connection-changed'
                        ? 'provider.credentialConnectionChanged'
                        : provider.credentialState.migration === 'source-required'
                          ? 'provider.credentialSourceRequired'
                          : provider.credentialState.migration === 'unavailable'
                            ? 'provider.credentialUnavailable'
                            : provider.credentialState.migration === 'pending'
                              ? 'provider.credentialPending'
                              : 'provider.credentialMigration',
                    )}
                  </p>
                )}

              {provider.credentialState?.scope === 'space' &&
                credentialSource !== 'oauth' &&
                credentialSource !== 'external' && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-fg-muted">{t('provider.spaceCredential')}</p>
                    <div className="flex flex-wrap gap-2">
                      {provider.credentialState.configured && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleShare('publish')}
                          className="rounded-lg border border-border-default bg-surface px-2.5 py-1 text-xs text-fg-primary hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info disabled:opacity-50"
                        >
                          {t(
                            provider.credentialState.sharedConfigured
                              ? 'provider.replaceShared'
                              : 'provider.publishShared',
                          )}
                        </button>
                      )}
                      {provider.credentialState.sharedConfigured && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleShare('adopt')}
                          className="rounded-lg border border-border-default bg-surface px-2.5 py-1 text-xs text-fg-primary hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info disabled:opacity-50"
                        >
                          {t('provider.adoptShared')}
                        </button>
                      )}
                    </div>
                  </div>
                )}

              {provider.credentialState?.scope === 'shared' && (
                <p className="text-fg-muted">{t('provider.sharedCredential')}</p>
              )}

              {(provider.credentialState?.migration === 'pending' ||
                provider.credentialState?.migration === 'unavailable') && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleRetryCredential()}
                  className="underline hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info disabled:opacity-50"
                >
                  {t('provider.retryCredential')}
                </button>
              )}

              {provider.credentialState?.origin === 'env' &&
                !provider.credentialState.environmentAvailable && (
                  <p className="text-fg-primary">
                    {t('provider.environmentUnavailable', {
                      name: provider.credentialState.environmentName ?? provider.apiKeyEnv,
                    })}
                  </p>
                )}

              {provider.credentialState?.origin === 'file' &&
                !provider.credentialState.configured &&
                provider.credentialState.revision !== null &&
                !provider.credentialState.authentication && (
                  <p className="text-fg-primary">{t('provider.fileUnavailable')}</p>
                )}

              {provider.credentialState?.environmentAvailable &&
                provider.credentialState.origin !== 'env' &&
                !provider.credentialState.authentication && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleEnvironment()}
                    className="rounded-lg border border-border-default bg-surface px-2.5 py-1 text-xs text-fg-primary hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info disabled:opacity-50"
                  >
                    {t('provider.useEnvironment', {
                      name: provider.credentialState.environmentName ?? provider.apiKeyEnv,
                    })}
                  </button>
                )}

              {credentialSource === 'both' && (
                <p className="text-fg-muted">{t('provider.removeUsesEnvironment')}</p>
              )}
            </div>
          ) : null}

          {/* Row 2: Model Tiers (Built-in Providers — KBot-inspired calm horizontal row) */}
          {!provider.isCustom && (
            <div className="flex flex-col gap-3 border-t border-border-default/70 pt-4 md:flex-row md:items-start md:justify-between md:gap-6">
              <div className="md:w-64 md:shrink-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-fg-primary">
                    {t('provider.tierModels.title')}
                  </span>
                  {tierSaveState === 'saving' && (
                    <Loader2
                      className="h-3 w-3 animate-spin text-fg-muted motion-reduce:animate-none"
                      strokeWidth={1.8}
                      aria-hidden
                    />
                  )}
                  {tierSaveState === 'saved' && (
                    <span className="inline-flex items-center gap-1 text-xs text-fg-secondary">
                      <Check className="h-3 w-3 text-ok" strokeWidth={2} aria-hidden />
                      {t('provider.tiersSaved')}
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs leading-5 text-fg-muted">
                  {t('provider.tierModels.hint')}
                </p>
                {(fastTier.length > 0 || deepTier.length > 0) && (
                  <button
                    type="button"
                    disabled={tierSaveState === 'saving'}
                    onClick={() => void handleTierChange('', '')}
                    className="mt-1.5 text-xs text-fg-secondary underline decoration-border-strong underline-offset-2 hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info disabled:opacity-50"
                  >
                    {t('provider.tierModels.reset')}
                  </button>
                )}
              </div>
              <div className="grid flex-1 gap-3 sm:grid-cols-2">
                <div className="block">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="text-xs font-medium text-fg-secondary">
                      {t('provider.tierModels.fast')}
                    </span>
                    {!fastTier && recommendedFastModel && !singleModelOnly && (
                      <button
                        type="button"
                        disabled={tierSaveState === 'saving'}
                        onClick={() => void handleTierChange(recommendedFastModel, deepTier)}
                        className="text-[11px] font-medium text-accent-ink underline decoration-accent/50 underline-offset-2 hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info disabled:opacity-50"
                      >
                        {t('provider.tierModels.applyRecommended', {
                          model: recommendedFastModel,
                        })}
                      </button>
                    )}
                  </div>
                  <SearchableSelect
                    className="mt-1"
                    value={fastTier}
                    options={fastTierSelectOptions}
                    onChange={(next) => void handleTierChange(next, deepTier)}
                    disabled={tierSaveState === 'saving' || singleModelOnly}
                    ariaLabel={`${provider.displayName} ${t('provider.tierModels.fast')}`}
                    searchPlaceholder={t('provider.tierModels.searchModel')}
                    emptySearchLabel={t('provider.tierModels.noMatchingModels')}
                  />
                  {singleModelOnly && (
                    <p className="mt-1 text-[11px] text-fg-muted">
                      {t('provider.tierModels.singleModelHint')}
                    </p>
                  )}
                </div>
                <div className="block">
                  <span className="text-xs font-medium text-fg-secondary">
                    {t('provider.tierModels.deep')}
                  </span>
                  <SearchableSelect
                    className="mt-1"
                    value={deepTier}
                    options={deepTierSelectOptions}
                    onChange={(next) => void handleTierChange(fastTier, next)}
                    disabled={tierSaveState === 'saving' || singleModelOnly}
                    ariaLabel={`${provider.displayName} ${t('provider.tierModels.deep')}`}
                    searchPlaceholder={t('provider.tierModels.searchModel')}
                    emptySearchLabel={t('provider.tierModels.noMatchingModels')}
                  />
                </div>
              </div>
            </div>
          )}

          {/* Row 3: Footer Actions */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-default/70 pt-3">
            <div className="flex flex-wrap items-center gap-2">
              {provider.configured && (
                <button
                  type="button"
                  onClick={() => void handleTest()}
                  disabled={busy || test.kind === 'testing'}
                  className="inline-flex min-h-8 items-center justify-center gap-1.5 rounded-lg border border-border-default bg-surface px-3 text-xs font-medium text-fg-primary hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-50"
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
              )}
              {canSetDefault && (
                <button
                  type="button"
                  onClick={() => void handleSetDefault()}
                  disabled={busy}
                  className="inline-flex min-h-8 items-center justify-center gap-1.5 rounded-lg border border-border-default bg-surface px-3 text-xs font-medium text-fg-primary hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Star className="h-3.5 w-3.5 text-fg-secondary" strokeWidth={1.8} aria-hidden />
                  {t('provider.setDefault')}
                </button>
              )}
              <InlineTestStatus test={test} />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {canRemoveKey && (
                <button
                  type="button"
                  onClick={() => void handleRemoveKey()}
                  disabled={busy}
                  className="inline-flex min-h-8 items-center justify-center gap-1.5 rounded-lg border border-border-default bg-surface px-3 text-xs text-fg-secondary hover:border-danger/60 hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5 text-danger" strokeWidth={1.8} aria-hidden />
                  {t('provider.removeKey')}
                </button>
              )}
              {provider.isCustom && (
                <button
                  type="button"
                  onClick={() => void handleRemoveCustom()}
                  disabled={busy}
                  className="inline-flex min-h-8 items-center justify-center gap-1.5 rounded-lg border border-border-default bg-surface px-3 text-xs text-fg-secondary hover:border-danger/60 hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5 text-danger" strokeWidth={1.8} aria-hidden />
                  {t('common.delete')}
                </button>
              )}
            </div>
          </div>

          {err && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-danger/40 bg-surface-2 px-3 py-2 text-xs leading-5 text-fg-primary"
            >
              <AlertCircle
                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger"
                strokeWidth={1.8}
                aria-hidden
              />
              <span>{err}</span>
            </div>
          )}
        </div>
      )}
    </article>
  );
}

function credentialSourceLabel(source: CredentialSource, t: Translate): string {
  if (source === 'unknown') return t('provider.keySource.unknown');
  if (source === 'both') return t('provider.keySource.both');
  if (source === 'file') return t('provider.keySource.file');
  if (source === 'oauth') return 'OAuth';
  if (source === 'cloud') return t('provider.keySource.cloud');
  if (source === 'external') return t('provider.keySource.external');
  if (source === 'keychain') return t('provider.keySource.keychain');
  if (source === 'env') return t('provider.keySource.env');
  if (source === 'runtime') return t('provider.keySource.runtime');
  return t('provider.keySource.none');
}

function InlineTestStatus({ test }: { readonly test: TestState }): JSX.Element | null {
  const { t } = useI18n();
  if (test.kind === 'idle' || test.kind === 'testing') return null;
  if (test.kind === 'ok') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-fg-primary">
        <CheckCircle2 className="h-3.5 w-3.5 text-ok" strokeWidth={1.8} aria-hidden />
        {t('provider.connectionOk', { ms: test.latencyMs })}
      </span>
    );
  }
  return (
    <span role="alert" className="inline-flex items-center gap-1.5 text-xs text-fg-primary">
      <AlertCircle className="h-3.5 w-3.5 shrink-0 text-danger" strokeWidth={1.8} aria-hidden />
      {test.error}
    </span>
  );
}
