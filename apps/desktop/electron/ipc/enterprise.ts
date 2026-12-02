import os from 'node:os';
import { net, shell } from 'electron';
import { EnterpriseService, resolveEnterpriseServer } from '../enterprise/service.js';
import { deleteKey, getKey, setKey } from '../providers/keychain.js';
import {
  ENTERPRISE_CONSOLE_PARTITION,
  enterpriseConsoleSession,
} from '../window/enterprise-console.js';
import { enterpriseProvider } from './enterprise-provider.js';
import { registerChannel } from './register.js';

const ACCOUNT = 'space-enterprise-membership';

export function registerEnterpriseChannels(): void {
  // Created on first use: a wrong KODAX_SPACE_ENTERPRISE_URL fails these channels, not startup.
  let created: EnterpriseService | null = null;
  const service = (): EnterpriseService =>
    (created ??= new EnterpriseService({
      server: resolveEnterpriseServer(process.env.KODAX_SPACE_ENTERPRISE_URL),
      deviceName: os.hostname(),
      // Electron's fetch follows the system proxy.
      fetch: (url, init) => net.fetch(url, init),
      secrets: {
        read: () => getKey(ACCOUNT),
        write: (value) => setKey(ACCOUNT, value),
        clear: async () => {
          await deleteKey(ACCOUNT);
        },
      },
      provider: enterpriseProvider,
      console: {
        fetch: (url, init) => enterpriseConsoleSession().fetch(url, init),
        clear: () => enterpriseConsoleSession().clearStorageData(),
      },
      openExternal: (url) => shell.openExternal(url),
    }));

  registerChannel('enterprise.getState', ({ refresh }) => service().getState(refresh));
  registerChannel('enterprise.join', ({ code }) => service().join(code));
  registerChannel('enterprise.leave', () => service().leave());
  registerChannel('enterprise.loginMethods', () => service().loginMethods());
  registerChannel('enterprise.login', (input) => service().login(input));
  registerChannel('enterprise.loginStart', ({ method }) => service().loginStart(method));
  registerChannel('enterprise.loginPoll', () => service().loginPoll());
  registerChannel('enterprise.loginCancel', () => service().loginCancel());
  registerChannel('enterprise.logout', () => service().logout());
  registerChannel('enterprise.openConsole', async () => {
    const { url, ...result } = await service().openConsole();
    return {
      ...result,
      console: url === null ? null : { url, partition: ENTERPRISE_CONSOLE_PARTITION },
    };
  });
}
