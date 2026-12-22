import type {
  ProviderInfo,
  WikiProjectMountT,
  WikiTemplateIdT,
} from '@kodax-space/space-ipc-schema';
import type { MessageKey } from '../../i18n/messages.js';

export interface WikiTemplateOption {
  readonly id: WikiTemplateIdT;
  readonly labelKey: MessageKey;
  readonly descKey: MessageKey;
}

export const WIKI_TEMPLATE_OPTIONS: readonly WikiTemplateOption[] = [
  { id: 'general', labelKey: 'wiki.template.general', descKey: 'wiki.template.generalDesc' },
  { id: 'project', labelKey: 'wiki.template.project', descKey: 'wiki.template.projectDesc' },
  { id: 'research', labelKey: 'wiki.template.research', descKey: 'wiki.template.researchDesc' },
  { id: 'dossier', labelKey: 'wiki.template.dossier', descKey: 'wiki.template.dossierDesc' },
];

export interface WikiProviderOption {
  readonly id: string;
  readonly label: string;
  readonly configured: boolean;
}

export function toggleProjectMount(
  mounts: readonly WikiProjectMountT[],
  wikiId: string,
): WikiProjectMountT[] {
  if (mounts.some((mount) => mount.wikiId === wikiId)) {
    return mounts.filter((mount) => mount.wikiId !== wikiId);
  }
  return [...mounts, { wikiId, readOnly: false }];
}

export function setProjectMountReadOnly(
  mounts: readonly WikiProjectMountT[],
  wikiId: string,
  readOnly: boolean,
): WikiProjectMountT[] {
  return mounts.map((mount) => (mount.wikiId === wikiId ? { ...mount, readOnly } : mount));
}

export function buildProviderOptions(
  providers: readonly ProviderInfo[],
  savedProviderIds?: readonly string[],
): WikiProviderOption[] {
  const seen = new Set<string>();
  const options: WikiProviderOption[] = [];

  for (const provider of providers) {
    if (seen.has(provider.id)) continue;
    seen.add(provider.id);
    options.push({
      id: provider.id,
      label: provider.displayName || provider.id,
      configured: provider.configured,
    });
  }

  for (const savedId of savedProviderIds ?? []) {
    const trimmed = savedId.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    options.push({
      id: trimmed,
      label: trimmed,
      configured: false,
    });
  }

  return options;
}

export function resolveAllowedProvidersPatch(
  restricted: boolean,
  selectedIds: readonly string[],
): string[] | null {
  if (!restricted) return null;
  const deduped = [
    ...new Set(selectedIds.map((id) => id.trim()).filter((id) => id.length > 0)),
  ];
  return deduped.length > 0 ? deduped : null;
}

export function formatAllowedProvidersLabel(
  allowedProviders: readonly string[] | undefined,
  providers: readonly ProviderInfo[],
  unrestrictedLabel: string,
): string {
  if (!allowedProviders || allowedProviders.length === 0) return unrestrictedLabel;
  const nameById = new Map(
    providers.map((provider) => [provider.id, provider.displayName || provider.id]),
  );
  return allowedProviders.map((id) => nameById.get(id) ?? id).join(', ');
}
