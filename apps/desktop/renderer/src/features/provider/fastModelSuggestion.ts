import type { ProviderInfo } from '@kodax-space/space-ipc-schema';

// Priority 1: explicit fast/lightweight tier model markers.
const PRIMARY_FAST_RE = /(?:^|[-_./])(?:flash|haiku|mini|lite|spark|nano|fast)(?:$|[-_./\d])/i;
// Priority 2: high-throughput / turbo variants when no dedicated fast model exists.
const SECONDARY_FAST_RE = /(?:^|[-_./])(?:turbo|highspeed|ultraspeed)(?:$|[-_./\d])/i;
// Heavy/flagship suffixes that should not be picked over lighter variants unless explicitly highspeed/ultraspeed.
const HEAVY_RE = /(?:^|[-_./])(?:opus|max|pro)(?:$|[-_./\d])/i;

/**
 * Dynamically suggests a recommended fast-tier model from a provider's SDK-declared
 * `models[]` list without maintaining any hardcoded model table.
 *
 * Prefers a candidate distinct from `defaultModel` when multiple fast candidates exist,
 * while still returning the matching fast model when the provider's own default is already
 * a fast model (e.g. `deepseek-flash`).
 */
export function suggestFastModel(
  models: readonly string[] | undefined,
  defaultModel?: string,
): string | undefined {
  if (!models || models.length === 0) return undefined;
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const raw of models) {
    const id = raw.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    unique.push(id);
  }
  if (unique.length === 0) return undefined;

  const primary = unique.filter((id) => PRIMARY_FAST_RE.test(id) && !HEAVY_RE.test(id));
  if (primary.length > 0) {
    return primary.find((id) => id !== defaultModel) ?? primary[0];
  }

  const secondary = unique.filter((id) => SECONDARY_FAST_RE.test(id));
  if (secondary.length > 0) {
    return secondary.find((id) => id !== defaultModel) ?? secondary[0];
  }

  return undefined;
}

/**
 * Option A explicit fast-model resolution: returns only the user's configured
 * `fastModel` for the provider (never silently switches models without opt-in).
 */
export function resolveConfiguredFastModel(
  provider: Pick<ProviderInfo, 'fastModel'> | undefined,
): string | null {
  const value = provider?.fastModel?.trim();
  return value && value.length > 0 ? value : null;
}

export function resolveConfiguredTierModel(
  provider: Pick<ProviderInfo, 'fastModel' | 'deepModel'> | undefined,
  tier: 'default' | 'fast' | 'deep' | undefined,
): string | null {
  if (tier === 'fast') return resolveConfiguredFastModel(provider);
  if (tier === 'deep') {
    const value = provider?.deepModel?.trim();
    return value && value.length > 0 ? value : null;
  }
  return null;
}
