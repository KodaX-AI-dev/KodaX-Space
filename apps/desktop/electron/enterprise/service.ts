// Joining an enterprise with an employee's own invitation code, and signing in
// to it (F154), against the Fabric server's /api/v1/space/* API. The code and
// the device token stay in the main process, in one record of the OS-protected
// credential store. Signing in also sets up the enterprise's models as a custom
// provider, which keeps the API Key with the other providers' keys.

import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import {
  enterpriseLoginMethodSchema,
  type EnterpriseErrorT,
  type EnterpriseLoginMethodT,
  type EnterpriseResultT,
  type EnterpriseStateT,
} from '@kodax-space/space-ipc-schema';
import { gatewaySchema, isSafeWebUrl, type EnterpriseGateway } from './gateway.js';

const DEFAULT_SERVER = 'https://tokenhub.haizhi.com';
const REQUEST_TIMEOUT_MS = 15_000;

const userSchema = z.object({
  name: z.string().min(1).max(200),
  department: z.string().max(1000).nullable(),
});
const joinSchema = z.object({ enterprise: z.object({ name: z.string().min(1).max(200) }) });
// The gateway is checked on its own: a bad one must not lose the sign-in.
const configSchema = z.object({ user: userSchema, gateway: z.unknown() });
const signedInSchema = configSchema.extend({ token: z.string().startsWith('kfs_').max(256) });
const methodsSchema = z.object({ methods: z.array(enterpriseLoginMethodSchema).max(16) });
const startSchema = z.object({
  authorizeUrl: z.string().url().max(4096),
  state: z.string().min(1).max(2048),
});
const serverErrorSchema = z.object({ code: z.string().min(1), message: z.string() });

const recordSchema = z.object({
  version: z.literal(1),
  server: z.string(),
  joinCode: z.string(),
  enterpriseName: z.string(),
  session: z.object({ token: z.string(), user: userSchema }).nullable(),
});
type EnterpriseRecord = z.infer<typeof recordSchema>;

export interface EnterpriseProvider {
  readonly isConfigured: () => Promise<boolean>;
  /** Adds the provider, or brings it up to date. */
  readonly apply: (gateway: EnterpriseGateway, enterpriseName: string) => Promise<void>;
  readonly remove: () => Promise<void>;
}

export interface EnterpriseServiceOptions {
  readonly server: string;
  readonly deviceName: string;
  readonly fetch: (url: string, init: RequestInit) => Promise<Response>;
  readonly secrets: {
    readonly read: () => Promise<string | undefined>;
    readonly write: (value: string) => Promise<void>;
    readonly clear: () => Promise<void>;
  };
  readonly provider: EnterpriseProvider;
  /** The embedded console's own session: its fetch keeps the cookies the server sets. */
  readonly console: {
    readonly fetch: (url: string, init: RequestInit) => Promise<Response>;
    readonly clear: () => Promise<void>;
  };
  readonly openExternal: (url: string) => Promise<void>;
}

class EnterpriseError extends Error {
  constructor(
    readonly code: string,
    message = '',
    readonly status = 0,
  ) {
    super(message);
  }
}

/** KODAX_SPACE_ENTERPRISE_URL, for development; passwords go there, so https or this computer. */
export function resolveEnterpriseServer(configured: string | undefined): string {
  const value = configured || DEFAULT_SERVER;
  if (!isSafeWebUrl(value)) {
    throw new Error('KODAX_SPACE_ENTERPRISE_URL must use https, or http on this computer.');
  }
  const url = new URL(value);
  return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
}

function toError(error: unknown): EnterpriseErrorT {
  if (!(error instanceof EnterpriseError)) throw error;
  return { code: error.code.slice(0, 64), message: error.message.slice(0, 512) };
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined; // Not JSON: the schemas below reject it.
  }
}

export class EnterpriseService {
  private queue: Promise<unknown> = Promise.resolve();
  private browserLogin: { readonly method: string; readonly state: string } | null = null;

  constructor(private readonly options: EnterpriseServiceOptions) {}

  getState(refresh: boolean): Promise<EnterpriseResultT> {
    return this.run(async () => {
      const record = await this.read();
      if (refresh && record?.session) await this.refresh(record);
    });
  }

  join(code: string): Promise<EnterpriseResultT> {
    return this.run(async () => {
      if (await this.read()) throw new EnterpriseError('ALREADY_JOINED');
      const { enterprise } = await this.request(joinSchema, 'POST', '/join', { body: { code } });
      await this.write({
        version: 1,
        server: this.options.server,
        joinCode: code,
        enterpriseName: enterprise.name,
        session: null,
      });
    });
  }

  leave(): Promise<EnterpriseResultT> {
    return this.run(async () => {
      const record = await this.read();
      if (!record) return;
      if (record.session) await this.endSession(record);
      await this.clear();
    });
  }

  /** Signs the embedded console in; url is null when that failed. */
  async openConsole(): Promise<EnterpriseResultT & { url: string | null }> {
    let url: string | null = null;
    const result = await this.run(async () => {
      const record = await this.joined();
      if (!record.session) throw new EnterpriseError('SIGNED_OUT');
      const response = await this.send('POST', '/web-session', {
        deviceToken: record.session.token,
        forConsole: true,
      });
      if (response.status === 401) {
        await this.forgetSession(record);
        throw new EnterpriseError('SIGNED_OUT');
      }
      if (!response.ok) await this.fail(response);
      url = `${this.options.server}/`;
    });
    return { ...result, url };
  }

  async loginMethods(): Promise<{
    methods: EnterpriseLoginMethodT[];
    error: EnterpriseErrorT | null;
  }> {
    try {
      return { ...(await this.request(methodsSchema, 'GET', '/methods')), error: null };
    } catch (error) {
      return { methods: [], error: toError(error) };
    }
  }

  login(input: { method: string; account: string; password: string }): Promise<EnterpriseResultT> {
    return this.run(async () => {
      const record = await this.joined();
      const account =
        input.method === 'password' ? { phone: input.account } : { username: input.account };
      const signedIn = await this.request(signedInSchema, 'POST', `/login/${input.method}`, {
        joinCode: record.joinCode,
        body: { ...account, password: input.password, device: this.options.deviceName },
      });
      await this.saveSession(record, signedIn);
    });
  }

  loginStart(method: string): Promise<EnterpriseResultT> {
    return this.run(async () => {
      const record = await this.joined();
      const started = await this.request(startSchema, 'POST', `/${method}/start`, {
        joinCode: record.joinCode,
        body: { device: this.options.deviceName },
      });
      if (!isSafeWebUrl(started.authorizeUrl)) throw new EnterpriseError('BAD_RESPONSE');
      await this.options.openExternal(started.authorizeUrl);
      this.browserLogin = { method, state: started.state };
    });
  }

  loginPoll(): Promise<EnterpriseResultT> {
    return this.run(async () => {
      const login = this.browserLogin;
      if (!login) return;
      const record = await this.joined();
      let response: Response;
      try {
        response = await this.send('POST', `/${login.method}/poll`, {
          joinCode: record.joinCode,
          body: { state: login.state },
        });
      } catch (error) {
        if (error instanceof EnterpriseError && error.code === 'NETWORK') return; // Next poll.
        this.browserLogin = null;
        throw error;
      }
      if (response.status === 202) return;
      this.browserLogin = null;
      await this.saveSession(record, await this.parse(signedInSchema, response));
    });
  }

  loginCancel(): Promise<EnterpriseResultT> {
    return this.run(async () => {
      this.browserLogin = null;
    });
  }

  logout(): Promise<EnterpriseResultT> {
    return this.run(async () => {
      const record = await this.read();
      if (record?.session) await this.endSession(record);
    });
  }

  /** One operation at a time, so a slow refresh cannot undo a sign-out. */
  private run(operation: () => Promise<void>): Promise<EnterpriseResultT> {
    const result = this.queue.then(async () => {
      let error: EnterpriseErrorT | null = null;
      try {
        await operation();
      } catch (caught) {
        error = toError(caught);
        // The code was reset or disabled: back to entering one.
        if (error.code === 'JOIN_CODE_INVALID') await this.clear();
      }
      return { state: await this.view(), error };
    });
    this.queue = result.catch(() => undefined); // The caller gets the failure from `result`.
    return result;
  }

  private async view(): Promise<EnterpriseStateT> {
    const record = await this.read();
    return {
      serverHost: new URL(this.options.server).host,
      enterpriseName: record?.enterpriseName ?? null,
      user: record?.session?.user ?? null,
      providerConfigured: record?.session != null && (await this.options.provider.isConfigured()),
      awaitingBrowser: this.browserLogin !== null,
    };
  }

  /** Checks the sign-in, and brings the provider's address, key and models up to date. */
  private async refresh(record: EnterpriseRecord): Promise<void> {
    if (!record.session) return;
    const { token, user } = record.session;
    let config: z.infer<typeof configSchema>;
    try {
      config = await this.request(configSchema, 'GET', '/config', { deviceToken: token });
    } catch (error) {
      if (!(error instanceof EnterpriseError) || error.status !== 401) throw error;
      await this.forgetSession(record);
      return;
    }
    if (!isDeepStrictEqual(config.user, user)) {
      await this.write({ ...record, session: { token, user: config.user } });
    }
    await this.applyGateway(config.gateway, record.enterpriseName);
  }

  private async applyGateway(raw: unknown, enterpriseName: string): Promise<void> {
    const gateway = gatewaySchema.safeParse(raw);
    if (!gateway.success) throw new EnterpriseError('GATEWAY');
    await this.changeProvider((provider) => provider.apply(gateway.data, enterpriseName));
  }

  private async changeProvider(
    change: (provider: EnterpriseProvider) => Promise<void>,
  ): Promise<void> {
    try {
      await change(this.options.provider);
    } catch (error) {
      throw new EnterpriseError('PROVIDER', error instanceof Error ? error.message : String(error));
    }
  }

  /** The server deletes the API Key, then the provider goes; either step can be retried. */
  private async endSession(record: EnterpriseRecord): Promise<void> {
    if (record.session) await this.revokeSession(record.session.token);
    await this.forgetSession(record);
  }

  private async forgetSession(record: EnterpriseRecord): Promise<void> {
    await this.options.console.clear();
    await this.changeProvider((provider) => provider.remove());
    await this.write({ ...record, session: null });
  }

  private async joined(): Promise<EnterpriseRecord> {
    const record = await this.read();
    if (!record) throw new EnterpriseError('NOT_JOINED');
    return record;
  }

  private async saveSession(
    record: EnterpriseRecord,
    { token, user, gateway }: z.infer<typeof signedInSchema>,
  ): Promise<void> {
    try {
      await this.write({ ...record, session: { token, user } });
    } catch (error) {
      // A token that cannot be saved must not stay valid on the server.
      await this.revokeSession(token);
      throw error;
    }
    this.browserLogin = null;
    await this.applyGateway(gateway, record.enterpriseName);
  }

  /** 401: the token is already invalid, which is what revoking is for. */
  private async revokeSession(token: string): Promise<void> {
    const response = await this.send('POST', '/logout', { deviceToken: token });
    if (!response.ok && response.status !== 401) await this.fail(response);
  }

  private async read(): Promise<EnterpriseRecord | null> {
    let raw: string | undefined;
    try {
      raw = await this.options.secrets.read();
    } catch (error) {
      throw this.storageError(error);
    }
    if (raw === undefined) return null;
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      console.warn('[enterprise] the saved enterprise is damaged; join again');
      return null;
    }
    const parsed = recordSchema.safeParse(value);
    return parsed.success && parsed.data.server === this.options.server ? parsed.data : null;
  }

  private async write(record: EnterpriseRecord): Promise<void> {
    try {
      // parse() also drops whatever else the server sent.
      await this.options.secrets.write(JSON.stringify(recordSchema.parse(record)));
    } catch (error) {
      throw this.storageError(error);
    }
  }

  private async clear(): Promise<void> {
    this.browserLogin = null;
    try {
      await this.options.secrets.clear();
    } catch (error) {
      throw this.storageError(error);
    }
  }

  private storageError(error: unknown): EnterpriseError {
    return new EnterpriseError('STORAGE', error instanceof Error ? error.message : String(error));
  }

  private async request<T>(
    schema: z.ZodType<T>,
    method: string,
    path: string,
    options: RequestOptions = {},
  ): Promise<T> {
    return this.parse(schema, await this.send(method, path, options));
  }

  private async send(
    method: string,
    path: string,
    options: RequestOptions = {},
  ): Promise<Response> {
    const headers: Record<string, string> = {};
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    if (options.joinCode) headers['X-Space-Join'] = options.joinCode;
    if (options.deviceToken) headers.Authorization = `Bearer ${options.deviceToken}`;
    try {
      const request = options.forConsole ? this.options.console.fetch : this.options.fetch;
      return await request(`${this.options.server}/api/v1/space${path}`, {
        method,
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        redirect: 'error',
        credentials: options.forConsole ? 'include' : 'omit',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      throw new EnterpriseError('NETWORK', error instanceof Error ? error.message : String(error));
    }
  }

  private async parse<T>(schema: z.ZodType<T>, response: Response): Promise<T> {
    if (!response.ok) return this.fail(response);
    const parsed = schema.safeParse(await readJson(response));
    if (!parsed.success) throw new EnterpriseError('BAD_RESPONSE');
    return parsed.data;
  }

  private async fail(response: Response): Promise<never> {
    const parsed = serverErrorSchema.safeParse(await readJson(response));
    if (!parsed.success) {
      throw new EnterpriseError('BAD_RESPONSE', `HTTP ${response.status}`, response.status);
    }
    throw new EnterpriseError(parsed.data.code, parsed.data.message, response.status);
  }
}

interface RequestOptions {
  readonly joinCode?: string;
  readonly deviceToken?: string;
  readonly body?: unknown;
  /** Sent from the embedded console's session, which then holds the cookies. */
  readonly forConsole?: boolean;
}
