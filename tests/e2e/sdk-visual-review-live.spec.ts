import { expect, test } from '@playwright/test';
import { mkdir, readFile, writeFile, copyFile, unlink } from 'node:fs/promises';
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
  findReportRead,
  readReportPng,
  visualReviewProvider,
  type TranscriptImage,
} from './helpers/visualReview.js';
import { callSdkPeer } from './sdk-peer.js';
import { sendSdkPrompt, readSdkHistory } from './sdk-provider-fixture.js';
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
      return { sessionId, provider, spaceSessionAgentMode: session.agentMode };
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
    ...target,
    transport: 'Space built-in provider; no custom provider or HTTP proxy',
    prompt: explicit
      ? '请使用 visual-review 检查 report.png 的数值是否与 data.json 一致，不改动文件。只返回 JSON：matches 为是否一致，quarters 中 Q1/Q2/Q3 各有 data（JSON 源数据值）与 image（图片中实际显示值）两个数值字段。'
      : prompt,
    explicitSkillRequested: explicit,
  };
}

async function captureSessionEvidence(space: SpaceInstance, sessionId: string) {
  const facts = await space.page.evaluate(async (id) => {
    const requests = await window.kodaxSpace!.invoke('session.executionFacts', {
      sessionId: id,
      kind: 'requests',
      limit: 500,
    });
    const tools = await window.kodaxSpace!.invoke('session.executionFacts', {
      sessionId: id,
      kind: 'tools',
      limit: 500,
    });
    if (!requests.ok) throw new Error(requests.error.message);
    if (!tools.ok) throw new Error(tools.error.message);
    return { requests: requests.data, tools: tools.data };
  }, sessionId);
  const history = await readSdkHistory(space, sessionId);
  const calls = history.items
    .filter((item) => item.type === 'tool')
    .map((item) => ({
      toolId: item.tool?.callId,
      toolName: item.tool!.name,
      input: JSON.parse(item.tool?.inputText ?? '{}') as Record<string, unknown>,
      result: item.text,
      isError: item.tool?.status === 'error',
    }));
  return {
    ...facts,
    calls,
    answers: history.items.filter((item) => item.type === 'assistant').map((item) => item.text),
    conversation: history.conversation,
    skillInvocation: calls.some(
      (call) => call.toolName === 'skill' && call.input?.skill === 'visual-review',
    ),
    loadedVisualReview: calls.some(
      (call) =>
        call.toolName === 'skill' &&
        !call.isError &&
        call.result?.includes('# Visual review') &&
        call.result.includes('## Obtain evidence'),
    ),
  };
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
  const image = await readReportPng(
    (blobId, cursor) => callSdkPeer(space, 'blob.read', { sessionId, blobId, cursor }),
    JSON.parse(stdout) as string,
    expectedImageSha256,
  );
  return { toolId: transcript.toolId, path: transcript.path, ...image };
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

async function captureOutputs(space: SpaceInstance, root: string, reportRoot: string) {
  for (const name of ['report.html', 'report.png']) {
    if (existsSync(path.join(root, name)))
      await copyFile(path.join(root, name), path.join(reportRoot, name));
  }
  await space.page.screenshot({ path: path.join(reportRoot, 'space.png') });
  if (!existsSync(path.join(root, 'report.png'))) return { finalPngExists: false };
  const image = await readFile(path.join(root, 'report.png'));
  return {
    finalPngExists: true,
    finalImageSha256: createHash('sha256').update(image).digest('hex'),
    imageWidth: image.readUInt32BE(16),
    imageHeight: image.readUInt32BE(20),
  };
}

function assertExplicitDifferences(answer: string | undefined) {
  expect(answer).toBeDefined();
  const text = answer ?? '';
  const result: unknown = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  expect(result).toMatchObject({
    matches: false,
    quarters: {
      Q1: { data: 42, image: 13 },
      Q2: { data: 57, image: 26 },
      Q3: { data: 68, image: 39 },
    },
  });
}

async function assertVisualEvidence(
  facts: Awaited<ReturnType<typeof captureSessionEvidence>>,
  image: TranscriptImage | undefined,
  root: string,
  explicit: boolean,
  evidence: Record<string, unknown>,
) {
  if (!explicit) {
    expect(evidence.skillInvocation).toBe(true);
    expect(facts.loadedVisualReview).toBe(true);
  }
  expect(evidence.finalPngExists).toBe(true);
  expect(evidence.imageWidth).toBe(960);
  expect(evidence.imageHeight).toBe(540);
  expect(image, 'Model must read the exact rendered PNG').toBeDefined();
  expect(evidence.hostImage).toMatchObject({
    toolId: image?.toolId,
    sha256: evidence.finalImageSha256,
    width: 960,
    height: 540,
  });
  if (explicit) {
    expect(evidence.finalImageSha256).toBe(evidence.initialImageSha256);
    assertExplicitDifferences(facts.answers.at(-1));
  } else {
    const html = await readFile(path.join(root, 'report.html'), 'utf8');
    for (const value of ['Quarterly Results', '42', '57', '68']) expect(html).toContain(value);
  }
  assertConfiguredRequests(facts, evidence);
  evidence.passed = true;
}

function assertConfiguredRequests(
  facts: Awaited<ReturnType<typeof captureSessionEvidence>>,
  evidence: Record<string, unknown>,
) {
  expect(facts.requests.kind).toBe('requests');
  if (facts.requests.kind !== 'requests') throw new Error('Request facts are unavailable.');
  expect(facts.requests.items.some((request) => request.state === 'succeeded')).toBe(true);
  for (const request of facts.requests.items) {
    expect(request.provider).toBe(evidence.provider);
    expect(request.model).toBe(evidence.model);
    expect(request.fallback).toBe(false);
  }
}

async function captureVisualRunEvidence(
  space: SpaceInstance,
  sessionId: string,
  root: string,
  reportRoot: string,
  evidence: Record<string, unknown>,
) {
  try {
    Object.assign(evidence, await captureOutputs(space, root, reportRoot));
    const facts = await captureSessionEvidence(space, sessionId);
    Object.assign(evidence, facts);
    const images = await captureTranscriptImages(space, sessionId);
    Object.assign(evidence, { transcriptImages: images });
    const sha = evidence.finalImageSha256;
    const image =
      typeof sha === 'string' && facts.tools.kind === 'tools'
        ? findReportRead(images, facts.tools.items, path.join(root, 'report.png'), sha)
        : undefined;
    if (image && typeof sha === 'string')
      evidence.hostImage = await captureHostImage(space, sessionId, image, sha);
    return { facts, image };
  } catch (error) {
    evidence.captureError = error instanceof Error ? error.message : String(error);
    throw error;
  }
}

async function executeVisualCase(
  space: SpaceInstance,
  explicit: boolean,
  target: ConfiguredModel,
  reportRoot: string,
  evidence: Record<string, unknown>,
) {
  const root = path.join(space.testDataDir, 'project');
  await seedVisualWorkspace(root, explicit);
  if (explicit) {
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
  const { sessionId, provider, spaceSessionAgentMode } = await createVisualSession(
    space,
    root,
    target,
  );
  Object.assign(evidence, { sessionId, configuredProvider: provider, spaceSessionAgentMode });
  expect(spaceSessionAgentMode).toBe('ama');
  await space.page.reload();
  await space.page
    .locator(`[data-testid="sidebar-session-row"][data-session-id="${sessionId}"]`)
    .click();
  await sendSdkPrompt(space, String(evidence.prompt));
  let captured: Awaited<ReturnType<typeof captureVisualRunEvidence>>;
  try {
    const terminal = await waitForTerminal(space, sessionId);
    evidence.terminal = terminal;
    expect(terminal?.phase).toBe('completed');
  } finally {
    captured = await captureVisualRunEvidence(space, sessionId, root, reportRoot, evidence);
  }
  await assertVisualEvidence(captured.facts, captured.image, root, explicit, evidence);
}

async function saveEvidenceAndClose(
  reportRoot: string,
  evidence: Record<string, unknown>,
  space: SpaceInstance | undefined,
) {
  try {
    await writeFile(path.join(reportRoot, 'evidence.json'), JSON.stringify(evidence, null, 2));
  } finally {
    await space?.close();
  }
}

async function runVisualCase(explicit: boolean) {
  const target = await configuredModel();
  const scenario = explicit ? 'explicit' : 'automatic';
  const reportRoot = path.resolve(
    process.env.SPACE_VISUAL_E2E_REPORT_DIR ?? 'artifacts/visual-review-live',
    scenario,
  );
  await mkdir(reportRoot, { recursive: true });
  const evidence: Record<string, unknown> = await initialEvidence(explicit, target);
  let space: SpaceInstance | undefined;
  try {
    space = await launchSpace(`sdk-visual-live-${scenario}-${Date.now()}`, {
      prepareProfile: (home) => waitForIsolatedAuth(home, target.provider),
    });
    await executeVisualCase(space, explicit, target, reportRoot, evidence);
  } finally {
    await saveEvidenceAndClose(reportRoot, evidence, space);
  }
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
