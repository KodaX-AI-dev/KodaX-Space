import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import type {
  EnterpriseErrorT,
  EnterpriseLoginMethodT,
  EnterpriseStateT,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import type { MessageKey } from '../../i18n/messages.js';
import { requestConfirm } from '../../store/confirmStore.js';
import type { EnterpriseController } from './useEnterprise.js';

const PASSWORD = 'password';
const PRIMARY = 'btn-accent w-full rounded-lg px-4 py-2.5 text-sm disabled:opacity-40';
const SECONDARY =
  'rounded-lg border border-border-default px-3 py-2 text-sm text-fg-secondary hover:bg-hover-bg hover:text-fg-primary disabled:opacity-40';

/** Space's own error codes; the server's errors come with their own message. */
const ERROR_KEYS: Readonly<Record<string, MessageKey>> = {
  NETWORK: 'enterprise.error.network',
  BAD_RESPONSE: 'enterprise.error.response',
  STORAGE: 'enterprise.error.storage',
  ALREADY_JOINED: 'enterprise.error.alreadyJoined',
  NOT_JOINED: 'enterprise.error.notJoined',
  SIGNED_OUT: 'enterprise.error.signedOut',
  GATEWAY: 'enterprise.error.gateway',
  PROVIDER: 'enterprise.error.provider',
};

/** Joining and signing in; once signed in, EnterpriseConsole takes over. */
export function EnterpriseSettings({
  enterprise,
}: {
  readonly enterprise: EnterpriseController;
}): JSX.Element {
  const { t } = useI18n();
  const { state, error } = enterprise;
  return (
    <div data-testid="enterprise-settings">
      {/* The settings page sets its direct child's width; the forms are narrower. */}
      <div className="max-w-md space-y-5 py-6">
        {error && <ErrorNote error={error} />}
        {state ? (
          <EnterpriseContent state={state} enterprise={enterprise} />
        ) : (
          !error && <p className="text-sm text-fg-muted">{t('common.loading')}</p>
        )}
      </div>
    </div>
  );
}

function EnterpriseContent({
  state,
  enterprise,
}: {
  readonly state: EnterpriseStateT;
  readonly enterprise: EnterpriseController;
}): JSX.Element {
  if (state.enterpriseName === null) {
    return <JoinForm serverHost={state.serverHost} enterprise={enterprise} />;
  }
  return (
    <>
      <LoginPanel state={state} enterprise={enterprise} />
      <LeaveButton name={state.enterpriseName} enterprise={enterprise} />
    </>
  );
}

function JoinForm({
  serverHost,
  enterprise,
}: {
  readonly serverHost: string;
  readonly enterprise: EnterpriseController;
}): JSX.Element {
  const { t } = useI18n();
  const [code, setCode] = useState('');

  function submit(event: FormEvent): void {
    event.preventDefault();
    void enterprise.act((bridge) => bridge.invoke('enterprise.join', { code }));
  }

  return (
    <form className="space-y-4" onSubmit={submit}>
      <Field
        label={t('enterprise.code')}
        value={code}
        onChange={(value) => setCode(value.replace(/\s/g, '').toUpperCase())}
        maxLength={32}
        pattern="[A-Z0-9]{16}"
        title={t('enterprise.codeFormat')}
      />
      <p className="text-xs leading-5 text-fg-muted">
        {t('enterprise.joinHint', { host: serverHost })}
      </p>
      <button type="submit" className={PRIMARY} disabled={enterprise.busy}>
        {t(enterprise.busy ? 'enterprise.joining' : 'enterprise.join')}
      </button>
    </form>
  );
}

/** The same choices as the server's own sign-in page: its methods, then phone and password. */
function LoginPanel({
  state,
  enterprise,
}: {
  readonly state: EnterpriseStateT;
  readonly enterprise: EnterpriseController;
}): JSX.Element {
  const { t } = useI18n();
  const [methods, setMethods] = useState<readonly EnterpriseLoginMethodT[] | null>(null);
  const [error, setError] = useState<EnterpriseErrorT | null>(null);
  const [picked, setPicked] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    if (!window.kodaxSpace) return;
    setError(null);
    try {
      const result = await window.kodaxSpace.invoke('enterprise.loginMethods', {});
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setError(result.data.error);
      if (!result.data.error) setMethods(result.data.methods);
    } catch (caught) {
      setError({ code: 'IPC', message: String(caught) });
    }
  }, []);
  useEffect(() => void load(), [load]);

  if (error) {
    return (
      <>
        <ErrorNote error={error} />
        <button type="button" className={SECONDARY} onClick={() => void load()}>
          {t('enterprise.retry')}
        </button>
      </>
    );
  }
  if (!methods) return <p className="text-sm text-fg-muted">{t('common.loading')}</p>;

  const passwordMethod: EnterpriseLoginMethodT = {
    code: PASSWORD,
    label: t('enterprise.passwordLogin'),
    kind: 'form',
    accountLabel: t('enterprise.phone'),
  };
  const choices = [...methods, passwordMethod];
  const current = choices.find((method) => method.code === picked) ?? choices[0];

  return (
    <>
      <Heading title={t('enterprise.loginTitle', { name: state.enterpriseName ?? '' })}>
        {t('enterprise.loginHint', { host: state.serverHost })}
      </Heading>
      {choices.length > 1 && (
        <div
          className="flex gap-1 rounded-lg bg-surface-2 p-1"
          role="group"
          aria-label={t('enterprise.loginMethods')}
        >
          {choices.map((method) => (
            <button
              key={method.code}
              type="button"
              aria-pressed={method.code === current.code}
              disabled={enterprise.busy || state.awaitingBrowser}
              onClick={() => setPicked(method.code)}
              className={`flex-1 rounded-md px-3 py-1.5 text-sm disabled:opacity-60 ${
                method.code === current.code
                  ? 'bg-surface text-fg-primary'
                  : 'text-fg-muted hover:text-fg-primary'
              }`}
            >
              {method.label}
            </button>
          ))}
        </div>
      )}
      {state.awaitingBrowser ? (
        <BrowserWait enterprise={enterprise} />
      ) : current.kind === 'redirect' ? (
        <button
          type="button"
          className={PRIMARY}
          disabled={enterprise.busy}
          onClick={() =>
            void enterprise.act((bridge) =>
              bridge.invoke('enterprise.loginStart', { method: current.code }),
            )
          }
        >
          {t('enterprise.openMethod', { method: current.label })}
        </button>
      ) : (
        <CredentialForm key={current.code} method={current} enterprise={enterprise} />
      )}
    </>
  );
}

function BrowserWait({ enterprise }: { readonly enterprise: EnterpriseController }): JSX.Element {
  const { t } = useI18n();
  return (
    <div className="flex items-center gap-3">
      <Loader2 className="h-4 w-4 animate-spin text-fg-muted" aria-hidden />
      <span role="status" className="flex-1 text-sm text-fg-secondary">
        {t('enterprise.awaitingBrowser')}
      </span>
      <button
        type="button"
        className={SECONDARY}
        onClick={() => void enterprise.act((bridge) => bridge.invoke('enterprise.loginCancel', {}))}
      >
        {t('common.cancel')}
      </button>
    </div>
  );
}

function CredentialForm({
  method,
  enterprise,
}: {
  readonly method: EnterpriseLoginMethodT;
  readonly enterprise: EnterpriseController;
}): JSX.Element {
  const { t } = useI18n();
  const [account, setAccount] = useState('');
  const [password, setPassword] = useState('');

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    const input = { method: method.code, account: account.trim(), password };
    const done = await enterprise.act((bridge) => bridge.invoke('enterprise.login', input));
    if (!done) setPassword('');
  }

  return (
    <form className="space-y-4" onSubmit={(event) => void submit(event)}>
      <Field
        label={method.accountLabel ?? method.label}
        value={account}
        onChange={setAccount}
        maxLength={200}
        autoComplete="username"
      />
      <Field
        label={t('enterprise.password')}
        value={password}
        onChange={setPassword}
        maxLength={128}
        type="password"
        autoComplete="current-password"
      />
      <button type="submit" className={PRIMARY} disabled={enterprise.busy}>
        {t(enterprise.busy ? 'enterprise.signingIn' : 'enterprise.signIn')}
      </button>
    </form>
  );
}

function LeaveButton({
  name,
  enterprise,
}: {
  readonly name: string;
  readonly enterprise: EnterpriseController;
}): JSX.Element {
  const { t } = useI18n();

  async function leave(): Promise<void> {
    const confirmed = await requestConfirm({
      title: t('enterprise.leaveTitle', { name }),
      message: t('enterprise.leaveHint'),
      confirmLabel: t('enterprise.leave'),
      danger: true,
    });
    if (confirmed) await enterprise.act((bridge) => bridge.invoke('enterprise.leave', {}));
  }

  return (
    <div className="border-t border-border-default pt-4">
      <button
        type="button"
        className="text-sm text-fg-muted hover:text-danger disabled:opacity-40"
        disabled={enterprise.busy}
        onClick={() => void leave()}
      >
        {t('enterprise.leave')}
      </button>
    </div>
  );
}

function Heading({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}): JSX.Element {
  return (
    <div>
      <h2 className="text-base font-semibold text-fg-primary">{title}</h2>
      <p className="mt-1 text-sm leading-6 text-fg-muted">{children}</p>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  type = 'text',
  maxLength,
  autoComplete = 'off',
  pattern,
  title,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly type?: 'text' | 'password';
  readonly maxLength: number;
  readonly autoComplete?: string;
  readonly pattern?: string;
  readonly title?: string;
}): JSX.Element {
  return (
    <label className="block text-sm text-fg-secondary">
      {label}
      <input
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        maxLength={maxLength}
        pattern={pattern}
        title={title}
        autoComplete={autoComplete}
        required
        className="mt-1 w-full rounded-lg border border-border-default bg-surface px-3 py-2 text-fg-primary"
      />
    </label>
  );
}

export function ErrorNote({ error }: { readonly error: EnterpriseErrorT }): JSX.Element {
  const { t } = useI18n();
  const key = ERROR_KEYS[error.code];
  return (
    <div
      role="alert"
      className="rounded-lg border border-danger/40 bg-danger/12 px-3 py-2 text-sm text-danger"
    >
      {key ? t(key) : error.message || error.code}
    </div>
  );
}
