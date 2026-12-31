import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement, type ComponentType, type PropsWithChildren } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nProvider } from '../i18n/I18nProvider.js';
import { replaceProductSessionView, resetProductSessionViews } from '../store/productSessionView.js';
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

test('ActivitySpinner scopes providerRetry to the effective Run and preserves higher-priority phases', (t) => {
  const initial = useAppStore.getInitialState();
  const original = { ...initial };
  const previousDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: () => 'en-US', setItem: () => undefined },
  });
  t.after(() => {
    Object.assign(initial, original);
    resetProductSessionViews();
    if (previousDescriptor) Object.defineProperty(globalThis, 'localStorage', previousDescriptor);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });

  const retryActivity = {
    runId: 'run-1',
    retryAt: 1_700_000_002_000,
    providerRetry: {
      attempt: 2,
      maxAttempts: 4,
      delayMs: 2_000,
      errorClass: 'rate_limit',
      httpStatus: 429,
      retryAfterMs: 2_000,
    },
  } as const;

  const renderCase = (options: {
    readonly sessionId: string;
    readonly live?: Record<string, unknown>;
    readonly profileSession?: Record<string, unknown>;
    readonly activity: Record<string, unknown>;
    readonly liveWorkVisible?: boolean;
  }): string => {
    resetProductSessionViews(options.sessionId);
    replaceProductSessionView({
      sessionId: options.sessionId,
      runtimeId: 'rt-1',
      epoch: 'ep-1',
      revision: 1,
      activity: options.activity as never,
      items: [],
    });
    Object.assign(initial, {
      currentSessionId: options.sessionId,
      pendingSendBySession: {},
      runtimeConnection: {
        state: 'ready',
        runtimeId: 'rt-1',
        changedAt: 0,
        stale: false,
        capabilities: [],
      },
      runtimeProfile: options.profileSession
        ? {
            cursor: { runtimeId: 'rt-1', seq: 2 },
            sessions: [options.profileSession],
          }
        : undefined,
      liveProjectionBySession: options.live ? { [options.sessionId]: options.live } : {},
    });
    return renderToStaticMarkup(
      createElement(
        TestI18nProvider,
        null,
        createElement(ActivitySpinner, { liveWorkVisible: options.liveWorkVisible ?? true }),
      ),
    );
  };

  // 1. providerRetry outranks an active todo while running.
  const retryOverTodo = renderCase({
    sessionId: 'retry-todo',
    live: {
      sessionId: 'retry-todo',
      projectionRevision: 1,
      cursor: { runtimeId: 'rt-1', seq: 1 },
      transcriptRevision: 't',
      activeRun: { runId: 'run-1', sessionId: 'retry-todo', phase: 'running', startedAt: 10 },
      queuedRuns: [],
      activeTools: [],
      todos: [{ id: 't1', content: 'Build', status: 'in_progress', activeForm: 'Building module' }],
      queuedInputs: [],
      interactions: [],
    },
    activity: retryActivity,
  });
  assert.match(retryOverTodo, /Retrying provider \(2\/4\)/);
  assert.doesNotMatch(retryOverTodo, /Building module/);

  // 2. recovering + contextRecovery + stale streaming keeps Recovering saved progress (never Thinking).
  const keepContextRecovery = renderCase({
    sessionId: 'recover-ctx',
    live: {
      sessionId: 'recover-ctx',
      projectionRevision: 1,
      cursor: { runtimeId: 'rt-1', seq: 1 },
      transcriptRevision: 't',
      activeRun: {
        runId: 'run-1',
        sessionId: 'recover-ctx',
        phase: 'recovering',
        startedAt: 10,
        contextRecovery: { attempt: 1 },
      },
      queuedRuns: [],
      activeTools: [],
      todos: [],
      queuedInputs: [],
      interactions: [],
    },
    activity: {
      runId: 'run-1',
      streaming: {
        kind: 'thinking',
        providerRequestId: 'p1',
        itemId: 'i1',
        charCount: 100,
        estimatedTokenCount: 25,
      },
    },
    liveWorkVisible: false,
  });
  assert.match(keepContextRecovery, /Recovering saved progress/);
  assert.doesNotMatch(keepContextRecovery, /Thinking/);

  // 3. recovering + contextCapacity + stale streaming keeps Waiting for context capacity.
  const keepCapacity = renderCase({
    sessionId: 'recover-cap',
    live: {
      sessionId: 'recover-cap',
      projectionRevision: 1,
      cursor: { runtimeId: 'rt-1', seq: 1 },
      transcriptRevision: 't',
      activeRun: {
        runId: 'run-1',
        sessionId: 'recover-cap',
        phase: 'recovering',
        startedAt: 10,
        contextRecovery: { requiredTokens: 200_000, availableTokens: 128_000 },
      },
      queuedRuns: [],
      activeTools: [],
      todos: [],
      queuedInputs: [],
      interactions: [],
    },
    activity: {
      runId: 'run-1',
      streaming: {
        kind: 'thinking',
        providerRequestId: 'p1',
        itemId: 'i1',
        charCount: 100,
        estimatedTokenCount: 25,
      },
    },
  });
  assert.match(keepCapacity, /Waiting for context capacity/);

  // 4. Stopping and compacting outrank providerRetry.
  const keepStopping = renderCase({
    sessionId: 'retry-stop',
    live: {
      sessionId: 'retry-stop',
      projectionRevision: 1,
      cursor: { runtimeId: 'rt-1', seq: 1 },
      transcriptRevision: 't',
      activeRun: {
        runId: 'run-1',
        sessionId: 'retry-stop',
        phase: 'recovering',
        startedAt: 10,
        stop: { state: 'requested', requestedAt: 20 },
      },
      queuedRuns: [],
      activeTools: [],
      todos: [],
      queuedInputs: [],
      interactions: [],
    },
    activity: retryActivity,
  });
  assert.match(keepStopping, /Stopping/);
  assert.doesNotMatch(keepStopping, /Retrying provider/);

  const keepCompacting = renderCase({
    sessionId: 'retry-compact',
    live: {
      sessionId: 'retry-compact',
      projectionRevision: 1,
      cursor: { runtimeId: 'rt-1', seq: 1 },
      transcriptRevision: 't',
      compacting: true,
      activeRun: { runId: 'run-1', sessionId: 'retry-compact', phase: 'running', startedAt: 10 },
      queuedRuns: [],
      activeTools: [],
      todos: [],
      queuedInputs: [],
      interactions: [],
    },
    activity: retryActivity,
    liveWorkVisible: false,
  });
  assert.match(keepCompacting, /Compacting context/);
  assert.doesNotMatch(keepCompacting, /Retrying provider/);

  // 5. Stale runtimeLive (old runtimeId) does not hide profileSession's active providerRetry.
  const scopedRetry = renderCase({
    sessionId: 'retry-scoped',
    live: {
      sessionId: 'retry-scoped',
      projectionRevision: 1,
      cursor: { runtimeId: 'rt-0', seq: 9 },
      transcriptRevision: 't',
      activeRun: { runId: 'run-old', sessionId: 'retry-scoped', phase: 'running', startedAt: 1 },
      queuedRuns: [],
      activeTools: [],
      todos: [],
      queuedInputs: [],
      interactions: [],
    },
    profileSession: {
      sessionId: 'retry-scoped',
      createdAt: 1,
      surface: 'code',
      queuedRuns: [],
      lastActivityAt: 20,
      activeRun: { runId: 'run-1', sessionId: 'retry-scoped', phase: 'recovering', startedAt: 10 },
    },
    activity: retryActivity,
  });
  assert.match(scopedRetry, /Retrying provider \(2\/4\)/);

  // 6. A todo whose text looks like "Retrying 1/3" stays verbatim and cannot block real providerRetry.
  const todoLooksLikeRetry = renderCase({
    sessionId: 'todo-looks-like-retry',
    live: {
      sessionId: 'todo-looks-like-retry',
      projectionRevision: 1,
      cursor: { runtimeId: 'rt-1', seq: 1 },
      transcriptRevision: 't',
      activeRun: { runId: 'run-1', sessionId: 'todo-looks-like-retry', phase: 'running', startedAt: 10 },
      queuedRuns: [],
      activeTools: [],
      todos: [{ id: 't1', content: 'Retry', status: 'in_progress', activeForm: 'Retrying 1/3' }],
      queuedInputs: [],
      interactions: [],
    },
    activity: { runId: 'run-1' },
  });
  assert.match(todoLooksLikeRetry, /Retrying 1\/3…/);
  assert.doesNotMatch(todoLooksLikeRetry, /Retrying provider/);

  const realRetryBeatsCollidingTodo = renderCase({
    sessionId: 'retry-beats-colliding-todo',
    live: {
      sessionId: 'retry-beats-colliding-todo',
      projectionRevision: 1,
      cursor: { runtimeId: 'rt-1', seq: 1 },
      transcriptRevision: 't',
      activeRun: {
        runId: 'run-1',
        sessionId: 'retry-beats-colliding-todo',
        phase: 'running',
        startedAt: 10,
      },
      queuedRuns: [],
      activeTools: [],
      todos: [{ id: 't1', content: 'Retry', status: 'in_progress', activeForm: 'Retrying 1/3' }],
      queuedInputs: [],
      interactions: [],
    },
    activity: retryActivity,
  });
  assert.match(realRetryBeatsCollidingTodo, /Retrying provider \(2\/4\)/);
  assert.doesNotMatch(realRetryBeatsCollidingTodo, /1\/3/);

  // 7. providerRetry clears any stale tool sandbox badge from the active snapshot.
  const retryClearsSandbox = renderCase({
    sessionId: 'retry-clears-sandbox',
    live: {
      sessionId: 'retry-clears-sandbox',
      projectionRevision: 1,
      cursor: { runtimeId: 'rt-1', seq: 1 },
      transcriptRevision: 't',
      activeRun: { runId: 'run-1', sessionId: 'retry-clears-sandbox', phase: 'running', startedAt: 10 },
      queuedRuns: [],
      activeTools: [
        {
          toolCallId: 'c1',
          name: 'bash',
          startedAt: 10,
          sandbox: {
            version: 1,
            state: 'applied',
            backend: 'windows-restricted-user',
            policyId: 'kodax-workspace-shell-v1',
          },
        },
      ],
      todos: [],
      queuedInputs: [],
      interactions: [],
    },
    activity: retryActivity,
  });
  assert.match(retryClearsSandbox, /Retrying provider \(2\/4\)/);
  assert.doesNotMatch(retryClearsSandbox, /Sandboxed/);

  // 8. A todo named "Sending" keeps the Run's own startedAt instead of adopting pendingStartedAt.
  const now = Date.now();
  Object.assign(initial, {
    pendingSendRuntimeBaselineBySession: {
      'todo-sending': { startedAt: now - 120_000 },
    },
  });
  const todoSending = renderCase({
    sessionId: 'todo-sending',
    live: {
      sessionId: 'todo-sending',
      projectionRevision: 1,
      cursor: { runtimeId: 'rt-1', seq: 1 },
      transcriptRevision: 't',
      activeRun: { runId: 'run-1', sessionId: 'todo-sending', phase: 'running', startedAt: now - 5_000 },
      queuedRuns: [],
      activeTools: [],
      todos: [{ id: 't1', content: 'Send', status: 'in_progress', activeForm: 'Sending' }],
      queuedInputs: [],
      interactions: [],
    },
    activity: { runId: 'run-1' },
  });
  assert.match(todoSending, /Sending…/);
  assert.match(todoSending, /5s/);
  assert.doesNotMatch(todoSending, /2m00s/);

  // 9. A lagging queued-only runtimeLive does not hide profileSession's active Run and providerRetry.
  const promotedQueuedRetry = renderCase({
    sessionId: 'queued-promotion',
    live: {
      sessionId: 'queued-promotion',
      projectionRevision: 2,
      cursor: { runtimeId: 'rt-1', seq: 2 },
      transcriptRevision: 't',
      activeRun: { runId: 'run-prev', sessionId: 'queued-promotion', phase: 'running', startedAt: 1 },
      queuedRuns: [{ runId: 'run-1', sessionId: 'queued-promotion', phase: 'queued', queuedAt: 5 }],
      activeTools: [],
      todos: [],
      queuedInputs: [],
      interactions: [],
    },
    profileSession: {
      sessionId: 'queued-promotion',
      createdAt: 1,
      surface: 'code',
      lastTerminalRun: {
        runId: 'run-prev',
        sessionId: 'queued-promotion',
        phase: 'completed',
        completedAt: 9,
      },
      activeRun: {
        runId: 'run-1',
        sessionId: 'queued-promotion',
        phase: 'recovering',
        startedAt: 10,
      },
      queuedRuns: [],
      lastActivityAt: 20,
    },
    activity: retryActivity,
  });
  assert.match(promotedQueuedRetry, /Retrying provider \(2\/4\)/);
  assert.doesNotMatch(promotedQueuedRetry, /Queued/);

  // 10. Whitespace-only todo activeForm falls through to activeTool instead of rendering blank ellipsis.
  const blankTodoForm = renderCase({
    sessionId: 'blank-todo-form',
    live: {
      sessionId: 'blank-todo-form',
      projectionRevision: 1,
      cursor: { runtimeId: 'rt-1', seq: 1 },
      transcriptRevision: 't',
      activeRun: { runId: 'run-1', sessionId: 'blank-todo-form', phase: 'running', startedAt: 10 },
      queuedRuns: [],
      activeTools: [{ toolCallId: 'c1', name: 'bash', startedAt: 10 }],
      todos: [{ id: 't1', content: 'Blank', status: 'in_progress', activeForm: '   ' }],
      queuedInputs: [],
      interactions: [],
    },
    activity: { runId: 'run-1' },
    liveWorkVisible: false,
  });
  assert.match(blankTodoForm, /Running bash/);
  assert.doesNotMatch(blankTodoForm, />\s+…</);
});
