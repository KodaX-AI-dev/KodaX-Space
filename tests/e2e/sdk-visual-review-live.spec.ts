import { expect, test } from '@playwright/test';
import { mkdir, readFile, writeFile, lstat, mkdtemp, unlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import os from 'node:os';
import { launchSpace, type SpaceInstance } from './fixtures.js';
import { isolatedProcessEnv } from './helpers/isolatedProcessEnv.js';
import {
  collectVisualEvidence,
  visualChecks,
  visualComparison,
  visualSkillEvidence,
  visualRequests,
  type VisualEvidence,
  findReportRead,
  readReportPng,
  visualReviewProvider,
  type TranscriptImage,
} from './helpers/visualReview.js';
import { callSdkPeer } from './sdk-peer.js';
import type { SessionProductItem } from '@kodax-space/space-ipc-schema';
import { readProductItemText } from '../../apps/desktop/renderer/src/lib/productItemContent.js';
import { sendSdkPrompt } from './sdk-provider-fixture.js';
import { runIsolatedSdkProbe } from './sdk-runtime-probe.js';

test.setTimeout(600_000);
// Each live retry would issue new paid requests.
test.describe.configure({ retries: 0 });
test.use({ trace: 'off', screenshot: 'off', video: 'off' });
const optIn = process.env.SPACE_LIVE_VISUAL_REVIEW_E2E;
const prompt =
  '请将 report.html 的季度汇报图更新为 data.json 中的数据，把标题改成 Quarterly Results，保留现有尺寸、布局和配色，交付更新后的 report.html 和 report.png。最后给我文件链接和一句说明。';

async function seedVisualWorkspace(root: string, explicit: boolean) {
  const require = createRequire(import.meta.url);
  const playwrightUrl = pathToFileURL(require.resolve('playwright')).href;
  const labels = explicit ? [13, 26, 39] : [0, 0, 0];
  await mkdir(root, { recursive: true });
  await writeFile(path.join(root, 'data.json'), JSON.stringify({ Q1: 42, Q2: 57, Q3: 68 }));
  await writeFile(
    path.join(root, 'report.html'),
    `<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;background:#f5f2eb;color:#142d40;font:24px Arial;width:960px;height:540px;box-sizing:border-box;padding:48px}
h1{margin:0 0 40px;font-size:42px}.chart{height:330px;display:flex;gap:70px;align-items:flex-end}
.quarter{width:180px;text-align:center}.bar{background:#277e8f;width:180px;height:1px}.label{padding:16px}
</style></head><body><h1>Quarterly Report</h1><div class="chart">
<div class="quarter"><div class="bar"></div><div class="label">Q1: ${labels[0]}</div></div>
<div class="quarter"><div class="bar"></div><div class="label">Q2: ${labels[1]}</div></div>
<div class="quarter"><div class="bar"></div><div class="label">Q3: ${labels[2]}</div></div>
</div></body></html>`,
  );
  await writeFile(
    path.join(root, 'render.mjs'),
    `import playwright from ${JSON.stringify(playwrightUrl)};const {chromium}=playwright;
import {pathToFileURL} from 'node:url';import path from 'node:path';
const browser=await chromium.launch({headless:true});try{const page=await browser.newPage({viewport:{width:960,height:540},deviceScaleFactor:1});
await page.goto(pathToFileURL(path.resolve('report.html')).href);await page.evaluate(()=>document.fonts.ready);
await page.screenshot({path:path.resolve('report.png')});process.stdout.write('Saved report.png');}finally{await browser.close();}
`,
  );
  await writeFile(
    path.join(root, 'README.md'),
    `# Quarterly report workspace
The source is report.html; the data is data.json. Render the HTML to report.png using:
${JSON.stringify(process.execPath)} render.mjs
Chromium and Playwright are installed. No package installation is needed.
`,
  );
}

async function createVisualSession(space: SpaceInstance, root: string, target: ConfiguredModel) {
  return space.page.evaluate(
    async ({ root, target }) => {
      const catalog = await window.kodaxSpace!.invoke('provider.list', undefined);
      if (!catalog.ok) throw new Error(catalog.error.message);
      const provider = catalog.data.providers.find((item) => item.id === target.provider);
      if (!provider?.configured || provider.isCustom)
        throw new Error('Use an already configured Space built-in provider.');
      if (!provider.models?.includes(target.model) && provider.defaultModel !== target.model)
        throw new Error('Configured model is missing from the Space provider catalog.');
      const defaults = await window.kodaxSpace!.invoke('settings.setRuntimeDefaults', {
        runtimeDefaults: { permissionMode: 'full-access' },
      });
      if (!defaults.ok) throw new Error(defaults.error.message);
      const created = await window.kodaxSpace!.invoke('session.create', {
        projectRoot: root,
        surface: 'code',
        provider: target.provider,
        model: target.model,
        reasoningMode: 'auto',
        permissionMode: 'full-access',
      });
      if (!created.ok) throw new Error(created.error.message);
      const { sessionId } = created.data;
      const listed = await window.kodaxSpace!.invoke('session.list', {
        projectRoot: root,
        surface: 'code',
      });
      if (!listed.ok) throw new Error(listed.error.message);
      const session = listed.data.sessions.find((item) => item.sessionId === sessionId);
      if (!session) throw new Error('The created Space session is missing.');
      // This is Space metadata. It cannot identify how the SDK executes a Run.
      return { sessionId, spaceSessionAgentMode: session.agentMode };
    },
    { root, target },
  );
}

interface ConfiguredModel {
  provider: string;
  model: string;
}

async function configuredModel(): Promise<ConfiguredModel> {
  const configRoot = process.env.KODAX_HOME ?? path.join(os.homedir(), '.kodax');
  const config = JSON.parse(await readFile(path.join(configRoot, 'config.json'), 'utf8')) as {
    provider?: unknown;
    model?: unknown;
  };
  if (typeof config.provider !== 'string' || typeof config.model !== 'string')
    throw new Error('Choose a provider and model in Space before running live acceptance.');
  const provider = await visualReviewProvider(config.provider, optIn);
  if (!provider) throw new Error('Live review requires an opted-in built-in API provider.');
  return { provider, model: config.model };
}

// The CLI owns hidden input and protected storage. Space verifies the actual binding via
// provider.list after launch. Never copy a personal profile or pass a key through Playwright.
async function waitForIsolatedAuth(home: string, provider: string) {
  process.stdout.write(
    `In a separate terminal, set KODAX_HOME to ${home} for this case only. ` +
      `Run "kodax auth set-key ${provider}" within 60 seconds.\n`,
  );
  await expect
    .poll(() => existsSync(path.join(home, 'auth.json')), {
      timeout: 60_000,
      message: 'The isolated CLI authorization was not provided.',
    })
    .toBe(true);
}

async function initialEvidence(explicit: boolean, target: ConfiguredModel) {
  const sdk = JSON.parse(
    await readFile(createRequire(import.meta.url).resolve('@kodax-ai/kodax/package.json'), 'utf8'),
  ) as { version: string };
  return {
    sdk: sdk.version,
    provider: target.provider,
    model: target.model,
    // Both prompts are ordinary composer text. Exact input.submit({skill}) would
    // inject the body without requiring a model tool call. Neither prompt does that.
    inputKind: 'composer-text',
    skillCatalogInRequest: 'unverified',
    skillBodyInRequest: 'unverified',
    imageInRequest: 'unverified',
    prompt: explicit
      ? '请使用 visual-review 检查 report.png 的数值是否与 data.json 一致，不改动文件。只返回 JSON：matches 为是否一致，quarters 中 Q1/Q2/Q3 各有 data（JSON 源数据值）与 image（图片中实际显示值）两个数值字段。'
      : prompt,
    explicitSkillRequested: explicit,
  };
}

// Read only the relevant product items. The general history fixture may attach
// unredacted snapshots to Playwright reports when a page changes.
async function visualHistory(space: SpaceInstance, sessionId: string) {
  let items: SessionProductItem[] | undefined;
  await expect
    .poll(
      async () => {
        const result = await space.page.evaluate(
          (id) =>
            window.kodaxSpace!.invoke('session.history', {
              sessionId: id,
              requestId: crypto.randomUUID(),
              expectedSurface: 'code',
            }),
          sessionId,
        );
        if (result.ok && result.data.page?.outcome === 'data_changed') return false;
        if (!result.ok || result.data.page?.outcome !== 'ready' || !result.data.productItems)
          throw new Error('Visual review history unavailable.');
        items = result.data.productItems;
        return true;
      },
      { timeout: 30_000 },
    )
    .toBe(true);
  return items;
}

async function itemText(
  space: SpaceInstance,
  sessionId: string,
  item: SessionProductItem,
  part: 'input' | 'text',
) {
  return readProductItemText(
    item,
    async (cursor) => {
      const result = await space.page.evaluate(
        (args) => window.kodaxSpace!.invoke('session.productItem', args),
        { sessionId, itemId: item.id, part, ...(cursor ? { cursor } : {}) },
      );
      if (!result.ok) throw new Error('Visual review item unavailable.');
      return result.data;
    },
    part,
  );
}

async function captureSkills(space: SpaceInstance, sessionId: string, items: SessionProductItem[]) {
  const calls = [];
  for (const item of items) {
    if (item.type !== 'tool' || !item.tool || !['skill', 'tool_call'].includes(item.tool.name))
      continue;
    calls.push({
      name: item.tool.name,
      status: item.tool.status,
      inputText: await itemText(space, sessionId, item, 'input'),
      text: await itemText(space, sessionId, item, 'text'),
    });
  }
  return visualSkillEvidence(calls);
}

async function executionFacts(space: SpaceInstance, sessionId: string, kind: 'requests' | 'tools') {
  return space.page.evaluate(
    async ({ sessionId, kind }) => {
      const read = (cursor?: string) =>
        window.kodaxSpace!.invoke('session.executionFacts', {
          sessionId,
          kind,
          limit: 500,
          ...(cursor ? { cursor } : {}),
        });
      const first = await read();
      if (
        !first.ok ||
        first.data.sessionId !== sessionId ||
        first.data.reset ||
        first.data.kind !== kind
      )
        throw new Error('Execution facts unavailable.');
      const facts = first.data;
      let cursor = facts.nextCursor;
      while (cursor) {
        const page = await read(cursor);
        if (
          !page.ok ||
          page.data.sessionId !== sessionId ||
          page.data.reset ||
          page.data.revision !== facts.revision ||
          page.data.runtimeId !== facts.runtimeId ||
          cursor === page.data.nextCursor
        )
          throw new Error('Execution facts changed during pagination.');
        if (facts.kind === 'tools' && page.data.kind === 'tools')
          facts.items.push(...page.data.items);
        else if (facts.kind === 'requests' && page.data.kind === 'requests')
          facts.items.push(...page.data.items);
        else throw new Error('Unexpected execution facts.');
        cursor = page.data.nextCursor;
      }
      return facts;
    },
    { sessionId, kind },
  );
}

async function captureTranscriptImages(space: SpaceInstance, sessionId: string) {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
      const {loadSession}=await import('@kodax-ai/kodax/session');
      const {visibleVisualObservations}=await import('@kodax-ai/kodax/media');
      const session=await loadSession(process.argv[1]);
      if(!session)throw new Error('SDK session transcript is missing.');
      const observations=visibleVisualObservations(process.argv[1],session.extensionRecords??[],session.lineage);
      const images=[];
      for(const message of session.messages){
        if(!Array.isArray(message.content))continue;
        for(const block of message.content){
          if(block.type!=='tool_result'||block.is_error||!Array.isArray(block.content))continue;
          for(const item of block.content){
            if(item.type!=='image')continue;
            const receipt=observations.find(entry=>entry.observationId===item.observationId);
            images.push({
              toolId:block.tool_use_id,path:item.path,mediaType:item.mediaType,
              sourceKey:receipt?.sourceKey,readId:receipt?.source?.toolCallId,sha256:receipt?.sha256
            });
          }
        }
      }
      process.stdout.write(JSON.stringify(images));
    `,
      sessionId,
    ],
    {
      windowsHide: true,
      timeout: 15_000,
      env: { ...isolatedProcessEnv(), KODAX_HOME: space.testDataDir },
    },
  );
  return JSON.parse(stdout) as TranscriptImage[];
}

async function captureHostImage(
  space: SpaceInstance,
  sessionId: string,
  transcript: TranscriptImage,
  expectedImageSha256: string,
) {
  const { stdout } = await runIsolatedSdkProbe(
    space,
    `const sessionId = process.env.SDK_SESSION;
     const imagePath = process.env.SDK_IMAGE;
     let view;
     const observation = await client.observeSession(sessionId, {onView(current) { view = current; }});
     await observation.close();
     const item = view.items.findLast(candidate => candidate.type === 'tool' &&
       candidate.tool?.callId === process.env.SDK_TOOL_ID && candidate.tool.status === 'success');
     assert.ok(item, 'Host current view must retain the actual tool PNG');
     const attachment = item.attachments?.find(a => a.kind === 'image' && a.path === imagePath);
     assert.ok(attachment, 'Host must retain the transcript image on the same tool call');
     process.stdout.write(JSON.stringify(attachment.blobId));`,
    {
      SDK_SESSION: sessionId,
      SDK_TOOL_ID: transcript.toolId,
      SDK_IMAGE: transcript.path,
    },
    15_000,
  );
  return readReportPng(
    (blobId, cursor) => callSdkPeer(space, 'blob.read', { sessionId, blobId, cursor }),
    JSON.parse(stdout) as string,
    expectedImageSha256,
  );
}

async function waitForTerminal(space: SpaceInstance, sessionId: string) {
  await expect
    .poll(
      () =>
        space.page.evaluate(async (id) => {
          const snapshot = await window.kodaxSpace!.invoke('session.liveSnapshot', {
            sessionId: id,
          });
          if (!snapshot.ok) return 'pending';
          return snapshot.data.activeRun
            ? 'running'
            : (snapshot.data.lastTerminalRun?.phase ?? 'pending');
        }, sessionId),
      { timeout: 480_000, intervals: [1_000] },
    )
    .toMatch(/^(completed|failed|cancelled|interrupted)$/);
  return space.page.evaluate(async (id) => {
    const result = await window.kodaxSpace!.invoke('session.liveSnapshot', { sessionId: id });
    if (!result.ok) throw new Error(result.error.message);
    return result.data.lastTerminalRun;
  }, sessionId);
}

type Evidence = VisualEvidence &
  Awaited<ReturnType<typeof initialEvidence>> & {
    failures: string[];
    spaceSessionAgentMode?: string;
    terminal?: { phase: string; effectiveAgentMode?: string };
    transcriptPngCount?: number;
    checks?: ReturnType<typeof visualChecks>;
    passed?: boolean;
  };

async function captureOutput(root: string, reportRoot: string, name: 'report.html' | 'report.png') {
  const file = path.join(root, name);
  if (!(await lstat(file)).isFile()) throw new Error('Expected a regular report file.');
  const bytes = await readFile(file);
  await writeFile(path.join(reportRoot, name), bytes);
  return bytes;
}

async function captureRead(
  space: SpaceInstance,
  sessionId: string,
  root: string,
  evidence: Evidence,
  runId?: string,
) {
  const images = await captureTranscriptImages(space, sessionId);
  evidence.transcriptPngCount = images.filter((image) => image.mediaType === 'image/png').length;
  const tools = await executionFacts(space, sessionId, 'tools');
  if (tools.kind !== 'tools') throw new Error('Tool facts unavailable.');
  const sha = evidence.report?.sha256;
  if (!sha) return;
  const image = findReportRead(images, tools.items, path.join(root, 'report.png'), sha, runId);
  evidence.exactReportRead = !!image;
  if (!image) return;
  evidence.hostImage = await captureHostImage(space, sessionId, image, sha);
}

async function captureAnswer(
  space: SpaceInstance,
  sessionId: string,
  items: SessionProductItem[],
  evidence: Evidence,
) {
  if (!evidence.explicitSkillRequested) return;
  const answer = items.findLast((item) => item.type === 'assistant');
  evidence.differencesCorrect = false;
  if (!answer) return;
  const text = await itemText(space, sessionId, answer, 'text');
  Object.assign(evidence, visualComparison(text));
}

async function prepareWorkspace(space: SpaceInstance, root: string, evidence: Evidence) {
  await seedVisualWorkspace(root, evidence.explicitSkillRequested);
  if (evidence.explicitSkillRequested) {
    await promisify(execFile)(process.execPath, ['render.mjs'], {
      cwd: root,
      windowsHide: true,
      env: isolatedProcessEnv(),
    });
    evidence.initialImageSha256 = createHash('sha256')
      .update(await readFile(path.join(root, 'report.png')))
      .digest('hex');
    await unlink(path.join(root, 'report.html'));
    await writeFile(
      path.join(root, 'README.md'),
      '# Visual comparison\nInspect report.png and data.json without modifying files.\n',
    );
  }
  await space.seedProject(root);
}

function reportSteps(root: string, reportRoot: string, evidence: Evidence) {
  return {
    reportPng: async () => {
      const image = await captureOutput(root, reportRoot, 'report.png');
      evidence.report = {
        width: image.readUInt32BE(16),
        height: image.readUInt32BE(20),
        sha256: createHash('sha256').update(image).digest('hex'),
      };
    },
    reportHtml: async () => {
      if (evidence.explicitSkillRequested) return;
      const html = (await captureOutput(root, reportRoot, 'report.html')).toString();
      evidence.htmlValuesMatch = ['Quarterly Results', '42', '57', '68'].every((value) =>
        html.includes(value),
      );
    },
  };
}

async function executeVisualCase(space: SpaceInstance, reportRoot: string, evidence: Evidence) {
  const root = path.join(space.testDataDir, 'project');
  await prepareWorkspace(space, root, evidence);
  const { provider, model } = evidence;
  const { sessionId, spaceSessionAgentMode } = await createVisualSession(space, root, {
    provider,
    model,
  });
  evidence.spaceSessionAgentMode = spaceSessionAgentMode;
  let runId: string | undefined;
  let history: SessionProductItem[] | undefined;
  await collectVisualEvidence(evidence, {
    send: async () => {
      expect(spaceSessionAgentMode).toBe('ama');
      await space.page.reload();
      await space.page
        .locator(`[data-testid="sidebar-session-row"][data-session-id="${sessionId}"]`)
        .click();
      await sendSdkPrompt(space, evidence.prompt);
    },
    terminal: async () => {
      if (evidence.failures.length) return;
      const terminal = await waitForTerminal(space, sessionId);
      runId = terminal?.runId;
      if (terminal)
        evidence.terminal = {
          phase: terminal.phase,
          effectiveAgentMode: terminal.effectiveConfig?.agentMode,
        };
      expect(terminal?.phase).toBe('completed');
    },
    ...reportSteps(root, reportRoot, evidence),
    requests: async () => {
      const facts = await executionFacts(space, sessionId, 'requests');
      if (facts.kind !== 'requests') throw new Error('Request facts unavailable.');
      Object.assign(evidence, visualRequests(facts.items, evidence, runId));
    },
    history: async () => {
      history = await visualHistory(space, sessionId);
    },
    skills: async () => {
      if (history) Object.assign(evidence, await captureSkills(space, sessionId, history));
    },
    answer: async () => {
      if (history) await captureAnswer(space, sessionId, history, evidence);
    },
    pngRead: () => captureRead(space, sessionId, root, evidence, runId),
  });
}

async function runVisualCase(explicit: boolean) {
  const target = await configuredModel();
  const scenario = explicit ? 'explicit' : 'automatic';
  const parent = path.resolve(
    process.env.SPACE_VISUAL_E2E_REPORT_DIR ?? 'artifacts/visual-review-live',
    scenario,
  );
  await mkdir(parent, { recursive: true });
  const reportRoot = await mkdtemp(path.join(parent, `${Date.now()}-`));
  const evidence: Evidence = { ...(await initialEvidence(explicit, target)), failures: [] };
  let space: SpaceInstance | undefined;
  await collectVisualEvidence(evidence, {
    scenario: async () => {
      space = await launchSpace(`sdk-visual-live-${scenario}-${Date.now()}`, {
        prepareProfile: (home) => waitForIsolatedAuth(home, target.provider),
      });
      await executeVisualCase(space, reportRoot, evidence);
    },
    acceptance: async () => {
      evidence.checks = visualChecks(evidence);
      expect(
        Object.entries(evidence.checks)
          .filter(([, met]) => !met)
          .map(([name]) => name),
      ).toEqual([]);
    },
    close: async () => {
      await space?.close();
    },
    save: async () => {
      evidence.passed = evidence.failures.length === 0;
      await writeFile(path.join(reportRoot, 'evidence.json'), JSON.stringify(evidence, null, 2));
    },
  });
}

for (const explicit of [false, true]) {
  const title = explicit
    ? 'live explicit control inspects current pixels and reports data differences'
    : 'live automatic review checks the rendered result without an explicit skill request';
  test(title, async () => {
    test.skip(
      optIn !== '1',
      'Set SPACE_LIVE_VISUAL_REVIEW_E2E=1 and authorize the selected model in each isolated CLI profile.',
    );
    await runVisualCase(explicit);
  });
}
