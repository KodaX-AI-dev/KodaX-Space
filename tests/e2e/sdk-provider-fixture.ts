import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { runIsolatedSdkProbe } from './sdk-runtime-probe.js';
import { randomUUID } from 'node:crypto';
import type { ClientExitReceipt } from '@kodax-ai/kodax/client';
import { expect, test, type Page } from '@playwright/test';
import type {
  ChannelOutput,
  IpcError,
  IpcResult,
  SessionProductView,
} from '@kodax-space/space-ipc-schema';
import { launchSpace, type LaunchSpaceOptions, type SpaceInstance } from './fixtures.js';
import { listenFetchableLoopback } from '../../apps/desktop/electron/loopback-http.js';
import { readProductItemText } from '../../apps/desktop/renderer/src/lib/productItemContent.js';

export const FINALIZED_E2E_PLAN =
  'Complete approved plan\n' +
  'Preserve ownership and verify results.\n'.repeat(300) +
  'END_OF_FINALIZED_PLAN';

interface WireMessage {
  role: string;
  content?: unknown;
  tool_calls?: { id: string }[];
  tool_call_id?: string;
}

async function attachSdkEvidence(name: string, value: unknown): Promise<void> {
  const file = test.info().outputPath(`${randomUUID()}-${name}`);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(value));
  await test.info().attach(name, { path: file, contentType: 'application/json' });
}

const HISTORY_PROBE_PROGRAM = `
  const id = process.env.SPACE_HISTORY_PROBE_SESSION;
  async function read() {
    try {
      const p = await client.call('history.read', {sessionId:id, limit:150});
      return {ok:true,revision:p.revision,itemCount:p.items.length};
    } catch(e) { return {ok:false,code:e.kodaxCode,message:e.message}; }
  }
    const before = await read();
    const refreshes = [];
    for (let i = 0; i < 3; i++) {
      let load;
      try { await client.call('session.get', {sessionId:id}); load = 'loaded'; } catch(e) {load = {code:e.kodaxCode,message:e.message};}
      const after = await read();
      refreshes.push({load,after});
      if (after.ok) break;
    }
    const observation = await client.observeSession(id,{onView() {}});
    await observation.close();
    process.stdout.write(JSON.stringify({before,refreshes,afterObservation:await read()}));
`;

async function probeIndependentHistory(space: SpaceInstance, sessionId: string): Promise<void> {
  await attachSdkEvidence(
    'space-product-before-history-probe.json',
    await space.page.evaluate(
      (sessionId) => window.kodaxSpace!.invoke('session.productSnapshot', { sessionId }),
      sessionId,
    ),
  );
  const { stdout } = await runIsolatedSdkProbe(
    space,
    HISTORY_PROBE_PROGRAM,
    { SPACE_HISTORY_PROBE_SESSION: sessionId },
    20_000,
  );
  await attachSdkEvidence('independent-history-probe.json', JSON.parse(stdout));
  await attachSdkEvidence(
    'space-history-after-independent-load.json',
    await space.page.evaluate(
      (sessionId) =>
        window.kodaxSpace!.invoke('session.history', {
          sessionId,
          requestId: crypto.randomUUID(),
          expectedSurface: 'code',
        }),
      sessionId,
    ),
  );
}

const DOC_FIXTURE = {
  outline: {
    markdown:
      '# Quarterly report\n\n{small}Marketing, for the board\n\n> [!INFO] Revenue is 2.2% over target.',
    style: 'report',
    outline: [
      { heading: 'Results', about: 'Revenue by channel' },
      { heading: 'What went well', about: 'Two things' },
      { heading: 'Next steps', about: 'Three steps' },
    ],
  },
  sections: [
    'Revenue came to **27.6 million**, and online is catching up with the stores.\n\n| Channel | Q2 | Q3 |\n| --- | ---: | ---: |\n| Stores | 1302 | 1246 |\n| Online | 842 | 1019 |\n\n```chart\n{"chart":"bar","categories":["Q2","Q3"],"series":[{"name":"Stores","values":[1302,1246]},{"name":"Online","values":[842,1019]}],"caption":"Revenue by channel"}\n```',
    'New members were up by a third.\n\n- Live shows found their rhythm\n- Returns went down',
    '1. Move the budget online\n2. Find out why stores fell\n3. Prepare the gift boxes',
  ],
};
const SHEET_FIXTURE = {
  plan: {
    title: 'Launch budget',
    style: 'green',
    plan: [
      {
        ...{ name: 'Items', about: 'Every cost' },
        columns: [{ name: 'Item' }, { name: 'Channel' }, { name: 'Planned' }, { name: 'Actual' }],
      },
      {
        name: 'By channel',
        about: 'Summed up',
        columns: [{ name: 'Channel' }, { name: 'Actual' }],
      },
    ],
  },
  tables: [
    [
      {
        op: 'table',
        columns: [
          { name: 'Item' },
          { name: 'Channel', options: ['Online', 'Events'] },
          { name: 'Planned', format: 'dollar0' },
          { name: 'Actual', format: 'dollar0' },
          { name: 'Difference', format: 'change' },
          { name: 'Paid', check: true },
        ],
        rows: [
          ['Ads', 'Online', 9000, 8400, '=C2-D2', false],
          ['Creators', 'Online', 6000, 6750, '=C3-D3', false],
          ['Venue', 'Events', 5000, 4200, '=C4-D4', true],
        ],
        total: ['Total', '', '=SUM(C2:C4)', '=SUM(D2:D4)', '=C5-D5'],
      },
      {
        op: 'rule',
        rule: {
          ...{ range: 'E2:E4', when: { is: 'lt', value: 0 } },
          look: { fill: '#F8D0CB' },
        },
      },
    ],
    [
      {
        op: 'table',
        columns: [{ name: 'Channel' }, { name: 'Actual', format: 'dollar0' }],
        rows: [
          ['Online', '=SUMIFS(Items!D2:D4,Items!B2:B4,A2)'],
          ['Events', '=SUMIFS(Items!D2:D4,Items!B2:B4,A3)'],
        ],
      },
      {
        op: 'chart',
        chart: {
          ...{ kind: 'bar', title: 'By channel', names: 'A2:A3', at: 'D2' },
          series: [{ name: '=B1', values: 'B2:B3' }],
        },
      },
    ],
  ],
};
const BOARD_FIXTURE = {
  first: {
    title: 'Asking for leave',
    subtitle: 'Who approves it',
    style: 'clear',
    parts: [
      {
        ...{ kind: 'flow', title: 'The way' },
        steps: [
          { id: 'a', text: 'Ask for leave', role: 'start' },
          { id: 'b', text: 'Over 3 days?', role: 'decision' },
          { id: 'c', text: 'HR approves' },
          { id: 'd', text: 'On record', role: 'end' },
        ],
        links: [
          { from: 'a', to: 'b' },
          { from: 'b', to: 'c', text: 'Yes' },
          { from: 'b', to: 'd', text: 'No' },
          { from: 'c', to: 'd' },
        ],
      },
    ],
    coming: ['Good to know'],
  },
  second: {
    ...{ kind: 'columns', title: 'Good to know' },
    columns: [
      { name: 'Before', color: 'blue', notes: ['A day ahead', 'Tell your team'] },
      { name: 'After', color: 'green', notes: ['Hand in the note'] },
    ],
  },
};
const SLIDES_FIXTURE = {
  title: '三季度经营复盘',
  style: 'silk',
  pages: [
    { layout: 'cover', title: '三季度经营复盘', subtitle: '供经营管理会讨论 · 2026 年 10 月' },
    {
      layout: 'numbers',
      title: '收入 2,760 万元，超出目标 2.2%',
      items: [
        { value: '+6.2%', label: '总收入比二季度' },
        { value: '+21.0%', label: '电商比二季度' },
        { value: '−4.3%', label: '线下门店比二季度' },
      ],
      source: '来源：三季度销售明细.xlsx',
    },
    {
      layout: 'chart',
      title: '电商三个月连续增长，九月第一次接近线下门店的收入',
      chart: 'bar',
      categories: ['7 月', '8 月', '9 月'],
      series: [
        { name: '线下门店', values: [412, 398, 436] },
        { name: '电商', values: [286, 331, 402] },
        { name: '企业直销', values: [158, 171, 166] },
      ],
      highlight: '电商',
      source: '来源：三季度销售明细.xlsx，单位：万元',
    },
    {
      layout: 'table',
      title: '只有线下门店比二季度下降',
      rows: [
        ['渠道', '二季度', '三季度', '变化'],
        ['线下门店', '1,302', '1,246', '−4.3%'],
        ['电商', '842', '1,019', '+21.0%'],
        ['企业直销', '455', '495', '+8.8%'],
      ],
      source: '单位：万元',
    },
    {
      layout: 'points',
      title: '四季度的三条建议',
      items: ['推广预算优先给电商', '先查清门店下滑的原因，再决定是否调整', '企业直销保持现有节奏'],
    },
  ],
};

export async function createLocalSdkProvider() {
  const requests: string[] = [];
  // Isolated fixture assertions only; never persist system prompts in evidence files.
  const requestInstructions: string[] = [];
  let lastMessages = '';
  const requestModels: string[] = [];
  const questionResults: unknown[] = [];
  const nestedToolResults: string[] = [];
  let forkContext:
    | {
        users: unknown[];
        calls: string[];
        results: (string | undefined)[];
        hasEmptyResult: boolean;
      }
    | undefined;
  let preparedCommandRequests = 0;
  const pending = new Map<string, ServerResponse>();
  const holds = new Map<string, () => void>();
  const hold = (marker: string) =>
    new Promise<void>((resolve) => {
      holds.set(marker, resolve);
    });
  const errors: string[] = [];
  const transport = { connections: 0, requestsStarted: 0, bodiesCompleted: 0 };
  let projectRoot = '';
  const reply = (response: ServerResponse, content: string, tools?: unknown[]) => {
    if (!response.headersSent) response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.end(
      `data: ${JSON.stringify({
        id: 'space-e2e',
        object: 'chat.completion.chunk',
        model: 'space-e2e-model',
        choices: [
          {
            index: 0,
            delta: tools ? { tool_calls: tools } : { content },
            finish_reason: tools ? 'tool_calls' : 'stop',
          },
        ],
        usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
      })}\n\ndata: [DONE]\n\n`,
    );
  };
  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    if (request.method === 'GET') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ data: [{ id: 'space-e2e-model' }] }));
      return;
    }
    transport.requestsStarted++;
    let body = '';
    for await (const chunk of request) body += String(chunk);
    transport.bodiesCompleted++;
    const parsed = JSON.parse(body) as {
      model?: string;
      messages: WireMessage[];
      tools?: { function?: { name?: string } }[];
    };
    const prompt = String(
      parsed.messages.findLast((message) => message.role === 'user')?.content ?? '',
    );
    // KodaX's background note reflection runs after root Runs; answer with no notes, unrecorded.
    if (parsed.tools?.some((tool) => tool.function?.name === 'memory_reflect')) {
      reply(response, 'No durable notes.');
      return;
    }
    requests.push(prompt);
    lastMessages = JSON.stringify(parsed.messages);
    requestInstructions.push(
      parsed.messages
        .filter((message) => message.role === 'system' || message.role === 'developer')
        .map((message) => (typeof message.content === 'string' ? message.content : ''))
        .join('\n'),
    );
    if (prompt === 'AFTER_TOOL_FORK') {
      const results = parsed.messages.filter((message) => message.role === 'tool');
      forkContext = {
        users: parsed.messages
          .filter((message) => message.role === 'user')
          .map((message) => message.content),
        calls: parsed.messages.flatMap(
          (message) => message.tool_calls?.map((call) => call.id) ?? [],
        ),
        results: results.map((message) => message.tool_call_id),
        hasEmptyResult: results.some((message) => !message.content),
      };
    }
    requestModels.push(parsed.model ?? '<missing>');
    if (lastMessages.includes('HOST_COMMAND_BODY')) preparedCommandRequests++;
    if (request.headers.authorization !== 'Bearer space-e2e-fixture')
      throw new Error('Main credential was not authorized');
    if (prompt === 'FAIL_PRODUCT') {
      response.writeHead(401, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          error: {
            message: 'Fixture credential rejected',
            type: 'invalid_api_key',
            code: 'invalid_api_key',
          },
        }),
      );
      return;
    }
    if (prompt === 'LONG_PRODUCT_BODY') {
      reply(response, `SDK_LONG_HEAD\n\n${'x'.repeat(100_000)}\n\nSDK_LONG_TAIL`);
      return;
    }
    if (prompt === 'FOLLOWUP_LARGE_HISTORY') {
      reply(response, `FOLLOWUP_LARGE_HEAD\n${'中🙂abcdef'.repeat(30_000)}\nFOLLOWUP_LARGE_TAIL`);
      return;
    }
    if (
      [
        'FOLLOWUP_PROPOSE_APPLY',
        'FOLLOWUP_PROPOSE_REJECT',
        'FOLLOWUP_CHECKPOINT',
        'FOLLOWUP_CHECKPOINT_ALLOWED',
      ].includes(prompt) &&
      parsed.messages.at(-1)?.role !== 'tool'
    ) {
      const checkpoint = prompt.startsWith('FOLLOWUP_CHECKPOINT');
      const tool = checkpoint ? 'write_partner_workspace_file' : 'create_file_proposal';
      const input = checkpoint
        ? { relativePath: 'reviewed.md', content: 'CHECKPOINT_REPLACEMENT' }
        : {
            targetPath: prompt === 'FOLLOWUP_PROPOSE_APPLY' ? 'reviewed.md' : 'rejected.md',
            content: 'REVIEWED_CONTENT',
          };
      reply(response, '', [
        {
          index: 0,
          id: `followup-${prompt}`,
          type: 'function',
          function: {
            name: 'script_exec',
            arguments: JSON.stringify({
              code: `return await tools.${tool}(${JSON.stringify(input)});`,
            }),
          },
        },
      ]);
      return;
    }
    if (prompt === 'SDK_QUESTION') {
      const tool = parsed.messages.findLast((message) => message.role === 'tool');
      if (tool) {
        questionResults.push(JSON.parse(String(tool.content)));
        reply(response, 'SDK_REPLY:SDK_QUESTION');
      } else {
        reply(response, '', [
          {
            index: 0,
            id: 'e2e-question',
            type: 'function',
            function: {
              name: 'ask_user_question',
              arguments: JSON.stringify({
                question: 'Choose a direction before continuing',
                default: 'first',
                options: [
                  { label: 'First', value: 'first' },
                  { label: 'Second', value: 'second' },
                ],
              }),
            },
          },
        ]);
      }
      return;
    }
    if (parsed.tools?.some((tool) => tool.function?.name === 'emit_sidecar_verdict')) {
      reply(response, '', [
        {
          index: 0,
          id: 'e2e-sidecar-verdict',
          type: 'function',
          function: {
            name: 'emit_sidecar_verdict',
            arguments: JSON.stringify({
              verdict: 'accept',
              reason: 'Deterministic local E2E verdict.',
            }),
          },
        },
      ]);
      return;
    }
    if (prompt === 'HOLD_QUEUE' || prompt === 'HOLD_CANCEL') {
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.flushHeaders();
      pending.set(prompt, response);
      return;
    }
    if (prompt === 'STREAM_THINKING_ESTIMATE' || prompt === 'STREAM_TOOL_ESTIMATE') {
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      const delta =
        prompt === 'STREAM_THINKING_ESTIMATE'
          ? { reasoning_content: 'Thinking about a concrete implementation. '.repeat(40) }
          : {
              tool_calls: [
                {
                  index: 0,
                  id: 'estimated-call',
                  type: 'function',
                  function: {
                    name: 'read',
                    arguments: '{"path":"' + 'argument-progress'.repeat(40),
                  },
                },
              ],
            };
      response.write(
        'data: ' +
          JSON.stringify({
            id: 'estimate-request',
            object: 'chat.completion.chunk',
            model: 'space-e2e-model',
            choices: [{ index: 0, delta, finish_reason: null }],
          }) +
          '\n\n',
      );
      pending.set(prompt, response);
      return;
    }
    const userTexts = parsed.messages.flatMap((message) =>
      message.role === 'user' && typeof message.content === 'string' ? [message.content] : [],
    );
    const child = userTexts.some(
      (text) => text.startsWith('# Child Agent Task') && text.includes('CHILD_PROBE_WORK'),
    );
    if (child || userTexts.includes('LIVE_CHILD_AGENT')) {
      // The root spawns one child and waits; the child thinks, reads, thinks and reports, holding between steps.
      const toolResults = parsed.messages.filter((message) => message.role === 'tool').length;
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      const chunk = (delta: object, finish: string | null = null) =>
        response.write(
          `data: ${JSON.stringify({
            id: 'live-child',
            object: 'chat.completion.chunk',
            model: 'space-e2e-model',
            choices: [{ index: 0, delta, finish_reason: finish }],
          })}\n\n`,
        );
      const call = (id: string, name: string, input: object) =>
        chunk(
          {
            tool_calls: [
              {
                index: 0,
                id,
                type: 'function',
                function: { name, arguments: JSON.stringify(input) },
              },
            ],
          },
          'tool_calls',
        );
      if (child && toolResults === 0) {
        chunk({ reasoning_content: 'Child is scanning files.\nchecking the README first' });
        await hold('CHILD_TOOL');
        call('child-read', 'read', { path: path.join(projectRoot, 'README.md') });
      } else if (child) {
        chunk({ reasoning_content: 'README read.\nwriting the child report' });
        await hold('CHILD_ANSWER');
        chunk({ content: 'CHILD_REPORT' }, 'stop');
      } else if (toolResults === 0) {
        call('root-spawn', 'spawn_agent', {
          task_name: 'child-probe',
          objective: 'CHILD_PROBE_WORK',
        });
      } else if (toolResults === 1) {
        call('root-wait', 'wait_agent', { timeout_ms: 60_000 });
      } else chunk({ content: 'LIVE_CHILD_DONE' }, 'stop');
      response.end('data: [DONE]\n\n');
      return;
    }
    if (prompt === 'LIVE_RENDER_CHAIN') {
      // Thinking streams first and holds, then tools (one failing), then held thinking + answer.
      const afterTools = parsed.messages.at(-1)?.role === 'tool';
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      const chunk = (delta: object, finish: string | null = null) =>
        response.write(
          `data: ${JSON.stringify({
            id: 'live-chain',
            object: 'chat.completion.chunk',
            model: 'space-e2e-model',
            choices: [{ index: 0, delta, finish_reason: finish }],
          })}\n\n`,
        );
      chunk({
        reasoning_content: afterTools
          ? 'Two reads passed.\nthe check failed, writing the answer'
          : 'Scanning the project.\nplanning which files to read',
      });
      await hold(afterTools ? 'LIVE_ANSWER' : 'LIVE_TOOLS');
      if (afterTools) chunk({ content: 'LIVE_CHAIN_ANSWER' }, 'stop');
      else
        chunk(
          {
            tool_calls: [
              ['live-read', 'read', { path: path.join(projectRoot, 'README.md') }],
              ['live-grep', 'grep', { pattern: 'Local', path: projectRoot }],
              ['live-check', 'bash', { command: 'node -e "0"' }],
              // A non-zero exit is still an SDK success; a missing file is a tool error.
              ['live-missing', 'read', { path: path.join(projectRoot, 'missing.md') }],
            ].map(([id, name, input], index) => ({
              index,
              id,
              type: 'function',
              function: { name, arguments: JSON.stringify(input) },
            })),
          },
          'tool_calls',
        );
      response.end('data: [DONE]\n\n');
      return;
    }
    if (prompt === 'STREAM_PRODUCT') {
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.write(
        `data: ${JSON.stringify({
          id: 'space-e2e',
          object: 'chat.completion.chunk',
          model: 'space-e2e-model',
          choices: [{ index: 0, delta: { content: 'SDK_PARTIAL' }, finish_reason: null }],
        })}\n\n`,
      );
      pending.set(prompt, response);
      return;
    }
    if (
      (prompt === 'SDK_PLAN' || prompt === 'SDK_TOOL_IMAGE') &&
      parsed.messages.at(-1)?.role !== 'tool'
    ) {
      reply(response, '', [
        {
          index: 0,
          id: 'migration-tool',
          type: 'function',
          function: {
            name: prompt === 'SDK_PLAN' ? 'exit_plan_mode' : 'read',
            arguments: JSON.stringify(
              prompt === 'SDK_PLAN'
                ? { plan: FINALIZED_E2E_PLAN }
                : { path: path.join(projectRoot, 'evidence.png') },
            ),
          },
        },
      ]);
      return;
    }
    if (prompt === 'SDK_ARTIFACT' && parsed.messages.at(-1)?.role !== 'tool') {
      reply(response, '', [
        {
          index: 0,
          id: 'e2e-artifact',
          type: 'function',
          function: {
            name: 'create_artifact',
            arguments: JSON.stringify({
              kind: 'markdown',
              title: 'SDK artifact output',
              content: '# SDK Artifact\n\nComplete deliverable.',
            }),
          },
        },
      ]);
      return;
    }
    const nestedResult = parsed.messages.find(
      (message) => message.role === 'tool' && message.tool_call_id === 'nested-render',
    );
    if (nestedResult) {
      // The rendered pixels follow as a user image turn, so match the call id, not the prompt.
      const content = nestedResult.content;
      nestedToolResults.push(typeof content === 'string' ? content : JSON.stringify(content));
      reply(response, 'NESTED_RENDER_DONE');
      return;
    }
    if (prompt === 'NESTED_RENDER') {
      // tool_call forwards to the artifacts extension, whose handler makes internal tool calls.
      reply(response, '', [
        {
          index: 0,
          id: 'nested-render',
          type: 'function',
          function: {
            name: 'tool_call',
            arguments: JSON.stringify({
              name: 'artifact_render',
              input: { path: path.join(projectRoot, 'pixel.png') },
            }),
          },
        },
      ]);
      return;
    }
    const script = (id: string, tool: string, input: unknown): void =>
      reply(response, '', [
        {
          index: 0,
          id,
          type: 'function',
          function: {
            name: 'script_exec',
            arguments: JSON.stringify({
              code: `return await tools.${tool}(${JSON.stringify(input)});`,
            }),
          },
        },
      ]);
    if (prompt.startsWith('OWN_')) {
      // A work from a template of the user's own: a copy of it first, then what goes where.
      const start = parsed.messages.findLastIndex((message) => message.role === 'user');
      const answers = parsed.messages
        .slice(start)
        .filter((message) => message.role === 'tool')
        .map(({ content }) => JSON.stringify(content).replaceAll(/\\+"/g, '"'));
      const template = / template "([a-f0-9]{16})"/.exec(prompt)?.[1];
      const artifactId = /\(id=([\w-]+), v1\)/.exec(answers[0] ?? '')?.[1];
      const [step] = [answers.length];
      if (step > 1 || (step === 1 && prompt.startsWith('OWN_DECK')))
        return reply(response, 'OWN_DONE');
      if (prompt.startsWith('OWN_DECK')) {
        const part = /^t2 .*\| (e\d+) "Sample point"/m.exec(prompt)?.[1];
        return script('own-deck', 'create_slides', {
          ...{ title: 'Spring plan', template },
          pages: [
            { layout: 'own', from: 't1', title: 'Spring plan' },
            {
              layout: 'own',
              from: 't2',
              title: 'First step',
              texts: { [part!]: 'Hire two people' },
            },
          ],
        });
      }
      if (prompt.startsWith('OWN_DOC'))
        return step === 0
          ? script('own-doc', 'create_doc', { template, title: 'Office chairs' })
          : script('own-doc-fill', 'update_doc', {
              ...{ artifactId, baseVersion: 1 },
              changes: [
                { op: 'text', block: 'b1', find: 'Purchase agreement', replace: 'Office chairs' },
                { op: 'text', block: 'b2', find: '________', replace: 'Cedar Ltd' },
                { op: 'cell', block: 'b4', row: 2, column: 2, text: 'Lin Yi' },
              ],
            });
      return step === 0
        ? script('own-sheet', 'create_sheet', { template, title: 'October' })
        : script('own-sheet-fill', 'update_sheet', {
            ...{ artifactId, baseVersion: 1 },
            changes: [{ op: 'write', tab: 's1', at: 'A2', rows: [['Taxi', 70]] }],
          });
    }
    if (/^SHEET_|<sheet_selection>/.test(prompt)) {
      // The plan first, then one table per answer, each where the last answer said it goes.
      const start = parsed.messages.findLastIndex((message) => message.role === 'user');
      const answers = parsed.messages
        .slice(start)
        .filter((message) => message.role === 'tool')
        .map(({ content }) => JSON.stringify(content).replaceAll(/\\+"/g, '"'));
      const last = answers.at(-1) ?? '';
      const at = /artifactId=(\S+) version=(\d+) tab=(\S+) range=(\S+)/.exec(prompt);
      const version = Number(/ v(\d+)\)/.exec(last)?.[1] ?? /version=(\d+)/.exec(last)?.[1]);
      const change = (baseVersion: number, changes: readonly unknown[]): void =>
        script(`sheet-change-${answers.length}`, 'update_sheet', {
          ...{ artifactId: at?.[1], baseVersion, changes },
        });
      await new Promise((resolve) => setTimeout(resolve, 700));
      if (prompt.startsWith('SHEET_CREATE')) {
        if (answers.length > 0) return reply(response, 'SHEET_PLAN');
        return script('sheet-create', 'create_sheet', SHEET_FIXTURE.plan);
      }
      if (prompt.startsWith('SHEET_FILE')) {
        if (answers.length > 0) return reply(response, 'SHEET_READ');
        const file = /"path": "([^"]+\.xlsx)"/.exec(prompt)?.[1];
        return script('sheet-create', 'create_sheet', { title: 'From a file', file });
      }
      if (prompt.startsWith('The plan is fine')) {
        if (answers.length === 0)
          return script('sheet-read', 'read_sheet', { artifactId: at?.[1] });
        const tab =
          /Next: (s\d+)/.exec(last)?.[1] ?? /## (s\d+)[^#]*still to be made/.exec(last)?.[1];
        const table = SHEET_FIXTURE.tables[answers.length - 1];
        if (!tab || !table) return reply(response, 'SHEET_DONE');
        return change(
          version,
          table.map((one) => ({ ...one, tab })),
        );
      }
      if (answers.length > 0 && !last.includes('unanswered'))
        return reply(response, 'SHEET_CHANGED');
      if (prompt.startsWith('SHEET_MORE'))
        return change(Number(at?.[2]), [
          { op: 'write', tab: at?.[3], at: at?.[4]?.split(':')[0], rows: [[9900], [6600]] },
        ]);
      if (prompt.startsWith('Please change the workbook')) {
        if (answers.length === 0)
          return script('sheet-read', 'read_sheet', { artifactId: at?.[1] });
        return change(version, [
          { op: 'write', tab: 's1', at: 'A4', rows: [['Town hall']] },
          { op: 'reply', comment: /comment (c\d+)/.exec(last)?.[1], text: 'Named the place.' },
        ]);
      }
    }
    if (/^BOARD_|<board_selection>/.test(prompt)) {
      const start = parsed.messages.findLastIndex((message) => message.role === 'user');
      const answers = parsed.messages
        .slice(start)
        .filter((message) => message.role === 'tool')
        .map(({ content }) => JSON.stringify(content).replaceAll(/\\+"/g, '"'));
      const last = answers.at(-1) ?? '';
      const at = /artifactId=(\S+) version=(\d+) items=(\S+)/.exec(prompt);
      const artifactId = at?.[1] ?? /\(id=([\w-]+), v/.exec(last)?.[1];
      const version = Number(/ v(\d+)\)/.exec(last)?.[1] ?? /version=(\d+)/.exec(last)?.[1]);
      const change = (baseVersion: number, changes: readonly unknown[]): void =>
        script(`board-change-${answers.length}`, 'update_board', {
          ...{ artifactId, baseVersion, changes },
        });
      await new Promise((resolve) => setTimeout(resolve, 700));
      if (prompt.startsWith('BOARD_CREATE')) {
        if (answers.length === 0)
          return script('board-create', 'create_board', BOARD_FIXTURE.first);
        if (!last.includes('Next: "Good to know"')) return reply(response, 'BOARD_DONE');
        return change(version, [{ op: 'add_part', part: BOARD_FIXTURE.second }]);
      }
      if (prompt.startsWith('BOARD_RED')) {
        if (answers.length > 0) return reply(response, 'BOARD_CHANGED');
        return change(Number(at?.[2]), [{ op: 'look', items: at?.[3]?.split(','), color: 'red' }]);
      }
      if (prompt.startsWith('Please go through my comments on the whiteboard')) {
        if (answers.length === 0) return script('board-read', 'read_board', { artifactId });
        if (!last.includes('unanswered')) return reply(response, 'BOARD_CHANGED');
        const [, comment, item] = /comment (c\d+) on (\S+) \[unanswered\]/.exec(last)!;
        return change(version, [
          { op: 'text', item, text: 'Two days ahead' },
          { op: 'reply', comment, text: 'Made it two days.' },
        ]);
      }
    }
    if (/^DOC_|<doc_selection>/.test(prompt)) {
      // The outline first, then one section per answer, each where the last answer said it goes.
      const start = parsed.messages.findLastIndex((message) => message.role === 'user');
      const answers = parsed.messages
        .slice(start)
        .filter((message) => message.role === 'tool')
        .map(({ content }) => JSON.stringify(content).replaceAll(/\\+"/g, '"'));
      const last = answers.at(-1) ?? '';
      const at = /artifactId=(\S+) version=(\d+) blocks=(\S+)\nwords=("[^\n]*")/.exec(prompt);
      const version = Number(/ v(\d+)\)/.exec(last)?.[1] ?? /version=(\d+)/.exec(last)?.[1]);
      const change = (baseVersion: number, changes: readonly unknown[]): void =>
        script(`doc-change-${answers.length}`, 'update_doc', {
          ...{ artifactId: at?.[1], baseVersion, changes },
        });
      await new Promise((resolve) => setTimeout(resolve, 700));
      if (prompt.startsWith('DOC_CREATE')) {
        if (answers.length > 0) return reply(response, 'DOC_OUTLINE');
        return script('doc-create', 'create_doc', DOC_FIXTURE.outline);
      }
      if (prompt.startsWith('The outline is fine')) {
        if (answers.length === 0) return script('doc-read', 'read_doc', { artifactId: at?.[1] });
        const block =
          /Next: (b\w+)/.exec(last)?.[1] ?? /\[(b\w+)\][^[]*\[\[pending/.exec(last)?.[1];
        const markdown = DOC_FIXTURE.sections[answers.length - 1];
        if (!block || !markdown) return reply(response, 'DOC_DONE');
        return change(version, [{ op: 'write', block, markdown }]);
      }
      if (answers.length > 0 && !last.includes('unanswered')) return reply(response, 'DOC_CHANGED');
      if (prompt.startsWith('DOC_SHORTER'))
        return change(Number(at?.[2]), [
          {
            ...{ op: 'text', block: at?.[3]?.split(',')[0], replace: 'Online leads.' },
            find: JSON.parse(at?.[4] ?? '""') as string,
          },
        ]);
      if (prompt.startsWith('DOC_HERE'))
        return change(Number(at?.[2]), [
          { op: 'write', block: at?.[3], markdown: 'Written at the caret^[Counted by hand].' },
        ]);
      if (prompt.startsWith('Please go through my comments')) {
        if (answers.length === 0) return script('doc-read', 'read_doc', { artifactId: at?.[1] });
        const comment = /comment (c\d+)/.exec(last)?.[1];
        const block = /\[(b\w+)\] New members/.exec(last)?.[1];
        return change(version, [
          { op: 'text', block, find: 'New members', replace: 'New customers' },
          { op: 'reply', comment, text: 'Called them customers.' },
        ]);
      }
    }
    if (prompt.startsWith('SLIDES_PAGES') || prompt.startsWith('The outline is fine')) {
      // First the outline; once the user has gone over it, one page per answer.
      const { pages, ...deck } = SLIDES_FIXTURE;
      const start = parsed.messages.findLastIndex((message) => message.role === 'user');
      const answers = parsed.messages.slice(start).filter((message) => message.role === 'tool');
      await new Promise((resolve) => setTimeout(resolve, 900));
      if (prompt.startsWith('SLIDES_PAGES')) {
        if (answers.length > 0) return reply(response, 'SLIDES_OUTLINE');
        const outline = pages.map(({ title, layout }) => ({
          title,
          layout,
          about: `ABOUT ${layout}`,
        }));
        script('slides-outline', 'create_slides', { ...deck, outline, pages: [pages[0]] });
        return;
      }
      const artifactId = /artifactId=(\S+)/.exec(prompt)?.[1];
      if (answers.length === 0) return script('slides-read', 'read_slides', { artifactId });
      const text = JSON.stringify(answers[0]!.content).replaceAll(/\\+"/g, '"');
      const coming = JSON.parse(/still to be written: (\[.*?\}\])/.exec(text)![1]!) as {
        title: string;
      }[];
      const next = coming[answers.length - 1];
      if (!next) return reply(response, 'SLIDES_DONE');
      const page = pages.find(({ title }) => title === next.title) ?? { layout: 'statement' };
      script(`slides-page-${answers.length}`, 'update_slides', {
        artifactId,
        baseVersion: 1,
        changes: [{ op: 'add_page', content: { ...page, title: next.title } }],
      });
      return;
    }
    if (/Please go through my comments/.test(prompt) && parsed.messages.at(-1)?.role !== 'tool') {
      const at = /artifactId=(\S+) version=(\d+) page=(\S+) /.exec(prompt);
      script('slides-comment', 'update_slides', {
        artifactId: at?.[1],
        baseVersion: Number(at?.[2]),
        changes: [
          { op: 'text', page: at?.[3], element: 'title', text: '电商连续增长' },
          { op: 'reply', page: at?.[3], comment: 'c1', text: '标题改短了' },
        ],
      });
      return;
    }
    if (/^SLIDES_(CREATE|SHORTER)/.test(prompt) && parsed.messages.at(-1)?.role !== 'tool') {
      // The edit is addressed only with what the message itself carries about the selection.
      const at = /artifactId=(\S+) version=(\d+) page=(\S+) .*element=(\S+)/.exec(prompt);
      const [tool, input] = prompt.startsWith('SLIDES_CREATE')
        ? ['create_slides', SLIDES_FIXTURE]
        : [
            'update_slides',
            {
              artifactId: at?.[1],
              baseVersion: Number(at?.[2]),
              changes: [{ op: 'text', page: at?.[3], element: at?.[4], text: '电商连续增长' }],
            },
          ];
      script(`slides-${tool as string}`, tool as string, input);
      return;
    }
    if (prompt === 'SDK_TOOLS' && parsed.messages.at(-1)?.role !== 'tool') {
      reply(response, '', [
        {
          index: 0,
          id: 'e2e-write',
          type: 'function',
          function: {
            name: 'write',
            arguments: JSON.stringify({
              path: path.join(projectRoot, 'sdk-created.txt'),
              content: 'REAL_SDK_TOOL_EXECUTION',
            }),
          },
        },
        {
          index: 1,
          id: 'e2e-read',
          type: 'function',
          function: {
            name: 'read',
            arguments: JSON.stringify({ path: path.join(projectRoot, 'README.md') }),
          },
        },
        {
          index: 2,
          id: 'e2e-manual',
          type: 'function',
          function: { name: 'space_manual', arguments: JSON.stringify({ topic: 'overview' }) },
        },
      ]);
      return;
    }
    reply(response, `SDK_REPLY:${prompt}`);
  };
  const server = createServer((request, response) => {
    void handle(request, response).catch((error: unknown) => {
      errors.push(error instanceof Error ? error.message : String(error));
      response.destroy();
    });
  });
  const address = await listenFetchableLoopback(server, AbortSignal.timeout(2_000));
  server.on('connection', () => {
    transport.connections++;
  });
  return {
    get transport() {
      return { ...transport };
    },
    requestModels,
    requestInstructions,
    get lastMessages() {
      return lastMessages;
    },
    get forkContext() {
      return forkContext;
    },
    questionResults,
    nestedToolResults,
    url: `http://127.0.0.1:${address.port}/v1`,
    requests,
    get preparedCommandRequests() {
      return preparedCommandRequests;
    },
    errors,
    setProject: (value: string) => {
      projectRoot = value;
    },
    release: (marker: string) => {
      holds.get(marker)?.();
      holds.delete(marker);
      for (const [prompt, response] of pending) {
        if (!prompt.includes(marker)) continue;
        pending.delete(prompt);
        if (!response.destroyed)
          reply(response, prompt === 'STREAM_PRODUCT' ? ':SDK_FINAL' : `SDK_REPLY:${prompt}`);
      }
    },
    close: async () => {
      for (const resolve of holds.values()) resolve();
      for (const response of pending.values()) response.destroy();
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
      await attachSdkEvidence('local-provider-state.json', {
        url: `http://127.0.0.1:${address.port}/v1`,
        requests,
        requestModels,
        errors,
        transport,
      });
    },
  };
}

/** Make a local OpenAI-compatible fixture the isolated profile's default provider. */
export async function registerFixtureProvider(page: Page, baseUrl: string, fullAccess = false) {
  return await page.evaluate(
    async ({ url, fullAccess }) => {
      const added = await window.kodaxSpace!.invoke('provider.addCustom', {
        displayName: 'Local SDK E2E',
        protocol: 'openai',
        baseUrl: url,
        skipBaseUrlValidation: true,
        apiKeyEnv: 'SPACE_ISOLATED_E2E_KEY',
        defaultModel: 'space-e2e-model',
        reasoning: 'none',
        imageInput: true,
        contextWindow: 200_000,
      });
      if (!added.ok) throw new Error(added.error.message);
      const id = added.data.providerId;
      const listed = await window.kodaxSpace!.invoke('provider.list', undefined);
      if (!listed.ok) throw new Error(listed.error.message);
      const credentialState = listed.data.providers.find(
        (provider) => provider.id === id,
      )?.credentialState;
      if (!credentialState) throw new Error('Fixture provider credential revision is unavailable');
      const results: IpcResult<unknown>[] = [
        await window.kodaxSpace!.invoke('provider.setKey', {
          providerId: id,
          apiKey: 'space-e2e-fixture',
          expected: credentialState,
        }),
        await window.kodaxSpace!.invoke('provider.setDefault', { providerId: id }),
      ];
      if (fullAccess)
        results.push(
          await window.kodaxSpace!.invoke('settings.setRuntimeDefaults', {
            runtimeDefaults: { permissionMode: 'full-access' },
          }),
        );
      for (const result of results) if (!result.ok) throw new Error(result.error.message);
      return id;
    },
    { url: baseUrl, fullAccess },
  );
}

export async function launchRealSdkSpace(
  testId: string,
  baseUrl: string,
  prepareProfile?: (root: string) => Promise<void>,
  recordVideo?: LaunchSpaceOptions['recordVideo'],
) {
  const space = await launchSpace(testId, {
    env: { SPACE_TEST_COMPLETE_EXIT_TRIGGER: '1' },
    prepareProfile,
    recordVideo,
  });
  try {
    const projectRoot = path.join(space.testDataDir, 'project');
    await mkdir(projectRoot, { recursive: true });
    await writeFile(path.join(projectRoot, 'README.md'), '# Local SDK E2E\n');
    const providerId = await registerFixtureProvider(space.page, baseUrl, true);
    await space.seedProject(projectRoot);
    await expect(space.page.getByTestId('composer-input')).toBeEditable({ timeout: 15_000 });
    return { space, projectRoot, providerId };
  } catch (error) {
    await space.close();
    throw error;
  }
}

export async function currentSdkSession(space: SpaceInstance) {
  // Sidebar recency is independent of the selected Session (e.g. copied history).
  const sessionId = await space.page
    .getByTestId('conversation-stream')
    .getAttribute('data-session-id');
  if (!sessionId) throw new Error('No current SDK Session');
  return sessionId;
}

/**
 * A composer-created draft stays on the welcome dashboard until its first send, so the
 * conversation stream does not expose it yet. Read the only Session through Main instead.
 */
export async function welcomeDraftSdkSession(space: SpaceInstance) {
  let sessionIds: string[] = [];
  await expect
    .poll(async () => {
      const reply = await space.page.evaluate(() => window.kodaxSpace!.invoke('session.list', {}));
      sessionIds = reply.ok ? reply.data.sessions.map((session) => session.sessionId) : [];
      return sessionIds.length;
    })
    .toBe(1);
  return sessionIds[0]!;
}

export async function sendSdkPrompt(space: SpaceInstance, prompt: string, key = 'Enter') {
  const composer = space.page.getByTestId('composer-input');
  await composer.fill(prompt);
  // Raw fixture prompts submit the literal reference instead of choosing a completion.
  if (await space.page.getByRole('listbox', { name: '@ Files & folders', exact: true }).isVisible())
    await composer.press('Escape');
  await composer.press(key);
  await expect(
    space.page.getByTestId('conversation-stream').getByText(prompt, { exact: true }).last(),
  ).toBeVisible({ timeout: 15_000 });
}

type ReadyHistoryPage = Extract<
  NonNullable<ChannelOutput<'session.history'>['page']>,
  { outcome: 'ready' }
>;

async function readHistoryBoundary(
  space: SpaceInstance,
  sessionId: string,
  previous?: ReadyHistoryPage,
) {
  return space.page.evaluate(
    async ({ id, previous }) =>
      window.kodaxSpace!.invoke('session.history', {
        sessionId: id,
        requestId: crypto.randomUUID(),
        expectedSurface: 'code',
        ...(previous?.nextCursor ? { cursor: previous.nextCursor } : {}),
      }),
    { id: sessionId, previous },
  );
}

export async function readSdkHistoryPage(
  space: SpaceInstance,
  sessionId: string,
  previous?: ReadyHistoryPage,
) {
  if (previous !== undefined && !previous.nextCursor) {
    throw new Error('History continuation has no cursor');
  }
  let history: ChannelOutput<'session.history'> | undefined;
  const outcomes: IpcResult<ChannelOutput<'session.history'>>[] = [];
  try {
    await expect
      .poll(
        async () => {
          const result = await readHistoryBoundary(space, sessionId, previous);
          if (!result.ok) throw new Error(`Saved history unavailable: ${JSON.stringify(result)}`);
          outcomes.push(result);
          if (result.data.page?.outcome === 'ready') {
            history = result.data;
            return true;
          }
          if (previous === undefined && result.data.page?.outcome === 'data_changed') return false;
          throw new Error(`Saved history unavailable: ${JSON.stringify(result)}`);
        },
        { timeout: 30_000 },
      )
      .toBe(true);
  } finally {
    if (outcomes.some((value) => value.ok && value.data.page?.outcome === 'data_changed')) {
      await attachSdkEvidence('history-read-boundaries.json', { sessionId, outcomes });
      if (!history && previous === undefined) {
        await probeIndependentHistory(space, sessionId).catch((error: unknown) =>
          attachSdkEvidence('independent-history-probe-error.json', {
            message: error instanceof Error ? error.message : String(error),
          }),
        );
      }
    }
  }
  if (history?.page?.outcome !== 'ready') throw new Error('SDK supplied no ready history page');
  return { ...history, page: history.page };
}

export async function readSdkHistory(space: SpaceInstance, sessionId: string) {
  const raw = await readSdkHistoryPage(space, sessionId);
  if (!raw.productItems) throw new Error('Coder history did not use the SDK product display');
  const history = { ...raw, items: raw.productItems };
  const items = await Promise.all(
    history.items.map(async (item) => {
      const read = async (part: 'text' | 'input', cursor?: string) => {
        const result = await space.page.evaluate(
          (args) => window.kodaxSpace!.invoke('session.productItem', args),
          { sessionId, itemId: item.id, part, ...(cursor ? { cursor } : {}) },
        );
        if (!result.ok) throw new Error(result.error.message);
        return result.data;
      };
      const text = await readProductItemText(item, (cursor) => read('text', cursor));
      const inputText = item.tool
        ? await readProductItemText(item, (cursor) => read('input', cursor), 'input')
        : undefined;
      return { ...item, text, ...(item.tool ? { tool: { ...item.tool, inputText } } : {}) };
    }),
  );
  return { ...history, items };
}

export async function waitSdkIdle(space: SpaceInstance, sessionId: string) {
  // An empty Session is also idle before admission. Callers must first observe the
  // intended Run/input or its actual reply; a local user bubble is not admission evidence.
  await expect
    .poll(
      async () => {
        const result = await space.page.evaluate(
          (id) => window.kodaxSpace!.invoke('session.liveSnapshot', { sessionId: id }),
          sessionId,
        );
        if (!result.ok) return result.error.message;
        return (
          (!result.data.activeRun ||
            ['completed', 'cancelled', 'interrupted', 'failed'].includes(
              result.data.activeRun.phase,
            )) &&
          !result.data.queuedInputs?.length
        );
      },
      { timeout: 20_000 },
    )
    .toBe(true);
}

/** A read may race a canonical writer; retry reads only, preserving the first conflict. */
export async function readSdkProductView(space: SpaceInstance, sessionId: string) {
  let view: SessionProductView | undefined;
  const conflicts: IpcError[] = [];
  try {
    await expect
      .poll(
        async () => {
          const result = await space.page.evaluate(
            (id) => window.kodaxSpace!.invoke('session.productSnapshot', { sessionId: id }),
            sessionId,
          );
          if (result.ok) {
            if (!result.data) throw new Error('SDK supplied no product view');
            view = result.data;
            return 'ready';
          }
          conflicts.push(result.error);
          if (
            result.error.code !== 'HANDLER_ERROR' ||
            !(
              /^\[session\.productSnapshot\] handler threw: Session data changed during the read boundary: [a-f0-9]{64}\.lock$/.test(
                result.error.message,
              ) ||
              result.error.message ===
                `[session.productSnapshot] handler threw: Session location topology changed during the read boundary for ${sessionId}`
            )
          )
            throw new Error(result.error.message);
          return result.error.message;
        },
        { timeout: 30_000 },
      )
      .toBe('ready');
  } finally {
    if (conflicts.length > 0)
      await attachSdkEvidence('product-read-conflicts.json', { sessionId, conflicts });
  }
  if (!view) throw new Error('SDK supplied no product view');
  return view;
}

/** A fresh reader scopes the SDK's module-level config home to this profile. */
export async function readPublicSpaceExit(space: SpaceInstance) {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
    import { readFile } from 'node:fs/promises';
    import { createHash } from 'node:crypto';
    import path from 'node:path';
    const root = process.argv[1];
    const identity = JSON.parse(await readFile(path.join(root, 'space/host-client-identity.json'), 'utf8')).exitRecovery;
    if (!identity) throw new Error('Space did not preserve its accepted exit identity.');
    const { createFileProviderCredentialStore } = await import('@kodax-ai/kodax/llm');
    const credentials = createFileProviderCredentialStore(path.join(root, 'auth.json'));
    await credentials.initialize();
    const secret = (await credentials.readApiKey({ profile:'space-client-identity', provider:identity.secretAccount,
      connectionFingerprint:createHash('sha256').update(JSON.stringify(['space-client-secret-v1',identity.secretAccount])).digest('hex'),
    }))?.key;
    if (!secret) throw new Error('Isolated exit credential is unavailable.');
    const { readKodaXClientExits } = await import('@kodax-ai/kodax/client');
    const receipts = await readKodaXClientExits({clientInfo:{
      instanceId:identity.instanceId, instanceSecret:secret,
    }});
    const receipt = receipts.find(item => item.requestId === identity.requestId && item.runtimeId === identity.runtimeId);
    if (!receipt) throw new Error('Accepted Space exit has no matching public receipt.');
    process.stdout.write(JSON.stringify(receipt));
  `,
      space.testDataDir,
    ],
    {
      windowsHide: true,
      timeout: 15_000,
      env: {
        ...process.env,
        KODAX_HOME: space.testDataDir,
      },
    },
  );
  return JSON.parse(stdout) as ClientExitReceipt;
}
