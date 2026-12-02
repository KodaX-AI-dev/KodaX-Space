// F154: join with an employee's invitation code, sign in, get the enterprise's models, leave.
// A local stand-in plays the enterprise server, so nothing leaves this computer.
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from '@playwright/test';
import { launchSpace, type SpaceInstance } from './fixtures.js';

const ENTERPRISE = { id: '1', name: '海致科技' };
const USER = { id: '3', name: '张三', enterprise: ENTERPRISE.name, department: '研发部' };
const CODE = 'ABCD2345EFGH6789';
const METHODS = [
  { code: 'ldap', label: '公司账号', kind: 'form', accountLabel: '公司账号' },
  { code: 'dingtalk', label: '钉钉扫码', kind: 'redirect', callbackPath: '/login/dingtalk' },
];

let server: Server | undefined;
let space: SpaceInstance | undefined;

test.afterEach(async () => {
  await space?.close();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  space = undefined;
  server = undefined;
});

async function readBody(request: IncomingMessage): Promise<Record<string, string>> {
  let raw = '';
  for await (const chunk of request) raw += String(chunk);
  return raw ? (JSON.parse(raw) as Record<string, string>) : {};
}

test('invitation code, sign-in, the enterprise models, and leaving', async () => {
  let origin = '';
  let apiKey = 'sk-first';
  let models = ['glm', 'kimi'];
  let gatewayPath = '';
  const calls: string[] = [];
  const config = () => ({
    user: USER,
    gateway: {
      openaiBaseUrl: `${origin}${gatewayPath}/v1`,
      apiKey,
      models: models.map((name) => ({ name })),
      defaultModel: 'kimi',
    },
  });
  server = createServer((request, response) => {
    void readBody(request).then((body) => {
      const key = `${request.method} ${request.url?.replace('/api/v1/space', '')}`;
      calls.push(key);
      const reply = (status: number, value?: unknown): void => {
        response.writeHead(status, { 'Content-Type': 'application/json' });
        response.end(value === undefined ? undefined : JSON.stringify(value));
      };
      if (key === 'POST /join') {
        return body.code === CODE
          ? reply(200, { enterprise: ENTERPRISE })
          : reply(404, { code: 'JOIN_CODE_INVALID', message: '邀请码无效' });
      }
      if (key === 'GET /methods') return reply(200, { password: true, methods: METHODS });
      if (key === 'GET /config') return reply(200, config());
      if (key === 'POST /login/ldap') {
        return request.headers['x-space-join'] === CODE
          ? reply(200, { token: 'kfs_test', ...config() })
          : reply(403, { code: 'JOIN_CODE_INVALID', message: 'no code' });
      }
      if (key === 'POST /logout') return reply(204);
      if (key === 'POST /web-session') {
        if (request.headers.authorization !== 'Bearer kfs_test') return reply(401);
        response.setHeader('Set-Cookie', 'kf_session=web; Path=/; HttpOnly; SameSite=Lax');
        return reply(204);
      }
      if (key === 'GET /') {
        const signedIn = request.headers.cookie?.includes('kf_session=web') === true;
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        response.end(`<h1>${signedIn ? '员工工作台' : '未登录'}</h1>`);
        return undefined;
      }
      return reply(404, { code: 'NOT_FOUND', message: key });
    });
  });
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  origin = `http://127.0.0.1:${port}`;

  space = await launchSpace(`enterprise-join-${Date.now()}`, {
    env: { KODAX_SPACE_ENTERPRISE_URL: origin },
  });
  const window = space.page;
  const tab = window.locator('#settings-tab-enterprise');
  const page = window.getByTestId('enterprise-settings');
  const account = window.getByTestId('enterprise-account');
  const openSettings = async (): Promise<void> => {
    await window.getByTestId('settings-button').click();
    await tab.click();
  };
  const enterpriseProviders = () =>
    window.evaluate(async () => {
      const result = await globalThis.window.kodaxSpace?.invoke('provider.list', undefined);
      if (!result?.ok) throw new Error('provider.list failed');
      return result.data.providers
        .filter((provider) => provider.apiKeyEnv === 'KODAX_SPACE_ENTERPRISE_API_KEY')
        .map(
          ({
            id,
            displayName,
            protocol,
            baseUrl,
            models,
            defaultModel,
            configured,
            isEnterprise,
          }) => ({
            protocol,
            isEnterprise,
            id,
            displayName,
            baseUrl,
            models,
            defaultModel,
            configured,
          }),
        );
    });

  await openSettings();
  await expect(tab).toContainText('Join enterprise');
  await expect(page).toContainText(`127.0.0.1:${port}`);
  await page.getByLabel('Your invitation code').fill('WRONG23456789ABC');
  await page.getByRole('button', { name: 'Join enterprise' }).click();
  await expect(page.getByRole('alert')).toHaveText('邀请码无效');

  // Pasted in lower case with spaces, it still works.
  await page.getByLabel('Your invitation code').fill(' abcd 2345 efgh 6789 ');
  await page.getByRole('button', { name: 'Join enterprise' }).click();
  await expect(tab).toContainText('海致科技');
  for (const name of ['公司账号', '钉钉扫码', 'Account']) {
    await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
  }
  expect(await enterpriseProviders()).toEqual([]);
  await page.getByLabel('公司账号').last().fill('zhangsan');
  await page.getByLabel('Password').fill('secret');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(account).toContainText('张三');
  await expect(account).toContainText('研发部');
  await expect(account.getByRole('button', { name: 'Set up models' })).toHaveCount(0);
  // The server's own console, signed in, in a page that has none of Space's bridge.
  const { app } = space;
  const consoleText = () =>
    app.evaluate(async ({ webContents }) => {
      const guest = webContents.getAllWebContents().find((item) => item.getType() === 'webview');
      if (!guest || guest.isLoading()) return null;
      return (await guest.executeJavaScript(
        'document.body.innerText + " bridge=" + typeof window.kodaxSpace',
      )) as string;
    });
  await expect.poll(consoleText).toBe('员工工作台 bridge=undefined');
  const [added, ...others] = await enterpriseProviders();
  expect(others).toEqual([]);
  expect(added).toMatchObject({
    displayName: '企业-海致科技',
    protocol: 'openai',
    isEnterprise: true,
    baseUrl: `${origin}/v1`,
    models: ['glm', 'kimi'],
    defaultModel: 'kimi',
    configured: true,
  });

  // A new address, key and model list arrive when Settings opens; it is still one provider.
  await window.keyboard.press('Escape');
  gatewayPath = '/gateway';
  apiKey = 'sk-second';
  models = ['glm', 'kimi', 'qwen'];
  await openSettings();
  await expect.poll(async () => (await enterpriseProviders())[0]?.models).toEqual(models);
  await expect(account.getByRole('button', { name: 'Set up models' })).toHaveCount(0);
  await expect.poll(consoleText).toContain('员工工作台');
  expect(await enterpriseProviders()).toMatchObject([
    { id: added?.id, baseUrl: `${origin}/gateway/v1`, configured: true },
  ]);

  // Its own section, without anything to change it; the main process refuses too.
  await window.locator('#settings-tab-providers').click();
  const card = window.locator('article', { hasText: '企业-海致科技' });
  await expect(card.getByRole('button', { name: 'Test', exact: true })).toBeVisible();
  for (const name of ['Edit', 'Update key', 'Remove key', 'Delete']) {
    await expect(card.getByRole('button', { name, exact: true })).toHaveCount(0);
  }
  const refused = await window.evaluate(async () => {
    const bridge = globalThis.window.kodaxSpace;
    const list = await bridge?.invoke('provider.list', undefined);
    const target = list?.ok ? list.data.providers.find((item) => item.isEnterprise) : undefined;
    if (!bridge || !target) throw new Error('no enterprise provider');
    const input = { providerId: target.id, expected: target.credentialState };
    return [
      (await bridge.invoke('provider.removeCustom', input)).ok,
      (await bridge.invoke('provider.setKey', { ...input, apiKey: 'sk-mine' })).ok,
    ];
  });
  expect(refused).toEqual([false, false]);
  await tab.click();

  await account.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  expect(await enterpriseProviders()).toEqual([]);
  expect(calls).toContain('POST /logout');
  await page.getByRole('button', { name: 'Leave enterprise' }).click();
  await window.getByRole('dialog').getByRole('button', { name: 'Leave enterprise' }).click();
  await expect(tab).toContainText('Join enterprise');
});
