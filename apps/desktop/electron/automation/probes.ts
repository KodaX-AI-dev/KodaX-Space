// Deterministic 0-Token feed & data_watch probes with Liveness sentinel for F097 (T5).

import { createHash } from 'node:crypto';
import {
  validateSafeJsonPath,
  validateSafeRegexPattern,
  type AutomationErrorKindT,
  type AutomationTriggerT,
  type FeedFilterT,
} from '@kodax-space/space-ipc-schema';
import { formatFencedDelta } from './file-streams.js';
import {
  MAX_DATA_WATCH_BODY_BYTES,
  MAX_FEED_BODY_BYTES,
  PROBE_TIMEOUT_MS,
  safeNetworkFetch,
  sanitizeCacheHeader,
  type AutomationNetworkClient,
} from './network-policy.js';
import type { AutomationTriggerState } from './store.js';

export type FeedTriggerT = Extract<AutomationTriggerT, { kind: 'feed' }>;
export type DataWatchTriggerT = Extract<AutomationTriggerT, { kind: 'data_watch' }>;
export type NetworkTriggerT = FeedTriggerT | DataWatchTriggerT;

export const MAX_SEEN_IDS = 200;
export const MAX_FEED_ITEMS_PARSED = 500;
export const MAX_DELTA_FEED_ITEMS = 20;
export const MAX_TRANSIENT_BACKOFF_SECONDS = 6 * 3600;
export const SCHEMA_DRIFT_RECHECK_MS = 60_000;
export const TRANSIENT_WARNING_THRESHOLD = 5;

const HTML_START_RE = /^\s*(?:<!doctype\s+html\b|<html\b)/i;
const PASSWORD_INPUT_RE = /<input\b[^>]*\btype\s*=\s*["']?password["']?/i;
const LOGIN_FORM_RE =
  /<form\b[^>]*(?:action|id|name|class)\s*=\s*["'][^"']*(?:login|signin|sign-in|log-in|auth|sso|passport)/i;
const LOGIN_TITLE_RE =
  /<title\b[^>]*>[^<]*(?:sign\s*in|log\s*in|\blogin\b|登录|登陆|统一身份认证|身份验证|single\s+sign-on|\bsso\b|access\s+denied|attention\s+required|just\s+a\s+moment)/i;
const WAF_CHALLENGE_RE =
  /(?:cf-browser-verification|cf-challenge|challenge-platform|__cf_chl_|checking\s+your\s+browser|g-recaptcha|h-captcha|cf-turnstile|please\s+verify\s+you\s+are\s+(?:a\s+)?human|人机验证|安全验证|请先登录|请登录后继续)/i;
const CLEAN_NUMERIC_RE = /^-?\d+(?:\.\d+)?$/;

export interface FeedItem {
  readonly id: string;
  readonly itemKey: string;
  readonly title: string;
  readonly link: string;
  readonly published: string;
  readonly summary: string;
}

export interface FeedCursor {
  readonly v: 1;
  readonly kind: 'feed';
  readonly seenIds: readonly string[];
  readonly etag?: string;
  readonly lastModified?: string;
  readonly currentIntervalSeconds?: number;
}

export interface DataWatchCursor {
  readonly v: 1;
  readonly kind: 'data_watch';
  readonly lastHash?: string;
  readonly lastValue?: string;
  readonly lastNumeric?: number;
  readonly etag?: string;
  readonly lastModified?: string;
  readonly currentIntervalSeconds?: number;
}

export type NetworkProbeResult =
  | {
      readonly ok: true;
      readonly baseline: boolean;
      readonly matched: boolean;
      readonly zeroTokenQuiet: boolean;
      readonly summary: string;
      readonly delta?: string;
      readonly nextCursor: string;
      readonly reportedItemKeys?: readonly string[];
    }
  | {
      readonly ok: false;
      readonly errorKind: AutomationErrorKindT;
      readonly error: string;
    };

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function isAlwaysWake(gateMode: FeedTriggerT['gateMode']): boolean {
  return gateMode === 'always_wake' || gateMode === 'always';
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => {
      const cp = Number.parseInt(hex, 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const cp = Number.parseInt(dec, 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&');
}

function stripTagsAndNormalize(raw: string): string {
  if (!raw) return '';
  return decodeXmlEntities(raw)
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function deriveFeedItemKey(id: string, link: string, title: string): string {
  const basis = id.trim() || link.trim() || title.trim();
  return `feed:${sha256(basis).slice(0, 32)}`;
}

function extractXmlTagText(block: string, tagNames: readonly string[]): string {
  for (const tag of tagNames) {
    const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, 'i');
    const match = re.exec(block);
    if (match?.[1] !== undefined) {
      return match[1].trim();
    }
  }
  return '';
}

function extractAtomLink(block: string): string {
  const linkRe = /<link\b([^>]*)\/?>/gi;
  let fallback = '';
  let match: RegExpExecArray | null;
  while ((match = linkRe.exec(block)) !== null) {
    const attrs = match[1] ?? '';
    const hrefMatch = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
    const href = decodeXmlEntities(hrefMatch?.[1] ?? hrefMatch?.[2] ?? '').trim();
    if (!href) continue;
    const relMatch = /\brel\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
    const rel = (relMatch?.[1] ?? relMatch?.[2] ?? '').toLowerCase().trim();
    if (!rel || rel === 'alternate') return href;
    if (!fallback) fallback = href;
  }
  return fallback;
}

function buildNormalizedFeedItem(fields: {
  readonly rawId: string;
  readonly rawTitle: string;
  readonly rawLink: string;
  readonly rawPublished: string;
  readonly rawSummary: string;
}): FeedItem {
  const title = stripTagsAndNormalize(fields.rawTitle);
  const link = decodeXmlEntities(fields.rawLink).trim();
  const published = stripTagsAndNormalize(fields.rawPublished);
  const summary = stripTagsAndNormalize(fields.rawSummary);
  const rawId = decodeXmlEntities(fields.rawId).trim();
  const id = rawId || link || sha256(`${title}\0${published}\0${summary.slice(0, 120)}`);
  return {
    id,
    itemKey: deriveFeedItemKey(id, link, title),
    title,
    link,
    published,
    summary,
  };
}

function parseJsonFeed(body: string): { readonly ok: true; readonly items: FeedItem[] } | { readonly ok: false; readonly error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch (err) {
    return { ok: false, error: `Invalid JSON feed: ${err instanceof Error ? err.message : String(err)}` };
  }
  if (typeof parsed !== 'object' || parsed === null || !Array.isArray((parsed as { items?: unknown }).items)) {
    return { ok: false, error: 'JSON feed missing items array.' };
  }
  const rawItems = (parsed as { items: unknown[] }).items.slice(0, MAX_FEED_ITEMS_PARSED);
  const items: FeedItem[] = [];
  for (const entry of rawItems) {
    if (typeof entry !== 'object' || entry === null) continue;
    const rec = entry as Record<string, unknown>;
    items.push(
      buildNormalizedFeedItem({
        rawId: rec.id != null ? String(rec.id) : '',
        rawTitle: rec.title != null ? String(rec.title) : '',
        rawLink: String(rec.url ?? rec.external_url ?? ''),
        rawPublished: String(rec.date_published ?? rec.date_modified ?? ''),
        rawSummary: String(rec.content_text ?? rec.summary ?? rec.content_html ?? ''),
      }),
    );
  }
  return { ok: true, items };
}

export function parseFeedDocument(
  rawBody: string,
  contentType = '',
): { readonly ok: true; readonly items: FeedItem[] } | { readonly ok: false; readonly error: string } {
  const body = rawBody.replace(/^\uFEFF/, '').trim();
  if (!body) return { ok: false, error: 'Feed response body is empty.' };
  if (/json/i.test(contentType) || body.startsWith('{')) {
    return parseJsonFeed(body);
  }

  const isAtom = /<feed(?:\s[^>]*)?>/i.test(body);
  const isRss = /<(?:rss|rdf:rdf)(?:\s[^>]*)?>/i.test(body);
  if (!isAtom && !isRss) {
    return { ok: false, error: 'Response is not a valid RSS 2.0 or Atom XML feed.' };
  }

  const items: FeedItem[] = [];
  const blockRe = isAtom ? /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi : /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;
  while ((match = blockRe.exec(body)) !== null && items.length < MAX_FEED_ITEMS_PARSED) {
    const block = match[1] ?? '';
    if (isAtom) {
      items.push(
        buildNormalizedFeedItem({
          rawId: extractXmlTagText(block, ['id', 'yt:videoId']),
          rawTitle: extractXmlTagText(block, ['title']),
          rawLink: extractAtomLink(block) || extractXmlTagText(block, ['link']),
          rawPublished: extractXmlTagText(block, ['published', 'updated']),
          rawSummary: extractXmlTagText(block, ['summary', 'content', 'media:description']),
        }),
      );
    } else {
      items.push(
        buildNormalizedFeedItem({
          rawId: extractXmlTagText(block, ['guid']),
          rawTitle: extractXmlTagText(block, ['title']),
          rawLink: extractXmlTagText(block, ['link']),
          rawPublished: extractXmlTagText(block, ['pubDate', 'dc:date']),
          rawSummary: extractXmlTagText(block, ['content:encoded', 'description']),
        }),
      );
    }
  }
  return { ok: true, items };
}

export function detectLivenessIssue(params: {
  readonly statusCode: number;
  readonly body: string;
  readonly contentType: string;
  readonly kind: 'feed' | 'data_watch';
  readonly extractKind?: DataWatchTriggerT['extract']['kind'];
  readonly crossHostRedirected: boolean;
  readonly liveness?: DataWatchTriggerT['liveness'];
}): { readonly ok: true } | { readonly ok: false; readonly errorKind: 'auth'; readonly error: string } {
  const { statusCode, body, contentType, kind, extractKind, crossHostRedirected, liveness } = params;

  if (liveness?.expectedStatus?.length && !liveness.expectedStatus.includes(statusCode)) {
    return {
      ok: false,
      errorKind: 'auth',
      error: `Liveness sentinel blocked unexpected HTTP ${statusCode}.`,
    };
  }
  if (liveness?.rejectPatterns?.length) {
    const lowerBody = body.toLowerCase();
    for (const pat of liveness.rejectPatterns) {
      if (lowerBody.includes(pat.toLowerCase())) {
        return {
          ok: false,
          errorKind: 'auth',
          error: `Liveness sentinel matched reject pattern: "${pat}".`,
        };
      }
    }
  }
  if (WAF_CHALLENGE_RE.test(body)) {
    return {
      ok: false,
      errorKind: 'auth',
      error: 'Liveness sentinel detected WAF, Cloudflare, or CAPTCHA challenge page.',
    };
  }
  const isHtml = /text\/html|application\/xhtml\+xml/i.test(contentType) || HTML_START_RE.test(body);
  if (isHtml && (PASSWORD_INPUT_RE.test(body) || LOGIN_FORM_RE.test(body) || LOGIN_TITLE_RE.test(body))) {
    return {
      ok: false,
      errorKind: 'auth',
      error: 'Liveness sentinel detected login or authentication HTML page on HTTP 200.',
    };
  }
  if (crossHostRedirected && isHtml && (kind === 'feed' || extractKind === 'json_path')) {
    return {
      ok: false,
      errorKind: 'auth',
      error: 'Liveness sentinel blocked cross-host redirect landing on an HTML page.',
    };
  }
  if (liveness?.expectContains && !body.includes(liveness.expectContains)) {
    return {
      ok: false,
      errorKind: 'auth',
      error: `Liveness sentinel missing expected marker: "${liveness.expectContains}".`,
    };
  }
  return { ok: true };
}

function matchesFeedFilter(item: FeedItem, filter: FeedFilterT | undefined): boolean {
  if (!filter) return true;
  const combined = `${item.title}\n${item.summary}`.toLowerCase();
  if (filter.excludeKeywords?.length) {
    if (filter.excludeKeywords.some((kw) => combined.includes(kw.toLowerCase()))) return false;
  }
  if (filter.includeKeywords?.length) {
    if (!filter.includeKeywords.some((kw) => combined.includes(kw.toLowerCase()))) return false;
  }
  return true;
}

function parseFeedCursor(raw: string | undefined): FeedCursor | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const obj = parsed as Record<string, unknown>;
    if (obj.kind !== 'feed') return null;
    const seenIds = Array.isArray(obj.seenIds)
      ? obj.seenIds.filter((x): x is string => typeof x === 'string').slice(0, MAX_SEEN_IDS)
      : [];
    return {
      v: 1,
      kind: 'feed',
      seenIds,
      ...(typeof obj.etag === 'string' ? { etag: obj.etag } : {}),
      ...(typeof obj.lastModified === 'string' ? { lastModified: obj.lastModified } : {}),
      ...(typeof obj.currentIntervalSeconds === 'number' && Number.isFinite(obj.currentIntervalSeconds)
        ? { currentIntervalSeconds: obj.currentIntervalSeconds }
        : {}),
    };
  } catch {
    return null;
  }
}

function parseDataWatchCursor(raw: string | undefined): DataWatchCursor | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const obj = parsed as Record<string, unknown>;
    if (obj.kind !== 'data_watch') return null;
    return {
      v: 1,
      kind: 'data_watch',
      ...(typeof obj.lastHash === 'string' ? { lastHash: obj.lastHash } : {}),
      ...(typeof obj.lastValue === 'string' ? { lastValue: obj.lastValue } : {}),
      ...(typeof obj.lastNumeric === 'number' && Number.isFinite(obj.lastNumeric)
        ? { lastNumeric: obj.lastNumeric }
        : {}),
      ...(typeof obj.etag === 'string' ? { etag: obj.etag } : {}),
      ...(typeof obj.lastModified === 'string' ? { lastModified: obj.lastModified } : {}),
      ...(typeof obj.currentIntervalSeconds === 'number' && Number.isFinite(obj.currentIntervalSeconds)
        ? { currentIntervalSeconds: obj.currentIntervalSeconds }
        : {}),
    };
  } catch {
    return null;
  }
}

function nextAdaptiveInterval(
  trigger: NetworkTriggerT,
  currentInterval: number | undefined,
  matched: boolean,
): number {
  const base = Math.max(60, trigger.intervalSeconds);
  const max = Math.max(base, trigger.maxIntervalSeconds ?? base);
  if (matched || max <= base) return base;
  const cur = currentInterval && currentInterval >= base ? currentInterval : base;
  return Math.min(max, cur * 2);
}

function buildFeedDeltaText(url: string, items: readonly FeedItem[]): string {
  const clipped = items.slice(0, MAX_DELTA_FEED_ITEMS);
  const header = `[Feed Trigger] ${url} — ${items.length} new matching item(s)${
    items.length > clipped.length ? ` (showing first ${clipped.length})` : ''
  }`;
  const lines = clipped.map((it, idx) => {
    const title = it.title || '(untitled)';
    const parts = [`${idx + 1}. ${title}${it.published ? ` (${it.published})` : ''}`];
    if (it.link) parts.push(`   Link: ${it.link}`);
    if (it.summary) parts.push(`   Summary: ${it.summary.slice(0, 500)}`);
    return parts.join('\n');
  });
  return formatFencedDelta([header, ...lines].join('\n'));
}

export async function probeFeedTrigger(params: {
  readonly trigger: FeedTriggerT;
  readonly previousCursor?: string;
  readonly reportedItemKeys?: ReadonlySet<string>;
  readonly dryRun?: boolean;
  readonly networkClient?: AutomationNetworkClient;
  readonly clock?: () => number;
  readonly signal?: AbortSignal;
}): Promise<NetworkProbeResult> {
  const { trigger, dryRun = false, reportedItemKeys } = params;
  const prevCursor = parseFeedCursor(params.previousCursor);
  const fetched = await safeNetworkFetch(trigger.url, {
    etag: prevCursor?.etag,
    lastModified: prevCursor?.lastModified,
    accept: 'application/atom+xml, application/rss+xml, application/feed+json, application/xml, text/xml;q=0.9, */*;q=0.1',
    timeoutMs: PROBE_TIMEOUT_MS,
    maxBodyBytes: MAX_FEED_BODY_BYTES,
    networkClient: params.networkClient,
    clock: params.clock,
    signal: params.signal,
  });
  if (!fetched.ok) {
    return { ok: false, errorKind: fetched.errorKind, error: fetched.error };
  }

  const nextEtag = sanitizeCacheHeader(fetched.headers.etag) ?? prevCursor?.etag;
  const nextLastModified = sanitizeCacheHeader(fetched.headers['last-modified']) ?? prevCursor?.lastModified;

  if (fetched.notModified) {
    const wake = isAlwaysWake(trigger.gateMode);
    const nextCursorObj: FeedCursor = {
      v: 1,
      kind: 'feed',
      seenIds: prevCursor?.seenIds ?? [],
      ...(nextEtag ? { etag: nextEtag } : {}),
      ...(nextLastModified ? { lastModified: nextLastModified } : {}),
      currentIntervalSeconds: nextAdaptiveInterval(trigger, prevCursor?.currentIntervalSeconds, wake),
    };
    if (wake) {
      const delta = formatFencedDelta(
        `[Feed Trigger · Always Wake] ${trigger.url} returned HTTP 304 Not Modified (no new items).`,
      );
      return {
        ok: true,
        baseline: false,
        matched: true,
        zeroTokenQuiet: false,
        summary: 'Feed unchanged (HTTP 304; always_wake enabled).',
        delta,
        nextCursor: JSON.stringify(nextCursorObj),
      };
    }
    return {
      ok: true,
      baseline: false,
      matched: false,
      zeroTokenQuiet: true,
      summary: 'Feed unchanged (HTTP 304 Not Modified).',
      nextCursor: JSON.stringify(nextCursorObj),
    };
  }

  const contentType = fetched.headers['content-type'] ?? '';
  const liveness = detectLivenessIssue({
    statusCode: fetched.statusCode,
    body: fetched.body,
    contentType,
    kind: 'feed',
    crossHostRedirected: fetched.crossHostRedirected,
  });
  if (!liveness.ok) {
    return { ok: false, errorKind: liveness.errorKind, error: liveness.error };
  }

  const parsed = parseFeedDocument(fetched.body, contentType);
  if (!parsed.ok) {
    return { ok: false, errorKind: 'schema_drift', error: parsed.error };
  }

  const prevSeen = new Set(prevCursor?.seenIds ?? []);
  const nextSeen = [...new Set([...parsed.items.map((it) => it.id), ...(prevCursor?.seenIds ?? [])])].slice(
    0,
    MAX_SEEN_IDS,
  );

  if (!prevCursor && !dryRun) {
    const baselineCursor: FeedCursor = {
      v: 1,
      kind: 'feed',
      seenIds: nextSeen,
      ...(nextEtag ? { etag: nextEtag } : {}),
      ...(nextLastModified ? { lastModified: nextLastModified } : {}),
      currentIntervalSeconds: trigger.intervalSeconds,
    };
    return {
      ok: true,
      baseline: true,
      matched: false,
      zeroTokenQuiet: true,
      summary: `Baseline established for ${trigger.url} (${parsed.items.length} items).`,
      nextCursor: JSON.stringify(baselineCursor),
    };
  }

  const unseen = parsed.items.filter(
    (item) => !prevSeen.has(item.id) && !reportedItemKeys?.has(item.itemKey),
  );
  const matched = unseen.filter((item) => matchesFeedFilter(item, trigger.filter));
  const wake = matched.length > 0 || isAlwaysWake(trigger.gateMode);
  const nextCursorObj: FeedCursor = {
    v: 1,
    kind: 'feed',
    seenIds: nextSeen,
    ...(nextEtag ? { etag: nextEtag } : {}),
    ...(nextLastModified ? { lastModified: nextLastModified } : {}),
    currentIntervalSeconds: nextAdaptiveInterval(trigger, prevCursor?.currentIntervalSeconds, wake),
  };

  if (matched.length > 0) {
    return {
      ok: true,
      baseline: false,
      matched: true,
      zeroTokenQuiet: false,
      summary: `Detected ${matched.length} new matching feed item(s).`,
      delta: buildFeedDeltaText(trigger.url, matched),
      nextCursor: JSON.stringify(nextCursorObj),
      reportedItemKeys: matched.map((item) => item.itemKey),
    };
  }

  if (isAlwaysWake(trigger.gateMode)) {
    return {
      ok: true,
      baseline: false,
      matched: true,
      zeroTokenQuiet: false,
      summary: `No new feed items (${parsed.items.length} total; always_wake enabled).`,
      delta: formatFencedDelta(
        `[Feed Trigger · Always Wake] ${trigger.url} checked (${parsed.items.length} items, no new matches).`,
      ),
      nextCursor: JSON.stringify(nextCursorObj),
    };
  }

  return {
    ok: true,
    baseline: false,
    matched: false,
    zeroTokenQuiet: true,
    summary:
      unseen.length > 0
        ? `Skipped ${unseen.length} new feed item(s) filtered by keywords.`
        : 'No new feed items.',
    nextCursor: JSON.stringify(nextCursorObj),
  };
}

function extractJsonPathValue(
  body: string,
  expr: string,
): { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body.replace(/^\uFEFF/, ''));
  } catch (err) {
    return { ok: false, error: `JSON parse failed: ${err instanceof Error ? err.message : String(err)}` };
  }
  const pathCheck = validateSafeJsonPath(expr);
  if (!pathCheck.ok) return { ok: false, error: pathCheck.message };

  let current: unknown = parsed;
  for (const part of pathCheck.value.split('.')) {
    const segMatch = /^([A-Za-z0-9_-]+)(?:\[(\d+)\])?$/.exec(part);
    if (!segMatch) return { ok: false, error: `Invalid json_path segment: ${part}` };
    const key = segMatch[1]!;
    if (current === null || typeof current !== 'object' || Array.isArray(current)) {
      return { ok: false, error: `Path ${pathCheck.value} missing object for key ${key}.` };
    }
    if (!Object.prototype.hasOwnProperty.call(current, key)) {
      return { ok: false, error: `Path ${pathCheck.value} missing field "${key}".` };
    }
    current = (current as Record<string, unknown>)[key];
    if (segMatch[2] !== undefined) {
      const idx = Number(segMatch[2]);
      if (!Array.isArray(current) || idx < 0 || idx >= current.length) {
        return { ok: false, error: `Path ${pathCheck.value} array index [${idx}] out of bounds.` };
      }
      current = current[idx];
    }
  }
  if (current === undefined || current === null) {
    return { ok: false, error: `Path ${pathCheck.value} extracted null or undefined.` };
  }
  return { ok: true, value: current };
}

function extractDataValue(
  body: string,
  extract: DataWatchTriggerT['extract'],
): { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: string } {
  if (extract.kind === 'json_path') {
    return extractJsonPathValue(body, extract.expr);
  }
  if (extract.kind === 'regex') {
    const check = validateSafeRegexPattern(extract.expr);
    if (!check.ok) return { ok: false, error: check.message };
    const match = new RegExp(check.value).exec(body);
    if (!match) return { ok: false, error: 'Regex did not match response body.' };
    const captured = match.length > 1 && match[1] !== undefined ? match[1] : match[0];
    if (!captured || !captured.trim()) return { ok: false, error: 'Regex extracted empty value.' };
    return { ok: true, value: captured.trim() };
  }

  const cleaned = /<[^>]+>/.test(body)
    ? body
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '\n')
        .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '\n')
        .replace(/<[^>]+>/g, '\n')
    : body;
  const lines = cleaned
    .split(/\r?\n/)
    .map((line) => decodeXmlEntities(line).trim())
    .filter((line) => line.length > 0);
  const needle = extract.expr.trim();
  const filtered =
    needle && needle !== '*'
      ? lines.filter((line) => line.toLowerCase().includes(needle.toLowerCase()))
      : lines;
  if (filtered.length === 0) {
    return { ok: false, error: 'text_lines extraction returned no matching lines.' };
  }
  return { ok: true, value: filtered.join('\n') };
}

function parseNumericValue(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (CLEAN_NUMERIC_RE.test(trimmed)) {
      const n = Number(trimmed);
      return Number.isFinite(n) ? n : null;
    }
  }
  return null;
}

function evaluateDataWatchCondition(
  condition: DataWatchTriggerT['condition'],
  value: unknown,
  prevCursor: DataWatchCursor | null,
):
  | {
      readonly ok: true;
      readonly baseline: boolean;
      readonly matched: boolean;
      readonly hash: string;
      readonly numeric: number | null;
      readonly detail: string;
    }
  | { readonly ok: false; readonly errorKind: 'schema_drift'; readonly error: string } {
  const textValue = typeof value === 'string' ? value : JSON.stringify(value);
  const hash = sha256(textValue);
  const num = parseNumericValue(value);
  const op = condition.op;

  if (op === 'changed') {
    if (!prevCursor?.lastHash) {
      return { ok: true, baseline: true, matched: false, hash, numeric: num, detail: `Baseline established (${textValue.slice(0, 120)}).` };
    }
    const matched = hash !== prevCursor.lastHash;
    return {
      ok: true,
      baseline: false,
      matched,
      hash,
      numeric: num,
      detail: matched ? `Value changed (${prevCursor.lastValue ?? 'previous'} -> ${textValue.slice(0, 200)}).` : 'Value unchanged.',
    };
  }

  if (op === '>' || op === 'gt' || op === '>=' || op === 'gte' || op === '<' || op === 'lt' || op === '<=' || op === 'lte') {
    if (num === null) {
      return { ok: false, errorKind: 'schema_drift', error: `Extracted value "${textValue.slice(0, 80)}" is not numeric for ${op} comparison.` };
    }
    const target = Number(condition.value);
    const matched =
      op === '>' || op === 'gt' ? num > target
        : op === '>=' || op === 'gte' ? num >= target
          : op === '<' || op === 'lt' ? num < target
            : num <= target;
    return {
      ok: true,
      baseline: false,
      matched,
      hash,
      numeric: num,
      detail: matched ? `Value ${num} satisfied ${op} ${target}.` : `Value ${num} did not satisfy ${op} ${target}.`,
    };
  }

  if (op === '==' || op === 'eq' || op === '!=' || op === 'neq') {
    const equal = typeof condition.value === 'number' && num !== null
      ? num === condition.value
      : textValue === String(condition.value ?? '');
    const matched = op === '==' || op === 'eq' ? equal : !equal;
    return {
      ok: true,
      baseline: false,
      matched,
      hash,
      numeric: num,
      detail: matched ? `Value matched ${op} ${String(condition.value)}.` : `Value did not match ${op} ${String(condition.value)}.`,
    };
  }

  const needle = String(condition.value ?? '');
  const contains = textValue.toLowerCase().includes(needle.toLowerCase());
  const matched = op === 'contains' ? contains : !contains;
  return {
    ok: true,
    baseline: false,
    matched,
    hash,
    numeric: num,
    detail: matched ? `Extracted value matched ${op} "${needle}".` : `Extracted value did not match ${op} "${needle}".`,
  };
}

export async function probeDataWatchTrigger(params: {
  readonly trigger: DataWatchTriggerT;
  readonly previousCursor?: string;
  readonly networkClient?: AutomationNetworkClient;
  readonly clock?: () => number;
  readonly signal?: AbortSignal;
}): Promise<NetworkProbeResult> {
  const { trigger } = params;
  const prevCursor = parseDataWatchCursor(params.previousCursor);
  const fetched = await safeNetworkFetch(trigger.url, {
    etag: prevCursor?.etag,
    lastModified: prevCursor?.lastModified,
    accept: 'application/json, text/plain;q=0.9, */*;q=0.1',
    timeoutMs: PROBE_TIMEOUT_MS,
    maxBodyBytes: MAX_DATA_WATCH_BODY_BYTES,
    networkClient: params.networkClient,
    clock: params.clock,
    signal: params.signal,
  });
  if (!fetched.ok) {
    return { ok: false, errorKind: fetched.errorKind, error: fetched.error };
  }

  const nextEtag = sanitizeCacheHeader(fetched.headers.etag) ?? prevCursor?.etag;
  const nextLastModified = sanitizeCacheHeader(fetched.headers['last-modified']) ?? prevCursor?.lastModified;

  if (fetched.notModified) {
    const wake = isAlwaysWake(trigger.gateMode);
    const nextCursorObj: DataWatchCursor = {
      ...(prevCursor ?? { v: 1, kind: 'data_watch' }),
      ...(nextEtag ? { etag: nextEtag } : {}),
      ...(nextLastModified ? { lastModified: nextLastModified } : {}),
      currentIntervalSeconds: nextAdaptiveInterval(trigger, prevCursor?.currentIntervalSeconds, wake),
    };
    if (wake) {
      return {
        ok: true,
        baseline: false,
        matched: true,
        zeroTokenQuiet: false,
        summary: 'Data endpoint unchanged (HTTP 304; always_wake enabled).',
        delta: formatFencedDelta(`[Data Watch · Always Wake] ${trigger.url} returned HTTP 304 Not Modified.`),
        nextCursor: JSON.stringify(nextCursorObj),
      };
    }
    return {
      ok: true,
      baseline: false,
      matched: false,
      zeroTokenQuiet: true,
      summary: 'Data endpoint unchanged (HTTP 304 Not Modified).',
      nextCursor: JSON.stringify(nextCursorObj),
    };
  }

  const contentType = fetched.headers['content-type'] ?? '';
  const liveness = detectLivenessIssue({
    statusCode: fetched.statusCode,
    body: fetched.body,
    contentType,
    kind: 'data_watch',
    extractKind: trigger.extract.kind,
    crossHostRedirected: fetched.crossHostRedirected,
    liveness: trigger.liveness,
  });
  if (!liveness.ok) {
    return { ok: false, errorKind: liveness.errorKind, error: liveness.error };
  }

  const extracted = extractDataValue(fetched.body, trigger.extract);
  if (!extracted.ok) {
    return { ok: false, errorKind: 'schema_drift', error: extracted.error };
  }

  const evaluated = evaluateDataWatchCondition(trigger.condition, extracted.value, prevCursor);
  if (!evaluated.ok) {
    return { ok: false, errorKind: evaluated.errorKind, error: evaluated.error };
  }

  const textVal = typeof extracted.value === 'string' ? extracted.value : JSON.stringify(extracted.value);
  const wake = evaluated.matched || (!evaluated.baseline && isAlwaysWake(trigger.gateMode));
  const nextCursorObj: DataWatchCursor = {
    v: 1,
    kind: 'data_watch',
    lastHash: evaluated.hash,
    lastValue: textVal.slice(0, 500),
    ...(evaluated.numeric !== null ? { lastNumeric: evaluated.numeric } : {}),
    ...(nextEtag ? { etag: nextEtag } : {}),
    ...(nextLastModified ? { lastModified: nextLastModified } : {}),
    currentIntervalSeconds: nextAdaptiveInterval(trigger, prevCursor?.currentIntervalSeconds, wake),
  };

  if (evaluated.baseline) {
    return {
      ok: true,
      baseline: true,
      matched: false,
      zeroTokenQuiet: true,
      summary: evaluated.detail,
      nextCursor: JSON.stringify(nextCursorObj),
    };
  }

  if (wake) {
    const delta = formatFencedDelta(
      [
        `[Data Watch Trigger] ${trigger.url}`,
        `Extract: ${trigger.extract.kind}${trigger.extract.expr ? ` (${trigger.extract.expr})` : ''}`,
        `Value: ${textVal.slice(0, 2000)}`,
        `Condition: ${evaluated.detail}`,
      ].join('\n'),
    );
    return {
      ok: true,
      baseline: false,
      matched: true,
      zeroTokenQuiet: false,
      summary: evaluated.detail,
      delta,
      nextCursor: JSON.stringify(nextCursorObj),
    };
  }

  return {
    ok: true,
    baseline: false,
    matched: false,
    zeroTokenQuiet: true,
    summary: evaluated.detail,
    nextCursor: JSON.stringify(nextCursorObj),
  };
}

export function computeNetworkTransientBackoffMs(
  baseIntervalSeconds: number,
  consecutiveErrors: number,
  random: () => number = Math.random,
): number {
  const n = Math.max(1, consecutiveErrors);
  const baseSec = Math.max(60, baseIntervalSeconds);
  const rawSec = Math.min(baseSec * 2 ** (n - 1), MAX_TRANSIENT_BACKOFF_SECONDS);
  const r = random();
  const clampedR = Number.isFinite(r) ? Math.max(0, Math.min(1, r)) : 0.5;
  const jitter = 0.85 + clampedR * 0.3;
  return Math.min(MAX_TRANSIENT_BACKOFF_SECONDS * 1000, Math.round(rawSec * 1000 * jitter));
}

export function isNetworkTriggerDue(
  trigger: NetworkTriggerT,
  state: AutomationTriggerState | null,
  nowMs: number,
): boolean {
  if (state?.backoffUntil !== null && state?.backoffUntil !== undefined && nowMs < state.backoffUntil) {
    return false;
  }
  if (
    state?.errorKind === 'schema_drift' &&
    state.consecutiveFailures === 1 &&
    state.backoffUntil !== null &&
    nowMs >= state.backoffUntil
  ) {
    return true;
  }
  if (state?.pendingCursorJson !== null && state?.pendingCursorJson !== undefined && state.pendingRunRecordId === null) {
    const releaseAt = Math.max(state.debounceUntil ?? 0, state.cooldownUntil ?? 0);
    if (nowMs >= releaseAt) return true;
  }
  if (!state?.lastCheckedAt) return true;
  const lastCheckedMs = Date.parse(state.lastCheckedAt);
  if (Number.isNaN(lastCheckedMs)) return true;

  const cursorInterval =
    trigger.kind === 'feed'
      ? parseFeedCursor(state.cursorJson ?? undefined)?.currentIntervalSeconds
      : parseDataWatchCursor(state.cursorJson ?? undefined)?.currentIntervalSeconds;
  const effectiveInterval = Math.max(
    60,
    Math.min(trigger.maxIntervalSeconds ?? trigger.intervalSeconds, cursorInterval ?? trigger.intervalSeconds),
  );
  return nowMs >= lastCheckedMs + effectiveInterval * 1000;
}
