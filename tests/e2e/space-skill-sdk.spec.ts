import { expect, test } from '@playwright/test';
import { promises as fs } from 'node:fs';
import path from 'node:path';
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
  partner = false,
) {
  test.setTimeout(90_000);
  const space = await launchSpace(`skill-sdk-${Date.now()}`, { prepareProfile });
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
    if (partner) await page.getByRole('button', { name: 'Partner', exact: true }).click();
    await page
      .locator(`[data-testid="sidebar-session-row"][data-session-id="${sessionId}"]`)
      .click();
    const button = page.getByRole('button', { name: /用报销助手查询.*Skill/ });
    await expect(button).toHaveAttribute('title', /Verified Skill/);
    await button.click();
    await verify({ space, sessionId, provider });
  } finally {
    await provider.close();
    await space.close();
  }
}

test('F156: real Host admits only the selected Skill with literal arguments once', async () => {
  await withSkill(async ({ space, provider, sessionId }) => {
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
  });
});

for (const surface of ['code', 'partner']) {
  test(`F156: real Host rejects edited Skill content and a tightened ${surface} policy`, async () => {
    await withSkill(async ({ space, provider, sessionId }) => {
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
    }, surface === 'partner');
  });
}

declare global {
  var skillWire: { submits: number; lost?: { runId: string; id: string } };
}

// Drop the first accepted reply on the local JSON-RPC socket before the SDK
// receives it. Count actual writes across reconnects, even if the Host deduplicates.
async function disconnectAfterAcceptance(space: SpaceInstance, sessionId: string) {
  await space.app.evaluate((_, session) => {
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
        chunk.includes('"input.submit"') &&
        chunk.includes(session)
      ) {
        const request = JSON.parse(chunk);
        if (request.method === 'input.submit' && ++wire.submits === 1) {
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
  }, sessionId);
}

test('F156: real Host receipt survives disconnect without resending the submission', async () => {
  await withSkill(async ({ space, provider, sessionId }) => {
    const { page, app } = space;
    await disconnectAfterAcceptance(space, sessionId);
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
