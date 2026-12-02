import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { EnterpriseGateway } from './gateway.js';
import { EnterpriseService, resolveEnterpriseServer } from './service.js';

const SERVER = 'https://hub.example.com';
const CODE = 'ABCD2345EFGH6789';
const GATEWAY = {
  openaiBaseUrl: `${SERVER}/v1`,
  apiKey: 'sk-secret',
  models: [{ name: 'glm' }],
  defaultModel: 'glm',
};
const CONFIG = {
  user: { id: '3', name: '张三', enterprise: '海致科技', department: '研发部' },
  gateway: GATEWAY,
};
const SIGNED_IN = { ...CONFIG, token: 'kfs_device' };
const LOGIN = { method: 'password', account: '13900000003', password: 'pw' };

type Reply = { status: number; body?: unknown } | Error;

function setup(server = SERVER, saved?: string) {
  const replies = new Map<string, Reply>();
  const requests: Array<{ key: string; headers: Headers; body: unknown; init: RequestInit }> = [];
  const opened: string[] = [];
  const consoleCalls: string[] = [];
  const consoleStatus = { value: 204 };
  const vault = { value: saved, failWrites: false };
  const provider: { gateway: EnterpriseGateway | null; name: string; fail: boolean } = {
    gateway: null,
    name: '',
    fail: false,
  };
  const service = new EnterpriseService({
    server,
    deviceName: 'Mac',
    fetch: async (url, init) => {
      const key = `${init.method} ${url.replace(`${server}/api/v1/space`, '')}`;
      const body: unknown = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
      requests.push({ key, headers: new Headers(init.headers), body, init });
      const reply = replies.get(key);
      if (reply === undefined) throw new Error(`unexpected ${key}`);
      if (reply instanceof Error) throw reply;
      return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
        status: reply.status,
      });
    },
    secrets: {
      read: async () => vault.value,
      write: async (value) => {
        if (vault.failWrites) throw new Error('vault locked');
        vault.value = value;
      },
      clear: async () => {
        vault.value = undefined;
      },
    },
    provider: {
      isConfigured: async () => provider.gateway !== null,
      apply: async (gateway, name) => {
        if (provider.fail) throw new Error('runtime offline');
        provider.gateway = gateway;
        provider.name = name;
      },
      remove: async () => {
        if (provider.fail) throw new Error('runtime offline');
        provider.gateway = null;
      },
    },
    console: {
      fetch: async (url, init) => {
        consoleCalls.push(
          `${init.method} ${url} ${new Headers(init.headers).get('authorization')} ${init.credentials}`,
        );
        return new Response(null, { status: consoleStatus.value });
      },
      clear: async () => {
        consoleCalls.push('clear');
      },
    },
    openExternal: async (url) => {
      opened.push(url);
    },
  });
  return { service, replies, requests, opened, vault, provider, consoleCalls, consoleStatus };
}

async function joined() {
  const ctx = setup();
  ctx.replies.set('POST /join', {
    status: 200,
    body: { enterprise: { id: '1', name: '海致科技' } },
  });
  await ctx.service.join(CODE);
  return ctx;
}

async function signedIn() {
  const ctx = await joined();
  ctx.replies.set('POST /login/password', { status: 200, body: SIGNED_IN });
  await ctx.service.login(LOGIN);
  return ctx;
}

test('the server must be https, or http on this computer', () => {
  assert.equal(resolveEnterpriseServer(undefined), 'https://tokenhub.haizhi.com');
  assert.equal(resolveEnterpriseServer('http://127.0.0.1:8081/'), 'http://127.0.0.1:8081');
  assert.equal(resolveEnterpriseServer('https://a.example/hub/'), 'https://a.example/hub');
  assert.throws(() => resolveEnterpriseServer('http://hub.example.com'));
  assert.throws(() => resolveEnterpriseServer('not a url'));
});

test('a code joins at once, sending nothing but the code', async () => {
  const { service, requests } = await joined();
  assert.deepEqual(requests[0]?.body, { code: CODE });
  const { state, error } = await service.getState(false);
  assert.equal(error, null);
  assert.equal(state.enterpriseName, '海致科技');
  assert.equal(state.user, null);
  assert.equal(state.providerConfigured, false);
  assert.ok(!JSON.stringify(state).includes(CODE));
});

test('a refused code shows the server message and saves nothing', async () => {
  const { service, replies, vault } = setup();
  replies.set('POST /join', {
    status: 404,
    body: { code: 'JOIN_CODE_INVALID', message: '邀请码无效' },
  });
  const result = await service.join(CODE);
  assert.deepEqual(result.error, { code: 'JOIN_CODE_INVALID', message: '邀请码无效' });
  assert.equal(vault.value, undefined);
});

test('joining twice, or signing in before joining, is refused without a request', async () => {
  const { service, requests } = await joined();
  assert.equal((await service.join(CODE)).error?.code, 'ALREADY_JOINED');
  assert.equal(requests.length, 1);
  const fresh = setup();
  assert.equal((await fresh.service.login(LOGIN)).error?.code, 'NOT_JOINED');
  assert.equal(fresh.requests.length, 0);
});

test('requests carry no cookies and never follow redirects', async () => {
  const { requests } = await signedIn();
  for (const request of requests) {
    assert.equal(request.init.redirect, 'error');
    assert.equal(request.init.credentials, 'omit');
  }
});

test('signing in sends the code and sets up the provider', async () => {
  const { service, requests, vault, provider } = await signedIn();
  const login = requests.at(-1);
  assert.equal(login?.headers.get('x-space-join'), CODE);
  assert.deepEqual(login?.body, { phone: '13900000003', password: 'pw', device: 'Mac' });
  const { state } = await service.getState(false);
  assert.deepEqual(state.user, { name: '张三', department: '研发部' });
  assert.equal(state.providerConfigured, true);
  assert.equal(provider.name, '海致科技');
  assert.equal(provider.gateway?.apiKey, 'sk-secret');
  // The API Key lives in the provider's own credential store only.
  assert.ok(vault.value?.includes('kfs_device') && !vault.value.includes('sk-secret'));
  assert.ok(!JSON.stringify(state).includes('kfs_') && !JSON.stringify(state).includes('sk-'));
});

test('a form method sends a username', async () => {
  const { service, replies, requests } = await joined();
  replies.set('POST /login/ldap', { status: 200, body: SIGNED_IN });
  await service.login({ method: 'ldap', account: 'zhangsan', password: 'pw' });
  const body = { username: 'zhangsan', password: 'pw', device: 'Mac' };
  assert.deepEqual(requests.at(-1)?.body, body);
});

test("someone else's account keeps the code; a code no longer valid is forgotten", async () => {
  const { service, replies, vault } = await joined();
  const refuse = (code: string): Reply => ({ status: 403, body: { code, message: code } });
  replies.set('POST /login/password', refuse('JOIN_CODE_MISMATCH'));
  const mismatch = await service.login(LOGIN);
  assert.equal(mismatch.error?.code, 'JOIN_CODE_MISMATCH');
  assert.equal(mismatch.state.enterpriseName, '海致科技');
  replies.set('POST /login/password', refuse('JOIN_CODE_INVALID'));
  const invalid = await service.login(LOGIN);
  assert.equal(invalid.error?.code, 'JOIN_CODE_INVALID');
  assert.equal(invalid.state.enterpriseName, null);
  assert.equal(vault.value, undefined);
});

test('a provider that cannot be set up keeps the sign-in and can be retried', async () => {
  const { service, replies, provider } = await joined();
  replies.set('POST /login/password', { status: 200, body: SIGNED_IN });
  provider.fail = true;
  const result = await service.login(LOGIN);
  assert.equal(result.error?.code, 'PROVIDER');
  assert.equal(result.state.user?.name, '张三');
  assert.equal(result.state.providerConfigured, false);
  provider.fail = false;
  replies.set('GET /config', { status: 200, body: CONFIG });
  const retried = await service.getState(true);
  assert.equal(retried.error, null);
  assert.equal(retried.state.providerConfigured, true);
});

test('an unusable gateway does not lose the sign-in either', async () => {
  const { service, replies } = await joined();
  const body = { ...SIGNED_IN, gateway: { ...GATEWAY, models: [] } };
  replies.set('POST /login/password', { status: 200, body });
  const result = await service.login(LOGIN);
  assert.equal(result.error?.code, 'GATEWAY');
  assert.equal(result.state.user?.name, '张三');
});

test('refreshing updates the provider, and adds it again when it is missing', async () => {
  const { service, replies, provider } = await signedIn();
  const gateway = { ...GATEWAY, apiKey: 'sk-new' };
  replies.set('GET /config', { status: 200, body: { ...CONFIG, gateway } });
  await service.getState(true);
  assert.equal(provider.gateway?.apiKey, 'sk-new');
  provider.gateway = null;
  assert.equal((await service.getState(true)).state.providerConfigured, true);
});

test('a browser sign-in is polled until it finishes, through network errors', async () => {
  const { service, replies, requests, opened, provider } = await joined();
  replies.set('POST /dingtalk/start', {
    status: 200,
    body: { authorizeUrl: 'https://login.example/auth', state: 'space.s' },
  });
  assert.equal((await service.loginStart('dingtalk')).state.awaitingBrowser, true);
  assert.deepEqual(opened, ['https://login.example/auth']);
  replies.set('POST /dingtalk/poll', { status: 202, body: { status: 'pending' } });
  assert.equal((await service.loginPoll()).state.awaitingBrowser, true);
  replies.set('POST /dingtalk/poll', new TypeError('offline'));
  assert.equal((await service.loginPoll()).state.awaitingBrowser, true);
  replies.set('POST /dingtalk/poll', { status: 200, body: SIGNED_IN });
  const done = await service.loginPoll();
  assert.equal(requests.at(-1)?.headers.get('x-space-join'), CODE);
  assert.equal(done.state.awaitingBrowser, false);
  assert.equal(done.state.user?.name, '张三');
  assert.ok(provider.gateway);
});

test('a failed or cancelled browser sign-in stops waiting', async () => {
  const { service, replies } = await joined();
  replies.set('POST /dingtalk/start', {
    status: 200,
    body: { authorizeUrl: 'https://login.example/auth', state: 'space.s' },
  });
  await service.loginStart('dingtalk');
  replies.set('POST /dingtalk/poll', { status: 410, body: { code: 'EXPIRED', message: '过期' } });
  const expired = await service.loginPoll();
  assert.equal(expired.error?.code, 'EXPIRED');
  assert.equal(expired.state.awaitingBrowser, false);
  await service.loginStart('dingtalk');
  assert.equal((await service.loginCancel()).state.awaitingBrowser, false);
});

test('an authorize address that is not a web page is never opened', async () => {
  const { service, replies, opened } = await joined();
  replies.set('POST /dingtalk/start', {
    status: 200,
    body: { authorizeUrl: 'file:///etc/passwd', state: 'space.s' },
  });
  assert.equal((await service.loginStart('dingtalk')).error?.code, 'BAD_RESPONSE');
  assert.deepEqual(opened, []);
});

test('a sign-in ended by the server removes the provider, whose key is gone', async () => {
  const { service, replies, provider } = await signedIn();
  replies.set('GET /config', {
    status: 401,
    body: { code: 'SPACE_TOKEN_INVALID', message: '失效' },
  });
  const { state } = await service.getState(true);
  assert.equal(state.enterpriseName, '海致科技');
  assert.equal(state.user, null);
  assert.equal(provider.gateway, null);
});

test('being offline keeps everything and reports it', async () => {
  const { service, replies } = await signedIn();
  replies.set('GET /config', new TypeError('offline'));
  const result = await service.getState(true);
  assert.equal(result.error?.code, 'NETWORK');
  assert.equal(result.state.user?.name, '张三');
  assert.equal(result.state.providerConfigured, true);
});

test('signing out revokes first, then removes the provider; a failure can be retried', async () => {
  const { service, replies, requests, provider } = await signedIn();
  replies.set('POST /logout', new TypeError('offline'));
  const offline = await service.logout();
  assert.equal(offline.error?.code, 'NETWORK');
  assert.ok(offline.state.user && offline.state.providerConfigured);

  replies.set('POST /logout', { status: 204 });
  provider.fail = true;
  const stuck = await service.logout();
  assert.equal(stuck.error?.code, 'PROVIDER');
  assert.ok(stuck.state.user);

  provider.fail = false;
  replies.set('POST /logout', { status: 401, body: { code: 'X', message: '' } });
  const out = await service.logout();
  assert.equal(requests.at(-1)?.headers.get('authorization'), 'Bearer kfs_device');
  assert.equal(out.error, null);
  assert.equal(out.state.user, null);
  assert.equal(out.state.enterpriseName, '海致科技');
  assert.equal(provider.gateway, null);
});

test('leaving signs out and forgets the code; without a sign-in it works offline', async () => {
  const { service, replies, vault, provider } = await signedIn();
  replies.set('POST /logout', { status: 204 });
  assert.equal((await service.leave()).state.enterpriseName, null);
  assert.equal(vault.value, undefined);
  assert.equal(provider.gateway, null);

  const offline = await joined();
  assert.equal((await offline.service.leave()).state.enterpriseName, null);
  assert.equal(offline.requests.length, 1);
});

test('a token that cannot be saved is revoked and sets up nothing', async () => {
  const { service, replies, requests, vault, provider } = await joined();
  replies.set('POST /login/password', { status: 200, body: SIGNED_IN });
  replies.set('POST /logout', { status: 204 });
  vault.failWrites = true;
  const result = await service.login(LOGIN);
  assert.equal(result.error?.code, 'STORAGE');
  assert.equal(requests.at(-1)?.key, 'POST /logout');
  assert.equal(result.state.user, null);
  assert.equal(provider.gateway, null);
});

test('what is saved is never used with another server, nor when damaged', async () => {
  const { vault } = await signedIn();
  const other = setup('https://other.example.com', vault.value);
  assert.equal((await other.service.getState(true)).state.enterpriseName, null);
  assert.equal(other.requests.length, 0);
  const damaged = setup(SERVER, '{broken');
  assert.equal((await damaged.service.getState(false)).state.enterpriseName, null);
});

test('the console signs in from its own session, which signing out clears', async () => {
  const { service, replies, requests, consoleCalls, consoleStatus } = await signedIn();
  const before = requests.length;
  const opened = await service.openConsole();
  assert.equal(opened.url, `${SERVER}/`);
  assert.equal(requests.length, before);
  assert.deepEqual(consoleCalls, [
    `POST ${SERVER}/api/v1/space/web-session Bearer kfs_device include`,
  ]);
  consoleStatus.value = 401;
  const ended = await service.openConsole();
  assert.equal(ended.url, null);
  assert.equal(ended.error?.code, 'SIGNED_OUT');
  assert.equal(ended.state.user, null);
  assert.equal(consoleCalls.at(-1), 'clear');
  replies.set('POST /login/password', { status: 200, body: SIGNED_IN });
  assert.equal((await service.login(LOGIN)).state.user?.name, '张三');
});

test('login methods come from the server', async () => {
  const { service, replies } = setup();
  const ldap = { code: 'ldap', label: '公司账号', kind: 'form', accountLabel: '公司账号' };
  replies.set('GET /methods', { status: 200, body: { password: true, methods: [ldap] } });
  assert.deepEqual(await service.loginMethods(), { methods: [ldap], error: null });
  replies.set('GET /methods', { status: 200, body: { methods: 'x' } });
  assert.equal((await service.loginMethods()).error?.code, 'BAD_RESPONSE');
});
