import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import type {
  ChannelInput,
  ChannelOutput,
  SpaceCoderConnectionProjectionT,
  SpaceExtensionUiCatalogEntryT,
  Surface,
} from '@kodax-space/space-ipc-schema';
import {
  checkEmptySessionSkillSupport,
  createNoSessionSkillCoordinator,
  evaluateNoSessionSkillPrecheck,
  type NoSessionSkillComposerDraftState,
  type NoSessionSkillLiveEnvironment,
  type NoSessionSkillRuntimeStatus,
  type PreparedSkillDraftPayload,
} from './extensionNoSessionSkill.js';
import type { ResolvedExtensionCommand } from './extensionCommands.js';

const INSTALL_ID = '11111111-1111-4111-8111-111111111111';
const PROJECT_NORTH = '/workspace/north';
const PROJECT_SOUTH = '/workspace/south';

function readyConnection(
  overrides?: Partial<SpaceCoderConnectionProjectionT>,
): SpaceCoderConnectionProjectionT {
  return {
    state: 'ready',
    changedAt: 100,
    stale: false,
    runtimeId: 'rt-1',
    capabilities: [
      { id: 'runtime.session.admission', version: 1, available: true },
      { id: 'runtime.skill.exact', version: 1, available: true },
    ],
    ...overrides,
  };
}

function emptyDraft(
  overrides?: Partial<NoSessionSkillComposerDraftState>,
): NoSessionSkillComposerDraftState {
  return {
    occupied: false,
    hasText: false,
    hasSelection: false,
    hasAttachments: false,
    hasSlashDraft: false,
    hasSkillDraft: false,
    hasPendingReceipt: false,
    draftRevision: 1,
    ...overrides,
  };
}

function financeEntry(
  overrides?: Partial<SpaceExtensionUiCatalogEntryT>,
): SpaceExtensionUiCatalogEntryT {
  return {
    installationId: INSTALL_ID,
    extensionId: 'org.example.finance-v7',
    extensionName: 'Finance Desk',
    extensionVersion: '1.0.0',
    firstInstalledAt: 100,
    installedAt: 100,
    commands: [
      {
        id: 'expense',
        title: 'Query Expenses',
        description: 'Check monthly expenses',
        icon: 'shield-check',
        action: {
          type: 'composer.prepareSkill',
          target: { kind: 'skill', provider: 'org.example.finance', key: 'expense-query' },
          text: 'Check this month expenses',
        },
      },
    ],
    contributes: {
      composerQuickActions: [],
      composerMenus: [],
      commandPalette: [],
      homeSections: [{ id: 'finance-cards', title: 'Finance Tasks', commands: ['expense'] }],
      applicationMenus: [{ id: 'finance-menu', title: 'Finance Actions', commands: ['expense'] }],
    },
    ...overrides,
  };
}

function financeCommand(
  overrides?: Partial<ResolvedExtensionCommand>,
): ResolvedExtensionCommand {
  const entry = financeEntry();
  const cmd = entry.commands[0]!;
  return {
    qualifiedId: `${entry.extensionId}:${cmd.id}`,
    installationId: entry.installationId,
    extensionId: entry.extensionId,
    extensionName: entry.extensionName,
    installedAt: entry.installedAt,
    commandId: cmd.id,
    title: cmd.title,
    description: cmd.description,
    icon: cmd.icon,
    action: cmd.action,
    ...overrides,
  };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createTestHarness(initial?: {
  env?: Partial<NoSessionSkillLiveEnvironment>;
  runtime?: Partial<NoSessionSkillRuntimeStatus>;
}) {
  let env: NoSessionSkillLiveEnvironment = {
    surface: 'code',
    currentSessionId: null,
    currentProjectPath: PROJECT_NORTH,
    newConversationGeneration: 1,
    blurGeneration: 0,
    catalog: { uiCatalog: [financeEntry()], generation: 1, error: null },
    surfacePrefs: null,
    runtime: {
      connection: readyConnection(),
      projects: [
        { path: PROJECT_NORTH, name: 'North' },
        { path: PROJECT_SOUTH, name: 'South' },
      ],
      hasConfiguredProvider: true,
      ...initial?.runtime,
    },
    composerDraft: emptyDraft(),
    windowsPlatform: false,
    currentSessionPermissionMode: undefined,
    ...initial?.env,
  };

  const precheckFailures: string[] = [];
  const createCalls: Array<{ projectRoot: string; surface: Surface }> = [];
  const activatedSessions: Array<{
    sessionId: string;
    projectRoot: string;
    surface: Surface;
    permissionMode: string;
  }> = [];
  const lateCreatedSessions: Array<{
    sessionId: string;
    projectRoot: string;
    surface: Surface;
    permissionMode: string;
  }> = [];
  const prepareCalls: Array<ChannelInput<'space.extensions.prepareSkill'>> = [];
  const discardCalls: Array<ChannelInput<'space.extensions.discardSkill'>> = [];
  const deliveredDrafts: PreparedSkillDraftPayload[] = [];
  const prepareFailures: string[] = [];
  const createFailures: string[] = [];
  const aborts: string[] = [];

  let createHandler: (input: {
    projectRoot: string;
    surface: Surface;
  }) => Promise<{
    ok: true;
    sessionId: string;
    projectRoot: string;
    surface: Surface;
    permissionMode: 'accept-edits' | 'plan' | 'auto' | 'full-access';
  } | { ok: false; message: string }> = async (input) => ({
    ok: true,
    sessionId: `sess-empty-${createCalls.length}`,
    projectRoot: input.projectRoot,
    surface: input.surface,
    permissionMode: 'accept-edits',
  });

  let prepareHandler: (
    input: ChannelInput<'space.extensions.prepareSkill'>,
  ) => Promise<ChannelOutput<'space.extensions.prepareSkill'>> = async (input) => ({
    state: 'ready',
    draftId: `draft-${prepareCalls.length}`,
    unsavedSession: true,
    target: { kind: 'skill', provider: 'org.example.finance', key: 'expense-query' },
    expiresAt: Date.now() + 60_000,
    extensionId: 'org.example.finance-v7',
    extensionName: 'Finance Desk',
    text: 'Check this month expenses',
    ...(input ? {} : {}),
  });

  const coordinator = createNoSessionSkillCoordinator({
    getEnvironment: () => env,
    createEmptySession: async (input) => {
      createCalls.push(input);
      return createHandler(input);
    },
    activateEmptySession: (session) => {
      activatedSessions.push(session);
      env = {
        ...env,
        currentSessionId: session.sessionId,
        currentProjectPath: session.projectRoot,
        currentSessionPermissionMode: session.permissionMode,
      };
    },
    onLateCreatedSession: (session) => {
      lateCreatedSessions.push(session);
    },
    prepareSkill: async (input) => {
      prepareCalls.push(input);
      return prepareHandler(input);
    },
    discardSkill: (input) => {
      discardCalls.push(input);
    },
    deliverPreparedSkill: (payload) => {
      deliveredDrafts.push(payload);
    },
    onPrecheckFailed: (reason) => {
      precheckFailures.push(reason);
    },
    onCreateFailed: (message) => {
      createFailures.push(message);
    },
    onPrepareFailed: (state) => {
      prepareFailures.push(state);
    },
    onAborted: (reason) => {
      aborts.push(reason);
    },
  });

  return {
    coordinator,
    getEnv: () => env,
    setEnv: (patch: Partial<NoSessionSkillLiveEnvironment>) => {
      env = { ...env, ...patch };
    },
    setRuntime: (patch: Partial<NoSessionSkillRuntimeStatus>) => {
      env = { ...env, runtime: { ...env.runtime, ...patch } };
    },
    setCreateHandler: (fn: typeof createHandler) => {
      createHandler = fn;
    },
    setPrepareHandler: (fn: typeof prepareHandler) => {
      prepareHandler = fn;
    },
    precheckFailures,
    createCalls,
    activatedSessions,
    lateCreatedSessions,
    prepareCalls,
    discardCalls,
    deliveredDrafts,
    prepareFailures,
    createFailures,
    aborts,
  };
}

test('precheck rejects unavailable/draining/unsupported Host, zero projects, and occupied composer drafts without opening dialog or creating sessions', () => {
  // 1. Disconnected / stale Host
  assert.deepEqual(
    checkEmptySessionSkillSupport({
      connection: readyConnection({ state: 'disconnected', stale: true }),
      projects: [{ path: PROJECT_NORTH, name: 'North' }],
      hasConfiguredProvider: true,
    }),
    { ok: false, reason: 'host-unavailable' },
  );

  // 2. Host draining
  assert.deepEqual(
    checkEmptySessionSkillSupport({
      connection: readyConnection({
        capabilities: [
          { id: 'runtime.session.admission', version: 1, available: false, reason: 'draining' },
          { id: 'runtime.skill.exact', version: 1, available: false, reason: 'draining' },
        ],
      }),
      projects: [{ path: PROJECT_NORTH, name: 'North' }],
      hasConfiguredProvider: true,
    }),
    { ok: false, reason: 'host-draining' },
  );

  // 3. Empty-session creation unsupported
  assert.deepEqual(
    checkEmptySessionSkillSupport({
      connection: readyConnection({
        capabilities: [
          { id: 'runtime.session.admission', version: 1, available: false },
          { id: 'runtime.skill.exact', version: 1, available: true },
        ],
      }),
      projects: [{ path: PROJECT_NORTH, name: 'North' }],
      hasConfiguredProvider: true,
    }),
    { ok: false, reason: 'empty-session-unsupported' },
  );

  // 4. Exact Skill protocol unsupported
  assert.deepEqual(
    checkEmptySessionSkillSupport({
      connection: readyConnection({
        capabilities: [
          { id: 'runtime.session.admission', version: 1, available: true },
          { id: 'runtime.skill.exact', version: 1, available: false, reason: 'unsupported' },
        ],
      }),
      projects: [{ path: PROJECT_NORTH, name: 'North' }],
      hasConfiguredProvider: true,
    }),
    { ok: false, reason: 'skill-unsupported' },
  );

  // 5. Zero registered projects -> never borrow a recent session
  const noProjHarness = createTestHarness({ runtime: { projects: [] }, env: { currentProjectPath: null } });
  noProjHarness.coordinator.open(financeCommand(), 'homeSections');
  assert.equal(noProjHarness.coordinator.getState().phase, 'idle');
  assert.deepEqual(noProjHarness.precheckFailures, ['no-projects']);
  assert.equal(noProjHarness.createCalls.length, 0);

  // 6. Occupied composer drafts (text, selection, attachments, slash draft, existing skill draft, pending receipt)
  const occupiedCases: Array<Partial<NoSessionSkillComposerDraftState>> = [
    { occupied: true, hasText: true },
    { occupied: true, hasSelection: true },
    { occupied: true, hasAttachments: true },
    { occupied: true, hasSlashDraft: true },
    { occupied: true, hasSkillDraft: true },
    { occupied: true, hasPendingReceipt: true },
  ];
  for (const draftPatch of occupiedCases) {
    const h = createTestHarness({ env: { composerDraft: emptyDraft(draftPatch) } });
    h.coordinator.open(financeCommand(), 'homeSections');
    assert.equal(h.coordinator.getState().phase, 'idle');
    assert.deepEqual(h.precheckFailures, ['composer-occupied']);
    assert.equal(h.createCalls.length, 0);
  }
});

test('preview and cancel creates zero sessions and zero prepareSkill calls', () => {
  const h = createTestHarness();
  h.coordinator.open(financeCommand(), 'homeSections');
  const opened = h.coordinator.getState();
  assert.equal(opened.phase, 'confirming');
  if (opened.phase === 'confirming') {
    assert.equal(opened.selectedProjectRoot, PROJECT_NORTH);
    assert.deepEqual(opened.target, {
      kind: 'skill',
      provider: 'org.example.finance',
      key: 'expense-query',
    });
  }

  h.coordinator.selectProject(PROJECT_SOUTH);
  assert.equal(h.coordinator.getState().phase, 'confirming');
  h.coordinator.cancel();
  assert.equal(h.coordinator.getState().phase, 'idle');
  assert.equal(h.createCalls.length, 0);
  assert.equal(h.prepareCalls.length, 0);
  assert.equal(h.deliveredDrafts.length, 0);
});

test('double-clicking Create & Verify creates at most one empty session and delivers verified Skill draft for selected project', async () => {
  const h = createTestHarness();
  const createGate = createDeferred<{
    ok: true;
    sessionId: string;
    projectRoot: string;
    surface: Surface;
    permissionMode: 'accept-edits';
  }>();
  h.setCreateHandler(() => createGate.promise);

  h.coordinator.open(financeCommand(), 'homeSections');
  h.coordinator.selectProject(PROJECT_SOUTH);

  const first = h.coordinator.confirm();
  const second = h.coordinator.confirm();
  assert.deepEqual(await second, { kind: 'ignored-in-flight' });
  assert.equal(h.createCalls.length, 1);
  assert.deepEqual(h.createCalls[0], { projectRoot: PROJECT_SOUTH, surface: 'code' });

  createGate.resolve({
    ok: true,
    sessionId: 'sess-south-1',
    projectRoot: PROJECT_SOUTH,
    surface: 'code',
    permissionMode: 'accept-edits',
  });
  const outcome = await first;
  assert.deepEqual(outcome, {
    kind: 'prepared',
    sessionId: 'sess-south-1',
    draftId: 'draft-1',
  });
  assert.equal(h.createCalls.length, 1);
  assert.equal(h.activatedSessions.length, 1);
  assert.equal(h.activatedSessions[0]!.sessionId, 'sess-south-1');
  assert.equal(h.prepareCalls.length, 1);
  assert.deepEqual(h.prepareCalls[0], {
    sessionId: 'sess-south-1',
    projectRoot: PROJECT_SOUTH,
    surface: 'code',
    installationId: INSTALL_ID,
    commandId: 'expense',
  });
  assert.equal(h.deliveredDrafts.length, 1);
  assert.equal(h.deliveredDrafts[0]!.draftId, 'draft-1');
  assert.equal(h.coordinator.getState().phase, 'idle');
});

test('fence aborts cleanly when newConversationGeneration, project, surface, composer draft, window blur, catalog, or Host changes mid-create', async () => {
  const mutations: Array<{
    name: string;
    mutate: (h: ReturnType<typeof createTestHarness>) => void;
    expectedReason: string;
  }> = [
    {
      name: 'consecutive NEW_CONVERSATION_EVENT (null -> null)',
      mutate: (h) => h.setEnv({ newConversationGeneration: 2 }),
      expectedReason: 'new-conversation',
    },
    {
      name: 'project switched in sidebar',
      mutate: (h) => h.setEnv({ currentProjectPath: PROJECT_SOUTH }),
      expectedReason: 'project-changed',
    },
    {
      name: 'surface switched',
      mutate: (h) => h.setEnv({ surface: 'partner' }),
      expectedReason: 'surface-changed',
    },
    {
      name: 'user started typing in composer',
      mutate: (h) =>
        h.setEnv({ composerDraft: emptyDraft({ occupied: true, hasText: true, draftRevision: 2 }) }),
      expectedReason: 'composer-changed',
    },
    {
      name: 'window blurred into another target',
      mutate: (h) => h.setEnv({ blurGeneration: 1 }),
      expectedReason: 'window-blurred',
    },
    {
      name: 'extension disabled/replaced mid-create',
      mutate: (h) => h.setEnv({ catalog: { uiCatalog: [], generation: 2, error: null } }),
      expectedReason: 'catalog-changed',
    },
    {
      name: 'Host disconnected or draining mid-create',
      mutate: (h) =>
        h.setRuntime({
          connection: readyConnection({
            capabilities: [
              { id: 'runtime.session.admission', version: 1, available: false, reason: 'draining' },
              { id: 'runtime.skill.exact', version: 1, available: false, reason: 'draining' },
            ],
          }),
        }),
      expectedReason: 'runtime-changed',
    },
  ];

  for (const scenario of mutations) {
    const h = createTestHarness();
    const createGate = createDeferred<{
      ok: true;
      sessionId: string;
      projectRoot: string;
      surface: Surface;
      permissionMode: 'accept-edits';
    }>();
    h.setCreateHandler(() => createGate.promise);

    h.coordinator.open(financeCommand(), 'applicationMenus');
    const pending = h.coordinator.confirm();

    scenario.mutate(h);

    createGate.resolve({
      ok: true,
      sessionId: 'sess-late-1',
      projectRoot: PROJECT_NORTH,
      surface: 'code',
      permissionMode: 'accept-edits',
    });

    const outcome = await pending;
    assert.deepEqual(
      outcome,
      { kind: 'aborted', reason: scenario.expectedReason },
      `scenario failed: ${scenario.name}`,
    );
    assert.equal(h.activatedSessions.length, 0, scenario.name);
    assert.equal(h.prepareCalls.length, 0, scenario.name);
    assert.equal(h.deliveredDrafts.length, 0, scenario.name);
    assert.equal(h.coordinator.getState().phase, 'idle', scenario.name);
  }
});

test('fence discards late prepareSkill response and preserves user draft on mid-verify mutations', async () => {
  const mutations: Array<{
    name: string;
    mutate: (h: ReturnType<typeof createTestHarness>) => void;
    expectedReason: string;
  }> = [
    {
      name: 'NEW_CONVERSATION_EVENT mid-verify',
      mutate: (h) => h.setEnv({ newConversationGeneration: 2, currentSessionId: null }),
      expectedReason: 'new-conversation',
    },
    {
      name: 'user typed in composer mid-verify',
      mutate: (h) =>
        h.setEnv({ composerDraft: emptyDraft({ occupied: true, hasText: true, draftRevision: 2 }) }),
      expectedReason: 'composer-changed',
    },
    {
      name: 'extension revoked mid-verify',
      mutate: (h) => h.setEnv({ catalog: { uiCatalog: [], generation: 2, error: null } }),
      expectedReason: 'catalog-changed',
    },
    {
      name: 'permission changed mid-verify',
      mutate: (h) => h.setEnv({ currentSessionPermissionMode: 'plan' }),
      expectedReason: 'permission-changed',
    },
    {
      name: 'user switched to another session mid-verify',
      mutate: (h) => h.setEnv({ currentSessionId: 'sess-other' }),
      expectedReason: 'session-changed',
    },
  ];

  for (const scenario of mutations) {
    const h = createTestHarness();
    const prepareStarted = createDeferred<void>();
    const prepareGate = createDeferred<ChannelOutput<'space.extensions.prepareSkill'>>();
    h.setPrepareHandler(() => {
      prepareStarted.resolve();
      return prepareGate.promise;
    });

    h.coordinator.open(financeCommand(), 'homeSections');
    const pending = h.coordinator.confirm();
    await prepareStarted.promise;
    assert.equal(h.coordinator.getState().phase, 'verifying', scenario.name);

    scenario.mutate(h);

    prepareGate.resolve({
      state: 'ready',
      draftId: 'draft-late-99',
      unsavedSession: true,
      target: { kind: 'skill', provider: 'org.example.finance', key: 'expense-query' },
      expiresAt: Date.now() + 60_000,
      extensionId: 'org.example.finance-v7',
      extensionName: 'Finance Desk',
      text: 'Late text',
    });

    const outcome = await pending;
    assert.deepEqual(
      outcome,
      { kind: 'aborted', reason: scenario.expectedReason },
      `scenario failed: ${scenario.name}`,
    );
    assert.equal(h.deliveredDrafts.length, 0, scenario.name);
    assert.equal(h.discardCalls.length, 1, scenario.name);
    assert.equal(h.discardCalls[0]!.draftId, 'draft-late-99', scenario.name);
    assert.equal(h.coordinator.getState().phase, 'idle', scenario.name);
  }
});

test('non-ready prepareSkill failure reports exact F156 reason without falling back to plain text', async () => {
  for (const failureState of [
    'missing',
    'unverified',
    'blocked',
    'unsupported',
    'ambiguous',
    'unavailable',
  ] as const) {
    const h = createTestHarness();
    h.setPrepareHandler(async () => ({ state: failureState }));
    h.coordinator.open(financeCommand(), 'homeSections');
    const outcome = await h.coordinator.confirm();
    assert.deepEqual(outcome, { kind: 'prepare-failed', state: failureState });
    assert.deepEqual(h.prepareFailures, [failureState]);
    assert.equal(h.deliveredDrafts.length, 0);
    assert.equal(h.coordinator.getState().phase, 'idle');
  }
});

test('evaluateNoSessionSkillPrecheck selects current project when registered and falls back to first registered project otherwise', () => {
  const baseEnv: NoSessionSkillLiveEnvironment = {
    surface: 'code',
    currentSessionId: null,
    currentProjectPath: PROJECT_SOUTH,
    newConversationGeneration: 1,
    blurGeneration: 0,
    catalog: { uiCatalog: [financeEntry()], generation: 1, error: null },
    surfacePrefs: null,
    runtime: {
      connection: readyConnection(),
      projects: [
        { path: PROJECT_NORTH, name: 'North' },
        { path: PROJECT_SOUTH, name: 'South' },
      ],
      hasConfiguredProvider: true,
    },
    composerDraft: emptyDraft(),
    windowsPlatform: false,
  };

  const matched = evaluateNoSessionSkillPrecheck({
    env: baseEnv,
    command: financeCommand(),
    placement: 'homeSections',
  });
  assert.equal(matched.ok, true);
  if (matched.ok) assert.equal(matched.defaultProjectRoot, PROJECT_SOUTH);

  const unregistered = evaluateNoSessionSkillPrecheck({
    env: { ...baseEnv, currentProjectPath: '/unregistered/folder' },
    command: financeCommand(),
    placement: 'homeSections',
  });
  assert.equal(unregistered.ok, true);
  if (unregistered.ok) assert.equal(unregistered.defaultProjectRoot, PROJECT_NORTH);
});

test('coordinator handles create/prepare errors, expired ready drafts, cancel mid-flight, invalidateIfStale, no-provider, and minimalMode/hidden placements', async () => {
  // 1. no-provider and minimalMode/hidden placements
  assert.deepEqual(
    checkEmptySessionSkillSupport({
      connection: readyConnection(),
      projects: [{ path: PROJECT_NORTH, name: 'North' }],
      hasConfiguredProvider: false,
    }),
    { ok: false, reason: 'no-provider' },
  );

  const hiddenHarness = createTestHarness({
    env: {
      surfacePrefs: {
        surface: 'code',
        revision: 1,
        selectedHomeLayout: null,
        minimalMode: true,
        hiddenEntries: [],
        sectionOrder: { homeSections: [], applicationMenus: [] },
        itemOrder: { homeSections: [], applicationMenus: [] },
      },
    },
  });
  assert.equal(hiddenHarness.coordinator.open(financeCommand(), 'homeSections'), false);
  assert.deepEqual(hiddenHarness.precheckFailures, ['command-unavailable']);

  // 2. createEmptySession returning ok:false and throwing
  const failCreate = createTestHarness();
  failCreate.setCreateHandler(async () => ({ ok: false, message: 'disk full' }));
  failCreate.coordinator.open(financeCommand(), 'homeSections');
  assert.deepEqual(await failCreate.coordinator.confirm(), {
    kind: 'create-failed',
    message: 'disk full',
  });
  assert.deepEqual(failCreate.createFailures, ['disk full']);

  const throwCreate = createTestHarness();
  throwCreate.setCreateHandler(async () => {
    throw new Error('ipc crashed');
  });
  throwCreate.coordinator.open(financeCommand(), 'homeSections');
  assert.deepEqual(await throwCreate.coordinator.confirm(), {
    kind: 'create-failed',
    message: 'ipc crashed',
  });

  // 3. prepareSkill throwing and expired expiresAt
  const throwPrepare = createTestHarness();
  throwPrepare.setPrepareHandler(async () => {
    throw new Error('host timeout');
  });
  throwPrepare.coordinator.open(financeCommand(), 'homeSections');
  assert.deepEqual(await throwPrepare.coordinator.confirm(), {
    kind: 'prepare-failed',
    state: 'unavailable',
  });

  const expiredPrepare = createTestHarness();
  expiredPrepare.setPrepareHandler(async () => ({
    state: 'ready',
    draftId: 'draft-expired',
    unsavedSession: true,
    target: { kind: 'skill', provider: 'org.example.finance', key: 'expense-query' },
    expiresAt: Date.now() - 1_000,
    extensionId: 'org.example.finance-v7',
    extensionName: 'Finance Desk',
    text: 'Expired',
  }));
  expiredPrepare.coordinator.open(financeCommand(), 'homeSections');
  assert.deepEqual(await expiredPrepare.coordinator.confirm(), {
    kind: 'prepare-failed',
    state: 'unavailable',
  });
  assert.equal(expiredPrepare.discardCalls.length, 1);

  // 4. cancel() mid-create and mid-verify + invalidateIfStale() during confirming
  const staleConfirm = createTestHarness();
  staleConfirm.coordinator.open(financeCommand(), 'homeSections');
  staleConfirm.setEnv({ currentSessionId: 'sess-other' });
  staleConfirm.coordinator.invalidateIfStale();
  assert.equal(staleConfirm.coordinator.getState().phase, 'idle');

  const cancelMidVerify = createTestHarness();
  const prepareStarted = createDeferred<void>();
  const prepareGate = createDeferred<ChannelOutput<'space.extensions.prepareSkill'>>();
  cancelMidVerify.setPrepareHandler(() => {
    prepareStarted.resolve();
    return prepareGate.promise;
  });
  cancelMidVerify.coordinator.open(financeCommand(), 'homeSections');
  const pending = cancelMidVerify.coordinator.confirm();
  await prepareStarted.promise;
  cancelMidVerify.coordinator.cancel();
  assert.equal(cancelMidVerify.coordinator.getState().phase, 'idle');
  prepareGate.resolve({
    state: 'ready',
    draftId: 'draft-cancelled-late',
    unsavedSession: true,
    target: { kind: 'skill', provider: 'org.example.finance', key: 'expense-query' },
    expiresAt: Date.now() + 60_000,
    extensionId: 'org.example.finance-v7',
    extensionName: 'Finance Desk',
    text: 'Cancelled late',
  });
  assert.deepEqual(await pending, { kind: 'aborted', reason: 'cancelled' });
  assert.equal(cancelMidVerify.discardCalls.length, 1);
  assert.equal(cancelMidVerify.discardCalls[0]!.draftId, 'draft-cancelled-late');
});

test('confirming dialog closes and aborts stale confirm on NEW_CONVERSATION_EVENT or workspace project switch, while allowing dropdown project selection', async () => {
  // 1. NEW_CONVERSATION_EVENT while confirming -> invalidateIfStale closes immediately
  const hNewConvInvalidate = createTestHarness();
  assert.equal(hNewConvInvalidate.coordinator.open(financeCommand(), 'homeSections'), true);
  hNewConvInvalidate.setEnv({ newConversationGeneration: 2 });
  hNewConvInvalidate.coordinator.invalidateIfStale();
  assert.equal(hNewConvInvalidate.coordinator.getState().phase, 'idle');

  // 2. NEW_CONVERSATION_EVENT racing with confirm() before invalidateIfStale -> aborts with 0 creates
  const hNewConvRace = createTestHarness();
  assert.equal(hNewConvRace.coordinator.open(financeCommand(), 'homeSections'), true);
  hNewConvRace.setEnv({ newConversationGeneration: 2 });
  assert.deepEqual(await hNewConvRace.coordinator.confirm(), {
    kind: 'aborted',
    reason: 'new-conversation',
  });
  assert.equal(hNewConvRace.createCalls.length, 0);
  assert.equal(hNewConvRace.coordinator.getState().phase, 'idle');

  // 3. Sidebar switches currentProjectPath from North to South while confirming -> invalidateIfStale closes immediately
  const hProjInvalidate = createTestHarness();
  assert.equal(hProjInvalidate.coordinator.open(financeCommand(), 'homeSections'), true);
  hProjInvalidate.setEnv({ currentProjectPath: PROJECT_SOUTH });
  hProjInvalidate.coordinator.invalidateIfStale();
  assert.equal(hProjInvalidate.coordinator.getState().phase, 'idle');

  // 4. Sidebar switches currentProjectPath racing with confirm() -> aborts with project-changed and 0 creates
  const hProjRace = createTestHarness();
  assert.equal(hProjRace.coordinator.open(financeCommand(), 'homeSections'), true);
  hProjRace.setEnv({ currentProjectPath: PROJECT_SOUTH });
  assert.deepEqual(await hProjRace.coordinator.confirm(), {
    kind: 'aborted',
    reason: 'project-changed',
  });
  assert.equal(hProjRace.createCalls.length, 0);
  assert.equal(hProjRace.coordinator.getState().phase, 'idle');

  // 5. User intentionally picks South in dialog dropdown while currentProjectPath remains North -> succeeds in South
  const hDropdown = createTestHarness();
  assert.equal(hDropdown.coordinator.open(financeCommand(), 'homeSections'), true);
  hDropdown.coordinator.selectProject(PROJECT_SOUTH);
  hDropdown.coordinator.invalidateIfStale();
  assert.equal(hDropdown.coordinator.getState().phase, 'confirming');
  const outcome = await hDropdown.coordinator.confirm();
  assert.equal(outcome.kind, 'prepared');
  assert.equal(hDropdown.createCalls.length, 1);
  assert.deepEqual(hDropdown.createCalls[0], { projectRoot: PROJECT_SOUTH, surface: 'code' });
});

test('single-flight guard blocks parallel session.create after cancel and reconciles late-created sessions without activating or preparing', async () => {
  const h = createTestHarness();
  const createGate = createDeferred<{
    ok: true;
    sessionId: string;
    projectRoot: string;
    surface: Surface;
    permissionMode: 'accept-edits';
  }>();
  h.setCreateHandler(() => createGate.promise);

  assert.equal(h.coordinator.open(financeCommand(), 'homeSections'), true);
  const firstConfirm = h.coordinator.confirm();
  assert.equal(h.coordinator.getState().phase, 'creating');
  assert.equal(h.createCalls.length, 1);

  // Cancel closes the modal immediately so the user is never trapped
  h.coordinator.cancel();
  assert.equal(h.coordinator.getState().phase, 'idle');

  // Reopen & confirm while the cancelled create RPC is still pending -> blocked cleanly
  assert.equal(h.coordinator.open(financeCommand(), 'homeSections'), false);
  assert.deepEqual(h.precheckFailures, ['create-in-flight']);
  assert.equal(h.coordinator.getState().phase, 'idle');
  assert.deepEqual(await h.coordinator.confirm(), { kind: 'ignored-in-flight' });
  assert.equal(h.createCalls.length, 1);

  // Late create RPC settles -> onLateCreatedSession reconciles stub, zero activation/prepare
  createGate.resolve({
    ok: true,
    sessionId: 'sess-late-cancelled',
    projectRoot: PROJECT_NORTH,
    surface: 'code',
    permissionMode: 'accept-edits',
  });
  assert.deepEqual(await firstConfirm, { kind: 'aborted', reason: 'cancelled' });
  assert.equal(h.lateCreatedSessions.length, 1);
  assert.equal(h.lateCreatedSessions[0]!.sessionId, 'sess-late-cancelled');
  assert.equal(h.activatedSessions.length, 0);
  assert.equal(h.prepareCalls.length, 0);
  assert.equal(h.deliveredDrafts.length, 0);

  // Once settled, a subsequent open & confirm works normally
  h.setCreateHandler(async (input) => ({
    ok: true,
    sessionId: 'sess-fresh-2',
    projectRoot: input.projectRoot,
    surface: input.surface,
    permissionMode: 'accept-edits',
  }));
  assert.equal(h.coordinator.open(financeCommand(), 'homeSections'), true);
  const secondOutcome = await h.coordinator.confirm();
  assert.equal(secondOutcome.kind, 'prepared');
  assert.equal(h.createCalls.length, 2);
  assert.equal(h.activatedSessions.length, 1);
  assert.equal(h.activatedSessions[0]!.sessionId, 'sess-fresh-2');

  // Also verify after-create fence abort reconciles the late-created session cleanly
  const hFence = createTestHarness();
  const fenceGate = createDeferred<{
    ok: true;
    sessionId: string;
    projectRoot: string;
    surface: Surface;
    permissionMode: 'accept-edits';
  }>();
  hFence.setCreateHandler(() => fenceGate.promise);
  assert.equal(hFence.coordinator.open(financeCommand(), 'homeSections'), true);
  const fencePending = hFence.coordinator.confirm();
  hFence.setEnv({ newConversationGeneration: 2 });
  fenceGate.resolve({
    ok: true,
    sessionId: 'sess-late-fenced',
    projectRoot: PROJECT_NORTH,
    surface: 'code',
    permissionMode: 'accept-edits',
  });
  assert.deepEqual(await fencePending, { kind: 'aborted', reason: 'new-conversation' });
  assert.equal(hFence.lateCreatedSessions.length, 1);
  assert.equal(hFence.lateCreatedSessions[0]!.sessionId, 'sess-late-fenced');
  assert.equal(hFence.activatedSessions.length, 0);
  assert.equal(hFence.prepareCalls.length, 0);
});

const browserPath = [
  chromium.executablePath(),
  ...(process.platform === 'darwin'
    ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
    : []),
].find(existsSync);
const darwinCi = process.platform === 'darwin' && Boolean(process.env.CI);

const browserNoSessionFixtureSource = `
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nProvider } from '../../i18n/I18nProvider.tsx';
import { useAppStore } from '../../store/appStore.ts';
import { useSurfaceStore } from '../../store/surface.ts';
import { useToastStore } from '../../store/toastStore.ts';
import { startNewConversation } from '../../store/newConversation.ts';
import { BottomBar } from '../../shell/BottomBar.tsx';
import { SpaceExtensionsProvider, useSpaceExtensions } from './SpaceExtensionsProvider.tsx';
import { ExtensionHomeSections } from './ExtensionHomeSections.tsx';
import { ExtensionTitlebarMenu } from './ExtensionTitlebarMenu.tsx';
import { useExtensionMenuBridge } from './useExtensionMenuBridge.ts';
import { useSkillStatus } from './SkillStatusProvider.tsx';

const financeExt = {
  installationId: '11111111-1111-4111-8111-111111111111',
  id: 'org.example.finance-v7',
  name: 'Finance Desk',
  description: 'No-session Skill fixture',
  version: '1.0.0',
  enabled: true,
  status: 'active',
  source: 'user',
  firstInstalledAt: 100,
  installedAt: 100,
  hasView: false,
  commandCount: 1,
  expertCount: 0,
  connectorCount: 0,
};

const financeCatalog = {
  installationId: financeExt.installationId,
  extensionId: financeExt.id,
  extensionName: financeExt.name,
  extensionVersion: financeExt.version,
  firstInstalledAt: 100,
  installedAt: 100,
  commands: [
    {
      id: 'expense-skill',
      title: 'Query Expenses',
      description: 'Verify expense Skill',
      icon: 'shield-check',
      action: {
        type: 'composer.prepareSkill',
        target: { kind: 'skill', provider: 'org.example.finance', key: 'expense-query' },
        text: 'Check monthly expenses',
      },
    },
  ],
  contributes: {
    composerQuickActions: [],
    composerMenus: [],
    commandPalette: [],
    homeSections: [
      { id: 'finance-cards', title: 'Finance Tasks', commands: ['expense-skill'] },
    ],
    applicationMenus: [
      { id: 'finance-menu', title: 'Finance Actions', commands: ['expense-skill'] },
    ],
  },
};

const createCalls = [];
const prepareCalls = [];
const discardCalls = [];
const sendCalls = [];
let createDelayMs = 40;
let pendingPrepareResolver = null;
let holdNextPrepare = false;

window.__noSessionTest = {
  createCalls,
  prepareCalls,
  discardCalls,
  sendCalls,
  getToasts: () => useToastStore.getState().toasts.map((item) => item.message),
  clearToasts: () => useToastStore.setState({ toasts: [] }),
  startNew: () => startNewConversation(),
  holdPrepare: () => { holdNextPrepare = true; },
  releasePrepare: () => {
    if (pendingPrepareResolver) {
      const fn = pendingPrepareResolver;
      pendingPrepareResolver = null;
      fn();
    }
  },
  isPrepareHeld: () => pendingPrepareResolver !== null,
  setDraining: () => {
    useAppStore.setState({
      runtimeConnection: {
        state: 'ready',
        changedAt: Date.now(),
        stale: false,
        runtimeId: 'rt-1',
        capabilities: [
          { id: 'runtime.session.admission', version: 1, available: false, reason: 'draining' },
          { id: 'runtime.skill.exact', version: 1, available: false, reason: 'draining' },
        ],
      },
    });
  },
  setZeroProjectsReady: () => {
    useAppStore.setState({
      projects: [],
      currentProjectPath: null,
      runtimeConnection: {
        state: 'ready',
        changedAt: Date.now(),
        stale: false,
        runtimeId: 'rt-1',
        capabilities: [
          { id: 'runtime.session.admission', version: 1, available: true },
          { id: 'runtime.skill.exact', version: 1, available: true },
        ],
      },
    });
  },
  getCurrentScope: () => ({
    sessionId: useAppStore.getState().currentSessionId,
    projectRoot: useAppStore.getState().currentProjectPath,
  }),
};

window.kodaxSpace = {
  platform: 'win32',
  on: () => () => {},
  invoke: async (channel, input) => {
    if (channel === 'space.extensions.list') return { ok: true, data: { extensions: [financeExt] } };
    if (channel === 'space.extensions.uiCatalog') return { ok: true, data: { entries: [financeCatalog] } };
    if (channel === 'extension.menuContext.update') return { ok: true, data: { accepted: true, menuRevision: 1 } };
    if (channel === 'session.create') {
      createCalls.push(input);
      if (createDelayMs > 0) await new Promise((r) => setTimeout(r, createDelayMs));
      return {
        ok: true,
        data: {
          sessionId: 'sess-created-' + createCalls.length,
          createdAt: Date.now(),
          reasoningMode: 'auto',
          permissionMode: 'accept-edits',
          agentMode: 'ama',
        },
      };
    }
    if (channel === 'space.extensions.skillStatus') {
      return {
        ok: true,
        data: {
          bindings: [
            {
              installationId: financeExt.installationId,
              commandId: 'expense-skill',
              status: {
                state: 'ready',
                target: { kind: 'skill', provider: 'org.example.finance', key: 'expense-query' },
                expiresAt: Date.now() + 60_000,
              },
            },
          ],
        },
      };
    }
    if (channel === 'space.extensions.prepareSkill') {
      prepareCalls.push(input);
      const buildReady = () => ({
        ok: true,
        data: {
          state: 'ready',
          draftId: 'draft-created-' + prepareCalls.length,
          unsavedSession: true,
          target: { kind: 'skill', provider: 'org.example.finance', key: 'expense-query' },
          expiresAt: Date.now() + 60_000,
          extensionId: financeExt.id,
          extensionName: financeExt.name,
          text: 'Check monthly expenses',
        },
      });
      if (holdNextPrepare) {
        holdNextPrepare = false;
        return await new Promise((resolve) => {
          pendingPrepareResolver = () => resolve(buildReady());
        });
      }
      return buildReady();
    }
    if (channel === 'space.extensions.discardSkill') {
      discardCalls.push(input);
      return { ok: true, data: { discarded: true } };
    }
    if (channel === 'space.extensions.sendSkill') {
      sendCalls.push(input);
      return { ok: true, data: { state: 'accepted', runId: 'run-created-1' } };
    }
    if (channel === 'session.list') return { ok: true, data: { sessions: [] } };
    if (channel === 'session.listRunning') return { ok: true, data: { peers: [] } };
    if (channel === 'slash.discover') return { ok: true, data: { commands: [] } };
    if (channel === 'project.fileSearch') return { ok: true, data: { paths: [] } };
    if (channel === 'partner.components.list') return { ok: true, data: { components: [] } };
    return { ok: false, error: { code: 'ERR_TEST_UNAVAILABLE', message: 'unused' } };
  },
};

useSurfaceStore.getState().setSurface('code');
useAppStore.setState({
  projects: [
    { path: '/workspace/north', name: 'North', lastUsedAt: 2 },
    { path: '/workspace/south', name: 'South', lastUsedAt: 1 },
  ],
  currentProjectPath: '/workspace/north',
  currentSessionId: null,
  providers: [{ id: 'anthropic', name: 'Anthropic', configured: true, defaultModel: 'claude-sonnet', models: ['claude-sonnet'] }],
  defaultProviderId: 'anthropic',
  runtimeConnection: {
    state: 'ready',
    changedAt: 100,
    stale: false,
    runtimeId: 'rt-1',
    capabilities: [
      { id: 'runtime.session.admission', version: 1, available: true },
      { id: 'runtime.skill.exact', version: 1, available: true },
    ],
  },
});

function Harness() {
  const { catalog, snapshot } = useSpaceExtensions();
  const { noSessionDialogOpen } = useSkillStatus();
  const sessionId = useAppStore((s) => s.currentSessionId);
  const projectRoot = useAppStore((s) => s.currentProjectPath);
  const [menuOpen, setMenuOpen] = useState(false);

  const { eligible, dispatchTitlebarCommand } = useExtensionMenuBridge({
    catalog,
    surface: 'code',
    sessionId,
    projectRoot,
    eligibility: {
      settingsOpen: false,
      automationsOpen: false,
      visibleExtensionOpen: false,
      connectorDialogOpen: false,
      wikiPopoutOpen: false,
      rightSidebarWorkspaceMode: false,
      commandPaletteOpen: false,
      helpOverlayOpen: false,
      permissionModalOpen: false,
      confirmDialogOpen: false,
      proposalDialogOpen: false,
      noSessionSkillDialogOpen: noSessionDialogOpen,
    },
  });

  return (
    <div style={{ width: '760px' }}>
      <div data-testid="menu-eligible-flag">{String(eligible)}</div>
      <ExtensionTitlebarMenu
        isMac={false}
        uiCatalog={snapshot.uiCatalog}
        surface="code"
        eligible={eligible}
        open={menuOpen}
        onOpenChange={setMenuOpen}
        onSelectCommand={dispatchTitlebarCommand}
      />
      <BottomBar />
      {sessionId === null && <ExtensionHomeSections surface="code" />}
    </div>
  );
}

createRoot(document.getElementById('root')).render(
  <I18nProvider>
    <SpaceExtensionsProvider>
      <Harness />
    </SpaceExtensionsProvider>
  </I18nProvider>,
);
`;

test(
  'browser: Create & Verify dialog handles Cancel/Escape, modal menu block, occupied draft guard, double-click single-flight create, verified 2nd-step send, mid-verify NEW_CONVERSATION_EVENT race, and draining/no-project guidance',
  { skip: !browserPath || darwinCi },
  async (t) => {
    const bundled = await build({
      stdin: {
        contents: browserNoSessionFixtureSource,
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
        'import.meta.glob': '__testAssetGlob',
        'import.meta.env': '{}',
        'import.meta.url': '"about:blank"',
      },
      banner: { js: 'const __testAssetGlob = () => ({});' },
      loader: { '.png': 'dataurl', '.svg': 'dataurl', '.css': 'empty' },
      plugins: [
        {
          name: 'vite-asset-environment',
          setup(builder) {
            builder.onResolve({ filter: /\?(?:url|inline|worker)$/ }, (args) => ({
              path: args.path,
              namespace: 'test-asset',
            }));
            builder.onLoad({ filter: /.*/, namespace: 'test-asset' }, (args) => ({
              contents: args.path.endsWith('?worker')
                ? 'export default class TestWorker {}'
                : 'export default "";',
              loader: 'js',
            }));
          },
        },
      ],
    });

    const browser = await chromium.launch({ executablePath: browserPath, headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1000, height: 800 }, locale: 'en-US' });
    page.setDefaultTimeout(5000);
    try {
      await page.route('**/*', (route) =>
        route.fulfill({ body: '<div id="root"></div>', contentType: 'text/html' }),
      );
      await page.goto('https://no-session-skill.test/');
      await page.evaluate(() => localStorage.setItem('kodax-space.languageMode', 'en-US'));
      await page.addScriptTag({ content: bundled.outputFiles[0]!.text });

      const skillCard = page.getByTestId(
        'extension-home-card-org.example.finance-v7:finance-cards-expense-skill',
      );
      await skillCard.waitFor();
      assert.equal(await skillCard.getAttribute('data-skill-state'), 'needs-context');
      assert.equal(await skillCard.getAttribute('data-skill-create-available'), 'true');
      assert.equal(await page.getByTestId('menu-eligible-flag').textContent(), 'true');

      // 1. Click home card -> Create & Verify dialog opens, shows declared/unverified source, blocks menus -> Escape cancels with 0 creates
      await skillCard.click();
      const dialog = page.getByTestId('extension-create-skill-session-dialog');
      await dialog.waitFor();
      assert.match(
        (await page.getByTestId('no-session-skill-declared-source').textContent()) ?? '',
        /Finance Desk.*org\.example\.finance-v7.*self-declared/,
      );
      assert.match(
        (await page.getByTestId('no-session-skill-declared-target').textContent()) ?? '',
        /Declared target \(unverified\): org\.example\.finance \/ expense-query/,
      );
      assert.equal(await page.getByTestId('menu-eligible-flag').textContent(), 'false');

      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      assert.equal(await page.getByTestId('menu-eligible-flag').textContent(), 'true');

      // 2. Open via titlebar Application Menu when sessionId === null -> change project -> Cancel -> 0 creates
      await page.getByTestId('titlebar-extensions-menu-trigger').click();
      const menuCmd = page.getByTestId('titlebar-extension-cmd-org.example.finance-v7-expense-skill');
      await menuCmd.waitFor();
      assert.equal(await menuCmd.getAttribute('data-skill-create-available'), 'true');
      await menuCmd.click();
      await dialog.waitFor();
      await page.getByTestId('no-session-skill-project-select').selectOption('/workspace/south');
      await page.getByTestId('no-session-skill-cancel').click();
      await dialog.waitFor({ state: 'hidden' });

      const afterCancels = await page.evaluate(() => {
        const api = (window as unknown as {
          __noSessionTest: { createCalls: unknown[]; prepareCalls: unknown[]; sendCalls: unknown[] };
        }).__noSessionTest;
        return {
          creates: api.createCalls.length,
          prepares: api.prepareCalls.length,
          sends: api.sendCalls.length,
        };
      });
      assert.deepEqual(afterCancels, { creates: 0, prepares: 0, sends: 0 });

      // 3. Occupied composer draft (Slash draft) is preserved untouched and blocks dialog
      const composer = page.getByTestId('composer-input');
      await composer.click();
      await page.keyboard.type('/review');
      await skillCard.click();
      assert.equal(await dialog.count(), 0);
      assert.equal((await composer.innerText()).trim(), '/review');
      // Clear composer text
      await composer.click();
      await page.keyboard.press('Control+A');
      await page.keyboard.press('Backspace');

      // 4. Double-click "Create & Verify" -> creates AT MOST 1 empty session in South -> opens SkillDraftEditor -> 2nd confirmation sends!
      await skillCard.click();
      await dialog.waitFor();
      await page.getByTestId('no-session-skill-project-select').selectOption('/workspace/south');
      await page.getByTestId('no-session-skill-confirm').dblclick();

      const argsBox = page.getByRole('textbox', { name: 'Skill parameters' });
      await argsBox.waitFor();
      assert.match(
        (await page.getByRole('status').textContent()) ?? '',
        /Verified Skill · org\.example\.finance \/ expense-query/,
      );
      const beforeSecondConfirm = await page.evaluate(() => {
        const api = (window as unknown as {
          __noSessionTest: {
            createCalls: Array<{ projectRoot: string }>;
            prepareCalls: Array<{ sessionId: string; projectRoot: string }>;
            sendCalls: unknown[];
            getCurrentScope: () => { sessionId: string | null; projectRoot: string | null };
          };
        }).__noSessionTest;
        return {
          createCalls: [...api.createCalls],
          prepareCalls: [...api.prepareCalls],
          sendCount: api.sendCalls.length,
          scope: api.getCurrentScope(),
        };
      });
      assert.equal(beforeSecondConfirm.createCalls.length, 1);
      assert.equal(beforeSecondConfirm.createCalls[0]!.projectRoot, '/workspace/south');
      assert.equal(beforeSecondConfirm.prepareCalls.length, 1);
      assert.equal(beforeSecondConfirm.prepareCalls[0]!.sessionId, 'sess-created-1');
      assert.equal(beforeSecondConfirm.sendCount, 0);
      assert.deepEqual(beforeSecondConfirm.scope, {
        sessionId: 'sess-created-1',
        projectRoot: '/workspace/south',
      });

      await argsBox.fill('Q4 reimbursement check');
      await page.getByRole('button', { name: 'Send to Skill' }).click();
      await argsBox.waitFor({ state: 'hidden' });
      const sent = await page.evaluate(() => {
        const api = (window as unknown as {
          __noSessionTest: { sendCalls: Array<{ sessionId: string; text: string }> };
        }).__noSessionTest;
        return [...api.sendCalls];
      });
      assert.equal(sent.length, 1);
      assert.equal(sent[0]!.sessionId, 'sess-created-1');
      assert.equal(sent[0]!.text, 'Q4 reimbursement check');

      // 5. Mid-verify NEW_CONVERSATION_EVENT + user typing -> late prepareSkill discarded & draft untouched!
      await page.evaluate(() => {
        const api = (window as unknown as {
          __noSessionTest: { startNew: () => void; holdPrepare: () => void };
        }).__noSessionTest;
        api.startNew();
        api.holdPrepare();
      });
      await skillCard.waitFor();
      await skillCard.click();
      await dialog.waitFor();
      await page.getByTestId('no-session-skill-confirm').click();
      await page.waitForFunction(() =>
        (window as unknown as { __noSessionTest: { isPrepareHeld: () => boolean } }).__noSessionTest.isPrepareHeld(),
      );

      // Trigger new conversation and type draft while prepareSkill is still in flight
      await page.evaluate(() =>
        (window as unknown as { __noSessionTest: { startNew: () => void } }).__noSessionTest.startNew(),
      );
      await dialog.waitFor({ state: 'hidden' });
      await composer.click();
      await page.keyboard.type('Keep my fresh draft');

      await page.evaluate(() =>
        (window as unknown as { __noSessionTest: { releasePrepare: () => void } }).__noSessionTest.releasePrepare(),
      );
      await page.waitForTimeout(50);

      assert.equal(await argsBox.count(), 0);
      assert.equal((await composer.innerText()).trim(), 'Keep my fresh draft');
      const discardedIds = await page.evaluate(
        () =>
          (window as unknown as { __noSessionTest: { discardCalls: Array<{ draftId: string }> } })
            .__noSessionTest.discardCalls.map((c) => c.draftId),
      );
      assert.ok(discardedIds.includes('draft-created-2'));

      // Clear draft then verify Host draining & zero-project guidance (0 creates, never borrow recent session)
      await composer.click();
      await page.keyboard.press('Control+A');
      await page.keyboard.press('Backspace');

      await page.evaluate(() => {
        const api = (window as unknown as {
          __noSessionTest: { clearToasts: () => void; setDraining: () => void };
        }).__noSessionTest;
        api.clearToasts();
        api.setDraining();
      });
      await skillCard.click();
      assert.equal(await dialog.count(), 0);
      const drainToasts = await page.evaluate(() =>
        (window as unknown as { __noSessionTest: { getToasts: () => string[] } }).__noSessionTest.getToasts(),
      );
      assert.ok(drainToasts.some((msg) => /draining/i.test(msg)));

      await page.evaluate(() => {
        const api = (window as unknown as {
          __noSessionTest: { clearToasts: () => void; setZeroProjectsReady: () => void };
        }).__noSessionTest;
        api.clearToasts();
        api.setZeroProjectsReady();
      });
      await skillCard.click();
      assert.equal(await dialog.count(), 0);
      const noProjectCheck = await page.evaluate(() => {
        const api = (window as unknown as {
          __noSessionTest: {
            getToasts: () => string[];
            createCalls: unknown[];
            getCurrentScope: () => { sessionId: string | null };
          };
        }).__noSessionTest;
        return {
          toasts: api.getToasts(),
          creates: api.createCalls.length,
          sessionId: api.getCurrentScope().sessionId,
        };
      });
      assert.ok(noProjectCheck.toasts.some((msg) => /Open a project or select a session/i.test(msg)));
      assert.equal(noProjectCheck.creates, 2); // Only the 2 confirmed flows above
      assert.equal(noProjectCheck.sessionId, null);
    } finally {
      await page.close();
    }
  },
);

const browserPartnerNoSessionFixtureSource = `
import React, { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nProvider } from '../../i18n/I18nProvider.tsx';
import { useAppStore } from '../../store/appStore.ts';
import { useSurfaceStore } from '../../store/surface.ts';
import { useToastStore } from '../../store/toastStore.ts';
import { startNewConversation } from '../../store/newConversation.ts';
import { registerPartnerSessionDraftBridge } from '../../shell/inputBridge.ts';
import { BottomBar } from '../../shell/BottomBar.tsx';
import { SpaceExtensionsProvider } from './SpaceExtensionsProvider.tsx';
import { PartnerExpertProvider, usePartnerExpert } from './PartnerExpertProvider.tsx';
import { PartnerConnectorProvider, usePartnerConnectors } from './PartnerConnectorProvider.tsx';
import { createPartnerSessionDraftBridge } from './partnerDraftCreation.ts';
import { ExtensionHomeSections } from './ExtensionHomeSections.tsx';

const financeExt = {
  installationId: '11111111-1111-4111-8111-111111111111',
  id: 'org.example.finance-v7',
  name: 'Finance Desk',
  description: 'Partner No-session Skill fixture',
  version: '1.0.0',
  enabled: true,
  status: 'active',
  source: 'user',
  firstInstalledAt: 100,
  installedAt: 100,
  hasView: false,
  commandCount: 1,
  expertCount: 1,
  connectorCount: 1,
};

const financeCatalog = {
  installationId: financeExt.installationId,
  extensionId: financeExt.id,
  extensionName: financeExt.name,
  extensionVersion: financeExt.version,
  firstInstalledAt: 100,
  installedAt: 100,
  commands: [
    {
      id: 'expense-skill',
      title: 'Query Expenses',
      description: 'Verify expense Skill',
      icon: 'shield-check',
      action: {
        type: 'composer.prepareSkill',
        target: { kind: 'skill', provider: 'org.example.finance', key: 'expense-query' },
        text: 'Check monthly expenses',
      },
    },
  ],
  contributes: {
    composerQuickActions: [],
    composerMenus: [],
    commandPalette: [],
    homeSections: [
      { id: 'finance-cards', title: 'Finance Tasks', commands: ['expense-skill'] },
    ],
    applicationMenus: [],
  },
};

const expertRef = {
  extensionId: financeExt.id,
  expertId: 'finance-analyst',
  revision: 1,
};

const expertSnapshot = {
  extensionId: financeExt.id,
  extensionVersion: '1.0.0',
  expert: {
    id: 'finance-analyst',
    revision: 1,
    name: 'Finance Analyst',
    description: 'Helps analyze expenses',
    prompt: 'Be a finance analyst.',
    starterTasks: [],
  },
};

const connectorSelection = {
  extensionId: financeExt.id,
  connectorId: 'feishu-docs',
  connectionId: '00000000-0000-4000-8000-000000000001',
  connectionRevision: 1,
  documents: [{ url: 'https://demo.feishu.cn/docx/NorthLedger', access: 'read' }],
};

const connectorSnapshot = {
  ...connectorSelection,
  name: 'Feishu Docs',
  accountLabel: 'North Finance',
};

const createCalls = [];
const prepareCalls = [];
let holdNextCreate = false;
let pendingCreateResolver = null;
let rejectNextExpertResolve = false;

window.__partnerTest = {
  createCalls,
  prepareCalls,
  selectDraftBindings: async () => {
    await window.__partnerBindings.expert.select(expertRef);
    await window.__partnerBindings.connector.select(connectorSelection);
  },
  makeExpertUnavailable: async () => {
    rejectNextExpertResolve = true;
    await window.__partnerBindings.expert.refresh();
  },
  holdNextCreate: () => { holdNextCreate = true; },
  isCreateHeld: () => pendingCreateResolver !== null,
  releaseHeldCreate: () => {
    if (pendingCreateResolver) {
      const fn = pendingCreateResolver;
      pendingCreateResolver = null;
      fn();
    }
  },
  startNew: () => startNewConversation(),
  getToasts: () => useToastStore.getState().toasts.map((item) => item.message),
  clearToasts: () => useToastStore.setState({ toasts: [] }),
  getStateSnapshot: () => ({
    currentSessionId: useAppStore.getState().currentSessionId,
    currentProjectPath: useAppStore.getState().currentProjectPath,
    sessions: useAppStore.getState().sessions,
    expertSnapshot: window.__partnerBindings.expert.getSnapshot(),
    connectorSnapshot: window.__partnerBindings.connector.getSnapshot(),
  }),
};

window.kodaxSpace = {
  platform: 'win32',
  on: () => () => {},
  invoke: async (channel, input) => {
    if (channel === 'space.extensions.list') return { ok: true, data: { extensions: [financeExt] } };
    if (channel === 'space.extensions.uiCatalog') return { ok: true, data: { entries: [financeCatalog] } };
    if (channel === 'space.extensions.resolveExpert') {
      if (rejectNextExpertResolve) {
        rejectNextExpertResolve = false;
        return { ok: false, error: { code: 'ERR_EXPERT_UNAVAILABLE', message: 'Selected expert is offline' } };
      }
      return { ok: true, data: { expert: expertSnapshot } };
    }
    if (channel === 'space.extensions.connectors.catalog') return { ok: true, data: { connectors: [] } };
    if (channel === 'partner.connectors.accounts') return { ok: true, data: { connections: [] } };
    if (channel === 'partner.connectors.resolve') {
      return {
        ok: true,
        data: {
          connectors: (input.connectors ?? []).map((binding) => ({
            binding: { ...binding, name: 'Feishu Docs', accountLabel: 'North Finance' },
            available: true,
          })),
        },
      };
    }
    if (channel === 'session.partnerExpert.get') return { ok: true, data: { expert: null, available: true } };
    if (channel === 'session.partnerConnectors.get') return { ok: true, data: { connectors: [] } };
    if (channel === 'session.create') {
      createCalls.push(input);
      const buildCreated = () => ({
        ok: true,
        data: {
          sessionId: 'sess-partner-' + createCalls.length,
          createdAt: Date.now(),
          reasoningMode: 'auto',
          permissionMode: 'accept-edits',
          agentMode: 'ama',
          ...(input.partnerExpert ? { partnerExpert: expertSnapshot } : {}),
          ...(input.partnerConnectors
            ? {
                partnerConnectors: input.partnerConnectors.map((c) => ({
                  ...c,
                  name: 'Feishu Docs',
                  accountLabel: 'North Finance',
                })),
              }
            : {}),
        },
      });
      if (holdNextCreate) {
        holdNextCreate = false;
        return await new Promise((resolve) => {
          pendingCreateResolver = () => resolve(buildCreated());
        });
      }
      return buildCreated();
    }
    if (channel === 'space.extensions.skillStatus') {
      return {
        ok: true,
        data: {
          bindings: [
            {
              installationId: financeExt.installationId,
              commandId: 'expense-skill',
              status: {
                state: 'ready',
                target: { kind: 'skill', provider: 'org.example.finance', key: 'expense-query' },
                expiresAt: Date.now() + 60_000,
              },
            },
          ],
        },
      };
    }
    if (channel === 'space.extensions.prepareSkill') {
      prepareCalls.push(input);
      return {
        ok: true,
        data: {
          state: 'ready',
          draftId: 'draft-partner-' + prepareCalls.length,
          unsavedSession: true,
          target: { kind: 'skill', provider: 'org.example.finance', key: 'expense-query' },
          expiresAt: Date.now() + 60_000,
          extensionId: financeExt.id,
          extensionName: financeExt.name,
          text: 'Check monthly expenses',
        },
      };
    }
    if (channel === 'space.extensions.discardSkill') return { ok: true, data: { discarded: true } };
    if (channel === 'session.list') return { ok: true, data: { sessions: [] } };
    if (channel === 'session.listRunning') return { ok: true, data: { peers: [] } };
    if (channel === 'slash.discover') return { ok: true, data: { commands: [] } };
    if (channel === 'project.fileSearch') return { ok: true, data: { paths: [] } };
    if (channel === 'partner.components.list') return { ok: true, data: { components: [] } };
    return { ok: false, error: { code: 'ERR_TEST_UNAVAILABLE', message: 'unused' } };
  },
};

useSurfaceStore.getState().setSurface('partner');
useAppStore.setState({
  projects: [
    { path: '/workspace/north', name: 'North', lastUsedAt: 2 },
    { path: '/workspace/south', name: 'South', lastUsedAt: 1 },
  ],
  currentProjectPath: '/workspace/north',
  currentSessionId: null,
  providers: [{ id: 'anthropic', name: 'Anthropic', configured: true, defaultModel: 'claude-sonnet', models: ['claude-sonnet'] }],
  defaultProviderId: 'anthropic',
  runtimeConnection: {
    state: 'ready',
    changedAt: 100,
    stale: false,
    runtimeId: 'rt-1',
    capabilities: [
      { id: 'runtime.session.admission', version: 1, available: true },
      { id: 'runtime.skill.exact', version: 1, available: true },
    ],
  },
});

function PartnerHarness() {
  const sessionId = useAppStore((s) => s.currentSessionId);
  const partnerExpert = usePartnerExpert();
  const partnerConnectors = usePartnerConnectors();
  const expertBinding = partnerExpert?.binding ?? null;
  const connectorBinding = partnerConnectors?.binding ?? null;

  useEffect(() => {
    if (!expertBinding) return;
    window.__partnerBindings = { expert: expertBinding, connector: connectorBinding };
    return registerPartnerSessionDraftBridge(
      createPartnerSessionDraftBridge(expertBinding, connectorBinding),
    );
  }, [expertBinding, connectorBinding]);

  return (
    <div style={{ width: '760px' }}>
      <BottomBar />
      {sessionId === null && <ExtensionHomeSections surface="partner" />}
    </div>
  );
}

createRoot(document.getElementById('root')).render(
  <I18nProvider>
    <SpaceExtensionsProvider>
      <PartnerExpertProvider>
        <PartnerConnectorProvider>
          <PartnerHarness />
        </PartnerConnectorProvider>
      </PartnerExpertProvider>
    </SpaceExtensionsProvider>
  </I18nProvider>,
);
`;

test(
  'browser: Partner Create & Verify preserves Expert + Connectors, isolates cross-project drafts, fails cleanly on invalid draft, and reconciles late cancelled session stubs',
  { skip: !browserPath || darwinCi },
  async (t) => {
    const bundled = await build({
      stdin: {
        contents: browserPartnerNoSessionFixtureSource,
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
        'import.meta.glob': '__testAssetGlob',
        'import.meta.env': '{}',
        'import.meta.url': '"about:blank"',
      },
      banner: { js: 'const __testAssetGlob = () => ({});' },
      loader: { '.png': 'dataurl', '.svg': 'dataurl', '.css': 'empty' },
      plugins: [
        {
          name: 'vite-asset-environment',
          setup(builder) {
            builder.onResolve({ filter: /\?(?:url|inline|worker)$/ }, (args) => ({
              path: args.path,
              namespace: 'test-asset',
            }));
            builder.onLoad({ filter: /.*/, namespace: 'test-asset' }, (args) => ({
              contents: args.path.endsWith('?worker')
                ? 'export default class TestWorker {}'
                : 'export default "";',
              loader: 'js',
            }));
          },
        },
      ],
    });

    const browser = await chromium.launch({ executablePath: browserPath, headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1000, height: 800 }, locale: 'en-US' });
    page.setDefaultTimeout(5000);
    try {
      await page.route('**/*', (route) =>
        route.fulfill({ body: '<div id="root"></div>', contentType: 'text/html' }),
      );
      await page.goto('https://partner-no-session.test/');
      await page.evaluate(() => localStorage.setItem('kodax-space.languageMode', 'en-US'));
      await page.addScriptTag({ content: bundled.outputFiles[0]!.text });

      const skillCard = page.getByTestId(
        'extension-home-card-org.example.finance-v7:finance-cards-expense-skill',
      );
      await skillCard.waitFor();
      const dialog = page.getByTestId('extension-create-skill-session-dialog');
      const argsBox = page.getByRole('textbox', { name: 'Skill parameters' });

      // 1. Same-project Partner Create & Verify preserves selected Expert + Connector and invokes acceptPartnerCreatedDraft
      await page.evaluate(async () => {
        const api = (window as unknown as {
          __partnerTest: { selectDraftBindings: () => Promise<void> };
        }).__partnerTest;
        await api.selectDraftBindings();
      });

      await skillCard.click();
      await dialog.waitFor();
      await page.getByTestId('no-session-skill-confirm').click();
      await argsBox.waitFor();

      const sameProjectResult = await page.evaluate(() => {
        const api = (window as unknown as {
          __partnerTest: {
            createCalls: Array<{
              projectRoot: string;
              surface: string;
              partnerExpert?: { expertId: string };
              partnerConnectors?: Array<{ connectorId: string }>;
            }>;
            getStateSnapshot: () => {
              currentSessionId: string | null;
              sessions: Array<{
                sessionId: string;
                partnerExpert?: { expert: { id: string } } | null;
                partnerConnectors?: Array<{ connectorId: string }>;
              }>;
              expertSnapshot: {
                context: { sessionId: string | null };
                state: { expert: { expert: { id: string } } | null };
              };
              connectorSnapshot: {
                context: { sessionId: string | null };
                state: { connectors: Array<{ binding: { connectorId: string } }> };
              };
            };
          };
        }).__partnerTest;
        return {
          createCalls: [...api.createCalls],
          state: api.getStateSnapshot(),
        };
      });

      assert.equal(sameProjectResult.createCalls.length, 1);
      assert.equal(sameProjectResult.createCalls[0]!.projectRoot, '/workspace/north');
      assert.equal(sameProjectResult.createCalls[0]!.partnerExpert?.expertId, 'finance-analyst');
      assert.equal(sameProjectResult.createCalls[0]!.partnerConnectors?.[0]?.connectorId, 'feishu-docs');
      assert.equal(sameProjectResult.state.currentSessionId, 'sess-partner-1');
      const createdStub = sameProjectResult.state.sessions.find((s) => s.sessionId === 'sess-partner-1');
      assert.equal(createdStub?.partnerExpert?.expert.id, 'finance-analyst');
      assert.equal(createdStub?.partnerConnectors?.[0]?.connectorId, 'feishu-docs');
      assert.equal(sameProjectResult.state.expertSnapshot.context.sessionId, 'sess-partner-1');
      assert.equal(sameProjectResult.state.expertSnapshot.state.expert?.expert.id, 'finance-analyst');
      assert.equal(sameProjectResult.state.connectorSnapshot.context.sessionId, 'sess-partner-1');
      assert.equal(
        sameProjectResult.state.connectorSnapshot.state.connectors[0]?.binding.connectorId,
        'feishu-docs',
      );

      // 2. Cross-project isolation: North draft selected, user explicitly picks South in dialog -> NO North expert/connectors leaked!
      await page.evaluate(async () => {
        const api = (window as unknown as {
          __partnerTest: { startNew: () => void; selectDraftBindings: () => Promise<void> };
        }).__partnerTest;
        api.startNew();
        await new Promise((r) => setTimeout(r, 20));
        await api.selectDraftBindings();
      });
      await skillCard.waitFor();
      await skillCard.click();
      await dialog.waitFor();
      await page.getByTestId('no-session-skill-project-select').selectOption('/workspace/south');
      await page.getByTestId('no-session-skill-confirm').click();
      await argsBox.waitFor();

      const crossProjectCreate = await page.evaluate(() => {
        const api = (window as unknown as {
          __partnerTest: {
            createCalls: Array<{
              projectRoot: string;
              partnerExpert?: unknown;
              partnerConnectors?: unknown;
            }>;
          };
        }).__partnerTest;
        return api.createCalls[1];
      });
      assert.equal(crossProjectCreate?.projectRoot, '/workspace/south');
      assert.equal(crossProjectCreate?.partnerExpert, undefined);
      assert.equal(crossProjectCreate?.partnerConnectors, undefined);

      // 3. Invalid Partner draft (captureDraft throws) fails cleanly without calling session.create
      await page.evaluate(async () => {
        const api = (window as unknown as {
          __partnerTest: {
            startNew: () => void;
            selectDraftBindings: () => Promise<void>;
            makeExpertUnavailable: () => Promise<void>;
            clearToasts: () => void;
          };
        }).__partnerTest;
        api.startNew();
        await new Promise((r) => setTimeout(r, 20));
        await api.selectDraftBindings();
        await api.makeExpertUnavailable();
        api.clearToasts();
      });
      await skillCard.waitFor();
      await skillCard.click();
      await dialog.waitFor();
      await page.getByTestId('no-session-skill-confirm').click();
      await dialog.waitFor({ state: 'hidden' });

      const afterInvalidDraft = await page.evaluate(() => {
        const api = (window as unknown as {
          __partnerTest: { createCalls: unknown[]; getToasts: () => string[] };
        }).__partnerTest;
        return { creates: api.createCalls.length, toasts: api.getToasts() };
      });
      assert.equal(afterInvalidDraft.creates, 2);
      assert.ok(afterInvalidDraft.toasts.some((msg) => /offline/i.test(msg)));

      // 4. Cancel mid-create in SkillStatusProvider: single-flight toast blocks reopen, late session is upserted without activating or calling prepareSkill
      await page.evaluate(async () => {
        const api = (window as unknown as {
          __partnerTest: {
            startNew: () => void;
            holdNextCreate: () => void;
            clearToasts: () => void;
          };
        }).__partnerTest;
        api.startNew();
        await new Promise((r) => setTimeout(r, 20));
        api.clearToasts();
        api.holdNextCreate();
      });
      await skillCard.click();
      await dialog.waitFor();
      await page.getByTestId('no-session-skill-confirm').click();
      await page.waitForFunction(() =>
        (window as unknown as { __partnerTest: { isCreateHeld: () => boolean } }).__partnerTest.isCreateHeld(),
      );
      await page.getByTestId('no-session-skill-cancel').click();
      await dialog.waitFor({ state: 'hidden' });

      // Attempt to reopen while create is still in flight -> blocked with toast & still only 3 creates
      await skillCard.click();
      assert.equal(await dialog.count(), 0);
      const inFlightCheck = await page.evaluate(() => {
        const api = (window as unknown as {
          __partnerTest: { createCalls: unknown[]; getToasts: () => string[] };
        }).__partnerTest;
        return { creates: api.createCalls.length, toasts: api.getToasts() };
      });
      assert.equal(inFlightCheck.creates, 3);
      assert.ok(inFlightCheck.toasts.some((msg) => /still finishing/i.test(msg)));

      // Release late session.create -> stub upserted into sidebar sessions, NOT activated, 0 extra prepareSkill
      await page.evaluate(() =>
        (window as unknown as { __partnerTest: { releaseHeldCreate: () => void } }).__partnerTest.releaseHeldCreate(),
      );
      await page.waitForFunction(() =>
        (window as unknown as {
          __partnerTest: {
            getStateSnapshot: () => { sessions: Array<{ sessionId: string }> };
          };
        }).__partnerTest
          .getStateSnapshot()
          .sessions.some((s) => s.sessionId === 'sess-partner-3'),
      );
      const afterLateResolve = await page.evaluate(() => {
        const api = (window as unknown as {
          __partnerTest: {
            prepareCalls: unknown[];
            getStateSnapshot: () => { currentSessionId: string | null };
          };
        }).__partnerTest;
        return {
          prepareCount: api.prepareCalls.length,
          currentSessionId: api.getStateSnapshot().currentSessionId,
        };
      });
      assert.equal(afterLateResolve.currentSessionId, null);
      assert.equal(afterLateResolve.prepareCount, 2); // Only the 2 earlier completed flows
    } finally {
      await page.close();
    }
  },
);
