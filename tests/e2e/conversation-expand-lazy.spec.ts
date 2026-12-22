import { test, expect } from '@playwright/test';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import { launchSpace, type SpaceInstance } from './fixtures.js';
import { useContractProvider } from './sdk-contract-fixture.js';
import { useDirectTools, waitForToolReply } from './contract-tool-steps.js';

interface SessionListEnvelope {
  ok: boolean;
  data?: { sessions?: Array<{ sessionId: string }> };
}

async function createProject(testId: string): Promise<string> {
  const projectDir = path.join(os.tmpdir(), `kodax-test-${testId}-project`);
  await fs.mkdir(projectDir, { recursive: true });
  await fs.writeFile(path.join(projectDir, 'main.ts'), 'export const expandLazy = true;\n');
  return projectDir;
}

async function createSession(space: SpaceInstance, prompt: string): Promise<string> {
  const textarea = space.page.getByTestId('composer-input');
  await expect(textarea).toBeEnabled({ timeout: 10_000 });
  await textarea.fill(prompt);
  await textarea.press('Enter');

  const stream = space.page.getByTestId('conversation-stream');
  await expect(stream.getByTestId('user-message-bubble').filter({ hasText: prompt })).toBeVisible({
    timeout: 10_000,
  });
  await space.page.waitForTimeout(400);

  const readSessionId = () =>
    space.page.evaluate(async () => {
      const result = await (
        window as unknown as {
          kodaxSpace: {
            invoke: (name: string, input: unknown) => Promise<SessionListEnvelope>;
          };
        }
      ).kodaxSpace.invoke('session.list', { surface: 'code' });
      if (!result.ok) return null;
      return result.data?.sessions?.[0]?.sessionId ?? null;
    });

  await expect.poll(readSessionId, { timeout: 20_000 }).not.toBeNull();
  const sessionId = await readSessionId();
  if (!sessionId) throw new Error('Session was not created');
  return sessionId;
}

const OLD_SOURCE = Array.from({ length: 140 }, (_, index) => {
  return `export const oldValue${index} = ${index};`;
}).join('\n');
const NEW_SOURCE = Array.from({ length: 140 }, (_, index) => {
  return `export const newValue${index} = ${index + 1};`;
}).join('\n');
const PROMPT = 'seed lazy expansion audit';

/** Six bash/read calls and one heavy edit, so the reply settles into one seven-tool cluster. */
function lazyExpandPlan() {
  const tools = Array.from({ length: 6 }, (_, index) =>
    index % 2 === 0
      ? { name: 'bash', input: { command: `echo inspect ${index}` } }
      : {
          name: 'read',
          input: { path: index === 5 ? 'src/heavy.ts' : `src/lazy-${index}.ts` },
        },
  );
  return {
    [PROMPT]: [
      ...tools,
      {
        name: 'edit',
        input: { path: 'src/heavy.ts', old_string: OLD_SOURCE, new_string: NEW_SOURCE },
      },
      { thinking: 'Plan before tools. '.repeat(180), text: 'Expand lazy audit done.' },
    ],
  };
}

async function writeLazySources(projectDir: string): Promise<void> {
  await fs.mkdir(path.join(projectDir, 'src'), { recursive: true });
  await fs.writeFile(path.join(projectDir, 'src', 'heavy.ts'), `${OLD_SOURCE}\n`);
  for (const index of [1, 3])
    await fs.writeFile(
      path.join(projectDir, 'src', `lazy-${index}.ts`),
      Array.from(
        { length: 36 },
        (_, line) => `// read output ${index}.${line}: ${'x'.repeat(80)}`,
      ).join('\n'),
    );
}

test('conversation expansion lazy-mounts hidden tool details and defers Monaco diff mount', async () => {
  test.setTimeout(90_000);
  const testId = `conversation-expand-lazy-${Date.now()}`;
  const projectDir = await createProject(testId);
  await writeLazySources(projectDir);
  const space = await launchSpace(testId);
  const provider = await useContractProvider(space, lazyExpandPlan());

  try {
    const { page } = space;
    await page.setViewportSize({ width: 1600, height: 900 });
    await space.seedProject(projectDir);
    await useDirectTools(page);

    await createSession(space, PROMPT);
    await waitForToolReply(
      page,
      page.getByText('Expand lazy audit done.', { exact: true }),
      [0, 2, 4].map((index) => `echo inspect ${index}`),
    );
    // Target the cluster by its tool-name summary (tool names are not localized), then wait
    // until no chip is live so the click lands on the settled grouping.
    const lazyCluster = page
      .getByTestId('process-receipt-tool_cluster')
      .filter({ hasText: 'bash' })
      .filter({ hasText: 'edit' });
    await expect(lazyCluster).toBeVisible({ timeout: 20_000 });
    await expect(
      page.locator('[data-testid="process-receipt-tool_cluster"] [data-live]'),
    ).toHaveCount(0, { timeout: 15_000 });

    await lazyCluster.getByRole('button').first().click();
    await expect(page.getByTestId('tool-call-card')).toHaveCount(7, { timeout: 8_000 });
    await expect(page.getByTestId('tool-call-card-details')).toHaveCount(1);

    await page.getByTestId('tool-call-card').first().getByRole('button').first().click();
    await expect(page.getByTestId('tool-call-card-details')).toHaveCount(2);

    // The settled edit carries an 8 KiB input preview; scrolling it into view reads the full
    // input through the Host, and only then can the edit renderer build its diff.
    await page
      .getByTestId('tool-call-card')
      .last()
      .getByTestId('tool-call-card-details')
      .scrollIntoViewIfNeeded();
    const diffView = page.getByTestId('tool-diff-view').first();
    await expect(diffView).toBeVisible({ timeout: 10_000 });
    const diffToggle = diffView.getByRole('button').first();
    const immediate = await diffToggle.evaluate(async (button) => {
      if (!(button instanceof HTMLButtonElement)) {
        throw new Error('Expected diff toggle button');
      }

      const win = window as Window & {
        __kodaxQueuedRafs?: Array<{ id: number; callback: FrameRequestCallback }>;
        __kodaxOriginalRaf?: typeof window.requestAnimationFrame;
        __kodaxOriginalCancelRaf?: typeof window.cancelAnimationFrame;
      };
      let nextRafId = 1;
      const queuedRafs: Array<{ id: number; callback: FrameRequestCallback }> = [];
      win.__kodaxQueuedRafs = queuedRafs;
      win.__kodaxOriginalRaf = window.requestAnimationFrame.bind(window);
      win.__kodaxOriginalCancelRaf = window.cancelAnimationFrame.bind(window);
      window.requestAnimationFrame = (callback: FrameRequestCallback) => {
        const id = nextRafId++;
        queuedRafs.push({ id, callback });
        return id;
      };
      window.cancelAnimationFrame = (id: number) => {
        const index = queuedRafs.findIndex((item) => item.id === id);
        if (index >= 0) queuedRafs.splice(index, 1);
      };

      button.click();
      await new Promise((resolve) => window.setTimeout(resolve, 0));
      const root = button.closest('[data-testid="tool-diff-view"]');
      const region = root?.querySelector('[data-testid="tool-diff-editor-region"]');
      return {
        expanded: button.getAttribute('aria-expanded'),
        busy: region?.getAttribute('aria-busy') ?? null,
        loadingVisible: Boolean(region?.querySelector('[data-testid="tool-diff-loading"]')),
        monacoMounted: Boolean(region?.querySelector('.monaco-editor')),
      };
    });

    expect(immediate.expanded).toBe('true');
    expect(immediate.busy).toBe('true');
    expect(immediate.loadingVisible).toBe(true);
    expect(immediate.monacoMounted).toBe(false);
    await page.evaluate(() => {
      const win = window as Window & {
        __kodaxQueuedRafs?: Array<{ id: number; callback: FrameRequestCallback }>;
        __kodaxOriginalRaf?: typeof window.requestAnimationFrame;
        __kodaxOriginalCancelRaf?: typeof window.cancelAnimationFrame;
      };
      const queuedRafs = win.__kodaxQueuedRafs ?? [];
      const originalRaf = win.__kodaxOriginalRaf;
      const originalCancelRaf = win.__kodaxOriginalCancelRaf;
      if (originalRaf) window.requestAnimationFrame = originalRaf;
      if (originalCancelRaf) window.cancelAnimationFrame = originalCancelRaf;
      delete win.__kodaxQueuedRafs;
      delete win.__kodaxOriginalRaf;
      delete win.__kodaxOriginalCancelRaf;
      for (const { callback } of queuedRafs.splice(0)) callback(performance.now());
    });
    await expect(diffView.getByTestId('tool-diff-editor-region')).toHaveAttribute(
      'aria-busy',
      'false',
      { timeout: 3_000 },
    );
  } finally {
    await provider.close();
    await space.close();
    await fs.rm(projectDir, { recursive: true, force: true }).catch(() => {});
  }
});
