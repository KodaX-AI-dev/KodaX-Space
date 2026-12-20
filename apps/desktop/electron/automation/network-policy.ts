// Tiered network security policy (Q3 Option B), DNS pinning, and safe HTTP fetch for F097 (T5).

import { lookup as nodeDnsLookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net, { isIP } from 'node:net';
import tls from 'node:tls';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import {
  classifyIpTier,
  classifyTargetUrl,
  isCloudMetadataHostname,
  isLocalOrLanUrl,
  validateAutomationHttpUrl,
  type AutomationErrorKindT,
  type TargetUrlClass,
} from '@kodax-space/space-ipc-schema';

export { classifyIpTier, classifyTargetUrl, isLocalOrLanUrl, validateAutomationHttpUrl };

export const PROBE_TIMEOUT_MS = 15_000;
export const MAX_DATA_WATCH_BODY_BYTES = 512 * 1024;
export const MAX_FEED_BODY_BYTES = 2 * 1024 * 1024;
export const MAX_REDIRECTS = 5;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const AUTH_URL_PATH_RE =
  /(?:^|\/)(?:login|log-in|signin|sign-in|auth|oauth|oauth2|sso|passport|saml|cas|session\/new|account\/login|accounts\/login|servicelogin|challenge|captcha|verify)(?:[/?#]|$)/i;
const AUTH_URL_HOST_RE = /(?:^|\.)(?:login|signin|auth|sso|passport|accounts|id|oauth)\./i;
const AUTH_QUERY_RETURN_RE = /(?:^|[?&])(?:return_to|redirect_uri|next|continue)=/;

export interface AutomationDnsRecord {
  readonly address: string;
  readonly family: 4 | 6;
}

export interface AutomationHttpRequest {
  readonly url: URL;
  readonly pinned: AutomationDnsRecord;
  readonly headers: Readonly<Record<string, string>>;
  readonly timeoutMs: number;
  readonly maxBodyBytes: number;
  readonly signal?: AbortSignal;
}

export interface AutomationHttpResponse {
  readonly ok: true;
  readonly statusCode: number;
  readonly headers: Readonly<Record<string, string | readonly string[] | undefined>>;
  readonly body: string;
}

export interface AutomationHttpError {
  readonly ok: false;
  readonly errorKind: 'transient' | 'policy';
  readonly error: string;
}

export type AutomationHttpResult = AutomationHttpResponse | AutomationHttpError;

export interface AutomationNetworkClient {
  readonly dnsLookup?: (hostname: string) => Promise<readonly AutomationDnsRecord[]>;
  readonly httpRequest?: (req: AutomationHttpRequest) => Promise<AutomationHttpResult>;
}

export interface SafeFetchOptions {
  readonly etag?: string;
  readonly lastModified?: string;
  readonly accept?: string;
  readonly timeoutMs?: number;
  readonly maxBodyBytes?: number;
  readonly networkClient?: AutomationNetworkClient;
  readonly signal?: AbortSignal;
  readonly clock?: () => number;
}

export type SafeFetchResult =
  | {
      readonly ok: true;
      readonly notModified: boolean;
      readonly statusCode: number;
      readonly headers: Readonly<Record<string, string>>;
      readonly body: string;
      readonly finalUrl: string;
      readonly crossHostRedirected: boolean;
    }
  | {
      readonly ok: false;
      readonly errorKind: AutomationErrorKindT;
      readonly statusCode?: number;
      readonly error: string;
    };

function normalizeHeaders(
  headers: Readonly<Record<string, string | readonly string[] | undefined>>,
): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    const lower = k.toLowerCase();
    if (lower === 'set-cookie' || lower === 'set-cookie2' || v === undefined) continue;
    clean[lower] = Array.isArray(v) ? v.join(', ') : String(v);
  }
  return clean;
}

export function sanitizeCacheHeader(raw: string | undefined): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 256 || /[\x00-\x1f\x7f-\uffff]/.test(trimmed)) return undefined;
  return trimmed;
}

function stripWww(hostname: string): string {
  const lower = hostname.toLowerCase();
  return lower.startsWith('www.') ? lower.slice(4) : lower;
}

function effectivePort(url: URL): string {
  if (url.port) return url.port;
  return url.protocol === 'https:' ? '443' : '80';
}

function isSameHost(a: URL, b: URL): boolean {
  return stripWww(a.hostname) === stripWww(b.hostname) && effectivePort(a) === effectivePort(b);
}

export function looksLikeAuthUrl(url: URL): boolean {
  if (AUTH_URL_HOST_RE.test(url.hostname)) return true;
  if (AUTH_URL_PATH_RE.test(url.pathname)) return true;
  const search = url.search.toLowerCase();
  return AUTH_QUERY_RETURN_RE.test(search) && /(?:login|signin|auth|sso)/i.test(url.pathname + search);
}

function isIpAllowedForSegment(ip: string, segment: 'public' | 'local_or_lan'): boolean {
  const tier = classifyIpTier(ip);
  if (tier === 'invalid' || tier === 'tier0') return false;
  if (segment === 'public') return tier === 'public';
  return tier === 'tier1' || tier === 'tier2';
}

function isHostnameAllowedForSegment(hostname: string, segment: 'public' | 'local_or_lan'): boolean {
  const lower = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!lower || isCloudMetadataHostname(lower)) return false;
  const localHost =
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal');
  if (segment === 'public' && localHost) return false;
  return true;
}

async function defaultDnsLookup(hostname: string): Promise<readonly AutomationDnsRecord[]> {
  const records = await nodeDnsLookup(hostname, { all: true, verbatim: true });
  return records.map((rec) => ({
    address: rec.address,
    family: rec.family === 6 ? 6 : 4,
  }));
}

export async function resolveAndVerifyHost(
  hostname: string,
  segment: 'public' | 'local_or_lan',
  dnsLookup: (host: string) => Promise<readonly AutomationDnsRecord[]> = defaultDnsLookup,
): Promise<
  | { readonly ok: true; readonly pinned: AutomationDnsRecord }
  | { readonly ok: false; readonly errorKind: 'policy' | 'transient'; readonly error: string }
> {
  const cleanHost = hostname.trim().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!isHostnameAllowedForSegment(cleanHost, segment)) {
    return { ok: false, errorKind: 'policy', error: `Network policy blocked host: ${cleanHost}` };
  }
  const literalVersion = isIP(cleanHost);
  if (literalVersion === 4 || literalVersion === 6) {
    if (!isIpAllowedForSegment(cleanHost, segment)) {
      return {
        ok: false,
        errorKind: 'policy',
        error: `Network policy blocked IP address: ${cleanHost}`,
      };
    }
    return { ok: true, pinned: { address: cleanHost, family: literalVersion } };
  }

  let records: readonly AutomationDnsRecord[];
  try {
    records = await dnsLookup(cleanHost);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return { ok: false, errorKind: 'transient', error: `DNS lookup failed for ${cleanHost}: ${detail}` };
  }
  if (records.length === 0) {
    return { ok: false, errorKind: 'transient', error: `DNS returned no records for ${cleanHost}` };
  }
  for (const record of records) {
    if (!isIpAllowedForSegment(record.address, segment)) {
      return {
        ok: false,
        errorKind: 'policy',
        error: `Network policy blocked resolved address (${cleanHost} -> ${record.address})`,
      };
    }
  }
  return { ok: true, pinned: records[0]! };
}

function createPinnedSocket(req: AutomationHttpRequest): net.Socket {
  const cleanHost = req.url.hostname.replace(/^\[|\]$/g, '');
  const port = Number(req.url.port || (req.url.protocol === 'https:' ? 443 : 80));
  const isHttps = req.url.protocol === 'https:';
  const servername = isHttps && isIP(cleanHost) === 0 ? cleanHost : undefined;

  const tcpSocket = net.connect({
    host: req.pinned.address,
    family: req.pinned.family,
    port,
  });

  const socket: net.Socket = isHttps
    ? tls.connect({
        socket: tcpSocket,
        ...(servername ? { servername } : {}),
        minVersion: 'TLSv1.2',
        checkServerIdentity: (_host, cert) => tls.checkServerIdentity(servername ?? cleanHost, cert),
      })
    : tcpSocket;

  socket.once(isHttps ? 'secureConnect' : 'connect', () => {
    const remote = socket.remoteAddress;
    if (remote && remote.replace(/^::ffff:/i, '') !== req.pinned.address.replace(/^::ffff:/i, '')) {
      socket.destroy(
        Object.assign(new Error(`Pinned IP mismatch (${remote} !== ${req.pinned.address})`), {
          code: 'E_PINNED_ADDRESS_MISMATCH',
        }),
      );
    }
  });
  return socket;
}

function readResponseBody(
  res: http.IncomingMessage,
  req: http.ClientRequest,
  maxBodyBytes: number,
  finish: (result: AutomationHttpResult) => void,
): void {
  const statusCode = res.statusCode ?? 0;
  const resHeaders = normalizeHeaders(res.headers);
  if (REDIRECT_STATUSES.has(statusCode) || statusCode === 304) {
    res.resume();
    finish({ ok: true, statusCode, headers: resHeaders, body: '' });
    return;
  }

  const encoding = (resHeaders['content-encoding'] ?? '').toLowerCase().trim();
  const compressed = encoding === 'gzip' || encoding === 'x-gzip' || encoding === 'deflate' || encoding === 'br';
  const declared = Number(resHeaders['content-length']);
  if (Number.isFinite(declared) && declared > (compressed ? maxBodyBytes * 2 : maxBodyBytes)) {
    res.destroy();
    req.destroy();
    finish({ ok: false, errorKind: 'policy', error: `Response exceeded ${Math.round(maxBodyBytes / 1024)} KiB limit.` });
    return;
  }

  const stream: NodeJS.ReadableStream = compressed
    ? res.pipe(encoding === 'br' ? createBrotliDecompress() : encoding === 'deflate' ? createInflate() : createGunzip())
    : res;

  const chunks: Buffer[] = [];
  let bytes = 0;
  let stopped = false;

  const failStream = (errorKind: 'transient' | 'policy', error: string): void => {
    if (stopped) return;
    stopped = true;
    res.destroy();
    req.destroy();
    finish({ ok: false, errorKind, error });
  };

  res.on('error', (err) => failStream('transient', `Response stream error: ${err.message}`));
  if (stream !== res) {
    stream.on('error', (err: Error) => failStream('transient', `Decompression error: ${err.message}`));
  }
  stream.on('data', (chunk: Buffer) => {
    if (stopped) return;
    bytes += chunk.length;
    if (bytes > maxBodyBytes) {
      failStream('policy', `Response exceeded ${Math.round(maxBodyBytes / 1024)} KiB limit.`);
      return;
    }
    chunks.push(chunk);
  });
  stream.on('end', () => {
    if (stopped) return;
    const body = Buffer.concat(chunks).toString('utf8');
    finish({ ok: true, statusCode, headers: resHeaders, body });
  });
}

export function sendPinnedHttpRequest(reqSpec: AutomationHttpRequest): Promise<AutomationHttpResult> {
  return new Promise((resolve) => {
    const transport = reqSpec.url.protocol === 'https:' ? https : http;
    let settled = false;
    let clientReq: http.ClientRequest | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const onAbort = (): void => {
      clientReq?.destroy();
      finish({ ok: false, errorKind: 'transient', error: 'Probe request aborted.' });
    };

    const finish = (result: AutomationHttpResult): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      reqSpec.signal?.removeEventListener('abort', onAbort);
      resolve(result);
    };

    if (reqSpec.signal?.aborted) {
      finish({ ok: false, errorKind: 'transient', error: 'Probe request aborted.' });
      return;
    }
    reqSpec.signal?.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => {
      clientReq?.destroy();
      finish({
        ok: false,
        errorKind: 'transient',
        error: `Probe request timed out after ${Math.round(reqSpec.timeoutMs / 1000)}s.`,
      });
    }, Math.max(50, reqSpec.timeoutMs));

    const cleanHost = reqSpec.url.hostname.replace(/^\[|\]$/g, '');
    const port = Number(reqSpec.url.port || (reqSpec.url.protocol === 'https:' ? 443 : 80));

    // Omit `agent` intentionally so Node always invokes request-level createConnection.
    clientReq = transport.request(
      {
        protocol: reqSpec.url.protocol,
        hostname: cleanHost,
        port,
        path: reqSpec.url.pathname + reqSpec.url.search,
        method: 'GET',
        headers: { ...reqSpec.headers, connection: 'close' },
        createConnection: () => createPinnedSocket(reqSpec),
      },
      (res) => readResponseBody(res, clientReq!, reqSpec.maxBodyBytes, finish),
    );
    clientReq.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'E_PINNED_ADDRESS_MISMATCH') {
        finish({ ok: false, errorKind: 'policy', error: err.message });
        return;
      }
      finish({ ok: false, errorKind: 'transient', error: `Network request failed: ${err.code ?? err.message}` });
    });
    clientReq.end();
  });
}

function checkRedirectPolicy(
  originalUrl: URL,
  currentUrl: URL,
  nextUrl: URL,
  initialSegment: 'public' | 'local_or_lan',
  statusCode: number,
): SafeFetchResult | null {
  const nextClass: TargetUrlClass = classifyTargetUrl(nextUrl.href);
  if (nextClass === 'invalid' || nextClass === 'tier0') {
    return {
      ok: false,
      errorKind: 'policy',
      statusCode,
      error: `Redirect to restricted target blocked: ${nextUrl.hostname}`,
    };
  }
  if (initialSegment === 'public' && nextClass === 'local_or_lan') {
    return {
      ok: false,
      errorKind: 'policy',
      statusCode,
      error: `Cross-segment redirect from public to local/LAN target blocked: ${nextUrl.hostname}`,
    };
  }
  const hostChanged = !isSameHost(currentUrl, nextUrl);
  if (hostChanged && looksLikeAuthUrl(nextUrl)) {
    return {
      ok: false,
      errorKind: 'auth',
      statusCode,
      error: `Cross-host redirect to authentication page detected (${nextUrl.host}${nextUrl.pathname}).`,
    };
  }
  if (!hostChanged && looksLikeAuthUrl(nextUrl) && !looksLikeAuthUrl(originalUrl)) {
    return {
      ok: false,
      errorKind: 'auth',
      statusCode,
      error: `Redirect to authentication page detected (${nextUrl.pathname}).`,
    };
  }
  if (initialSegment === 'local_or_lan' && nextClass !== 'local_or_lan') {
    return {
      ok: false,
      errorKind: 'policy',
      statusCode,
      error: `Cross-segment redirect from local/LAN to external host blocked: ${nextUrl.hostname}`,
    };
  }
  return null;
}

function classifyHttpStatus(
  statusCode: number,
  headers: Record<string, string>,
  body: string,
  finalUrl: string,
  crossHostRedirected: boolean,
): SafeFetchResult {
  if (statusCode === 304) {
    return { ok: true, notModified: true, statusCode: 304, headers, body: '', finalUrl, crossHostRedirected };
  }
  if (statusCode === 401 || statusCode === 403) {
    return {
      ok: false,
      errorKind: 'auth',
      statusCode,
      error: `Target returned HTTP ${statusCode} (authentication required or forbidden).`,
    };
  }
  if (statusCode < 200 || statusCode >= 300) {
    return {
      ok: false,
      errorKind: 'transient',
      statusCode,
      error: `Target returned HTTP ${statusCode}.`,
    };
  }
  return { ok: true, notModified: false, statusCode, headers, body, finalUrl, crossHostRedirected };
}

export async function safeNetworkFetch(
  rawUrl: string,
  options: SafeFetchOptions = {},
): Promise<SafeFetchResult> {
  const validated = validateAutomationHttpUrl(rawUrl);
  if (!validated.ok) {
    return { ok: false, errorKind: 'policy', error: validated.message };
  }
  const initialClass = classifyTargetUrl(validated.value);
  if (initialClass === 'invalid' || initialClass === 'tier0') {
    return {
      ok: false,
      errorKind: 'policy',
      error: `Tier 0 or invalid target URL permanently blocked: ${rawUrl}`,
    };
  }

  const clock = options.clock ?? (() => Date.now());
  const timeoutMs = options.timeoutMs ?? PROBE_TIMEOUT_MS;
  const maxBodyBytes = options.maxBodyBytes ?? MAX_DATA_WATCH_BODY_BYTES;
  const dnsLookup = options.networkClient?.dnsLookup ?? defaultDnsLookup;
  const httpRequest = options.networkClient?.httpRequest ?? sendPinnedHttpRequest;
  const deadline = clock() + timeoutMs;

  const originalUrl = new URL(validated.value);
  let currentUrl = originalUrl;
  let crossHostRedirected = false;
  let hops = 0;
  let pinned: AutomationDnsRecord | null = null;
  const safeEtag = sanitizeCacheHeader(options.etag);
  const safeLastModified = sanitizeCacheHeader(options.lastModified);

  while (true) {
    const remaining = deadline - clock();
    if (remaining <= 0) {
      return { ok: false, errorKind: 'transient', error: `Probe timed out after ${Math.round(timeoutMs / 1000)}s.` };
    }
    if (!pinned) {
      const resolved = await resolveAndVerifyHost(currentUrl.hostname, initialClass, dnsLookup);
      if (!resolved.ok) return resolved;
      pinned = resolved.pinned;
    }

    const headers: Record<string, string> = {
      'user-agent': 'KodaX-Space-Automation/0.2 (+read-only-probe)',
      accept: options.accept ?? '*/*',
      'accept-encoding': 'gzip, deflate, br',
    };
    if (!crossHostRedirected) {
      if (safeEtag) headers['if-none-match'] = safeEtag;
      if (safeLastModified) headers['if-modified-since'] = safeLastModified;
    }

    const response = await httpRequest({
      url: currentUrl,
      pinned,
      headers,
      timeoutMs: remaining,
      maxBodyBytes,
      signal: options.signal,
    });
    if (!response.ok) return response;

    const resHeaders = normalizeHeaders(response.headers);
    if (REDIRECT_STATUSES.has(response.statusCode)) {
      const location = resHeaders.location;
      if (!location) {
        return {
          ok: false,
          errorKind: 'transient',
          statusCode: response.statusCode,
          error: `Received HTTP ${response.statusCode} redirect without Location header.`,
        };
      }
      hops += 1;
      if (hops > MAX_REDIRECTS) {
        return {
          ok: false,
          errorKind: 'policy',
          statusCode: response.statusCode,
          error: `Redirect limit exceeded (max ${MAX_REDIRECTS} hops).`,
        };
      }
      let nextUrl: URL;
      try {
        nextUrl = new URL(location, currentUrl);
      } catch {
        return { ok: false, errorKind: 'policy', statusCode: response.statusCode, error: 'Invalid redirect URL.' };
      }
      const blocked = checkRedirectPolicy(originalUrl, currentUrl, nextUrl, initialClass, response.statusCode);
      if (blocked) return blocked;
      if (!isSameHost(currentUrl, nextUrl)) crossHostRedirected = true;
      if (nextUrl.hostname.toLowerCase() !== currentUrl.hostname.toLowerCase()) {
        const nextResolved = await resolveAndVerifyHost(nextUrl.hostname, initialClass, dnsLookup);
        if (!nextResolved.ok) return nextResolved;
        pinned = nextResolved.pinned;
      }
      currentUrl = nextUrl;
      continue;
    }

    return classifyHttpStatus(
      response.statusCode,
      resHeaders,
      response.body,
      currentUrl.href,
      crossHostRedirected,
    );
  }
}
