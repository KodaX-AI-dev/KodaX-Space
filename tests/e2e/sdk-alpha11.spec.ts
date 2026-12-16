import { expect, test } from '@playwright/test';
import { mkdir, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { createSessionManager } from '@kodax-ai/kodax/session';
import { callSdkPeer } from './sdk-peer.js';
import { runIsolatedSdkProbe } from './sdk-runtime-probe.js';
import { randomUUID } from 'node:crypto';
import {
  createLocalSdkProvider,
  launchRealSdkSpace,
  readSdkProductView,
  readSdkHistoryPage,
  sendSdkPrompt,
  waitSdkIdle,
  currentSdkSession,
  welcomeDraftSdkSession,
} from './sdk-provider-fixture.js';
import { readProductItemText } from '../../apps/desktop/renderer/src/lib/productItemContent.js';

test.setTimeout(150_000);
const ORIGINAL = '你😀'.repeat(24_000) + 'ORIGINAL_TAIL_EVIDENCE';
const SESSION = 'alpha11-history';

async function recordJson(name: string, value: unknown) {
  const file = test.info().outputPath(name);
  await writeFile(file, JSON.stringify(value, null, 2));
  await test.info().attach(name, { path: file, contentType: 'application/json' });
}

async function seed(root: string) {
  const project = path.join(root, 'project');
  await mkdir(project, { recursive: true });
  const outputPath = path.join(project, 'saved-tool.txt');
  await writeFile(outputPath, ORIGINAL);
  const manager = createSessionManager({
    sessionsDir: path.join(root, 'sessions'),
    configHome: root,
  });
  await manager.storage.save(SESSION, {
    title: 'ALPHA11_HISTORY',
    gitRoot: project,
    scope: 'user',
    runtimeInfo: { workspaceRoot: project, surface: 'repl' },
    messages: [
      { role: 'user', inputId: 'query', content: 'Read original evidence' },
      {
        role: 'assistant',
        content: [{ type: 'tool_use', id: 'call', name: 'mcp_call', input: {} }],
      },
      {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: 'call',
            content: 'TRUNCATED_PREVIEW',
            metadata: { truncated: true, outputPath },
          },
        ],
      },
      {
        role: 'user',
        content: 'Child delivery',
        _source: 'agent-completed',
        _taskResult: {
          type: 'task_result',
          source: 'child_task',
          taskId: 'child-1',
          status: 'failed',
          summary: '**Child report**\n\n`&quot;`',
        },
      },
      {
        role: 'user',
        content: '<agent-completed>\n**Unknown report**\n</agent-completed>',
        _source: 'agent-completed',
      },
    ],
    uiHistory: [
      {
        id: 'independent',
        type: 'info',
        text: 'Child delivery',
        presentationOnly: true,
        sourceRunId: 'notice-run',
      },
    ],
  });
}

test('alpha.11 restored structured reports and original tool content survive reload through Space IPC', async () => {
  const provider = await createLocalSdkProvider();
  const { space, projectRoot } = await launchRealSdkSpace(
    `alpha11-history-${Date.now()}`,
    provider.url,
    seed,
  );
  try {
    await expect
      .poll(
        async () =>
          space.page.evaluate(async () => {
            const result = await window.kodaxSpace!.invoke('runtime.profileSnapshot', undefined);
            return result.ok ? result.data.connection.state : 'unavailable';
          }),
        { timeout: 30_000 },
      )
      .toBe('ready');
    await space.page
      .getByTestId('sidebar-session-row')
      .filter({ hasText: 'ALPHA11_HISTORY' })
      .click();
    const stream = space.page.getByTestId('conversation-stream');
    // Both saved child reports stay visible as Host info items in their saved order.
    const reports = stream
      .getByTestId('system-notice')
      .filter({ hasText: /(Child|Unknown) report/ });
    await expect(reports).toHaveCount(2, { timeout: 30_000 });
    await expect(reports.first()).toContainText('Child report');
    await expect(reports.last()).toContainText('Unknown report');
    await expect(reports.first()).toContainText('`&quot;`');
    await expect(reports.first()).toHaveAttribute('data-notice-variant', 'info');
    await expect(
      stream.getByTestId('system-notice').filter({ hasText: 'Child delivery' }),
    ).toHaveCount(1);
    const view = await readSdkProductView(space, SESSION);
    const history = await readSdkHistoryPage(space, SESSION);
    for (const items of [view.items, history.productItems ?? []]) {
      const tool = items.find((item) => item.type === 'tool');
      expect(tool?.tool?.outputSaved).toBe(true);
      if (!tool) throw new Error('No saved tool');
      const full = await readProductItemText(
        tool,
        async (cursor) => {
          const reply = await space.page.evaluate(
            (args) => window.kodaxSpace!.invoke('session.productItem', args),
            {
              sessionId: SESSION,
              itemId: tool.id,
              part: 'output' as const,
              ...(cursor ? { cursor } : {}),
            },
          );
          if (!reply.ok) throw new Error(reply.error.message);
          return reply.data;
        },
        'output',
      );
      expect(full).toBe(ORIGINAL);
    }
    await stream.getByRole('button', { name: /Ran 1/ }).first().click();
    await stream.getByTestId('tool-call-card').getByRole('button').first().click();
    await stream.getByRole('button', { name: 'Read full original result', exact: true }).click();
    await expect(stream.getByTestId('tool-original-body')).toHaveText(ORIGINAL);
    const originalPath = path.join(projectRoot, 'saved-tool.txt');
    await rename(originalPath, originalPath + '.held');
    await stream.getByRole('button', { name: 'Read full original result', exact: true }).click();
    await expect(stream.getByRole('alert')).toContainText('Could not read the original result.');
    await rename(originalPath + '.held', originalPath);
    await space.page.reload();
    await space.page
      .getByTestId('sidebar-session-row')
      .filter({ hasText: 'ALPHA11_HISTORY' })
      .click();
    await expect(reports).toHaveCount(2, { timeout: 30_000 });
    await reports.evaluateAll(async (elements) => {
      await Promise.all(
        elements.flatMap((element) =>
          (element.closest('.reveal')?.getAnimations() ?? []).map(
            (animation) => animation.finished,
          ),
        ),
      );
    });
    await space.page.screenshot({ path: test.info().outputPath('alpha11-reports.png') });
    expect(provider.errors).toEqual([]);
  } finally {
    await provider.close();
    await space.close();
  }
});

test('work modes use Host CAS before the first Run and remain fixed afterwards', async () => {
  const provider = await createLocalSdkProvider();
  const { space } = await launchRealSdkSpace(`alpha11-mode-${Date.now()}`, provider.url);
  try {
    const picker = space.page.getByTestId('work-mode-selector');
    const agentChoice = picker.getByRole('radio', { name: 'Agent', exact: true });
    await expect(agentChoice).toBeEnabled();
    await agentChoice.click();
    await expect(agentChoice).toBeChecked();
    const sessionId = await welcomeDraftSdkSession(space);
    await expect
      .poll(async () => {
        const reply = await space.page.evaluate(
          (sessionId) => window.kodaxSpace!.invoke('session.workMode', { sessionId }),
          sessionId,
        );
        return reply.ok ? reply.data.workMode : 'failed';
      })
      .toBe('agent');
    const readSettings = () => callSdkPeer(space, 'session.settings.get', { sessionId });
    const before = await readSettings();
    expect(before.settings.workMode).toBe('agent');
    expect(before.workModeLocked).toBe(false);
    const { stdout } = await runIsolatedSdkProbe(
      space,
      `process.stdout.write(JSON.stringify({ identity: client.handshake.host, methods: client.handshake.methods }));`,
      {},
      15_000,
    );
    const capabilities = JSON.parse(stdout);
    await recordJson('actual-host-capabilities.json', capabilities);
    expect(capabilities.methods).toEqual(
      expect.arrayContaining(['session.settings.get', 'session.settings.update']),
    );
    await callSdkPeer(space, 'session.settings.update', {
      sessionId,
      requestId: randomUUID(),
      patch: { workMode: 'coding' },
      ifRevision: before.revision,
    });
    const stale = await space.page.evaluate(
      (args) => window.kodaxSpace!.invoke('session.setWorkMode', args),
      { sessionId, workMode: 'agent' as const, expectedRevision: before.revision },
    );
    expect(stale.ok).toBe(false);
    expect((await readSettings()).settings.workMode).toBe('coding');
    await expect(picker.getByRole('radio', { name: 'Coding', exact: true })).toBeChecked();
    // v2 keeps Script independent of the work mode, which must stay Coding.
    const toggle = space.page.getByTestId('tool-mode-toggle');
    // A draft with no explicit toolMode uses Script until its first toggle.
    const initialToolMode = before.settings.toolMode ?? 'script';
    await expect(toggle).toHaveAttribute('aria-pressed', String(initialToolMode === 'script'));
    for (const mode of [initialToolMode === 'script' ? 'direct' : 'script', initialToolMode]) {
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-pressed', String(mode === 'script'));
      await expect(toggle).toBeEnabled();
      await expect
        .poll(async () => (await readSettings()).settings)
        .toMatchObject({ workMode: 'coding', toolMode: mode });
    }
    const selected = await readSettings();
    expect(selected.settings.toolMode).toBe(initialToolMode);
    for (const key of ['provider', 'model', 'permissionMode'] as const) {
      expect(selected.settings[key]).toEqual(before.settings[key]);
    }
    await sendSdkPrompt(space, 'HOLD_QUEUE');
    await expect.poll(() => provider.requests, { timeout: 20_000 }).toContain('HOLD_QUEUE');
    await expect(space.page.getByTestId('work-mode-current')).toContainText('Coding');
    await expect(picker).toHaveCount(0);
    const active = await readSettings();
    expect(active.workModeLocked).toBe(true);
    const blocked = await space.page.evaluate(
      (args) => window.kodaxSpace!.invoke('session.setWorkMode', args),
      { sessionId, workMode: 'agent' as const, expectedRevision: active.revision },
    );
    expect(blocked.ok).toBe(false);
    await expect.poll(() => provider.requests).toContain('HOLD_QUEUE');
    provider.release('HOLD_QUEUE');
    await waitSdkIdle(space, sessionId);
    await space.page.reload();
    await space.page
      .locator(`[data-testid=sidebar-session-row][data-session-id="${sessionId}"]`)
      .click();
    await expect(space.page.getByTestId('work-mode-current')).toContainText('Coding', {
      timeout: 30_000,
    });
    await runIsolatedSdkProbe(
      space,
      `await assert.rejects(client.call('session.settings.update', {
        sessionId: process.env.SDK_SESSION, requestId: crypto.randomUUID(), patch: {workMode:'agent'}
      }), {kodaxCode:'conflict'});`,
      { SDK_SESSION: sessionId },
      15_000,
    );
    const after = await readSettings();
    expect(after.workModeLocked).toBe(true);
    expect(after.settings.workMode).toBe('coding');
    for (const key of ['provider', 'model', 'permissionMode', 'toolMode'] as const) {
      expect(after.settings[key]).toEqual(active.settings[key]);
    }
    await recordJson('host-work-mode.json', { before, after });
    expect(provider.errors).toEqual([]);
  } finally {
    await provider.close();
    await space.close();
  }
});

test('alpha.11 thinking and tool argument progress display the Host token estimates', async () => {
  const provider = await createLocalSdkProvider();
  const { space } = await launchRealSdkSpace(`alpha11-estimates-${Date.now()}`, provider.url);
  try {
    for (const [prompt, kind] of [
      ['STREAM_THINKING_ESTIMATE', 'thinking'],
      ['STREAM_TOOL_ESTIMATE', 'tool-input'],
    ] as const) {
      await sendSdkPrompt(space, prompt);
      const sessionId = await currentSdkSession(space);
      await expect
        .poll(async () => (await readSdkProductView(space, sessionId)).activity?.streaming?.kind)
        .toBe(kind);
      const activity = (await readSdkProductView(space, sessionId)).activity!;
      expect(activity.streaming?.estimatedTokenCount).toBeGreaterThan(0);
      // The Host's estimate for the streaming block shows as ~N tokens.
      await expect(space.page.getByTestId('activity-spinner-row')).toContainText(
        /~[0-9.]+k? tokens/,
      );
      await space.page.screenshot({ path: test.info().outputPath(`${kind}-tokens.png`) });
      const stopped = await space.page.evaluate(
        (args) => window.kodaxSpace!.invoke('session.cancel', args),
        { sessionId, runId: activity.runId, requestId: randomUUID() },
      );
      expect(stopped.ok).toBe(true);
      provider.release(prompt);
      await waitSdkIdle(space, sessionId);
    }
    expect(provider.errors).toEqual([]);
  } finally {
    await provider.close();
    await space.close();
  }
});
