import assert from 'node:assert/strict';
import test from 'node:test';
import { getSessionRuntimeStore } from '../session-runtime-store.js';
import { partnerContextBroker } from '../partner-context-broker.js';
import { partnerSourceStore } from '../partner-source-store.js';
import { partnerKnowledgeFeatures } from '../partner-knowledge-features.js';
import {
  partnerHostToolDefinitions,
  partnerInputPrompt,
  partnerSessionPolicy,
} from './partner-host-tools.js';
import {
  spaceHostToolDescriptors,
  spaceHostToolLease,
  type HostSessionReader,
} from './space-host-tools.js';
import { getSpaceExpertCatalog } from '../../space-extensions/runtime.js';

/** A v2 Host double that answers only the Session, settings and Run reads host tools make. */
function hostReader(
  session: Record<string, unknown>,
  settings: Record<string, unknown> = {},
): HostSessionReader {
  const client = {
    call: async (method: string) => {
      if (method === 'session.get') return { session, phase: 'idle' };
      if (method === 'session.settings.get')
        return { settings, revision: '0', workModeLocked: false };
      if (method === 'run.get') return { run: { sessionId: session.id } };
      throw new Error(`unexpected v2 call ${method}`);
    },
  } as unknown as Awaited<ReturnType<HostSessionReader>>;
  return async () => client;
}

const writer = (skillRef = 'draft-response', useSkill?: boolean) => ({
  partnerExpert: {
    extensionId: 'partner.library',
    extensionVersion: '1.0.0',
    ...(useSkill === undefined ? {} : { useSkill }),
    expert: {
      id: 'writer',
      revision: 1,
      name: 'Writer',
      description: 'Draft replies',
      prompt: 'Preserve the evidence.',
      starterTasks: [],
      skillRef,
    },
  },
});

test('a Partner Session makes decks, documents and workbooks, and a Coder Session is lent none of it', () => {
  const partner = partnerHostToolDefinitions().map((tool) => tool.name);
  const everywhere = spaceHostToolDescriptors().map((tool) => tool.name);
  for (const name of [
    ...['list_assets', 'create_slides', 'read_slides', 'update_slides'],
    ...['create_doc', 'read_doc', 'update_doc'],
    ...['create_sheet', 'read_sheet', 'update_sheet'],
    ...['create_board', 'read_board', 'update_board'],
  ]) {
    assert.ok(partner.includes(name), name);
    assert.ok(!everywhere.includes(name), name);
  }
});

test('a contradictory persisted Coder identity cannot receive the Partner preset', async () => {
  for (const identity of [
    { surface: 'code', profileId: 'kodax-space.partner', tag: 'partner' },
    { surface: 'partner', profileId: 'kodax-space.coder', tag: 'partner' },
    { surface: 'partner', tag: 'code' },
  ]) {
    const host = hostReader({ id: 'conflict', workspaceRoot: '/workspace', ...identity });
    await assert.rejects(partnerSessionPolicy(host, 'conflict'), /identity changed/);
    await assert.rejects(partnerInputPrompt(host, 'conflict', 'q'), /identity changed/);
  }
});

test('the committed expert becomes the Session preset with its default method', async (t) => {
  t.mock.method(getSessionRuntimeStore(), 'read', async () => writer());
  t.mock.method(getSpaceExpertCatalog(), 'requireAvailable', async () => undefined);
  t.mock.method(partnerSourceStore, 'list', async () => []);
  const policy = await partnerSessionPolicy(
    hostReader({ id: 'default-method', surface: 'partner', workspaceRoot: '/workspace' }),
    'default-method',
  );
  assert.equal(policy.agentProfile?.surface, 'partner');
  assert.match(policy.agentProfile?.instructions ?? '', /Preserve the evidence/);
  assert.deepEqual(policy.defaultSkill, { name: 'draft-response' });
  assert.equal(policy.interactions, 'wait');
  assert.equal(policy.tools, undefined);
});

test('the Partner rubric with the expert checks is the Session verification standard', async (t) => {
  const check = `Cite every figure. ${'x'.repeat(480)}`;
  const expert = writer();
  t.mock.method(getSessionRuntimeStore(), 'read', async () => ({
    partnerExpert: {
      ...expert.partnerExpert,
      expert: {
        ...expert.partnerExpert.expert,
        workflow: { inputs: ['brief'], deliverables: ['reply'], qualityChecks: [check] },
      },
    },
  }));
  t.mock.method(getSpaceExpertCatalog(), 'requireAvailable', async () => undefined);
  t.mock.method(partnerSourceStore, 'list', async () => []);
  const policy = await partnerSessionPolicy(
    hostReader({ id: 'rubric', surface: 'partner', workspaceRoot: '/workspace' }),
    'rubric',
  );
  assert.equal(policy.verification?.rubricFamily, 'partner-research');
  assert.ok(policy.verification?.requiredChecks?.includes('source-faithfulness'));
  const expertCriterion = policy.verification?.criteria?.find((c) => c.id === 'expert-check-1');
  assert.equal(expertCriterion?.description, check);
  assert.ok((expertCriterion?.label.length ?? 0) <= 256, 'the Host caps a criterion label');
});

test('an expert used without its Skill leaves the default method unset', async (t) => {
  t.mock.method(getSessionRuntimeStore(), 'read', async () => writer('draft-response', false));
  t.mock.method(getSpaceExpertCatalog(), 'requireAvailable', async () => undefined);
  t.mock.method(partnerSourceStore, 'list', async () => []);
  const policy = await partnerSessionPolicy(
    hostReader({ id: 'no-skill', surface: 'partner', workspaceRoot: '/workspace' }),
    'no-skill',
  );
  assert.equal(policy.defaultSkill, undefined);
});

test('evidence goes with the input as one reference entry within the Host prompt limit', async (t) => {
  t.mock.method(getSessionRuntimeStore(), 'read', async () => undefined);
  const asked: { maxChars?: number }[] = [];
  t.mock.method(partnerContextBroker, 'retrieve', async (input: { maxChars?: number }) => {
    asked.push(input);
    return { overlay: `${'line of evidence\n'.repeat(600)}`, trace: {}, citationIds: [] };
  });
  const host = hostReader({ id: 'evidence', surface: 'partner', workspaceRoot: '/workspace' });
  const prompt = await partnerInputPrompt(host, 'evidence', 'what changed?');
  if (!partnerKnowledgeFeatures.automaticRecall) return assert.equal(prompt, undefined);
  assert.equal(asked[0]!.maxChars, 8_000);
  assert.equal(prompt?.context?.length, 1);
  assert.equal(prompt?.context?.[0]?.key, 'partner-evidence');
  assert.equal(prompt?.context?.[0]?.kind, 'reference');
  assert.ok((prompt?.context?.[0]?.text.length ?? 0) <= 8_000);
});

test('no recalled evidence sends no prompt', async (t) => {
  t.mock.method(getSessionRuntimeStore(), 'read', async () => undefined);
  t.mock.method(partnerContextBroker, 'retrieve', async () => null);
  const host = hostReader({ id: 'none', surface: 'partner', workspaceRoot: '/workspace' });
  assert.equal(await partnerInputPrompt(host, 'none', 'hello'), undefined);
});

test('read-only connector tools keep Plan eligibility and use the Partner run context', async () => {
  const host = hostReader(
    { id: 's', surface: 'partner', workspaceRoot: '/workspace' },
    { permissionMode: 'plan' },
  );
  const lease = spaceHostToolLease(host, [
    {
      name: 'connector_read',
      description: 'Read selected mail',
      input_schema: { type: 'object' },
      sideEffect: 'reads-network',
      planModeAllowed: true,
      handler: async (_input, context) =>
        context?.agentProfile?.surface === 'partner' && context.taskSurface === 'plan'
          ? 'read-ok'
          : 'wrong-context',
    },
  ]);
  assert.equal(lease.tools.find((tool) => tool.name === 'connector_read')?.sideEffect, 'none');
  const controller = new AbortController();
  const answer = await lease.answer(
    {
      callId: 'call',
      toolCallId: 'tc_correlated_1',
      tool: 'connector_read',
      sessionId: 's',
      runId: 'r',
      input: {},
    } as Parameters<typeof lease.answer>[0],
    { signal: controller.signal },
  );
  assert.equal((answer as { content: string }).content, 'read-ok');

  // FEATURE_337: aborted lease.cancel signal stops the host tool cleanly with isError: true
  const aborted = new AbortController();
  aborted.abort();
  const cancelled = await lease.answer(
    {
      callId: 'call-cancelled',
      tool: 'connector_read',
      sessionId: 's',
      runId: 'r',
      input: {},
    } as Parameters<typeof lease.answer>[0],
    { signal: aborted.signal },
  );
  assert.equal((cancelled as { isError?: boolean }).isError, true);
});

test('spaceHostToolLease forwards rev 11 serialScope, outputSchema, and haltSerialScope', async () => {
  const host = hostReader(
    { id: 's-rev11', surface: 'code', workspaceRoot: '/workspace' },
    { permissionMode: 'auto' },
  );
  const outputSchema = {
    type: 'object',
    properties: { ok: { type: 'boolean' } },
    required: ['ok'],
  };
  const lease = spaceHostToolLease(host, [
    {
      name: 'stateful_probe',
      description: 'Stateful rev 11 probe tool',
      input_schema: { type: 'object' },
      outputSchema,
      serialScope: 'probe.device',
      sideEffect: 'mutates-state',
      handler: async () => ({
        content: 'fatal state mismatch',
        isError: true,
        haltSerialScope: true,
      }),
    },
  ]);
  const descriptor = lease.tools.find((tool) => tool.name === 'stateful_probe');
  assert.equal(descriptor?.serialScope, 'probe.device');
  assert.deepEqual(descriptor?.outputSchema, outputSchema);

  const answer = await lease.answer(
    {
      callId: 'call-rev11',
      tool: 'stateful_probe',
      sessionId: 's-rev11',
      runId: 'r-rev11',
      input: {},
    } as Parameters<typeof lease.answer>[0],
    { signal: new AbortController().signal },
  );
  assert.deepEqual(answer, {
    content: 'fatal state mismatch',
    isError: true,
    haltSerialScope: true,
  });
});
