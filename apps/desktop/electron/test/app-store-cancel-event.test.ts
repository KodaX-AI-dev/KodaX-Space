import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionMeta, WorkflowEventPayload } from '@kodax-space/space-ipc-schema';
import { useAppStore } from '../../renderer/src/store/appStore.js';
import { useToastStore } from '../../renderer/src/store/toastStore.js';
import {
  replaceProductSessionView,
  resetProductSessionViews,
} from '../../renderer/src/store/productSessionView.js';

const SID = 's_cancel_dedupe';

const session: SessionMeta = {
  sessionId: SID,
  projectRoot: '/proj/x',
  provider: 'mock',
  reasoningMode: 'auto',
  permissionMode: 'accept-edits',
  agentMode: 'ama',
  surface: 'code',
  createdAt: 1700000000000,
  lastActivityAt: 1700000000000,
};

function installQueueRuntimeAuthority(): void {
  useAppStore.setState({ liveProjectionBySession: {}, runtimeSnapshotRequiredBySession: {} });
  useAppStore.getState().replaceRuntimeProfileProjection({
    connection: {
      state: 'ready',
      changedAt: 1,
      stale: false,
      runtimeId: 'rt-queue',
      profile: 'coder',
      capabilities: [{ id: 'runtime.live.observe', version: 1, available: true }],
    },
    projectionRevision: 1,
    cursor: { runtimeId: 'rt-queue', seq: 0 },
    sessions: [],
    interactions: [],
    notifications: [],
  });
}

function beginPendingSend(): number {
  const generation = useAppStore.getState().setPendingSend(SID, true);
  if (generation === undefined) throw new Error('expected a pending-send generation');
  return generation;
}

beforeEach(() => {
  useToastStore.getState().clear();
  useAppStore.setState({
    sessions: [session],
    currentSessionId: SID,
    pendingSendBySession: { [SID]: true },
    pendingSendRuntimeBaselineBySession: {},
    userMessagesBySession: {},
    queuedUserMessagesBySession: {},
    localNoticesBySession: {},
    tokensBySession: {},
    sessionTokenUsageBySession: {},
    contextBudgetBySession: {},
    notifications: [],
    workflowRuns: {},
    workflowNoticesBySession: {},
  });
});

test('user image attachments update after send acknowledgement', () => {
  const optimisticId = useAppStore.getState().appendUserMessage(SID, 'inspect', 1000, [
    {
      id: 'optimistic-image',
      kind: 'image',
      mediaType: 'image/png',
      label: 'pasted.png',
      status: 'available',
      thumbnailUrl: 'data:image/png;base64,AA==',
      previewUrl: 'data:image/png;base64,AA==',
    },
  ]);
  assert.ok(optimisticId);
  const token = 'a'.repeat(32);
  useAppStore.getState().updateUserMessageAttachments(SID, optimisticId, [
    {
      id: 'durable-image',
      kind: 'image',
      mediaType: 'image/png',
      status: 'available',
      thumbnailUrl: `app://space/session-attachment/${token}?variant=thumbnail`,
      previewUrl: `app://space/session-attachment/${token}?variant=original`,
    },
  ]);
  const liveAttachment = useAppStore.getState().userMessagesBySession[SID]?.[0]?.attachments?.[0];
  assert.equal(liveAttachment?.id, 'durable-image');
  assert.equal(liveAttachment?.label, 'pasted.png', 'optimistic label survives capability swap');
});

test('direct queue promotion preserves the exact send operation identity', () => {
  const store = useAppStore.getState();
  const localId = store.appendQueuedUserMessage(SID, {
    content: 'start immediately after the status changed',
    queueMode: 'interrupt',
    operationId: 'operation-direct-start',
  });
  assert.ok(localId);

  const promotedId = store.promoteQueuedUserMessage(SID, localId, 456);

  assert.ok(promotedId);
  const promoted = useAppStore
    .getState()
    .userMessagesBySession[SID]?.find((message) => message.id === promotedId);
  assert.equal(promoted?.operationId, 'operation-direct-start');
  assert.equal(promoted?.sentAt, 456);
});

test('manual queued promotion returns the admitted message id for exact ACK binding', () => {
  const store = useAppStore.getState();
  const localId = store.appendQueuedUserMessage(SID, {
    content: 'queued display query',
    matchContent: 'queued provider query',
    queueMode: 'interrupt',
  });
  assert.ok(localId);

  const promotedId = store.promoteQueuedUserMessage(SID, localId);

  assert.ok(promotedId);
  assert.equal(
    (useAppStore.getState().userMessagesBySession[SID] ?? []).find(
      (message) => message.id === promotedId,
    )?.sourceQueuedLocalId,
    localId,
  );
});

test('convertUserMessageToQueued replaces the addressed optimistic bubble after queued ack', () => {
  const store = useAppStore.getState();
  const messageId = store.appendUserMessage(SID, 'q2', 1234);
  assert.ok(messageId);

  const localId = store.convertUserMessageToQueued(SID, messageId, {
    content: 'q2',
    matchContent: 'resolved q2',
    queueMode: 'interrupt',
  });

  const state = useAppStore.getState();
  assert.ok(localId);
  assert.equal(state.userMessagesBySession[SID]?.length ?? 0, 0);
  const queued = state.queuedUserMessagesBySession[SID]?.[0];
  assert.equal(queued?.id, localId);
  assert.equal(queued?.content, 'q2');
  assert.equal(queued?.matchContent, 'resolved q2');
  assert.equal(queued?.queueMode, 'interrupt');
  assert.equal(queued?.status, 'queued');
  assert.equal(queued?.sentAt, 1234);
});

test('a late queued acknowledgement cannot requeue a Runtime-admitted user owner', () => {
  const store = useAppStore.getState();
  const messageId = store.appendUserMessage(
    SID,
    'already admitted once',
    1234,
    undefined,
    'operation-admitted-before-ack',
  );
  assert.ok(messageId);
  store.bindUserMessageRuntimeRun(SID, messageId, 'run-admitted-before-ack');

  assert.equal(
    store.convertUserMessageToQueued(SID, messageId, {
      content: 'already admitted once',
      queueMode: 'after-turn',
    }),
    null,
  );
  assert.equal(useAppStore.getState().userMessagesBySession[SID]?.[0]?.id, messageId);
  assert.equal(
    useAppStore.getState().userMessagesBySession[SID]?.[0]?.runtimeRunId,
    'run-admitted-before-ack',
  );
  assert.equal(useAppStore.getState().queuedUserMessagesBySession[SID]?.length ?? 0, 0);
});

test('a late queued acknowledgement cannot requeue a canonicalized user owner', () => {
  useAppStore.setState({
    userMessagesBySession: {
      [SID]: [
        {
          id: 'canonical-owner-before-ack',
          content: 'already canonical once',
          operationId: 'operation-canonical-before-ack',
          entryId: 'entry-canonical-before-ack',
          restoredFromHistory: true,
          sentAt: 1234,
        },
      ],
    },
  });

  assert.equal(
    useAppStore.getState().convertUserMessageToQueued(SID, 'canonical-owner-before-ack', {
      content: 'already canonical once',
      queueMode: 'interrupt',
    }),
    null,
  );
  assert.equal(
    useAppStore.getState().userMessagesBySession[SID]?.[0]?.id,
    'canonical-owner-before-ack',
  );
  assert.equal(useAppStore.getState().queuedUserMessagesBySession[SID]?.length ?? 0, 0);
});

test('rollbackUserMessage removes only the addressed optimistic bubble after a newer send', () => {
  const store = useAppStore.getState();
  const staleMessageId = store.appendUserMessage(SID, 'same prompt', 1234);
  const currentMessageId = store.appendUserMessage(SID, 'same prompt', 1235);
  assert.ok(staleMessageId);
  assert.ok(currentMessageId);

  store.rollbackUserMessage(SID, staleMessageId);

  assert.deepEqual(
    (useAppStore.getState().userMessagesBySession[SID] ?? []).map((message) => message.id),
    [currentMessageId],
  );
});

test('late queued acknowledgement converts only its addressed optimistic bubble', () => {
  const store = useAppStore.getState();
  const staleMessageId = store.appendUserMessage(SID, 'same prompt', 1234);
  const currentMessageId = store.appendUserMessage(SID, 'same prompt', 1235);
  assert.ok(staleMessageId);
  assert.ok(currentMessageId);

  const localId = store.convertUserMessageToQueued(SID, staleMessageId, {
    content: 'same prompt',
    queueMode: 'after-turn',
  });

  assert.ok(localId);
  assert.deepEqual(
    (useAppStore.getState().userMessagesBySession[SID] ?? []).map((message) => message.id),
    [currentMessageId],
  );
  assert.equal(useAppStore.getState().queuedUserMessagesBySession[SID]?.[0]?.sentAt, 1234);
});

test('queued acknowledgement replaces an optimistic interrupt mode with after-turn', () => {
  const store = useAppStore.getState();
  const localId = store.appendQueuedUserMessage(SID, {
    content: 'follow-up after restart',
    queueMode: 'interrupt',
  });
  assert.ok(localId);

  store.markQueuedUserMessageAccepted(SID, localId, 'run_follow_up', 'after-turn');

  const queued = useAppStore.getState().queuedUserMessagesBySession[SID]?.[0];
  assert.equal(queued?.queueId, 'run_follow_up');
  assert.equal(queued?.queueMode, 'after-turn');
  assert.equal(queued?.status, 'queued');
});

test('Runtime queue projection and acknowledgement coalesce by send operation identity', () => {
  const store = useAppStore.getState();
  installQueueRuntimeAuthority();
  const localId = store.appendQueuedUserMessage(SID, {
    content: 'same prompt',
    queueMode: 'interrupt',
    operationId: 'operation-1',
  });
  assert.ok(localId);

  store.replaceSessionLiveProjection({
    sessionId: SID,
    projectionRevision: 1,
    cursor: { runtimeId: 'rt-queue', sessionId: SID, journalEpoch: 'journal-1', seq: 1 },
    transcriptRevision: 'tx-1',
    queuedRuns: [],
    activeTools: [],
    todos: [],
    queuedInputs: [
      {
        inputId: 'run-after-turn',
        sessionId: SID,
        delivery: 'after-turn',
        state: 'queued',
        createdAt: 100,
        contentPreview: 'same prompt',
        originOperationId: 'operation-1',
      },
    ],
    interactions: [],
  });
  const projected = useAppStore.getState().queuedUserMessagesBySession[SID] ?? [];
  assert.equal(projected.length, 1);
  assert.equal(projected[0]?.id, localId);
  assert.equal(projected[0]?.queueId, 'run-after-turn');
  assert.equal(projected[0]?.queueMode, 'after-turn');
  store.markQueuedUserMessageAccepted(SID, localId, 'run-after-turn', 'after-turn');

  const queued = useAppStore.getState().queuedUserMessagesBySession[SID] ?? [];
  assert.equal(queued.length, 1);
  assert.equal(queued[0]?.id, localId);
  assert.equal(queued[0]?.queueId, 'run-after-turn');
  assert.equal(queued[0]?.queueMode, 'after-turn');
  assert.equal(queued[0]?.operationId, 'operation-1');
});

test('a late queued projection migrates the exact lost-ACK owner instead of duplicating it', () => {
  installQueueRuntimeAuthority();
  const generation = beginPendingSend();
  const owner = useAppStore.getState().reserveSendOperationMessage(SID, {
    content: 'queue this after the idle boundary moved',
    queueMode: 'after-turn',
    operationId: 'operation-late-queued-projection',
    requestGeneration: generation,
    queued: false,
  });
  assert.equal(
    useAppStore
      .getState()
      .rollbackSendOperationMessage(
        SID,
        'operation-late-queued-projection',
        generation,
        'ambiguous',
      ),
    'retained',
  );

  useAppStore.getState().replaceSessionLiveProjection({
    sessionId: SID,
    projectionRevision: 1,
    cursor: { runtimeId: 'rt-queue', sessionId: SID, journalEpoch: 'journal-1', seq: 1 },
    transcriptRevision: 'tx-late-queued',
    queuedRuns: [],
    activeTools: [],
    todos: [],
    queuedInputs: [
      {
        inputId: 'input-late-queued',
        sessionId: SID,
        delivery: 'after-turn',
        state: 'queued',
        createdAt: 100,
        contentPreview: 'queue this after the idle boundary moved',
        originOperationId: 'operation-late-queued-projection',
      },
    ],
    interactions: [],
  });

  assert.equal(useAppStore.getState().userMessagesBySession[SID]?.length ?? 0, 0);
  const queued = useAppStore.getState().queuedUserMessagesBySession[SID] ?? [];
  assert.equal(queued.length, 1);
  assert.equal(queued[0]?.id, owner?.id);
  assert.equal(queued[0]?.queueId, 'input-late-queued');
  assert.equal(queued[0]?.operationId, 'operation-late-queued-projection');
});

test('a late delivered queue change settles the exact lost-ACK owner in place', () => {
  installQueueRuntimeAuthority();
  const generation = beginPendingSend();
  const owner = useAppStore.getState().reserveSendOperationMessage(SID, {
    content: 'deliver this interrupt once',
    queueMode: 'interrupt',
    operationId: 'operation-late-delivered-projection',
    requestGeneration: generation,
    queued: false,
  });
  assert.equal(owner?.kind, 'user');
  assert.equal(
    useAppStore
      .getState()
      .rollbackSendOperationMessage(
        SID,
        'operation-late-delivered-projection',
        generation,
        'ambiguous',
      ),
    'retained',
  );
  useAppStore.getState().replaceSessionLiveProjection({
    sessionId: SID,
    projectionRevision: 1,
    cursor: { runtimeId: 'rt-queue', sessionId: SID, journalEpoch: 'journal-1', seq: 1 },
    transcriptRevision: 'tx-before-delivery',
    activeRun: {
      runId: 'run-delivery-owner',
      sessionId: SID,
      turnId: 'turn-delivery-owner',
      phase: 'running',
      startedAt: 90,
    },
    queuedRuns: [],
    activeTools: [],
    todos: [],
    queuedInputs: [],
    interactions: [],
  });

  assert.equal(
    useAppStore.getState().applySessionLiveProjectionChange({
      sessionId: SID,
      baseProjectionRevision: 1,
      projectionRevision: 2,
      cursor: { runtimeId: 'rt-queue', sessionId: SID, journalEpoch: 'journal-1', seq: 2 },
      change: {
        domain: 'queue',
        queuedInputs: [
          {
            inputId: 'input-late-delivered',
            sessionId: SID,
            delivery: 'interrupt',
            state: 'delivered',
            createdAt: 100,
            deliveredAt: 110,
            runId: 'run-delivery-owner',
            deliverySeq: 2,
            contentPreview: 'deliver this interrupt once',
            entryId: 'entry-late-delivered',
            turnId: 'turn-delivery-owner',
            turnUserOrdinal: 1,
            originOperationId: 'operation-late-delivered-projection',
          },
        ],
      },
    }),
    'applied',
  );

  const users = useAppStore.getState().userMessagesBySession[SID] ?? [];
  assert.equal(users.length, 1);
  assert.equal(users[0]?.id, owner?.id);
  assert.equal(users[0]?.deliveryQueueId, 'input-late-delivered');
  assert.equal(users[0]?.operationId, 'operation-late-delivered-projection');
  assert.equal(useAppStore.getState().queuedUserMessagesBySession[SID]?.length ?? 0, 0);
});

test('an ordinary owner keeps its identity through queued then delivered projections', () => {
  installQueueRuntimeAuthority();
  const generation = beginPendingSend();
  const operationId = 'operation-two-stage-projection';
  const owner = useAppStore.getState().reserveSendOperationMessage(SID, {
    content: 'preserve this owner across both Runtime phases',
    queueMode: 'interrupt',
    operationId,
    requestGeneration: generation,
    queued: false,
  });
  assert.equal(owner?.kind, 'user');
  assert.equal(
    useAppStore.getState().rollbackSendOperationMessage(SID, operationId, generation, 'ambiguous'),
    'retained',
  );

  useAppStore.getState().replaceSessionLiveProjection({
    sessionId: SID,
    projectionRevision: 1,
    cursor: { runtimeId: 'rt-queue', sessionId: SID, journalEpoch: 'journal-1', seq: 1 },
    transcriptRevision: 'tx-two-stage-queued',
    activeRun: {
      runId: 'run-two-stage',
      sessionId: SID,
      turnId: 'turn-two-stage',
      phase: 'running',
      startedAt: 90,
    },
    queuedRuns: [],
    activeTools: [],
    todos: [],
    queuedInputs: [
      {
        inputId: 'input-two-stage',
        sessionId: SID,
        delivery: 'interrupt',
        state: 'queued',
        createdAt: 100,
        contentPreview: 'preserve this owner across both Runtime phases',
        originOperationId: operationId,
      },
    ],
    interactions: [],
  });
  const queued = useAppStore.getState().queuedUserMessagesBySession[SID] ?? [];
  assert.equal(queued.length, 1);
  assert.equal(queued[0]?.id, owner?.id);
  assert.equal(queued[0]?.operationReservation?.requestGeneration, generation);
  useAppStore.getState().updateSendOperationAttachments(SID, operationId, [
    {
      id: 'durable-two-stage-image',
      kind: 'image',
      mediaType: 'image/png',
      status: 'available',
      previewUrl: 'app://attachments/durable-two-stage-image',
      thumbnailUrl: 'app://attachments/durable-two-stage-image?thumbnail=1',
    },
  ]);
  assert.equal(
    useAppStore.getState().queuedUserMessagesBySession[SID]?.[0]?.attachments?.[0]?.id,
    'durable-two-stage-image',
  );

  assert.equal(
    useAppStore.getState().applySessionLiveProjectionChange({
      sessionId: SID,
      baseProjectionRevision: 1,
      projectionRevision: 2,
      cursor: { runtimeId: 'rt-queue', sessionId: SID, journalEpoch: 'journal-1', seq: 2 },
      change: {
        domain: 'queue',
        queuedInputs: [
          {
            inputId: 'input-two-stage',
            sessionId: SID,
            delivery: 'interrupt',
            state: 'delivered',
            createdAt: 100,
            deliveredAt: 110,
            runId: 'run-two-stage',
            deliverySeq: 2,
            contentPreview: 'preserve this owner across both Runtime phases',
            entryId: 'entry-two-stage',
            turnId: 'turn-two-stage',
            turnUserOrdinal: 1,
            originOperationId: operationId,
          },
        ],
      },
    }),
    'applied',
  );

  const users = useAppStore.getState().userMessagesBySession[SID] ?? [];
  assert.equal(users.length, 1);
  assert.equal(users[0]?.id, owner?.id);
  assert.equal(users[0]?.operationId, operationId);
  assert.equal(users[0]?.operationReservation?.requestGeneration, generation);
  assert.equal(users[0]?.deliveryQueueId, 'input-two-stage');
  assert.equal(users[0]?.attachments?.[0]?.id, 'durable-two-stage-image');
  assert.equal(useAppStore.getState().queuedUserMessagesBySession[SID]?.length ?? 0, 0);
});

test('identical queued prompts with different operations never cross-match', () => {
  const store = useAppStore.getState();
  installQueueRuntimeAuthority();
  const firstId = store.appendQueuedUserMessage(SID, {
    content: 'same prompt',
    queueMode: 'interrupt',
    operationId: 'operation-first',
  });
  const secondId = store.appendQueuedUserMessage(SID, {
    content: 'same prompt',
    queueMode: 'interrupt',
    operationId: 'operation-second',
  });
  assert.ok(firstId);
  assert.ok(secondId);

  store.replaceSessionLiveProjection({
    sessionId: SID,
    projectionRevision: 1,
    cursor: { runtimeId: 'rt-queue', sessionId: SID, journalEpoch: 'journal-1', seq: 1 },
    transcriptRevision: 'tx-1',
    queuedRuns: [],
    activeTools: [],
    todos: [],
    queuedInputs: [
      {
        inputId: 'input-second',
        sessionId: SID,
        delivery: 'interrupt',
        state: 'queued',
        createdAt: 101,
        contentPreview: 'same prompt',
        originOperationId: 'operation-second',
      },
      {
        inputId: 'input-first',
        sessionId: SID,
        delivery: 'interrupt',
        state: 'queued',
        createdAt: 100,
        contentPreview: 'same prompt',
        originOperationId: 'operation-first',
      },
    ],
    interactions: [],
  });
  store.markQueuedUserMessageAccepted(SID, secondId, 'input-second', 'interrupt');
  store.markQueuedUserMessageAccepted(SID, firstId, 'input-first', 'interrupt');

  assert.deepEqual(
    (useAppStore.getState().queuedUserMessagesBySession[SID] ?? []).map((entry) => ({
      id: entry.id,
      operationId: entry.operationId,
      queueId: entry.queueId,
    })),
    [
      { id: firstId, operationId: 'operation-first', queueId: 'input-first' },
      { id: secondId, operationId: 'operation-second', queueId: 'input-second' },
    ],
  );
});

test('an exact send retry reuses one optimistic bubble across direct and queued phases', () => {
  const store = useAppStore.getState();
  const direct = store.reserveSendOperationMessage(SID, {
    content: 'retry this exact request',
    matchContent: 'retry this exact request',
    queueMode: 'interrupt',
    operationId: 'operation-retry-direct',
    requestGeneration: 1,
    queued: false,
  });
  const whileRunning = useAppStore.getState().reserveSendOperationMessage(SID, {
    content: 'retry this exact request',
    matchContent: 'retry this exact request',
    queueMode: 'interrupt',
    operationId: 'operation-retry-direct',
    requestGeneration: 2,
    queued: true,
  });

  assert.deepEqual(whileRunning, direct);
  assert.deepEqual(direct, {
    kind: 'user',
    id: direct?.id,
  });
  assert.equal(useAppStore.getState().userMessagesBySession[SID]?.length, 1);
  assert.equal(useAppStore.getState().queuedUserMessagesBySession[SID]?.length ?? 0, 0);
});

test('an exact queued retry remains one bubble after the Session becomes idle', () => {
  const store = useAppStore.getState();
  const queued = store.reserveSendOperationMessage(SID, {
    content: 'deliver this once',
    queueMode: 'after-turn',
    operationId: 'operation-retry-queued',
    requestGeneration: 1,
    queued: true,
  });
  const afterTurn = useAppStore.getState().reserveSendOperationMessage(SID, {
    content: 'deliver this once',
    queueMode: 'after-turn',
    operationId: 'operation-retry-queued',
    requestGeneration: 2,
    queued: false,
  });

  assert.deepEqual(afterTurn, queued);
  assert.deepEqual(queued, {
    kind: 'queued',
    id: queued?.id,
  });
  assert.equal(useAppStore.getState().queuedUserMessagesBySession[SID]?.length, 1);
  assert.equal(useAppStore.getState().userMessagesBySession[SID]?.length ?? 0, 0);
});

test('distinct send operations retain distinct bubbles even when their text is identical', () => {
  const store = useAppStore.getState();
  const first = store.reserveSendOperationMessage(SID, {
    content: 'deliberate repeat',
    queueMode: 'interrupt',
    operationId: 'operation-repeat-first',
    requestGeneration: 1,
    queued: false,
  });
  const second = useAppStore.getState().reserveSendOperationMessage(SID, {
    content: 'deliberate repeat',
    queueMode: 'interrupt',
    operationId: 'operation-repeat-second',
    requestGeneration: 2,
    queued: false,
  });

  assert.notEqual(first?.id, second?.id);
  assert.equal(useAppStore.getState().userMessagesBySession[SID]?.length, 2);
});

test('a stale direct-send failure cannot remove the bubble accepted by an exact retry', () => {
  const firstGeneration = beginPendingSend();
  const owner = useAppStore.getState().reserveSendOperationMessage(SID, {
    content: 'keep the accepted retry',
    queueMode: 'interrupt',
    operationId: 'operation-late-direct-failure',
    requestGeneration: firstGeneration,
    queued: false,
  });
  const retryGeneration = beginPendingSend();
  useAppStore.getState().reserveSendOperationMessage(SID, {
    content: 'keep the accepted retry',
    queueMode: 'interrupt',
    operationId: 'operation-late-direct-failure',
    requestGeneration: retryGeneration,
    queued: false,
  });
  useAppStore.getState().acknowledgePendingSendRun(SID, 'run-accepted-retry', retryGeneration);

  assert.equal(
    useAppStore
      .getState()
      .rollbackSendOperationMessage(
        SID,
        'operation-late-direct-failure',
        firstGeneration,
        'definitive',
      ),
    'stale',
  );
  assert.equal(useAppStore.getState().userMessagesBySession[SID]?.[0]?.id, owner?.id);
  assert.equal(useAppStore.getState().userMessagesBySession[SID]?.length, 1);
});

test('an accepted direct operation without a Run settles the owner across retry attempts', () => {
  const firstGeneration = beginPendingSend();
  const operationId = 'operation-accepted-without-run';
  const owner = useAppStore.getState().reserveSendOperationMessage(SID, {
    content: 'accept this without a Runtime Run',
    queueMode: 'interrupt',
    operationId,
    requestGeneration: firstGeneration,
    queued: false,
  });
  const retryGeneration = beginPendingSend();
  useAppStore.getState().reserveSendOperationMessage(SID, {
    content: 'accept this without a Runtime Run',
    queueMode: 'interrupt',
    operationId,
    requestGeneration: retryGeneration,
    queued: false,
  });

  useAppStore.getState().settleSendOperationMessage(SID, operationId);
  assert.equal(
    useAppStore
      .getState()
      .rollbackSendOperationMessage(SID, operationId, retryGeneration, 'ambiguous'),
    'settled',
  );
  assert.deepEqual(
    useAppStore.getState().reserveSendOperationMessage(SID, {
      content: 'accept this without a Runtime Run',
      queueMode: 'interrupt',
      operationId,
      requestGeneration: retryGeneration + 1,
      queued: false,
    }),
    { kind: 'settled', id: owner?.id },
  );
  assert.equal(useAppStore.getState().userMessagesBySession[SID]?.[0]?.id, owner?.id);
});

test('a stale queued-send failure cannot remove the bubble accepted by an exact retry', () => {
  const firstGeneration = beginPendingSend();
  const owner = useAppStore.getState().reserveSendOperationMessage(SID, {
    content: 'keep the accepted queued retry',
    queueMode: 'after-turn',
    operationId: 'operation-late-queued-failure',
    requestGeneration: firstGeneration,
    queued: true,
  });
  const retryGeneration = beginPendingSend();
  useAppStore.getState().reserveSendOperationMessage(SID, {
    content: 'keep the accepted queued retry',
    queueMode: 'after-turn',
    operationId: 'operation-late-queued-failure',
    requestGeneration: retryGeneration,
    queued: true,
  });
  useAppStore.getState().setPendingSend(SID, false, retryGeneration);

  assert.equal(
    useAppStore
      .getState()
      .rollbackSendOperationMessage(
        SID,
        'operation-late-queued-failure',
        firstGeneration,
        'definitive',
      ),
    'stale',
  );
  assert.equal(useAppStore.getState().queuedUserMessagesBySession[SID]?.[0]?.id, owner?.id);
  assert.equal(useAppStore.getState().queuedUserMessagesBySession[SID]?.length, 1);
});

test('the current failed send removes only its own operation bubble and pending admission', () => {
  const generation = beginPendingSend();
  useAppStore.getState().reserveSendOperationMessage(SID, {
    content: 'remove this failed attempt',
    queueMode: 'interrupt',
    operationId: 'operation-current-failure',
    requestGeneration: generation,
    queued: false,
  });

  assert.equal(
    useAppStore
      .getState()
      .rollbackSendOperationMessage(SID, 'operation-current-failure', generation, 'definitive'),
    'rolled-back',
  );
  assert.equal(useAppStore.getState().userMessagesBySession[SID]?.length ?? 0, 0);
  assert.equal(useAppStore.getState().pendingSendBySession[SID], undefined);
});

test('a definitive failure cleans up its own operation without clearing a newer unrelated send', () => {
  const firstGeneration = beginPendingSend();
  const firstOwner = useAppStore.getState().reserveSendOperationMessage(SID, {
    content: 'first operation failed definitively',
    queueMode: 'interrupt',
    operationId: 'operation-first-definitive-failure',
    requestGeneration: firstGeneration,
    queued: false,
  });
  const secondGeneration = beginPendingSend();
  const secondOwner = useAppStore.getState().reserveSendOperationMessage(SID, {
    content: 'second operation is still pending',
    queueMode: 'interrupt',
    operationId: 'operation-second-still-pending',
    requestGeneration: secondGeneration,
    queued: false,
  });

  assert.equal(
    useAppStore
      .getState()
      .rollbackSendOperationMessage(
        SID,
        'operation-first-definitive-failure',
        firstGeneration,
        'definitive',
      ),
    'rolled-back',
  );
  assert.deepEqual(
    (useAppStore.getState().userMessagesBySession[SID] ?? []).map((message) => message.id),
    [secondOwner?.id],
  );
  assert.notEqual(firstOwner?.id, secondOwner?.id);
  assert.equal(useAppStore.getState().pendingSendBySession[SID], true);
  assert.equal(
    useAppStore.getState().pendingSendRuntimeBaselineBySession[SID]?.requestGeneration,
    secondGeneration,
  );
});

test('a failed exact retry keeps the earlier ambiguous bubble while reporting the retry failure', () => {
  const firstGeneration = beginPendingSend();
  const firstOwner = useAppStore.getState().reserveSendOperationMessage(SID, {
    content: 'retry after an ambiguous timeout',
    queueMode: 'interrupt',
    operationId: 'operation-ambiguous-exact-retry',
    requestGeneration: firstGeneration,
    queued: false,
  });
  const retryGeneration = beginPendingSend();
  const retriedOwner = useAppStore.getState().reserveSendOperationMessage(SID, {
    content: 'retry after an ambiguous timeout',
    queueMode: 'interrupt',
    operationId: 'operation-ambiguous-exact-retry',
    requestGeneration: retryGeneration,
    queued: true,
  });

  assert.equal(firstGeneration !== retryGeneration, true);
  assert.deepEqual(retriedOwner, firstOwner);
  assert.equal(
    useAppStore
      .getState()
      .rollbackSendOperationMessage(
        SID,
        'operation-ambiguous-exact-retry',
        retryGeneration,
        'ambiguous',
      ),
    'retained',
  );
  assert.equal(useAppStore.getState().userMessagesBySession[SID]?.[0]?.id, firstOwner?.id);
  assert.equal(useAppStore.getState().pendingSendBySession[SID], undefined);
});

test('a factual rejection of an exact retry removes the shared provisional operation owner', () => {
  const firstGeneration = beginPendingSend();
  useAppStore.getState().reserveSendOperationMessage(SID, {
    content: 'retry until the Runtime gives a factual answer',
    queueMode: 'interrupt',
    operationId: 'operation-definitive-exact-retry',
    requestGeneration: firstGeneration,
    queued: false,
  });
  const retryGeneration = beginPendingSend();
  useAppStore.getState().reserveSendOperationMessage(SID, {
    content: 'retry until the Runtime gives a factual answer',
    queueMode: 'interrupt',
    operationId: 'operation-definitive-exact-retry',
    requestGeneration: retryGeneration,
    queued: true,
  });

  assert.equal(
    useAppStore
      .getState()
      .rollbackSendOperationMessage(
        SID,
        'operation-definitive-exact-retry',
        retryGeneration,
        'definitive',
      ),
    'rolled-back',
  );
  assert.equal(useAppStore.getState().userMessagesBySession[SID]?.length ?? 0, 0);
  assert.equal(useAppStore.getState().queuedUserMessagesBySession[SID]?.length ?? 0, 0);
  assert.equal(useAppStore.getState().pendingSendBySession[SID], undefined);
});

test('an older failure cannot roll back an exact-operation owner claimed by a newer retry', () => {
  const firstGeneration = beginPendingSend();
  const owner = useAppStore.getState().reserveSendOperationMessage(SID, {
    content: 'the newer retry owns this provisional row',
    queueMode: 'after-turn',
    operationId: 'operation-newer-retry-owner',
    requestGeneration: firstGeneration,
    queued: true,
  });
  const retryGeneration = beginPendingSend();
  useAppStore.getState().reserveSendOperationMessage(SID, {
    content: 'the newer retry owns this provisional row',
    queueMode: 'after-turn',
    operationId: 'operation-newer-retry-owner',
    requestGeneration: retryGeneration,
    queued: false,
  });

  assert.equal(
    useAppStore
      .getState()
      .rollbackSendOperationMessage(
        SID,
        'operation-newer-retry-owner',
        firstGeneration,
        'definitive',
      ),
    'stale',
  );
  assert.equal(useAppStore.getState().queuedUserMessagesBySession[SID]?.[0]?.id, owner?.id);
});

test('an exact retry recognizes a canonicalized operation owner as already settled', () => {
  useAppStore.setState({
    userMessagesBySession: {
      [SID]: [
        {
          id: 'canonicalized-operation-owner',
          content: 'already persisted once',
          operationId: 'operation-restored-owner',
          entryId: 'entry-restored-owner',
          restoredFromHistory: true,
          sentAt: 100,
        },
      ],
    },
  });

  const owner = useAppStore.getState().reserveSendOperationMessage(SID, {
    content: 'already persisted once',
    queueMode: 'interrupt',
    operationId: 'operation-restored-owner',
    requestGeneration: 1,
    queued: true,
  });

  assert.deepEqual(owner, {
    kind: 'settled',
    id: 'canonicalized-operation-owner',
  });
  assert.equal(useAppStore.getState().userMessagesBySession[SID]?.length, 1);
  assert.equal(useAppStore.getState().queuedUserMessagesBySession[SID]?.length ?? 0, 0);
});

test('an exact retry cannot requeue a delivered operation owner', () => {
  const store = useAppStore.getState();
  const queued = store.reserveSendOperationMessage(SID, {
    content: 'deliver me once',
    queueMode: 'interrupt',
    operationId: 'operation-delivered-owner',
    requestGeneration: 1,
    queued: true,
  });
  assert.equal(queued?.kind, 'queued');
  if (queued?.kind !== 'queued') throw new Error('expected queued owner');
  store.markQueuedUserMessageAccepted(SID, queued.id, 'input-delivered-owner', 'interrupt');
  const promotedId = store.promoteQueuedUserMessage(SID, queued.id, 200);
  assert.ok(promotedId);

  const retried = useAppStore.getState().reserveSendOperationMessage(SID, {
    content: 'deliver me once',
    queueMode: 'interrupt',
    operationId: 'operation-delivered-owner',
    requestGeneration: 2,
    queued: true,
  });

  assert.deepEqual(retried, { kind: 'settled', id: promotedId });
  assert.equal(useAppStore.getState().userMessagesBySession[SID]?.length, 1);
  assert.equal(useAppStore.getState().queuedUserMessagesBySession[SID]?.length ?? 0, 0);
});

test('a current retry failure settles pending state without deleting an admitted owner', () => {
  const store = useAppStore.getState();
  const queued = store.reserveSendOperationMessage(SID, {
    content: 'keep admitted owner',
    queueMode: 'after-turn',
    operationId: 'operation-admitted-failure',
    requestGeneration: 1,
    queued: true,
  });
  assert.equal(queued?.kind, 'queued');
  if (queued?.kind !== 'queued') throw new Error('expected queued owner');
  store.markQueuedUserMessageAccepted(SID, queued.id, 'input-admitted-owner', 'after-turn');
  assert.deepEqual(
    useAppStore.getState().reserveSendOperationMessage(SID, {
      content: 'keep admitted owner',
      queueMode: 'after-turn',
      operationId: 'operation-admitted-failure',
      requestGeneration: 2,
      queued: false,
    }),
    { kind: 'settled', id: queued.id },
  );
  const generation = beginPendingSend();

  assert.equal(
    useAppStore
      .getState()
      .rollbackSendOperationMessage(SID, 'operation-admitted-failure', generation, 'definitive'),
    'settled',
  );
  assert.equal(useAppStore.getState().queuedUserMessagesBySession[SID]?.[0]?.id, queued.id);
  assert.equal(useAppStore.getState().queuedUserMessagesBySession[SID]?.[0]?.status, 'queued');
  assert.equal(useAppStore.getState().pendingSendBySession[SID], undefined);
});

test('a settled owner wins over a provisional cross-bucket duplicate for the same operation', () => {
  const store = useAppStore.getState();
  const queued = store.reserveSendOperationMessage(SID, {
    content: 'one operation owner',
    queueMode: 'after-turn',
    operationId: 'operation-cross-bucket-settled',
    requestGeneration: 1,
    queued: true,
  });
  assert.equal(queued?.kind, 'queued');
  if (queued?.kind !== 'queued') throw new Error('expected queued owner');
  store.markQueuedUserMessageAccepted(SID, queued.id, 'input-cross-bucket', 'after-turn');
  const provisionalUserId = store.appendUserMessage(
    SID,
    'one operation owner',
    300,
    undefined,
    'operation-cross-bucket-settled',
  );
  assert.ok(provisionalUserId);

  assert.deepEqual(
    useAppStore.getState().reserveSendOperationMessage(SID, {
      content: 'one operation owner',
      queueMode: 'after-turn',
      operationId: 'operation-cross-bucket-settled',
      requestGeneration: 2,
      queued: false,
    }),
    { kind: 'settled', id: queued.id },
  );
  const generation = beginPendingSend();
  assert.equal(
    useAppStore
      .getState()
      .rollbackSendOperationMessage(
        SID,
        'operation-cross-bucket-settled',
        generation,
        'definitive',
      ),
    'settled',
  );
  assert.equal(useAppStore.getState().userMessagesBySession[SID]?.length ?? 0, 0);
  assert.equal(useAppStore.getState().queuedUserMessagesBySession[SID]?.[0]?.id, queued.id);
});

test('appendLocalNotice stores slash/info output outside real user turns', () => {
  const store = useAppStore.getState();
  store.appendUserMessage(SID, 'real question', 1000);
  store.appendLocalNotice(SID, '/info runtime', 1001);
  store.appendLocalNotice(SID, '[info] runtime ok', 1002);

  const state = useAppStore.getState();
  assert.equal(state.userMessagesBySession[SID]?.length ?? 0, 1);
  assert.equal(state.userMessagesBySession[SID]?.[0]?.content, 'real question');
  assert.deepEqual(
    (state.localNoticesBySession[SID] ?? []).map((notice) => notice.content),
    ['/info runtime', '[info] runtime ok'],
  );
  assert.deepEqual(
    (state.localNoticesBySession[SID] ?? []).map((notice) => notice.variant),
    ['echo', 'output'],
  );
});

test('appendLocalNotice surfaces durable IPC failure while keeping bounded optimistic state', async () => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalError = console.error;
  const errors: unknown[][] = [];
  console.error = (...args: unknown[]) => errors.push(args);
  let persistenceOk = false;
  const persistedNoticeIds = new Set<string>();
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      kodaxSpace: {
        invoke: async (_channel: string, payload: { readonly notice: { readonly id: string } }) => {
          if (persistenceOk) persistedNoticeIds.add(payload.notice.id);
          return { ok: persistenceOk };
        },
      },
    },
  });
  try {
    useAppStore.getState().appendLocalNotice(SID, '/will-remain-optimistic', 1003);
    useAppStore.getState().appendLocalNotice(SID, '/second-failure', 1004);
    await new Promise<void>((resolve) => setImmediate(resolve));

    assert.equal(useAppStore.getState().localNoticesBySession[SID]?.length, 2);
    assert.equal(useToastStore.getState().toasts.length, 1);
    assert.equal(useToastStore.getState().toasts[0]?.tone, 'error');
    assert.equal(useToastStore.getState().toasts[0]?.ttl, 0);
    assert.equal(
      errors.filter(([message]) => message === '[local-notice] durable persistence failed').length,
      2,
    );

    persistenceOk = true;
    useAppStore.getState().appendLocalNotice(SID, '/persistence-recovered', 1005);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(useToastStore.getState().toasts.length, 0);
    const noticeIds = (useAppStore.getState().localNoticesBySession[SID] ?? []).map(
      (notice) => notice.id,
    );
    assert.deepEqual([...persistedNoticeIds].sort(), [...noticeIds].sort());
  } finally {
    console.error = originalError;
    useToastStore.getState().clear();
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('local notice persistence warning stays coalesced until every affected Session recovers', async () => {
  const secondSessionId = 's_cancel_dedupe_second';
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalError = console.error;
  console.error = () => {};
  const recovered = new Set<string>();
  useAppStore.setState({
    sessions: [session, { ...session, sessionId: secondSessionId }],
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      kodaxSpace: {
        invoke: async (_channel: string, payload: { readonly sessionId: string }) => ({
          ok: recovered.has(payload.sessionId),
        }),
      },
    },
  });
  try {
    useAppStore.getState().appendLocalNotice(SID, '/first-session-failure', 1_010);
    useAppStore.getState().appendLocalNotice(secondSessionId, '/second-session-failure', 1_011);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(useToastStore.getState().toasts.length, 1);

    recovered.add(SID);
    useAppStore.getState().appendLocalNotice(SID, '/first-session-recovered', 1_012);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(useToastStore.getState().toasts.length, 1);

    recovered.add(secondSessionId);
    useAppStore.getState().appendLocalNotice(secondSessionId, '/second-session-recovered', 1_013);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(useToastStore.getState().toasts.length, 0);
  } finally {
    console.error = originalError;
    useToastStore.getState().clear();
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('failed local notice replay remains bounded during a prolonged persistence outage', async () => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalError = console.error;
  console.error = () => {};
  let persistenceOk = false;
  let invokeCount = 0;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      kodaxSpace: {
        invoke: async () => {
          invokeCount += 1;
          return { ok: persistenceOk };
        },
      },
    },
  });
  try {
    for (let index = 0; index < 2_000; index += 1) {
      useAppStore.getState().appendLocalNotice(SID, `/outage-${index}`, 20_000 + index);
    }
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(useAppStore.getState().localNoticesBySession[SID]?.length, 32);
    assert.equal(useToastStore.getState().toasts.length, 1);
    assert.equal(invokeCount, 2_000);

    persistenceOk = true;
    useAppStore.getState().appendLocalNotice(SID, '/outage-recovered', 30_000);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.ok(invokeCount <= 2_033, `unexpected replay count: ${invokeCount}`);
    assert.equal(useToastStore.getState().toasts.length, 0);
  } finally {
    console.error = originalError;
    useToastStore.getState().clear();
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('an in-flight replay cannot erase a newer persistence failure for the same Session', async () => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalError = console.error;
  console.error = () => {};
  let phase: 'initial' | 'blocked' | 'recovered' = 'initial';
  let releaseRetry: (() => void) | undefined;
  let markRetryStarted: (() => void) | undefined;
  const retryStarted = new Promise<void>((resolve) => {
    markRetryStarted = resolve;
  });
  const persistedContents = new Set<string>();
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      kodaxSpace: {
        invoke: async (
          _channel: string,
          payload: { readonly notice: { readonly content: string } },
        ) => {
          const content = payload.notice.content;
          if (content === '/retry-a' && phase === 'initial') return { ok: false };
          if (content === '/retry-a' && phase === 'blocked') {
            markRetryStarted?.();
            await new Promise<void>((resolve) => {
              releaseRetry = resolve;
            });
            persistedContents.add(content);
            return { ok: true };
          }
          if (content === '/concurrent-c' && phase === 'blocked') return { ok: false };
          persistedContents.add(content);
          return { ok: true };
        },
      },
    },
  });
  try {
    useAppStore.getState().appendLocalNotice(SID, '/retry-a', 40_000);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(useToastStore.getState().toasts.length, 1);

    phase = 'blocked';
    useAppStore.getState().appendLocalNotice(SID, '/trigger-retry-b', 40_001);
    await retryStarted;
    useAppStore.getState().appendLocalNotice(SID, '/concurrent-c', 40_002);
    await new Promise<void>((resolve) => setImmediate(resolve));
    releaseRetry?.();
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(useToastStore.getState().toasts.length, 1);

    phase = 'recovered';
    useAppStore.getState().appendLocalNotice(SID, '/trigger-final-retry-d', 40_003);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(persistedContents.has('/concurrent-c'), true);
    assert.equal(useToastStore.getState().toasts.length, 0);
  } finally {
    console.error = originalError;
    useToastStore.getState().clear();
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('appendLocalNotice keeps at most the 32 notices that can be restored into the UI window', () => {
  const store = useAppStore.getState();
  for (let index = 0; index < 40; index += 1) {
    store.appendLocalNotice(SID, `/notice-${index}`, 2_000 + index);
  }

  const notices = useAppStore.getState().localNoticesBySession[SID] ?? [];
  assert.equal(notices.length, 32);
  assert.equal(notices[0]?.content, '/notice-8');
  assert.equal(notices.at(-1)?.content, '/notice-39');
});

test('appendLocalNotice protects the current row at the 32-row limit after clock rollback', () => {
  useAppStore.setState({
    localNoticesBySession: {
      [SID]: Array.from({ length: 32 }, (_, index) => ({
        id: `future_${index}`,
        content: `/future-${index}`,
        sentAt: 100_000 + index,
        variant: 'echo' as const,
      })),
    },
  });

  useAppStore.getState().appendLocalNotice(SID, '/current-after-rollback', 1);

  const notices = useAppStore.getState().localNoticesBySession[SID] ?? [];
  assert.equal(notices.length, 32);
  assert.equal(
    notices.some((notice) => notice.content === '/current-after-rollback'),
    true,
  );
  assert.equal(
    notices.some((notice) => notice.id === 'future_0'),
    false,
  );
});

test('appendLocalNotice keeps generated ids within the IPC schema bound', () => {
  const longSid = `s_${'x'.repeat(126)}`;
  useAppStore.setState({
    sessions: [{ ...session, sessionId: longSid }],
    currentSessionId: longSid,
    userMessagesBySession: {},
    localNoticesBySession: {},
  });

  useAppStore.getState().appendLocalNotice(longSid, '/status', 1234);

  const notice = useAppStore.getState().localNoticesBySession[longSid]?.[0];
  assert.ok(notice);
  assert.ok(notice.id.length <= 128);
});

function showProductTurns(sessionId: string, turns: readonly [string, number][]): void {
  replaceProductSessionView({
    sessionId,
    runtimeId: 'rt-product',
    epoch: 'e1',
    revision: 1,
    items: turns.flatMap(([text, timestamp], index) => [
      { id: `u${index}`, type: 'user' as const, text, timestamp },
      { id: `a${index}`, type: 'assistant' as const, text: `answer ${index}`, timestamp },
    ]),
  });
}

test('rewindSessionBuffers truncates local notices by the next Product view user turn', (t) => {
  t.after(() => resetProductSessionViews());
  showProductTurns(SID, [
    ['first turn', 1000],
    ['second turn', 2000],
  ]);
  useAppStore.setState({
    userMessagesBySession: {
      [SID]: [{ id: 'provisional', content: 'third turn', sentAt: 3000, operationId: 'op-3' }],
    },
    localNoticesBySession: {
      [SID]: [
        { id: 'ln1', content: '/info', sentAt: 1500 },
        { id: 'ln2', content: '[info] late', sentAt: 2500 },
      ],
    },
  });

  useAppStore.getState().rewindSessionBuffers(SID, 0);

  const state = useAppStore.getState();
  assert.deepEqual(state.userMessagesBySession[SID], []);
  assert.deepEqual(
    (state.localNoticesBySession[SID] ?? []).map((notice) => notice.content),
    ['/info'],
  );
});

test('rewind and fork leave local rows alone when the turn is not in the loaded view', (t) => {
  t.after(() => resetProductSessionViews());
  showProductTurns(SID, [['only turn', 1000]]);
  const notices = [{ id: 'ln1', content: '/info', sentAt: 1500 }];
  useAppStore.setState({ localNoticesBySession: { [SID]: notices } });

  useAppStore.getState().rewindSessionBuffers(SID, 5);
  useAppStore.getState().forkSessionBuffers(SID, 'child-session', 5);

  assert.equal(useAppStore.getState().localNoticesBySession[SID], notices);
  assert.equal(useAppStore.getState().localNoticesBySession['child-session'], undefined);
});

test('forkSessionBuffers copies local notices before the cut without adding user turns', (t) => {
  t.after(() => resetProductSessionViews());
  showProductTurns(SID, [
    ['real turn', 1000],
    ['later turn', 2000],
  ]);
  useAppStore.setState({
    userMessagesBySession: {
      [SID]: [{ id: 'provisional', content: 'pending', sentAt: 3000, operationId: 'op-3' }],
    },
    localNoticesBySession: {
      [SID]: [
        { id: 'ln1', content: '/history', sentAt: 1001 },
        { id: 'ln2', content: '[history] 1 user message(s)', sentAt: 1002 },
        { id: 'ln3', content: '/later', sentAt: 2001 },
      ],
    },
  });

  useAppStore.getState().forkSessionBuffers(SID, 'child-session', 0);

  const state = useAppStore.getState();
  assert.deepEqual(state.userMessagesBySession['child-session'], []);
  assert.deepEqual(
    (state.localNoticesBySession['child-session'] ?? []).map((notice) => notice.content),
    ['/history', '[history] 1 user message(s)'],
  );
});

test('upsertWorkflowRun exposes workflow event message as latest live message', () => {
  const store = useAppStore.getState();
  const payload: WorkflowEventPayload = {
    type: 'workflow_updated',
    sessionId: SID,
    surface: 'code',
    message: 'agent spawned: impact reviewer',
    snapshot: {
      runId: 'wf_live',
      workflowName: 'review',
      status: 'running',
      startedAt: '2026-06-21T00:00:00.000Z',
      updatedAt: '2026-06-21T00:00:05.000Z',
      items: [],
      counts: { pending: 0, running: 0, completed: 0, failed: 0, cancelled: 0, skipped: 0 },
      progress: {
        spawnedAgents: 1,
        finishedAgents: 0,
        activeAgents: 1,
        failedAgents: 0,
        stoppedAgents: 0,
      },
      latestMessage: 'stale snapshot message',
    },
  };

  store.upsertWorkflowRun(payload);

  const run = useAppStore.getState().workflowRuns.wf_live;
  assert.equal(run?.sessionId, SID);
  assert.equal(run?.surface, 'code');
  assert.equal(run?.latestMessage, 'agent spawned: impact reviewer');
});

test('removeWorkflowRun drops the run and its activity so a deleted run leaves the sidebar', () => {
  // Regression: workflow.delete succeeded on the main side but the renderer never removed the run —
  // seedWorkflowRuns is an additive covering merge and delete emits no push event, so the deleted
  // run stayed visible in the left sidebar / panels until app restart ("点删除删不掉").
  useAppStore.setState({
    workflowRuns: {
      wf_gone: {
        runId: 'wf_gone',
        workflowName: 'review',
        status: 'completed',
        startedAt: '2026-06-21T00:00:00.000Z',
        updatedAt: '2026-06-21T00:01:00.000Z',
        sessionId: SID,
        surface: 'code',
        items: [],
        counts: { pending: 0, running: 0, completed: 0, failed: 0, cancelled: 0, skipped: 0 },
        progress: {
          spawnedAgents: 0,
          finishedAgents: 0,
          activeAgents: 0,
          failedAgents: 0,
          stoppedAgents: 0,
        },
      },
      wf_keep: {
        runId: 'wf_keep',
        workflowName: 'audit',
        status: 'running',
        startedAt: '2026-06-21T00:00:00.000Z',
        updatedAt: '2026-06-21T00:02:00.000Z',
        sessionId: SID,
        surface: 'code',
        items: [],
        counts: { pending: 0, running: 1, completed: 0, failed: 0, cancelled: 0, skipped: 0 },
        progress: {
          spawnedAgents: 1,
          finishedAgents: 0,
          activeAgents: 1,
          failedAgents: 0,
          stoppedAgents: 0,
        },
      },
    },
    workflowActivityByRun: { wf_gone: [], wf_keep: [] },
  });

  useAppStore.getState().removeWorkflowRun('wf_gone');

  const state = useAppStore.getState();
  assert.equal(state.workflowRuns.wf_gone, undefined, 'deleted run is gone from store');
  assert.ok(state.workflowRuns.wf_keep, 'other runs are untouched');
  assert.equal(state.workflowActivityByRun.wf_gone, undefined, 'deleted run activity is purged');
  assert.ok('wf_keep' in state.workflowActivityByRun, 'other activity is untouched');

  // Removing an unknown run is a no-op that keeps referential identity (no needless re-render).
  const before = useAppStore.getState().workflowRuns;
  useAppStore.getState().removeWorkflowRun('wf_missing');
  assert.equal(useAppStore.getState().workflowRuns, before, 'unknown runId is a no-op');
});

test('appendWorkflowNotice keeps notices for current session before session list catches up', () => {
  useAppStore.setState({
    sessions: [],
    currentSessionId: SID,
    workflowNoticesBySession: {},
  });

  useAppStore.getState().appendWorkflowNotice(SID, '[workflow] agent spawned: reviewer');

  const notices = useAppStore.getState().workflowNoticesBySession[SID] ?? [];
  assert.equal(notices.length, 1);
  assert.equal(notices[0]?.content, '[workflow] agent spawned: reviewer');
});

test('appendWorkflowNotice keeps restored workflow notices before session list catches up', () => {
  useAppStore.setState({
    sessions: [],
    currentSessionId: null,
    workflowRuns: {
      wf_restored: {
        runId: 'wf_restored',
        workflowName: 'review',
        status: 'completed',
        startedAt: '2026-06-21T00:00:00.000Z',
        updatedAt: '2026-06-21T00:01:00.000Z',
        sessionId: SID,
        surface: 'code',
        items: [],
        counts: { pending: 0, running: 0, completed: 0, failed: 0, cancelled: 0, skipped: 0 },
        progress: {
          spawnedAgents: 0,
          finishedAgents: 0,
          activeAgents: 0,
          failedAgents: 0,
          stoppedAgents: 0,
        },
      },
    },
    workflowNoticesBySession: {},
  });

  useAppStore
    .getState()
    .appendWorkflowNotice(
      SID,
      '[workflow] completed: review',
      Date.parse('2026-06-21T00:01:00.000Z'),
    );

  const notices = useAppStore.getState().workflowNoticesBySession[SID] ?? [];
  assert.equal(notices.length, 1);
  assert.equal(notices[0]?.content, '[workflow] completed: review');
  assert.equal(notices[0]?.sentAt, Date.parse('2026-06-21T00:01:00.000Z'));
});

test('appendWorkflowNotice keeps one notice per key and replaces its content in place', () => {
  // Regression: an agent's summary evolves (excerpt → result), and workflow events replay
  // on restore/hot-reload. With a per-(status,body) key each evolution became a NEW notice,
  // so the same agent's summary showed up 2×+ (user report). Dedup now lives in the store
  // keyed on a stable per-agent key, and re-emission REPLACES the content in place.
  useAppStore.setState({ sessions: [], currentSessionId: SID, workflowNoticesBySession: {} });
  const store = useAppStore.getState();
  const KEY = 'item:run1:a1'; // stable per (run, item), independent of status/body

  store.appendWorkflowNotice(SID, '[workflow] agent summary excerpt: R\npartial', 1000, KEY);
  // Same content re-emitted → no-op.
  store.appendWorkflowNotice(SID, '[workflow] agent summary excerpt: R\npartial', 1000, KEY);
  // Evolved content, same key → replaced in place (still one notice, latest content, same id).
  store.appendWorkflowNotice(SID, '[workflow] agent summary: R\nfinal body', 9999, KEY);
  // Different agent → distinct notice:
  store.appendWorkflowNotice(SID, '[workflow] agent summary: R2', 1001, 'item:run1:a2');
  // Keyless callers keep append-always semantics:
  store.appendWorkflowNotice(SID, '[workflow] agent spawned: reviewer');

  const notices = useAppStore.getState().workflowNoticesBySession[SID] ?? [];
  assert.equal(notices.length, 3);
  const keyed = notices.filter((n) => n.key === KEY);
  assert.equal(keyed.length, 1);
  assert.equal(keyed[0]?.content, '[workflow] agent summary: R\nfinal body');
  // Position/timestamp preserved from first insert (replace is in place, not re-appended).
  assert.equal(keyed[0]?.sentAt, 1000);
  assert.equal(notices[0]?.key, KEY);
});
