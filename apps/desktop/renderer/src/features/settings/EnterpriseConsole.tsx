import { useCallback, useEffect, useRef, useState } from 'react';
import { LogOut } from 'lucide-react';
import type { EnterpriseStateT } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { ErrorNote } from './EnterpriseSettings.js';
import type { EnterpriseController } from './useEnterprise.js';

const BUTTON =
  'inline-flex items-center gap-1.5 rounded-lg border border-border-default px-3 py-1.5 text-sm text-fg-secondary hover:bg-hover-bg hover:text-fg-primary disabled:opacity-40';
/** Asking for a session again sooner than this means signing in is not working. */
const RENEW_AFTER_MS = 10_000;
/** Chromium's ERR_ABORTED: a newer navigation replaced this one. */
const LOAD_ABORTED = -3;

interface ConsoleTarget {
  readonly url: string;
  readonly partition: string;
}

/** In the settings header: who is signed in, and signing out. */
export function EnterpriseAccount({
  user,
  enterprise,
}: {
  readonly user: NonNullable<EnterpriseStateT['user']>;
  readonly enterprise: EnterpriseController;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <div className="flex min-w-0 items-center gap-3" data-testid="enterprise-account">
      <div className="min-w-0 text-right">
        <div className="truncate text-sm font-medium text-fg-primary">{user.name}</div>
        <div
          className="max-w-56 truncate text-xs text-fg-muted"
          title={user.department ?? undefined}
        >
          {user.department ?? t('enterprise.noDepartment')}
        </div>
      </div>
      {enterprise.state?.providerConfigured === false && (
        <button
          type="button"
          className={BUTTON}
          title={t('enterprise.modelsMissing')}
          disabled={enterprise.busy}
          onClick={() =>
            void enterprise.act((bridge) => bridge.invoke('enterprise.getState', { refresh: true }))
          }
        >
          {t('enterprise.configureModels')}
        </button>
      )}
      <button
        type="button"
        className={BUTTON}
        disabled={enterprise.busy}
        onClick={() => void enterprise.act((bridge) => bridge.invoke('enterprise.logout', {}))}
      >
        <LogOut size={14} aria-hidden />
        {t('enterprise.signOut')}
      </button>
    </div>
  );
}

/** The enterprise server's own employee console, already signed in. */
export function EnterpriseConsole({
  enterprise,
}: {
  readonly enterprise: EnterpriseController;
}): JSX.Element {
  const { t } = useI18n();
  const { act, error } = enterprise;
  const [target, setTarget] = useState<ConsoleTarget | null>(null);
  const [failed, setFailed] = useState(false);
  const openedAt = useRef(0);

  const open = useCallback(async (): Promise<void> => {
    openedAt.current = Date.now();
    setFailed(false);
    const ok = await act(async (bridge) => {
      const result = await bridge.invoke('enterprise.openConsole', {});
      setTarget(result.ok ? result.data.console : null);
      return result;
    });
    if (!ok) setFailed(true);
  }, [act]);

  /** The console went to its own sign-in page: its session ended, so get a new one. */
  const onSignedOut = useCallback((): void => {
    setTarget(null);
    if (Date.now() - openedAt.current < RENEW_AFTER_MS) setFailed(true);
    else void open();
  }, [open]);

  const onFailed = useCallback((): void => {
    setTarget(null);
    setFailed(true);
  }, []);

  useEffect(() => void open(), [open]);

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="enterprise-console">
      {error && (
        <div className="px-6 pt-4">
          <ErrorNote error={error} />
        </div>
      )}
      {target ? (
        <ConsoleView target={target} onSignedOut={onSignedOut} onFailed={onFailed} />
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 text-sm text-fg-muted">
          {t(failed ? 'enterprise.consoleFailed' : 'common.loading')}
          {failed && (
            <button type="button" className={BUTTON} onClick={() => void open()}>
              {t('enterprise.retry')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function ConsoleView({
  target,
  onSignedOut,
  onFailed,
}: {
  readonly target: ConsoleTarget;
  readonly onSignedOut: () => void;
  readonly onFailed: () => void;
}): JSX.Element {
  const host = useRef<HTMLDivElement>(null);

  // Built by hand: partition must be set before the element is attached.
  useEffect(() => {
    const parent = host.current;
    if (!parent) return;
    const view = document.createElement('webview');
    view.setAttribute('partition', target.partition);
    view.setAttribute('allowpopups', ''); // The main process opens them in the browser.
    view.setAttribute('src', target.url);
    view.style.cssText = 'display:flex;width:100%;height:100%';

    const loginPath = new URL('login', target.url).pathname;
    const onNavigate = (event: Event): void => {
      const { url } = event as Event & { readonly url: string };
      if (new URL(url).pathname === loginPath) onSignedOut();
    };
    const onLoadFailed = (event: Event): void => {
      const failure = event as Event & {
        readonly errorCode: number;
        readonly isMainFrame: boolean;
      };
      if (failure.isMainFrame && failure.errorCode !== LOAD_ABORTED) onFailed();
    };
    view.addEventListener('did-navigate', onNavigate);
    view.addEventListener('did-navigate-in-page', onNavigate);
    view.addEventListener('did-fail-load', onLoadFailed);
    view.addEventListener('render-process-gone', onFailed);
    parent.append(view);
    return () => view.remove();
  }, [target, onSignedOut, onFailed]);

  return <div ref={host} className="min-h-0 flex-1" />;
}
