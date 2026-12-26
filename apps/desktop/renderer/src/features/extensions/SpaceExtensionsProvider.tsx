import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import type { ChannelInput, ChannelOutput, InvokeChannelName } from '@kodax-space/space-ipc-schema';
import { invokeWithTimeout } from '../../lib/ipcInvokeWithTimeout.js';
import { translateMessage } from '../../i18n/I18nProvider.js';
import { SkillStatusProvider } from './SkillStatusProvider.js';
import {
  createExtensionCatalog,
  type ExtensionCatalog,
  type ExtensionCatalogApi,
  type ExtensionInstallParams,
} from './extensionCatalog.js';
import {
  createHomePrefsStore,
  EMPTY_HOME_PREFS,
  type HomePrefsApi,
  type HomePrefsStore,
} from './extensionHomePrefs.js';

const ExtensionCatalogContext = createContext<ExtensionCatalog | null>(null);
const HomePrefsContext = createContext<HomePrefsStore | null>(null);

export async function invokeExtensionHost<C extends InvokeChannelName>(
  channel: C,
  input: ChannelInput<C>,
): Promise<ChannelOutput<C>> {
  const bridge = window.kodaxSpace;
  if (!bridge) throw new Error(translateMessage('extensions.desktopRequired'));
  // Native picking and remote write verification own their main-process deadlines.
  // A renderer timeout must not offer a retry while a reviewed write is still submitting.
  const result =
    channel === 'space.extensions.install' ||
    channel === 'space.extensions.inspect' ||
    channel === 'partner.connectors.proposals.apply'
      ? await bridge.invoke(channel, input)
      : await invokeWithTimeout(bridge, channel, input);
  if (!result.ok) throw new Error(result.error.message);
  return result.data;
}

function desktopApi(): ExtensionCatalogApi {
  return {
    list: async () => (await invokeExtensionHost('space.extensions.list', {})).extensions,
    listUiCatalog: async () =>
      (await invokeExtensionHost('space.extensions.uiCatalog', {})).entries,
    install: (params?: ExtensionInstallParams) =>
      invokeExtensionHost('space.extensions.install', params ?? {}),
    setEnabled: async (extensionId, enabled, installationId) =>
      (
        await invokeExtensionHost('space.extensions.setEnabled', {
          extensionId,
          enabled,
          ...(installationId ? { installationId } : {}),
        })
      ).extension,
    uninstall: async (extensionId, installationId) => {
      await invokeExtensionHost('space.extensions.uninstall', {
        extensionId,
        ...(installationId ? { installationId } : {}),
      });
    },
    subscribe: (listener) =>
      window.kodaxSpace?.on('space.extensions.changed', ({ extensions }) => listener(extensions)) ??
      (() => undefined),
  };
}

function desktopHomePrefsApi(): HomePrefsApi {
  return {
    get: async () => {
      const bridge = window.kodaxSpace;
      if (!bridge) return EMPTY_HOME_PREFS;
      const result = await invokeWithTimeout(bridge, 'extension.homePrefs.get', {});
      if (!result.ok) {
        if (
          String(result.error.code) === 'ERR_TEST_UNAVAILABLE' ||
          result.error.code === 'UNKNOWN_CHANNEL'
        ) {
          return EMPTY_HOME_PREFS;
        }
        throw new Error(result.error.message);
      }
      return result.data.prefs;
    },
    set: (surface, expectedRevision, selectedHomeLayout) =>
      invokeExtensionHost('extension.homePrefs.set', {
        surface,
        expectedRevision,
        selectedHomeLayout,
      }),
    update: (surface, expectedRevision, patch) =>
      invokeExtensionHost('extension.homePrefs.update', {
        surface,
        expectedRevision,
        ...(patch.selectedHomeLayout !== undefined
          ? { selectedHomeLayout: patch.selectedHomeLayout }
          : {}),
        ...(patch.minimalMode !== undefined ? { minimalMode: patch.minimalMode } : {}),
        ...(patch.hiddenEntries !== undefined ? { hiddenEntries: [...patch.hiddenEntries] } : {}),
        ...(patch.sectionOrder !== undefined ? { sectionOrder: patch.sectionOrder } : {}),
        ...(patch.itemOrder !== undefined ? { itemOrder: patch.itemOrder } : {}),
      }),
    setMinimalMode: (surface, expectedRevision, minimalMode) =>
      invokeExtensionHost('extension.homePrefs.setMinimalMode', {
        surface,
        expectedRevision,
        minimalMode,
      }),
    resetDefault: (surface, expectedRevision) =>
      invokeExtensionHost('extension.homePrefs.resetDefault', {
        surface,
        expectedRevision,
      }),
    subscribe: (listener) =>
      window.kodaxSpace?.on('extension.homePrefs.changed', (payload) => listener(payload)) ??
      (() => undefined),
  };
}

function checkSkills(scope: ChannelInput<'space.extensions.skillStatus'>) {
  return invokeExtensionHost('space.extensions.skillStatus', scope);
}

function CatalogRoot({ children }: { readonly children: ReactNode }): JSX.Element {
  const [catalog] = useState(() => createExtensionCatalog(desktopApi()));
  const [homePrefs] = useState(() => createHomePrefsStore(desktopHomePrefsApi()));
  const snapshot = useSyncExternalStore(catalog.subscribe, catalog.getSnapshot, catalog.getSnapshot);
  const homePrefsSnapshot = useSyncExternalStore(
    homePrefs.subscribe,
    homePrefs.getSnapshot,
    homePrefs.getSnapshot,
  );
  useEffect(() => catalog.connect(), [catalog]);
  useEffect(() => homePrefs.connect(), [homePrefs]);
  return (
    <ExtensionCatalogContext.Provider value={catalog}>
      <HomePrefsContext.Provider value={homePrefs}>
        <SkillStatusProvider
          snapshot={snapshot}
          homePrefsSnapshot={homePrefsSnapshot}
          check={checkSkills}
        >
          {children}
        </SkillStatusProvider>
      </HomePrefsContext.Provider>
    </ExtensionCatalogContext.Provider>
  );
}

/** Settings can also open outside Shell; nested providers reuse its live catalog. */
export function SpaceExtensionsProvider({
  children,
}: {
  readonly children: ReactNode;
}): JSX.Element {
  const existing = useContext(ExtensionCatalogContext);
  return existing ? <>{children}</> : <CatalogRoot>{children}</CatalogRoot>;
}

export function useSpaceExtensions() {
  const catalog = useContext(ExtensionCatalogContext);
  const homePrefs = useContext(HomePrefsContext);
  if (!catalog || !homePrefs) throw new Error('SpaceExtensionsProvider is required');
  const snapshot = useSyncExternalStore(
    catalog.subscribe,
    catalog.getSnapshot,
    catalog.getSnapshot,
  );
  const homePrefsSnapshot = useSyncExternalStore(
    homePrefs.subscribe,
    homePrefs.getSnapshot,
    homePrefs.getSnapshot,
  );
  return { catalog, snapshot, homePrefs, homePrefsSnapshot };
}

/** Optional hook for shared Shell components (e.g. BottomBar, CommandPalette) that may mount without a provider in isolated tests. */
export function useOptionalSpaceExtensions(): ReturnType<typeof useSpaceExtensions> | null {
  const catalog = useContext(ExtensionCatalogContext);
  const homePrefs = useContext(HomePrefsContext);
  const snapshot = useSyncExternalStore(
    catalog ? catalog.subscribe : () => () => undefined,
    catalog ? catalog.getSnapshot : () => null,
    catalog ? catalog.getSnapshot : () => null,
  );
  const homePrefsSnapshot = useSyncExternalStore(
    homePrefs ? homePrefs.subscribe : () => () => undefined,
    homePrefs ? homePrefs.getSnapshot : () => null,
    homePrefs ? homePrefs.getSnapshot : () => null,
  );
  if (!catalog || !snapshot || !homePrefs || !homePrefsSnapshot) return null;
  return { catalog, snapshot, homePrefs, homePrefsSnapshot };
}

export function readExtensionView(
  extensionId: string,
): Promise<ChannelOutput<'space.extensions.view'>> {
  return invokeExtensionHost('space.extensions.view', { extensionId });
}
