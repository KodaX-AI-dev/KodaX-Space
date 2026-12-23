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
import { BackgroundTasksSection } from '../../shell/BackgroundTasksSection.tsx';
import { AutomationsWorkspace } from './AutomationsWorkspace.tsx';
import { I18nProvider } from '../../i18n/I18nProvider.tsx';
import { useAppStore } from '../../store/appStore.ts';
import { subscribeSessionFlagChanges } from '../../store/sessionFlagSync.ts';
import { subscribeAppBadgeCount } from '../notifications/useAppBadgeCount.ts';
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
    continuityRuns: 3,
    toolProfile: 'report_writer',
    permissionMode: 'accept-edits',
    missedRun: 'skip',
    overlap: 'skip',
    triggers: [],
    quietHits: 0,
    firedHits: 0,
    stats: { quietHits: 0, zeroTokenQuietHits: 0, firedHits: 0, totalTokens: 0 },
    createdAt: '2026-12-20T09:00:00.000Z',
    updatedAt: '2026-12-20T09:00:00.000Z',
  },
];
const runsByDef = new Map();
const openedSessions = [];
const badgeCounts = [];
const resolveActions = [];
const dryRunCalls = [];
const schedulesBySession = new Map();
const deletedSchedules = [];

window.__openedSessions = openedSessions;
window.__badgeCounts = badgeCounts;
window.__resolveActions = resolveActions;
window.__dryRunCalls = dryRunCalls;
window.__deletedSchedules = deletedSchedules;
window.__setSessionSchedules = (sessionId, items) => {
  schedulesBySession.set(sessionId, items);
};
window.__selectSession = (sessionId, surface) => {
  if (surface) useSurfaceStore.getState().setSurface(surface);
  useAppStore.getState().setCurrentSession(sessionId);
};
window.__emitAutomationChanged = (payload) => emit('automation.changed', payload);
window.__setNeedsReview = (defId, reviewReason) => {
  definitions = definitions.map((d) =>
    d.id === defId ? { ...d, state: 'needs_review', enabled: false, reviewReason } : d,
  );
  emit('automation.changed', { reason: 'updated', definitionId: defId });
};
window.__setZeroTokenQuietHits = (defId, count) => {
  definitions = definitions.map((d) => {
    if (d.id !== defId) return d;
    const prev = d.stats || { quietHits: d.quietHits, zeroTokenQuietHits: 0, firedHits: d.firedHits, totalTokens: 0 };
    return { ...d, stats: { ...prev, zeroTokenQuietHits: count } };
  });
  emit('automation.changed', { reason: 'updated', definitionId: defId });
};
window.__setLastCheckedAt = (defId, epochMs) => {
  definitions = definitions.map((d) => {
    if (d.id !== defId) return d;
    const prev = d.stats || { quietHits: d.quietHits, zeroTokenQuietHits: 0, firedHits: d.firedHits, totalTokens: 0 };
    return { ...d, stats: { ...prev, lastCheckedAt: epochMs } };
  });
  emit('automation.changed', { reason: 'updated', definitionId: defId });
};
window.__seedDefinition = (def) => {
  definitions = [def, ...definitions];
  emit('automation.changed', { reason: 'created', definitionId: def.id });
};
window.__recordQuietRun = (defId, sessionId, tokens, quietReason) => {
  seq += 1;
  const run = {
    id: 'run-quiet-' + seq,
    definitionId: defId,
    revisionId: 'rev-q',
    triggerKind: 'schedule',
    requestId: 'f097:' + defId + ':rev-q:q-' + seq,
    status: 'completed',
    sessionId,
    runId: 'host-quiet-' + seq,
    quiet: true,
    quietReason,
    inputTokens: Math.floor(tokens * 0.7),
    outputTokens: tokens - Math.floor(tokens * 0.7),
    totalTokens: tokens,
    startedAt: '2026-12-20T10:15:00.000Z',
    endedAt: '2026-12-20T10:15:05.000Z',
  };
  runsByDef.set(defId, [run, ...(runsByDef.get(defId) || [])]);
  definitions = definitions.map((d) => {
    if (d.id !== defId) return d;
    const prevStats = d.stats || { quietHits: d.quietHits, zeroTokenQuietHits: 0, firedHits: d.firedHits, totalTokens: 0 };
    return {
      ...d,
      state: 'ready',
      lastRunAt: run.startedAt,
      lastRunStatus: 'completed',
      lastRunSessionId: sessionId,
      quietHits: d.quietHits + 1,
      firedHits: d.firedHits + 1,
      stats: {
        quietHits: prevStats.quietHits + 1,
        zeroTokenQuietHits: prevStats.zeroTokenQuietHits,
        firedHits: prevStats.firedHits + 1,
        totalTokens: prevStats.totalTokens + tokens,
      },
    };
  });
  // Add the isolated session to store & simulate main-process auto-archive push
  const curSessions = useAppStore.getState().sessions;
  useAppStore.setState({
    sessions: [
      ...curSessions,
      {
        sessionId,
        projectRoot: '/work/alpha',
        provider: 'mock',
        reasoningMode: 'auto',
        permissionMode: 'plan',
        agentMode: 'ama',
        surface: 'code',
        title: 'Quiet Check',
        createdAt: 1700000000000,
        lastActivityAt: 1700000000000,
      },
    ],
  });
  emit('session.flags.changed', {
    flags: { [sessionId]: { archivedAt: 1700000005000 } },
    clearUnreadSessionIds: [sessionId],
  });
  emit('automation.changed', { reason: 'run_updated', definitionId: defId, runId: run.id });
  return run.id;
};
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
    if (channel === 'session.listSchedules') {
      return { ok: true, data: { items: schedulesBySession.get(input?.sessionId) || [] } };
    }
    if (channel === 'session.deleteSchedule') {
      deletedSchedules.push(input);
      const cur = schedulesBySession.get(input?.sessionId) || [];
      schedulesBySession.set(
        input?.sessionId,
        cur.filter((item) => item.id !== input?.scheduleId),
      );
      return { ok: true, data: { deleted: true } };
    }
    if (channel === 'automation.list') {
      const filtered = definitions.filter((d) => {
        if (input?.surface && d.surface !== input.surface) return false;
        if (input?.projectRoot && d.projectRoot !== input.projectRoot) return false;
        return true;
      });
      return { ok: true, data: { automations: filtered } };
    }
    if (channel === 'automation.previewSchedule') {
      const base = Date.parse('2026-12-21T09:00:00.000Z');
      const count = input?.count ?? 3;
      const nextRuns = Array.from({ length: count }, (_, idx) => base + idx * 3600_000);
      const summary = (input?.triggers || [])
        .map((tr) => {
          if (tr.kind === 'schedule') return tr.cadence + ' @ ' + tr.times.join(', ');
          if (tr.kind === 'timer') return 'every ' + tr.seconds + 's' + (tr.window ? ' (' + tr.window.start + '-' + tr.window.end + ')' : '');
          if (tr.kind === 'once') return 'once @ ' + tr.at;
          return tr.kind;
        })
        .join('; ');
      return { ok: true, data: { nextRuns, summary } };
    }
    if (channel === 'automation.create') {
      seq += 1;
      const now = '2026-12-20T10:00:00.000Z';
      const triggers = input.triggers ?? [];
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
        continuityRuns: input.continuityRuns ?? 3,
        toolProfile: input.toolProfile ?? 'monitor_readonly',
        permissionMode: input.permissionMode ?? 'accept-edits',
        missedRun: input.missedRun ?? 'skip',
        overlap: input.overlap ?? 'skip',
        ...(input.budget ? { budget: input.budget } : {}),
        triggers,
        ...(triggers.length > 0 ? { nextFireAt: '2026-12-21T09:00:00.000Z' } : {}),
        quietHits: 0,
        firedHits: 0,
        stats: { quietHits: 0, zeroTokenQuietHits: 0, firedHits: 0, totalTokens: 0 },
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
      const nextTriggers = input.triggers ?? cur.triggers;
      const next = {
        ...cur,
        revisionId: 'rev-' + seq,
        name: input.name ?? cur.name,
        prompt: input.prompt ?? cur.prompt,
        projectRoot: input.projectRoot ?? cur.projectRoot,
        surface: input.surface ?? cur.surface,
        sessionMode: input.sessionMode ?? cur.sessionMode,
        continuityRuns: input.continuityRuns ?? cur.continuityRuns,
        toolProfile: input.toolProfile ?? cur.toolProfile,
        permissionMode: input.permissionMode ?? cur.permissionMode,
        missedRun: input.missedRun ?? cur.missedRun,
        overlap: input.overlap ?? cur.overlap,
        budget: input.budget === null ? undefined : (input.budget ?? cur.budget),
        triggers: nextTriggers,
        ...(nextTriggers.length > 0 ? { nextFireAt: '2026-12-21T09:00:00.000Z' } : { nextFireAt: undefined }),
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
    if (channel === 'automation.dryRunTrigger') {
      dryRunCalls.push(input);
      if (input.trigger.kind === 'watch' && input.trigger.path.includes('.env')) {
        return {
          ok: true,
          data: {
            matched: false,
            zeroTokenQuiet: false,
            summary: 'Sensitive file path is not allowed: .env',
            errorKind: 'policy',
            errorMessage: 'Sensitive file path is not allowed: .env',
          },
        };
      }
      if (input.trigger.kind === 'feed') {
        if (input.trigger.url.includes('169.254.169.254')) {
          return {
            ok: true,
            data: {
              matched: false,
              zeroTokenQuiet: false,
              summary: 'Tier 0 or invalid target URL permanently blocked',
              errorKind: 'policy',
              errorMessage: 'Tier 0 or invalid target URL permanently blocked',
            },
          };
        }
        return {
          ok: true,
          data: {
            matched: true,
            zeroTokenQuiet: false,
            summary: 'Detected 1 new matching feed item(s).',
            deltaPreview: '<<<EXTERNAL_REFERENCE_DATA>>>\\n[Feed Trigger] Security Advisory v2\\n<<<END_EXTERNAL_REFERENCE_DATA>>>',
            nextCursor: '{"v":1,"kind":"feed","seenIds":["item-1"]}',
          },
        };
      }
      if (input.trigger.kind === 'data_watch') {
        if (input.trigger.url.includes('/login')) {
          return {
            ok: true,
            data: {
              matched: false,
              zeroTokenQuiet: false,
              summary: 'Liveness sentinel detected login HTML page',
              errorKind: 'auth',
              errorMessage: 'Liveness sentinel detected login HTML page',
            },
          };
        }
        return {
          ok: true,
          data: {
            matched: true,
            zeroTokenQuiet: false,
            summary: 'Value 42 satisfied > 10.',
            deltaPreview: '<<<EXTERNAL_REFERENCE_DATA>>>\\nValue: 42\\n<<<END_EXTERNAL_REFERENCE_DATA>>>',
            nextCursor: '{"v":1,"kind":"data_watch","lastHash":"abc"}',
          },
        };
      }
      return {
        ok: true,
        data: {
          matched: true,
          zeroTokenQuiet: false,
          summary: 'Detected 128 new bytes in ' + input.trigger.path,
          deltaPreview: '<<<EXTERNAL_REFERENCE_DATA>>>\\nERROR: build failed\\n<<<END_EXTERNAL_REFERENCE_DATA>>>',
          nextCursor: '{"v":1,"stream":"file_tail","inode":"1","dev":"1","byteOffset":128}',
        },
      };
    }
    if (channel === 'automation.resolveReview') {
      resolveActions.push(input);
      const cur = definitions.find((d) => d.id === input.definitionId);
      if (!cur) return { ok: false, error: { code: 'HANDLER_ERROR', message: 'Not found' } };
      seq += 1;
      const next = {
        ...cur,
        revisionId: 'rev-' + seq,
        state: 'ready',
        enabled: true,
        reviewReason: undefined,
      };
      definitions = definitions.map((d) => (d.id === next.id ? next : d));
      emit('automation.changed', { reason: 'updated', definitionId: next.id });
      return { ok: true, data: { definition: next } };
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
subscribeSessionFlagChanges(window.kodaxSpace);
subscribeAppBadgeCount(useAppStore, (count) => badgeCounts.push(count));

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
            <div style={{ flex: 1, display: 'flex', minWidth: 0 }}>
              <div style={{ flex: 1 }} data-testid="main-conversation-pane">Conversation ({currentSurface})</div>
              <aside style={{ width: 280 }} data-testid="right-task-dock">
                <BackgroundTasksSection focusRequest={{ section: null, seq: 0 }} />
              </aside>
            </div>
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
  'Automations sidebar nav works in Coder and stays out of Partner, supports CRUD, Run Now timeline, deep-link, and G02 note',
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

    // Partner offers neither entry; both are opened from Coder.
    await page.getByRole('button', { name: 'Partner', exact: true }).click();
    await page.getByTestId('partner-works-nav').waitFor({ state: 'visible' });
    assert.equal(await autoNav.count(), 0);
    assert.equal(await wikiNav.count(), 0);
    await page.getByRole('button', { name: 'Coder', exact: true }).click();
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

test(
  'Multi-trigger form supports adding/removing schedule + timer with window, live previewSchedule next 3 runs, policies, and card summary',
  { skip: !existsSync(chromium.executablePath()) },
  async (t) => {
    const bundle = await bundleFixture();
    const browser = await chromium.launch({ headless: true });
    t.after(async () => {
      await browser.close();
    });

    const page = await browser.newPage({ viewport: { width: 1200, height: 820 } });
    page.setDefaultTimeout(5000);
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    await page.route('https://automations.test/', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }),
    );
    await page.goto('https://automations.test/');
    await page.evaluate(() => localStorage.setItem('kodax-space.languageMode', 'en-US'));
    await page.addScriptTag({ content: bundle.outputFiles[0]!.text });

    await page.getByTestId('sidebar-automations-nav').click();
    await page.getByTestId('automations-workspace').waitFor({ state: 'visible' });
    await page.getByTestId('automation-new-btn').click();

    await page.getByTestId('automation-input-name').fill('Scheduled Multi-Rule Check');
    await page.getByTestId('automation-input-prompt').fill('Inspect CI status and summarize.');

    // Add schedule trigger with multi-time chips (default 09:00 + add 18:30)
    await page.getByTestId('automation-add-trigger-schedule').click();
    await page.getByTestId('automation-trigger-cadence-0').selectOption('weekdays');
    await page.getByTestId('automation-trigger-time-input-0').fill('18:30');
    await page.getByTestId('automation-trigger-add-time-0').click();

    // Add timer trigger with active window 09:00-18:00
    await page.getByTestId('automation-add-trigger-timer').click();
    await page.getByTestId('automation-trigger-interval-value-1').fill('2');
    await page.getByTestId('automation-trigger-interval-unit-1').selectOption('hours');
    await page.getByTestId('automation-trigger-window-toggle-1').check();
    await page.getByTestId('automation-trigger-window-start-1').fill('09:00');
    await page.getByTestId('automation-trigger-window-end-1').fill('18:00');

    // Add a third once trigger and then remove it to test removal
    await page.getByTestId('automation-add-trigger-once').click();
    await page.getByTestId('automation-trigger-row-2').waitFor({ state: 'visible' });
    await page.getByTestId('automation-remove-trigger-2').click();
    assert.equal(await page.getByTestId('automation-trigger-row-2').count(), 0);

    // Configure missedRun and overlap policies
    await page.getByTestId('automation-input-missed-run').selectOption('run-once');
    await page.getByTestId('automation-input-overlap').selectOption('serialize');

    // Verify live schedule preview displays summary and 3 upcoming run times
    const previewBox = page.getByTestId('automation-schedule-preview');
    await previewBox.waitFor({ state: 'visible' });
    await page.waitForFunction(() => {
      const text = document.querySelector('[data-testid="automation-preview-summary"]')?.textContent ?? '';
      return text.includes('18:30') && text.includes('09:00-18:00');
    });
    assert.equal(await page.locator('[data-testid^="automation-preview-run-"]').count(), 3);

    // Save and verify card displays trigger summary and next scheduled run time
    await page.getByTestId('automation-form-submit').click();
    const card = page.getByTestId('automation-card-auto-1');
    await card.waitFor({ state: 'visible' });
    const cardTriggers = page.getByTestId('automation-card-triggers-auto-1');
    await cardTriggers.waitFor({ state: 'visible' });
    assert.match((await cardTriggers.textContent()) ?? '', /09:00.*18:30|18:30/);
    const cardNextRun = page.getByTestId('automation-card-next-run-auto-1');
    await cardNextRun.waitFor({ state: 'visible' });
    assert.ok(((await cardNextRun.textContent()) ?? '').trim().length > 0);

    // Reopen Edit and confirm triggers & policies were preserved
    await page.getByTestId('automation-edit-auto-1').click();
    assert.equal(await page.getByTestId('automation-trigger-row-0').count(), 1);
    assert.equal(await page.getByTestId('automation-trigger-row-1').count(), 1);
    assert.equal(await page.getByTestId('automation-input-missed-run').inputValue(), 'run-once');
    assert.equal(await page.getByTestId('automation-input-overlap').inputValue(), 'serialize');
    assert.deepEqual(pageErrors, []);
  },
);

test(
  'Session mode & continuityRuns controls, quiet run stats/badge/deep-link, and zero sidebar/F145 badge noise for auto-archived quiet sessions',
  { skip: !existsSync(chromium.executablePath()) },
  async (t) => {
    const bundle = await bundleFixture();
    const browser = await chromium.launch({ headless: true });
    t.after(async () => {
      await browser.close();
    });

    const page = await browser.newPage({ viewport: { width: 1200, height: 820 } });
    page.setDefaultTimeout(5000);
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    await page.route('https://automations.test/', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }),
    );
    await page.goto('https://automations.test/');
    await page.evaluate(() => localStorage.setItem('kodax-space.languageMode', 'en-US'));
    await page.addScriptTag({ content: bundle.outputFiles[0]!.text });

    await page.getByTestId('sidebar-automations-nav').click();
    await page.getByTestId('automations-workspace').waitFor({ state: 'visible' });
    await page.getByTestId('automation-new-btn').click();

    await page.getByTestId('automation-input-name').fill('Quiet Continuity Monitor');
    await page.getByTestId('automation-input-prompt').fill('Check errors; mark quiet if clean.');

    // Session mode defaults to isolated with continuityRuns visible (default 3)
    const sessionModeSelect = page.getByTestId('automation-input-session-mode');
    const continuitySelect = page.getByTestId('automation-input-continuity-runs');
    assert.equal(await sessionModeSelect.inputValue(), 'isolated');
    await continuitySelect.waitFor({ state: 'visible' });
    assert.equal(await continuitySelect.inputValue(), '3');

    // Switching to reuse_dedicated hides continuityRuns; switching back restores it
    await sessionModeSelect.selectOption('reuse_dedicated');
    assert.equal(await continuitySelect.count(), 0);
    await sessionModeSelect.selectOption('isolated');
    await continuitySelect.selectOption('2');

    await page.getByTestId('automation-form-submit').click();
    await page.getByTestId('automation-card-auto-1').waitFor({ state: 'visible' });

    // Reopen edit and verify sessionMode + continuityRuns persisted
    await page.getByTestId('automation-edit-auto-1').click();
    assert.equal(await page.getByTestId('automation-input-session-mode').inputValue(), 'isolated');
    assert.equal(await page.getByTestId('automation-input-continuity-runs').inputValue(), '2');
    await page.getByTestId('automation-form-cancel').click();

    // Record an LLM quiet auto-archived run and verify stats + quiet badge + zero badge noise
    const quietRunId = await page.evaluate(() =>
      (
        window as unknown as {
          __recordQuietRun: (defId: string, sid: string, tokens: number, reason: string) => string;
        }
      ).__recordQuietRun('auto-1', 'sess-quiet-archived', 240, 'All metrics within baseline'),
    );

    const statsBar = page.getByTestId('automation-detail-stats');
    await statsBar.waitFor({ state: 'visible' });
    await page.waitForFunction(() =>
      document.querySelector('[data-testid="automation-detail-stats"]')?.textContent?.includes('240'),
    );
    const statsText = (await statsBar.textContent()) ?? '';
    assert.match(statsText, /Fired:\s*1/);
    assert.match(statsText, /Quiet:\s*1/);
    assert.match(statsText, /Tokens:\s*240/);

    const quietBadge = page.getByTestId(`automation-run-quiet-${quietRunId}`);
    await quietBadge.waitFor({ state: 'visible' });
    assert.match((await page.getByTestId(`automation-run-row-${quietRunId}`).textContent()) ?? '', /All metrics within baseline/);

    // Verify F145 badge count stayed strictly 0 and archived quiet session is NOT in sidebar unread dots
    const badgeCounts = await page.evaluate(
      () => (window as unknown as { __badgeCounts: number[] }).__badgeCounts,
    );
    assert.deepEqual(badgeCounts, [0]);
    assert.equal(await page.locator('[data-testid="sidebar-attention-bar"]').count(), 0);

    // Quiet auto-archived run row is still clickable via Open Session deep-link
    await page.getByTestId('automation-open-session-sess-quiet-archived').click();
    await page.getByTestId('main-conversation-pane').waitFor({ state: 'visible' });
    const opened = await page.evaluate(
      () =>
        (window as unknown as { __openedSessions: Array<{ sessionId: string; surface: string }> })
          .__openedSessions,
    );
    assert.equal(opened.at(-1)?.sessionId, 'sess-quiet-archived');
    assert.deepEqual(pageErrors, []);
  },
);

test(
  'Watch trigger form, inline dryRunTrigger preview/policy error, zeroTokenQuietHits stats, and needs_review recovery buttons',
  { skip: !existsSync(chromium.executablePath()) },
  async (t) => {
    const bundle = await bundleFixture();
    const browser = await chromium.launch({ headless: true });
    t.after(async () => {
      await browser.close();
    });

    const page = await browser.newPage({ viewport: { width: 1200, height: 840 } });
    page.setDefaultTimeout(5000);
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    await page.route('https://automations.test/', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }),
    );
    await page.goto('https://automations.test/');
    await page.evaluate(() => localStorage.setItem('kodax-space.languageMode', 'en-US'));
    await page.addScriptTag({ content: bundle.outputFiles[0]!.text });

    await page.getByTestId('sidebar-automations-nav').click();
    await page.getByTestId('automations-workspace').waitFor({ state: 'visible' });
    await page.getByTestId('automation-new-btn').click();

    await page.getByTestId('automation-input-name').fill('Build Log Watcher');
    await page.getByTestId('automation-input-prompt').fill('Summarize newly appended build errors.');
    await page.getByTestId('automation-input-tool-profile').selectOption('report_writer');

    // Add watch trigger and test sensitive path policy rejection via dryRunTrigger
    await page.getByTestId('automation-add-trigger-watch').click();
    await page.getByTestId('automation-trigger-watch-path-0').fill('.env');
    await page.getByTestId('automation-trigger-watch-stream-0').selectOption('file_tail');
    await page.getByTestId('automation-trigger-test-0').click();

    const testResult = page.getByTestId('automation-trigger-test-result-0');
    await testResult.waitFor({ state: 'visible' });
    assert.match((await testResult.textContent()) ?? '', /policy/i);
    assert.match((await testResult.textContent()) ?? '', /Sensitive file path/);

    // Switch to valid log path, configure debounce & cooldown, re-test trigger
    await page.getByTestId('automation-trigger-watch-path-0').fill('logs/build.log');
    await page.getByTestId('automation-trigger-watch-debounce-0').fill('10');
    await page.getByTestId('automation-trigger-watch-cooldown-0').fill('60');
    await page.getByTestId('automation-trigger-test-0').click();
    await testResult.waitFor({ state: 'visible' });
    assert.match((await testResult.textContent()) ?? '', /ERROR: build failed/);

    // Save and verify watch label + zeroTokenQuietHits stats display
    await page.getByTestId('automation-form-submit').click();
    const card = page.getByTestId('automation-card-auto-1');
    await card.waitFor({ state: 'visible' });
    assert.match((await page.getByTestId('automation-card-triggers-auto-1').textContent()) ?? '', /logs\/build\.log/);

    await page.evaluate(() => {
      (window as unknown as { __setZeroTokenQuietHits: (id: string, n: number) => void }).__setZeroTokenQuietHits(
        'auto-1',
        7,
      );
    });
    const zeroTokenStat = page.getByTestId('automation-stat-zero-token');
    await zeroTokenStat.waitFor({ state: 'visible' });
    await page.waitForFunction(() =>
      document.querySelector('[data-testid="automation-stat-zero-token"]')?.textContent?.includes('7'),
    );

    // Transition to needs_review and verify recovery banner & commit_continue button
    await page.evaluate(() => {
      (window as unknown as { __setNeedsReview: (id: string, reason: string) => void }).__setNeedsReview(
        'auto-1',
        'Write-capable run interrupted after unexpected restart.',
      );
    });
    const banner = page.getByTestId('automation-needs-review-banner');
    await banner.waitFor({ state: 'visible' });
    assert.match((await banner.textContent()) ?? '', /Write-capable run interrupted/);
    await page.getByTestId('automation-resolve-commit').click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="automation-needs-review-banner"]') === null,
    );

    // Transition to needs_review again and verify skip_resume button
    await page.evaluate(() => {
      (window as unknown as { __setNeedsReview: (id: string, reason: string) => void }).__setNeedsReview(
        'auto-1',
        'Second interruption requiring review.',
      );
    });
    await banner.waitFor({ state: 'visible' });
    await page.getByTestId('automation-resolve-skip').click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="automation-needs-review-banner"]') === null,
    );

    const resolveActions = await page.evaluate(
      () =>
        (window as unknown as { __resolveActions: Array<{ definitionId: string; action: string }> })
          .__resolveActions,
    );
    assert.deepEqual(resolveActions, [
      { definitionId: 'auto-1', action: 'commit_continue' },
      { definitionId: 'auto-1', action: 'skip_resume' },
    ]);
    assert.deepEqual(pageErrors, []);
  },
);

test(
  'Feed and data_watch form fields show gentle Local/LAN badge for localhost & 192.168.x.x URLs, support dryRunTrigger, and display needs_review error state',
  { skip: !existsSync(chromium.executablePath()) },
  async (t) => {
    const bundle = await bundleFixture();
    const browser = await chromium.launch({ headless: true });
    t.after(async () => {
      await browser.close();
    });

    const page = await browser.newPage({ viewport: { width: 1200, height: 860 } });
    page.setDefaultTimeout(5000);
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    await page.route('https://automations.test/', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }),
    );
    await page.goto('https://automations.test/');
    await page.evaluate(() => localStorage.setItem('kodax-space.languageMode', 'en-US'));
    await page.addScriptTag({ content: bundle.outputFiles[0]!.text });

    await page.getByTestId('sidebar-automations-nav').click();
    await page.getByTestId('automations-workspace').waitFor({ state: 'visible' });
    await page.getByTestId('automation-new-btn').click();

    await page.getByTestId('automation-input-name').fill('LAN API & Security Feed');
    await page.getByTestId('automation-input-prompt').fill('Alert when security feed or LAN metrics fire.');

    // 1. Add feed trigger with public URL -> no LAN badge, dryRunTrigger shows matched delta preview
    await page.getByTestId('automation-add-trigger-feed').click();
    await page.getByTestId('automation-trigger-feed-url-0').fill('https://feeds.example.com/security.xml');
    await page.getByTestId('automation-trigger-feed-include-0').fill('security, release');
    await page.getByTestId('automation-trigger-feed-exclude-0').fill('beta');
    assert.equal(await page.locator('[data-testid^="automation-trigger-lan-badge-"]').count(), 0);

    await page.getByTestId('automation-trigger-test-0').click();
    const feedTestRes = page.getByTestId('automation-trigger-test-result-0');
    await feedTestRes.waitFor({ state: 'visible' });
    assert.match((await feedTestRes.textContent()) ?? '', /Security Advisory v2/);

    // 2. Add data_watch trigger with localhost URL -> gentle LAN badge appears (no blocking checkbox!)
    await page.getByTestId('automation-add-trigger-data-watch').click();
    await page.getByTestId('automation-trigger-data-url-1').fill('http://192.168.1.10:3000/metrics');
    await page.getByTestId('automation-trigger-data-extract-kind-1').selectOption('json_path');
    await page.getByTestId('automation-trigger-data-extract-expr-1').fill('queue.depth');
    await page.getByTestId('automation-trigger-data-condition-op-1').selectOption('>');
    await page.getByTestId('automation-trigger-data-condition-value-1').fill('10');
    await page.getByTestId('automation-trigger-data-liveness-expect-1').fill('queue');

    const lanBadge = page.locator('[data-testid^="automation-trigger-lan-badge-"]');
    await lanBadge.first().waitFor({ state: 'visible' });
    assert.match((await lanBadge.first().textContent()) ?? '', /Local \/ LAN target/i);

    // Run dryRunTrigger on LAN data_watch -> succeeds with matched preview
    await page.getByTestId('automation-trigger-test-1').click();
    const dwTestRes = page.getByTestId('automation-trigger-test-result-1');
    await dwTestRes.waitFor({ state: 'visible' });
    assert.match((await dwTestRes.textContent()) ?? '', /Value 42 satisfied/);

    // Test auth liveness error display on dryRunTrigger
    await page.getByTestId('automation-trigger-data-url-1').fill('http://localhost:3000/login');
    await lanBadge.first().waitFor({ state: 'visible' });
    await page.getByTestId('automation-trigger-test-1').click();
    await dwTestRes.waitFor({ state: 'visible' });
    assert.match((await dwTestRes.textContent()) ?? '', /auth/i);
    assert.match((await dwTestRes.textContent()) ?? '', /Liveness sentinel/);

    // Restore LAN metrics URL and save
    await page.getByTestId('automation-trigger-data-url-1').fill('http://192.168.1.10:3000/metrics');
    await page.getByTestId('automation-form-submit').click();

    const card = page.getByTestId('automation-card-auto-1');
    await card.waitFor({ state: 'visible' });
    const summaryText = (await page.getByTestId('automation-card-triggers-auto-1').textContent()) ?? '';
    assert.match(summaryText, /feeds\.example\.com/);
    assert.match(summaryText, /192\.168\.1\.10/);

    // Verify needs_review display for auth/policy pause
    await page.evaluate(() => {
      (window as unknown as { __setNeedsReview: (id: string, reason: string) => void }).__setNeedsReview(
        'auto-1',
        'Liveness sentinel detected login HTML page on HTTP 200.',
      );
    });
    const banner = page.getByTestId('automation-needs-review-banner');
    await banner.waitFor({ state: 'visible' });
    assert.match((await banner.textContent()) ?? '', /Liveness sentinel detected login HTML page/);
    assert.deepEqual(pageErrors, []);
  },
);

test(
  'Dual-surface E2E: Coder/Partner switching, opening Partner automation session from run timeline switches surface & closes workspace, and G02 Task Dock schedules coexist independently',
  { skip: !existsSync(chromium.executablePath()) },
  async (t) => {
    const bundle = await bundleFixture();
    const browser = await chromium.launch({ headless: true });
    t.after(async () => {
      await browser.close();
    });

    const page = await browser.newPage({ viewport: { width: 1240, height: 820 } });
    page.setDefaultTimeout(5000);
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    await page.route('https://automations.test/', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }),
    );
    await page.goto('https://automations.test/');
    await page.evaluate(() => localStorage.setItem('kodax-space.languageMode', 'en-US'));
    await page.addScriptTag({ content: bundle.outputFiles[0]!.text });

    // Seed an active Coder session with a G02 session-scoped schedule in the Task Dock
    await page.evaluate(() => {
      const w = window as unknown as {
        __setSessionSchedules: (
          sid: string,
          items: Array<{ id: string; prompt: string; cron?: string; next: number }>,
        ) => void;
        __selectSession: (sid: string, surface?: 'code' | 'partner') => void;
      };
      w.__setSessionSchedules('sess-coder-live', [
        {
          id: 'sched-g02-1',
          prompt: 'Check ephemeral build timer in this conversation',
          cron: '*/5 * * * *',
          next: Date.parse('2026-12-21T10:05:00.000Z'),
        },
      ]);
      w.__selectSession('sess-coder-live', 'code');
    });

    // Verify Task Dock G02 schedule & F097 distinction hint render on Coder surface
    await page.getByTestId('task-dock-background-section').waitFor({ state: 'visible' });
    await page.getByTestId('background-schedule-sched-g02-1').waitFor({ state: 'visible' });
    await page.getByTestId('task-dock-g02-automations-hint').waitFor({ state: 'visible' });
    assert.match(
      (await page.getByTestId('main-conversation-pane').textContent()) ?? '',
      /Conversation \(code\)/,
    );

    // Open F097 Automations workspace while on Coder surface, filter to Partner, and run Partner automation
    await page.getByTestId('sidebar-automations-nav').click();
    await page.getByTestId('automations-workspace').waitFor({ state: 'visible' });
    await page.getByTestId('automation-g02-note').waitFor({ state: 'visible' });

    await page.getByTestId('automation-filter-surface-partner').click();
    const partnerCard = page.getByTestId('automation-card-auto-partner-1');
    await partnerCard.waitFor({ state: 'visible' });
    await partnerCard.click();

    await page.getByTestId('automation-run-now-auto-partner-1').click();
    await page.getByTestId('automation-run-timeline').waitFor({ state: 'visible' });
    await page.evaluate(() => {
      (
        window as unknown as {
          __setRunStatus: (defId: string, runId: string, status: string, summary: string) => void;
        }
      ).__setRunStatus('auto-partner-1', 'run-1', 'completed', 'Partner weekly brief ready.');
    });
    await page.waitForFunction(() =>
      document.querySelector('[data-testid="automation-run-timeline"]')?.textContent?.includes(
        'Partner weekly brief ready.',
      ),
    );

    // Clicking Open Session on a Partner run closes Automations workspace AND switches surface from code -> partner
    await page.getByTestId('automation-open-session-sess-1').click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="automations-workspace"]') === null,
    );
    await page.getByTestId('main-conversation-pane').waitFor({ state: 'visible' });
    assert.match(
      (await page.getByTestId('main-conversation-pane').textContent()) ?? '',
      /Conversation \(partner\)/,
    );

    const opened = await page.evaluate(
      () =>
        (
          window as unknown as {
            __openedSessions: Array<{ sessionId: string; surface: string; projectRoot: string }>;
          }
        ).__openedSessions,
    );
    assert.deepEqual(opened, [
      { sessionId: 'sess-1', surface: 'partner', projectRoot: '/work/beta' },
    ]);

    // Switch back to Coder surface and restore sess-coder-live -> G02 schedule is intact & independently revocable
    await page.getByRole('button', { name: 'Coder', exact: true }).click();
    await page.evaluate(() => {
      (window as unknown as { __selectSession: (sid: string) => void }).__selectSession(
        'sess-coder-live',
      );
    });
    await page.getByTestId('background-schedule-sched-g02-1').waitFor({ state: 'visible' });
    await page.getByTestId('revoke-schedule-sched-g02-1').click();
    await page.getByTestId('confirm-revoke-schedule-sched-g02-1').click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="background-schedule-sched-g02-1"]') === null,
    );

    const deletedSchedules = await page.evaluate(
      () =>
        (window as unknown as { __deletedSchedules: Array<{ sessionId: string; scheduleId: string }> })
          .__deletedSchedules,
    );
    assert.deepEqual(deletedSchedules, [
      { sessionId: 'sess-coder-live', scheduleId: 'sched-g02-1' },
    ]);

    // Reopen F097 Automations workspace -> Partner automation remains completely unaffected by G02 revocation
    await page.getByTestId('sidebar-automations-nav').click();
    await page.getByTestId('automation-card-auto-partner-1').waitFor({ state: 'visible' });
    assert.deepEqual(pageErrors, []);
  },
);

test(
  'Status filter, lastCheckedAt stats, optional budget form fields, and DataWatch operator alias normalization',
  { skip: !existsSync(chromium.executablePath()) },
  async (t) => {
    const bundle = await bundleFixture();
    const browser = await chromium.launch({ headless: true });
    t.after(async () => {
      await browser.close();
    });

    const page = await browser.newPage({ viewport: { width: 1200, height: 820 } });
    page.setDefaultTimeout(5000);
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    await page.route('https://automations.test/', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }),
    );
    await page.goto('https://automations.test/');
    await page.evaluate(() => localStorage.setItem('kodax-space.languageMode', 'en-US'));
    await page.addScriptTag({ content: bundle.outputFiles[0]!.text });

    await page.getByTestId('sidebar-automations-nav').click();
    await page.getByTestId('automations-workspace').waitFor({ state: 'visible' });

    // Create an automation with budget fields
    await page.getByTestId('automation-new-btn').click();
    await page.getByTestId('automation-input-name').fill('Budgeted Probe');
    await page.getByTestId('automation-input-prompt').fill('Check metrics within budget.');
    await page.getByTestId('automation-input-budget-max-iter').fill('15');
    await page.getByTestId('automation-input-budget-max-duration').fill('120');
    await page.getByTestId('automation-input-budget-max-tokens').fill('32000');
    await page.getByTestId('automation-form-submit').click();

    await page.getByTestId('automation-card-auto-1').waitFor({ state: 'visible' });

    // Reopen edit and verify budget persisted cleanly
    await page.getByTestId('automation-edit-auto-1').click();
    assert.equal(await page.getByTestId('automation-input-budget-max-iter').inputValue(), '15');
    assert.equal(await page.getByTestId('automation-input-budget-max-duration').inputValue(), '120');
    assert.equal(await page.getByTestId('automation-input-budget-max-tokens').inputValue(), '32000');
    await page.getByTestId('automation-form-cancel').click();

    // Set lastCheckedAt -> stats bar displays Last checked
    await page.evaluate(() => {
      (window as unknown as { __setLastCheckedAt: (id: string, ts: number) => void }).__setLastCheckedAt(
        'auto-1',
        Date.parse('2026-12-20T11:30:00.000Z'),
      );
    });
    const lastCheckedEl = page.getByTestId('automation-stat-last-checked');
    await lastCheckedEl.waitFor({ state: 'visible' });
    assert.match((await lastCheckedEl.textContent()) ?? '', /Last checked:/);

    // Put auto-1 into needs_review and verify status filter + disabled toggle button
    await page.evaluate(() => {
      (window as unknown as { __setNeedsReview: (id: string, reason: string) => void }).__setNeedsReview(
        'auto-1',
        'Review required before resuming',
      );
    });
    assert.equal(await page.getByTestId('automation-toggle-auto-1').isDisabled(), true);

    const stateFilter = page.getByTestId('automation-filter-state');
    await stateFilter.selectOption('needs_review');
    await page.getByTestId('automation-card-auto-1').waitFor({ state: 'visible' });
    assert.equal(await page.getByTestId('automation-card-auto-partner-1').count(), 0);

    await stateFilter.selectOption('ready');
    await page.getByTestId('automation-card-auto-partner-1').waitFor({ state: 'visible' });
    assert.equal(await page.getByTestId('automation-card-auto-1').count(), 0);

    await stateFilter.selectOption('all');

    // Seed a data_watch automation using alias op `gte` -> edit form normalizes select value to `>=`
    await page.evaluate(() => {
      (window as unknown as { __seedDefinition: (def: unknown) => void }).__seedDefinition({
        id: 'auto-alias-1',
        revisionId: 'rev-alias-1',
        name: 'Alias Op Monitor',
        prompt: 'Alert when threshold met.',
        projectRoot: '/work/alpha',
        surface: 'code',
        enabled: true,
        state: 'ready',
        sessionMode: 'isolated',
        continuityRuns: 3,
        toolProfile: 'monitor_readonly',
        permissionMode: 'accept-edits',
        missedRun: 'skip',
        overlap: 'skip',
        triggers: [
          {
            id: 'dw-alias',
            kind: 'data_watch',
            url: 'https://api.example.com/price',
            intervalSeconds: 300,
            extract: { kind: 'json_path', expr: 'price' },
            condition: { op: 'gte', value: 100 },
          },
        ],
        quietHits: 0,
        firedHits: 0,
        createdAt: '2026-12-20T09:00:00.000Z',
        updatedAt: '2026-12-20T09:00:00.000Z',
      });
    });

    await page.getByTestId('automation-card-auto-alias-1').click();
    await page.getByTestId('automation-edit-auto-alias-1').click();
    const opSelect = page.getByTestId('automation-trigger-data-condition-op-0');
    await opSelect.waitFor({ state: 'visible' });
    assert.equal(await opSelect.inputValue(), '>=');
    assert.deepEqual(pageErrors, []);
  },
);
