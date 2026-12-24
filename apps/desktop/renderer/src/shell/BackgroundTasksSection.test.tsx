import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { createElement, type ComponentType, type PropsWithChildren } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BackgroundTasksSection, formatWakeHeldReason } from './BackgroundTasksSection.js';
import { PinnedTaskSummary } from './PinnedTaskSummary.js';
import { buildTaskDockRunView } from './taskDockProjection.js';
import { I18nProvider } from '../i18n/I18nProvider.js';
import { useAppStore } from '../store/appStore.js';
import {
  applySessionLiveChange,
  createRuntimeProjectionState,
  replaceRuntimeProfile,
  replaceSessionLiveProjection,
} from '../store/runtimeProjectionState.js';
import { messages } from '../i18n/messages.js';

const TestI18nProvider = I18nProvider as ComponentType<PropsWithChildren>;

test(
  'background logs follow live output, preserve scrollback and refresh once on completion',
  {
    skip: !existsSync(chromium.executablePath()),
  },
  async (t) => {
    const bundle = await build({
      stdin: {
        contents: `
import { createRoot } from 'react-dom/client';
import { BackgroundTasksSection } from './BackgroundTasksSection.tsx';
import { useAppStore } from '../store/appStore.ts';
import { I18nProvider } from '../i18n/I18nProvider.tsx';
window.logText = 'line\\n'.repeat(40) + 'first';
window.reads = [];
window.kodaxSpace = { invoke: async (channel, input) => {
  if (channel === 'settings.get') return { ok: true, data: { languageMode: 'en-US', effectiveLocale: 'en-US' } };
  if (channel === 'session.listSchedules') return { ok: true, data: { items: [] } };
  if (channel !== 'session.readBackgroundLog') throw new Error(channel);
  window.reads.push(input);
  return { ok: true, data: { text: window.logText, truncated: false } };
} };
const shell = { id: 'sh_1', status: 'running', command: 'example', startedAt: Date.now(), outputFile: 'log' };
const updateView = (entry) => useAppStore.setState({ liveProjectionBySession: { s: { backgroundShells: [entry] } } });
useAppStore.setState({ currentSessionId: 's' });
updateView(shell);
window.finishLog = () => { window.logText += '\\nfinal'; updateView({ ...shell, status: 'done' }); };
createRoot(document.getElementById('root')).render(<I18nProvider><BackgroundTasksSection focusRequest={{ section: null, nonce: 0 }} /></I18nProvider>);`,
        resolveDir: fileURLToPath(new URL('.', import.meta.url)),
        loader: 'tsx',
      },
      bundle: true,
      write: false,
      format: 'iife',
      platform: 'browser',
      jsx: 'automatic',
      loader: { '.css': 'empty' },
      logLevel: 'silent',
    });
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage();
    page.setDefaultTimeout(3000);
    await page.route('http://localhost/**', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<style>pre{height:70px;overflow:auto;white-space:pre-wrap}</style><div id="root"></div>',
      }),
    );
    await page.goto('http://localhost/');
    await page.clock.install();
    await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
    await page.getByRole('button', { name: 'View log' }).click();
    const log = page.getByTestId('background-shell-log').locator('pre');
    await log.waitFor();
    const distanceFromBottom = () =>
      log.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
    assert.ok((await distanceFromBottom()) < 2);
    await page.evaluate("window.logText += '\\nsecond'");
    await page.clock.runFor(1100);
    assert.match(await log.innerText(), /second$/);
    assert.ok((await distanceFromBottom()) < 2);
    await log.evaluate((el) => {
      el.scrollTop = 40;
      el.dispatchEvent(new Event('scroll'));
    });
    await page.evaluate('window.finishLog()');
    await page.clock.runFor(100);
    assert.match(await log.innerText(), /final$/);
    assert.equal(await log.evaluate((el) => el.scrollTop), 40);
    const reads = await page.evaluate('window.reads');
    assert.deepEqual(
      reads,
      Array.from({ length: 3 }, () => ({ sessionId: 's', shellId: 'sh_1' })),
    );
    await page.clock.runFor(2000);
    assert.deepEqual(await page.evaluate('window.reads'), reads);
    await page.getByTestId('background-shell-log').getByRole('button', { name: 'Close' }).click();
    assert.equal(await log.count(), 0);
  },
);

test('formatWakeHeldReason maps known wake hold reasons and safely falls back for unknown codes', () => {
  const t = (key: keyof (typeof messages)['en-US']) => messages['en-US'][key];
  assert.equal(formatWakeHeldReason('awaiting_user', t), 'Waiting for user');
  assert.equal(formatWakeHeldReason('run_paused', t), 'Run paused');
  assert.equal(formatWakeHeldReason('future_reason', t), 'future_reason');
});

test('applySessionLiveChange updates backgroundShells and wake state cleanly on background domain events', () => {
  const connection = {
    state: 'ready' as const,
    stale: false,
    changedAt: 100,
    runtimeId: 'rt_1',
    protocolVersion: 'kodax/2',
    capabilities: [],
  };
  const withProfile = replaceRuntimeProfile(createRuntimeProjectionState(), {
    projectionRevision: 1,
    connection,
    cursor: { runtimeId: 'rt_1', seq: 1 },
    sessions: [],
    interactions: [],
    notifications: [],
  });
  const installed = replaceSessionLiveProjection(withProfile, {
    sessionId: 's_1',
    projectionRevision: 1,
    cursor: { runtimeId: 'rt_1', seq: 1 },
    transcriptRevision: 'tx_1',
    queuedRuns: [],
    activeTools: [],
    todos: [],
    queuedInputs: [],
    interactions: [],
  });

  const updated = applySessionLiveChange(installed, {
    sessionId: 's_1',
    baseProjectionRevision: 1,
    projectionRevision: 2,
    cursor: { runtimeId: 'rt_1', seq: 2 },
    change: {
      domain: 'background',
      backgroundShells: [
        {
          id: 'sh_1',
          command: 'npm run dev',
          startedAt: 1000,
          status: 'running',
          monitor: true,
        },
      ],
      wake: {
        pending: 1,
        held: { reason: 'awaiting_user' },
      },
    },
  });

  assert.equal(updated.status, 'applied');
  assert.equal(updated.state.liveBySession.s_1?.backgroundShells?.length, 1);
  assert.equal(updated.state.liveBySession.s_1?.wake?.pending, 1);

  const cleared = applySessionLiveChange(updated.state, {
    sessionId: 's_1',
    baseProjectionRevision: 2,
    projectionRevision: 3,
    cursor: { runtimeId: 'rt_1', seq: 3 },
    change: {
      domain: 'background',
      backgroundShells: [],
      wake: null,
    },
  });

  assert.equal(cleared.status, 'applied');
  assert.equal(cleared.state.liveBySession.s_1?.backgroundShells, undefined);
  assert.equal(cleared.state.liveBySession.s_1?.wake, undefined);
});

test('buildTaskDockRunView surfaces running background shells instead of Run complete', () => {
  const running = buildTaskDockRunView({
    connectionState: 'ready',
    hasProject: true,
    hasSession: true,
    pendingSend: false,
    isStreaming: false,
    runtimePhase: 'completed',
    backgroundShells: [
      {
        id: 'sh_1',
        command: 'git fetch --all',
        startedAt: 1000,
        status: 'running',
      },
    ],
  });
  assert.equal(running.mode, 'running');
  assert.equal(running.severity, 'running');
  assert.equal(running.primaryTarget, 'background');
  assert.match(running.headline, /Background shell running/i);
  assert.equal(running.detail, 'git fetch --all');
  assert.ok(running.metrics.some((m) => m.key === 'background' && m.value === '1'));

  const onlyDone = buildTaskDockRunView({
    connectionState: 'ready',
    hasProject: true,
    hasSession: true,
    pendingSend: false,
    isStreaming: false,
    runtimePhase: 'completed',
    backgroundShells: [
      {
        id: 'sh_1',
        command: 'git fetch --all',
        startedAt: 1000,
        endedAt: 2000,
        exitCode: 0,
        status: 'done',
      },
    ],
  });
  assert.equal(onlyDone.mode, 'completed');
  assert.equal(onlyDone.severity, 'success');
  assert.ok(!onlyDone.metrics.some((m) => m.key === 'background'));

  const failedWithBg = buildTaskDockRunView({
    connectionState: 'ready',
    hasProject: true,
    hasSession: true,
    pendingSend: false,
    isStreaming: false,
    runtimePhase: 'failed',
    backgroundShells: [
      {
        id: 'sh_2',
        command: 'npm run watch',
        startedAt: 1000,
        status: 'running',
      },
    ],
  });
  assert.equal(failedWithBg.mode, 'error');
  assert.equal(failedWithBg.severity, 'danger');
  assert.ok(failedWithBg.metrics.some((m) => m.key === 'background' && m.value === '1'));

  const wakePending = buildTaskDockRunView({
    connectionState: 'ready',
    hasProject: true,
    hasSession: true,
    pendingSend: false,
    isStreaming: false,
    runtimePhase: 'completed',
    wake: { pending: 2 },
  });
  assert.equal(wakePending.mode, 'running');
  assert.equal(wakePending.severity, 'running');
  assert.equal(wakePending.primaryTarget, 'background');

  const wakeHeld = buildTaskDockRunView({
    connectionState: 'ready',
    hasProject: true,
    hasSession: true,
    pendingSend: false,
    isStreaming: false,
    runtimePhase: 'completed',
    wake: { pending: 1, held: { reason: 'awaiting_user' } },
  });
  assert.equal(wakeHeld.severity, 'warning');
  assert.equal(wakeHeld.primaryTarget, 'background');
});

test('PinnedTaskSummary and BackgroundTasksSection render live spinner and elapsed time for running shells', (t) => {
  const initial = useAppStore.getInitialState();
  const original = { ...initial };
  t.after(() => Object.assign(initial, original));
  t.mock.timers.enable({ apis: ['Date'], now: 125_000 });
  Object.assign(initial, {
    currentProjectPath: 'C:/repo',
    currentSessionId: 'bg-session',
    pendingSendBySession: {},
    runtimeProfile: undefined,
    runtimeConnection: {
      state: 'ready',
      runtimeId: 'rt',
      changedAt: 0,
      stale: false,
      capabilities: [],
    },
    liveProjectionBySession: {
      'bg-session': {
        sessionId: 'bg-session',
        projectionRevision: 1,
        cursor: { runtimeId: 'rt', seq: 1 },
        transcriptRevision: 'tx',
        lastTerminalRun: { runId: 'r1', phase: 'completed', completedAt: 100_000 },
        queuedRuns: [],
        activeTools: [],
        todos: [],
        queuedInputs: [],
        interactions: [],
        backgroundShells: [
          {
            id: 'sh_live',
            command: 'git fetch origin',
            startedAt: 100_000,
            status: 'running',
          },
        ],
      },
    },
  });

  const pinnedHtml = renderToStaticMarkup(
    createElement(TestI18nProvider, null, createElement(PinnedTaskSummary)),
  );
  assert.match(pinnedHtml, /data-testid="pinned-summary-background"/);
  assert.match(pinnedHtml, /animate-spin/);
  assert.match(pinnedHtml, /git fetch origin/);

  const dockHtml = renderToStaticMarkup(
    createElement(
      TestI18nProvider,
      null,
      createElement(BackgroundTasksSection, { focusRequest: { section: null, nonce: 0 } }),
    ),
  );
  assert.match(dockHtml, /data-testid="background-shell-sh_live"/);
  assert.match(dockHtml, /animate-spin/);
  assert.match(dockHtml, /25s/);
});
