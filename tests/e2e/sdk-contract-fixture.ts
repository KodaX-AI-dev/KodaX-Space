import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { writeFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import type { SpaceInstance } from './fixtures.js';
import { listenFetchableLoopback } from '../../apps/desktop/electron/loopback-http.js';
import { stopOwnedTestDaemon } from './fixture-daemon-cleanup.js';
import { registerFixtureProvider } from './sdk-provider-fixture.js';

interface ToolAction {
  readonly name: string;
  readonly input: Record<string, unknown>;
}
/** A scripted final reply, optionally preceded by streamed reasoning. */
interface ReplyAction {
  readonly text: string;
  readonly thinking?: string;
  /** Hold the response this long, keeping the request in flight (e.g. a visible compaction). */
  readonly delayMs?: number;
}
type PlanStep = ToolAction | ReplyAction;
export interface ContractRequest {
  readonly prompt: string;
  readonly model: string;
  readonly tools: string[];
  readonly results: string[];
}

interface WireRequest {
  model: string;
  messages: { role: string; content: unknown }[];
  tools?: { function?: { name?: string } }[];
}
export interface ContractOptions {
  /** Answers both standalone and cache-preserving SDK summary requests. */
  readonly summary?: ReplyAction;
}
interface FixtureState extends ContractOptions {
  plans: Readonly<Record<string, readonly PlanStep[]>>;
  requests: ContractRequest[];
  steps: Map<string, number>;
}

function contractPrompt(messages: WireRequest['messages'], state: FixtureState): string {
  const last = messages.findLastIndex((message) => message.role === 'user');
  const prompt = String(messages[last]?.content ?? '');
  // The SDK appends one-off reflection instructions as user messages after a tool.
  // Only resume an unfinished plan. A fixture explicitly keyed by this input always wins.
  if (messages[last - 1]?.role !== 'tool' || Object.hasOwn(state.plans, prompt)) return prompt;
  const reflection =
    /^\[Evidence Fact: [^\n]+\]\nVerify primary sources before concluding:/.test(prompt) ||
    /^\[Change Fact: [^\n]+\]\nInspect the full change before finishing:/.test(prompt);
  if (!reflection) return prompt;
  const prior = messages.slice(0, last).findLast((message) => message.role === 'user');
  const original = String(prior?.content ?? '');
  const step = state.steps.get(original);
  const plan = state.plans[original] ?? state.plans[childObjective(original)];
  return step !== undefined && plan?.[step] ? original : prompt;
}

function nextAction(wire: WireRequest, state: FixtureState) {
  const tools = (wire.tools ?? []).map((tool) => tool.function?.name ?? '');
  const prompt = contractPrompt(wire.messages, state);
  const index = state.steps.get(prompt) ?? 0;
  let action: PlanStep | undefined;
  if (tools.includes('emit_sidecar_verdict'))
    action = {
      name: 'emit_sidecar_verdict',
      input: { verdict: 'accept', reason: 'Local contract fixture.' },
    };
  // KodaX's background note reflection runs after root Runs; answer with no notes, unrecorded.
  else if (tools.includes('memory_reflect')) action = undefined;
  else if (tools.includes('commit_episode_learning_review'))
    action = {
      name: 'commit_episode_learning_review',
      input: {
        memoryPlan: { actions: [], warnings: [] },
      },
    };
  else {
    const results = wire.messages
      .filter((message) => message.role === 'tool')
      .map((message) => String(message.content));
    state.requests.push({ prompt, model: wire.model, tools, results });
    state.steps.set(prompt, index + 1);
    const summary =
      (tools.length === 0 && prompt.startsWith('<conversation>')) ||
      prompt.startsWith(
        'CRITICAL COMPACTION MODE: Respond with TEXT ONLY. Do NOT call any tools.\n\nSummarize ',
      );
    action =
      (state.plans[prompt] ?? state.plans[childObjective(prompt)])?.[index] ??
      (summary ? state.summary : undefined);
  }
  return { prompt, index, action };
}

/** Child and Workflow Agents get a generated task prompt; plans may key them by its objective. */
function childObjective(prompt: string): string {
  if (!prompt.startsWith('# Child Agent Task')) return '';
  return /\n## Objective\n([\s\S]*?)\n\n## /.exec(prompt)?.[1] ?? '';
}

async function respond(request: IncomingMessage, response: ServerResponse, state: FixtureState) {
  if (request.method === 'GET') {
    response.end(JSON.stringify({ data: [] }));
    return;
  }
  let body = '';
  for await (const chunk of request) body += String(chunk);
  const wire = JSON.parse(body) as WireRequest;
  const { prompt, index, action } = nextAction(wire, state);
  const tool = action && 'name' in action ? action : undefined;
  const reply = action && 'text' in action ? action : undefined;
  if (reply?.delayMs) await new Promise((resolve) => setTimeout(resolve, reply.delayMs));
  const deltas: Record<string, unknown>[] = tool
    ? [
        {
          tool_calls: [
            {
              index: 0,
              id: `contract-${index}`,
              type: 'function',
              function: { name: tool.name, arguments: JSON.stringify(tool.input) },
            },
          ],
        },
      ]
    : [
        ...(reply?.thinking ? [{ reasoning_content: reply.thinking }] : []),
        { content: reply?.text ?? `CONTRACT_DONE:${prompt}` },
      ];
  const chunk = (delta: Record<string, unknown>, last: boolean) =>
    `data: ${JSON.stringify({
      id: 'contract',
      object: 'chat.completion.chunk',
      model: wire.model,
      choices: [{ index: 0, delta, finish_reason: last ? (tool ? 'tool_calls' : 'stop') : null }],
      ...(last ? { usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } } : {}),
    })}\n\n`;
  response.writeHead(200, { 'content-type': 'text/event-stream' });
  response.end(
    deltas.map((delta, i) => chunk(delta, i === deltas.length - 1)).join('') + 'data: [DONE]\n\n',
  );
}

/** Deterministic model responses; tools, permissions and persistence run in the real SDK. */
export async function createContractProvider(
  plans: FixtureState['plans'],
  options: ContractOptions = {},
) {
  const requests: ContractRequest[] = [];
  const errors: string[] = [];
  const state: FixtureState = { ...options, plans, requests, steps: new Map() };
  const server = createServer((request, response) => {
    void respond(request, response, state).catch((error) => {
      errors.push(String(error));
      response.writeHead(500);
      response.end('Contract fixture failed');
    });
  });
  const address = await listenFetchableLoopback(server, AbortSignal.timeout(2_000));
  return {
    url: `http://127.0.0.1:${address.port}/v1`,
    requests,
    errors,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await writeFile(
        test.info().outputPath('contract-provider.json'),
        JSON.stringify({ requests, errors }, null, 2),
      );
    },
  };
}

/** Route a launched Space's sends through the real Host to a deterministic local model. */
export async function useContractProvider(
  space: SpaceInstance,
  plans: FixtureState['plans'] = {},
  options: ContractOptions = {},
) {
  const provider = await createContractProvider(plans, options);
  try {
    await registerFixtureProvider(space.page, provider.url);
    return provider;
  } catch (error) {
    await provider.close();
    throw error;
  }
}

export async function restartIsolatedHost(space: SpaceInstance) {
  const connection = () =>
    space.page.evaluate(async () => {
      const reply = await window.kodaxSpace!.invoke('runtime.profileSnapshot', undefined);
      if (!reply.ok) throw new Error(reply.error.message);
      return reply.data.connection;
    });
  const before = await connection();
  expect(await stopOwnedTestDaemon(space.testDataDir)).toBe(true);
  let after = before;
  try {
    await expect
      .poll(
        async () => {
          after = await connection();
          return after.state === 'ready' && after.runtimeId !== before.runtimeId;
        },
        { timeout: 45_000 },
      )
      .toBe(true);
  } finally {
    await writeFile(
      test.info().outputPath('host-restart.json'),
      JSON.stringify({ before, after }, null, 2),
    );
  }
  return after;
}
