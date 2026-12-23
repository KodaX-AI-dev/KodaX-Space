import { useCallback, useEffect, useState } from 'react';
import { isExtensionActive } from './extensionViewPolicy.js';
import type { PartnerExpertMenuItem } from './partnerExpertMenu.js';
import { invokeExtensionHost, useSpaceExtensions } from './SpaceExtensionsProvider.js';

/** Every expert on offer, from all enabled libraries, with the ones the user wrote. */
export function usePartnerExpertCatalog(): {
  readonly experts: readonly PartnerExpertMenuItem[];
  readonly loading: boolean;
  readonly error: string | null;
  /** Reads again, after an expert was saved or deleted. */
  readonly refresh: () => void;
} {
  const { snapshot } = useSpaceExtensions();
  const [state, setState] = useState<{
    experts: readonly PartnerExpertMenuItem[];
    loading: boolean;
    error: string | null;
  }>({ experts: [], loading: true, error: null });
  const [turn, setTurn] = useState(0);
  const { extensions, loading, error } = snapshot;
  useEffect(() => {
    if (loading) return;
    let current = true;
    const libraries = extensions.filter((entry) => isExtensionActive(entry) && entry.expertCount);
    void Promise.all(
      libraries.map(async ({ id, name }) => {
        const { experts } = await invokeExtensionHost('space.extensions.catalog', {
          extensionId: id,
        });
        return experts
          .filter((expert) => !expert.retired)
          .map((expert) => ({ extensionId: id, extensionName: name, expert }));
      }),
    ).then(
      (groups) => current && setState({ experts: groups.flat(), loading: false, error }),
      (reason: unknown) => {
        const message = reason instanceof Error ? reason.message : String(reason);
        if (current) setState({ experts: [], loading: false, error: message });
      },
    );
    return () => {
      current = false;
    };
  }, [extensions, loading, error, turn]);
  return { ...state, refresh: useCallback(() => setTurn((value) => value + 1), []) };
}
