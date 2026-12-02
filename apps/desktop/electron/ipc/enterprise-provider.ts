// Adds, updates and removes the enterprise's provider with the same mutations as
// custom providers. The provider.* channels refuse to change it (ipc/provider.ts).

import { isDeepStrictEqual } from 'node:util';
import {
  ENTERPRISE_API_KEY_ENV,
  gatewayProvider,
  type EnterpriseGateway,
} from '../enterprise/gateway.js';
import type { EnterpriseProvider } from '../enterprise/service.js';
import { loadKodaxUserDefaults } from '../kodax/user-config.js';
import { providerConfigStore, type CustomProvider } from '../providers/config.js';
import {
  addSpaceCustomProvider,
  customProviderMutationQueue,
  removeSpaceCustomProvider,
  updateSpaceCustomProvider,
} from '../providers/custom-provider-mutations.js';
import {
  describeProviderCredential,
  getKey,
  removeProviderWithCredentials,
  setKey,
} from '../providers/provider-storage.js';
import {
  injectAllKeysToEnv,
  refreshSdkCustomProviderRegistry,
  reloadCoderConfigBestEffort,
} from './provider.js';

async function findProvider(): Promise<CustomProvider | undefined> {
  await providerConfigStore.load();
  return providerConfigStore
    .listCustom()
    .find((provider) => provider.apiKeyEnv === ENTERPRISE_API_KEY_ENV);
}

/** Adds the provider or updates what differs; returns whether anything changed. */
async function saveProvider(
  existing: CustomProvider | undefined,
  gateway: EnterpriseGateway,
  enterpriseName: string,
): Promise<{ id: string; changed: boolean }> {
  const next = gatewayProvider(gateway, enterpriseName);
  let id = existing?.id;
  let changed = true;
  if (id === undefined) {
    id = await addSpaceCustomProvider(next);
  } else if (
    isDeepStrictEqual({ ...next, id: existing?.id, createdAt: existing?.createdAt }, existing)
  ) {
    changed = false;
  } else if (!(await updateSpaceCustomProvider(id, next))) {
    throw new Error('the enterprise provider disappeared while it was updated');
  }
  if (changed) await refreshSdkCustomProviderRegistry();

  const credential = await describeProviderCredential(id);
  // Replacing an unchanged key would needlessly interrupt whatever is using it.
  if (!credential.configured || (await getKey(id)) !== gateway.apiKey) {
    await setKey(id, gateway.apiKey, credential);
    await injectAllKeysToEnv();
    changed = true;
  }
  return { id, changed };
}

/** Only for someone with no default yet, in Space or in KodaX. */
async function useAsFirstDefault(id: string): Promise<void> {
  if (providerConfigStore.getDefaultProviderId() !== null) return;
  if ((await loadKodaxUserDefaults()).provider !== undefined) return;
  await providerConfigStore.setDefault(id);
}

export const enterpriseProvider: EnterpriseProvider = {
  isConfigured: async () => {
    const provider = await findProvider();
    return provider !== undefined && (await describeProviderCredential(provider.id)).configured;
  },

  apply: (gateway, enterpriseName) =>
    customProviderMutationQueue.run(async () => {
      const existing = await findProvider();
      const { id, changed } = await saveProvider(existing, gateway, enterpriseName);
      if (!existing) await useAsFirstDefault(id);
      if (changed) await reloadCoderConfigBestEffort('enterprise.provider');
    }),

  remove: () =>
    customProviderMutationQueue.run(async () => {
      const provider = await findProvider();
      if (!provider) return;
      const credential = await describeProviderCredential(provider.id);
      await removeProviderWithCredentials(provider.id, credential, () =>
        removeSpaceCustomProvider(provider.id),
      );
      await injectAllKeysToEnv();
      await refreshSdkCustomProviderRegistry();
      await reloadCoderConfigBestEffort('enterprise.provider');
    }),
};
