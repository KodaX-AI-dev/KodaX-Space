import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const fixture = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { AutomationProposalCard } from './AutomationProposalCard.tsx';
import { I18nProvider } from '../../i18n/I18nProvider.tsx';

const listeners = new Map();
const emit = (channel, payload) => {
  const list = listeners.get(channel) || [];
  for (const fn of list) fn(payload);
};

let proposals = [];
const applyCalls = [];
const dismissCalls = [];
let nextApplyError = null;

window.__applyCalls = applyCalls;
window.__dismissCalls = dismissCalls;
window.__setNextApplyError = (msg) => { nextApplyError = msg; };
window.__pushProposals = (next) => {
  proposals = next;
  emit('automation.proposal.updated', { proposals });
};

window.kodaxSpace = {
  platform: 'win32',
  rendererReady: () => {},
  on: (channel, fn) => {
    const arr = listeners.get(channel) || [];
    arr.push(fn);
    listeners.set(channel, arr);
    return () => {
      const cur = listeners.get(channel) || [];
      listeners.set(channel, cur.filter((x) => x !== fn));
    };
  },
  invoke: async (channel, input) => {
    if (channel === 'settings.get') {
      return { ok: true, data: { languageMode: 'en-US', effectiveLocale: 'en-US' } };
    }
    if (channel === 'automation.proposal.list') {
      return { ok: true, data: { proposals } };
    }
    if (channel === 'automation.proposal.apply') {
      applyCalls.push(input);
      if (nextApplyError) {
        const msg = nextApplyError;
        nextApplyError = null;
        return { ok: false, error: { code: 'HANDLER_ERROR', message: msg } };
      }
      const target = proposals.find((p) => p.proposalId === input.proposalId);
      proposals = proposals.filter((p) => p.proposalId !== input.proposalId);
      emit('automation.proposal.updated', { proposals });
      return {
        ok: true,
        data: {
          definition: {
            id: target?.targetDefinitionId || 'auto-created-1',
            revisionId: 'rev-new',
            name: target?.draft.name || 'Created',
            prompt: target?.draft.prompt || 'Prompt',
            projectRoot: target?.projectRoot || '/work/alpha',
            surface: target?.surface || 'code',
            enabled: target?.draft.enabled ?? true,
            state: 'ready',
            sessionMode: target?.draft.sessionMode || 'isolated',
            continuityRuns: target?.draft.continuityRuns ?? 3,
            toolProfile: target?.draft.toolProfile || 'monitor_readonly',
            permissionMode: target?.draft.permissionMode || 'accept-edits',
            missedRun: target?.draft.missedRun || 'skip',
            overlap: target?.draft.overlap || 'skip',
            triggers: target?.draft.triggers || [],
            quietHits: 0,
            firedHits: 0,
            createdAt: '2026-12-20T10:00:00.000Z',
            updatedAt: '2026-12-20T10:00:00.000Z',
          },
        },
      };
    }
    if (channel === 'automation.proposal.dismiss') {
      dismissCalls.push(input);
      proposals = proposals.filter((p) => p.proposalId !== input.proposalId);
      emit('automation.proposal.updated', { proposals });
      return { ok: true, data: { dismissed: true } };
    }
    return { ok: false, error: { code: 'HANDLER_ERROR', message: 'Unused channel: ' + channel } };
  },
};

createRoot(document.getElementById('root')).render(
  <I18nProvider>
    <AutomationProposalCard />
  </I18nProvider>,
);
`;

function bundleFixture() {
  return build({
    stdin: {
      contents: fixture,
      resolveDir: fileURLToPath(new URL('.', import.meta.url)),
      loader: 'tsx',
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    jsx: 'automatic',
    logLevel: 'silent',
    define: {
      'process.env.NODE_ENV': '"production"',
      'import.meta.env': '{}',
      'import.meta.glob': '__testAssetGlob',
    },
    banner: { js: 'const __testAssetGlob=()=>({});' },
    loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' },
  });
}

test(
  'AutomationProposalCard previews trigger summary, next 3 times, metadata, prominent LAN warning, TOCTOU confirm, error feedback, and dismiss',
  { skip: !existsSync(chromium.executablePath()) },
  async (t) => {
    const bundle = await bundleFixture();
    const browser = await chromium.launch({ headless: true });
    t.after(async () => {
      await browser.close();
    });

    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
    page.setDefaultTimeout(5000);
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.route('https://automation-proposal.test/', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }),
    );
    await page.goto('https://automation-proposal.test/');
    await page.evaluate(() => localStorage.setItem('kodax-space.languageMode', 'en-US'));
    await page.addScriptTag({ content: bundle.outputFiles[0]!.text });

    // No dialog initially
    assert.equal(await page.getByTestId('automation-proposal-dialog').count(), 0);

    const hashA = 'a'.repeat(64);
    const hashB = 'b'.repeat(64);

    // Push a create proposal containing local/LAN URLs
    await page.evaluate(
      ({ hash }) => {
        const w = window as unknown as { __pushProposals: (list: unknown[]) => void };
        w.__pushProposals([
          {
            proposalId: 'prop-lan-1',
            proposalHash: hash,
            action: 'create',
            sessionId: 'sess-1',
            surface: 'code',
            projectRoot: '/work/alpha',
            summary: 'Watch local dev server and LAN RSS feed every morning.',
            draft: {
              name: 'Local Health & LAN Digest',
              prompt: 'Inspect health payload and report anomalies.',
              triggers: [
                { id: 't-1', kind: 'schedule', cadence: 'weekdays', times: ['09:00', '18:00'] },
                {
                  id: 't-2',
                  kind: 'data_watch',
                  url: 'http://localhost:3000/health',
                  intervalSeconds: 300,
                  extract: { kind: 'json_path', expr: 'status' },
                  condition: { op: 'neq', value: 'ok' },
                },
                {
                  id: 't-3',
                  kind: 'feed',
                  url: 'http://192.168.1.50/rss.xml',
                  intervalSeconds: 600,
                },
              ],
              sessionMode: 'isolated',
              continuityRuns: 2,
              toolProfile: 'monitor_readonly',
              permissionMode: 'accept-edits',
              missedRun: 'skip',
              overlap: 'skip',
              enabled: true,
            },
            nextRuns: [1_766_220_000_000, 1_766_252_400_000, 1_766_306_400_000],
            triggerSummary:
              'Weekdays at 09:00, 18:00; Data watch http://localhost:3000/health; Feed http://192.168.1.50/rss.xml',
            localOrLanUrls: ['http://localhost:3000/health', 'http://192.168.1.50/rss.xml'],
            createdAt: 1_766_219_000_000,
            expiresAt: 1_766_219_900_000,
          },
        ]);
      },
      { hash: hashA },
    );

    const dialog = page.getByTestId('automation-proposal-dialog');
    await dialog.waitFor({ state: 'visible' });
    const dialogText = (await dialog.textContent()) ?? '';
    assert.match(dialogText, /Local Health & LAN Digest/);
    assert.match(dialogText, /Watch local dev server and LAN RSS feed every morning/);
    assert.match(dialogText, /alpha/i);
    assert.match(dialogText, /Coder/);
    assert.match(dialogText, /Monitor \(Read-only\)/);
    assert.match(dialogText, /Accept Edits/);
    assert.match(dialogText, /Isolated session/);

    // Trigger summary & next 3 scheduled runs rendered
    const triggerSummary = await page.getByTestId('automation-proposal-trigger-summary').textContent();
    assert.match(triggerSummary ?? '', /Weekdays at 09:00, 18:00/);
    assert.equal(await page.locator('[data-testid^="automation-proposal-next-run-"]').count(), 3);

    // Prominent LAN warning banner lists both local/LAN URLs
    const lanWarning = page.getByTestId('automation-proposal-lan-warning');
    await lanWarning.waitFor({ state: 'visible' });
    const warningText = (await lanWarning.textContent()) ?? '';
    assert.match(warningText, /http:\/\/localhost:3000\/health/);
    assert.match(warningText, /http:\/\/192\.168\.1\.50\/rss\.xml/);

    // Simulate TOCTOU / expiry failure first -> error alert displays and dialog stays open
    await page.evaluate(() => {
      const w = window as unknown as { __setNextApplyError: (msg: string) => void };
      w.__setNextApplyError('Automation proposal hash mismatch; please review again.');
    });
    await page.getByTestId('automation-proposal-confirm').click();
    const errorBox = page.getByTestId('automation-proposal-error');
    await errorBox.waitFor({ state: 'visible' });
    assert.match((await errorBox.textContent()) ?? '', /hash mismatch/i);

    // Retry confirm succeeds and sends exact { proposalId, proposalHash }
    await page.getByTestId('automation-proposal-confirm').click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="automation-proposal-dialog"]') === null,
    );

    const applyCalls = await page.evaluate(
      () =>
        (window as unknown as { __applyCalls: Array<{ proposalId: string; proposalHash: string }> })
          .__applyCalls,
    );
    assert.equal(applyCalls.length, 2);
    assert.deepEqual(applyCalls[1], { proposalId: 'prop-lan-1', proposalHash: hashA });

    // Push an update proposal with public-only URL -> no LAN warning, Partner surface, dismiss works
    await page.evaluate(
      ({ hash }) => {
        const w = window as unknown as { __pushProposals: (list: unknown[]) => void };
        w.__pushProposals([
          {
            proposalId: 'prop-upd-2',
            proposalHash: hash,
            action: 'update',
            targetDefinitionId: 'auto-1',
            expectedRevisionId: 'rev-1',
            sessionId: 'sess-2',
            surface: 'partner',
            projectRoot: '/work/beta',
            draft: {
              name: 'Partner Weekly Brief',
              prompt: 'Summarize weekly releases.',
              triggers: [
                {
                  id: 't-pub',
                  kind: 'feed',
                  url: 'https://example.com/releases.xml',
                  intervalSeconds: 900,
                },
              ],
              sessionMode: 'reuse_dedicated',
              continuityRuns: 3,
              toolProfile: 'report_writer',
              permissionMode: 'plan',
              missedRun: 'skip',
              overlap: 'skip',
              enabled: true,
            },
            nextRuns: [],
            triggerSummary: 'Feed https://example.com/releases.xml',
            localOrLanUrls: [],
            createdAt: 1_766_220_000_000,
            expiresAt: 1_766_220_900_000,
          },
        ]);
      },
      { hash: hashB },
    );

    await dialog.waitFor({ state: 'visible' });
    assert.equal(await page.getByTestId('automation-proposal-lan-warning').count(), 0);
    assert.match((await dialog.textContent()) ?? '', /Partner/);
    assert.match((await dialog.textContent()) ?? '', /Update/i);

    await page.getByTestId('automation-proposal-dismiss').click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="automation-proposal-dialog"]') === null,
    );

    const dismissCalls = await page.evaluate(
      () => (window as unknown as { __dismissCalls: Array<{ proposalId: string }> }).__dismissCalls,
    );
    assert.deepEqual(dismissCalls, [{ proposalId: 'prop-upd-2' }]);
    assert.deepEqual(pageErrors, []);
  },
);
