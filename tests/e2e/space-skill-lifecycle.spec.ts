import { expect, test } from '@playwright/test';
import type { SpaceCoderConnectionProjectionT } from '@kodax-space/space-ipc-schema';
import path from 'node:path';
import { closeElectronBounded, launchSpace, type SpaceInstance } from './fixtures.js';
import { stopOwnedTestDaemon } from './fixture-daemon-cleanup.js';
import {
  enableFinance,
  launchSkillSpace,
  seedSkillSessions,
  writeFinanceArchive,
} from './skill-binding-fixture.js';
import { prepareProfile, runs, watchSkillSocket } from './skill-sdk-fixture.js';
import {
  createLocalSdkProvider,
  registerFixtureProvider,
  waitSdkIdle,
} from './sdk-provider-fixture.js';
import { runIsolatedSdkProbe } from './sdk-runtime-probe.js';

async function openFinance(space: SpaceInstance, url: string) {
  const { page, testDataDir } = space;
  await registerFixtureProvider(page, url);
  const [sessionId, south] = await seedSkillSessions(space);
  const file = path.join(testDataDir, 'finance.space-extension');
  await writeFinanceArchive(file, '1.0.0', 'org.example.finance');
  await enableFinance(page, file);
  await page.locator(`[data-testid="sidebar-session-row"][data-session-id="${sessionId}"]`).click();
  return {
    south,
    scope: {
      sessionId: sessionId!,
      surface: 'code' as const,
      projectRoot: path.join(testDataDir, 'North'),
    },
    button: page.getByRole('button', { name: /用报销助手查询.*Skill/ }),
  };
}

async function hostIdentity(
  space: SpaceInstance,
  receipt?: { sessionId: string; id: string; runId: string },
) {
  const { stdout } = await runIsolatedSdkProbe(
    space,
    `assert.ok(client.handshake.revision >= 9);
     assert.ok(client.handshake.methods.includes('skill.resolve'));
     if (process.env.EXPECTED_SKILL_RECEIPT) {
       const {sessionId, id, runId} = JSON.parse(process.env.EXPECTED_SKILL_RECEIPT);
       const {input} = await client.call('input.get', { sessionId, inputId: id });
       assert.equal(input.id, id);
       assert.equal(input.state, 'submitted');
       assert.equal(input.runId, runId);
     }
     process.stdout.write(JSON.stringify({pid: descriptor.pid, runtimeId: client.handshake.host.id}));`,
    { EXPECTED_SKILL_RECEIPT: JSON.stringify(receipt) },
    15_000,
  );
  return JSON.parse(stdout) as { pid: number; runtimeId: string };
}

async function loseReceipt(space: SpaceInstance, sessionId: string, requests: string[]) {
  const { app, page } = space;
  await watchSkillSocket(app, sessionId, 'hold');
  await page.getByRole('button', { name: 'Send to Skill' }).click();
  await expect.poll(() => app.evaluate(() => globalThis.skillWire.lost)).toBeTruthy();
  await expect.poll(() => requests, { timeout: 15_000 }).toHaveLength(1);
  await waitSdkIdle(space, sessionId);
  await app.evaluate(() => {
    globalThis.dropSkillReply();
  });
  await expect(page.getByText(/Acceptance unknown/)).toBeVisible();
  const wire = await app.evaluate(() => globalThis.skillWire);
  expect(wire.submits).toBe(1);
  return wire.lost!;
}

async function restartWithSkillWatch(space: SpaceInstance, testId: string, sessionId: string) {
  await closeElectronBounded(space.app, space.testDataDir);
  await stopOwnedTestDaemon(space.testDataDir);
  return launchSpace(testId, {
    reuseProfile: true,
    onLaunched: (app) => watchSkillSocket(app, sessionId),
  });
}

test('F156: real Host and Space restart recover the original Skill receipt without resubmission', async () => {
  test.setTimeout(90_000);
  const testId = `skill-restart-${Date.now()}`;
  let space = await launchSpace(testId, { prepareProfile });
  const provider = await createLocalSdkProvider();
  try {
    const { scope, button } = await openFinance(space, provider.url);
    const { sessionId } = scope;
    const original = await hostIdentity(space);
    await expect(button).toHaveAttribute('title', /Verified Skill/);
    await button.click();
    const { id, runId } = await loseReceipt(space, sessionId, provider.requests);

    space = await restartWithSkillWatch(space, testId, sessionId);
    const { page } = space;
    await page
      .locator(`[data-testid="sidebar-session-row"][data-session-id="${sessionId}"]`)
      .click();
    await expect(page.getByRole('button', { name: /用报销助手查询.*Skill/ })).toHaveAttribute(
      'title',
      /Verified Skill/,
    );
    const restarted = await hostIdentity(space, { sessionId, id, runId });
    expect(restarted.pid).not.toBe(original.pid);
    expect(restarted.runtimeId).not.toBe(original.runtimeId);
    // A restored draft checks the replacement Host without a manual retry.
    await expect.poll(() => space.app.evaluate(() => globalThis.skillWire.reads)).toEqual([id]);
    await expect(page.getByRole('textbox', { name: 'Skill parameters' })).toBeHidden();
    const receipt = await page.evaluate(
      (input) => window.kodaxSpace!.invoke('space.extensions.recoverSkill', input),
      { ...scope, operationId: id },
    );
    expect(receipt).toMatchObject({ ok: true, data: { state: 'accepted', runId } });
    expect(await runs(space, sessionId)).toEqual([{ id: runId, inputId: id }]);
    expect(await space.app.evaluate(() => globalThis.skillWire.submits)).toBe(0);
    expect(provider.requests).toHaveLength(1);
  } finally {
    await provider.close();
    await space.close();
  }
});

async function waitForRuntimeReady(space: SpaceInstance) {
  await expect
    .poll(() =>
      space.page.evaluate(async () => {
        const snapshot = await window.kodaxSpace!.invoke('runtime.profileSnapshot', undefined);
        return snapshot.ok && snapshot.data.connection.state === 'ready';
      }),
    )
    .toBe(true);
}

test('F156: a deleted session still has its original Skill receipt after Host restart', async () => {
  test.setTimeout(90_000);
  const testId = `skill-deleted-${Date.now()}`;
  let space = await launchSpace(testId, { prepareProfile });
  const provider = await createLocalSdkProvider();
  try {
    const { scope, button } = await openFinance(space, provider.url);
    const { sessionId } = scope;
    const original = await hostIdentity(space);
    await expect(button).toHaveAttribute('title', /Verified Skill/);
    await button.click();
    const { id, runId } = await loseReceipt(space, sessionId, provider.requests);
    await waitForRuntimeReady(space);
    const removed = await space.page.evaluate(
      (sessionId) => window.kodaxSpace!.invoke('session.delete', { sessionId }),
      sessionId,
    );
    expect(removed).toMatchObject({ ok: true, data: { deleted: true } });
    expect(await space.app.evaluate(() => globalThis.skillWire.submits)).toBe(1);
    space = await restartWithSkillWatch(space, testId, sessionId);
    await waitForRuntimeReady(space);
    const restarted = await hostIdentity(space, { sessionId, id, runId });
    expect(restarted.runtimeId).not.toBe(original.runtimeId);
    const result = await space.page.evaluate(
      async (query) => {
        const api = window.kodaxSpace!;
        const text = await api.invoke('space.extensions.recoverSkillText', {
          sessionId: query.sessionId,
        });
        const receipt = await api.invoke('space.extensions.recoverSkill', query);
        return { text, receipt };
      },
      { ...scope, operationId: id },
    );
    expect(result.text).toMatchObject({ ok: true, data: { allowed: false } });
    expect(result.receipt).toMatchObject({ ok: true, data: { state: 'accepted', runId } });
    const wire = await space.app.evaluate(() => globalThis.skillWire);
    expect(wire.reads).toContain(id);
    expect(wire.submits).toBe(0);
    expect(provider.requests).toHaveLength(1);
  } finally {
    await provider.close();
    await space.close();
  }
});

/**
 * Show the renderer a connection of the case's choosing. The app reasserts its own connection on
 * every profile refresh, by push and by snapshot reply, and the renderer keeps the newer one. A
 * simulated stale Host is therefore dated ahead of any refresh of the test: one landing after the
 * case marks the Host stale would make it look connected again, and the restored draft would take
 * its automatic read before the case checks the receipt by hand.
 */
async function pushConnection(
  { page, app }: SpaceInstance,
  changes: Partial<SpaceCoderConnectionProjectionT>,
) {
  const connection = await page.evaluate(async () => {
    const snapshot = await window.kodaxSpace!.invoke('runtime.profileSnapshot', undefined);
    if (!snapshot.ok) throw new Error(snapshot.error.message);
    return snapshot.data.connection;
  });
  await app.evaluate(
    ({ BrowserWindow }, { current, ahead }) => {
      const win = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().startsWith('app://space/'),
      )!;
      const clock = globalThis as unknown as { simulatedConnectionChangedAt?: number };
      clock.simulatedConnectionChangedAt = Math.max(
        Date.now() + (ahead ? 120_000 : 0),
        (clock.simulatedConnectionChangedAt ?? 0) + 1,
      );
      win.webContents.send('runtime.connectionChanged', {
        ...current,
        changedAt: clock.simulatedConnectionChangedAt,
      });
    },
    { current: { ...connection, ...changes }, ahead: changes.stale === true },
  );
}

test('F156: checking a restored receipt while stale preserves one automatic read on reconnect', async () => {
  test.skip(
    !!process.env.SPACE_E2E_EXECUTABLE,
    'Controlling submit requires development Electron.',
  );
  test.setTimeout(75_000);
  const space = await launchSkillSpace(`skill-early-check-${Date.now()}`);
  const provider = await createLocalSdkProvider();
  try {
    const { app, page } = space;
    const { scope, south, button } = await openFinance(space, provider.url);
    await expect(button).toHaveAttribute('title', /Verified Skill/);
    await button.click();
    const send = page.getByRole('button', { name: 'Send to Skill' });
    await expect(send).toBeEnabled();
    // A health refresh must still resolve the Skill before the submit-only disconnect.
    await space.setScenario({ disconnectOnSubmit: true, requests: [] });
    await pushConnection(space, {});
    await expect
      .poll(() => app.evaluate(() => globalThis.skillScenario.requests.length))
      .toBeGreaterThan(0);
    await expect(button).toHaveAttribute('title', /Verified Skill/);
    await expect(send).toBeEnabled();
    await send.click();
    const check = page.getByRole('button', { name: 'Check receipt' });
    await expect(check).toBeEnabled();
    const id = await app.evaluate(() => globalThis.skillScenario.submitted[0]!.requestId);
    await space.setScenario({ disconnectOnSubmit: false });
    await page.locator(`[data-session-id="${south}"][data-testid="sidebar-session-row"]`).click();
    await expect(check).toBeHidden();
    await expect(button).toHaveAttribute('title', /Verified Skill/);
    await watchSkillSocket(app, scope.sessionId);
    const reads = () => app.evaluate(() => globalThis.skillWire.reads);
    await pushConnection(space, { stale: true });
    await expect(button).toHaveAttribute('title', /Skill check temporarily unavailable/);
    await page
      .locator(`[data-session-id="${scope.sessionId}"][data-testid="sidebar-session-row"]`)
      .click();
    await check.click();
    await expect.poll(reads).toEqual([id]);
    await expect(check).toBeEnabled();
    await pushConnection(space, { stale: false });
    await expect.poll(reads).toEqual([id, id]);
    await expect(check).toBeEnabled();
    await pushConnection(space, { stale: true });
    await expect(button).toHaveAttribute('title', /Skill check temporarily unavailable/);
    await pushConnection(space, { stale: false });
    await expect(button).toHaveAttribute('title', /Verified Skill/);
    expect(await reads()).toEqual([id, id]);
    expect(await app.evaluate(() => globalThis.skillScenario.submitted)).toHaveLength(1);
    expect(provider.requests).toHaveLength(0);
  } finally {
    await provider.close();
    await space.close();
  }
});

test('F156: a health refresh during a verified Skill click preserves the first click', async () => {
  test.skip(
    !!process.env.SPACE_E2E_EXECUTABLE,
    'Holding resolution requires development Electron.',
  );
  const space = await launchSkillSpace(`skill-health-${Date.now()}`);
  const provider = await createLocalSdkProvider();
  try {
    const { app, page } = space;
    const { scope, button } = await openFinance(space, provider.url);
    await expect(button).toHaveAttribute('title', /Verified Skill/);
    await button.hover();
    await page.mouse.down();
    await space.setScenario({ held: scope.sessionId });
    await pushConnection(space, {});
    await expect
      .poll(() => app.evaluate(() => globalThis.skillScenario.pending))
      .toBeGreaterThan(0);
    await page.mouse.up();
    await app.evaluate(() => {
      delete globalThis.skillScenario.held;
      globalThis.skillScenario.release?.();
    });
    await expect(page.getByRole('textbox', { name: 'Skill parameters' })).toBeVisible();
    expect(provider.requests).toHaveLength(0);
  } finally {
    await provider.close();
    await space.close();
  }
});

test('F156: refreshing integration health on the same connection preserves a verified draft', async () => {
  const space = await launchSpace(`skill-health-${Date.now()}`, { prepareProfile });
  const provider = await createLocalSdkProvider();
  try {
    const { app, page } = space;
    const { scope, button } = await openFinance(space, provider.url);
    await expect(button).toHaveAttribute('title', /Verified Skill/);
    await button.click();
    const send = page.getByRole('button', { name: 'Send to Skill' });
    const text = page.getByRole('textbox', { name: 'Skill parameters' });
    await text.fill('still editing');
    await expect(send).toBeEnabled();
    await watchSkillSocket(app, scope.sessionId);
    await pushConnection(space, { integrations: { state: 'healthy', domains: [] } });
    await expect.poll(() => app.evaluate(() => globalThis.skillWire.resolves)).toBeGreaterThan(0);
    await expect(button).toHaveAttribute('title', /Verified Skill/);
    await expect(text).toHaveValue('still editing');
    await expect(send).toBeEnabled();
    expect(await app.evaluate(() => globalThis.skillWire.submits)).toBe(0);
    expect(provider.requests).toHaveLength(0);
  } finally {
    await provider.close();
    await space.close();
  }
});

test('F156: packaged Space prepares a verified Skill without executing and keeps templates usable', async () => {
  test.skip(
    !process.env.SPACE_E2E_EXECUTABLE,
    'Set SPACE_E2E_EXECUTABLE to a packaged Space build.',
  );
  test.setTimeout(90_000);
  const space = await launchSpace(`skill-packaged-${Date.now()}`, { prepareProfile });
  const provider = await createLocalSdkProvider();
  try {
    const { page, app } = space;
    expect(await app.evaluate(({ app }) => app.isPackaged)).toBe(true);
    const { scope, button } = await openFinance(space, provider.url);
    await runIsolatedSdkProbe(
      space,
      `assert.ok(client.handshake.revision >= 9);
       const target = {kind: 'skill', origin: 'extension', provider: 'org.example.finance', key: 'expense-query'};
       const result = await client.call('skill.resolve', {sessionId: process.env.SESSION, target});
       assert.equal(result.state, 'ready');
       assert.equal(result.resolved.provenance.verification, 'verified');
       assert.equal(result.resolved.eligibility.explicit, true);`,
      { SESSION: scope.sessionId },
      15_000,
    );
    const result = await page.evaluate(async (scope) => {
      const api = window.kodaxSpace!;
      const status = await api.invoke('space.extensions.skillStatus', scope);
      if (!status.ok) throw new Error(status.error.message);
      const binding = status.data.bindings.find((row) => row.commandId === 'expense')!;
      const { installationId, commandId } = binding;
      const draft = await api.invoke('space.extensions.prepareSkill', {
        ...scope,
        installationId,
        commandId,
      });
      if (!draft.ok) throw new Error(draft.error.message);
      return { status: binding.status.state, draft: draft.data.state };
    }, scope);
    expect(result).toEqual({ status: 'ready', draft: 'ready' });
    await expect(button).toHaveAttribute('title', /Verified Skill/);
    await button.and(page.getByTitle(/Verified Skill/)).click();
    const params = page.getByRole('textbox', { name: 'Skill parameters' });
    await expect(params).toBeVisible();
    await page.getByRole('button', { name: 'Cancel Skill' }).click();
    await expect(params).toBeHidden();
    await page.getByTestId('extension-quick-actions-more').click();
    await page.getByRole('menuitem', { name: /填入报销清单模板/ }).click();
    await expect(page.getByTestId('composer-input')).toContainText('请整理报销所需材料。');
    expect(await runs(space, scope.sessionId)).toHaveLength(0);
    expect(provider.requests).toHaveLength(0);
  } finally {
    await provider.close();
    await space.close();
  }
});
