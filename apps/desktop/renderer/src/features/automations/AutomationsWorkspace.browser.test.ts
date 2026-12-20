import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const fixture = `
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { LeftSidebar } from '../../shell/LeftSidebar.tsx';
import { AutomationsWorkspace } from './AutomationsWorkspace.tsx';
import { I18nProvider } from '../../i18n/I18nProvider.tsx';
import { useAppStore } from '../../store/appStore.ts';
import { useSurfaceStore } from '../../store/surface.ts';

const projects = [
  { path: '/work/alpha', name: 'Alpha', addedAt: 1, lastUsedAt: 2 },
  { path: '/work/beta', name: 'Beta', addedAt: 1, lastUsedAt: 1 },
];

const listeners = new Map();
const emit = (channel, payload) => {
  const list = listeners.get(channel) || [];
  for (const fn of list) fn(payload);
};

let seq = 0;
let definitions = [
  {
    id: 'auto-partner-1',
    revisionId: 'rev-p1',
    name: 'Partner Weekly Brief',
    prompt: 'Draft weekly summary.',
    projectRoot: '/work/beta',
    surface: 'partner',
    enabled: true,
    state: 'ready',
    sessionMode: 'isolated',
    toolProfile: 'report_writer',
    permissionMode: 'accept-edits',
    missedRun: 'skip',
    overlap: 'skip',
    triggers: [],
    quietHits: 0,
    firedHits: 0,
    createdAt: '2026-12-20T09:00:00.000Z',
    updatedAt: '2026-12-20T09:00:00.000Z',
  },
];
const runsByDef = new Map();
const openedSessions = [];

window.__openedSessions = openedSessions;
window.__emitAutomationChanged = (payload) => emit('automation.changed', payload);
window.__setRunStatus = (defId, runId, status, summary) => {
  const list = runsByDef.get(defId) || [];
  const next = list.map((r) => (r.id === runId ? { ...r, status, summary } : r));
  runsByDef.set(defId, next);
  definitions = definitions.map((d) =>
    d.id === defId ? { ...d, lastRunStatus: status, state: status === 'completed' ? 'ready' : d.state } : d,
  );
  emit('automation.changed', { reason: 'run_updated', definitionId: defId, runId });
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
    if (channel === 'project.list') return { ok: true, data: { projects } };
    if (channel === 'session.list') return { ok: true, data: { sessions: [] } };
    if (channel === 'session.listRunning') return { ok: true, data: { peers: [] } };
    if (channel === 'automation.list') {
      const filtered = definitions.filter((d) => {
        if (input?.surface && d.surface !== input.surface) return false;
        if (input?.projectRoot && d.projectRoot !== input.projectRoot) return false;
        return true;
      });
      return { ok: true, data: { automations: filtered } };
    }
    if (channel === 'automation.create') {
      seq += 1;
      const now = '2026-12-20T10:00:00.000Z';
      const item = {
        id: 'auto-' + seq,
        revisionId: 'rev-' + seq,
        name: input.name.trim(),
        prompt: input.prompt.trim(),
        projectRoot: input.projectRoot,
        surface: input.surface,
        enabled: input.enabled ?? true,
        state: (input.enabled ?? true) ? 'ready' : 'paused',
        sessionMode: input.sessionMode ?? 'isolated',
        toolProfile: input.toolProfile ?? 'monitor_readonly',
        permissionMode: input.permissionMode ?? 'accept-edits',
        missedRun: 'skip',
        overlap: 'skip',
        triggers: [],
        quietHits: 0,
        firedHits: 0,
        createdAt: now,
        updatedAt: now,
      };
      definitions = [item, ...definitions];
      emit('automation.changed', { reason: 'created', definitionId: item.id });
      return { ok: true, data: { automation: item } };
    }
    if (channel === 'automation.update') {
      const idx = definitions.findIndex((d) => d.id === input.id);
      if (idx < 0) return { ok: false, error: { code: 'HANDLER_ERROR', message: 'Not found' } };
      const cur = definitions[idx];
      if (cur.revisionId !== input.expectedRevisionId) {
        return { ok: false, error: { code: 'HANDLER_ERROR', message: 'Revision conflict' } };
      }
      seq += 1;
      const next = {
        ...cur,
        revisionId: 'rev-' + seq,
        name: input.name ?? cur.name,
        prompt: input.prompt ?? cur.prompt,
        projectRoot: input.projectRoot ?? cur.projectRoot,
        surface: input.surface ?? cur.surface,
        toolProfile: input.toolProfile ?? cur.toolProfile,
        permissionMode: input.permissionMode ?? cur.permissionMode,
      };
      definitions = definitions.map((d) => (d.id === next.id ? next : d));
      emit('automation.changed', { reason: 'updated', definitionId: next.id });
      return { ok: true, data: { automation: next } };
    }
    if (channel === 'automation.setEnabled') {
      const cur = definitions.find((d) => d.id === input.id);
      seq += 1;
      const next = {
        ...cur,
        revisionId: 'rev-' + seq,
        enabled: input.enabled,
        state: input.enabled ? 'ready' : 'paused',
      };
      definitions = definitions.map((d) => (d.id === next.id ? next : d));
      emit('automation.changed', { reason: 'enabled_changed', definitionId: next.id });
      return { ok: true, data: { automation: next } };
    }
    if (channel === 'automation.delete') {
      definitions = definitions.filter((d) => d.id !== input.id);
      runsByDef.delete(input.id);
      emit('automation.changed', { reason: 'deleted', definitionId: input.id });
      return { ok: true, data: { deleted: true } };
    }
    if (channel === 'automation.runNow') {
      const cur = definitions.find((d) => d.id === input.id);
      seq += 1;
      const run = {
        id: 'run-' + seq,
        definitionId: cur.id,
        revisionId: cur.revisionId,
        triggerKind: 'manual',
        requestId: 'f097:' + cur.id + ':' + cur.revisionId + ':manual-' + seq,
        status: 'waiting_interaction',
        sessionId: 'sess-' + seq,
        runId: 'host-run-' + seq,
        startedAt: '2026-12-20T10:05:00.000Z',
      };
      runsByDef.set(cur.id, [run, ...(runsByDef.get(cur.id) || [])]);
      const next = {
        ...cur,
        state: 'running',
        lastRunAt: run.startedAt,
        lastRunStatus: run.status,
        lastRunSessionId: run.sessionId,
        firedHits: cur.firedHits + 1,
      };
      definitions = definitions.map((d) => (d.id === next.id ? next : d));
      emit('automation.changed', { reason: 'run_updated', definitionId: cur.id, runId: run.id });
      return { ok: true, data: { run, automation: next } };
    }
    if (channel === 'automation.listRuns') {
      return { ok: true, data: { runs: runsByDef.get(input.definitionId) || [] } };
    }
    return { ok: false, error: { code: 'HANDLER_ERROR', message: 'Unused channel: ' + channel } };
  },
};

useAppStore.setState({
  projects,
  expandedProjects: {},
  sessions: [],
  currentSessionId: null,
  currentProjectPath: '/work/alpha',
  sessionFlags: {},
});
useSurfaceStore.setState({ currentSurface: 'code' });

function HarnessApp() {
  const [open, setOpen] = useState(false);
  const currentSurface = useSurfaceStore((s) => s.currentSurface);
  return (
    <I18nProvider>
      <div style={{ display: 'flex', width: 1180, height: 740 }}>
        <LeftSidebar
          width={260}
          wikiActive={false}
          onOpenWiki={() => setOpen(false)}
          automationsActive={open}
          onOpenAutomations={() => setOpen(true)}
          onOpenSettings={() => {}}
          onNavigate={() => setOpen(false)}
        />
        <div style={{ flex: 1, display: 'flex', minWidth: 0 }}>
          {open ? (
            <AutomationsWorkspace
              onClose={() => setOpen(false)}
              onOpenSession={(sessionId, surface, projectRoot) => {
                openedSessions.push({ sessionId, surface, projectRoot });
                setOpen(false);
                if (surface !== currentSurface) {
                  useSurfaceStore.getState().setSurface(surface);
                }
                useAppStore.getState().setCurrentSession(sessionId);
              }}
            />
          ) : (
            <div data-testid="main-conversation-pane">Conversation ({currentSurface})</div>
          )}
        </div>
      </div>
    </I18nProvider>
  );
}

createRoot(document.getElementById('root')).render(<HarnessApp />);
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
    plugins: [
      {
        name: 'vite-assets',
        setup(builder) {
          builder.onResolve({ filter: /\?(?:url|inline|worker)$/ }, (args) => ({
            path: args.path,
            namespace: 'asset',
          }));
          builder.onLoad({ filter: /.*/, namespace: 'asset' }, (args) => ({
            contents: args.path.endsWith('?worker') ? 'export default class {}' : 'export default ""',
            loader: 'js',
          }));
        },
      },
    ],
  });
}

test(
  'Automations sidebar nav works in Coder and Partner, supports CRUD, Run Now timeline, deep-link, and G02 note',
  { skip: !existsSync(chromium.executablePath()) },
  async (t) => {
    const bundle = await bundleFixture();
    const browser = await chromium.launch({ headless: true });
    t.after(async () => {
      await browser.close();
    });

    const page = await browser.newPage({ viewport: { width: 1200, height: 760 } });
    page.setDefaultTimeout(5000);
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    await page.route('https://automations.test/', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }),
    );
    await page.goto('https://automations.test/');
    await page.evaluate(() => localStorage.setItem('kodax-space.languageMode', 'en-US'));
    await page.addScriptTag({ content: bundle.outputFiles[0]!.text });

    // Sidebar nav button exists right beside Knowledge Base in Coder surface
    const wikiNav = page.getByTestId('sidebar-wiki-nav');
    const autoNav = page.getByTestId('sidebar-automations-nav');
    await wikiNav.waitFor({ state: 'visible' });
    await autoNav.waitFor({ state: 'visible' });

    // Open Automations workspace
    await autoNav.click();
    await page.getByTestId('automations-workspace').waitFor({ state: 'visible' });
    await page.getByTestId('automation-g02-note').waitFor({ state: 'visible' });

    // Create a Coder automation
    await page.getByTestId('automation-new-btn').click();
    await page.getByTestId('automation-input-name').fill('Nightly Repo Scan');
    await page.getByTestId('automation-input-prompt').fill('Check recent commits for TODOs.');
    await page.getByTestId('automation-input-project').selectOption('/work/alpha');
    await page.getByTestId('automation-input-surface').selectOption('code');
    await page.getByTestId('automation-input-tool-profile').selectOption('monitor_readonly');
    await page.getByTestId('automation-input-permission-mode').selectOption('plan');
    await page.getByTestId('automation-form-submit').click();

    const createdCard = page.getByTestId('automation-card-auto-1');
    await createdCard.waitFor({ state: 'visible' });
    assert.match((await createdCard.textContent()) ?? '', /Nightly Repo Scan/);

    // Surface filter works for Coder vs Partner
    await page.getByTestId('automation-filter-surface-partner').click();
    await page.getByTestId('automation-card-auto-partner-1').waitFor({ state: 'visible' });
    assert.equal(await createdCard.count(), 0);

    await page.getByTestId('automation-filter-surface-all').click();
    await createdCard.waitFor({ state: 'visible' });

    // Edit the created automation
    await createdCard.click();
    await page.getByTestId('automation-edit-auto-1').click();
    await page.getByTestId('automation-input-name').fill('Nightly Repo Scan v2');
    await page.getByTestId('automation-input-tool-profile').selectOption('report_writer');
    await page.getByTestId('automation-form-submit').click();
    await page.waitForFunction(() =>
      document.querySelector('[data-testid="automation-card-auto-1"]')?.textContent?.includes(
        'Nightly Repo Scan v2',
      ),
    );

    // Disable and re-enable
    await page.getByTestId('automation-toggle-auto-1').click();
    await page.waitForFunction(() =>
      document.querySelector('[data-testid="automation-card-auto-1"]')?.textContent?.includes(
        'Paused',
      ),
    );
    await page.getByTestId('automation-toggle-auto-1').click();
    await page.waitForFunction(() =>
      document.querySelector('[data-testid="automation-card-auto-1"]')?.textContent?.includes(
        'Ready',
      ),
    );

    // Run Now -> waiting_interaction appears in timeline, then push updates to completed
    await page.getByTestId('automation-run-now-auto-1').click();
    const timeline = page.getByTestId('automation-run-timeline');
    await timeline.waitFor({ state: 'visible' });
    await page.waitForFunction(() =>
      document.querySelector('[data-testid="automation-run-timeline"]')?.textContent?.includes(
        'Waiting for approval',
      ),
    );

    await page.evaluate(() => {
      const w = window as unknown as {
        __setRunStatus: (defId: string, runId: string, status: string, summary: string) => void;
      };
      w.__setRunStatus('auto-1', 'run-5', 'completed', 'Found 2 TODO items.');
    });
    await page.waitForFunction(() =>
      document.querySelector('[data-testid="automation-run-timeline"]')?.textContent?.includes(
        'Found 2 TODO items.',
      ),
    );

    // Deep-link from timeline opens the session and closes the workspace
    await page.getByTestId('automation-open-session-sess-5').click();
    await page.getByTestId('main-conversation-pane').waitFor({ state: 'visible' });
    const opened = await page.evaluate(
      () =>
        (window as unknown as { __openedSessions: Array<{ sessionId: string; surface: string }> })
          .__openedSessions,
    );
    assert.equal(opened.length, 1);
    assert.equal(opened[0]?.sessionId, 'sess-5');
    assert.equal(opened[0]?.surface, 'code');

    // Reopen Automations workspace in Partner surface too (sidebar nav remains available)
    await page.getByRole('button', { name: 'Partner', exact: true }).click();
    await autoNav.waitFor({ state: 'visible' });
    await autoNav.click();
    await page.getByTestId('automations-workspace').waitFor({ state: 'visible' });

    // Delete with confirmation removes the automation
    await page.getByTestId('automation-card-auto-1').click();
    await page.getByTestId('automation-delete-auto-1').click();
    await page.getByTestId('automation-delete-confirm-auto-1').click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="automation-card-auto-1"]') === null,
    );
    assert.deepEqual(pageErrors, []);
  },
);
