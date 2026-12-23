import { expect, test, type Page } from '@playwright/test';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchSpace } from './fixtures.js';
import {
  enableFinance,
  launchSkillSpace,
  seedSkillSessions,
  writeFinanceArchive,
} from './skill-binding-fixture.js';
import {
  createLocalSdkProvider,
  registerFixtureProvider,
  waitSdkIdle,
} from './sdk-provider-fixture.js';
import { buildDeclarativeExtension } from '../../scripts/build-declarative-extension.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('F156: review finance Skill changes, cancel, reject a changed archive and replace disabled', async () => {
  test.setTimeout(90_000);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'space-f156-review-'));
  const filePath = path.join(dir, 'finance.space-extension');
  const space = await launchSpace(`space-f156-review-${Date.now()}`);
  try {
    const { page } = space;
    await writeFinanceArchive(filePath, '1.0.0', 'org.example.finance');
    await space.app.evaluate(({ dialog }, picked) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] });
    }, filePath);
    await page.getByTestId('settings-button').click();
    const settings = page.getByTestId('settings-workspace');
    await settings.getByRole('tab', { name: 'Extensions & components' }).click();
    const install = settings.getByTestId('extension-install');
    const item = settings.getByTestId('extension-item').filter({ hasText: '财务助手' });
    const dialog = page.getByRole('dialog', { name: /财务助手/ });
    await install.click();
    await expect(dialog).toContainText('org.example.finance');
    await expect(dialog).toContainText('expense-query');
    await expect(dialog).toContainText(/unverified/i);
    await expect(item).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Install package' }).click();
    await expect(item).toContainText('org.example.finance');
    const toggle = item.getByRole('switch');
    await expect(toggle).not.toBeChecked();
    await toggle.click();
    await expect(toggle).toBeChecked();

    await writeFinanceArchive(filePath, '2.0.0', 'org.example.updated');
    await install.click();
    await expect(dialog).toContainText(/Changed.*org.example.finance.*org.example.updated/s);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(toggle).toBeChecked();
    await expect(item).toContainText('v1.0.0');
    await install.click();
    await expect(dialog).toContainText('org.example.updated');
    await writeFinanceArchive(filePath, '2.0.0', 'org.example.different');
    await dialog.getByRole('button', { name: 'Replace package' }).click();
    await expect(settings.getByRole('alert')).toContainText(/archive changed/i);
    await expect(toggle).toBeChecked();
    await expect(item).toContainText('org.example.finance');
    await install.click();
    await expect(dialog).toContainText('org.example.different');
    await dialog.getByRole('button', { name: 'Replace package' }).click();
    await expect(item).toContainText('v2.0.0');
    await expect(toggle).not.toBeChecked();
    await expect(item).toContainText('org.example.different');
    await writeFinanceArchive(filePath, '2.1.0', 'org.example.different', true);
    await install.click();
    await expect(dialog).toContainText('annual');
    await expect(dialog).not.toContainText('Removed Skill');
    await expect(dialog).not.toContainText('Added Skill');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
  } finally {
    await space.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('F156: unavailable finance bindings explain why while local templates still work', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'space-f156-offline-'));
  const filePath = path.join(dir, 'finance.space-extension');
  const space = await launchSpace(`space-f156-offline-${Date.now()}`);
  const provider = await createLocalSdkProvider();
  try {
    const { page } = space;
    await writeFinanceArchive(filePath, '1.0.0', 'org.example.finance');
    await enableFinance(page, filePath);
    const composer = page.getByTestId('composer-input');
    await composer.fill('已有草稿');
    const bar = page.getByTestId('extension-quick-actions-bar');
    await bar.getByRole('button', { name: /用报销助手查询.*Skill/ }).click({ timeout: 5000 });
    await expect(page.getByText(/Select a session to check this Skill/)).toBeVisible();
    await expect(composer).toHaveText('已有草稿');
    await bar.getByTestId('extension-quick-actions-more').click();
    await expect(page.getByRole('menuitem', { name: /用报销助手查询.*Skill/ })).toBeVisible();
    await page.getByRole('menuitem', { name: /填入报销清单模板/ }).click();
    await expect(composer).toHaveText(/已有草稿\s+请整理报销所需材料。/, { useInnerText: true });
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+P' : 'Control+Shift+P');
    const palette = page.getByRole('dialog');
    await palette.getByRole('textbox').fill('org.example.finance-actions:expense');
    await expect(palette).toContainText(/Select a session to check this Skill/);
    await page.keyboard.press('Enter');
    await expect(palette).toHaveCount(0);
    await expect(composer).toHaveText(/已有草稿\s+请整理报销所需材料。$/, { useInnerText: true });
    const sessions = await page.evaluate(() => window.kodaxSpace!.invoke('session.list', {}));
    if (!sessions.ok) throw new Error(sessions.error.message);
    expect(sessions.data.sessions).toHaveLength(0);
    // The development Host can check for the missing dependency. Packaged builds
    // must keep reporting unsupported even with a real managed session.
    await registerFixtureProvider(page, provider.url);
    const [north] = await seedSkillSessions(space);
    await page.locator(`[data-testid="sidebar-session-row"][data-session-id="${north}"]`).click();
    const skill = bar.getByRole('button', { name: /用报销助手查询.*Skill/ });
    const unavailable = await space.app.evaluate(({ app }) => app.isPackaged)
      ? /cannot verify the exact Skill/
      : /Skill not found or hidden|cannot verify the exact Skill/;
    await expect(skill).toHaveAttribute('title', unavailable);
    await skill.click();
    await expect(page.getByText(unavailable)).toBeVisible();
    await bar.getByTestId('extension-quick-actions-more').click();
    await page.getByRole('menuitem', { name: /填入报销清单模板/ }).click();
    await expect(composer).toContainText('请整理报销所需材料。');
    expect(provider.requests).toHaveLength(0);
  } finally {
    await provider.close();
    await space.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('F156: late project checks, private failures and recovery stay scoped across all Skill entries', async () => {
  test.setTimeout(100_000);
  const space = await launchSkillSpace(`skill-status-${Date.now()}`);
  const provider = await createLocalSdkProvider();
  try {
    const { page, app, setScenario } = space;
    await registerFixtureProvider(page, provider.url);
    const [north, south, partner] = await seedSkillSessions(space);
    const filePath = path.join(space.testDataDir, 'finance.space-extension');
    await writeFinanceArchive(filePath, '1.0.0', 'org.example.finance');
    await enableFinance(page, filePath);
    const session = (id: string) =>
      page.locator(`[data-testid="sidebar-session-row"][data-session-id="${id}"]`);
    const button = page.getByRole('button', { name: /用报销助手查询.*Skill/ });
    const more = page.getByTestId('extension-quick-actions-more');
    const menu = page.getByRole('menu');
    const switchMenuToPalette = async () => {
      // Escape returns focus on the next frame. Start inside the menu so the
      // trigger cannot already satisfy the focus check before restoration.
      await menu.getByRole('menuitem', { name: /填入报销清单模板/ }).press('Escape');
      await expect(more).toBeFocused();
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+P' : 'Control+Shift+P');
      const palette = page.getByRole('dialog');
      await palette.getByRole('textbox').fill('org.example.finance-actions:expense');
      return palette;
    };
    await setScenario({ held: north });
    await session(north!).click();
    await expect(button).toHaveAttribute('title', /Checking Skill/);
    await expect
      .poll(() => app.evaluate(() => globalThis.skillScenario.pending))
      .toBeGreaterThan(0);
    await setScenario({ state: 'not_found' });
    await session(south!).click();
    await expect(button).toHaveAttribute('title', /Skill not found/);
    await app.evaluate(() => {
      globalThis.skillScenario.release?.();
    });
    await expect.poll(() => app.evaluate(() => globalThis.skillScenario.pending)).toBe(0);
    await expect(button).toHaveAttribute('title', /Skill not found/);
    for (const [state, reason] of [
      ['ambiguous', /Multiple matching Skills/],
      ['unverified', /Skill source is unverified/],
      ['policy_blocked', /Skill is restricted/],
      ['ready', /Verified Skill.*org.example.finance.*expense-query/],
      ['offline', /Skill check temporarily unavailable/],
    ] as const) {
      await setScenario({ state });
      await more.click();
      await expect(menu).toContainText(reason);
      await expect(button).toHaveAttribute('title', reason);
      await expect(menu).not.toContainText(/private|secret/);
      const palette = await switchMenuToPalette();
      await expect(palette).toContainText(reason);
      await page.keyboard.press('Escape');
      await expect(palette).toBeHidden();
    }
    await more.click();
    await menu.getByRole('menuitem', { name: /填入报销清单模板/ }).click();
    await expect(page.getByTestId('composer-input')).toHaveText('请整理报销所需材料。');
    await page.getByTestId('settings-button').click();
    const settings = page.getByTestId('settings-workspace');
    await settings.getByRole('tab', { name: 'Extensions & components' }).click();
    const item = settings.getByTestId('extension-item').filter({ hasText: '财务助手' });
    await expect(item).toContainText(/Skill check temporarily unavailable/);
    await setScenario({ state: 'ready', ttl: 900 });
    await item.getByRole('button', { name: 'Refresh Skill status' }).click();
    await expect(item).toContainText(/Verified Skill.*org.example.finance.*expense-query/);
    await expect(item).toContainText(/Skill check temporarily unavailable/);
    await setScenario({ ttl: 60_000 });
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Partner', exact: true }).click();
    await session(partner!).click();
    await more.click();
    await expect(menu).toContainText(/Verified Skill/);
    await expect(await switchMenuToPalette()).toContainText(/Verified Skill/);
    const queries = await app.evaluate(() => globalThis.skillScenario.requests);
    expect(provider.requests).toHaveLength(0);
    expect(new Set(queries.map((q) => q.sessionId))).toEqual(new Set([north, south, partner]));
    for (const query of queries)
      expect(query.target).toEqual({
        kind: 'skill',
        origin: 'extension',
        provider: 'org.example.finance',
        key: 'expense-query',
      });
  } finally {
    await provider.close();
    await space.close();
  }
});

test('F156: prepare and edit a verified Skill without executing from any entry', async () => {
  test.setTimeout(90_000);
  const space = await launchSkillSpace(`skill-draft-${Date.now()}`);
  const provider = await createLocalSdkProvider();
  try {
    const { page } = space;
    await registerFixtureProvider(page, provider.url);
    const [north, , partner] = await seedSkillSessions(space);
    const filePath = path.join(space.testDataDir, 'finance.space-extension');
    await writeFinanceArchive(filePath, '1.0.0', 'org.example.finance');
    await enableFinance(page, filePath);
    const session = (id: string) =>
      page.locator(`[data-testid="sidebar-session-row"][data-session-id="${id}"]`);
    await session(north!).click();
    const button = page.getByRole('button', { name: /用报销助手查询.*Skill/ });
    await expect(button).toHaveAttribute('title', /Verified Skill/);
    await button.click();
    const args = page.getByRole('textbox', { name: 'Skill parameters' });
    await expect(args).toHaveValue('查询本月报销进度');
    await expect(page.getByText(/Entry.*财务助手.*org.example.finance-actions/)).toBeVisible();
    await expect(
      page.getByText(/Verified Skill.*org.example.finance.*expense-query/),
    ).toBeVisible();
    const edited = '/review\n!echo expense-query';
    await args.fill(edited);
    await args.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
    await args.dispatchEvent('keydown', { key: 'Enter' });
    await page.getByRole('button', { name: 'Send to Skill' }).dispatchEvent('click');
    await args.press('Control+Enter');
    await expect(args).toHaveValue(edited);
    await page.getByRole('button', { name: 'Cancel Skill' }).click();
    await expect(args).toHaveValue(edited);
    await page.getByRole('button', { name: 'Keep text only' }).click();
    const composer = page.getByTestId('composer-input');
    await expect(composer).toHaveText(/review.*!echo expense-query/s);
    await composer.fill('');
    await page.getByTestId('extension-quick-actions-more').click();
    const menu = page.getByRole('menu');
    await expect(menu).toContainText(/Verified Skill/);
    await menu.getByRole('menuitem', { name: /用报销助手查询/ }).click();
    await expect(args).toHaveValue('查询本月报销进度');
    await page.getByRole('button', { name: 'Cancel Skill' }).click();
    await expect(composer).toHaveText('');
    await page.getByRole('button', { name: 'Partner', exact: true }).click();
    await session(partner!).click();
    await expect(page.getByTestId('conversation-stream')).toHaveAttribute(
      'data-session-id',
      partner!,
    );
    await expect(button).toHaveAttribute('title', /Verified Skill/);
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+P' : 'Control+Shift+P');
    const palette = page.getByRole('dialog');
    const query = palette.getByRole('textbox');
    await query.pressSequentially('org.example.finance-actions:expense');
    await expect(palette).toContainText(/Verified Skill/);
    await query.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
    await expect(palette).toBeVisible();
    await query.press('Enter');
    await expect(args).toHaveValue('查询本月报销进度');
    await page.getByRole('button', { name: 'Keep text only' }).click();
    await expect(composer).toHaveText('查询本月报销进度');
    expect(provider.requests).toHaveLength(0);
  } finally {
    await provider.close();
    await space.close();
  }
});

test('F156: confirm an exact Skill once on each surface, track the result and stop the original Run', async () => {
  test.setTimeout(100_000);
  const space = await launchSkillSpace(`skill-send-${Date.now()}`);
  const provider = await createLocalSdkProvider();
  try {
    const { page, app } = space;
    await registerFixtureProvider(page, provider.url);
    const [north, , partner] = await seedSkillSessions(space);
    const filePath = path.join(space.testDataDir, 'finance.space-extension');
    await writeFinanceArchive(filePath, '1.0.0', 'org.example.finance');
    await enableFinance(page, filePath);
    const args = page.getByRole('textbox', { name: 'Skill parameters' });
    const send = page.getByRole('button', { name: 'Send to Skill' });
    const text = '/review\n!expense-query  ';
    const submitted = () => app.evaluate(() => globalThis.skillScenario.submitted);
    for (const id of [north!, partner!]) {
      if (id === partner) {
        await page.getByRole('button', { name: 'Partner', exact: true }).click();
        await space.setScenario({ holdRun: true });
      }
      await page.locator(`[data-testid="sidebar-session-row"][data-session-id="${id}"]`).click();
      const button = page.getByRole('button', { name: /用报销助手查询.*Skill/ });
      await expect(button).toHaveAttribute('title', /Verified Skill/);
      await button.click();
      await args.fill('   ');
      await expect(send).toBeDisabled();
      await args.fill(text);
      if (id === north) await send.dblclick();
      else await args.press('Enter');
      await expect(args).toBeHidden();
      const calls = await submitted();
      expect(calls).toHaveLength(id === north ? 1 : 2);
      expect(calls.at(-1)).toEqual({
        sessionId: id,
        requestId: expect.any(String),
        text,
        delivery: 'immediate',
        skill: {
          target: {
            origin: 'extension',
            kind: 'skill',
            provider: 'org.example.finance',
            key: 'expense-query',
          },
          evidence: 'secret',
        },
      });
      if (id === north) {
        await expect(page.getByTestId('conversation-stream')).toContainText(
          'SDK_REPLY:EXPENSE_RESULT',
        );
      } else {
        await expect.poll(() => provider.requests).toContain('HOLD_CANCEL');
        await page.evaluate(async () => {
          const result = await window.kodaxSpace!.invoke('space.extensions.setEnabled', {
            extensionId: 'org.example.finance-actions',
            enabled: false,
          });
          if (!result.ok) throw new Error(result.error.message);
        });
        await page.getByRole('button', { name: 'Stop generation', exact: true }).click();
      }
      await waitSdkIdle(space, id);
    }
    expect(provider.requests).toEqual(['EXPENSE_RESULT', 'HOLD_CANCEL']);
  } finally {
    await provider.close();
    await space.close();
  }
});

test('F156: reject changed implementation, policy or idle state at admission without fallback', async () => {
  test.setTimeout(90_000);
  const space = await launchSkillSpace(`skill-refusal-${Date.now()}`);
  const provider = await createLocalSdkProvider();
  try {
    const { page, app } = space;
    await registerFixtureProvider(page, provider.url);
    const [north] = await seedSkillSessions(space);
    const filePath = path.join(space.testDataDir, 'finance.space-extension');
    await writeFinanceArchive(filePath, '1.0.0', 'org.example.finance');
    await enableFinance(page, filePath);
    await page.locator(`[data-testid="sidebar-session-row"][data-session-id="${north}"]`).click();
    const button = page.getByRole('button', { name: /用报销助手查询.*Skill/ });
    await expect(button).toHaveAttribute('title', /Verified Skill/);
    await button.click();
    const args = page.getByRole('textbox', { name: 'Skill parameters' });
    await args.fill('!audit\n/review');
    const recheck = page.getByRole('button', { name: 'Recheck Skill' });
    const send = page.getByRole('button', { name: 'Send to Skill' });
    // If the operation cannot be saved for recovery, the Host must never receive it.
    const restoreStorage = await page.evaluateHandle(() => {
      const write = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (this === localStorage && value.includes('!audit'))
          throw new DOMException('Storage full', 'QuotaExceededError');
        write.call(this, key, value);
      };
      return () => {
        Storage.prototype.setItem = write;
      };
    });
    try {
      await send.click();
      await expect(page.getByText(/Cannot access the saved Skill draft/).first()).toBeVisible();
      await expect(args).toHaveValue('!audit\n/review');
      await expect(send).toBeEnabled();
      expect(await app.evaluate(() => globalThis.skillScenario.submitted)).toHaveLength(0);
    } finally {
      await restoreStorage.evaluate((restore) => restore());
    }
    for (const [rejection, message] of [
      ['stale', 'Skill changed or expired.'],
      ['denied', 'Skill denied.'],
      ['busy', 'Session busy.'],
    ] as const) {
      if (rejection !== 'stale') await recheck.click();
      await expect(send).toBeEnabled();
      await space.setScenario({ rejection });
      await send.click();
      await expect(page.getByText(message, { exact: false }).first()).toBeVisible();
      await expect(recheck).toBeVisible();
      await expect(args).toHaveValue('!audit\n/review');
    }
    expect(await app.evaluate(() => globalThis.skillScenario.submitted)).toHaveLength(3);
    expect(provider.requests).toEqual([]);
  } finally {
    await provider.close();
    await space.close();
  }
});

test('F156: release the installation lock during admission and replay only the original receipt', async () => {
  test.setTimeout(90_000);
  const space = await launchSkillSpace(`skill-handoff-${Date.now()}`);
  const provider = await createLocalSdkProvider();
  try {
    const { page, app } = space;
    await registerFixtureProvider(page, provider.url);
    const [north] = await seedSkillSessions(space);
    const filePath = path.join(space.testDataDir, 'finance.space-extension');
    await writeFinanceArchive(filePath, '1.0.0', 'org.example.finance');
    await enableFinance(page, filePath);
    await page.locator(`[data-testid="sidebar-session-row"][data-session-id="${north}"]`).click();
    await expect(page.getByRole('button', { name: /用报销助手查询.*Skill/ })).toHaveAttribute(
      'title',
      /Verified Skill/,
    );
    const scope = {
      projectRoot: path.join(space.testDataDir, 'North'),
      sessionId: north!,
      surface: 'code' as const,
    };
    const request = await page.evaluate(async (scope) => {
      const api = window.kodaxSpace!;
      const catalog = await api.invoke('space.extensions.uiCatalog', {});
      if (!catalog.ok) throw new Error(catalog.error.message);
      const installationId = catalog.data.entries.find(
        (row) => row.extensionId === 'org.example.finance-actions',
      )!.installationId;
      const draft = await api.invoke('space.extensions.prepareSkill', {
        ...scope,
        installationId,
        commandId: 'expense',
      });
      if (!draft.ok || draft.data.state !== 'ready') throw new Error('Skill not ready');
      return {
        ...scope,
        draftId: draft.data.draftId,
        text: '!audit',
        operationId: crypto.randomUUID(),
      };
    }, scope);
    const send = (input = request) =>
      page.evaluate(
        (params) => window.kodaxSpace!.invoke('space.extensions.sendSkill', params),
        input,
      );
    await space.setScenario({ holdSubmit: true });
    const first = send();
    await expect.poll(() => app.evaluate(() => globalThis.skillScenario.submitted)).toHaveLength(1);
    const duplicate = send();
    await page.evaluate(async () => {
      const result = await window.kodaxSpace!.invoke('space.extensions.uninstall', {
        extensionId: 'org.example.finance-actions',
      });
      if (!result.ok) throw new Error(result.error.message);
    });
    await app.evaluate(() => globalThis.skillScenario.release?.());
    const receipt = await first;
    expect(receipt).toMatchObject({
      ok: true,
      data: { state: 'accepted', runId: expect.any(String) },
    });
    expect(await duplicate).toEqual(receipt);
    expect(await send()).toEqual(receipt);
    expect((await send({ ...request, text: 'different' })).ok).toBe(false);
    expect(await send({ ...request, operationId: crypto.randomUUID() })).toMatchObject({
      data: { state: 'rejected' },
    });
    const chat = await page.evaluate(
      ({ sessionId, operationId }) =>
        window.kodaxSpace!.invoke('session.send', {
          sessionId,
          operationId,
          prompt: 'replay',
          queueMode: 'interrupt',
        }),
      request,
    );
    expect(chat.ok).toBe(false);
    await expect(page.getByTestId('conversation-stream')).toContainText('SDK_REPLY:EXPENSE_RESULT');
    expect(await app.evaluate(() => globalThis.skillScenario.submitted)).toHaveLength(1);
    expect(provider.requests).toEqual(['EXPENSE_RESULT']);
  } finally {
    await provider.close();
    await space.close();
  }
});

test('F156: recover a lost Skill receipt after restart and uninstall without another Run', async () => {
  test.setTimeout(90_000);
  const space = await launchSkillSpace(`skill-receipt-${Date.now()}`);
  const provider = await createLocalSdkProvider();
  try {
    let { page } = space;
    await registerFixtureProvider(page, provider.url);
    const [north, south] = await seedSkillSessions(space);
    const filePath = path.join(space.testDataDir, 'finance.space-extension');
    await writeFinanceArchive(filePath, '1.0.0', 'org.example.finance');
    await enableFinance(page, filePath);
    const select = (id: string) =>
      page.locator(`[data-testid="sidebar-session-row"][data-session-id="${id}"]`).click();
    await select(north!);
    const button = page.getByRole('button', { name: /用报销助手查询.*Skill/ });
    await expect(button).toHaveAttribute('title', /Verified Skill/);
    await button.click();
    await space.setScenario({ loseReceipt: true });
    await page.getByRole('button', { name: 'Send to Skill' }).click();
    await expect(page.getByText(/Acceptance unknown/)).toBeVisible();
    await expect.poll(() => provider.requests).toEqual(['EXPENSE_RESULT']);
    const { submitted, runId } = await space.app.evaluate(() => globalThis.skillScenario);
    expect(submitted).toHaveLength(1);
    expect(runId).toBeTruthy();
    const query = {
      sessionId: north!,
      surface: 'code' as const,
      projectRoot: path.join(space.testDataDir, 'North'),
      operationId: submitted[0]!.requestId,
    };
    const check = (input = query) =>
      page.evaluate(
        (params) => window.kodaxSpace!.invoke('space.extensions.recoverSkill', params),
        input,
      );
    const wrongSession = {
      ...query,
      sessionId: south!,
      projectRoot: path.join(space.testDataDir, 'South'),
    };
    expect((await check(wrongSession)).ok).toBe(false);
    await page.evaluate(async () => {
      const result = await window.kodaxSpace!.invoke('space.extensions.uninstall', {
        extensionId: 'org.example.finance-actions',
      });
      if (!result.ok) throw new Error(result.error.message);
    });
    await waitSdkIdle(space, north!);
    page = await space.restart();
    await select(north!);
    await expect(page.getByText(/Skill accepted\. Follow the Run/).first()).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Skill parameters' })).toBeHidden();
    expect(await check()).toMatchObject({ ok: true, data: { state: 'accepted', runId } });
    const replay = await page.evaluate(
      ({ sessionId, operationId }) =>
        window.kodaxSpace!.invoke('session.send', {
          sessionId,
          operationId,
          prompt: 'replay',
          queueMode: 'interrupt',
        }),
      query,
    );
    expect(replay.ok).toBe(false);
    expect(provider.requests).toEqual(['EXPENSE_RESULT']);
  } finally {
    await provider.close();
    await space.close();
  }
});

test('F156: freeze on timeout and keep later edits through missing and late receipts', async () => {
  test.setTimeout(90_000);
  const space = await launchSkillSpace(`skill-timeout-${Date.now()}`);
  const provider = await createLocalSdkProvider();
  try {
    const { page, app } = space;
    await registerFixtureProvider(page, provider.url);
    const [north] = await seedSkillSessions(space);
    const filePath = path.join(space.testDataDir, 'finance.space-extension');
    await writeFinanceArchive(filePath, '1.0.0', 'org.example.finance');
    await enableFinance(page, filePath);
    await page.locator(`[data-testid="sidebar-session-row"][data-session-id="${north}"]`).click();
    const button = page.getByRole('button', { name: /用报销助手查询.*Skill/ });
    await expect(button).toHaveAttribute('title', /Verified Skill/);
    await button.click();
    await space.setScenario({ holdSubmit: true });
    const args = page.getByRole('textbox', { name: 'Skill parameters' });
    await args.fill('original');
    await args.press('Enter');
    const check = page.getByRole('button', { name: 'Check receipt' });
    await expect(check).toBeVisible({ timeout: 15_000 });
    await check.click();
    await expect(check).toBeEnabled();
    await expect(args).toHaveValue('original');
    await expect(args).not.toBeEditable();
    await args.press('Enter');
    await expect(page.getByRole('button', { name: /Send to Skill|Recheck Skill/ })).toHaveCount(0);
    const composer = page.getByTestId('composer-input');
    await composer.fill('my next message');
    await app.evaluate(() => globalThis.skillScenario.release?.());
    await expect.poll(() => provider.requests).toEqual(['EXPENSE_RESULT']);
    await check.click();
    await expect(args).toBeHidden();
    await expect(composer).toHaveText('my next message');
    expect(await app.evaluate(() => globalThis.skillScenario.submitted)).toHaveLength(1);
  } finally {
    await provider.close();
    await space.close();
  }
});

async function reviewPendingRequests(page: Page) {
  const review = page.getByRole('button', { name: 'Review pending Skill request' });
  const args = page.getByRole('textbox', { name: 'Skill parameters' });
  const texts: string[] = [];
  for (const index of [0, 1]) {
    await expect(review).toHaveCount(2);
    await review.nth(index).click();
    await expect(args).not.toBeEditable();
    await page.getByRole('button', { name: 'Check receipt' }).click();
    await args.press('Enter');
    texts.push(await args.inputValue());
    await expect(
      page.getByRole('button', { name: /Send to Skill|Recheck Skill|Keep text only/ }),
    ).toHaveCount(0);
    await page.getByRole('button', { name: 'Close review', exact: true }).click();
    await expect(args).toBeHidden();
  }
  expect(texts.sort()).toEqual(['first', 'second']);
  await expect(review).toHaveCount(2);
}

test('F156: review unknown receipts after two empty sessions disappear without resending', async () => {
  test.setTimeout(90_000);
  const space = await launchSkillSpace(`skill-transient-${Date.now()}`);
  const provider = await createLocalSdkProvider();
  try {
    let { page } = space;
    await registerFixtureProvider(page, provider.url);
    const [, south, , second] = await seedSkillSessions(space, true);
    const filePath = path.join(space.testDataDir, 'finance.space-extension');
    await writeFinanceArchive(filePath, '1.0.0', 'org.example.finance');
    await enableFinance(page, filePath);
    await space.setScenario({ disconnectOnSubmit: true });
    for (const [id, text] of [[south, 'first'], [second, 'second']] as const) {
      await page.locator(`[data-testid="sidebar-session-row"][data-session-id="${id}"]`).click();
      const button = page.getByRole('button', { name: /用报销助手查询.*Skill/ });
      await expect(button).toHaveAttribute('title', /Verified Skill/);
      await button.click();
      await page.getByRole('textbox', { name: 'Skill parameters' }).fill(text);
      await page.getByRole('button', { name: 'Send to Skill' }).click();
      await expect(page.getByText(/Acceptance unknown/)).toBeVisible();
    }
    const { submitted } = await space.app.evaluate(() => globalThis.skillScenario);
    expect(submitted.map((request) => request.sessionId)).toEqual([south, second]);
    page = await space.restart();
    await page.getByText('South', { exact: true }).first().hover();
    await page.getByRole('button', { name: 'New session in this project: South' }).click();
    await reviewPendingRequests(page);
    const query = {
      projectRoot: path.join(space.testDataDir, 'South'),
      surface: 'code' as const,
      sessionId: south!,
      operationId: submitted[0]!.requestId,
    };
    const check = (input = query) =>
      page.evaluate(
        (params) => window.kodaxSpace!.invoke('space.extensions.recoverSkill', params),
        input,
      );
    expect(await check()).toMatchObject({ ok: true, data: { state: 'unknown' } });
    expect((await check({ ...query, projectRoot: space.testDataDir })).ok).toBe(false);
    expect((await check({ ...query, sessionId: second! })).ok).toBe(false);
    expect(provider.requests).toEqual([]);
  } finally {
    await provider.close();
    await space.close();
  }
});

test('F156: restore edits only in their original session and recheck after restart', async () => {
  test.setTimeout(100_000);
  const space = await launchSkillSpace(`skill-restore-${Date.now()}`);
  const provider = await createLocalSdkProvider();
  try {
    let { page } = space;
    await registerFixtureProvider(page, provider.url);
    const [north, south] = await seedSkillSessions(space);
    const filePath = path.join(space.testDataDir, 'finance.space-extension');
    await writeFinanceArchive(filePath, '1.0.0', 'org.example.finance');
    await enableFinance(page, filePath);
    const select = (id: string) =>
      page.locator(`[data-testid="sidebar-session-row"][data-session-id="${id}"]`).click();
    const args = () => page.getByRole('textbox', { name: 'Skill parameters' });
    const recheck = () => page.getByRole('button', { name: 'Recheck Skill' });
    const button = page.getByRole('button', { name: /用报销助手查询.*Skill/ });
    // The SDK persists a normal session only after its first message.
    await select(north!);
    const chatId = crypto.randomUUID();
    const ordinary = await page.evaluate(
      (input) => window.kodaxSpace!.invoke('session.send', { ...input, queueMode: 'interrupt' }),
      { sessionId: north!, operationId: chatId, prompt: 'ordinary request' },
    );
    expect(ordinary).toMatchObject({ ok: true, data: { accepted: true } });
    await expect(page.getByTestId('conversation-stream')).toContainText(
      'SDK_REPLY:ordinary request',
    );
    await waitSdkIdle(space, north!);
    const priorRequests = [...provider.requests];
    for (const [id, text] of [
      [north!, '/review\n!north'],
      [south!, 'south'],
    ] as const) {
      await select(id);
      await expect(button).toHaveAttribute('title', /Verified Skill/);
      await button.click();
      await args().fill(text);
    }
    await select(north!);
    await expect(args()).toHaveValue('/review\n!north');
    await expect(recheck()).toBeVisible();
    await space.setScenario({ state: 'policy_blocked' });
    await recheck().click();
    await expect(page.getByText(/Skill is restricted or the session is busy/)).toBeVisible();
    await expect(args()).toHaveValue('/review\n!north');
    await expect(page.getByRole('button', { name: 'Send to Skill' })).toHaveCount(0);
    expect(await space.app.evaluate(() => globalThis.skillScenario.submitted)).toHaveLength(0);
    await space.setScenario({ state: 'ready' });
    await recheck().click();
    await expect(
      page.getByText(/Verified Skill.*org.example.finance.*expense-query/),
    ).toBeVisible();
    await expect(args()).toHaveValue('/review\n!north');
    // This project has a saved conversation. The other one is an empty, transient session.
    const canRecover = async (sessionId: string) =>
      page.evaluate(async (sessionId) => {
        const result = await window.kodaxSpace!.invoke('space.extensions.recoverSkillText', {
          sessionId,
        });
        if (!result.ok) throw new Error(result.error.message);
        return result.data.allowed;
      }, sessionId);
    expect(await canRecover(south!)).toBe(false);
    page = await space.restart();
    expect(await canRecover(north!)).toBe(false);
    const archive = async (archived: boolean) =>
      page.evaluate(
        async (input) => {
          const result = await window.kodaxSpace!.invoke('session.flags.set', input);
          if (!result.ok) throw new Error(result.error.message);
        },
        { sessionId: south!, archived },
      );
    await archive(true);
    expect(await canRecover(south!)).toBe(false);
    await archive(false);
    const recover = page.getByRole('button', { name: 'Review unsent Skill text' });
    await expect(recover).toHaveCount(0);
    await select(north!);
    await expect(args()).toHaveValue('/review\n!north');
    await expect(recheck()).toBeVisible();
    await args().press('Enter');
    const changedKind = await page.evaluate(
      async (scope) => {
        const { operationId, ...context } = scope;
        const catalog = await window.kodaxSpace!.invoke('space.extensions.uiCatalog', {});
        if (!catalog.ok) throw new Error(catalog.error.message);
        const installationId = catalog.data.entries.find(
          (e) => e.extensionId === 'org.example.finance-actions',
        )!.installationId;
        const prepared = await window.kodaxSpace!.invoke('space.extensions.prepareSkill', {
          ...context,
          installationId,
          commandId: 'expense',
        });
        if (!prepared.ok || prepared.data.state !== 'ready') throw new Error('not ready');
        return window.kodaxSpace!.invoke('space.extensions.sendSkill', {
          ...context,
          operationId,
          draftId: prepared.data.draftId,
          text: 'different intent',
        });
      },
      {
        projectRoot: path.join(space.testDataDir, 'North'),
        sessionId: north!,
        surface: 'code' as const,
        operationId: chatId,
      },
    );
    expect(changedKind.ok).toBe(false);
    await expect(page.getByTestId('composer-input')).toBeHidden();
    await expect(page.getByRole('button', { name: /用报销助手查询.*Skill/ })).toHaveAttribute(
      'title',
      /Verified Skill/,
    );
    await recheck().click();
    await expect(
      page.getByText(/Verified Skill.*org.example.finance.*expense-query/),
    ).toBeVisible();
    await page.getByText('South', { exact: true }).first().hover();
    await page.getByRole('button', { name: 'New session in this project: South' }).click();
    await expect(recover).toBeVisible();
    await recover.click();
    await expect(args()).toHaveValue('south');
    await expect(recheck()).toHaveCount(0);
    await page.getByRole('button', { name: 'Keep text only' }).click();
    await expect(page.getByTestId('composer-input')).toHaveText('south');
    await expect(recover).toHaveCount(0);
    const removed = await page.evaluate(
      (sessionId) => window.kodaxSpace!.invoke('session.delete', { sessionId }),
      south!,
    );
    expect(removed.ok && removed.data.deleted).toBe(true);
    expect(await canRecover(south!)).toBe(false);
    expect(provider.requests).toEqual(priorRequests);
  } finally {
    await provider.close();
    await space.close();
  }
});

test('F156: revoke a prepared Skill on disable, replacement, expiry and removal', async () => {
  test.setTimeout(90_000);
  const space = await launchSkillSpace(`skill-change-${Date.now()}`);
  const provider = await createLocalSdkProvider();
  try {
    const { page, setScenario } = space;
    await registerFixtureProvider(page, provider.url);
    const [north] = await seedSkillSessions(space);
    const filePath = path.join(space.testDataDir, 'finance.space-extension');
    await writeFinanceArchive(filePath, '1.0.0', 'org.example.finance');
    await enableFinance(page, filePath);
    await page.locator(`[data-testid="sidebar-session-row"][data-session-id="${north}"]`).click();
    const button = page.getByRole('button', { name: /用报销助手查询.*Skill/ });
    await expect(button).toHaveAttribute('title', /Verified Skill/);
    await button.click();
    const args = page.getByRole('textbox', { name: 'Skill parameters' });
    await args.fill('keep my changes');
    const recheck = page.getByRole('button', { name: 'Recheck Skill' });
    const verified = page.getByText(/Verified Skill.*org.example.finance.*expense-query/);
    const extensionId = 'org.example.finance-actions';
    const toggle = (enabled: boolean) =>
      page.evaluate(
        async (input) => {
          const result = await window.kodaxSpace!.invoke('space.extensions.setEnabled', input);
          if (!result.ok) throw new Error(result.error.message);
        },
        { extensionId, enabled },
      );
    await toggle(false);
    await expect(button).toHaveCount(0);
    await expect(recheck).toBeVisible();
    await toggle(true);
    await expect(button).toHaveAttribute('title', /Verified Skill/);
    await expect(verified).toHaveCount(0);
    await recheck.click();
    await expect(verified).toBeVisible();
    await writeFinanceArchive(filePath, '2.0.0', 'org.example.new');
    await page.evaluate(async (filePath) => {
      const preview = await window.kodaxSpace!.invoke('space.extensions.inspect', { filePath });
      if (!preview.ok || !('inspection' in preview.data)) throw new Error('Inspection failed');
      const { replace, archiveSha256 } = preview.data.inspection;
      if (!replace) throw new Error('Expected replacement');
      const result = await window.kodaxSpace!.invoke('space.extensions.install', {
        filePath,
        replaceConfirmation: {
          expectedArchiveSha256: archiveSha256,
          expectedInstallationId: replace.existingInstallationId,
          expectedVersion: replace.existingVersion,
          expectedInstalledAt: replace.existingInstalledAt,
        },
      });
      if (!result.ok || !('extension' in result.data)) throw new Error('Replacement failed');
    }, filePath);
    await expect(recheck).toBeVisible();
    await toggle(true);
    await expect(button).toHaveAttribute('title', /Verified Skill.*org.example.new/);
    // Leave a full assertion window for the verified source before the Host evidence expires.
    await setScenario({ ttl: 12_000 });
    await recheck.click();
    const next = page.getByText(/Verified Skill.*org.example.new.*expense-query/);
    await expect(next).toBeVisible();
    await expect(args).toHaveValue('keep my changes');
    await expect(recheck).toBeVisible({ timeout: 20_000 });
    await setScenario({ ttl: 60_000 });
    await recheck.click();
    await expect(next).toBeVisible();
    await page.evaluate(
      (extensionId) => window.kodaxSpace!.invoke('space.extensions.uninstall', { extensionId }),
      extensionId,
    );
    await expect(button).toHaveCount(0);
    await expect(recheck).toBeVisible();
    await expect(args).toHaveValue('keep my changes');
    await page.getByRole('button', { name: 'Keep text only' }).click();
    await expect(page.getByTestId('composer-input')).toHaveText('keep my changes');
    expect(provider.requests).toHaveLength(0);
  } finally {
    await provider.close();
    await space.close();
  }
});

test('F156: protect existing content, new edits and IME input from late Skill preparation', async () => {
  test.setTimeout(90_000);
  const space = await launchSkillSpace(`skill-edit-${Date.now()}`);
  const provider = await createLocalSdkProvider();
  try {
    const { page, app, setScenario } = space;
    await registerFixtureProvider(page, provider.url);
    const [north, south] = await seedSkillSessions(space);
    const filePath = path.join(space.testDataDir, 'finance.space-extension');
    await writeFinanceArchive(filePath, '1.0.0', 'org.example.finance');
    await enableFinance(page, filePath);
    await page.locator(`[data-testid="sidebar-session-row"][data-session-id="${north}"]`).click();
    const button = page.getByRole('button', { name: /用报销助手查询.*Skill/ });
    await expect(button).toHaveAttribute('title', /Verified Skill/);
    const composer = page.getByTestId('composer-input');
    await composer.fill('important draft');
    await composer.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A');
    await button.click();
    await expect(page.getByText(/Finish or clear the current draft/).first()).toBeVisible();
    await expect(composer).toHaveText('important draft');
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('important draft');
    await composer.fill('/review ');
    await composer.press('Escape');
    await button.click();
    await expect(composer).toHaveText('/review');
    await composer.fill('');
    const attachment = path.join(space.testDataDir, 'keep-me.txt');
    await fs.writeFile(attachment, 'draft');
    await page.getByTestId('file-attachment-input').setInputFiles(attachment);
    const remove = page.getByRole('button', { name: 'Remove keep-me.txt' });
    await expect(remove).toBeVisible();
    await button.click();
    await expect(remove).toBeVisible();
    await remove.click();
    await setScenario({ held: north });
    const held = () => app.evaluate(() => globalThis.skillScenario.pending);
    await button.click();
    await expect.poll(held).toBeGreaterThan(0);
    await composer.fill('typed during preparation');
    await app.evaluate(() => globalThis.skillScenario.release?.());
    await expect.poll(held).toBe(0);
    await expect(composer).toBeVisible();
    await expect(composer).toHaveText('typed during preparation');
    await composer.fill('');
    await button.click();
    await expect.poll(held).toBeGreaterThan(0);
    await composer.fill('typed then cleared');
    await composer.fill('');
    await app.evaluate(() => globalThis.skillScenario.release?.());
    await expect.poll(held).toBe(0);
    await expect(composer).toBeVisible();
    await button.click();
    await expect.poll(held).toBeGreaterThan(0);
    await page.locator(`[data-testid="sidebar-session-row"][data-session-id="${south}"]`).click();
    await expect(button).toHaveAttribute('title', /Verified Skill/);
    await app.evaluate(() => globalThis.skillScenario.release?.());
    await expect.poll(held).toBe(0);
    await expect(composer).toBeVisible();
    await setScenario({ held: undefined });
    await button.click();
    const args = page.getByRole('textbox', { name: 'Skill parameters' });
    await expect(args).toHaveValue('查询本月报销进度');
    await args.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
    await page.evaluate(() =>
      window.dispatchEvent(
        new CustomEvent('kodax-space.compose-prefill', {
          detail: { text: 'implicit retry', submit: true },
        }),
      ),
    );
    await page.getByTestId('extension-quick-actions-more').click();
    await page.getByRole('menuitem', { name: /填入报销清单模板/ }).click();
    await expect(args).toHaveValue('查询本月报销进度');
    await page.getByRole('button', { name: 'Cancel Skill' }).click();
    await expect(composer).toHaveText('');
    expect(provider.requests).toHaveLength(0);
  } finally {
    await provider.close();
    await space.close();
  }
});

test('F155: pure declarative quick-action extensions transform Space dynamically across Scenarios A-D and cleanly restore default UI', async () => {
  test.setTimeout(90_000);
  const archiveDir = await fs.mkdtemp(path.join(os.tmpdir(), 'space-f155-e2e-archives-'));
  const office = await buildDeclarativeExtension({
    sourceDir: path.join(repoRoot, 'extensions', 'office-essentials'),
    outDir: archiveDir,
  });
  const dev = await buildDeclarativeExtension({
    sourceDir: path.join(repoRoot, 'extensions', 'developer-essentials'),
    outDir: archiveDir,
  });

  const space = await launchSpace(`space-ui-extensions-${Date.now()}`);
  try {
    const { page } = space;
    const composer = page.getByTestId('composer-input');
    await expect(composer).toBeVisible({ timeout: 20_000 });

    // Scenario A: default Space is minimal (zero quick-action bar)
    await expect(page.getByTestId('extension-quick-actions-bar')).toHaveCount(0);

    // Scenario B: install & enable Office Essentials via trusted IPC (starts disabled!)
    const officeInstalled = await page.evaluate(async (filePath) => {
      const res = await window.kodaxSpace!.invoke('space.extensions.install', { filePath });
      if (!res.ok || !('extension' in res.data)) {
        throw new Error(res.ok ? 'unexpected install response' : res.error.message);
      }
      return res.data.extension;
    }, office.archivePath);
    expect(officeInstalled.enabled).toBe(false);
    expect(officeInstalled.status).toBe('disabled');
    await expect(page.getByTestId('extension-quick-actions-bar')).toHaveCount(0);

    await page.evaluate(async ({ id, installationId }) => {
      const res = await window.kodaxSpace!.invoke('space.extensions.setEnabled', {
        extensionId: id,
        installationId,
        enabled: true,
      });
      if (!res.ok) throw new Error(res.error.message);
    }, officeInstalled);

    const bar = page.getByTestId('extension-quick-actions-bar');
    await expect(bar).toBeVisible();
    await expect(bar.getByRole('button', { name: '写文档' })).toBeVisible();
    await expect(bar.getByRole('button', { name: '做 PPT' })).toBeVisible();
    await expect(bar.getByRole('button', { name: '数据分析' })).toBeVisible();
    await expect(bar.getByRole('button', { name: '翻译' })).toBeVisible();
    await expect(bar.getByTestId('extension-quick-actions-more')).toBeVisible();

    // Narrow container dynamically collapses primary actions into the More menu without horizontal overflow
    const origBounds = await space.app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (!win) return null;
      const bounds = win.getBounds();
      win.setMinimumSize(360, 500);
      win.setSize(480, bounds.height);
      return bounds;
    });
    await expect(bar.getByRole('button', { name: '翻译' })).toHaveCount(0);
    await expect(bar.getByTestId('extension-quick-actions-more')).toBeVisible();
    const hasOverflow = await bar.evaluate((el) => el.scrollWidth > el.clientWidth + 2);
    expect(hasOverflow).toBe(false);
    const moreMenu = page.getByTestId('extension-quick-actions-menu');
    await bar.getByTestId('extension-quick-actions-more').click();
    await expect(moreMenu.getByRole('menuitem', { name: /翻译.*Office Essentials/ })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(moreMenu).toHaveCount(0);
    if (origBounds) {
      await space.app.evaluate(({ BrowserWindow }, bounds) => {
        const win = BrowserWindow.getAllWindows()[0];
        win?.setBounds(bounds);
      }, origBounds);
      await expect(bar.getByRole('button', { name: '翻译' })).toBeVisible();
    }

    // F156: a highlighted selection stays intact when inserting from the bar.
    const selectAllKey = process.platform === 'darwin' ? 'Meta+A' : 'Control+A';
    await composer.fill('我的草稿前缀');
    await composer.press(selectAllKey);
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('我的草稿前缀');
    await bar.getByRole('button', { name: '写文档' }).click();
    await expect(composer).toHaveText(/我的草稿前缀[\s\S]*请围绕【主题】/);

    // Active slash draft blocks ordinary template insertion without mutating the slash command
    await composer.click();
    await page.keyboard.press(selectAllKey);
    await page.keyboard.press('Backspace');
    await page.keyboard.type('/review ');
    await page.keyboard.press('Escape'); // dismiss slash completion popover so quick actions bar is clickable
    await bar.getByRole('button', { name: '翻译' }).click();
    await expect(composer).toHaveText('/review ');

    await composer.click();
    await page.keyboard.press(selectAllKey);
    await page.keyboard.press('Backspace');
    await page.keyboard.type('保留我选中的用户文字');

    // Scenario D: install & enable Developer Essentials alongside Office Essentials
    const devInstalled = await page.evaluate(async (filePath) => {
      const res = await window.kodaxSpace!.invoke('space.extensions.install', { filePath });
      if (!res.ok || !('extension' in res.data)) {
        throw new Error(res.ok ? 'unexpected install response' : res.error.message);
      }
      const en = await window.kodaxSpace!.invoke('space.extensions.setEnabled', {
        extensionId: res.data.extension.id,
        installationId: res.data.extension.installationId,
        enabled: true,
      });
      if (!en.ok) throw new Error(en.error.message);
      return en.data.extension;
    }, dev.archivePath);

    // Open More menu -> shows both 办公助手 and 研发助手 groups
    await bar.getByTestId('extension-quick-actions-more').click();
    await expect(moreMenu).toBeVisible();
    await expect(moreMenu).toContainText('办公助手');
    await expect(moreMenu).toContainText('研发助手');
    await moreMenu.getByRole('menuitem', { name: /数据分析/ }).click();
    await expect(moreMenu).toHaveCount(0);
    await expect(composer).toHaveText(/保留我选中的用户文字[\s\S]*请分析以下数据/);

    // Command Palette (Ctrl/Cmd+Shift+P) surfaces extension commands
    const paletteKey = process.platform === 'darwin' ? 'Meta+Shift+P' : 'Control+Shift+P';
    await page.keyboard.press(paletteKey);
    const palette = page.getByRole('dialog');
    await expect(palette).toBeVisible();
    await expect(palette).toContainText('代码审查');
    await expect(palette).toContainText('生成周报');
    await palette.getByRole('textbox').fill('kodax.developer-essentials:code-review');
    await expect(palette.getByRole('button')).toHaveCount(1);
    await page.keyboard.press('Enter');
    await expect(composer).toContainText('请审查当前改动或指定代码');

    await page.getByRole('button', { name: 'Partner', exact: true }).click();
    await expect(page.getByTestId('partner-workspace')).toBeVisible();
    await composer.fill('Partner 草稿');
    await page.getByTestId('extension-quick-actions-more').click();
    await moreMenu.getByRole('menuitem', { name: /代码审查/ }).first().click();
    await expect(composer).toHaveText(/Partner 草稿[\s\S]*请审查当前改动或指定代码/);
    await page.getByRole('button', { name: 'Coder', exact: true }).click();
    await expect(page.getByTestId('coder-workspace')).toBeVisible();
    await composer.fill('保留我选中的用户文字');
    await page.keyboard.press(paletteKey);
    await expect(palette).toContainText('生成周报');

    // Scenario C: disable Office Essentials -> Developer Essentials leads primary 4 slots
    await page.evaluate(async ({ id, installationId }) => {
      const res = await window.kodaxSpace!.invoke('space.extensions.setEnabled', {
        extensionId: id,
        installationId,
        enabled: false,
      });
      if (!res.ok) throw new Error(res.error.message);
    }, officeInstalled);

    await expect(palette).not.toContainText('生成周报');
    await expect(palette).toContainText('代码审查');
    await page.keyboard.press('Escape');
    await expect(bar.getByRole('button', { name: '代码审查' })).toBeVisible();
    await expect(bar.getByRole('button', { name: '生成测试' })).toBeVisible();
    await expect(bar.getByRole('button', { name: '解释代码' })).toBeVisible();
    await expect(bar.getByRole('button', { name: '分析报错' })).toBeVisible();

    // Disable & uninstall both -> default minimal Space restored and user draft retained!
    await page.evaluate(async (targets) => {
      for (const target of targets) {
        const res = await window.kodaxSpace!.invoke('space.extensions.uninstall', {
          extensionId: target.id,
          installationId: target.installationId,
        });
        if (!res.ok) throw new Error(res.error.message);
      }
    }, [officeInstalled, devInstalled]);

    await expect(page.getByTestId('extension-quick-actions-bar')).toHaveCount(0);
    await expect(composer).toHaveText('保留我选中的用户文字');
    const sessions = await page.evaluate(() => window.kodaxSpace!.invoke('session.list', {}));
    if (!sessions.ok) throw new Error(sessions.error.message);
    expect(sessions.data.sessions).toHaveLength(0);
  } finally {
    await space.close();
    await fs.rm(archiveDir, { recursive: true, force: true });
  }
});

test('F155: legal long-title commands fit without horizontal overflow at 520px, 380px, and 260px widths', async () => {
  test.setTimeout(90_000);
  const archiveDir = await fs.mkdtemp(path.join(os.tmpdir(), 'space-f155-e2e-long-titles-'));
  const srcDir = path.join(archiveDir, 'long-titles');
  await fs.mkdir(srcDir, { recursive: true });
  await fs.writeFile(
    path.join(srcDir, 'manifest.json'),
    JSON.stringify({
      formatVersion: 1,
      hostApiVersion: 5,
      id: 'kodax.long-title-essentials',
      name: 'Long Title Essentials',
      description: 'Tests legal long command titles in narrow containers',
      version: '0.1.0',
      requiredHostCapabilities: ['spaceUiQuickActionsV1'],
      commands: [
        {
          id: 'exec-summary',
          title: 'Generate Executive Summary Doc',
          icon: 'file-text',
          action: { type: 'composer.insertText', text: 'Please generate an executive summary.' },
        },
        {
          id: 'fin-perf',
          title: 'Analyze Quarterly Financial Data',
          icon: 'bar-chart',
          action: { type: 'composer.insertText', text: 'Please analyze quarterly financials.' },
        },
        {
          id: 'tech-translate',
          title: 'Translate Technical Spec Report',
          icon: 'languages',
          action: { type: 'composer.insertText', text: 'Please translate this specification.' },
        },
        {
          id: 'eng-status',
          title: 'Prepare Weekly Status Document',
          icon: 'clipboard-list',
          action: { type: 'composer.insertText', text: 'Please prepare a weekly status report.' },
        },
        {
          id: 'extra-audit',
          title: 'Review Security Audit Checklist',
          icon: 'shield-check',
          action: { type: 'composer.insertText', text: 'Please review the security checklist.' },
        },
      ],
      contributes: {
        composerQuickActions: [
          { command: 'exec-summary' },
          { command: 'fin-perf' },
          { command: 'tech-translate' },
          { command: 'eng-status' },
          { command: 'extra-audit' },
        ],
      },
    }),
  );
  const built = await buildDeclarativeExtension({ sourceDir: srcDir, outDir: archiveDir });
  const space = await launchSpace(`space-ui-ext-long-titles-${Date.now()}`);
  try {
    const { page } = space;
    await expect(page.getByTestId('composer-input')).toBeVisible({ timeout: 20_000 });
    await page.evaluate(async (filePath) => {
      const ins = await window.kodaxSpace!.invoke('space.extensions.install', { filePath });
      if (!ins.ok || !('extension' in ins.data)) {
        throw new Error(ins.ok ? 'unexpected install response' : ins.error.message);
      }
      const en = await window.kodaxSpace!.invoke('space.extensions.setEnabled', {
        extensionId: ins.data.extension.id,
        installationId: ins.data.extension.installationId,
        enabled: true,
      });
      if (!en.ok) throw new Error(en.error.message);
    }, built.archivePath);

    const bar = page.getByTestId('extension-quick-actions-bar');
    await expect(bar).toBeVisible();

    for (const targetWidth of [520, 380, 260]) {
      await bar.evaluate((el, widthPx) => {
        const parent = el.parentElement as HTMLElement | null;
        if (parent) {
          parent.style.width = `${widthPx}px`;
          parent.style.maxWidth = `${widthPx}px`;
        }
      }, targetWidth);

      await expect
        .poll(async () => {
          return bar.evaluate((el) => {
            const row = el.firstElementChild as HTMLElement | null;
            const measured = row ?? el;
            return {
              clientWidth: Math.round(measured.clientWidth),
              scrollWidth: Math.round(measured.scrollWidth),
              overflow: measured.scrollWidth > measured.clientWidth + 1,
            };
          });
        })
        .toMatchObject({ overflow: false });

      await expect(bar.getByTestId('extension-quick-actions-more')).toBeVisible();
    }
  } finally {
    await space.close();
    await fs.rm(archiveDir, { recursive: true, force: true });
  }
});
