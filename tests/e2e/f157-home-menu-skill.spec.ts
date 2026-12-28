import { expect, test } from '@playwright/test';
import JSZip from 'jszip';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { closeElectronBounded, launchSpace, type SpaceInstance } from './fixtures.js';
import { stopOwnedTestDaemon } from './fixture-daemon-cleanup.js';
import { enableFinance, seedSkillSessions } from './skill-binding-fixture.js';
import {
  createLocalSdkProvider,
  registerFixtureProvider,
  waitSdkIdle,
} from './sdk-provider-fixture.js';
import { runIsolatedSdkProbe } from './sdk-runtime-probe.js';
import { prepareProfile, runs, watchSkillSocket, writeSkill } from './skill-sdk-fixture.js';

const V7_PACK_ID = 'org.example.finance-v7';
const SKILL_PROVIDER = 'org.example.finance';

async function writeV7FinanceArchive(filePath: string, version = '1.0.0'): Promise<void> {
  const manifest = {
    formatVersion: 1,
    hostApiVersion: 7,
    id: V7_PACK_ID,
    name: '财务工作台',
    description: 'v7 首页卡片与应用菜单精确 Skill 绑定',
    version,
    requiredHostCapabilities: [
      'spaceUiQuickActionsV1',
      'spaceHomeV1',
      'spaceApplicationMenuV1',
      'spaceSkillDraftV1',
    ],
    commands: [
      {
        id: 'checklist',
        title: '填入报销清单模板',
        description: '插入可编辑报销材料清单',
        icon: 'clipboard-list',
        action: { type: 'composer.insertText', text: '请整理报销所需材料。' },
      },
      {
        id: 'expense',
        title: '用报销助手查询',
        description: '核实并准备报销查询 Skill',
        icon: 'shield-check',
        action: {
          type: 'composer.prepareSkill',
          target: { kind: 'skill', provider: SKILL_PROVIDER, key: 'expense-query' },
          text: '查询本月报销进度',
        },
      },
    ],
    contributes: {
      homeSections: [
        {
          id: 'finance-cards',
          title: '财务任务',
          commands: ['checklist', 'expense'],
        },
      ],
      applicationMenus: [
        {
          id: 'finance-menu',
          title: '财务操作',
          commands: ['checklist', 'expense'],
        },
      ],
    },
  };
  const zip = new JSZip().file('manifest.json', JSON.stringify(manifest));
  await fs.writeFile(filePath, await zip.generateAsync({ type: 'nodebuffer' }));
}

async function triggerV7ApplicationMenuCommand(
  space: SpaceInstance,
  commandId: 'expense' | 'checklist',
  options?: { readonly expectReadySkill?: boolean },
): Promise<void> {
  const { page, app } = space;
  const isMac = process.platform === 'darwin';
  if (isMac) {
    const label = commandId === 'expense' ? '用报销助手查询' : '填入报销清单模板';
    await app.evaluate(({ Menu }, targetLabel) => {
      const appMenu = Menu.getApplicationMenu();
      const findItem = (items: Electron.MenuItem[]): Electron.MenuItem | undefined => {
        for (const item of items) {
          if (item.label === targetLabel) return item;
          if (item.submenu) {
            const nested = findItem(item.submenu.items);
            if (nested) return nested;
          }
        }
        return undefined;
      };
      const found = appMenu ? findItem(appMenu.items) : undefined;
      if (!found || !found.enabled) {
        throw new Error(`Native menu item unavailable: ${targetLabel}`);
      }
      found.click();
    }, label);
    return;
  }

  const trigger = page.getByTestId('titlebar-extensions-menu-trigger');
  await expect(trigger).toBeVisible();
  await trigger.click();
  const item = page.getByTestId(`titlebar-extension-cmd-${V7_PACK_ID}-${commandId}`);
  await expect(item).toBeVisible();
  if (options?.expectReadySkill) {
    await expect(item).toHaveAttribute('data-skill-state', 'ready');
    await expect(item).toHaveAttribute('title', /Verified Skill/);
  }
  await item.click();
}

async function withV7Skill(
  verify: (context: {
    readonly space: SpaceInstance;
    readonly provider: Awaited<ReturnType<typeof createLocalSdkProvider>>;
    readonly sessionId: string;
    readonly projectRoot: string;
  }) => Promise<void>,
  { partner }: { readonly partner?: boolean } = {},
): Promise<void> {
  test.setTimeout(90_000);
  const space = await launchSpace(`f157-t8-skill-${Date.now()}`, { prepareProfile });
  const provider = await createLocalSdkProvider();
  try {
    const { page, testDataDir } = space;
    await registerFixtureProvider(page, provider.url);
    const [north, , northPartner] = await seedSkillSessions(space);
    const projectRoot = path.join(testDataDir, 'North');
    await writeSkill(path.join(projectRoot, '.kodax', 'skills'), 'PROJECT_SHADOW');
    const archivePath = path.join(testDataDir, 'finance-v7.space-extension');
    await writeV7FinanceArchive(archivePath);
    await enableFinance(page, archivePath);

    const sessionId = partner ? northPartner! : north!;
    if (partner) {
      await page.getByRole('button', { name: 'Partner', exact: true }).click();
    }
    await page
      .locator(`[data-testid="sidebar-session-row"][data-session-id="${sessionId}"]`)
      .click();
    // Wait until Skill status for the v7 application menu/home command resolves ready in this session.
    await expect
      .poll(async () =>
        page.evaluate(
          async ({ sessionId: sid, surface, projectRoot: root }) => {
            const res = await window.kodaxSpace!.invoke('space.extensions.skillStatus', {
              sessionId: sid,
              surface,
              projectRoot: root,
            });
            if (!res.ok) return 'error';
            return res.data.bindings.find((b) => b.commandId === 'expense')?.status.state ?? 'none';
          },
          { sessionId, surface: partner ? ('partner' as const) : ('code' as const), projectRoot },
        ),
      )
      .toBe('ready');

    await verify({ space, provider, sessionId, projectRoot });
  } finally {
    await provider.close();
    await space.close();
  }
}

for (const surface of ['code', 'partner'] as const) {
  test(`F157 T8: real Host admits v7 applicationMenus Skill with literal arguments once in ${surface}`, async () => {
    await withV7Skill(
      async ({ space, provider, sessionId }) => {
        const { page } = space;
        await triggerV7ApplicationMenuCommand(space, 'expense', { expectReadySkill: true });

        const args = page.getByRole('textbox', { name: 'Skill parameters' });
        await expect(args).toBeVisible();
        await expect(page.getByRole('status')).toContainText(
          `Verified Skill · ${SKILL_PROVIDER} / expense-query`,
        );

        const literalText = '/review\n!expense-query  ';
        await args.fill(literalText);
        // Zero model calls before explicit confirmation.
        expect(provider.requests).toHaveLength(0);

        await page.getByRole('button', { name: 'Send to Skill' }).dblclick();
        await expect(args).toBeHidden();
        await expect.poll(() => provider.requests).toHaveLength(1);
        await waitSdkIdle(space, sessionId);

        expect(provider.requests).toEqual([literalText]);
        expect(provider.lastMessages.match(/FINANCE_EXACT\[.*?\]/)?.[0]).toBe(
          'FINANCE_EXACT[/review\\n!expense-query  ]',
        );
        expect(provider.lastMessages).not.toContain('PROJECT_SHADOW');
        expect(await runs(space, sessionId)).toHaveLength(1);
      },
      { partner: surface === 'partner' },
    );
  });
}

test('F157 T8: real Host rejects modified SKILL.md and tightened policy with draft preserved while v7 template remains usable', async () => {
  await withV7Skill(async ({ space, provider, sessionId }) => {
    const { page } = space;
    await triggerV7ApplicationMenuCommand(space, 'expense', { expectReadySkill: true });

    const args = page.getByRole('textbox', { name: 'Skill parameters' });
    const send = page.getByRole('button', { name: 'Send to Skill' });
    const edited = '!audit\n/review';
    await args.fill(edited);

    // 1. Modify SKILL.md after prepare -> rejected as stale, draft preserved, 0 runs, 0 model calls.
    await writeSkill(path.join(space.testDataDir, 'finance-skills'), 'REPLACEMENT');
    await send.click();
    await expect(page.getByText(/Skill changed or expired/).first()).toBeVisible();
    await expect(args).toHaveValue(edited);

    // 2. Recheck then tighten session policy -> rejected as denied, draft preserved, 0 runs, 0 model calls.
    await page.getByRole('button', { name: 'Recheck Skill' }).click();
    await expect(send).toBeEnabled();
    await runIsolatedSdkProbe(
      space,
      `
      await client.call('session.policy.update', {
        requestId: crypto.randomUUID(),
        sessionId: process.env.SESSION,
        policy: { skills: [] },
      });`,
      { SESSION: sessionId },
      15_000,
    );
    await send.click();
    await expect(page.getByText(/Skill denied/).first()).toBeVisible();
    await expect(args).toHaveValue(edited);
    expect(await runs(space, sessionId)).toHaveLength(0);
    expect(provider.requests).toHaveLength(0);

    // 3. Close SkillDraftEditor -> sibling template command in same v7 pack still inserts cleanly!
    await page.getByRole('button', { name: 'Cancel Skill' }).click();
    await page.getByRole('button', { name: 'Discard edits' }).click();
    await expect(args).toBeHidden();

    await triggerV7ApplicationMenuCommand(space, 'checklist');
    await expect(page.getByTestId('composer-input')).toContainText('请整理报销所需材料。');
    expect(await runs(space, sessionId)).toHaveLength(0);
    expect(provider.requests).toHaveLength(0);
  });
});

test('F157 T8: v7 home cards fail closed without session, and F156 receipt survives disabling and uninstalling the v7 pack', async () => {
  await withV7Skill(async ({ space, provider, sessionId, projectRoot }) => {
    const { page } = space;

    // 1. Submit a verified Skill run via v7 application menu in the existing session.
    await triggerV7ApplicationMenuCommand(space, 'expense', { expectReadySkill: true });
    const args = page.getByRole('textbox', { name: 'Skill parameters' });
    await expect(args).toBeVisible();
    await page.getByRole('button', { name: 'Send to Skill' }).click();
    await expect(args).toBeHidden();
    await expect.poll(() => provider.requests).toHaveLength(1);
    await waitSdkIdle(space, sessionId);

    const recordedRuns = await runs(space, sessionId);
    expect(recordedRuns).toHaveLength(1);
    const { id: runId, inputId: operationId } = recordedRuns[0]!;
    expect(operationId).toBeTruthy();

    // 2. Navigate to new-conversation home (no session): clicking visible home Skill card opens "Create & Verify" dialog; cancelling creates 0 sessions & 0 model calls, sibling template card inserts text!
    const sessionsBeforeHome = await page.evaluate(async () => {
      const res = await window.kodaxSpace!.invoke('session.list', {});
      return res.ok ? res.data.sessions.length : -1;
    });
    await page.getByRole('button', { name: 'New session in this project: North' }).click();
    const skillCard = page.getByTestId(
      `extension-home-card-${V7_PACK_ID}:finance-cards-expense`,
    );
    const templateCard = page.getByTestId(
      `extension-home-card-${V7_PACK_ID}:finance-cards-checklist`,
    );
    await expect(skillCard).toBeVisible();
    await expect(skillCard).toHaveAttribute('data-skill-state', 'needs-context');
    await skillCard.click();
    const createDialog = page.getByTestId('extension-create-skill-session-dialog');
    await expect(createDialog).toBeVisible();
    await page.getByTestId('no-session-skill-cancel').click();
    await expect(createDialog).toBeHidden();
    await expect(page.getByRole('textbox', { name: 'Skill parameters' })).toBeHidden();
    const sessionsAfterClick = await page.evaluate(async () => {
      const res = await window.kodaxSpace!.invoke('session.list', {});
      return res.ok ? res.data.sessions.length : -1;
    });
    expect(sessionsAfterClick).toBe(sessionsBeforeHome);
    expect(provider.requests).toHaveLength(1);

    await templateCard.click();
    await expect(page.getByTestId('composer-input')).toContainText('请整理报销所需材料。');
    expect(provider.requests).toHaveLength(1);

    // 3. Disable and then uninstall the v7 pack -> F156 receipt remains intact and queryable in the original session (US24)!
    const disabled = await page.evaluate(
      (extId) =>
        window.kodaxSpace!.invoke('space.extensions.setEnabled', {
          extensionId: extId,
          enabled: false,
        }),
      V7_PACK_ID,
    );
    expect(disabled).toMatchObject({ ok: true });

    const receiptAfterDisable = await page.evaluate(
      (input) => window.kodaxSpace!.invoke('space.extensions.recoverSkill', input),
      { sessionId, surface: 'code' as const, projectRoot, operationId: operationId! },
    );
    expect(receiptAfterDisable).toMatchObject({ ok: true, data: { state: 'accepted', runId } });

    const uninstalled = await page.evaluate(
      (extId) => window.kodaxSpace!.invoke('space.extensions.uninstall', { extensionId: extId }),
      V7_PACK_ID,
    );
    expect(uninstalled).toMatchObject({ ok: true });

    const receiptAfterUninstall = await page.evaluate(
      (input) => window.kodaxSpace!.invoke('space.extensions.recoverSkill', input),
      { sessionId, surface: 'code' as const, projectRoot, operationId: operationId! },
    );
    expect(receiptAfterUninstall).toMatchObject({ ok: true, data: { state: 'accepted', runId } });
  });
});

test('F157 T9: new-conversation home Skill card Cancel creates 0 sessions, double-click Create & Verify creates 1 empty session, verifies via real Host, and sends once after 2nd confirmation', async () => {
  await withV7Skill(async ({ space, provider }) => {
    const { page } = space;
    await page.getByRole('button', { name: 'New session in this project: North' }).click();

    const listSessionIds = async (): Promise<string[]> =>
      page.evaluate(async () => {
        const res = await window.kodaxSpace!.invoke('session.list', {});
        return res.ok ? res.data.sessions.map((s) => s.sessionId) : [];
      });

    const beforeIds = await listSessionIds();
    const skillCard = page.getByTestId(
      `extension-home-card-${V7_PACK_ID}:finance-cards-expense`,
    );
    await expect(skillCard).toBeVisible();
    await expect(skillCard).toHaveAttribute('data-skill-state', 'needs-context');
    await expect(skillCard).toHaveAttribute('data-skill-create-available', 'true');

    // 1. Preview declared source + project picker -> Cancel -> 0 sessions created, 0 model requests
    await skillCard.click();
    const dialog = page.getByTestId('extension-create-skill-session-dialog');
    await expect(dialog).toBeVisible();
    await expect(page.getByTestId('no-session-skill-declared-source')).toContainText('财务工作台');
    await expect(page.getByTestId('no-session-skill-declared-source')).toContainText(V7_PACK_ID);
    await expect(page.getByTestId('no-session-skill-declared-target')).toContainText(
      `${SKILL_PROVIDER} / expense-query`,
    );
    await expect(page.getByTestId('no-session-skill-project-select')).toBeVisible();

    await page.getByTestId('no-session-skill-cancel').click();
    await expect(dialog).toBeHidden();
    expect(await listSessionIds()).toEqual(beforeIds);
    expect(provider.requests).toHaveLength(0);

    // 2. Click card again -> double-click "Create & Verify" -> creates AT MOST 1 empty session, verifies via real Host skill.resolve, opens SkillDraftEditor with verified provenance (still 0 model requests!)
    await skillCard.click();
    await expect(dialog).toBeVisible();
    await page.getByTestId('no-session-skill-confirm').dblclick();

    const args = page.getByRole('textbox', { name: 'Skill parameters' });
    await expect(args).toBeVisible();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('status')).toContainText(
      `Verified Skill · ${SKILL_PROVIDER} / expense-query`,
    );

    const afterCreateIds = await listSessionIds();
    const createdIds = afterCreateIds.filter((id) => !beforeIds.includes(id));
    expect(createdIds).toHaveLength(1);
    const createdSessionId = createdIds[0]!;
    expect(provider.requests).toHaveLength(0);

    // 3. Edit parameter and explicitly confirm 2nd time -> model receives 1 verified Skill request and run.list has 1 Run!
    const literalText = 'Q4 差旅报销\n/review';
    await args.fill(literalText);
    await page.getByRole('button', { name: 'Send to Skill' }).click();
    await expect(args).toBeHidden();
    await expect.poll(() => provider.requests).toHaveLength(1);
    await waitSdkIdle(space, createdSessionId);

    expect(provider.requests).toEqual([literalText]);
    expect(provider.lastMessages.match(/FINANCE_EXACT\[.*?\]/)?.[0]).toBe(
      'FINANCE_EXACT[Q4 差旅报销\\n/review]',
    );
    expect(provider.lastMessages).not.toContain('PROJECT_SHADOW');
    expect(await runs(space, createdSessionId)).toHaveLength(1);
  });
});

test('F157 T9: no-session application menu Skill opens Create & Verify in Partner, Escape cancels with 0 creates, and confirm verifies & executes once', async () => {
  await withV7Skill(
    async ({ space, provider }) => {
      const { page } = space;
      await page.getByRole('button', { name: 'New session in this project: North' }).click();

      const listSessionIds = async (): Promise<string[]> =>
        page.evaluate(async () => {
          const res = await window.kodaxSpace!.invoke('session.list', {});
          return res.ok ? res.data.sessions.map((s) => s.sessionId) : [];
        });

      const beforeIds = await listSessionIds();

      // 1. Trigger via application menu with sessionId === null -> Escape cancels with 0 sessions & 0 model calls
      await triggerV7ApplicationMenuCommand(space, 'expense');
      const dialog = page.getByTestId('extension-create-skill-session-dialog');
      await expect(dialog).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      expect(await listSessionIds()).toEqual(beforeIds);
      expect(provider.requests).toHaveLength(0);

      // 2. Trigger again -> confirm Create & Verify -> creates 1 empty Partner session -> verifies via real Host -> 2nd confirm sends once
      await triggerV7ApplicationMenuCommand(space, 'expense');
      await expect(dialog).toBeVisible();
      await page.getByTestId('no-session-skill-confirm').click();

      const args = page.getByRole('textbox', { name: 'Skill parameters' });
      await expect(args).toBeVisible();
      await expect(page.getByRole('status')).toContainText(
        `Verified Skill · ${SKILL_PROVIDER} / expense-query`,
      );

      const afterCreateIds = await listSessionIds();
      const createdIds = afterCreateIds.filter((id) => !beforeIds.includes(id));
      expect(createdIds).toHaveLength(1);
      const createdSessionId = createdIds[0]!;
      expect(provider.requests).toHaveLength(0);

      await args.fill('Partner 报销核实');
      await page.getByRole('button', { name: 'Send to Skill' }).click();
      await expect(args).toBeHidden();
      await expect.poll(() => provider.requests).toHaveLength(1);
      await waitSdkIdle(space, createdSessionId);

      expect(provider.requests).toEqual(['Partner 报销核实']);
      expect(provider.lastMessages.match(/FINANCE_EXACT\[.*?\]/)?.[0]).toBe(
        'FINANCE_EXACT[Partner 报销核实]',
      );
      expect(provider.lastMessages).not.toContain('PROJECT_SHADOW');
      expect(await runs(space, createdSessionId)).toHaveLength(1);
    },
    { partner: true },
  );
});

async function readHostHandshakeAndIdentity(
  space: SpaceInstance,
  expectedReceipt?: { readonly sessionId: string; readonly id: string; readonly runId: string },
): Promise<{
  readonly pid: number;
  readonly runtimeId: string;
  readonly protocol: string;
  readonly revision: number;
}> {
  const { stdout } = await runIsolatedSdkProbe(
    space,
    `assert.equal(client.handshake.protocol, 'kodax/2');
     assert.ok(client.handshake.revision >= 11, 'Expected kodax/2 revision >= 11');
     assert.ok(client.handshake.methods.includes('skill.resolve'));
     assert.ok(client.handshake.methods.includes('input.submit'));
     assert.ok(client.handshake.methods.includes('input.get'));
     if (process.env.EXPECTED_SKILL_RECEIPT) {
       const { sessionId, id, runId } = JSON.parse(process.env.EXPECTED_SKILL_RECEIPT);
       const { input } = await client.call('input.get', { sessionId, inputId: id });
       assert.equal(input.id, id);
       assert.equal(input.state, 'submitted');
       assert.equal(input.runId, runId);
     }
     process.stdout.write(JSON.stringify({
       pid: descriptor.pid,
       runtimeId: client.handshake.host.id,
       protocol: client.handshake.protocol,
       revision: client.handshake.revision,
     }));`,
    expectedReceipt ? { EXPECTED_SKILL_RECEIPT: JSON.stringify(expectedReceipt) } : {},
    15_000,
  );
  return JSON.parse(stdout) as {
    readonly pid: number;
    readonly runtimeId: string;
    readonly protocol: string;
    readonly revision: number;
  };
}

test('F157 T11: v7 home card Skill submission recovers original receipt across full Space and Host restart after v7 pack removal without resubmission', async () => {
  test.setTimeout(120_000);
  const testId = `f157-t11-restart-${Date.now()}`;
  let space = await launchSpace(testId, { prepareProfile });
  const provider = await createLocalSdkProvider();
  try {
    const isPackagedExpected = Boolean(process.env.SPACE_E2E_EXECUTABLE);
    expect(await space.app.evaluate(({ app }) => app.isPackaged)).toBe(isPackagedExpected);

    await registerFixtureProvider(space.page, provider.url);
    await seedSkillSessions(space);
    const projectRoot = path.join(space.testDataDir, 'North');
    await writeSkill(path.join(projectRoot, '.kodax', 'skills'), 'PROJECT_SHADOW');
    const archivePath = path.join(space.testDataDir, 'finance-v7.space-extension');
    await writeV7FinanceArchive(archivePath);
    await enableFinance(space.page, archivePath);

    const originalHost = await readHostHandshakeAndIdentity(space);
    expect(originalHost.protocol).toBe('kodax/2');
    expect(originalHost.revision).toBeGreaterThanOrEqual(11);

    const listSessionIds = async (): Promise<string[]> =>
      space.page.evaluate(async () => {
        const res = await window.kodaxSpace!.invoke('session.list', {});
        return res.ok ? res.data.sessions.map((s) => s.sessionId) : [];
      });

    // 1. Trigger Skill from v7 home card via Create & Verify (creates 1 empty session, 0 model requests)
    await space.page.getByRole('button', { name: 'New session in this project: North' }).click();
    const beforeIds = await listSessionIds();
    const skillCard = space.page.getByTestId(
      `extension-home-card-${V7_PACK_ID}:finance-cards-expense`,
    );
    await expect(skillCard).toBeVisible();
    await skillCard.click();
    await expect(space.page.getByTestId('extension-create-skill-session-dialog')).toBeVisible();
    await space.page.getByTestId('no-session-skill-confirm').click();

    const args = space.page.getByRole('textbox', { name: 'Skill parameters' });
    await expect(args).toBeVisible();
    await expect(space.page.getByRole('status')).toContainText(
      `Verified Skill · ${SKILL_PROVIDER} / expense-query`,
    );

    const createdIds = (await listSessionIds()).filter((id) => !beforeIds.includes(id));
    expect(createdIds).toHaveLength(1);
    const createdSessionId = createdIds[0]!;
    expect(provider.requests).toHaveLength(0);

    // 2. Submit with receipt reply held & dropped after real Host admits and finishes the single Run
    const literalText = 'T11 重启收据核实';
    await args.fill(literalText);
    await watchSkillSocket(space.app, createdSessionId, 'hold');
    await space.page.getByRole('button', { name: 'Send to Skill' }).click();

    await expect.poll(() => space.app.evaluate(() => globalThis.skillWire.lost)).toBeTruthy();
    await expect.poll(() => provider.requests, { timeout: 15_000 }).toHaveLength(1);
    await waitSdkIdle(space, createdSessionId);
    await space.app.evaluate(() => {
      globalThis.dropSkillReply();
    });

    await expect(space.page.getByText(/Acceptance unknown/)).toBeVisible();
    const firstWire = await space.app.evaluate(() => globalThis.skillWire);
    expect(firstWire.submits).toBe(1);
    const { id: operationId, runId } = firstWire.lost!;
    expect(provider.requests).toEqual([literalText]);
    expect(provider.lastMessages.match(/FINANCE_EXACT\[.*?\]/)?.[0]).toBe(
      `FINANCE_EXACT[${literalText}]`,
    );
    expect(provider.lastMessages).not.toContain('PROJECT_SHADOW');

    // 3. Disable and uninstall the v7 pack BEFORE full Space + Host restart (US24)
    const disabled = await space.page.evaluate(
      (extId) =>
        window.kodaxSpace!.invoke('space.extensions.setEnabled', {
          extensionId: extId,
          enabled: false,
        }),
      V7_PACK_ID,
    );
    expect(disabled).toMatchObject({ ok: true });
    const uninstalled = await space.page.evaluate(
      (extId) => window.kodaxSpace!.invoke('space.extensions.uninstall', { extensionId: extId }),
      V7_PACK_ID,
    );
    expect(uninstalled).toMatchObject({ ok: true });

    // 4. Full Space + Host restart -> automatic receipt-only check recovers original runId with 0 resubmissions
    await closeElectronBounded(space.app, space.testDataDir);
    await stopOwnedTestDaemon(space.testDataDir);
    space = await launchSpace(testId, {
      reuseProfile: true,
      onLaunched: (app) => watchSkillSocket(app, createdSessionId),
    });

    expect(await space.app.evaluate(({ app }) => app.isPackaged)).toBe(isPackagedExpected);

    await space.page
      .locator(`[data-testid="sidebar-session-row"][data-session-id="${createdSessionId}"]`)
      .click();

    // A restored sidebar row can appear before the new Host publishes its descriptor.
    await expect
      .poll(() => space.app.evaluate(() => globalThis.skillWire.reads))
      .toEqual([operationId]);

    const restartedHost = await readHostHandshakeAndIdentity(space, {
      sessionId: createdSessionId,
      id: operationId,
      runId,
    });
    expect(restartedHost.pid).not.toBe(originalHost.pid);
    expect(restartedHost.runtimeId).not.toBe(originalHost.runtimeId);
    expect(restartedHost.protocol).toBe('kodax/2');
    expect(restartedHost.revision).toBeGreaterThanOrEqual(11);

    await expect(space.page.getByRole('textbox', { name: 'Skill parameters' })).toBeHidden();

    const recovered = await space.page.evaluate(
      (input) => window.kodaxSpace!.invoke('space.extensions.recoverSkill', input),
      {
        sessionId: createdSessionId,
        surface: 'code' as const,
        projectRoot,
        operationId,
      },
    );
    expect(recovered).toMatchObject({ ok: true, data: { state: 'accepted', runId } });
    expect(await runs(space, createdSessionId)).toEqual([{ id: runId, inputId: operationId }]);
    expect(await space.app.evaluate(() => globalThis.skillWire.submits)).toBe(0);
    expect(provider.requests).toHaveLength(1);
  } finally {
    await provider.close();
    await space.close();
  }
});
