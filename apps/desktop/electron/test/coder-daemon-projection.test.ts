import assert from 'node:assert/strict';
import test from 'node:test';

import type { SpaceCoderConnectionProjectionT } from '@kodax-space/space-ipc-schema';
import {
  projectHostInteractions,
  projectRuntimeProfile,
  type HostDocumentRun,
  type HostDocumentSession,
  type HostInteraction,
} from '../kodax/runtime/coder-daemon-projection.js';
import { runtimeConnectionSemanticallyEqual } from '../kodax/runtime-host-adapter.js';

type HostPermissionInteraction = Extract<HostInteraction, { readonly kind: 'permission' }>;
type HostQuestionInteraction = Extract<HostInteraction, { readonly kind: 'question' }>;

const docSession = (
  fields: Partial<HostDocumentSession> & Pick<HostDocumentSession, 'id'>,
): HostDocumentSession => ({
  title: 'Session',
  archived: false,
  messageCount: 0,
  createdAt: 0,
  ...fields,
});

const docRun = (fields: HostDocumentRun): HostDocumentRun => ({ ...fields });

test('Runtime connection equality ignores refresh timestamps but detects authority changes', () => {
  const connection: SpaceCoderConnectionProjectionT = {
    state: 'ready',
    changedAt: 1,
    stale: false,
    runtimeId: 'rt_1',
    profile: 'coder',
    capabilities: [{ id: 'runtime.live.observe', version: 1, available: true }],
  };

  assert.equal(
    runtimeConnectionSemanticallyEqual(connection, { ...connection, changedAt: 2 }),
    true,
  );
  assert.equal(
    runtimeConnectionSemanticallyEqual(connection, {
      ...connection,
      runtimeId: 'rt_2',
      changedAt: 2,
    }),
    false,
  );
  assert.equal(
    runtimeConnectionSemanticallyEqual(connection, {
      ...connection,
      capabilities: [{ id: 'runtime.live.observe', version: 2, available: true }],
      changedAt: 2,
    }),
    false,
  );
  assert.equal(
    runtimeConnectionSemanticallyEqual(connection, {
      ...connection,
      changedAt: 2,
      integrations: { state: 'healthy', domains: [] },
    }),
    false,
  );
});

const running = docRun({
  id: 'run_active',
  sessionId: 's_code',
  phase: 'running',
});

const queued = docRun({
  id: 'run_queued',
  sessionId: 's_code',
  phase: 'queued',
});

const permission: HostPermissionInteraction = {
  kind: 'permission',
  id: 'permission_1',
  sessionId: 's_code',
  runId: 'run_active',
  createdAt: Date.parse('2026-07-14T08:02:00.000Z'),
  request: {
    toolCallId: 'tool_1',
    toolName: 'bash',
    reason: 'Run tests',
    risk: 'high',
    inputPreview: JSON.stringify({
      command: 'npm test',
      description: 'Run the project test suite',
      apiKey: 'should-not-render',
    }),
    executionCwd: 'C:\\repo',
    grantSuggestions: [
      { id: 'session_scope', kind: 'session', label: 'Allow this exact command for this task' },
      {
        id: 'persistent_scope',
        kind: 'persistent',
        label: 'Always allow this exact command: npm test',
      },
    ],
  },
};

const askUser: HostQuestionInteraction = {
  kind: 'question',
  id: 'input_1',
  sessionId: 's_code',
  runId: 'run_active',
  createdAt: Date.parse('2026-07-14T08:03:00.000Z'),
  expiresAt: Date.parse('2026-07-14T08:08:00.000Z'),
  request: {
    question: 'Pick a strategy',
    options: [{ label: 'Safe', value: 'safe', description: 'Prefer the conservative path.' }],
  },
};

interface PermissionFixture {
  readonly interactions: readonly HostInteraction[];
  readonly executionCwd?: string;
}

const interactionsOf = (fixture: PermissionFixture) => ({
  interactions: projectHostInteractions(fixture.interactions, 's_code', fixture.executionCwd),
});

test('permission projection uses sanitized description, assessed risk, and settings cwd as fallbacks', () => {
  const fallbackObservation: PermissionFixture = {
    executionCwd: 'C:\\fallback-project',
    interactions: [
      {
        kind: 'permission',
        id: 'permission_fallback',
        sessionId: 's_code',
        runId: 'run_active',
        createdAt: Date.parse('2026-07-14T08:02:00.000Z'),
        request: {
          toolCallId: 'tool_fallback',
          toolName: 'bash',
          inputPreview: JSON.stringify({
            command: 'python -c "print(1)"',
            description: 'Inspect\u202e Python environment',
          }),
        },
      },
    ],
  };

  const projected = interactionsOf(fallbackObservation);
  const interaction = projected.interactions[0];
  assert.equal(interaction?.kind, 'permission');
  if (interaction?.kind === 'permission') {
    assert.equal(interaction.request.reason, 'Inspect Python environment');
    assert.equal(interaction.request.risk, 'medium');
    assert.equal(interaction.request.toolCall.operation, 'execute');
    assert.equal(interaction.request.toolCall.executionCwd, 'C:\\fallback-project');
    assert.equal(interaction.request.toolCall.input?.command, 'python -c "print(1)"');
  }
});

test('plan approval retains the full Host plan and exact request identity without a preview', () => {
  const plan = '# Final plan\n' + 'Review this step before approval.\n'.repeat(300) + 'END OF PLAN';
  const projected = interactionsOf({
    interactions: [
      {
        kind: 'permission',
        id: 'plan-approval',
        sessionId: 's_code',
        runId: 'run_active',
        createdAt: Date.parse('2026-10-20T01:00:00.000Z'),
        request: {
          toolName: 'exit_plan_mode',
          plan,
        },
      },
    ],
  });
  const interaction = projected.interactions[0];
  assert.equal(interaction?.kind, 'permission');
  if (interaction?.kind !== 'permission') throw new Error('Expected plan approval');
  assert.equal(interaction.request.reqId, 'plan-approval');
  assert.equal('plan' in interaction.request && interaction.request.plan, plan);
  assert.equal(interaction.request.allowAlwaysScope, undefined);
});

test('permission projection never offers a persistent grant for dangerous commands', () => {
  const dangerousObservation: PermissionFixture = {
    interactions: [
      {
        ...permission,
        id: 'permission_dangerous',
        request: {
          ...permission.request,
          inputPreview: JSON.stringify({ command: 'rm -rf /' }),
        },
      },
    ],
  };

  const projected = interactionsOf(dangerousObservation);
  const interaction = projected.interactions[0];
  assert.equal(interaction?.kind, 'permission');
  if (interaction?.kind === 'permission') {
    assert.equal(interaction.request.risk, 'danger');
    assert.equal(interaction.request.allowAlwaysScope, undefined);
  }
});

test('permission projection keeps each asking extension and its own reason, even for dangerous commands', () => {
  const asked: PermissionFixture = {
    interactions: [
      {
        ...permission,
        id: 'permission_extension_ask',
        request: {
          ...permission.request,
          inputPreview: JSON.stringify({ command: 'rm -rf /' }),
          extensionAsks: [{ extension: 'sandbox ', reason: 'Recursive delete needs approval' }],
        },
      },
    ],
  };

  const interaction = interactionsOf(asked).interactions[0];
  assert.equal(interaction?.kind, 'permission');
  if (interaction?.kind !== 'permission') throw new Error('Expected permission');
  assert.equal(interaction.request.risk, 'danger');
  assert.deepEqual(interaction.request.extensionAsks, [
    { extension: 'sandbox', reason: 'Recursive delete needs approval' },
  ]);
});

test('a one-call request shows the Runtime reason, even for deleting an important folder', () => {
  const reason =
    'Recursive deletion of `~` removes the project, the home directory or a top-level folder, and cannot be undone.';
  const asked: PermissionFixture = {
    interactions: [
      {
        ...permission,
        id: 'permission_one_call',
        request: {
          ...permission.request,
          reason,
          inputPreview: JSON.stringify({ command: 'rm -rf ~' }),
          grantSuggestions: [],
        },
      },
    ],
  };

  const interaction = interactionsOf(asked).interactions[0];
  assert.equal(interaction?.kind, 'permission');
  if (interaction?.kind !== 'permission') throw new Error('Expected permission');
  assert.equal(interaction.request.risk, 'danger');
  assert.equal(interaction.request.reason, reason);
  assert.equal(interaction.request.allowAlwaysScope, undefined);
});

test('permission projection hides Always allow when Runtime omits a persistent suggestion', () => {
  const sessionOnlyObservation: PermissionFixture = {
    interactions: [
      {
        ...permission,
        id: 'permission_session_only',
        request: {
          ...permission.request,
          grantSuggestions: permission.request.grantSuggestions
            ? [permission.request.grantSuggestions[0]!]
            : [],
        },
      },
    ],
  };

  const projected = interactionsOf(sessionOnlyObservation);
  const interaction = projected.interactions[0];
  assert.equal(interaction?.kind, 'permission');
  if (interaction?.kind === 'permission') {
    assert.equal(interaction.request.allowAlwaysScope, undefined);
  }
});

test('permission projection does not parse oversized daemon previews', () => {
  const oversizedPreview = JSON.stringify({ command: 'x'.repeat(9_000) });
  const oversizedObservation: PermissionFixture = {
    interactions: [
      {
        ...permission,
        id: 'permission_oversized',
        request: {
          ...permission.request,
          inputPreview: oversizedPreview,
        },
      },
    ],
  };

  const projected = interactionsOf(oversizedObservation);
  const interaction = projected.interactions[0];
  assert.equal(interaction?.kind, 'permission');
  if (interaction?.kind === 'permission') {
    assert.equal(interaction.request.toolCall.input?.command, undefined);
    assert.equal(interaction.request.toolCall.input?.__truncated, true);
    assert.equal(
      interaction.request.toolCall.input?._inputPreview,
      `[OMITTED: oversized permission input preview (${(oversizedPreview.length / 1024).toFixed(1)} KB)]`,
    );
  }
});

test('permission projection recovers bounded display fields from a truncated object preview', () => {
  const targetPath = 'C:\\workspace\\demo.html';
  const truncatedInputPreview =
    `${JSON.stringify({ path: targetPath }).slice(0, -1)},` +
    '"content":"<!DOCTYPE html><html><body>unterminated';
  const truncatedObservation: PermissionFixture = {
    interactions: [
      {
        ...permission,
        id: 'permission_truncated_object',
        request: {
          ...permission.request,
          toolName: 'write',
          inputPreview: truncatedInputPreview,
        },
      },
    ],
  };

  const projected = interactionsOf(truncatedObservation);
  const interaction = projected.interactions[0];
  assert.equal(interaction?.kind, 'permission');
  if (interaction?.kind === 'permission') {
    assert.equal(interaction.request.toolCall.operation, 'write');
    assert.equal(interaction.request.toolCall.input?.path, targetPath);
    assert.equal(interaction.request.toolCall.input?.content, undefined);
    assert.equal(interaction.request.toolCall.input?.__truncated, true);
    assert.equal(
      interaction.request.toolCall.input?._inputPreview,
      `[PARTIAL: recovered display fields from truncated permission input preview (${truncatedInputPreview.length} chars)]`,
    );
  }
});

test('truncated preview recovery stays top-level and preserves command redaction', () => {
  const secretCommand = 'curl -H "Authorization: Bearer private-token" https://example.test';
  const safePrefix =
    `${JSON.stringify({ command: secretCommand }).slice(0, -1)},` + '"content":"unterminated';
  const misleadingNestedPrefix =
    '{"content":"escaped \\"path\\":\\"C:\\\\secret.txt\\" remains unterminated';
  const truncatedObservation: PermissionFixture = {
    interactions: [
      {
        ...permission,
        id: 'permission_recovered_command',
        request: { ...permission.request, inputPreview: safePrefix },
      },
      {
        ...permission,
        id: 'permission_misleading_nested',
        request: {
          ...permission.request,
          toolName: 'write',
          inputPreview: misleadingNestedPrefix,
        },
      },
    ],
  };

  const projected = interactionsOf(truncatedObservation);
  const [recovered, misleading] = projected.interactions;
  assert.equal(recovered?.kind, 'permission');
  assert.equal(misleading?.kind, 'permission');
  if (recovered?.kind === 'permission') {
    assert.equal(
      recovered.request.toolCall.input?.command,
      'curl -H "Authorization: [REDACTED]" https://example.test',
    );
  }
  if (misleading?.kind === 'permission') {
    assert.equal(misleading.request.toolCall.input?.path, undefined);
    assert.equal(
      misleading.request.toolCall.input?._inputPreview,
      '[OMITTED: invalid permission input preview]',
    );
    assert.equal(JSON.stringify(misleading.request.toolCall.input).includes('secret.txt'), false);
  }
});

test('permission projection omits non-object previews and marks truncated objects', () => {
  const malformedObservation: PermissionFixture = {
    interactions: [
      {
        ...permission,
        id: 'permission_non_object',
        request: {
          ...permission.request,
          inputPreview: JSON.stringify('bare-secret-value'),
        },
      },
      {
        ...permission,
        id: 'permission_many_keys',
        request: {
          ...permission.request,
          inputPreview: JSON.stringify(
            Object.fromEntries(Array.from({ length: 300 }, (_, index) => [`key-${index}`, index])),
          ),
        },
      },
    ],
  };

  const projected = interactionsOf(malformedObservation);
  const [nonObject, manyKeys] = projected.interactions;
  assert.equal(nonObject?.kind, 'permission');
  assert.equal(manyKeys?.kind, 'permission');
  if (nonObject?.kind === 'permission') {
    assert.equal(
      nonObject.request.toolCall.input?._inputPreview,
      '[OMITTED: non-object permission input preview]',
    );
    assert.equal(
      JSON.stringify(nonObject.request.toolCall.input).includes('bare-secret-value'),
      false,
    );
  }
  if (manyKeys?.kind === 'permission') {
    assert.equal(Object.keys(manyKeys.request.toolCall.input ?? {}).length, 128);
    assert.equal(manyKeys.request.toolCall.input?.__truncated, true);
  }
});

test('profile projection preserves both surfaces and attributes active/queued runs', () => {
  const projection = projectRuntimeProfile({
    runtimeId: 'rt_shared',
    profile: 'coder',
    document: {
      sessions: [
        docSession({
          id: 's_code',
          title: 'Coder',
          gitRoot: 'C:\\repo',
          surface: 'code',
          createdAt: Date.parse('2026-07-14T07:59:00.000Z'),
          messageCount: 2,
        }),
        docSession({
          id: 's_partner',
          title: 'Partner',
          surface: 'partner',
          createdAt: Date.parse('2026-07-14T07:58:00.000Z'),
          messageCount: 2,
        }),
        docSession({
          id: 's_tag_only_partner',
          title: 'Legacy Partner',
          tag: 'partner',
          createdAt: Date.parse('2026-07-14T07:57:00.000Z'),
          messageCount: 2,
        }),
        docSession({
          id: 's_profile_partner',
          title: 'Profile Partner',
          profileId: 'kodax-space.partner',
          createdAt: Date.parse('2026-07-14T07:56:00.000Z'),
          messageCount: 2,
        }),
      ],
      runs: [running, queued],
      interactions: [
        permission,
        { ...permission, id: 'permission_partner', sessionId: 's_tag_only_partner' },
        askUser,
        { ...askUser, id: 'input_partner', sessionId: 's_profile_partner' },
      ],
    },
    cursor: 41,
    projectionRevision: 7,
    changedAt: 100,
    capabilities: [{ id: 'runtime.daemon', version: 1, available: true }],
    integrations: {
      state: 'degraded',
      domains: [
        {
          domain: 'extensions',
          path: 'C:\\Users\\you\\.kodax\\integrations\\extensions.json',
          source: 'user',
          watching: true,
          diagnostic: {
            code: 'activation-failed',
            message: 'Extension activation failed; last-known-good paths remain active.',
            time: '2026-07-29T08:00:00.000Z',
          },
        },
      ],
    },
  });

  assert.deepEqual(
    projection.sessions.map((session) => session.sessionId),
    ['s_code', 's_partner', 's_tag_only_partner', 's_profile_partner'],
  );
  assert.equal(projection.sessions[0]?.activeRun?.runId, 'run_active');
  assert.deepEqual(
    projection.sessions[0]?.queuedRuns.map((run) => run.runId),
    ['run_queued'],
  );
  assert.equal(projection.interactions.length, 4);
  assert.deepEqual(
    projection.interactions.map((interaction) => interaction.request.sessionId),
    ['s_code', 's_tag_only_partner', 's_code', 's_profile_partner'],
  );
  assert.deepEqual(projection.connection.integrations, {
    state: 'degraded',
    domains: [
      {
        domain: 'extensions',
        path: 'C:\\Users\\you\\.kodax\\integrations\\extensions.json',
        source: 'user',
        watching: true,
        diagnostic: {
          code: 'activation-failed',
          message: 'Extension activation failed; last-known-good paths remain active.',
          time: Date.parse('2026-07-29T08:00:00.000Z'),
        },
      },
    ],
  });
});

test('profile projection retains verified Coder activity omitted from the bounded recent list', () => {
  const omittedRunning = docRun({
    id: 'run_omitted_active',
    sessionId: 's_omitted_active',
    phase: 'running',
  });
  const projection = projectRuntimeProfile({
    runtimeId: 'rt_shared',
    profile: 'coder',
    document: {
      sessions: [
        docSession({
          id: 's_recent_idle',
          title: 'Recent idle',
          surface: 'code',
          createdAt: Date.parse('2026-07-14T08:09:00.000Z'),
          messageCount: 2,
        }),
      ],
      runs: [omittedRunning],
      interactions: [],
    },
    verifiedOutOfPageSessionIds: new Set(['s_omitted_active']),
    cursor: 42,
    projectionRevision: 8,
    changedAt: 101,
    capabilities: [{ id: 'runtime.daemon', version: 1, available: true }],
  });

  assert.deepEqual(
    projection.sessions.map((session) => session.sessionId),
    ['s_recent_idle', 's_omitted_active'],
  );
  assert.equal(projection.sessions[1]?.activeRun?.runId, 'run_omitted_active');
});

test('profile projection fails closed for unverified active Sessions outside the recent list', () => {
  const projection = projectRuntimeProfile({
    runtimeId: 'rt_shared',
    profile: 'coder',
    document: {
      sessions: [
        docSession({
          id: 's_recent_idle',
          title: 'Recent idle',
          surface: 'code',
          createdAt: Date.parse('2026-07-14T08:09:00.000Z'),
          messageCount: 2,
        }),
      ],
      runs: [
        docRun({
          id: 'run_unknown_active',
          sessionId: 's_unknown_active',
          phase: 'running',
        }),
      ],
      interactions: [],
    },
    cursor: 43,
    projectionRevision: 9,
    changedAt: 102,
    capabilities: [{ id: 'runtime.daemon', version: 1, available: true }],
  });

  assert.deepEqual(
    projection.sessions.map((session) => session.sessionId),
    ['s_recent_idle'],
  );
});
