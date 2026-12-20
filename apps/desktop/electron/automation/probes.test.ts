import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { AutomationChangedPayloadT } from '@kodax-space/space-ipc-schema';
import {
  AutomationController,
  type AutomationHostAdapter,
  type AutomationHostDispatchRequest,
  type AutomationNotificationEvent,
} from './controller.js';
import type {
  AutomationDnsRecord,
  AutomationHttpRequest,
  AutomationHttpResult,
  AutomationNetworkClient,
} from './network-policy.js';

interface ProbeHarness {
  readonly tmpDir: string;
  readonly projectDir: string;
  readonly events: AutomationChangedPayloadT[];
  readonly notifications: AutomationNotificationEvent[];
  readonly dispatches: AutomationHostDispatchRequest[];
  readonly httpCalls: AutomationHttpRequest[];
  nowMs: number;
  controller: AutomationController;
  advance(ms: number): Promise<void>;
  cleanup(): Promise<void>;
}

async function createProbeHarness(options: {
  readonly initialNowMs?: number;
  readonly dnsLookup?: (hostname: string) => Promise<readonly AutomationDnsRecord[]>;
  readonly httpRequest: (req: AutomationHttpRequest) => Promise<AutomationHttpResult>;
  readonly random?: () => number;
}): Promise<ProbeHarness> {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'kodax-f097-t5-'));
  const projectDir = path.join(tmpDir, 'project');
  await fs.mkdir(projectDir, { recursive: true });
  const dbPath = path.join(tmpDir, 'automations.sqlite');
  const events: AutomationChangedPayloadT[] = [];
  const notifications: AutomationNotificationEvent[] = [];
  const dispatches: AutomationHostDispatchRequest[] = [];
  const httpCalls: AutomationHttpRequest[] = [];
  let runSeq = 0;

  const defaultDnsLookup = async (hostname: string): Promise<readonly AutomationDnsRecord[]> => {
    if (hostname === 'localhost') return [{ address: '127.0.0.1', family: 4 }];
    return [{ address: '93.184.216.34', family: 4 }];
  };

  const networkClient: AutomationNetworkClient = {
    dnsLookup: options.dnsLookup ?? defaultDnsLookup,
    httpRequest: async (req) => {
      httpCalls.push(req);
      return options.httpRequest(req);
    },
  };

  const hostAdapter: AutomationHostAdapter = {
    async dispatchRun(req) {
      dispatches.push(req);
      runSeq += 1;
      return { sessionId: `sess-${runSeq}`, runId: `host-run-${runSeq}` };
    },
    async waitForRunStep() {
      return {
        phase: 'completed',
        outcome: { status: 'completed', finalText: 'Probe run completed.', totalTokens: 35 },
      };
    },
  };

  const harness: ProbeHarness = {
    tmpDir,
    projectDir,
    events,
    notifications,
    dispatches,
    httpCalls,
    nowMs: options.initialNowMs ?? Date.parse('2026-12-21T10:00:00.000Z'),
    controller: null as unknown as AutomationController,
    async advance(ms: number) {
      let remaining = ms;
      while (remaining > 60_000) {
        harness.nowMs += 60_000;
        remaining -= 60_000;
        await harness.controller.tick();
      }
      if (remaining > 0) {
        harness.nowMs += remaining;
        await harness.controller.tick();
      }
    },
    async cleanup() {
      await harness.controller.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    },
  };

  harness.controller = new AutomationController({
    dbPath,
    hostAdapter,
    networkClient,
    clock: { now: () => harness.nowMs },
    random: options.random ?? (() => 0.5),
    onChanged: (evt) => events.push(evt),
    notify: (evt) => {
      notifications.push(evt);
    },
  });
  return harness;
}

test('feed probe: baseline -> HTTP 304 0-Token quiet -> RSS/Atom keyword filter -> fenced delta -> 2PC seenIds & reported_items dedupe', async (t) => {
  let stage: 'baseline' | '304' | 'new_rss' | 'rotate_210' | 'reappear' = 'baseline';

  const makeRss = (items: Array<{ id: string; title: string; summary: string }>): string => `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>Engineering Feed</title>
${items
  .map(
    (it) => `<item>
  <guid>${it.id}</guid>
  <title><![CDATA[${it.title}]]></title>
  <link>https://feeds.example.com/posts/${it.id}</link>
  <pubDate>Mon, 21 Dec 2026 10:00:00 GMT</pubDate>
  <description><![CDATA[<p>${it.summary} &amp; details</p>]]></description>
</item>`,
  )
  .join('\n')}
</channel></rss>`;

  const h = await createProbeHarness({
    httpRequest: async (req) => {
      if (stage === 'baseline') {
        return {
          ok: true,
          statusCode: 200,
          headers: { 'content-type': 'application/rss+xml', etag: '"v1"', 'last-modified': 'Mon, 21 Dec 2026 10:00:00 GMT' },
          body: makeRss([{ id: 'old-1', title: 'Security Release v1.0', summary: 'Initial release' }]),
        };
      }
      if (stage === '304') {
        assert.equal(req.headers['if-none-match'], '"v1"');
        assert.equal(req.headers['if-modified-since'], 'Mon, 21 Dec 2026 10:00:00 GMT');
        return { ok: true, statusCode: 304, headers: { etag: '"v1"' }, body: '' };
      }
      if (stage === 'new_rss') {
        return {
          ok: true,
          statusCode: 200,
          headers: { 'content-type': 'application/rss+xml', etag: '"v2"' },
          body: makeRss([
            { id: 'new-match', title: 'Critical Security Advisory', summary: 'Patch immediately' },
            { id: 'new-excluded', title: 'Security Beta Preview', summary: 'Ignore beta' },
            { id: 'new-unmatched', title: 'Weekly Newsletter', summary: 'General news' },
            { id: 'old-1', title: 'Security Release v1.0', summary: 'Initial release' },
          ]),
        };
      }
      if (stage === 'rotate_210') {
        const fillers = Array.from({ length: 210 }, (_, idx) => ({
          id: `filler-${idx}`,
          title: `General Note ${idx}`,
          summary: 'No matching keyword',
        }));
        return {
          ok: true,
          statusCode: 200,
          headers: { 'content-type': 'application/rss+xml', etag: '"v3"' },
          body: makeRss(fillers),
        };
      }
      // stage === 'reappear': new-match reappears after being evicted from 200-cap seenIds!
      return {
        ok: true,
        statusCode: 200,
        headers: { 'content-type': 'application/rss+xml', etag: '"v4"' },
        body: makeRss([{ id: 'new-match', title: 'Critical Security Advisory', summary: 'Patch immediately' }]),
      };
    },
  });
  t.after(async () => {
    await h.cleanup();
  });

  const def = await h.controller.create({
    name: 'Security Feed Watcher',
    prompt: 'Summarize new security advisories.',
    projectRoot: h.projectDir,
    surface: 'code',
    toolProfile: 'monitor_readonly',
    triggers: [
      {
        id: 'feed-sec',
        kind: 'feed',
        url: 'https://feeds.example.com/security.xml',
        intervalSeconds: 300,
        maxIntervalSeconds: 1200,
        gateMode: 'change_gated',
        filter: {
          includeKeywords: ['security'],
          excludeKeywords: ['beta'],
        },
      },
    ],
  });

  // 1. Baseline poll: 0 dispatches, 0 notifications
  await h.controller.tick();
  assert.equal(h.dispatches.length, 0);
  assert.equal(h.notifications.length, 0);
  assert.equal(h.httpCalls.length, 1);

  // Before interval (200s < 300s): not due, no HTTP call
  await h.advance(200_000);
  assert.equal(h.httpCalls.length, 1);

  // 2. HTTP 304 Not Modified at t=300s -> 0-Token quiet, adaptive interval doubles to 600s
  stage = '304';
  await h.advance(100_000);
  assert.equal(h.httpCalls.length, 2);
  assert.equal(h.dispatches.length, 0);
  assert.equal(h.notifications.length, 0);
  assert.equal((await h.controller.get(def.id))?.stats?.zeroTokenQuietHits, 1);

  // Adaptive interval check: at +350s (< 600s), should NOT poll yet
  await h.advance(350_000);
  assert.equal(h.httpCalls.length, 2);

  // 3. New RSS items at +600s -> only 'new-match' passes filter & dispatches fenced delta
  stage = 'new_rss';
  await h.advance(250_000);
  await h.controller.waitForIdle();
  assert.equal(h.httpCalls.length, 3);
  assert.equal(h.dispatches.length, 1);
  const deltaText =
    h.dispatches[0]?.policy.prompt?.context.find((c) => c.key === 'f097-trigger-delta')?.text ?? '';
  assert.match(deltaText, /<<<EXTERNAL_REFERENCE_DATA>>>/);
  assert.match(deltaText, /<<<END_EXTERNAL_REFERENCE_DATA>>>/);
  assert.match(deltaText, /Critical Security Advisory/);
  assert.match(deltaText, /Patch immediately & details/);
  assert.doesNotMatch(deltaText, /Security Beta Preview/);
  assert.doesNotMatch(deltaText, /Weekly Newsletter/);
  assert.doesNotMatch(deltaText, /Security Release v1\.0/);

  // Interval reset to 300s after match -> rotate 210 filler items to push new-match out of 200-cap seenIds
  stage = 'rotate_210';
  await h.advance(300_000);
  assert.equal(h.dispatches.length, 1);

  // Reappear 'new-match' -> STILL deduplicated by automation_reported_items table!
  stage = 'reappear';
  await h.advance(600_000);
  assert.equal(h.dispatches.length, 1, 're-seen item must be deduplicated by automation_reported_items');
});

test('feed probe parses Atom entries and supports gateMode always_wake on 304', async (t) => {
  let step = 0;
  const h = await createProbeHarness({
    httpRequest: async () => {
      step += 1;
      if (step === 1) {
        return {
          ok: true,
          statusCode: 200,
          headers: { 'content-type': 'application/atom+xml', etag: '"atom-1"' },
          body: `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Releases</title>
  <entry>
    <id>tag:example.com,2026:v1</id>
    <title>Release v1.0</title>
    <link rel="alternate" href="https://example.com/releases/v1"/>
    <updated>2026-12-21T09:00:00Z</updated>
    <summary>First release</summary>
  </entry>
</feed>`,
        };
      }
      return { ok: true, statusCode: 304, headers: { etag: '"atom-1"' }, body: '' };
    },
  });
  t.after(async () => {
    await h.cleanup();
  });

  await h.controller.create({
    name: 'Always Wake Atom Feed',
    prompt: 'Report current release status.',
    projectRoot: h.projectDir,
    surface: 'code',
    triggers: [
      {
        id: 'atom-1',
        kind: 'feed',
        url: 'https://example.com/atom.xml',
        intervalSeconds: 60,
        gateMode: 'always_wake',
      },
    ],
  });

  // Baseline
  await h.controller.tick();
  assert.equal(h.dispatches.length, 0);

  // Next tick gets 304, but gateMode === 'always_wake' still dispatches
  h.nowMs += 60_000;
  await h.controller.tick();
  await h.controller.waitForIdle();
  assert.equal(h.dispatches.length, 1);
  const delta =
    h.dispatches[0]?.policy.prompt?.context.find((c) => c.key === 'f097-trigger-delta')?.text ?? '';
  assert.match(delta, /304/);
});

test('data_watch probe supports json_path + numeric threshold, regex + changed, and text_lines', async (t) => {
  let errorRate = 2;
  let versionPage = 'Status: OK | Build version: 1.0.0';
  let logText = 'INFO booted\nWARN cache warm\n';

  const h = await createProbeHarness({
    httpRequest: async (req) => {
      if (req.url.pathname === '/metrics') {
        return {
          ok: true,
          statusCode: 200,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ metrics: { items: [{ errorRate }] } }),
        };
      }
      if (req.url.pathname === '/version') {
        return {
          ok: true,
          statusCode: 200,
          headers: { 'content-type': 'text/plain' },
          body: versionPage,
        };
      }
      return {
        ok: true,
        statusCode: 200,
        headers: { 'content-type': 'text/plain' },
        body: logText,
      };
    },
  });
  t.after(async () => {
    await h.cleanup();
  });

  const thresholdDef = await h.controller.create({
    name: 'Error Rate Threshold',
    prompt: 'Investigate elevated error rate.',
    projectRoot: h.projectDir,
    surface: 'code',
    triggers: [
      {
        id: 'dw-metric',
        kind: 'data_watch',
        url: 'https://api.example.com/metrics',
        intervalSeconds: 60,
        extract: { kind: 'json_path', expr: 'metrics.items[0].errorRate' },
        condition: { op: '>', value: 5 },
      },
    ],
  });

  const regexDef = await h.controller.create({
    name: 'Version Changed Watch',
    prompt: 'Summarize new build version.',
    projectRoot: h.projectDir,
    surface: 'code',
    triggers: [
      {
        id: 'dw-ver',
        kind: 'data_watch',
        url: 'https://api.example.com/version',
        intervalSeconds: 60,
        extract: { kind: 'regex', expr: 'Build version:\\s*([0-9.]+)' },
        condition: { op: 'changed' },
      },
    ],
  });

  await h.controller.create({
    name: 'Text Lines Alert Watch',
    prompt: 'Report critical log lines.',
    projectRoot: h.projectDir,
    surface: 'code',
    triggers: [
      {
        id: 'dw-lines',
        kind: 'data_watch',
        url: 'https://api.example.com/logs',
        intervalSeconds: 60,
        extract: { kind: 'text_lines', expr: 'WARN' },
        condition: { op: 'contains', value: 'disk' },
      },
    ],
  });

  // Poll 1: threshold 2 <= 5 (quiet), regex establishes baseline, text_lines has no 'disk' (quiet)
  await h.controller.tick();
  assert.equal(h.dispatches.length, 0);
  assert.equal((await h.controller.get(thresholdDef.id))?.stats?.zeroTokenQuietHits, 1);

  // Poll 2: unchanged -> regex now 0-Token quiet too
  h.nowMs += 60_000;
  await h.controller.tick();
  assert.equal(h.dispatches.length, 0);
  assert.equal((await h.controller.get(regexDef.id))?.stats?.zeroTokenQuietHits, 1);

  // Poll 3: all three trigger conditions satisfied!
  errorRate = 12;
  versionPage = 'Status: OK | Build version: 1.1.0';
  logText = 'INFO booted\nWARN disk usage 95%\n';
  h.nowMs += 60_000;
  await h.controller.tick();
  await h.controller.waitForIdle();
  assert.equal(h.dispatches.length, 3);
  const allDeltas = h.dispatches
    .map((d) => d.policy.prompt?.context.find((c) => c.key === 'f097-trigger-delta')?.text ?? '')
    .join('\n---\n');
  assert.match(allDeltas, /12/);
  assert.match(allDeltas, /1\.1\.0/);
  assert.match(allDeltas, /WARN disk usage 95%/);
});

test('tiered network security (Q3 Option B): Tier 0 blocked, public->local redirect & DNS rebinding blocked, explicit local/LAN allowed', async (t) => {
  const h = await createProbeHarness({
    dnsLookup: async (hostname) => {
      if (hostname === 'rebind.example.com') return [{ address: '127.0.0.1', family: 4 }];
      if (hostname === 'rebind-lan.example.com') return [{ address: '192.168.1.5', family: 4 }];
      if (hostname === 'localhost') return [{ address: '127.0.0.1', family: 4 }];
      return [{ address: '93.184.216.34', family: 4 }];
    },
    httpRequest: async (req) => {
      if (req.url.hostname === 'redir-loopback.example.com') {
        return { ok: true, statusCode: 302, headers: { location: 'http://127.0.0.1:8080/secret' }, body: '' };
      }
      if (req.url.hostname === 'redir-lan.example.com') {
        return { ok: true, statusCode: 302, headers: { location: 'http://192.168.1.5/admin' }, body: '' };
      }
      if (req.url.hostname === 'localhost' || req.url.hostname === '192.168.1.10') {
        return {
          ok: true,
          statusCode: 200,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ status: 'degraded', queue: 42 }),
        };
      }
      return { ok: true, statusCode: 200, headers: {}, body: '{}' };
    },
  });
  t.after(async () => {
    await h.cleanup();
  });

  // 1. Tier 0 permanently blocked (zero HTTP requests sent)
  const tier0Urls = [
    'http://169.254.169.254/latest/meta-data/',
    'http://100.64.0.1/status',
    'http://metadata.google.internal/computeMetadata/v1/',
    'http://[fd00:ec2::254]/latest',
  ];
  for (let i = 0; i < tier0Urls.length; i += 1) {
    const def = await h.controller.create({
      name: `Tier0-${i}`,
      prompt: 'Check',
      projectRoot: h.projectDir,
      surface: 'code',
      triggers: [
        {
          id: `t0-${i}`,
          kind: 'data_watch',
          url: tier0Urls[i]!,
          intervalSeconds: 60,
          extract: { kind: 'text_lines', expr: '' },
          condition: { op: 'changed' },
        },
      ],
    });
    await h.controller.tick();
    const after = await h.controller.get(def.id);
    assert.equal(after?.state, 'needs_review', `Tier 0 URL ${tier0Urls[i]} must pause`);
    assert.equal(after?.enabled, false);
  }
  assert.equal(h.httpCalls.length, 0, 'Tier 0 URLs must be blocked before any HTTP request');

  // 2. Public URL DNS-rebinding to 127.0.0.1 or 192.168.1.5 -> blocked as policy before HTTP
  for (const host of ['rebind.example.com', 'rebind-lan.example.com']) {
    const def = await h.controller.create({
      name: `Rebind-${host}`,
      prompt: 'Check',
      projectRoot: h.projectDir,
      surface: 'code',
      triggers: [
        {
          id: `rb-${host.slice(0, 6)}`,
          kind: 'data_watch',
          url: `https://${host}/api`,
          intervalSeconds: 60,
          extract: { kind: 'json_path', expr: 'status' },
          condition: { op: 'changed' },
        },
      ],
    });
    await h.controller.tick();
    const after = await h.controller.get(def.id);
    assert.equal(after?.state, 'needs_review');
    assert.equal(after?.enabled, false);
  }
  assert.equal(h.httpCalls.length, 0, 'DNS rebinding must be blocked before any HTTP request');

  // 3. Public URL 302 redirecting to 127.0.0.1 or 192.168.1.5 -> blocked as policy
  for (const host of ['redir-loopback.example.com', 'redir-lan.example.com']) {
    const def = await h.controller.create({
      name: `Redir-${host}`,
      prompt: 'Check',
      projectRoot: h.projectDir,
      surface: 'code',
      triggers: [
        {
          id: `rd-${host.slice(0, 8)}`,
          kind: 'data_watch',
          url: `https://${host}/start`,
          intervalSeconds: 60,
          extract: { kind: 'json_path', expr: 'status' },
          condition: { op: 'changed' },
        },
      ],
    });
    await h.controller.tick();
    const after = await h.controller.get(def.id);
    assert.equal(after?.state, 'needs_review');
    assert.equal(after?.enabled, false);
  }
  // Verify the redirect target (127.0.0.1 / 192.168.1.5) was NEVER requested!
  assert.equal(
    h.httpCalls.some((c) => c.url.hostname === '127.0.0.1' || c.url.hostname === '192.168.1.5'),
    false,
  );

  // 4. Explicit local/LAN URLs (localhost & 192.168.1.10) -> ALLOWED and succeed!
  const localDef = await h.controller.create({
    name: 'Localhost Status',
    prompt: 'Alert on local queue',
    projectRoot: h.projectDir,
    surface: 'code',
    triggers: [
      {
        id: 'local-1',
        kind: 'data_watch',
        url: 'http://localhost:3000/status',
        intervalSeconds: 60,
        extract: { kind: 'json_path', expr: 'queue' },
        condition: { op: '>', value: 10 },
      },
    ],
  });
  const lanDef = await h.controller.create({
    name: 'LAN Device Status',
    prompt: 'Alert on LAN status',
    projectRoot: h.projectDir,
    surface: 'code',
    triggers: [
      {
        id: 'lan-1',
        kind: 'data_watch',
        url: 'http://192.168.1.10/api',
        intervalSeconds: 60,
        extract: { kind: 'json_path', expr: 'status' },
        condition: { op: '==', value: 'degraded' },
      },
    ],
  });
  await h.controller.tick();
  await h.controller.waitForIdle();
  assert.equal((await h.controller.get(localDef.id))?.state, 'ready');
  assert.equal((await h.controller.get(lanDef.id))?.state, 'ready');
  assert.equal(h.dispatches.length, 2);
});

test('liveness sentinel pauses on 401, login redirect, password form, Cloudflare challenge, and custom liveness (NEVER quiet)', async (t) => {
  const scenarios = [
    { path: '/s-401', res: { ok: true as const, statusCode: 401, headers: {}, body: 'Unauthorized' } },
    { path: '/s-redir', res: { ok: true as const, statusCode: 302, headers: { location: '/login?next=/feed' }, body: '' } },
    {
      path: '/s-pwd',
      res: {
        ok: true as const,
        statusCode: 200,
        headers: { 'content-type': 'text/html' },
        body: '<!doctype html><html><body><form><input type="password" name="pw"/></form></body></html>',
      },
    },
    {
      path: '/s-cf',
      res: {
        ok: true as const,
        statusCode: 200,
        headers: { 'content-type': 'text/html' },
        body: '<!doctype html><html><head><title>Just a moment...</title></head><body class="cf-browser-verification">Checking your browser</body></html>',
      },
    },
    {
      path: '/s-expect',
      res: {
        ok: true as const,
        statusCode: 200,
        headers: { 'content-type': 'application/json' },
        body: '{"notice":"maintenance"}',
      },
      liveness: { expectContains: 'metrics_ok' },
    },
  ];

  const h = await createProbeHarness({
    httpRequest: async (req) => {
      const found = scenarios.find((s) => s.path === req.url.pathname);
      return found ? found.res : { ok: true, statusCode: 200, headers: {}, body: '{}' };
    },
  });
  t.after(async () => {
    await h.cleanup();
  });

  for (let i = 0; i < scenarios.length; i += 1) {
    const sc = scenarios[i]!;
    const def = await h.controller.create({
      name: `Liveness-${i}`,
      prompt: 'Check',
      projectRoot: h.projectDir,
      surface: 'code',
      triggers: [
        {
          id: `live-${i}`,
          kind: 'data_watch',
          url: `https://app.example.com${sc.path}`,
          intervalSeconds: 60,
          extract: { kind: 'json_path', expr: 'ok' },
          condition: { op: 'changed' },
          ...(sc.liveness ? { liveness: sc.liveness } : {}),
        },
      ],
    });
    await h.controller.tick();
    const after = await h.controller.get(def.id);
    assert.equal(after?.state, 'needs_review', `scenario ${sc.path} must pause into needs_review`);
    assert.equal(after?.enabled, false);
    assert.equal(after?.stats?.zeroTokenQuietHits, 0, `scenario ${sc.path} must NEVER be quiet`);
  }

  assert.equal(h.dispatches.length, 0);
  const authNotes = h.notifications.filter((n) => n.kind === 'needs_review' && n.errorKind === 'auth');
  assert.equal(authNotes.length, scenarios.length);
});

test('4-class circuit breaker: transient exponential backoff + single warning at 5th failure; schema_drift 60s recheck then needs_review on 2nd miss', async (t) => {
  let driftMode: 'missing_field' | 'ok' = 'missing_field';
  const h = await createProbeHarness({
    random: () => 0.5, // jitter multiplier = 1.0 exactly
    httpRequest: async (req) => {
      if (req.url.pathname === '/flaky') {
        return { ok: true, statusCode: 503, headers: {}, body: 'Service Unavailable' };
      }
      if (req.url.pathname === '/drift') {
        return {
          ok: true,
          statusCode: 200,
          headers: { 'content-type': 'application/json' },
          body: driftMode === 'ok' ? '{"price":99}' : '{"renamed_price":99}',
        };
      }
      return { ok: true, statusCode: 200, headers: {}, body: '{}' };
    },
  });
  t.after(async () => {
    await h.cleanup();
  });

  const flakyDef = await h.controller.create({
    name: 'Flaky 503 Watch',
    prompt: 'Check flaky endpoint',
    projectRoot: h.projectDir,
    surface: 'code',
    triggers: [
      {
        id: 't-503',
        kind: 'data_watch',
        url: 'https://api.example.com/flaky',
        intervalSeconds: 60,
        extract: { kind: 'json_path', expr: 'price' },
        condition: { op: 'changed' },
      },
    ],
  });

  // Expected backoff with base=60s, jitter=1.0:
  // fail 1 -> 60s, fail 2 -> 120s, fail 3 -> 240s, fail 4 -> 480s, fail 5 -> 960s (1 warning!), fail 6 -> 1920s (no extra warning)
  const expectedBackoffsSec = [60, 120, 240, 480, 960, 1920];
  await h.controller.tick(); // fail 1
  for (let failNum = 1; failNum <= 6; failNum += 1) {
    const warnings = h.notifications.filter((n) => n.kind === 'warning');
    assert.equal(
      warnings.length,
      failNum >= 5 ? 1 : 0,
      `expected ${failNum >= 5 ? 1 : 0} warning at failure #${failNum}`,
    );
    const defNow = await h.controller.get(flakyDef.id);
    assert.equal(defNow?.state, 'ready');
    assert.equal(defNow?.enabled, true);

    const callsBeforeWait = h.httpCalls.length;
    const waitMs = expectedBackoffsSec[failNum - 1]! * 1000;
    // Halfway through backoff -> must NOT retry yet
    await h.advance(waitMs / 2);
    assert.equal(h.httpCalls.length, callsBeforeWait, `must stay in backoff after failure #${failNum}`);
    // Advance past backoff -> triggers failure #(failNum + 1)
    await h.advance(waitMs / 2);
  }
  assert.equal(h.dispatches.length, 0);

  // Now test schema_drift: 1st miss -> 60s recheck, still ready; 2nd consecutive miss -> needs_review!
  const driftDef = await h.controller.create({
    name: 'Schema Drift Watch',
    prompt: 'Check price',
    projectRoot: h.projectDir,
    surface: 'code',
    triggers: [
      {
        id: 't-drift',
        kind: 'data_watch',
        url: 'https://api.example.com/drift',
        intervalSeconds: 600, // 10 min normal interval, but schema_drift rechecks in 60s!
        extract: { kind: 'json_path', expr: 'price' },
        condition: { op: 'changed' },
      },
    ],
  });

  // Miss 1 -> stays ready, zero needs_review notification
  await h.controller.tick();
  const afterMiss1 = await h.controller.get(driftDef.id);
  assert.equal(afterMiss1?.state, 'ready');
  assert.equal(afterMiss1?.enabled, true);
  assert.equal(h.notifications.filter((n) => n.kind === 'needs_review').length, 0);

  // At +30s (< 60s recheck): stays ready
  h.nowMs += 30_000;
  await h.controller.tick();
  assert.equal((await h.controller.get(driftDef.id))?.state, 'ready');

  // At +60s: 2nd consecutive miss -> pauses into needs_review + notification!
  h.nowMs += 30_000;
  await h.controller.tick();
  const afterMiss2 = await h.controller.get(driftDef.id);
  assert.equal(afterMiss2?.state, 'needs_review');
  assert.equal(afterMiss2?.enabled, false);
  assert.ok(afterMiss2?.reviewReason);
  const driftNotes = h.notifications.filter(
    (n) => n.kind === 'needs_review' && n.errorKind === 'schema_drift',
  );
  assert.equal(driftNotes.length, 1);
  assert.equal(h.dispatches.length, 0);

  // Also check dryRunTrigger for feed & data_watch without mutating DB or calling Host
  driftMode = 'ok';
  const dryOk = await h.controller.dryRunTrigger({
    projectRoot: h.projectDir,
    trigger: {
      id: 'dry-dw',
      kind: 'data_watch',
      url: 'https://api.example.com/drift',
      intervalSeconds: 300,
      extract: { kind: 'json_path', expr: 'price' },
      condition: { op: '>', value: 50 },
    },
  });
  assert.equal(dryOk.matched, true);
  assert.equal(dryOk.zeroTokenQuiet, false);
  assert.match(dryOk.deltaPreview ?? '', /99/);

  const dryPolicy = await h.controller.dryRunTrigger({
    projectRoot: h.projectDir,
    trigger: {
      id: 'dry-t0',
      kind: 'feed',
      url: 'http://169.254.169.254/latest/meta-data/',
      intervalSeconds: 300,
    },
  });
  assert.equal(dryPolicy.matched, false);
  assert.equal(dryPolicy.errorKind, 'policy');
  assert.equal(h.dispatches.length, 0);
});

test('max redirect limit (>5 hops) pauses with policy and feed dryRunTrigger previews RSS items without DB mutation', async (t) => {
  const h = await createProbeHarness({
    httpRequest: async (req) => {
      if (req.url.pathname.startsWith('/loop')) {
        const hop = Number(req.url.pathname.replace('/loop', '') || '0');
        return {
          ok: true,
          statusCode: 302,
          headers: { location: `/loop${hop + 1}` },
          body: '',
        };
      }
      return {
        ok: true,
        statusCode: 200,
        headers: { 'content-type': 'application/rss+xml' },
        body: '<rss version="2.0"><channel><item><guid>dry-1</guid><title>Preview Release</title></item></channel></rss>',
      };
    },
  });
  t.after(async () => {
    await h.cleanup();
  });

  const loopDef = await h.controller.create({
    name: 'Redirect Loop Watch',
    prompt: 'Check',
    projectRoot: h.projectDir,
    surface: 'code',
    triggers: [
      {
        id: 't-loop',
        kind: 'feed',
        url: 'https://feeds.example.com/loop0',
        intervalSeconds: 60,
      },
    ],
  });
  await h.controller.tick();
  const afterLoop = await h.controller.get(loopDef.id);
  assert.equal(afterLoop?.state, 'needs_review');
  assert.equal(afterLoop?.enabled, false);
  assert.match(afterLoop?.reviewReason ?? '', /redirect limit/i);

  const dryFeed = await h.controller.dryRunTrigger({
    projectRoot: h.projectDir,
    trigger: {
      id: 'dry-feed',
      kind: 'feed',
      url: 'https://feeds.example.com/rss.xml',
      intervalSeconds: 300,
    },
  });
  assert.equal(dryFeed.matched, true);
  assert.equal(dryFeed.zeroTokenQuiet, false);
  assert.match(dryFeed.deltaPreview ?? '', /Preview Release/);
  assert.equal(h.dispatches.length, 0);
});
