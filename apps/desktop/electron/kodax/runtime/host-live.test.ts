import assert from 'node:assert/strict';
import test from 'node:test';
import type { SpaceSessionLiveProjectionT } from '@kodax-space/space-ipc-schema';
import { liveViewChanges, projectLiveView, viewChildLive, type LiveFacts } from './host-live.js';
import { runtimeFailurePresentation } from './runtime-failure.js';
import type { HostRun } from './host-run-control.js';
import type { HostView } from './host-transcript.js';

const view = (fields: Partial<HostView> = {}): HostView =>
  ({
    session: { id: 's', title: 'T' },
    items: [],
    runs: [],
    queue: [],
    interactions: [],
    settings: {},
    workflows: [],
    ...fields,
  }) as HostView;

const run = (fields: Partial<HostRun> & Pick<HostRun, 'id'>): HostRun => ({
  sessionId: 's',
  phase: 'running',
  provider: 'p',
  ...fields,
});

const facts = (fields: Partial<LiveFacts> = {}): LiveFacts => ({
  sessionId: 's',
  view: view(),
  runs: new Map(),
  queue: [],
  settingsRevision: 0,
  ...fields,
});

test('the working Run joins the view with what run.get says about it', () => {
  const live = projectLiveView(
    facts({
      view: view({
        runs: [
          { id: 'r0', phase: 'completed', provider: 'p' },
          {
            id: 'r1',
            phase: 'waiting_permission',
            provider: 'p',
            waiting: { kind: 'context', since: 5, requiredTokens: 10, availableTokens: 3 },
          },
        ],
        activity: {
          runId: 'r1',
          iteration: { current: 2, maximum: 9 },
          managedTask: {
            phase: 'verifying',
            workerId: 'w',
            workerTitle: 'Checker',
            breadcrumb: 'checking',
            harnessProfile: 'H2',
            round: 1,
            maximumRounds: 3,
            globalWorkBudget: 200,
            budgetUsage: 40,
            fanoutCount: 4,
          },
          compacting: true,
        } as HostView['activity'],
      }),
      runs: new Map([
        [
          'r1',
          run({
            id: 'r1',
            inputId: 'in-1',
            startedAt: 100,
            stop: { requestedAt: 150, confirmed: false },
          }),
        ],
      ]),
    }),
  );
  assert.deepEqual(live.activeRun, {
    runId: 'r1',
    sessionId: 's',
    originOperationId: 'in-1',
    phase: 'waiting_permission',
    startedAt: 100,
    contextRecovery: { waitingSince: 5, requiredTokens: 10, availableTokens: 3 },
    waiting: { kind: 'context', since: 5, requiredTokens: 10, availableTokens: 3 },
    stop: { requestedAt: 150, state: 'unknown', outcome: 'unknown', reason: 'Stop requested.' },
  });
  assert.deepEqual(live.iteration, { runId: 'r1', current: 2, max: 9 });
  assert.deepEqual(live.managedTask, {
    harnessProfile: 'H2',
    phase: 'verifying',
    activeWorkerId: 'w',
    activeWorkerTitle: 'Checker',
    childFanoutCount: 4,
    currentRound: 1,
    maxRounds: 3,
    note: 'checking',
    globalWorkBudget: 200,
    budgetUsage: 40,
    idleWaiting: false,
  });
  assert.equal(live.compacting, true);
  assert.deepEqual(live.queuedRuns, []);
});

test('a phase Space does not know shows the Run as running; unread facts leave it bare', () => {
  const live = projectLiveView(
    facts({ view: view({ runs: [{ id: 'r2', phase: 'thinking_hard', provider: 'p' }] }) }),
  );
  assert.deepEqual(live.activeRun, { runId: 'r2', sessionId: 's', phase: 'running' });
  assert.equal(live.iteration, undefined);
  assert.equal(live.managedTask, undefined);
  assert.equal(live.compacting, undefined);
});

test('the last Run carries its outcome, failure and when it may be retried', () => {
  const failure = {
    kind: 'rate_limit',
    stage: 'transport',
    code: 'rate_limited',
    safeMessage: 'The provider is limiting requests.',
    retryAfterMs: 500,
    providerRequestId: 'req-1',
    httpStatus: 429,
  };
  const live = projectLiveView(
    facts({
      view: view({
        session: { id: 's', title: 'T', lastRun: { id: 'r0', status: 'failed', endedAt: 1000 } },
      } as Partial<HostView>),
      runs: new Map([
        [
          'r0',
          run({
            id: 'r0',
            phase: 'failed',
            inputId: 'in-0',
            startedAt: 900,
            endedAt: 1000,
            outcome: { status: 'failed', effects: 'unknown', code: 'run_failed', failure },
          }),
        ],
      ]),
    }),
  );
  assert.deepEqual(live.lastTerminalRun, {
    runId: 'r0',
    sessionId: 's',
    originOperationId: 'in-0',
    phase: 'failed',
    startedAt: 900,
    completedAt: 1000,
    terminal: {
      revision: 0,
      kind: 'failed',
      code: 'run_failed',
      effectOutcome: 'unknown',
      failureKind: 'rate_limit',
    },
    failureKind: 'rate_limit',
    failureDetail: {
      failureKind: 'rate_limit',
      stage: 'transport',
      providerErrorCode: 'rate_limited',
      safeMessage: 'The provider is limiting requests.',
      retryAfterMs: 500,
      requestId: 'req-1',
      httpStatus: 429,
    },
    terminalReason: 'The provider is limiting requests.',
    retriable: true,
    action: 'retry',
    retryAvailableAt: 1500,
  });
});

test('a last Run read before its facts keeps how it ended; an unknown end is no terminal Run', () => {
  const ended = projectLiveView(
    facts({
      view: view({
        session: { id: 's', title: 'T', lastRun: { id: 'r0', status: 'cancelled', endedAt: 7 } },
      } as Partial<HostView>),
    }),
  );
  assert.deepEqual(ended.lastTerminalRun, {
    runId: 'r0',
    sessionId: 's',
    phase: 'cancelled',
    completedAt: 7,
    terminalReason: 'cancelled',
  });
  const unknown = projectLiveView(
    facts({
      view: view({
        session: { id: 's', title: 'T', lastRun: { id: 'r0', status: 'unknown' } },
      } as Partial<HostView>),
    }),
  );
  assert.equal(unknown.lastTerminalRun, undefined);
});

test('an unknown Host code preserves effect uncertainty and a redacted task signal', () => {
  const live = projectLiveView(
    facts({
      view: view({
        session: { id: 's', title: 'T', lastRun: { id: 'r0', status: 'interrupted' } },
      } as Partial<HostView>),
      runs: new Map([
        [
          'r0',
          run({
            id: 'r0',
            phase: 'interrupted',
            outcome: {
              status: 'interrupted',
              effects: 'unknown',
              code: 'new_code',
              signal: 'decide',
              signalReason: 'Choose again. token=example-secret',
            },
          }),
        ],
      ]),
    }),
  );
  assert.deepEqual(live.lastTerminalRun, {
    runId: 'r0',
    sessionId: 's',
    phase: 'interrupted',
    terminalReason: 'Choose again. token=[REDACTED]',
    terminal: {
      revision: 0,
      kind: 'interrupted',
      code: 'unknown',
      effectOutcome: 'unknown',
      signal: 'decide',
      signalReason: 'Choose again. token=[REDACTED]',
    },
  });
});

test('running tools, todos, settings and the queue come from the view', () => {
  const live = projectLiveView(
    facts({
      view: view({
        items: [
          {
            id: 't1',
            type: 'tool',
            state: 'live',
            text: '',
            at: 3,
            tool: { callId: 'c1', name: 'bash', status: 'running', progress: 'half' },
          },
          {
            id: 't2',
            type: 'tool',
            state: 'settled',
            text: 'done',
            tool: { callId: 'c2', name: 'read', status: 'success', startedAt: 1 },
          },
        ],
        activity: {
          runId: 'r1',
          todos: [
            { id: 'a', subject: 'Write tests', status: 'in_progress', activeForm: 'Writing tests' },
            { id: 'b', subject: 'Odd', status: 'someday' },
          ],
        } as HostView['activity'],
        settings: {
          provider: 'anthropic',
          model: 'm',
          effort: 'high',
          permissionMode: 'auto',
          workMode: 'coding',
          maxIter: 50,
        },
      }),
      settingsRevision: 4,
      queue: [
        { inputId: 'i1', text: 'later', enqueuedAt: 9, delivery: 'after-turn' },
        { inputId: 'i2', text: 'now', enqueuedAt: 10, delivery: 'interrupt' },
      ],
      inputRecovery: new Map([['i1', 'restoring']]),
    }),
  );
  assert.deepEqual(live.activeTools, [
    { toolCallId: 'c1', name: 'bash', startedAt: 3, progress: 'half' },
  ]);
  assert.deepEqual(live.todos, [
    { id: 'a', content: 'Write tests', status: 'in_progress', activeForm: 'Writing tests' },
  ]);
  assert.deepEqual(live.settings, {
    revision: 4,
    value: {
      provider: 'anthropic',
      model: 'm',
      effort: 'high',
      permissionMode: 'auto',
      workMode: 'coding',
    },
  });
  assert.deepEqual(live.queuedInputs, [
    {
      inputId: 'i1',
      originOperationId: 'i1',
      sessionId: 's',
      delivery: 'after-turn',
      state: 'queued',
      createdAt: 9,
      contentPreview: 'later',
      recovery: 'restoring',
      position: 1,
    },
    {
      inputId: 'i2',
      originOperationId: 'i2',
      sessionId: 's',
      delivery: 'interrupt',
      state: 'queued',
      createdAt: 10,
      contentPreview: 'now',
      position: 2,
    },
  ]);
});

test('pending permissions and questions become Space interactions', () => {
  const live = projectLiveView(
    facts({
      view: view({
        interactions: [
          {
            id: 'q1',
            sessionId: 's',
            runId: 'r1',
            createdAt: 20,
            kind: 'question_input',
            request: { question: 'Name?', default: 'x' },
          },
          {
            id: 'p1',
            sessionId: 's',
            runId: 'r1',
            createdAt: 10,
            kind: 'permission',
            request: { toolName: 'read', inputPreview: '{"path":"a.txt"}', reason: 'Look' },
          },
          {
            id: 'm1',
            sessionId: 's',
            runId: 'r1',
            createdAt: 30,
            kind: 'question_multi',
            request: {
              questions: [{ question: 'Pick', options: [{ label: 'A', value: 'a' }] }],
            },
          },
        ],
      }),
    }),
  );
  assert.deepEqual(
    live.interactions.map((item) => [item.kind, item.request.reqId, item.createdAt]),
    [
      ['permission', 'p1', 10],
      ['ask-user', 'q1', 20],
      ['ask-user', 'm1', 30],
    ],
  );
  const [permission, input, multi] = live.interactions;
  assert.equal(permission?.kind === 'permission' && permission.request.toolCall.toolName, 'read');
  assert.equal(input?.kind === 'ask-user' && input.request.kind, 'input');
  assert.equal(multi?.kind === 'ask-user' && multi.request.kind, 'multi');
});

test('a permission without its own cwd shows where the Session runs', () => {
  const permissionAt = (executionCwd?: string) =>
    projectLiveView(
      facts({
        view: view({
          session: { id: 's', title: 'T', archived: false, executionCwd: 'C:\\session' },
          interactions: [
            {
              id: 'p1',
              sessionId: 's',
              runId: 'r1',
              createdAt: 10,
              kind: 'permission',
              request: { toolName: 'bash', inputPreview: '{"command":"ls"}', executionCwd },
            },
          ],
        }),
      }),
    ).interactions[0];
  const cwdOf = (item: ReturnType<typeof permissionAt>) =>
    item?.kind === 'permission' ? item.request.toolCall.executionCwd : undefined;
  assert.equal(cwdOf(permissionAt()), 'C:\\session');
  assert.equal(cwdOf(permissionAt('C:\\tool')), 'C:\\tool');
});

type Body = ReturnType<typeof projectLiveView>;
const empty: Body = projectLiveView(facts());
const activeRun = (runId: string): NonNullable<SpaceSessionLiveProjectionT['activeRun']> => ({
  runId,
  sessionId: 's',
  phase: 'running',
});
const tool = { toolCallId: 'c', name: 'bash', startedAt: 1 };

test('an unchanged view changes nothing', () => {
  assert.deepEqual(liveViewChanges(empty, structuredClone(empty)), []);
});

test('a new Run resets what belonged to the last one, then restates what the view has', () => {
  const previous: Body = { ...empty, activeRun: activeRun('r1'), activeTools: [tool] };
  const next: Body = {
    ...empty,
    activeRun: activeRun('r2'),
    iteration: { runId: 'r2', current: 1, max: 5 },
    activeTools: [tool],
  };
  assert.deepEqual(liveViewChanges(previous, next), [
    {
      domain: 'run',
      activeRun: activeRun('r2'),
      queuedRuns: [],
      iteration: { runId: 'r2', current: 1, max: 5 },
      resetRunScopedState: true,
    },
    { domain: 'tools', activeTools: [tool] },
  ]);
});

test('a Run that ends clears the working Run together with its terminal fact', () => {
  const terminal = { ...activeRun('r1'), phase: 'completed' as const };
  const previous: Body = { ...empty, activeRun: activeRun('r1'), activeTools: [tool] };
  const next: Body = { ...empty, lastTerminalRun: terminal };
  assert.deepEqual(liveViewChanges(previous, next), [
    {
      domain: 'run',
      activeRun: null,
      queuedRuns: [],
      lastTerminalRun: terminal,
      resetRunScopedState: true,
    },
  ]);
});

test('compaction is its own domain and outlives a Run that ends', () => {
  const running: Body = { ...empty, activeRun: activeRun('r1') };
  assert.deepEqual(liveViewChanges(running, { ...running, compacting: true }), [
    { domain: 'compaction', compacting: true },
  ]);
  assert.deepEqual(
    liveViewChanges({ ...running, compacting: true }, { ...empty, compacting: true }),
    [{ domain: 'run', activeRun: null, queuedRuns: [], resetRunScopedState: true }],
  );
  assert.deepEqual(liveViewChanges({ ...empty, compacting: true }, empty), [
    { domain: 'compaction', compacting: false },
  ]);
});

test('facts read later about the same Runs change only their own domains', () => {
  const terminal = { ...activeRun('r1'), phase: 'failed' as const };
  const previous: Body = { ...empty, lastTerminalRun: { ...terminal, phase: 'completed' } };
  const next: Body = {
    ...empty,
    lastTerminalRun: terminal,
    todos: [{ id: 'a', content: 'x', status: 'pending' }],
    settings: { revision: 1, value: { provider: 'p' } },
  };
  assert.deepEqual(liveViewChanges(previous, next), [
    { domain: 'terminal', lastTerminalRun: terminal },
    { domain: 'todos', todos: [{ id: 'a', content: 'x', status: 'pending' }] },
    { domain: 'settings', settings: { revision: 1, value: { provider: 'p' } } },
  ]);
});

test('a stop on the working Run is a run change without a reset', () => {
  const stopped = {
    ...activeRun('r1'),
    stop: {
      requestedAt: 1,
      state: 'unknown' as const,
      outcome: 'unknown' as const,
      reason: 'Stop requested.',
    },
  };
  assert.deepEqual(
    liveViewChanges({ ...empty, activeRun: activeRun('r1') }, { ...empty, activeRun: stopped }),
    [{ domain: 'run', activeRun: stopped, queuedRuns: [] }],
  );
});

test('children become live rows: a tool child shows the tool, others their text', () => {
  const children = viewChildLive(
    view({
      activity: {
        children: [
          {
            id: 'a',
            label: 'Scout',
            source: 'agent',
            kind: 'tool',
            detail: 'read a.ts',
            status: 'running',
            startedAt: 5,
          },
          {
            id: 'b',
            label: 'Critic',
            source: 'agent',
            kind: 'thinking',
            detail: 'x'.repeat(500),
            status: 'running',
            startedAt: 6,
          },
        ],
      } as NonNullable<HostView['activity']>,
    }),
  );
  assert.deepEqual(children, [
    {
      id: 'a',
      label: 'Scout',
      startedAt: 5,
      tool: { id: 'a', name: 'read a.ts', status: 'running', startedAt: 5 },
    },
    { id: 'b', label: 'Critic', startedAt: 6, thinking: 'x'.repeat(400) },
  ]);
});

test('paused and handoff waits do not falsely trigger contextRecovery (FEATURE_326)', () => {
  for (const kind of ['paused', 'handoff'] as const) {
    const live = projectLiveView(
      facts({
        view: view({
          runs: [
            {
              id: 'r_wait',
              phase: 'recovering',
              provider: 'p',
              waiting: { kind, since: 10, reason: 'Human takeover' },
            },
          ],
        }),
      }),
    );
    assert.equal(live.activeRun?.phase, 'recovering');
    assert.equal(live.activeRun?.contextRecovery, undefined);
  }
});

test('Host limits, stalls and wrap-ups retain their distinct codes and phases', () => {
  for (const [status, code] of [
    ['interrupted', 'token_limit'],
    ['interrupted', 'time_limit'],
    ['interrupted', 'output_limit'],
    ['failed', 'stall_circuit_breaker'],
    ['completed', 'stall_wrapped_up'],
    ['completed', 'iteration_limit_wrapped_up'],
  ] as const) {
    const live = projectLiveView(
      facts({
        view: view({
          session: { id: 's', title: 'T', lastRun: { id: 'r_b', status, endedAt: 2_000 } },
        } as Partial<HostView>),
        runs: new Map([
          [
            'r_b',
            run({
              id: 'r_b',
              phase: status,
              endedAt: 2_000,
              outcome: { status, effects: 'known', code },
            }),
          ],
        ]),
      }),
    );
    assert.equal(live.lastTerminalRun?.terminal?.code, code);
    assert.equal(live.lastTerminalRun?.terminal?.kind, status);
  }
});

test('activeTools projects numeric progress counts alongside or without text within 1024 chars', () => {
  const longPrefix = `${'a'.repeat(1016)}\uD83D\uDE00`;
  const live = projectLiveView(
    facts({
      view: view({
        items: [
          {
            id: 't1',
            type: 'tool',
            state: 'live',
            text: '',
            at: 100,
            tool: {
              callId: 'c1',
              name: 'mcp_call',
              status: 'running',
              progressValue: 2,
              progressTotal: 9,
            },
          },
          {
            id: 't2',
            type: 'tool',
            state: 'live',
            text: '',
            at: 101,
            tool: {
              callId: 'c2',
              name: 'mcp_call',
              status: 'running',
              progress: 'Indexing',
              progressValue: 3,
              progressTotal: 10,
            },
          },
          {
            id: 't3',
            type: 'tool',
            state: 'live',
            text: '',
            at: 102,
            tool: {
              callId: 'c3',
              name: 'mcp_call',
              status: 'running',
              progress: longPrefix,
              progressValue: 4,
              progressTotal: 10,
            },
          },
        ] as HostView['items'],
      }),
    }),
  );
  assert.deepEqual(
    live.activeTools.map((tool) => ({ callId: tool.toolCallId, progress: tool.progress })),
    [
      { callId: 'c1', progress: '2/9' },
      { callId: 'c2', progress: 'Indexing (3/10)' },
      { callId: 'c3', progress: `${'a'.repeat(1016)} (4/10)` },
    ],
  );
  for (const tool of live.activeTools) {
    assert.ok((tool.progress?.length ?? 0) <= 1024);
  }
});

test('G01 waiting/handoff and G02 backgroundShells/wake project and diff into background changes', () => {
  const before = projectLiveView(
    facts({
      view: view({
        runs: [
          {
            id: 'r_h',
            phase: 'waiting_user_input',
            provider: 'anthropic',
            waiting: {
              kind: 'handoff',
              since: 1200,
              reason: 'Complete SSO login',
              interactionId: 'int_h1',
            },
          },
        ],
        interactions: [
          {
            id: 'int_h1',
            sessionId: 's',
            runId: 'r_h',
            createdAt: 1200,
            kind: 'handoff',
            request: {
              reason: 'Complete SSO login',
              instructions: 'Open staging and sign in.',
              category: 'auth',
              target: 'https://staging.example.com/oauth',
            },
          },
        ] as HostView['interactions'],
        backgroundShells: [
          {
            id: 'sh_1',
            command: 'npm run dev',
            startedAt: 1000,
            status: 'running',
            monitor: true,
            outputFile: 'C:\\tmp\\sh_1.log',
          },
        ],
        wake: {
          pending: 2,
          held: { reason: 'awaiting_user', waitingFor: 'int_h1' },
        },
      }),
    }),
  );

  assert.deepEqual(before.activeRun?.waiting, {
    kind: 'handoff',
    since: 1200,
    reason: 'Complete SSO login',
    interactionId: 'int_h1',
  });
  assert.equal(before.interactions.length, 1);
  assert.equal(before.interactions[0]?.kind, 'ask-user');
  assert.equal(before.interactions[0]?.request.kind, 'handoff');
  assert.equal(before.backgroundShells?.length, 1);
  assert.equal(before.backgroundShells?.[0]?.monitor, true);
  assert.deepEqual(before.wake, {
    pending: 2,
    held: { reason: 'awaiting_user', waitingFor: 'int_h1' },
  });

  const after = projectLiveView(
    facts({
      view: view({
        runs: [
          {
            id: 'r_h',
            phase: 'recovering',
            provider: 'anthropic',
            waiting: { kind: 'paused', since: 1300, reason: 'User paused' },
          },
        ],
        backgroundShells: [],
      }),
    }),
  );
  const changes = liveViewChanges(before, after);
  assert.ok(changes.some((change) => change.domain === 'background'));
  const bgChange = changes.find((change) => change.domain === 'background');
  assert.deepEqual(bgChange, {
    domain: 'background',
    backgroundShells: [],
    wake: null,
  });
});

test('activeRun projects session workMode/toolMode and running subtask count; activeTools projects view.sandbox only onto command tools', () => {
  const live = projectLiveView(
    facts({
      view: view({
        settings: { workMode: 'coding', toolMode: 'script' },
        runs: [{ id: 'r_sub', phase: 'waiting_agent', provider: 'anthropic' }],
        activity: {
          runId: 'r_sub',
          children: [
            {
              id: 'c1',
              label: 'researcher',
              source: 'subagent',
              kind: 'tool',
              detail: 'read',
              status: 'running',
              startedAt: 100,
            },
            {
              id: 'c2',
              label: 'verifier',
              source: 'subagent',
              kind: 'thinking',
              detail: 'checking',
              status: 'running',
              startedAt: 120,
            },
          ],
        } as HostView['activity'],
        sandbox: {
          state: 'applied',
          backend: 'windows-restricted-user',
          policyId: 'kodax-workspace-shell-v1',
        },
        items: [
          {
            id: 't_bash',
            type: 'tool',
            state: 'live',
            text: '',
            at: 200,
            tool: { callId: 'call_bash', name: 'bash', status: 'running' },
          },
          {
            id: 't_read',
            type: 'tool',
            state: 'live',
            text: '',
            at: 210,
            tool: { callId: 'call_read', name: 'read', status: 'running' },
          },
        ],
      }),
    }),
  );

  assert.equal(live.activeRun?.workMode, 'coding');
  assert.equal(live.activeRun?.toolMode, 'script');
  assert.equal(live.activeRun?.activeSubtaskCount, 2);
  assert.deepEqual(live.activeTools[0]?.sandbox, {
    version: 1,
    state: 'applied',
    backend: 'windows-restricted-user',
    policyId: 'kodax-workspace-shell-v1',
  });
  assert.equal(live.activeTools[1]?.sandbox, undefined);

  const fallbackLive = projectLiveView(
    facts({
      view: view({
        runs: [{ id: 'r_fb', phase: 'running', provider: 'anthropic' }],
        sandbox: {
          state: 'fallback',
          reason: 'not_ready',
          execution: 'normal_permission_policy',
        },
        items: [
          {
            id: 't_script',
            type: 'tool',
            state: 'live',
            text: '',
            at: 300,
            tool: { callId: 'call_script', name: 'script_exec', status: 'running' },
          },
        ],
      }),
    }),
  );
  assert.deepEqual(fallbackLive.activeTools[0]?.sandbox, {
    version: 1,
    state: 'fallback',
    reason: 'not_ready',
    execution: 'normal_permission_policy',
  });
});

test('runtimeFailurePresentation classifies rev 12 ephemeral capability errors as bad_request', () => {
  assert.deepEqual(runtimeFailurePresentation('request', 'ephemeral_media_unsupported'), {
    category: 'bad_request',
    retriable: false,
    action: 'change_model',
  });
  assert.deepEqual(runtimeFailurePresentation('request', 'ephemeral_context_unsupported'), {
    category: 'bad_request',
    retriable: false,
  });
});
