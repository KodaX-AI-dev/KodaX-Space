import { useEffect, useState } from 'react';
import type { ProviderInfo } from '@kodax-space/space-ipc-schema';
import { useAppStore } from '../store/appStore.js';
import { resolveActiveModel } from './resolveActiveModel.js';

export interface ActiveModelRoute {
  readonly providerId: string | null;
  readonly provider: ProviderInfo | undefined;
  /** The open session's runtime model, else the next-session preview; null when unknown. */
  readonly model: string | null;
}

/**
 * The provider/model the composer sends to. For an open session its runtime model is
 * authoritative (unset → the SDK uses the provider default); otherwise the pending/default
 * preview applies.
 */
export function useActiveModelRoute(): ActiveModelRoute {
  const session = useAppStore((s) => s.sessions.find((x) => x.sessionId === s.currentSessionId));
  const providers = useAppStore((s) => s.providers);
  const defaultProviderId = useAppStore((s) => s.defaultProviderId);
  const kodaxDefaults = useAppStore((s) => s.kodaxDefaults);
  const pendingProviderId = useAppStore((s) => s.pendingProviderId);
  const pendingModel = useAppStore((s) => s.pendingModel);
  const providerId =
    session?.provider ?? pendingProviderId ?? defaultProviderId ?? kodaxDefaults?.provider ?? null;
  const provider = providerId ? providers.find((p) => p.id === providerId) : undefined;
  if (session)
    return { providerId, provider, model: session.model ?? provider?.defaultModel ?? null };
  const preferred = resolveActiveModel({
    activeProviderId: providerId,
    activeProviderModels: provider?.models,
    activeProviderDefaultModel: provider?.defaultModel,
    pendingModel,
    kodaxDefaultsProvider: kodaxDefaults?.provider,
    kodaxDefaultsModel: kodaxDefaults?.model,
  });
  return { providerId, provider, model: preferred !== '—' ? preferred : null };
}

/** Whether the active model refuses image input — main applies the same check at send time. */
export function useActiveModelRejectsImages(enabled: boolean): boolean {
  const { providerId, model } = useActiveModelRoute();
  const [rejects, setRejects] = useState(false);
  useEffect(() => {
    setRejects(false);
    if (!enabled || !providerId || !model || !window.kodaxSpace) return;
    let cancelled = false;
    void window.kodaxSpace
      .invoke('provider.modelContextWindow', { providerId, model })
      .then((r) => {
        if (!cancelled && r.ok) setRejects(r.data.multimodalSupport === 'none');
      })
      .catch(() => {
        // Hint only: the send-time check still refuses images the model cannot read.
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, providerId, model]);
  return rejects;
}
