import { expect, test } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { callSdkPeer } from './sdk-peer.js';
import { useDirectTools } from './contract-tool-steps.js';
import { runIsolatedSdkProbe } from './sdk-runtime-probe.js';
import { saveGeneratedWorkflow } from '@kodax-ai/kodax/coding';
import path from 'node:path';
import {
  createLocalSdkProvider,
  currentSdkSession,
  FINALIZED_E2E_PLAN,
  launchRealSdkSpace,
  readSdkHistoryPage,
  sendSdkPrompt,
  waitSdkIdle,
} from './sdk-provider-fixture.js';

test.setTimeout(150_000);

test('Workflow execution and Memory management share the actual Host with another client', async () => {
  const provider = await createLocalSdkProvider();
  const { space, projectRoot } = await launchRealSdkSpace(
    `sdk-host-domains-${Date.now()}`,
    provider.url,
  );
  try {
    await sendSdkPrompt(space, 'HOST_DOMAINS_SETUP');
    await expect(space.page.getByTestId('conversation-stream')).toContainText(
      'SDK_REPLY:HOST_DOMAINS_SETUP',
      { timeout: 30_000 },
    );
    const sessionId = await currentSdkSession(space);
    await waitSdkIdle(space, sessionId);
    const saved = await saveGeneratedWorkflow({
      dir: path.join(projectRoot, '.kodax', 'workflows'),
      name: 'host-migration',
      manifest: {
        name: 'host-migration',
        description: 'Host ownership probe',
        phases: ['check'],
        readOnly: true,
        maxAgents: 1,
        maxConcurrency: 1,
        patterns: ['fan-out-and-synthesize'],
      },
      source: 'async function run(wf, args) { return { synthesis: "HOST_WORKFLOW_COMPLETE" }; }',
    });
    // A stale client cannot silently drop a requested Agent and start a native workflow.
    const rejected = await space.page.evaluate(
      (input) => window.kodaxSpace!.invoke('workflow.start', input),
      {
        sessionId,
        source: 'saved' as const,
        target: saved.path,
        agentTarget: { agentId: 'stale-agent' },
      },
    );
    expect(rejected).toMatchObject({
      ok: true,
      data: { error: expect.stringContaining('external Agent') },
    });
    expect((await callSdkPeer(space, 'workflow.list', { sessionId })).items).toHaveLength(0);
    const started = await space.page.evaluate(
      (input) => window.kodaxSpace!.invoke('workflow.start', input),
      { sessionId, source: 'saved' as const, target: saved.path },
    );
    expect(started.ok && started.data).toHaveProperty('runId');
    if (!started.ok || !('runId' in started.data) || !started.data.runId)
      throw new Error(JSON.stringify(started));
    const runId = started.data.runId;
    await expect
      .poll(
        async () =>
          (await callSdkPeer(space, 'workflow.get', { sessionId, workflowId: runId })).workflow
            .status,
      )
      .toBe('completed');
    expect((await callSdkPeer(space, 'workflow.list', { sessionId })).items[0]?.id).toBe(runId);
    const rerun = await space.page.evaluate(
      (input) => window.kodaxSpace!.invoke('workflow.rerun', input),
      { sessionId, runId },
    );
    expect(rerun).toMatchObject({
      ok: true,
      data: { error: expect.stringContaining('single-use') },
    });
    // The Workflow's report lands once in the shared Session history.
    await expect
      .poll(
        async () =>
          ((await readSdkHistoryPage(space, sessionId)).productItems ?? []).filter((item) =>
            item.text.includes('HOST_WORKFLOW_COMPLETE'),
          ).length,
        { timeout: 30_000 },
      )
      .toBe(1);
    await callSdkPeer(space, 'memory.create', {
      requestId: crypto.randomUUID(),
      projectRoot,
      scope: 'project',
      id: 'migration-owner',
      type: 'project',
      description: 'Only the shared Host owns this Memory.',
      body: 'Space reads notes through the shared Host.',
    });
    const listed = await space.page.evaluate(
      (id) => window.kodaxSpace!.invoke('memory.list', { sessionId: id }),
      sessionId,
    );
    expect(listed.ok && listed.data.notes.map((note) => note.id)).toContain('migration-owner');
    const shown = await space.page.evaluate(
      (input) => window.kodaxSpace!.invoke('memory.get', input),
      { sessionId, scope: 'project' as const, id: 'migration-owner' },
    );
    expect(shown.ok && shown.data.note.body).toContain('shared Host');
    const mcp = await space.page.evaluate(() =>
      window.kodaxSpace!.invoke('mcp.servers', undefined),
    );
    expect(mcp.ok && mcp.data.canStop).toBe(false);
    const catalog = await callSdkPeer(space, 'tool.list', { sessionId });
    expect(catalog.items.filter((tool) => tool.name.startsWith('artifact_'))).toHaveLength(9);
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
      'base64',
    );
    await writeFile(path.join(projectRoot, 'migration-artifact.png'), png);
    const requestsBeforeArtifact = provider.requests.length;
    const { stdout } = await runIsolatedSdkProbe(
      space,
      `const { createArtifactSdk } = await import('@kodax-ai/kodax/artifacts');
       const { createKodaXArtifactHostPort } = await import('@kodax-ai/kodax/artifacts/client');
       const artifact = createArtifactSdk(createKodaXArtifactHostPort(client, process.env.SDK_SESSION));
       let rendered;
       for (let attempt = 1; attempt <= 3; attempt++) {
         rendered = await artifact.render({path:'migration-artifact.png'});
         if (rendered.status === 'ready') break;
       }
       assert.equal(rendered.status, 'ready', JSON.stringify(rendered));
       const evidence = await artifact.readEvidence({
         source: rendered.evidence.source, raster: rendered.evidence.evidence[0],
       });
       assert.equal(evidence.status, 'ready', JSON.stringify(evidence));
       process.stdout.write(evidence.image.dataBase64);`,
      { SDK_SESSION: sessionId },
      60_000,
    );
    expect(Buffer.from(stdout, 'base64')).toEqual(png);
    expect(provider.requests.length).toBe(requestsBeforeArtifact);
  } finally {
    await provider.close();
    await space.close();
  }
});

test('Host builtins and complete finalized plans reach the real approval UI', async () => {
  const provider = await createLocalSdkProvider();
  const { space, projectRoot } = await launchRealSdkSpace(`sdk-plan-${Date.now()}`, provider.url);
  try {
    const skills = await space.page.evaluate(
      (root) => window.kodaxSpace!.invoke('skill.discover', { projectRoot: root }),
      projectRoot,
    );
    expect(skills.ok && skills.data.skills.map((skill) => skill.name)).toEqual(
      expect.arrayContaining([
        'copywriting',
        'customer-research',
        'draft-response',
        'status-report',
      ]),
    );
    await sendSdkPrompt(space, 'PLAN_SETUP');
    await expect(space.page.getByTestId('conversation-stream')).toContainText(
      'SDK_REPLY:PLAN_SETUP',
    );
    const sessionId = await currentSdkSession(space);
    await waitSdkIdle(space, sessionId);
    const readPermissionMode = async () =>
      (await callSdkPeer(space, 'session.settings.get', { sessionId })).effective?.permissionMode;
    const enterPlanMode = async () => {
      const mode = await space.page.evaluate(
        (id) =>
          window.kodaxSpace!.invoke('session.setPermissionMode', { sessionId: id, mode: 'plan' }),
        sessionId,
      );
      expect(mode).toMatchObject({ ok: true, data: { ok: true } });
      await expect.poll(readPermissionMode).toBe('plan');
    };
    const currentRequestId = () =>
      space.page.evaluate(async (id) => {
        const snapshot = await window.kodaxSpace!.invoke('session.liveSnapshot', { sessionId: id });
        if (!snapshot.ok) throw new Error(snapshot.error.message);
        const request = snapshot.data.interactions.find(
          (item) => item.kind === 'permission',
        )?.request;
        if (!request) throw new Error('Host did not supply the pending plan request');
        return request.reqId;
      }, sessionId);
    await enterPlanMode();
    await sendSdkPrompt(space, 'SDK_PLAN');
    const plan = space.page.getByTestId('permission-finalized-plan');
    await expect(plan).toBeVisible({ timeout: 20_000 });
    expect(await plan.locator('pre').textContent()).toBe(FINALIZED_E2E_PLAN);
    let requestId = await currentRequestId();
    await space.page
      .getByRole('dialog')
      .getByRole('button', { name: 'Allow once (Enter)', exact: true })
      .click();
    await expect(plan).toHaveCount(0);
    await waitSdkIdle(space, sessionId);
    await expect(space.page.getByTestId('conversation-stream')).toContainText('SDK_REPLY:SDK_PLAN');
    await expect.poll(readPermissionMode).toBe('accept-edits');
    const lateAnswer = () =>
      space.page.evaluate(async (reqId) => {
        return window.kodaxSpace!.invoke('permission.answer', {
          reqId,
          decision: 'allow_once',
        });
      }, requestId);
    const firstLateAnswer = await lateAnswer();
    expect(firstLateAnswer, JSON.stringify(firstLateAnswer)).toMatchObject({
      ok: true,
      data: { accepted: false },
    });
    for (const decision of ['deny', 'stop'] as const) {
      await enterPlanMode();
      await sendSdkPrompt(space, 'SDK_PLAN');
      await expect(plan).toBeVisible({ timeout: 20_000 });
      expect(await plan.locator('pre').textContent()).toBe(FINALIZED_E2E_PLAN);
      requestId = await currentRequestId();
      if (decision === 'deny')
        await space.page
          .getByRole('dialog')
          .getByRole('button', { name: 'Deny (Esc)', exact: true })
          .click();
      else
        expect(
          await space.page.evaluate(async (id) => {
            const live = await window.kodaxSpace!.invoke('session.liveSnapshot', { sessionId: id });
            if (!live.ok || !live.data.activeRun) throw new Error('No active plan Run to stop');
            return window.kodaxSpace!.invoke('session.cancel', {
              sessionId: id,
              runId: live.data.activeRun.runId,
              requestId: crypto.randomUUID(),
            });
          }, sessionId),
        ).toMatchObject({ ok: true });
      await expect(plan).toHaveCount(0);
      await waitSdkIdle(space, sessionId);
      expect(await lateAnswer()).toMatchObject({ ok: true, data: { accepted: false } });
      expect(await readPermissionMode()).toBe('plan');
    }
    expect(provider.errors).toEqual([]);
  } finally {
    await provider.close();
    await space.close();
  }
});

test('Host tool image previews survive history reload without executing the tool twice', async () => {
  const provider = await createLocalSdkProvider();
  const { space, projectRoot } = await launchRealSdkSpace(
    `sdk-tool-image-${Date.now()}`,
    provider.url,
  );
  provider.setProject(projectRoot);
  try {
    await writeFile(
      path.join(projectRoot, 'evidence.png'),
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
        'base64',
      ),
    );
    await useDirectTools(space.page);
    await sendSdkPrompt(space, 'SDK_TOOL_IMAGE');
    await expect(space.page.getByTestId('conversation-stream')).toContainText('SDK_REPLY:');
    const sessionId = await currentSdkSession(space);
    await waitSdkIdle(space, sessionId);
    await test.info().attach('image-contract.json', {
      body: JSON.stringify(
        await space.page.evaluate(
          (id) => window.kodaxSpace!.invoke('session.productSnapshot', { sessionId: id }),
          sessionId,
        ),
      ),
      contentType: 'application/json',
    });
    await space.page.getByRole('button', { name: /Ran 1 command/ }).click();
    const preview = space.page
      .getByTestId('tool-call-card')
      .getByTestId('user-image-thumbnail')
      .locator('img');
    await expect(preview).toBeVisible({ timeout: 20_000 });
    await expect
      .poll(() => preview.evaluate((image) => (image as HTMLImageElement).naturalWidth))
      .toBe(1);
    const requests = provider.requests.length;
    await space.page.reload();
    await space.page
      .getByTestId('sidebar-session-row')
      .filter({ hasText: 'SDK_TOOL_IMAGE' })
      .first()
      .click();
    await space.page.getByRole('button', { name: /Ran 1 command/ }).click();
    await expect(preview).toBeVisible({ timeout: 20_000 });
    await expect
      .poll(() => preview.evaluate((image) => (image as HTMLImageElement).naturalWidth))
      .toBe(1);
    expect(provider.requests.length).toBe(requests);
  } finally {
    await provider.close();
    await space.close();
  }
});

test('project prompt commands execute once through the Host preparation entry', async () => {
  const provider = await createLocalSdkProvider();
  const { space, projectRoot } = await launchRealSdkSpace(
    `sdk-prompt-command-${Date.now()}`,
    provider.url,
  );
  try {
    await sendSdkPrompt(space, 'COMMAND_SETUP');
    await expect(space.page.getByTestId('conversation-stream')).toContainText(
      'SDK_REPLY:COMMAND_SETUP',
    );
    await waitSdkIdle(space, await currentSdkSession(space));
    const directory = path.join(projectRoot, '.kodax', 'commands');
    await mkdir(directory, { recursive: true });
    await writeFile(
      path.join(directory, 'migration-probe.md'),
      '---\ndescription: Host command probe\n---\nHOST_COMMAND_BODY $ARGUMENTS\n',
    );
    await space.page.getByTestId('composer-input').fill('/migration-probe exact-argument');
    await space.page.getByTestId('composer-input').press('Escape');
    await space.page.getByTestId('composer-input').press('Enter');
    await expect(space.page.getByTestId('conversation-stream')).toContainText(
      'SDK_REPLY:/migration-probe exact-argument',
    );
    await waitSdkIdle(space, await currentSdkSession(space));
    expect(provider.preparedCommandRequests).toBe(1);
    expect(
      provider.requests.filter((request) => request === '/migration-probe exact-argument'),
    ).toHaveLength(1);
  } finally {
    await provider.close();
    await space.close();
  }
});
