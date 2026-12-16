import { expect, test } from '@playwright/test';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchSpace, type SpaceInstance } from './fixtures.js';
import { enableFinance, seedSkillSessions, writeFinanceArchive } from './skill-binding-fixture.js';
import {
  createLocalSdkProvider,
  registerFixtureProvider,
  waitSdkIdle,
} from './sdk-provider-fixture.js';
import { runIsolatedSdkProbe } from './sdk-runtime-probe.js';

test.skip(!!process.env.SPACE_E2E_EXECUTABLE, 'Exact Skill admission is development-only.');

async function writeSkill(root: string, marker: string) {
  const dir = path.join(root, 'expense-query');
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(
    path.join(dir, 'SKILL.md'),
    `---\nname: expense-query\ndescription: Expense query\n---\n${marker}[$ARGUMENTS]\n`,
  );
}

async function prepareProfile(home: string) {
  const root = path.join(home, 'finance-skills');
  await writeSkill(root, 'FINANCE_EXACT');
  await fs.mkdir(path.join(home, 'extensions'), { recursive: true });
  await fs.writeFile(
    path.join(home, 'extensions', 'finance.mjs'),
    `export const id = 'org.example.finance';
     export default function(api) { api.registerSkillPath(${JSON.stringify(root)}); }`,
  );
}

async function runs(space: SpaceInstance, sessionId: string) {
  const { stdout } = await runIsolatedSdkProbe(
    space,
    `const {items} = await client.call('run.list', { sessionId: process.env.SESSION });
     process.stdout.write(JSON.stringify(items.map(({ id, inputId }) => ({ id, inputId }))));`,
    { SESSION: sessionId },
    15_000,
  );
  return JSON.parse(stdout) as { id: string; inputId: string }[];
}

async function withSkill(
  verify: (context: {
    space: SpaceInstance;
    provider: Awaited<ReturnType<typeof createLocalSdkProvider>>;
    sessionId: string;
  }) => Promise<void>,
  {
    partner,
    fullAccess,
    appDirectory,
  }: {
    partner?: boolean;
    fullAccess?: boolean;
    appDirectory?: string;
  } = {},
) {
  test.setTimeout(90_000);
  const space = await launchSpace(`skill-sdk-${Date.now()}`, { prepareProfile, appDirectory });
  const provider = await createLocalSdkProvider();
  try {
    const { page, testDataDir } = space;
    await registerFixtureProvider(page, provider.url);
    const [north, , northPartner] = await seedSkillSessions(space);
    await writeSkill(path.join(testDataDir, 'North', '.kodax', 'skills'), 'PROJECT_SHADOW');
    const file = path.join(testDataDir, 'finance.space-extension');
    await writeFinanceArchive(file, '1.0.0', 'org.example.finance');
    await enableFinance(page, file);
    const sessionId = partner ? northPartner! : north!;
    if (fullAccess) {
      const changed = await page.evaluate(
        (sessionId) =>
          window.kodaxSpace!.invoke('session.setPermissionMode', {
            sessionId,
            mode: 'full-access',
          }),
        sessionId,
      );
      expect(changed).toMatchObject({ ok: true, data: { ok: true } });
    }
    if (partner) await page.getByRole('button', { name: 'Partner', exact: true }).click();
    await page
      .locator(`[data-testid="sidebar-session-row"][data-session-id="${sessionId}"]`)
      .click();
    const button = page.getByRole('button', { name: /用报销助手查询.*Skill/ });
    await expect(button).toHaveAttribute(
      'title',
      appDirectory ? /cannot verify the exact Skill/ : /Verified Skill/,
    );
    await button.click();
    await verify({ space, sessionId, provider });
  } finally {
    await provider.close();
    await space.close();
  }
}

test('F156: real rev 8 Host keeps the template usable without admitting a Skill', async () => {
  const sdk = process.env.SPACE_E2E_REV8_SDK;
  test.skip(!sdk, 'Set SPACE_E2E_REV8_SDK to the unpacked rev 8 SDK package directory.');
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const appDirectory = await fs.mkdtemp(path.join(root, '.skill-test-'));
  try {
    await fs.cp(path.join(root, 'dist-electron'), appDirectory, { recursive: true });
    await fs.cp(sdk!, path.join(appDirectory, 'node_modules', '@kodax-ai', 'kodax'), {
      recursive: true,
    });
    await withSkill(
      async ({ space, sessionId, provider }) => {
        await runIsolatedSdkProbe(
          space,
          `
        assert.equal(client.handshake.revision, 8);
        assert(!client.handshake.methods.includes('skill.resolve'));
      `,
          {},
          15_000,
        );
        const { page } = space;
        await expect(page.getByRole('textbox', { name: 'Skill parameters' })).toBeHidden();
        await page.getByTestId('extension-quick-actions-more').click();
        await page.getByRole('menuitem', { name: /填入报销清单模板/ }).click();
        await expect(page.getByTestId('composer-input')).toContainText('请整理报销所需材料。');
        expect(await runs(space, sessionId)).toHaveLength(0);
        expect(provider.requests).toHaveLength(0);
      },
      { appDirectory },
    );
  } finally {
    await fs.rm(appDirectory, { recursive: true, force: true });
  }
});

async function holdDraft(space: SpaceInstance, sessionId: string) {
  const { page } = space;
  const scope = {
    sessionId,
    surface: 'code' as const,
    projectRoot: path.join(space.testDataDir, 'North'),
  };
  // Hold a second IPC reference independently of the editor's own invalidation.
  const draftId = await page.evaluate(async (input) => {
    const api = window.kodaxSpace!;
    const status = await api.invoke('space.extensions.skillStatus', input);
    if (!status.ok) throw new Error(status.error.message);
    const { installationId, commandId } = status.data.bindings[0]!;
    const draft = await api.invoke('space.extensions.prepareSkill', {
      ...input,
      installationId,
      commandId,
    });
    if (!draft.ok || draft.data.state !== 'ready') throw new Error('Skill not ready');
    return draft.data.draftId;
  }, scope);
  const send = () =>
    page.evaluate((input) => window.kodaxSpace!.invoke('space.extensions.sendSkill', input), {
      ...scope,
      draftId,
      text: 'old',
      operationId: crypto.randomUUID(),
    });
  return { scope, send };
}

test('F156: real Host clearing a permission override cannot restore cached full access', async () => {
  await withSkill(
    async ({ space, sessionId, provider }) => {
      const { page } = space;
      const args = page.getByRole('textbox', { name: 'Skill parameters' });
      await args.fill('audit');
      const { send } = await holdDraft(space, sessionId);
      await runIsolatedSdkProbe(
        space,
        `
      const sessionId = process.env.SESSION;
      const before = await client.call('session.settings.get', { sessionId });
      assert.equal(before.settings.permissionMode, 'full-access');
      await client.call('session.settings.update', {
        sessionId, requestId: crypto.randomUUID(), patch: {permissionMode: null}, ifRevision: before.revision,
      });
    `,
        { SESSION: sessionId },
        15_000,
      );
      expect(await send()).toMatchObject({
        ok: true,
        data: { state: 'rejected', reason: 'denied' },
      });
      await expect(args).toHaveValue('audit');
      await runIsolatedSdkProbe(
        space,
        `
      const current = await client.call('session.settings.get', {sessionId: process.env.SESSION});
      assert.equal(current.settings.permissionMode, undefined);
      assert.equal(current.effective.permissionMode, 'accept-edits');
    `,
        { SESSION: sessionId },
        15_000,
      );
      expect(await runs(space, sessionId)).toHaveLength(0);
      expect(provider.requests).toHaveLength(0);
    },
    { fullAccess: true },
  );
});

for (const surface of ['code', 'partner']) {
  test(`F156: real Host admits only the selected Skill with literal arguments once in ${surface}`, async () => {
    await withSkill(
      async ({ space, provider, sessionId }) => {
        const { page } = space;
        const args = page.getByRole('textbox', { name: 'Skill parameters' });
        const text = '/review\n!expense-query  ';
        await args.fill(text);
        expect(provider.requests).toHaveLength(0);
        await page.getByRole('button', { name: 'Send to Skill' }).dblclick();
        await expect(args).toBeHidden();
        await expect.poll(() => provider.requests).toHaveLength(1);
        await waitSdkIdle(space, sessionId);
        expect(provider.requests).toEqual([text]);
        expect(provider.lastMessages.match(/FINANCE_EXACT\[.*?\]/)?.[0]).toBe(
          'FINANCE_EXACT[/review\\n!expense-query  ]',
        );
        expect(provider.lastMessages).not.toContain('PROJECT_SHADOW');
        expect(await runs(space, sessionId)).toHaveLength(1);
      },
      { partner: surface === 'partner' },
    );
  });

  test(`F156: real Host rejects edited Skill content and a tightened ${surface} policy`, async () => {
    await withSkill(
      async ({ space, provider, sessionId }) => {
        const { page } = space;
        const args = page.getByRole('textbox', { name: 'Skill parameters' });
        const send = page.getByRole('button', { name: 'Send to Skill' });
        const text = '!audit\n/review';
        await args.fill(text);
        await writeSkill(path.join(space.testDataDir, 'finance-skills'), 'REPLACEMENT');
        await send.click();
        await expect(page.getByText(/Skill changed or expired/).first()).toBeVisible();
        await expect(args).toHaveValue(text);
        await page.getByRole('button', { name: 'Recheck Skill' }).click();
        await expect(send).toBeEnabled();
        await runIsolatedSdkProbe(
          space,
          `
      await client.call('session.policy.update', {
        requestId: crypto.randomUUID(), sessionId: process.env.SESSION, policy: {skills: []}
      });`,
          { SESSION: sessionId },
          15_000,
        );
        await send.click();
        await expect(page.getByText(/Skill denied/).first()).toBeVisible();
        await expect(args).toHaveValue(text);
        expect(await runs(space, sessionId)).toHaveLength(0);
        expect(provider.requests).toHaveLength(0);
      },
      { partner: surface === 'partner' },
    );
  });
}

declare global {
  var skillWire: { submits: number; disconnected?: boolean; lost?: { runId: string; id: string } };
}

// Break a read-only check or drop the first accepted reply on the local JSON-RPC
// socket. Count actual writes across reconnects, even if the Host deduplicates.
async function disconnectSkillSocket(
  space: SpaceInstance,
  sessionId: string,
  during: 'check' | 'receipt',
) {
  await space.app.evaluate(
    (_, { session, during }) => {
      const { Socket } = process.getBuiltinModule('net');
      const wire = (globalThis.skillWire = { submits: 0 } as typeof globalThis.skillWire);
      const write = Socket.prototype.write;
      Socket.prototype.write = function (
        this: import('node:net').Socket,
        chunk: string | Uint8Array,
        ...rest: unknown[]
      ) {
        if (
          typeof chunk === 'string' &&
          chunk.includes(session) &&
          (chunk.includes('"input.submit"') || chunk.includes('"skill.resolve"'))
        ) {
          const request = JSON.parse(chunk);
          if (during === 'check' && !wire.disconnected && request.method === 'skill.resolve') {
            wire.disconnected = true;
            this.destroy();
            return false;
          }
          if (request.method === 'input.submit' && ++wire.submits === 1 && during === 'receipt') {
            let buffer = '';
            this.removeAllListeners('data');
            this.on('data', (data: Buffer) => {
              buffer += data.toString('utf8');
              const lines = buffer.split('\n');
              buffer = lines.pop()!;
              for (const line of lines) {
                const response = JSON.parse(line);
                if (request.id === response.id && response.result?.input?.state === 'submitted') {
                  const { id, runId } = response.result.input;
                  wire.lost = { id, runId };
                  this.destroy();
                }
              }
            });
          }
        }
        return Reflect.apply(write, this, [chunk, ...rest]);
      };
    },
    { session: sessionId, during },
  );
}

test('F156: reconnecting to the same real Host requires a fresh confirmation', async () => {
  await withSkill(async ({ space, provider, sessionId }) => {
    const { page, app } = space;
    const { scope, send } = await holdDraft(space, sessionId);
    const readConnection = () =>
      page.evaluate(async () => {
        const profile = await window.kodaxSpace!.invoke('runtime.profileSnapshot', undefined);
        if (!profile.ok) throw new Error(profile.error.message);
        return profile.data.connection;
      });
    const { runtimeId } = await readConnection();
    expect(runtimeId).toBeTruthy();
    await disconnectSkillSocket(space, sessionId, 'check');
    const status = () =>
      page.evaluate(async (input) => {
        const result = await window.kodaxSpace!.invoke('space.extensions.skillStatus', input);
        return result.ok && result.data.bindings[0]?.status.state;
      }, scope);
    await status();
    expect(await app.evaluate(() => globalThis.skillWire.disconnected)).toBe(true);
    await expect.poll(readConnection).toMatchObject({ state: 'ready', runtimeId });
    await expect.poll(status).toBe('ready');
    const refused = await send();
    expect(refused).toMatchObject({ ok: true, data: { state: 'rejected', reason: 'stale' } });
    expect(await app.evaluate(() => globalThis.skillWire.submits)).toBe(0);
    expect(await runs(space, sessionId)).toHaveLength(0);
    expect(provider.requests).toHaveLength(0);
    await page.getByRole('button', { name: 'Recheck Skill' }).click();
    await page.getByRole('button', { name: 'Send to Skill' }).click();
    await expect.poll(() => provider.requests).toHaveLength(1);
    expect(await app.evaluate(() => globalThis.skillWire.submits)).toBe(1);
  });
});

test('F156: real Host receipt survives disconnect without resending the submission', async () => {
  await withSkill(async ({ space, provider, sessionId }) => {
    const { page, app } = space;
    await disconnectSkillSocket(space, sessionId, 'receipt');
    await page.getByRole('button', { name: 'Send to Skill' }).click();
    const wire = () => app.evaluate(() => globalThis.skillWire);
    await expect.poll(async () => (await wire()).lost).toBeTruthy();
    await expect(page.getByText(/Acceptance unknown/)).toBeVisible();
    const { id, runId } = (await wire()).lost!;
    expect(await runs(space, sessionId)).toEqual([{ id: runId, inputId: id }]);
    await page.getByRole('button', { name: 'Check receipt' }).click();
    await expect(page.getByText(/Skill accepted\. Follow the Run/).first()).toBeVisible();
    const recovered = await page.evaluate(
      (input) => window.kodaxSpace!.invoke('space.extensions.recoverSkill', input),
      {
        sessionId,
        surface: 'code' as const,
        projectRoot: path.join(space.testDataDir, 'North'),
        operationId: id,
      },
    );
    expect(recovered).toMatchObject({ ok: true, data: { state: 'accepted', runId } });
    expect((await wire()).submits).toBe(1);
    expect(provider.requests.length).toBeLessThanOrEqual(1);
  });
});
