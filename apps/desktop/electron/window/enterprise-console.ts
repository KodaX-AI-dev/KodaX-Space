// The enterprise server's own console, shown in Settings inside a <webview>
// (F154). It runs in a separate in-memory session with no preload, and may only
// show pages of that server. Signing in happens in the main process: the
// device token never reaches the page, only the cookie the server sets.

import { session, type Session, type WebContents } from 'electron';

/** No "persist:" prefix, so cookies and storage are never written to disk. */
export const ENTERPRISE_CONSOLE_PARTITION = 'enterprise-console';

let configured: Session | null = null;

export function enterpriseConsoleSession(): Session {
  if (configured) return configured;
  const target = session.fromPartition(ENTERPRISE_CONSOLE_PARTITION);
  // Only the copy buttons need a permission; Electron otherwise grants them all.
  target.setPermissionRequestHandler((_contents, permission, callback) =>
    callback(permission === 'clipboard-sanitized-write'),
  );
  target.setPermissionCheckHandler(
    (_contents, permission) => permission === 'clipboard-sanitized-write',
  );
  configured = target;
  return target;
}

/** server has no trailing slash and may include a path prefix. */
export function isConsoleUrl(value: string, server: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  const base = new URL(`${server}/`);
  return (
    url.origin === base.origin &&
    url.username === '' &&
    url.password === '' &&
    url.pathname.startsWith(base.pathname)
  );
}

export interface EnterpriseConsoleGuardDeps {
  /** Throws when the configured server is not allowed; nothing is attached then. */
  readonly server: () => string;
  readonly openExternal: (url: string) => void;
}

function isAllowed(url: string, deps: EnterpriseConsoleGuardDeps): boolean {
  try {
    return isConsoleUrl(url, deps.server());
  } catch (error) {
    console.warn('[enterprise] console blocked:', error instanceof Error ? error.message : error);
    return false;
  }
}

/** The main window may attach this one webview and nothing else. */
export function installEnterpriseConsoleGuards(
  host: WebContents,
  deps: EnterpriseConsoleGuardDeps,
): void {
  host.on('will-attach-webview', (event, preferences, params) => {
    if (params.partition !== ENTERPRISE_CONSOLE_PARTITION || !isAllowed(params.src ?? '', deps)) {
      event.preventDefault();
      return;
    }
    enterpriseConsoleSession();
    delete preferences.preload;
    preferences.nodeIntegration = false;
    preferences.nodeIntegrationInSubFrames = false;
    preferences.contextIsolation = true;
    preferences.sandbox = true;
    preferences.webSecurity = true;
    preferences.allowRunningInsecureContent = false;
    preferences.webviewTag = false;
  });

  host.on('did-attach-webview', (_event, guest) => {
    guest.setWindowOpenHandler(({ url }) => {
      if (url.startsWith('https://')) deps.openExternal(url);
      return { action: 'deny' };
    });
    const guard = (details: {
      readonly url: string;
      readonly isMainFrame: boolean;
      preventDefault(): void;
    }): void => {
      if (isAllowed(details.url, deps)) return;
      details.preventDefault();
      if (details.isMainFrame && details.url.startsWith('https://')) deps.openExternal(details.url);
    };
    guest.on('will-frame-navigate', guard);
    guest.on('will-redirect', guard);
  });
}
