import { PartnerMethodUnavailableError } from '../kodax/runtime/partner-method-error.js';
import assert from 'node:assert/strict';
import test from 'node:test';

import { RealKodaXSession } from '../kodax/real-session.js';
import { SendNotAdmittedError } from '../kodax/send-admission.js';
import { runtimeHostAdapter } from '../kodax/runtime-host-adapter.js';

async function waitForTest(predicate: () => boolean, timeoutMs = 1_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error('condition timed out');
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

test('exact Skill admission fails definitively if the runtime cannot prepare leases before submit', async (t) => {
  t.mock.method(runtimeHostAdapter, 'initialize', async () => undefined);
  t.mock.method(runtimeHostAdapter, 'ensureSession', async () => false);
  t.mock.method(runtimeHostAdapter, 'ensureObserved', async () => undefined);
  t.mock.method(runtimeHostAdapter, 'activeRunId', () => undefined);
  t.mock.method(runtimeHostAdapter, 'findActiveRunId', async () => undefined);
  t.mock.method(runtimeHostAdapter, 'prepareSkillSettings', async () => undefined);
  t.mock.method(runtimeHostAdapter, 'startManagedRun', async () => {
    throw new Error('Lease unavailable');
  });
  const session = new RealKodaXSession({
    sessionId: 'session_lease_unavailable',
    projectRoot: process.cwd(),
    provider: 'fixture',
    reasoningMode: 'auto',
    permissionMode: 'accept-edits',
    surface: 'code',
    requestPermission: async () => 'allow_once',
  });
  t.after(() => session.dispose({ abortRuntimeRun: false }));
  await assert.rejects(
    session.sendSkill('expense', 'request', {
      host: {
        connection: {},
        resolve: async () => assert.fail('must not resolve again'),
        submit: async () => assert.fail('must not submit without leases'),
      },
      current: () => true,
      skill: {
        target: { kind: 'skill', origin: 'extension', provider: 'finance', key: 'expense' },
        evidence: 'proof',
      },
    }),
    SendNotAdmittedError,
  );
});

test('an explicit Skill queues after-turn while a run is active even when sent as interrupt', async (t) => {
  const submissions: Array<Record<string, unknown>> = [];
  t.mock.method(runtimeHostAdapter, 'resolveToolInvocation', async () => undefined);
  t.mock.method(runtimeHostAdapter, 'initialize', async () => undefined);
  t.mock.method(runtimeHostAdapter, 'ensureSession', async () => false);
  t.mock.method(runtimeHostAdapter, 'ensureObserved', async () => undefined);
  t.mock.method(runtimeHostAdapter, 'activeRunId', () => 'run_active');
  t.mock.method(runtimeHostAdapter, 'updateSessionSettings', async () => undefined);
  t.mock.method(
    runtimeHostAdapter,
    'submitInput',
    async (input: Record<string, unknown>) => {
      submissions.push(input);
      return {
        accepted: true,
        delivery: 'after_turn' as const,
        sessionId: 'session_busy_skill',
        afterRunId: 'run_active',
        inputId: `queued_skill_${submissions.length}`,
      };
    },
  );
  const session = new RealKodaXSession({
    sessionId: 'session_busy_skill',
    projectRoot: process.cwd(),
    provider: 'test-provider',
    reasoningMode: 'balanced',
    permissionMode: 'accept-edits',
    surface: 'partner',
    requestPermission: async () => 'allow_once',
  });
  const internal = session as unknown as {
    resolveExplicitSkillReference(): Promise<{
      readonly name: string;
      readonly argumentsText: string;
      readonly registered: boolean;
    }>;
  };
  internal.resolveExplicitSkillReference = async () => ({
    name: 'vismith',
    argumentsText: '仔细设计下',
    registered: true,
  });

  assert.deepEqual(
    await session.send('还是用 /skill:vismith 仔细设计下', undefined, {
      queueMode: 'interrupt',
      operationId: 'op-skill-interrupt',
    }),
    {
      accepted: true,
      queued: true,
      queueId: 'queued_skill_1',
      queueMode: 'after-turn',
    },
  );
  assert.deepEqual(
    await session.send('/vismith 仔细设计下', undefined, {
      queueMode: 'after-turn',
      operationId: 'op-skill-after-turn',
    }),
    {
      accepted: true,
      queued: true,
      queueId: 'queued_skill_2',
      queueMode: 'after-turn',
    },
  );
  assert.deepEqual(submissions, [
    {
      sessionId: 'session_busy_skill',
      afterRunId: 'run_active',
      delivery: 'after_turn',
      input: [{ type: 'text', text: '还是用 /skill:vismith 仔细设计下' }],
      inputId: 'op-skill-interrupt',
    },
    {
      sessionId: 'session_busy_skill',
      afterRunId: 'run_active',
      delivery: 'after_turn',
      input: [{ type: 'text', text: '/vismith 仔细设计下' }],
      inputId: 'op-skill-after-turn',
    },
  ]);

  // Exact bound Skills (F156 handoff) still require an idle session per Host protocol.
  assert.deepEqual(
    await session.sendSkill('expense', 'op-exact-busy', {
      host: {
        connection: {},
        resolve: async () => assert.fail('must not resolve while busy'),
        submit: async () => assert.fail('must not submit exact skill while busy'),
      },
      current: () => true,
      skill: {
        target: { kind: 'skill', origin: 'extension', provider: 'finance', key: 'expense' },
        evidence: 'proof',
      },
    }),
    {
      accepted: false,
      reason: 'skill_requires_idle',
      queueMode: 'interrupt',
    },
  );
  await session.dispose({ abortRuntimeRun: false });
});

test('a completed admitted run still settling its outcome wait does not block a fresh send', async (t) => {
  let resolveFirstOutcome!: (value: {
    readonly runId: string;
    readonly sessionId: string;
    readonly phase: 'completed';
  }) => void;
  const firstOutcome = new Promise<{
    readonly runId: string;
    readonly sessionId: string;
    readonly phase: 'completed';
  }>((resolve) => {
    resolveFirstOutcome = resolve;
  });
  let startedRuns = 0;
  let activeRun: string | undefined;
  const capturedInputs: unknown[] = [];

  t.mock.method(runtimeHostAdapter, 'resolveToolInvocation', async () => undefined);
  t.mock.method(runtimeHostAdapter, 'initialize', async () => undefined);
  t.mock.method(runtimeHostAdapter, 'ensureSession', async () => false);
  t.mock.method(runtimeHostAdapter, 'ensureObserved', async () => undefined);
  t.mock.method(runtimeHostAdapter, 'activeRunId', () => activeRun);
  t.mock.method(runtimeHostAdapter, 'findActiveRunId', async () => activeRun);
  t.mock.method(runtimeHostAdapter, 'updateSessionSettings', async () => undefined);
  t.mock.method(runtimeHostAdapter, 'startManagedRun', async (input: { input?: unknown }) => {
    capturedInputs.push(input.input);
    startedRuns += 1;
    if (startedRuns === 1) {
      activeRun = 'run_first';
      return { runId: 'run_first', sessionId: 'session_settling_outcome', result: firstOutcome };
    }
    activeRun = 'run_second';
    return {
      runId: 'run_second',
      sessionId: 'session_settling_outcome',
      result: Promise.resolve({
        runId: 'run_second',
        sessionId: 'session_settling_outcome',
        phase: 'completed' as const,
      }),
    };
  });

  const session = new RealKodaXSession({
    sessionId: 'session_settling_outcome',
    projectRoot: process.cwd(),
    provider: 'test-provider',
    reasoningMode: 'balanced',
    permissionMode: 'accept-edits',
    surface: 'code',
    requestPermission: async () => 'allow_once',
  });

  assert.deepEqual(await session.send('first turn'), {
    accepted: true,
    queued: false,
    runId: 'run_first',
  });
  // Host already reported the first run ended, while waitForRunOutcome is still settling.
  activeRun = undefined;

  assert.deepEqual(
    await session.send('second turn with video', [
      {
        kind: 'video',
        path: 'C:\\repo\\clip.mp4',
        mediaType: 'video/mp4',
        source: 'file-picker',
      },
    ]),
    {
      accepted: true,
      queued: false,
      runId: 'run_second',
    },
  );
  assert.equal(startedRuns, 2);
  assert.deepEqual(capturedInputs[1], [
    { type: 'text', text: 'second turn with video' },
    {
      type: 'video',
      path: 'C:\\repo\\clip.mp4',
      mediaType: 'video/mp4',
      source: 'file-picker',
    },
  ]);

  resolveFirstOutcome({
    runId: 'run_first',
    sessionId: 'session_settling_outcome',
    phase: 'completed',
  });
  await waitForTest(() => !session.isRunning());
  await session.dispose({ abortRuntimeRun: false });
});

test('an unsupported Partner default method rejects before acceptance and preserves the unsent input', async (t) => {
  const adapter = runtimeHostAdapter as unknown as Record<string, unknown>;
  const keys = [
    'initialize',
    'ensureSession',
    'ensureObserved',
    'resolveToolInvocation',
    'activeRunId',
    'findActiveRunId',
    'updateSessionSettings',
    'startManagedRun',
  ];
  const original = Object.fromEntries(keys.map((key) => [key, adapter[key]]));
  t.after(() => {
    Object.assign(adapter, original);
  });
  let starts = 0;
  Object.assign(adapter, {
    initialize: async () => undefined,
    ensureSession: async () => false,
    ensureObserved: async () => undefined,
    resolveToolInvocation: async () => undefined,
    activeRunId: () => undefined,
    findActiveRunId: async () => undefined,
    updateSessionSettings: async () => undefined,
    startManagedRun: async () => {
      starts++;
      throw new PartnerMethodUnavailableError();
    },
  });
  const session = new RealKodaXSession({
    sessionId: 'unsupported-expert',
    projectRoot: process.cwd(),
    provider: 'fixture',
    reasoningMode: 'auto',
    permissionMode: 'accept-edits',
    surface: 'partner',
    requestPermission: async () => 'allow_once',
  });
  assert.deepEqual(await session.send('Keep this draft'), {
    accepted: false,
    reason: 'unsupported_capability',
    queueMode: 'interrupt',
  });
  await waitForTest(() => !session.isRunning());
  assert.equal(starts, 1);
  await session.dispose({ abortRuntimeRun: false });
});

test('daemon Coder restores the draft when the persisted boundary changes before admission', async (t) => {
  const adapter = runtimeHostAdapter as unknown as Record<string, unknown>;
  const patchedMethods = new Map<string, { readonly existed: boolean; readonly value: unknown }>();
  const patchMethod = (name: string, value: unknown): void => {
    patchedMethods.set(name, {
      existed: Object.prototype.hasOwnProperty.call(adapter, name),
      value: adapter[name],
    });
    adapter[name] = value;
  };
  t.after(() => {
    for (const [name, original] of patchedMethods) {
      if (original.existed) adapter[name] = original.value;
      else delete adapter[name];
    }
  });

  let observationAttempted = false;
  let runtimeInputAttempted = false;
  patchMethod('initialize', async () => undefined);
  patchMethod('ensureSession', async () => {
    throw Object.assign(new Error('Session location topology changed'), { code: 'data_changed' });
  });
  patchMethod('ensureObserved', async () => {
    observationAttempted = true;
  });
  patchMethod('submitInput', async () => {
    runtimeInputAttempted = true;
    throw new Error('submitInput must not run after a pre-admission boundary conflict');
  });

  const session = new RealKodaXSession({
    sessionId: 'session_data_changed_before_admission',
    projectRoot: process.cwd(),
    provider: 'test-provider',
    reasoningMode: 'balanced',
    permissionMode: 'accept-edits',
    surface: 'code',
    requestPermission: async () => 'allow_once',
  });

  assert.deepEqual(
    await session.send('must remain editable', undefined, { queueMode: 'after-turn' }),
    { accepted: false, reason: 'session_data_changed', queueMode: 'after-turn' },
  );
  assert.equal(observationAttempted, false);
  assert.equal(runtimeInputAttempted, false);
  assert.equal(session.isRunning(), false);
});

test('daemon Coder can retry the same Session after a pre-admission history timeout', async (t) => {
  let identityReads = 0;
  let admittedInputs = 0;
  t.mock.method(runtimeHostAdapter, 'initialize', async () => undefined);
  t.mock.method(runtimeHostAdapter, 'ensureSession', async () => {
    identityReads += 1;
    if (identityReads === 1) {
      throw Object.assign(new Error('Session history read timed out after 15000ms'), {
        code: 'read_timeout',
      });
    }
    return false;
  });
  t.mock.method(runtimeHostAdapter, 'ensureObserved', async () => undefined);
  t.mock.method(runtimeHostAdapter, 'activeRunId', () => undefined);
  t.mock.method(runtimeHostAdapter, 'findActiveRunId', async () => undefined);
  t.mock.method(runtimeHostAdapter, 'updateSessionSettings', async () => undefined);
  t.mock.method(runtimeHostAdapter, 'startManagedRun', async () => {
    admittedInputs += 1;
    return {
      runId: 'run_retry',
      result: Promise.resolve({
        runId: 'run_retry',
        sessionId: 'session_history_timeout_retry',
        phase: 'completed' as const,
      }),
    };
  });
  const session = new RealKodaXSession({
    sessionId: 'session_history_timeout_retry',
    projectRoot: process.cwd(),
    provider: 'test-provider',
    reasoningMode: 'balanced',
    permissionMode: 'accept-edits',
    surface: 'code',
    requestPermission: async () => 'allow_once',
  });
  assert.deepEqual(await session.send('retry this draft', undefined, { queueMode: 'after-turn' }), {
    accepted: false,
    reason: 'session_history_unavailable',
    queueMode: 'after-turn',
  });
  assert.equal(admittedInputs, 0);
  assert.equal(session.isRunning(), false);
  assert.deepEqual(await session.send('retry this draft', undefined, { queueMode: 'after-turn' }), {
    accepted: true,
    queued: false,
    runId: 'run_retry',
  });
  assert.equal(identityReads, 2);
  assert.equal(admittedInputs, 1);
  await waitForTest(() => !session.isRunning());

  // Once Runtime submission begins, even the same error must remain ambiguous:
  // a definitive rejection here could duplicate an input accepted before transport failure.
  t.mock.method(runtimeHostAdapter, 'activeRunId', () => 'run_recovered');
  t.mock.method(runtimeHostAdapter, 'submitInput', async () => {
    throw Object.assign(new Error('Session history read timed out after 15000ms'), {
      code: 'read_timeout',
    });
  });
  await assert.rejects(
    session.send('uncertain submission', undefined, { queueMode: 'after-turn' }),
    { code: 'read_timeout' },
  );
});

test('daemon Coder recognizes a history timeout preserved only as a transport message', async (t) => {
  t.mock.method(runtimeHostAdapter, 'initialize', async () => undefined);
  t.mock.method(runtimeHostAdapter, 'ensureSession', async () => {
    throw new Error('Session history read timed out after 15000ms');
  });
  const session = new RealKodaXSession({
    sessionId: 'session_history_timeout_transport',
    projectRoot: process.cwd(),
    provider: 'test-provider',
    reasoningMode: 'balanced',
    permissionMode: 'accept-edits',
    surface: 'code',
    requestPermission: async () => 'allow_once',
  });
  assert.deepEqual(await session.send('preserve this draft'), {
    accepted: false,
    reason: 'session_history_unavailable',
    queueMode: 'interrupt',
  });
});

test('daemon Coder restores the draft when Runtime preparation crosses a changed boundary', async (t) => {
  const adapter = runtimeHostAdapter as unknown as Record<string, unknown>;
  const patchedMethods = new Map<string, { readonly existed: boolean; readonly value: unknown }>();
  const patchMethod = (name: string, value: unknown): void => {
    patchedMethods.set(name, {
      existed: Object.prototype.hasOwnProperty.call(adapter, name),
      value: adapter[name],
    });
    adapter[name] = value;
  };
  t.after(() => {
    for (const [name, original] of patchedMethods) {
      if (original.existed) adapter[name] = original.value;
      else delete adapter[name];
    }
  });

  let startAttempts = 0;
  patchMethod('initialize', async () => undefined);
  patchMethod('ensureSession', async () => false);
  patchMethod('ensureObserved', async () => undefined);
  patchMethod('activeRunId', () => undefined);
  patchMethod('findActiveRunId', async () => undefined);
  patchMethod('updateSessionSettings', async () => {
    throw Object.assign(new Error('Session settings boundary changed'), {
      code: 'data_changed',
    });
  });
  patchMethod('startManagedRun', async () => {
    startAttempts += 1;
    throw new Error('preparation failures must not reach Runtime admission');
  });

  const session = new RealKodaXSession({
    sessionId: 'session_preparation_boundary_changed',
    projectRoot: process.cwd(),
    provider: 'test-provider',
    reasoningMode: 'balanced',
    permissionMode: 'accept-edits',
    surface: 'code',
    requestPermission: async () => 'allow_once',
  });

  assert.deepEqual(await session.send('restore after preparation conflict'), {
    accepted: false,
    reason: 'session_data_changed',
    queueMode: 'interrupt',
  });
  assert.equal(startAttempts, 0);
  await waitForTest(() => !session.isRunning());
});

test('daemon Coder retries a transient read-boundary change only before Run admission', async (t) => {
  const adapter = runtimeHostAdapter as unknown as Record<string, unknown>;
  const patchedMethods = new Map<string, { readonly existed: boolean; readonly value: unknown }>();
  const patchMethod = (name: string, value: unknown): void => {
    patchedMethods.set(name, {
      existed: Object.prototype.hasOwnProperty.call(adapter, name),
      value: adapter[name],
    });
    adapter[name] = value;
  };
  t.after(() => {
    for (const [name, original] of patchedMethods) {
      if (original.existed) adapter[name] = original.value;
      else delete adapter[name];
    }
  });

  let startAttempts = 0;
  patchMethod('initialize', async () => undefined);
  patchMethod('updateSessionSettings', async () => undefined);
  patchMethod('ensureSession', async () => false);
  patchMethod('ensureObserved', async () => undefined);
  patchMethod('activeRunId', () => undefined);
  patchMethod('findActiveRunId', async () => undefined);
  patchMethod('startManagedRun', async () => {
    startAttempts += 1;
    if (startAttempts < 3) {
      throw Object.assign(new Error('Session data changed during the read boundary'), {
        code: 'data_changed',
      });
    }
    return {
      runId: 'run_after_boundary_retry',
      result: Promise.resolve({
        runId: 'run_after_boundary_retry',
        sessionId: 'session_boundary_retry',
        phase: 'completed',
      }),
    };
  });

  const session = new RealKodaXSession({
    sessionId: 'session_boundary_retry',
    projectRoot: process.cwd(),
    provider: 'test-provider',
    reasoningMode: 'balanced',
    permissionMode: 'accept-edits',
    surface: 'code',
    requestPermission: async () => 'allow_once',
  });

  assert.deepEqual(await session.send('retry one unadmitted prompt'), {
    accepted: true,
    queued: false,
    runId: 'run_after_boundary_retry',
  });
  assert.equal(startAttempts, 3);
});

test('daemon Coder returns a factual draft rejection when Run admission exhausts boundary retries', async (t) => {
  const adapter = runtimeHostAdapter as unknown as Record<string, unknown>;
  const patchedMethods = new Map<string, { readonly existed: boolean; readonly value: unknown }>();
  const patchMethod = (name: string, value: unknown): void => {
    patchedMethods.set(name, {
      existed: Object.prototype.hasOwnProperty.call(adapter, name),
      value: adapter[name],
    });
    adapter[name] = value;
  };
  t.after(() => {
    for (const [name, original] of patchedMethods) {
      if (original.existed) adapter[name] = original.value;
      else delete adapter[name];
    }
  });

  let startAttempts = 0;
  patchMethod('initialize', async () => undefined);
  patchMethod('ensureSession', async () => false);
  patchMethod('ensureObserved', async () => undefined);
  patchMethod('activeRunId', () => undefined);
  patchMethod('findActiveRunId', async () => undefined);
  patchMethod('updateSessionSettings', async () => undefined);
  patchMethod('startManagedRun', async () => {
    startAttempts += 1;
    throw Object.assign(new Error('Session data changed during the read boundary'), {
      code: 'resync_required',
    });
  });

  const session = new RealKodaXSession({
    sessionId: 'session_boundary_retry_exhausted',
    projectRoot: process.cwd(),
    provider: 'test-provider',
    reasoningMode: 'balanced',
    permissionMode: 'accept-edits',
    surface: 'code',
    requestPermission: async () => 'allow_once',
  });

  assert.deepEqual(await session.send('restore this draft after retry exhaustion'), {
    accepted: false,
    reason: 'session_data_changed',
    queueMode: 'interrupt',
  });
  assert.equal(startAttempts, 3);
  await waitForTest(() => !session.isRunning());
});

for (const [conflict, reason] of [
  ['actor_settlement_not_persisted', 'session_recovering'],
  ['actor_settlement_retrying', 'session_recovering'],
  // FEATURE_313: the same quarantine past its time limit; a person may need to look.
  ['recovery_stalled', 'session_recovery_stalled'],
] as const) {
  test(`daemon Coder restores the draft while the Host heals the Session (${conflict})`, async (t) => {
    const adapter = runtimeHostAdapter as unknown as Record<string, unknown>;
    const patchedMethods = new Map<
      string,
      { readonly existed: boolean; readonly value: unknown }
    >();
    const patchMethod = (name: string, value: unknown): void => {
      patchedMethods.set(name, {
        existed: Object.prototype.hasOwnProperty.call(adapter, name),
        value: adapter[name],
      });
      adapter[name] = value;
    };
    t.after(() => {
      for (const [name, original] of patchedMethods) {
        if (original.existed) adapter[name] = original.value;
        else delete adapter[name];
      }
    });

    let startAttempts = 0;
    patchMethod('initialize', async () => undefined);
    patchMethod('ensureSession', async () => false);
    patchMethod('ensureObserved', async () => undefined);
    patchMethod('activeRunId', () => undefined);
    patchMethod('findActiveRunId', async () => undefined);
    patchMethod('updateSessionSettings', async () => undefined);
    patchMethod('startManagedRun', async () => {
      startAttempts += 1;
      // KodaX Issue 428: the daemon rejects admission with the protocol code and keeps the
      // Runtime reason in data.conflict.
      throw Object.assign(new Error('Actor settlement is not persisted.'), {
        code: 'conflict',
        data: { conflict },
      });
    });

    const session = new RealKodaXSession({
      sessionId: `session_recovering_${conflict}`,
      projectRoot: process.cwd(),
      provider: 'test-provider',
      reasoningMode: 'balanced',
      permissionMode: 'accept-edits',
      surface: 'code',
      requestPermission: async () => 'allow_once',
    });

    assert.deepEqual(await session.send('keep this draft while the Session heals'), {
      accepted: false,
      reason,
      queueMode: 'interrupt',
    });
    assert.equal(startAttempts, 1);
    await waitForTest(() => !session.isRunning());
  });
}

test('daemon Coder never retries an unclassified start failure', async (t) => {
  const adapter = runtimeHostAdapter as unknown as Record<string, unknown>;
  const patchedMethods = new Map<string, { readonly existed: boolean; readonly value: unknown }>();
  const patchMethod = (name: string, value: unknown): void => {
    patchedMethods.set(name, {
      existed: Object.prototype.hasOwnProperty.call(adapter, name),
      value: adapter[name],
    });
    adapter[name] = value;
  };
  t.after(() => {
    for (const [name, original] of patchedMethods) {
      if (original.existed) adapter[name] = original.value;
      else delete adapter[name];
    }
  });

  let startAttempts = 0;
  patchMethod('initialize', async () => undefined);
  patchMethod('updateSessionSettings', async () => undefined);
  patchMethod('ensureSession', async () => false);
  patchMethod('ensureObserved', async () => undefined);
  patchMethod('activeRunId', () => undefined);
  patchMethod('findActiveRunId', async () => undefined);
  patchMethod('startManagedRun', async () => {
    startAttempts += 1;
    throw new Error('transport outcome unknown');
  });

  const session = new RealKodaXSession({
    sessionId: 'session_no_unsafe_retry',
    projectRoot: process.cwd(),
    provider: 'test-provider',
    reasoningMode: 'balanced',
    permissionMode: 'accept-edits',
    surface: 'code',
    requestPermission: async () => 'allow_once',
  });

  await assert.rejects(session.send('do not duplicate uncertain admission'));
  assert.equal(startAttempts, 1);
});

test('daemon Coder preserves a definite refusal before input.submit for draft retry', async (t) => {
  t.mock.method(runtimeHostAdapter, 'initialize', async () => undefined);
  t.mock.method(runtimeHostAdapter, 'ensureSession', async () => false);
  t.mock.method(runtimeHostAdapter, 'ensureObserved', async () => undefined);
  t.mock.method(runtimeHostAdapter, 'activeRunId', () => undefined);
  t.mock.method(runtimeHostAdapter, 'findActiveRunId', async () => undefined);
  t.mock.method(runtimeHostAdapter, 'updateSessionSettings', async () => undefined);
  t.mock.method(runtimeHostAdapter, 'startManagedRun', async () => {
    throw new SendNotAdmittedError('Host is draining');
  });
  const session = new RealKodaXSession({
    sessionId: 'session_draining',
    projectRoot: process.cwd(),
    provider: 'fixture',
    reasoningMode: 'auto',
    permissionMode: 'accept-edits',
    surface: 'code',
    requestPermission: async () => 'allow_once',
  });
  t.after(() => session.dispose({ abortRuntimeRun: false }));
  await assert.rejects(session.send('keep this draft'), {
    name: 'SendNotAdmittedError',
    message: 'Host is draining',
  });
});

test('daemon Coder cancellation during a boundary retry delay prevents another admission attempt', async (t) => {
  const adapter = runtimeHostAdapter as unknown as Record<string, unknown>;
  const patchedMethods = new Map<string, { readonly existed: boolean; readonly value: unknown }>();
  const patchMethod = (name: string, value: unknown): void => {
    patchedMethods.set(name, {
      existed: Object.prototype.hasOwnProperty.call(adapter, name),
      value: adapter[name],
    });
    adapter[name] = value;
  };
  t.after(() => {
    for (const [name, original] of patchedMethods) {
      if (original.existed) adapter[name] = original.value;
      else delete adapter[name];
    }
  });

  let startAttempts = 0;
  patchMethod('initialize', async () => undefined);
  patchMethod('updateSessionSettings', async () => undefined);
  patchMethod('ensureSession', async () => false);
  patchMethod('ensureObserved', async () => undefined);
  patchMethod('activeRunId', () => undefined);
  patchMethod('findActiveRunId', async () => undefined);
  patchMethod('startManagedRun', async () => {
    startAttempts += 1;
    throw Object.assign(new Error('Session data changed during the read boundary'), {
      code: 'data_changed',
    });
  });

  const session = new RealKodaXSession({
    sessionId: 'session_cancel_boundary_retry',
    projectRoot: process.cwd(),
    provider: 'test-provider',
    reasoningMode: 'balanced',
    permissionMode: 'accept-edits',
    surface: 'code',
    requestPermission: async () => 'allow_once',
  });
  const sent = session.send('cancel before retry admission');

  await waitForTest(() => startAttempts === 1);
  assert.deepEqual(await session.cancel(), { kind: 'local_cancelled_before_admission' });
  assert.deepEqual(await sent, {
    accepted: false,
    reason: 'cancelled_before_admission',
    queueMode: 'interrupt',
  });
  assert.equal(startAttempts, 1);
});

for (const abortRuntimeRun of [false, true] as const) {
  test(`daemon Coder dispose(${abortRuntimeRun ? 'abort' : 'detach'}) during a boundary retry delay prevents another admission attempt`, async (t) => {
    const adapter = runtimeHostAdapter as unknown as Record<string, unknown>;
    const patchedMethods = new Map<
      string,
      { readonly existed: boolean; readonly value: unknown }
    >();
    const patchMethod = (name: string, value: unknown): void => {
      patchedMethods.set(name, {
        existed: Object.prototype.hasOwnProperty.call(adapter, name),
        value: adapter[name],
      });
      adapter[name] = value;
    };
    t.after(() => {
      for (const [name, original] of patchedMethods) {
        if (original.existed) adapter[name] = original.value;
        else delete adapter[name];
      }
    });

    let startAttempts = 0;
    let abortCalls = 0;
    patchMethod('initialize', async () => undefined);
    patchMethod('ensureSession', async () => false);
    patchMethod('ensureObserved', async () => undefined);
    patchMethod('activeRunId', () => undefined);
    patchMethod('findActiveRunId', async () => undefined);
    patchMethod('updateSessionSettings', async () => undefined);
    patchMethod('startManagedRun', async () => {
      startAttempts += 1;
      throw Object.assign(new Error('Session data changed during the read boundary'), {
        code: 'data_changed',
      });
    });
    patchMethod('abortSessionRun', async () => {
      abortCalls += 1;
      return true;
    });

    const session = new RealKodaXSession({
      sessionId: `session_dispose_boundary_retry_${abortRuntimeRun ? 'abort' : 'detach'}`,
      projectRoot: process.cwd(),
      provider: 'test-provider',
      reasoningMode: 'balanced',
      permissionMode: 'accept-edits',
      surface: 'code',
      requestPermission: async () => 'allow_once',
    });

    const accepted = session.send('dispose before retry admission');
    await waitForTest(() => startAttempts === 1);
    await session.dispose({ abortRuntimeRun });
    assert.deepEqual(await accepted, {
      accepted: false,
      reason: 'cancelled_before_admission',
      queueMode: 'interrupt',
    });
    await waitForTest(() => !session.isRunning());

    assert.equal(startAttempts, 1);
    assert.equal(abortCalls, abortRuntimeRun ? 1 : 0);
  });
}

test('active daemon run preserves interrupt intent and requires explicit after-turn fallback', async (t) => {
  const adapter = runtimeHostAdapter as unknown as Record<string, unknown>;
  const patchedMethods = new Map<string, { readonly existed: boolean; readonly value: unknown }>();
  const patchMethod = (name: string, value: unknown): void => {
    patchedMethods.set(name, {
      existed: Object.prototype.hasOwnProperty.call(adapter, name),
      value: adapter[name],
    });
    adapter[name] = value;
  };
  t.after(() => {
    for (const [name, original] of patchedMethods) {
      if (original.existed) adapter[name] = original.value;
      else delete adapter[name];
    }
  });

  let submittedInput: Record<string, unknown> | undefined;
  let settingsUpdate:
    | { readonly sessionId: string; readonly patch: Record<string, unknown> }
    | undefined;
  const settingsUpdates: Array<{
    readonly sessionId: string;
    readonly patch: Record<string, unknown>;
  }> = [];
  patchMethod('initialize', async () => undefined);
  patchMethod('ensureSession', async () => false);
  patchMethod(
    'updateSessionSettings',
    async (sessionId: string, patch: Record<string, unknown>) => {
      settingsUpdate = { sessionId, patch };
      settingsUpdates.push({ sessionId, patch });
    },
  );
  patchMethod('ensureObserved', async () => undefined);
  patchMethod('activeRunId', () => 'run_active');
  patchMethod('findActiveRunId', async () => {
    throw new Error('active run lookup should use the live projection');
  });
  patchMethod('submitInput', async (input: Record<string, unknown>) => {
    submittedInput = input;
    return {
      accepted: false,
      delivery: 'interrupt',
      sessionId: 'session_restored',
      afterRunId: 'run_active',
      reason: 'unsupported_capability',
    };
  });

  const session = new RealKodaXSession({
    sessionId: 'session_restored',
    projectRoot: process.cwd(),
    provider: 'test-provider',
    reasoningMode: 'auto',
    permissionMode: 'accept-edits',
    surface: 'code',
    requestPermission: async () => 'allow_once',
  });

  assert.deepEqual(
    await session.send('follow-up while active', undefined, {
      queueMode: 'interrupt',
      promptOverlay: 'attachment path overlay',
    }),
    { accepted: false, reason: 'unsupported_capability', queueMode: 'interrupt' },
  );
  assert.deepEqual(submittedInput, {
    sessionId: 'session_restored',
    afterRunId: 'run_active',
    delivery: 'interrupt',
    input: [{ type: 'text', text: 'follow-up while active\n\nattachment path overlay' }],
  });

  adapter.submitInput = async () => ({
    accepted: false,
    delivery: 'interrupt',
    sessionId: 'session_restored',
    afterRunId: 'run_active',
    reason: 'interrupt_window_closed',
  });
  assert.deepEqual(
    await session.send('too late for this run', undefined, { queueMode: 'interrupt' }),
    { accepted: false, reason: 'interrupt_window_closed', queueMode: 'interrupt' },
  );

  adapter.submitInput = async () => ({
    accepted: false,
    delivery: 'interrupt',
    sessionId: 'session_restored',
    afterRunId: 'run_active',
    reason: 'stale_run',
  });
  assert.deepEqual(
    await session.send('preserve this stale-boundary draft', undefined, {
      queueMode: 'interrupt',
    }),
    { accepted: false, reason: 'stale_run', queueMode: 'interrupt' },
  );

  let acceptedInterruptCount = 0;
  adapter.submitInput = async (input: Record<string, unknown>) => {
    submittedInput = input;
    acceptedInterruptCount += 1;
    return {
      accepted: true,
      delivery: 'interrupt',
      inputId: `input_interrupt_${acceptedInterruptCount}`,
      runId: 'run_active',
      sessionId: 'session_restored',
      afterRunId: 'run_active',
      sessionOrder: acceptedInterruptCount,
    };
  };
  const interruptResult = await session.send('accepted interrupt follow-up', undefined, {
    queueMode: 'interrupt',
  });
  assert.deepEqual(interruptResult, {
    accepted: true,
    queued: true,
    queueId: 'input_interrupt_1',
    queueMode: 'interrupt',
  });
  assert.deepEqual(submittedInput, {
    sessionId: 'session_restored',
    afterRunId: 'run_active',
    delivery: 'interrupt',
    input: [{ type: 'text', text: 'accepted interrupt follow-up' }],
  });
  const secondInterruptResult = await session.send('second accepted interrupt', undefined, {
    queueMode: 'interrupt',
  });
  assert.deepEqual(secondInterruptResult, {
    accepted: true,
    queued: true,
    queueId: 'input_interrupt_2',
    queueMode: 'interrupt',
  });
  assert.deepEqual(submittedInput, {
    sessionId: 'session_restored',
    afterRunId: 'run_active',
    delivery: 'interrupt',
    input: [{ type: 'text', text: 'second accepted interrupt' }],
  });

  adapter.submitInput = async (input: Record<string, unknown>) => {
    submittedInput = input;
    return { accepted: true, delivery: 'after_turn', inputId: 'queued_input' };
  };
  const result = await session.send('explicit after-turn follow-up', undefined, {
    queueMode: 'after-turn',
    operationId: 'space-send-after-turn-1',
  });
  assert.deepEqual(result, {
    accepted: true,
    queued: true,
    queueId: 'queued_input',
    queueMode: 'after-turn',
  });
  assert.deepEqual(submittedInput, {
    sessionId: 'session_restored',
    afterRunId: 'run_active',
    delivery: 'after_turn',
    input: [{ type: 'text', text: 'explicit after-turn follow-up' }],
    inputId: 'space-send-after-turn-1',
  });
  assert.ok(settingsUpdate);
  const { shellExecution: latestShellExecution, ...latestSettingsPatch } = settingsUpdate.patch;
  assert.deepEqual(
    {
      sessionId: settingsUpdate.sessionId,
      patch: latestSettingsPatch,
    },
    {
      sessionId: 'session_restored',
      patch: {
        provider: 'test-provider',
        model: null,
        effort: 'auto',
        permissionMode: 'accept-edits',
      },
    },
  );
  assert.equal((latestShellExecution as { version?: unknown } | undefined)?.version, 1);
  assert.equal(
    settingsUpdates.filter(({ patch }) => patch.shellExecution !== undefined).length,
    settingsUpdates.length,
  );
  assert.equal(
    (settingsUpdates[0]?.patch.shellExecution as { version?: unknown } | undefined)?.version,
    1,
  );
});

test('daemon run refreshes settings and leaves raw Skill preparation to Host', async (t) => {
  const adapter = runtimeHostAdapter as unknown as Record<string, unknown>;
  const patchedMethods = new Map<string, { readonly existed: boolean; readonly value: unknown }>();
  const patchMethod = (name: string, value: unknown): void => {
    patchedMethods.set(name, {
      existed: Object.prototype.hasOwnProperty.call(adapter, name),
      value: adapter[name],
    });
    adapter[name] = value;
  };
  t.after(() => {
    for (const [name, original] of patchedMethods) {
      if (original.existed) adapter[name] = original.value;
      else delete adapter[name];
    }
  });

  let settingsUpdate:
    | { readonly sessionId: string; readonly patch: Record<string, unknown> }
    | undefined;
  let managedRunInput: Record<string, unknown> | undefined;
  let managedRunCalls = 0;
  patchMethod('initialize', async () => undefined);
  patchMethod('ensureSession', async () => false);
  patchMethod(
    'updateSessionSettings',
    async (sessionId: string, patch: Record<string, unknown>) => {
      settingsUpdate = { sessionId, patch };
    },
  );
  patchMethod('ensureObserved', async () => undefined);
  patchMethod('resolveToolInvocation', async () => undefined);
  patchMethod('activeRunId', () => undefined);
  patchMethod('findActiveRunId', async () => undefined);
  patchMethod('startManagedRun', async (input: Record<string, unknown>) => {
    managedRunCalls += 1;
    managedRunInput = input;
    return {
      runId: 'run_daemon',
      result: Promise.resolve({
        runId: 'run_daemon',
        sessionId: 'session_daemon',
        phase: 'completed',
      }),
    };
  });

  const session = new RealKodaXSession({
    sessionId: 'session_daemon',
    projectRoot: process.cwd(),
    provider: 'test-provider',
    reasoningMode: 'deep',
    permissionMode: 'auto',
    surface: 'code',
    requestPermission: async () => 'allow_once',
  });
  (
    session as unknown as {
      resolveExplicitSkillReference(): Promise<{
        readonly name: string;
        readonly argumentsText: string;
        readonly registered: boolean;
      }>;
    }
  ).resolveExplicitSkillReference = async () => ({
    name: 'code-review',
    argumentsText: '--strict',
    registered: true,
  });
  assert.deepEqual(
    await session.send('/code-review --strict', undefined, { operationId: 'space-send-start-1' }),
    { accepted: true, queued: false, runId: 'run_daemon' },
  );

  assert.ok(settingsUpdate);
  const { shellExecution, ...settingsPatch } = settingsUpdate.patch;
  assert.deepEqual(
    {
      sessionId: settingsUpdate.sessionId,
      patch: settingsPatch,
    },
    {
      sessionId: 'session_daemon',
      patch: {
        provider: 'test-provider',
        model: null,
        effort: 'max',
        permissionMode: 'auto',
      },
    },
  );
  assert.equal((shellExecution as { version?: unknown } | undefined)?.version, 1);
  assert.equal(managedRunCalls, 1);
  assert.equal(managedRunInput?.inputId, 'space-send-start-1');
  assert.deepEqual(managedRunInput?.input, [{ type: 'text', text: '/code-review --strict' }]);
  assert.equal(managedRunInput?.operation, undefined);
  const serialized = JSON.stringify(managedRunInput);
  assert.equal(serialized.includes('trusted Skill body'), false);
  assert.equal(serialized.includes('skillInvocation'), false);
  assert.equal(serialized.includes('modelOverride'), false);
  assert.equal(serialized.includes('hooks'), false);
});

test('daemon permission sync keeps mode changes made during initialize and an in-flight settings write', async (t) => {
  const adapter = runtimeHostAdapter as unknown as Record<string, unknown>;
  const patchedMethods = new Map<string, { readonly existed: boolean; readonly value: unknown }>();
  const patchMethod = (name: string, value: unknown): void => {
    patchedMethods.set(name, {
      existed: Object.prototype.hasOwnProperty.call(adapter, name),
      value: adapter[name],
    });
    adapter[name] = value;
  };
  t.after(() => {
    for (const [name, original] of patchedMethods) {
      if (original.existed) adapter[name] = original.value;
      else delete adapter[name];
    }
  });

  let releaseInitialize!: () => void;
  const initializeGate = new Promise<void>((resolve) => {
    releaseInitialize = resolve;
  });
  let markInitializeEntered!: () => void;
  const initializeEntered = new Promise<void>((resolve) => {
    markInitializeEntered = resolve;
  });
  let releaseFirstSettingsWrite!: () => void;
  const firstSettingsWriteGate = new Promise<void>((resolve) => {
    releaseFirstSettingsWrite = resolve;
  });
  let markFirstSettingsWriteEntered!: () => void;
  const firstSettingsWriteEntered = new Promise<void>((resolve) => {
    markFirstSettingsWriteEntered = resolve;
  });
  const permissionModeWrites: unknown[] = [];

  patchMethod('initialize', async () => {
    markInitializeEntered();
    await initializeGate;
  });
  patchMethod('ensureSession', async () => false);
  patchMethod('ensureObserved', async () => undefined);
  patchMethod('activeRunId', () => undefined);
  patchMethod('findActiveRunId', async () => undefined);
  patchMethod(
    'updateSessionSettings',
    async (_sessionId: string, patch: Record<string, unknown>) => {
      permissionModeWrites.push(patch.permissionMode);
      if (permissionModeWrites.length === 1) {
        markFirstSettingsWriteEntered();
        await firstSettingsWriteGate;
      }
    },
  );
  patchMethod('startManagedRun', async () => ({
    runId: 'run_permission_live_settings',
    result: Promise.resolve({
      runId: 'run_permission_live_settings',
      sessionId: 'session_permission_live_settings',
      phase: 'completed',
    }),
  }));

  const session = new RealKodaXSession({
    sessionId: 'session_permission_live_settings',
    projectRoot: process.cwd(),
    provider: 'test-provider',
    reasoningMode: 'balanced',
    permissionMode: 'auto',
    surface: 'code',
    requestPermission: async () => 'allow_once',
  });
  const run = session.send('keep daemon permissions live');

  await initializeEntered;
  session.permissionMode = 'plan';
  releaseInitialize();
  await firstSettingsWriteEntered;
  assert.deepEqual(permissionModeWrites, ['plan']);

  session.permissionMode = 'accept-edits';
  releaseFirstSettingsWrite();
  await run;
  assert.deepEqual(permissionModeWrites, ['plan', 'accept-edits']);
});

test('disposing Space during daemon run admission detaches without aborting the accepted run', async (t) => {
  const adapter = runtimeHostAdapter as unknown as Record<string, unknown>;
  const patchedMethods = new Map<string, { readonly existed: boolean; readonly value: unknown }>();
  const patchMethod = (name: string, value: unknown): void => {
    patchedMethods.set(name, {
      existed: Object.prototype.hasOwnProperty.call(adapter, name),
      value: adapter[name],
    });
    adapter[name] = value;
  };
  t.after(() => {
    for (const [name, original] of patchedMethods) {
      if (original.existed) adapter[name] = original.value;
      else delete adapter[name];
    }
  });

  let releaseStart!: () => void;
  const startGate = new Promise<void>((resolve) => {
    releaseStart = resolve;
  });
  let markStartEntered!: () => void;
  const startEntered = new Promise<void>((resolve) => {
    markStartEntered = resolve;
  });
  let abortCalls = 0;

  patchMethod('initialize', async () => undefined);
  patchMethod('ensureSession', async () => false);
  patchMethod('ensureObserved', async () => undefined);
  patchMethod('activeRunId', () => undefined);
  patchMethod('findActiveRunId', async () => undefined);
  patchMethod('updateSessionSettings', async () => undefined);
  patchMethod('startManagedRun', async () => {
    markStartEntered();
    await startGate;
    return {
      runId: 'run_detached',
      result: Promise.resolve({
        runId: 'run_detached',
        sessionId: 'session_detached',
        phase: 'completed',
      }),
    };
  });
  patchMethod('abortSessionRun', async () => {
    abortCalls += 1;
    return true;
  });

  const session = new RealKodaXSession({
    sessionId: 'session_detached',
    projectRoot: process.cwd(),
    provider: 'zai-coding',
    model: 'glm-5.2',
    reasoningMode: 'deep',
    permissionMode: 'auto',
    surface: 'code',
    requestPermission: async () => 'allow_once',
  });

  const accepted = session.send('keep running after Space restarts');
  await startEntered;
  let acknowledgementSettled = false;
  void accepted.then(() => {
    acknowledgementSettled = true;
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(acknowledgementSettled, false, 'ACK must wait for authoritative Runtime admission');
  releaseStart();
  assert.deepEqual(await accepted, {
    accepted: true,
    queued: false,
    runId: 'run_detached',
  });
  await session.dispose({ abortRuntimeRun: false });
  await new Promise<void>((resolve) => setImmediate(resolve));
  await new Promise<void>((resolve) => setImmediate(resolve));

  assert.equal(abortCalls, 0);
});

test('Runtime cancel before admission settles locally and never starts a Run', async (t) => {
  const adapter = runtimeHostAdapter as unknown as Record<string, unknown>;
  const patchedMethods = new Map<string, { readonly existed: boolean; readonly value: unknown }>();
  const patchMethod = (name: string, value: unknown): void => {
    patchedMethods.set(name, {
      existed: Object.prototype.hasOwnProperty.call(adapter, name),
      value: adapter[name],
    });
    adapter[name] = value;
  };
  t.after(() => {
    for (const [name, original] of patchedMethods) {
      if (original.existed) adapter[name] = original.value;
      else delete adapter[name];
    }
  });

  let releaseRuntimePreparation!: () => void;
  const runtimePreparationGate = new Promise<void>((resolve) => {
    releaseRuntimePreparation = resolve;
  });
  let markRuntimePreparationEntered!: () => void;
  const runtimePreparationEntered = new Promise<void>((resolve) => {
    markRuntimePreparationEntered = resolve;
  });
  let initializeCalls = 0;
  let startCalls = 0;

  patchMethod('initialize', async () => {
    initializeCalls += 1;
    if (initializeCalls === 2) {
      markRuntimePreparationEntered();
      await runtimePreparationGate;
    }
  });
  patchMethod('ensureSession', async () => false);
  patchMethod('ensureObserved', async () => undefined);
  patchMethod('activeRunId', () => undefined);
  patchMethod('findActiveRunId', async () => undefined);
  patchMethod('updateSessionSettings', async () => undefined);
  patchMethod('startManagedRun', async () => {
    startCalls += 1;
    throw new Error('cancelled requests must not reach Runtime admission');
  });
  patchMethod('abortSessionRun', async () => {
    throw new Error('no Runtime Run exists to stop before admission');
  });

  const session = new RealKodaXSession({
    sessionId: 'session_cancelled_before_admission',
    projectRoot: process.cwd(),
    provider: 'zai-coding',
    model: 'glm-5.2',
    reasoningMode: 'deep',
    permissionMode: 'auto',
    surface: 'code',
    requestPermission: async () => 'allow_once',
  });

  const accepted = session.send('cancel before Runtime admission');
  await runtimePreparationEntered;
  assert.deepEqual(await session.cancel(), {
    kind: 'local_cancelled_before_admission',
  });
  assert.equal(session.isRunning(), false);
  assert.deepEqual(await accepted, {
    accepted: false,
    reason: 'cancelled_before_admission',
    queueMode: 'interrupt',
  });

  releaseRuntimePreparation();
  await new Promise<void>((resolve) => setTimeout(resolve, 25));
  assert.equal(startCalls, 0);
});

test('Runtime cancel without a visible Run ID waits for in-flight admission', async (t) => {
  const adapter = runtimeHostAdapter as unknown as Record<string, unknown>;
  const patchedMethods = new Map<string, { readonly existed: boolean; readonly value: unknown }>();
  const patchMethod = (name: string, value: unknown): void => {
    patchedMethods.set(name, {
      existed: Object.prototype.hasOwnProperty.call(adapter, name),
      value: adapter[name],
    });
    adapter[name] = value;
  };
  t.after(() => {
    for (const [name, original] of patchedMethods) {
      if (original.existed) adapter[name] = original.value;
      else delete adapter[name];
    }
  });

  let releaseAdmission!: () => void;
  const admissionGate = new Promise<void>((resolve) => {
    releaseAdmission = resolve;
  });
  let markAdmissionEntered!: () => void;
  const admissionEntered = new Promise<void>((resolve) => {
    markAdmissionEntered = resolve;
  });
  let resolveRun!: (value: { runId: string; sessionId: string; phase: 'cancelled' }) => void;
  const runResult = new Promise<{
    runId: string;
    sessionId: string;
    phase: 'cancelled';
  }>((resolve) => {
    resolveRun = resolve;
  });
  let abortCalls = 0;
  let abortedRunId: string | undefined;

  patchMethod('initialize', async () => undefined);
  patchMethod('ensureSession', async () => false);
  patchMethod('ensureObserved', async () => undefined);
  patchMethod('activeRunId', () => undefined);
  patchMethod('findActiveRunId', async () => undefined);
  patchMethod('updateSessionSettings', async () => undefined);
  patchMethod('startManagedRun', async () => {
    markAdmissionEntered();
    await admissionGate;
    return {
      runId: 'run_admitted',
      result: runResult,
    };
  });
  patchMethod('cancelSessionRuns', async (_sessionId: string, runId?: string) => {
    abortCalls += 1;
    abortedRunId = runId;
    resolveRun({
      runId: 'run_admitted',
      sessionId: 'session_cancelled_during_admission',
      phase: 'cancelled',
    });
    return {
      runId: 'run_admitted',
      sessionId: 'session_cancelled_during_admission',
      accepted: true,
      state: 'confirmed',
      outcome: 'cancelled',
      phase: 'cancelled',
      revision: 1,
    };
  });

  const session = new RealKodaXSession({
    sessionId: 'session_cancelled_during_admission',
    projectRoot: process.cwd(),
    provider: 'zai-coding',
    model: 'glm-5.2',
    reasoningMode: 'deep',
    permissionMode: 'auto',
    surface: 'code',
    requestPermission: async () => 'allow_once',
  });

  const accepted = session.send('cancel while Runtime acknowledges admission');
  await admissionEntered;
  let cancelSettled = false;
  const cancelResult = session.cancel().then((result) => {
    cancelSettled = true;
    return result;
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(cancelSettled, false);

  releaseAdmission();
  assert.deepEqual(await accepted, {
    accepted: true,
    queued: false,
    runId: 'run_admitted',
  });
  assert.deepEqual(await cancelResult, {
    runId: 'run_admitted',
    sessionId: 'session_cancelled_during_admission',
    accepted: true,
    state: 'confirmed',
    outcome: 'cancelled',
    phase: 'cancelled',
    revision: 1,
  });
  await waitForTest(() => !session.isRunning());
  assert.equal(abortCalls, 1);
  assert.equal(abortedRunId, 'run_admitted');
});

test('a stale exact Stop does not cancel a preparing successor admission', async (t) => {
  const adapter = runtimeHostAdapter as unknown as Record<string, unknown>;
  const patchedMethods = new Map<string, { readonly existed: boolean; readonly value: unknown }>();
  const patchMethod = (name: string, value: unknown): void => {
    patchedMethods.set(name, {
      existed: Object.prototype.hasOwnProperty.call(adapter, name),
      value: adapter[name],
    });
    adapter[name] = value;
  };
  t.after(() => {
    for (const [name, original] of patchedMethods) {
      if (original.existed) adapter[name] = original.value;
      else delete adapter[name];
    }
  });

  let releaseAdmission!: () => void;
  const admissionGate = new Promise<void>((resolve) => {
    releaseAdmission = resolve;
  });
  let markAdmissionEntered!: () => void;
  const admissionEntered = new Promise<void>((resolve) => {
    markAdmissionEntered = resolve;
  });
  let resolveSuccessor!: (value: { runId: string; sessionId: string; phase: 'completed' }) => void;
  const successorResult = new Promise<{
    runId: string;
    sessionId: string;
    phase: 'completed';
  }>((resolve) => {
    resolveSuccessor = resolve;
  });
  const stoppedRunIds: string[] = [];

  patchMethod('initialize', async () => undefined);
  patchMethod('ensureSession', async () => false);
  patchMethod('ensureObserved', async () => undefined);
  patchMethod('activeRunId', () => undefined);
  patchMethod('findActiveRunId', async () => undefined);
  patchMethod('updateSessionSettings', async () => undefined);
  patchMethod('startManagedRun', async () => {
    markAdmissionEntered();
    await admissionGate;
    return { runId: 'run_successor', result: successorResult };
  });
  patchMethod('cancelSessionRuns', async (sessionId: string, runId?: string) => {
    stoppedRunIds.push(runId ?? 'session-fallback');
    return {
      runId: runId ?? 'session-fallback',
      sessionId,
      accepted: false,
      state: 'confirmed',
      outcome: 'completed',
      phase: 'completed',
      revision: 2,
    };
  });

  const sessionId = 'session_stale_exact_stop';
  const session = new RealKodaXSession({
    sessionId,
    projectRoot: process.cwd(),
    provider: 'zai-coding',
    model: 'glm-5.2',
    reasoningMode: 'deep',
    permissionMode: 'auto',
    surface: 'code',
    requestPermission: async () => 'allow_once',
  });

  const accepted = session.send('successor admission');
  await admissionEntered;
  const staleStop = session.cancel('run_previous');
  await new Promise<void>((resolve) => setImmediate(resolve));

  assert.deepEqual(stoppedRunIds, ['run_previous']);
  assert.equal(session.isRunning(), true);

  releaseAdmission();
  assert.deepEqual(await accepted, {
    accepted: true,
    queued: false,
    runId: 'run_successor',
  });
  assert.deepEqual(await staleStop, {
    runId: 'run_previous',
    sessionId,
    accepted: false,
    state: 'confirmed',
    outcome: 'completed',
    phase: 'completed',
    revision: 2,
  });

  resolveSuccessor({ runId: 'run_successor', sessionId, phase: 'completed' });
  await waitForTest(() => !session.isRunning());
});
