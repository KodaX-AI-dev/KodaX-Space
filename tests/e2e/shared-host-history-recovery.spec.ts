import { expect, test } from '@playwright/test';
import path from 'node:path';
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { x as extractTar } from 'tar';
import { launchSpace, type SpaceInstance } from './fixtures.js';
import { startConflictingHistoryHost } from './shared-host-fixture.js';
import {
  createLocalSdkProvider,
  currentSdkSession,
  launchRealSdkSpace,
  readPublicSpaceExit,
  readSdkHistory,
  sendSdkPrompt,
} from './sdk-provider-fixture.js';
import { stopOwnedTestDaemon } from './fixture-daemon-cleanup.js';

test.setTimeout(360_000);

type HistoryOwner = Awaited<ReturnType<typeof startConflictingHistoryHost>>;

function readConnection(space: SpaceInstance) {
  return space.page.evaluate(async () => {
    const result = await window.kodaxSpace!.invoke('runtime.profileSnapshot', undefined);
    if (!result.ok) throw new Error('Runtime profile read failed');
    return result.data.connection;
  });
}

async function selectHistory(space: SpaceInstance, label: string) {
  await space.page
    .getByTestId('sidebar-session-row')
    .filter({ hasText: `ISSUE222 ${label} history` })
    .click();
}

async function expectBothHistories(space: SpaceInstance) {
  for (const label of ['first', 'second']) {
    if (label === 'second') await selectHistory(space, label);
    const conversation = space.page.getByTestId('conversation-stream');
    await expect(conversation).toContainText(`saved question ${label}`, { timeout: 35_000 });
    await expect(conversation).toContainText(`saved answer ${label}`, { timeout: 35_000 });
    await expect(space.page.getByTestId('history-runtime-unavailable')).toHaveCount(0);
  }
}

async function crashAndExpectReconnect(space: SpaceInstance) {
  const before = await readConnection(space);
  expect(before.state).toBe('ready');
  expect(await stopOwnedTestDaemon(space.testDataDir)).toBe(true);
  // The profile snapshot is passive. It must not initiate the reconnect.
  await expect
    .poll(
      async () => {
        const connection = await readConnection(space);
        return connection.state === 'ready' && connection.runtimeId !== before.runtimeId;
      },
      { timeout: 35_000 },
    )
    .toBe(true);
}

test.describe('incompatible alpha.6 Host', () => {
  let legacySdkRoot: string;
  test.beforeAll(async () => {
    legacySdkRoot = await mkdtemp(path.resolve('.tmp-issue222-legacy-'));
    await extractTar({
      file: path.resolve('vendor/issue-222/kodax-ai-kodax-0.7.97-alpha.6.issue222.4.tgz'),
      cwd: legacySdkRoot,
      strict: true,
    });
    // Supply only the locked dependencies absent from the older tarball.
    await cp(
      path.resolve('node_modules/@kodax-ai/kodax/node_modules'),
      path.join(legacySdkRoot, 'package/node_modules'),
      { recursive: true, force: false },
    );
  });
  test.afterAll(async () => {
    if (
      legacySdkRoot &&
      path.dirname(legacySdkRoot) === process.cwd() &&
      path.basename(legacySdkRoot).startsWith('.tmp-issue222-legacy-')
    )
      await rm(legacySdkRoot, { recursive: true, force: true });
  });

  for (const holdClient of [false, true]) {
    test(`protects the ${holdClient ? 'active' : 'idle'} owner and restores selected history on retry after it exits`, async () => {
      const provider = await createLocalSdkProvider();
      let owner: HistoryOwner | undefined;
      let space: SpaceInstance | undefined;
      try {
        space = await launchSpace(`shared-host-${holdClient}-${Date.now()}`, {
          prepareProfile: async (root) => {
            owner = await startConflictingHistoryHost(root, {
              providerUrl: holdClient ? provider.url : undefined,
              sdkDirectory: path.join(legacySdkRoot, 'package'),
            });
          },
        });
        await space.seedProject(path.join(space.testDataDir, 'workspace'));
        await selectHistory(space, 'first');
        if (holdClient) await expect.poll(() => provider.requests).toContain('HOLD_QUEUE');
        // The SDK refuses a live v1 owner with non-retryable host_too_old, even when idle.
        await expect(space.page.getByTestId('history-runtime-unavailable')).toContainText(
          'KodaX 0.7.97-alpha.6.issue222.4, which speaks only an older protocol',
          { timeout: 35_000 },
        );
        const retry = space.page.getByRole('button', { name: 'Retry startup', exact: true });
        await expect(retry).toBeEnabled();
        if (holdClient) {
          // Cross the first startup deadline while the original Run remains active.
          await new Promise((resolve) => setTimeout(resolve, 65_000));
        }
        expect(process.kill(owner!.pid, 0)).toBe(true);
        expect((await readConnection(space)).state).toBe('incompatible');
        provider.release('HOLD_QUEUE');
        await owner!.release();
        await retry.click();
        await expectBothHistories(space);
        await expect(space.page.getByTestId('runtime-startup-failed')).toHaveCount(0);
        const connection = await readConnection(space);
        expect(connection).toMatchObject({ state: 'ready', profile: 'default' });
        expect(connection.runtimeId).not.toBe(owner!.runtimeId);
      } finally {
        provider.release('HOLD_QUEUE');
        try {
          await owner?.release();
        } finally {
          try {
            await space?.close();
          } finally {
            await provider.close();
          }
        }
      }
    });
  }
});

for (const persistent of [false, true]) {
  test(`Space reuses the ${persistent ? 'explicitly retained' : 'idle'} v2 Host for every saved history`, async () => {
    let owner: HistoryOwner | undefined;
    let space: SpaceInstance | undefined;
    try {
      space = await launchSpace(`shared-v2-host-${persistent}-${Date.now()}`, {
        env: { SPACE_TEST_COMPLETE_EXIT_TRIGGER: '1' },
        prepareProfile: async (root) => {
          owner = await startConflictingHistoryHost(root, { persistent });
        },
      });
      await space.seedProject(path.join(space.testDataDir, 'workspace'));
      await selectHistory(space, 'first');
      await expectBothHistories(space);
      const connection = await readConnection(space);
      expect(connection).toMatchObject({
        state: 'ready',
        runtimeId: owner!.runtimeId,
        profile: 'default',
      });
      expect(process.kill(owner!.pid, 0)).toBe(true);
      if (!persistent) {
        await crashAndExpectReconnect(space);
        await expect(space.page.getByTestId('conversation-stream')).toContainText(
          'saved answer second',
        );
        return;
      }
      const applicationProcess = space.app.process();
      await writeFile(path.join(space.testDataDir, 'space/complete-exit.trigger'), 'exit');
      await expect.poll(() => applicationProcess.exitCode, { timeout: 30_000 }).toBe(0);
      const receipt = await readPublicSpaceExit(space);
      expect(receipt.runtimeId).toBe(owner!.runtimeId);
      expect(receipt.host.state).toBe('succeeded');
    } finally {
      await space?.close();
    }
  });
}

test('a Host crash during streaming restores accepted history without resubmitting the input', async () => {
  const provider = await createLocalSdkProvider();
  let space: SpaceInstance | undefined;
  try {
    ({ space } = await launchRealSdkSpace(`stream-crash-${Date.now()}`, provider.url));
    await sendSdkPrompt(space, 'STREAM_PRODUCT');
    await expect(space.page.getByTestId('conversation-stream')).toContainText('SDK_PARTIAL');
    const sessionId = await currentSdkSession(space);
    await crashAndExpectReconnect(space);
    await expect(space.page.getByTestId('conversation-stream')).toContainText('STREAM_PRODUCT', {
      timeout: 65_000,
    });
    await expect
      .poll(
        async () => {
          try {
            const history = await readSdkHistory(space!, sessionId);
            return history.items.filter(
              (item) => item.type === 'user' && item.text === 'STREAM_PRODUCT',
            ).length;
          } catch {
            return -1;
          }
        },
        { timeout: 65_000 },
      )
      .toBe(1);
    expect(provider.requests.filter((prompt) => prompt === 'STREAM_PRODUCT')).toHaveLength(1);
  } finally {
    provider.release('STREAM_PRODUCT');
    await space?.close();
    await provider.close();
  }
});
