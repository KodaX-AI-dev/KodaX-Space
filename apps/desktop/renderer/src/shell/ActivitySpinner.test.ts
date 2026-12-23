import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement, type ComponentType, type PropsWithChildren } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nProvider } from '../i18n/I18nProvider.js';
import { useAppStore } from '../store/appStore.js';
import { ActivitySpinner, selectRuntimeStopIdentity } from './ActivitySpinner.js';

const TestI18nProvider = I18nProvider as ComponentType<PropsWithChildren>;

test('pending send elapsed time survives rerenders and resets for a retry', (t) => {
  const initial = useAppStore.getInitialState();
  const original = { ...initial };
  const current = useAppStore.getState();
  t.after(() => {
    Object.assign(initial, original);
    useAppStore.setState(current, true);
  });
  t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
  useAppStore.setState({ currentSessionId: 'pending-timer' });
  const generation = useAppStore.getState().setPendingSend('pending-timer', true);
  const render = (): string => {
    // SSR reads Zustand's hydration snapshot; feed it the actual state produced by send actions.
    Object.assign(initial, useAppStore.getState());
    return renderToStaticMarkup(
      createElement(TestI18nProvider, null, createElement(ActivitySpinner)),
    );
  };
  t.mock.timers.tick(5_000);
  assert.match(render(), /5s/);
  t.mock.timers.tick(5_000);
  assert.match(render(), /10s/);
  useAppStore.getState().setPendingSend('pending-timer', false, generation);
  useAppStore.getState().setPendingSend('pending-timer', true);
  t.mock.timers.tick(3_000);
  assert.match(render(), /3s/);
  assert.doesNotMatch(render(), /13s/);
});

test('spinner renders runtime iteration and omits an unbounded denominator', (t) => {
  const initial = useAppStore.getInitialState();
  const original = { ...initial };
  t.after(() => Object.assign(initial, original));
  for (const max of [500, 0]) {
    Object.assign(initial, {
      currentSessionId: 'iteration-render',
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
        'iteration-render': {
          sessionId: 'iteration-render',
          projectionRevision: 1,
          cursor: { runtimeId: 'rt', seq: 1 },
          transcriptRevision: 't',
          activeRun: {
            runId: 'run',
            sessionId: 'iteration-render',
            phase: 'running',
            startedAt: 10,
          },
          iteration: { runId: 'run', current: 17, max },
          queuedRuns: [],
          activeTools: [],
          todos: [],
          queuedInputs: [],
          interactions: [],
        },
      },
    });
    const html = renderToStaticMarkup(
      createElement(TestI18nProvider, null, createElement(ActivitySpinner)),
    );
    assert.ok(html.includes(max > 0 ? '17/500' : '17'));
    assert.ok(!html.includes('17/0'));
  }
});

function renderRuntimeSpinner(
  t: { after: (fn: () => void) => void },
  options: { readonly phase: 'running' | 'waiting_permission'; readonly liveWorkVisible: boolean },
): string {
  const initial = useAppStore.getInitialState();
  const original = { ...initial };
  t.after(() => Object.assign(initial, original));
  Object.assign(initial, {
    currentSessionId: 'live',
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
      live: {
        sessionId: 'live',
        projectionRevision: 1,
        cursor: { runtimeId: 'rt', seq: 1 },
        transcriptRevision: 't',
        activeRun: { runId: 'run', sessionId: 'live', phase: options.phase, startedAt: 10 },
        queuedRuns: [],
        activeTools: [],
        todos: [
          { id: 'a', content: '调研', status: 'in_progress', activeForm: '调研三个上游仓库源码' },
        ],
        queuedInputs: [],
        interactions: [],
      },
    },
  });
  return renderToStaticMarkup(
    createElement(
      TestI18nProvider,
      null,
      createElement(ActivitySpinner, { liveWorkVisible: options.liveWorkVisible }),
    ),
  );
}

test('beside a working live group the spinner keeps its mark and the task', (t) => {
  const html = renderRuntimeSpinner(t, { phase: 'running', liveWorkVisible: true });
  // The mark is the Run's heartbeat: it never drops out while the Run works.
  assert.match(html, /data-testid="run-mark"/);
  assert.match(html, /调研三个上游仓库源码/);
});

test('a phase the live group cannot show brings the phase text back', (t) => {
  // 固定 zh-CN：断言本地化的等待文案，不随 CI 主机的系统语言变化。
  const previousDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: () => 'zh-CN', setItem: () => undefined },
  });
  try {
    const html = renderRuntimeSpinner(t, { phase: 'waiting_permission', liveWorkVisible: true });
    assert.match(html, /data-testid="run-mark"/);
    assert.match(html, /等待批准/);
  } finally {
    if (previousDescriptor) Object.defineProperty(globalThis, 'localStorage', previousDescriptor);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

test('spinner stays visible with RunMark and elapsed time while background shells run after a turn ends', (t) => {
  const initial = useAppStore.getInitialState();
  const original = { ...initial };
  t.after(() => Object.assign(initial, original));
  t.mock.timers.enable({ apis: ['Date'], now: 200_000 });
  Object.assign(initial, {
    currentSessionId: 'bg-only',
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
      'bg-only': {
        sessionId: 'bg-only',
        projectionRevision: 1,
        cursor: { runtimeId: 'rt', seq: 1 },
        transcriptRevision: 't',
        lastTerminalRun: { runId: 'run', phase: 'completed', completedAt: 150_000 },
        queuedRuns: [],
        activeTools: [],
        todos: [],
        queuedInputs: [],
        interactions: [],
        backgroundShells: [
          {
            id: 'sh_1',
            command: 'git fetch --all',
            startedAt: 170_000,
            status: 'running',
          },
        ],
      },
    },
  });

  const html = renderToStaticMarkup(
    createElement(TestI18nProvider, null, createElement(ActivitySpinner)),
  );
  assert.match(html, /data-testid="run-mark"/);
  assert.match(html, /30s/);
  assert.match(html, /git fetch --all/);

  const compactHtml = renderToStaticMarkup(
    createElement(TestI18nProvider, null, createElement(ActivitySpinner, { compact: true })),
  );
  assert.match(compactHtml, /data-testid="activity-spinner-compact"/);
  assert.match(compactHtml, /data-testid="run-mark"/);
  assert.match(compactHtml, /30s/);

  // Finished background shells do not keep the spinner alive.
  Object.assign(initial.liveProjectionBySession['bg-only']!, {
    backgroundShells: [
      {
        id: 'sh_1',
        command: 'git fetch --all',
        startedAt: 170_000,
        endedAt: 190_000,
        exitCode: 0,
        status: 'done',
      },
    ],
  });
  const idleHtml = renderToStaticMarkup(
    createElement(TestI18nProvider, null, createElement(ActivitySpinner)),
  );
  assert.equal(idleHtml, '');
});

test('spinner includes running background shell count alongside an active foreground Run', (t) => {
  const initial = useAppStore.getInitialState();
  const original = { ...initial };
  t.after(() => Object.assign(initial, original));
  Object.assign(initial, {
    currentSessionId: 'fg-and-bg',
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
      'fg-and-bg': {
        sessionId: 'fg-and-bg',
        projectionRevision: 1,
        cursor: { runtimeId: 'rt', seq: 1 },
        transcriptRevision: 't',
        activeRun: { runId: 'run', sessionId: 'fg-and-bg', phase: 'running', startedAt: 10 },
        queuedRuns: [],
        activeTools: [],
        todos: [],
        queuedInputs: [],
        interactions: [],
        backgroundShells: [
          {
            id: 'sh_1',
            command: 'npm run dev',
            startedAt: 5,
            status: 'running',
          },
        ],
      },
    },
  });

  const html = renderToStaticMarkup(
    createElement(TestI18nProvider, null, createElement(ActivitySpinner)),
  );
  assert.match(html, /data-testid="run-mark"/);
  assert.match(html, /Background shells: 1|1 个后台命令/);
});

test('selectRuntimeStopIdentity ignores already-ended Run ids carried by a lagging profile or live snapshot', () => {
  const endedLive = {
    sessionId: 's-stop',
    projectionRevision: 2,
    cursor: { runtimeId: 'rt', seq: 2 },
    transcriptRevision: 't',
    lastTerminalRun: {
      runId: 'run-prev',
      sessionId: 's-stop',
      phase: 'completed' as const,
      completedAt: 200,
    },
    queuedRuns: [],
    activeTools: [],
    todos: [],
    queuedInputs: [],
    interactions: [],
  };
  const laggingProfile = {
    sessionId: 's-stop',
    createdAt: 1,
    surface: 'code' as const,
    queuedRuns: [],
    lastActivityAt: 200,
    activeRun: { runId: 'run-prev', sessionId: 's-stop', phase: 'running' as const, startedAt: 100 },
  };

  // A lagging profileSession.activeRun whose runId is already in projection.lastTerminalRun
  // must not become the Stop target for a newly submitted Run (Issue 269).
  assert.deepEqual(selectRuntimeStopIdentity(endedLive, laggingProfile, true), {
    requiresExactRunId: false,
  });

  // Symmetrically, if profile already recorded the Run terminal, a lagging live activeRun must not be targeted.
  const laggingLive = {
    ...endedLive,
    lastTerminalRun: undefined,
    activeRun: { runId: 'run-prev', sessionId: 's-stop', phase: 'running' as const, startedAt: 100 },
  };
  const endedProfile = {
    sessionId: 's-stop',
    createdAt: 1,
    surface: 'code' as const,
    queuedRuns: [],
    lastActivityAt: 200,
    lastTerminalRun: {
      runId: 'run-prev',
      sessionId: 's-stop',
      phase: 'completed' as const,
      completedAt: 200,
    },
  };
  assert.deepEqual(selectRuntimeStopIdentity(laggingLive, endedProfile, true), {
    requiresExactRunId: false,
  });

  // While reconnecting (non-authoritative), a genuinely non-terminal Run still stays an exact Stop target.
  assert.deepEqual(selectRuntimeStopIdentity(laggingLive, undefined, false), {
    requiresExactRunId: true,
    runId: 'run-prev',
  });
});
