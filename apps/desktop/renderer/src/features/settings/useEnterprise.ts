import { useCallback, useEffect, useState } from 'react';
import type {
  EnterpriseErrorT,
  EnterpriseResultT,
  EnterpriseStateT,
  IpcResult,
} from '@kodax-space/space-ipc-schema';
import { useAppStore } from '../../store/appStore.js';

const BROWSER_POLL_MS = 2_000;

type SpaceBridge = NonNullable<Window['kodaxSpace']>;
type EnterpriseCall = (bridge: SpaceBridge) => Promise<IpcResult<EnterpriseResultT>>;

/** Signing in and out changes the providers the model picker and settings show. */
async function reloadProviders(bridge: SpaceBridge): Promise<void> {
  const result = await bridge.invoke('provider.list', undefined);
  if (!result.ok) throw new Error(result.error.message);
  const { providers, defaultProviderId, keychainBackend } = result.data;
  useAppStore.getState().setProviders(providers, defaultProviderId, keychainBackend);
}

export interface EnterpriseController {
  readonly state: EnterpriseStateT | null;
  readonly error: EnterpriseErrorT | null;
  readonly busy: boolean;
  /** Runs a user action; resolves true when it succeeded. */
  readonly act: (call: EnterpriseCall) => Promise<boolean>;
}

/** The joined enterprise, for the settings navigation and the enterprise page. */
export function useEnterprise(): EnterpriseController {
  const [state, setState] = useState<EnterpriseStateT | null>(null);
  const [error, setError] = useState<EnterpriseErrorT | null>(null);
  const [busy, setBusy] = useState(false);

  const apply = useCallback(async (call: EnterpriseCall): Promise<EnterpriseErrorT | null> => {
    if (!window.kodaxSpace) return { code: 'IPC', message: 'Space bridge is unavailable.' };
    try {
      const result = await call(window.kodaxSpace);
      if (!result.ok) return { code: result.error.code, message: result.error.message };
      setState(result.data.state);
      if (!result.data.state.awaitingBrowser) await reloadProviders(window.kodaxSpace);
      return result.data.error;
    } catch (caught) {
      return { code: 'IPC', message: String(caught) };
    }
  }, []);

  const act = useCallback(
    async (call: EnterpriseCall): Promise<boolean> => {
      setBusy(true);
      setError(null);
      const failure = await apply(call);
      setError(failure);
      setBusy(false);
      return failure === null;
    },
    [apply],
  );

  useEffect(() => {
    // What is saved first, so the name shows at once; then ask the server.
    void (async () => {
      const saved = await apply((bridge) =>
        bridge.invoke('enterprise.getState', { refresh: false }),
      );
      const failure =
        saved ?? (await apply((bridge) => bridge.invoke('enterprise.getState', { refresh: true })));
      if (failure) setError(failure);
    })();
  }, [apply]);

  const awaitingBrowser = state?.awaitingBrowser === true;
  useEffect(() => {
    if (!awaitingBrowser) return;
    let stopped = false;
    let timer = window.setTimeout(poll, BROWSER_POLL_MS);
    async function poll(): Promise<void> {
      const failure = await apply((bridge) => bridge.invoke('enterprise.loginPoll', {}));
      if (failure) setError(failure);
      if (!stopped) timer = window.setTimeout(poll, BROWSER_POLL_MS);
    }
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [apply, awaitingBrowser]);

  return { state, error, busy, act };
}
