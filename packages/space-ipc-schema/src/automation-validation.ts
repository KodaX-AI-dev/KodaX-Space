// Pure URL, IP tier, JSONPath, and regex safety validators for F097 (shared by main & renderer).

export type IpTier = 'public' | 'tier1' | 'tier2' | 'tier0' | 'invalid';
export type TargetUrlClass = 'public' | 'local_or_lan' | 'tier0' | 'invalid';

export type ValidationResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly message: string };

const CONTROL_OR_SPACE_RE = /[\x00-\x1f\x7f\s]/;
const IPV4_PART_RE = /^(?:0|[1-9]\d{0,2})$/;
const HEX_GROUP_RE = /^[0-9a-f]{1,4}$/;
const JSON_PATH_RE = /^(?:[A-Za-z0-9_-]+(?:\[\d+\])?)(?:\.(?:[A-Za-z0-9_-]+(?:\[\d+\])?))*$/;
const FORBIDDEN_PATH_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_URL_LEN = 2048;
const MAX_JSON_PATH_LEN = 200;
const MAX_JSON_PATH_DEPTH = 16;
const MAX_REGEX_LEN = 200;

function parseIpv4Octets(ip: string): readonly [number, number, number, number] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!IPV4_PART_RE.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    nums.push(n);
  }
  return [nums[0]!, nums[1]!, nums[2]!, nums[3]!];
}

function classifyIpv4Octets(octets: readonly [number, number, number, number]): Exclude<IpTier, 'invalid'> {
  const [a, b, c] = octets;
  if (a === 0) return 'tier0';
  if (a === 100 && b >= 64 && b <= 127) return 'tier0';
  if (a === 169 && b === 254) return 'tier0';
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return 'tier0';
  if (a === 198 && (b === 18 || b === 19)) return 'tier0';
  if (a === 198 && b === 51 && c === 100) return 'tier0';
  if (a === 203 && b === 0 && c === 113) return 'tier0';
  if (a >= 224) return 'tier0';
  if (a === 127) return 'tier1';
  if (a === 10) return 'tier2';
  if (a === 172 && b >= 16 && b <= 31) return 'tier2';
  if (a === 192 && b === 168) return 'tier2';
  return 'public';
}

function expandIpv6Groups(rawIp: string): readonly number[] | null {
  const ip = rawIp.toLowerCase().split('%')[0] ?? '';
  if (!ip.includes(':')) return null;
  let working = ip;
  const lastColon = working.lastIndexOf(':');
  if (lastColon !== -1 && working.slice(lastColon + 1).includes('.')) {
    const v4 = parseIpv4Octets(working.slice(lastColon + 1));
    if (!v4) return null;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    working = `${working.slice(0, lastColon + 1)}${hi}:${lo}`;
  }
  const halves = working.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - (left.length + right.length);
  if ((halves.length === 1 && missing !== 0) || (halves.length === 2 && missing < 0)) return null;
  const full = halves.length === 2 ? [...left, ...Array<string>(missing).fill('0'), ...right] : left;
  if (full.length !== 8) return null;
  const groups: number[] = [];
  for (const part of full) {
    if (!HEX_GROUP_RE.test(part)) return null;
    groups.push(Number.parseInt(part, 16));
  }
  return groups;
}

function isTier0Ipv6(g: readonly number[]): boolean {
  const g0 = g[0]!;
  const g1 = g[1]!;
  const g2 = g[2]!;
  const g3 = g[3]!;
  const g4 = g[4]!;
  const g5 = g[5]!;
  const zeroPrefix4 = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0;
  const isEmbeddedV4 =
    (zeroPrefix4 && g4 === 0 && (g5 === 0xffff || g5 === 0)) ||
    (zeroPrefix4 && g4 === 0xffff && g5 === 0) ||
    (g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) ||
    (g0 === 0x0064 && g1 === 0xff9b && g2 === 0x0001);
  if (isEmbeddedV4) return true;
  if ((g0 & 0xffc0) === 0xfe80 || (g0 & 0xffc0) === 0xfec0 || (g0 & 0xff00) === 0xff00) {
    return true;
  }
  if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return true;
  if (g0 === 0x2001 && (g1 === 0x0db8 || g1 === 0x0000)) return true;
  if (g0 === 0x2001 && ((g1 & 0xfff0) === 0x0010 || (g1 & 0xfff0) === 0x0020)) return true;
  if (g0 === 0x2002) return true;
  return g0 === 0xfd00 && g1 === 0x0ec2;
}

function classifyIpv6Groups(g: readonly number[]): Exclude<IpTier, 'invalid'> {
  if (g.every((v) => v === 0)) return 'tier0';
  if (
    g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 &&
    g[4] === 0 && g[5] === 0 && g[6] === 0 && g[7] === 1
  ) {
    return 'tier1';
  }
  if (isTier0Ipv6(g)) return 'tier0';
  if ((g[0]! & 0xfe00) === 0xfc00) return 'tier2';
  return 'public';
}

export function classifyIpTier(rawIp: string): IpTier {
  if (typeof rawIp !== 'string' || !rawIp.trim()) return 'invalid';
  const normalized = rawIp.trim().replace(/^\[|\]$/g, '').split('%')[0] ?? '';
  if (!normalized) return 'invalid';
  const v4 = parseIpv4Octets(normalized);
  if (v4) return classifyIpv4Octets(v4);
  const v6 = expandIpv6Groups(normalized);
  if (v6) return classifyIpv6Groups(v6);
  return 'invalid';
}

export function isCloudMetadataHostname(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase().replace(/\.+$/, '');
  return (
    lower === 'metadata.google.internal' ||
    lower.endsWith('.metadata.google.internal') ||
    lower === 'metadata.goog' ||
    lower.endsWith('.metadata.goog') ||
    lower === 'metadata.azure.internal' ||
    lower.endsWith('.metadata.azure.internal') ||
    lower === 'metadata.aliyuncs.com' ||
    lower.endsWith('.metadata.aliyuncs.com') ||
    lower === 'metadata.tencentyun.com' ||
    lower.endsWith('.metadata.tencentyun.com') ||
    lower === 'instance-data' ||
    lower === 'instance-data.ec2.internal' ||
    lower.endsWith('.instance-data')
  );
}

export function validateAutomationHttpUrl(rawUrl: string): ValidationResult<string> {
  if (typeof rawUrl !== 'string') {
    return { ok: false, message: 'URL must be a non-empty http or https string.' };
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_LEN || CONTROL_OR_SPACE_RE.test(trimmed)) {
    return { ok: false, message: 'URL is empty, too long, or contains invalid characters.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, message: 'URL format is invalid.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, message: 'Only http:// and https:// URLs are supported.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, message: 'Inline URL credentials (username:password) are not allowed.' };
  }
  if (!parsed.hostname) {
    return { ok: false, message: 'URL is missing a valid hostname.' };
  }
  return { ok: true, value: parsed.href };
}

export function isLocalHostname(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  return (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  );
}

export function classifyTargetUrl(rawUrl: string): TargetUrlClass {
  const validated = validateAutomationHttpUrl(rawUrl);
  if (!validated.ok) return 'invalid';
  const parsed = new URL(validated.value);
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!host) return 'invalid';
  if (isCloudMetadataHostname(host)) return 'tier0';
  const ipTier = classifyIpTier(host);
  if (ipTier !== 'invalid') {
    if (ipTier === 'tier0') return 'tier0';
    if (ipTier === 'tier1' || ipTier === 'tier2') return 'local_or_lan';
    return 'public';
  }
  if (isLocalHostname(host)) {
    return 'local_or_lan';
  }
  return 'public';
}

export function isLocalOrLanUrl(rawUrl: string): boolean {
  return classifyTargetUrl(rawUrl) === 'local_or_lan';
}

export function hasUnsafeRegexBacktracking(pattern: string): boolean {
  if (/\\[1-9]/.test(pattern)) return true;
  const stack: Array<{ hasQuantifier: boolean; hasAlternation: boolean }> = [];
  let inClass = false;
  let escaped = false;
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i]!;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (inClass) {
      if (ch === ']') inClass = false;
      continue;
    }
    if (ch === '[') {
      inClass = true;
      continue;
    }
    if (ch === '(') {
      stack.push({ hasQuantifier: false, hasAlternation: false });
      continue;
    }
    if (ch === ')') {
      const group = stack.pop();
      if (!group) continue;
      const next = pattern[i + 1];
      const quantified = next === '+' || next === '*' || next === '{';
      if (quantified && (group.hasQuantifier || group.hasAlternation)) return true;
      if (stack.length > 0 && (group.hasQuantifier || quantified)) {
        stack[stack.length - 1]!.hasQuantifier = true;
      }
      continue;
    }
    if (ch === '|' && stack.length > 0) {
      stack[stack.length - 1]!.hasAlternation = true;
      continue;
    }
    if ((ch === '+' || ch === '*' || ch === '{') && stack.length > 0) {
      stack[stack.length - 1]!.hasQuantifier = true;
    }
  }
  return false;
}

export function validateSafeJsonPath(raw: string): ValidationResult<string> {
  if (typeof raw !== 'string') {
    return { ok: false, message: 'json_path must be a non-empty string.' };
  }
  const path = raw.trim();
  if (!path || path.length > MAX_JSON_PATH_LEN || !JSON_PATH_RE.test(path)) {
    return {
      ok: false,
      message: 'json_path allows only dot segments and non-negative array indices (e.g. data.items[0].price).',
    };
  }
  const parts = path.split('.');
  if (parts.length > MAX_JSON_PATH_DEPTH) {
    return { ok: false, message: `json_path depth cannot exceed ${MAX_JSON_PATH_DEPTH} levels.` };
  }
  for (const part of parts) {
    const key = part.replace(/\[\d+\]$/, '');
    if (FORBIDDEN_PATH_SEGMENTS.has(key)) {
      return { ok: false, message: `json_path forbids unsafe segment: ${key}` };
    }
  }
  return { ok: true, value: path };
}

export function validateSafeRegexPattern(raw: string): ValidationResult<string> {
  if (typeof raw !== 'string' || raw.length === 0) {
    return { ok: false, message: 'regex pattern must be a non-empty string.' };
  }
  if (raw.length > MAX_REGEX_LEN) {
    return { ok: false, message: `regex pattern cannot exceed ${MAX_REGEX_LEN} characters.` };
  }
  if (hasUnsafeRegexBacktracking(raw)) {
    return { ok: false, message: 'regex pattern rejected due to potential catastrophic backtracking (ReDoS).' };
  }
  try {
    new RegExp(raw);
  } catch {
    return { ok: false, message: 'regex pattern has invalid syntax.' };
  }
  return { ok: true, value: raw };
}
