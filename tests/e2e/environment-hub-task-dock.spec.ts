import { expect, test, type Page } from '@playwright/test';
import { execFile } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { promisify } from 'node:util';
import { launchSpace, type SpaceInstance } from './fixtures.js';
import { useContractProvider } from './sdk-contract-fixture.js';
import { createLocalSdkProvider, registerFixtureProvider } from './sdk-provider-fixture.js';

const execFileAsync = promisify(execFile);

async function createGitProject(testId: string): Promise<string> {
  const projectDir = path.join(os.tmpdir(), `kodax-test-${testId}-project`);
  await fs.rm(projectDir, { recursive: true, force: true }).catch(() => {});
  await fs.mkdir(projectDir, { recursive: true });
  await execFileAsync('git', ['init'], { cwd: projectDir });
  await fs.writeFile(path.join(projectDir, 'changed.txt'), 'environment hub e2e\n', 'utf-8');
  return projectDir;
}

async function createPlainProject(testId: string): Promise<string> {
  const projectDir = path.join(os.tmpdir(), `kodax-test-${testId}-project`);
  await fs.rm(projectDir, { recursive: true, force: true }).catch(() => {});
  await fs.mkdir(projectDir, { recursive: true });
  await fs.writeFile(path.join(projectDir, 'notes.txt'), 'plain project\n', 'utf-8');
  return projectDir;
}

/** Seed after any fixture provider is registered: the seeded draft Session keeps its provider. */
async function seedDockProject(space: SpaceInstance, projectDir: string): Promise<void> {
  await space.page.setViewportSize({ width: 1280, height: 760 });
  await space.seedProject(projectDir);
  await space.page.evaluate(() => {
    localStorage.setItem('kodax-space.rightSidebarOpen', '0');
    localStorage.setItem('kodax-space.smartPopoutEnabled', '1');
  });
  await space.page.reload();
  await space.page.waitForLoadState('domcontentloaded');
}

async function launchSeeded(testId: string): Promise<{ space: SpaceInstance; projectDir: string }> {
  const projectDir = await createGitProject(testId);
  const space = await launchSpace(testId);
  await seedDockProject(space, projectDir);
  return { space, projectDir };
}

async function launchPlainSeeded(
  testId: string,
): Promise<{ space: SpaceInstance; projectDir: string }> {
  const projectDir = await createPlainProject(testId);
  const space = await launchSpace(testId);
  await space.page.setViewportSize({ width: 1280, height: 760 });
  await space.seedProject(projectDir);
  await space.page.evaluate(() => {
    localStorage.setItem('kodax-space.rightSidebarOpen', '0');
    localStorage.setItem('kodax-space.smartPopoutEnabled', '1');
  });
  await space.page.reload();
  await space.page.waitForLoadState('domcontentloaded');
  return { space, projectDir };
}

async function openHub(page: Page): Promise<void> {
  await page.getByTestId('environment-hub-button').click();
  await expect(page.getByTestId('environment-hub-popover')).toBeVisible({ timeout: 5_000 });
}

async function sendPrompt(space: SpaceInstance, prompt: string): Promise<void> {
  const textarea = space.page.getByTestId('composer-input');
  await expect(textarea).toBeEnabled({ timeout: 10_000 });
  await textarea.fill(prompt);
  await textarea.press('Enter');
  await expect(space.page.getByTestId('conversation-stream').getByText(prompt).first()).toBeVisible(
    { timeout: 10_000 },
  );
}

test('Task Dock stays closed on startup even with a stale open preference', async () => {
  const testId = `task-dock-start-closed-${Date.now()}`;
  const projectDir = await createGitProject(testId);
  const space = await launchSpace(testId);

  try {
    const { page } = space;
    await page.setViewportSize({ width: 1280, height: 760 });
    await space.seedProject(projectDir);
    await page.evaluate(() => {
      localStorage.setItem('kodax-space.rightSidebarOpen', '1');
      localStorage.setItem('kodax-space.smartPopoutEnabled', '1');
    });
    await page.reload();
    await page.waitForLoadState('domcontentloaded');

    await expect(page.getByTestId('pinned-task-summary')).toBeVisible({ timeout: 5_000 });
    await expect(page.getByTestId('right-sidebar')).toHaveCount(0);

    await openHub(page);
    await page.getByTestId('environment-hub-changes-row').click();
    await expect(page.getByTestId('right-sidebar')).toBeVisible({ timeout: 5_000 });
  } finally {
    await space.close();
    await fs.rm(projectDir, { recursive: true, force: true }).catch(() => {});
  }
});

test('Environment Hub routes anchored menus and changes into Task Dock and Review workspace', async () => {
  const testId = `environment-hub-${Date.now()}`;
  const { space, projectDir } = await launchSeeded(testId);

  try {
    const { page } = space;

    await openHub(page);
    await expect(page.getByTestId('environment-hub-sources-row')).toContainText('workspace');
    await expect(page.getByTestId('environment-hub-sources-row')).not.toContainText('attached');
    await expect(page.getByTestId('environment-hub-popover')).toHaveAttribute(
      'data-surface-kind',
      'anchored_menu',
    );
    await page.getByTestId('environment-hub-location-row').click();
    await expect(page.getByTestId('environment-hub-location-menu')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('environment-hub-popover')).toBeHidden();

    await openHub(page);
    await page.getByLabel('Add source').click();
    await expect(page.getByTestId('environment-hub-sources-menu')).toBeVisible();
    await page.getByText('Open sources in Task Dock').click();
    const sources = page.locator('[data-task-dock-section="sources"]');
    await expect(sources).toBeVisible({ timeout: 5_000 });
    await expect(sources).toContainText(path.basename(projectDir), { timeout: 5_000 });

    await openHub(page);
    await page.getByTestId('environment-hub-branch-row').click();
    await expect(page.getByTestId('environment-hub-branch-menu')).toBeVisible();
    await page.getByTestId('environment-hub-sources-row').click();
    await expect(page.getByTestId('environment-hub-sources-menu')).toBeVisible();
    await page.getByTestId('environment-hub-commit-row').click();
    await expect(page.getByTestId('environment-hub-commit-menu')).toBeVisible();
    await expect(page.getByTestId('environment-hub-commit-menu')).toContainText(
      'Commit and push actions are not wired yet',
    );
    await page.getByText('Review changes in Task Dock').click();
    await expect(page.locator('[data-task-dock-section="changes"]')).toBeVisible({
      timeout: 5_000,
    });

    await openHub(page);
    await page.getByTestId('environment-hub-changes-row').click();
    const sidebar = page.getByTestId('right-sidebar');
    await expect(sidebar).toBeVisible({ timeout: 5_000 });

    const changes = page.locator('[data-task-dock-section="changes"]');
    await expect(changes).toBeVisible({ timeout: 5_000 });
    await expect(changes).toContainText('changed.txt', { timeout: 10_000 });

    await changes.getByTestId('task-dock-change-file').filter({ hasText: 'changed.txt' }).click();
    const review = page.getByTestId('popout-diff');
    await expect(review).toBeVisible({ timeout: 5_000 });
    await expect(review).toHaveAttribute('data-surface-kind', 'review_workspace');
  } finally {
    await space.close();
    await fs.rm(projectDir, { recursive: true, force: true }).catch(() => {});
  }
});

test('Environment Hub explains Changes when the project is not a git repository', async () => {
  const testId = `environment-hub-no-git-${Date.now()}`;
  const { space, projectDir } = await launchPlainSeeded(testId);

  try {
    const { page } = space;

    await openHub(page);
    await page.getByTestId('environment-hub-changes-row').click();

    await expect(page.getByTestId('right-sidebar')).toBeVisible({ timeout: 5_000 });
    const changes = page.locator('[data-task-dock-section="changes"]');
    await expect(changes).toBeVisible({ timeout: 5_000 });
    await expect(changes).toContainText('This project is not a git repository.', {
      timeout: 5_000,
    });
  } finally {
    await space.close();
    await fs.rm(projectDir, { recursive: true, force: true }).catch(() => {});
  }
});

const PLAN_PROMPT = 'seed task dock smart focus';
const PLAN_ITEM = 'Plan should focus the Task Dock';

/** The model writes one in-progress plan item, then its reply is held so the Run stays active. */
const planPlan = {
  [PLAN_PROMPT]: [
    { name: 'todo_create', input: { subject: PLAN_ITEM, activeForm: 'Focusing the Task Dock' } },
    { name: 'todo_update', input: { id: 'todo_1', status: 'in_progress' } },
    { text: 'Plan focus done.', delayMs: 60_000 },
  ],
};

test('Smart Popout signals focus Task Dock instead of opening a plan popout', async () => {
  test.setTimeout(60_000);
  const testId = `task-dock-smart-focus-${Date.now()}`;
  const projectDir = await createGitProject(testId);
  const space = await launchSpace(testId);
  const provider = await useContractProvider(space, planPlan);

  try {
    const { page } = space;
    await seedDockProject(space, projectDir);
    await sendPrompt(space, PLAN_PROMPT);

    const summary = page.getByTestId('pinned-task-summary');
    await expect(summary).toBeVisible({ timeout: 5_000 });
    // The active root Agent headlines a real Run, so only the plan chip reports the plan.
    const planChip = page.getByTestId('pinned-summary-plan');
    await expect(planChip).toHaveText(/Plan\s*0\/1/, { timeout: 20_000 });

    await expect(page.getByTestId('right-sidebar')).toBeVisible({ timeout: 5_000 });
    await expect(page.locator('[data-task-dock-section="plan"]')).toContainText(
      'Plan should focus the Task Dock',
      { timeout: 5_000 },
    );
    await page
      .getByTestId('right-sidebar')
      .getByRole('button', { name: 'Hide right sidebar' })
      .click();
    await expect(page.getByTestId('right-sidebar')).toHaveCount(0);
    await planChip.click();
    await expect(page.getByTestId('right-sidebar')).toBeVisible({ timeout: 5_000 });
    await expect(page.locator('[data-task-dock-section="plan"]')).toContainText(
      'Plan should focus the Task Dock',
      { timeout: 5_000 },
    );
    await expect(page.getByTestId('popout-plan')).toHaveCount(0);
  } finally {
    await provider.close();
    await space.close();
    await fs.rm(projectDir, { recursive: true, force: true }).catch(() => {});
  }
});

// The local SDK fixture's LIVE_CHILD_AGENT scenario: the root spawns `child-probe` and waits,
// and the child holds at CHILD_TOOL and CHILD_ANSWER, so the actor tree is observed running.
test('Task Dock presents semantic agent status and opens the full Agents panel', async () => {
  test.setTimeout(120_000);
  const testId = `task-dock-agents-${Date.now()}`;
  const projectDir = await createGitProject(testId);
  const space = await launchSpace(testId);
  const provider = await createLocalSdkProvider();

  try {
    const { page } = space;
    await registerFixtureProvider(page, provider.url, true);
    await seedDockProject(space, projectDir);
    await sendPrompt(space, 'LIVE_CHILD_AGENT');
    await expect
      .poll(() => provider.requests.some((prompt) => prompt.includes('CHILD_PROBE_WORK')), {
        timeout: 30_000,
      })
      .toBe(true);

    const summary = page.getByTestId('pinned-task-summary');
    await expect(summary).toContainText('child-probe is working', { timeout: 20_000 });
    const agentsChip = page.getByTestId('pinned-summary-agents');
    // The waiting root is not counted as running; only the child is.
    await expect(agentsChip).toHaveText(/Agents\s*2\s*\/\s*1 running/, { timeout: 20_000 });
    await agentsChip.click();

    await expect(page.getByTestId('right-sidebar')).toBeVisible({ timeout: 5_000 });
    const agentsSection = page.locator('[data-task-dock-section="agents"]');
    await expect(agentsSection).toBeVisible({ timeout: 5_000 });

    await expect(agentsSection.getByTestId('task-dock-agent-card')).toHaveCount(2);
    const card = agentsSection
      .getByTestId('task-dock-agent-card')
      .filter({ hasText: 'child-probe' });
    await expect(card).toContainText('Running', { timeout: 5_000 });
    await expect(card).toContainText('worker');
    await expect(card).toContainText(/\d+ trace events/);

    await agentsSection.getByLabel('Open in full panel').click();
    const fullPanel = page.getByTestId('popout-tasks');
    await expect(fullPanel).toBeVisible({ timeout: 5_000 });
    await expect(fullPanel).toHaveAttribute('data-surface-kind', 'dock_sheet');
    const fullChildCard = fullPanel
      .getByTestId('task-panel-agent-card')
      .filter({ hasText: 'child-probe' });
    await expect(fullChildCard).toContainText('Running');

    provider.release('CHILD_TOOL');
    // CHILD_ANSWER is held only once the child's next request arrives; release until it settles.
    await expect
      .poll(
        () => {
          provider.release('CHILD_ANSWER');
          return agentsChip.innerText();
        },
        { timeout: 60_000 },
      )
      .toMatch(/done/);
    await expect(card).toContainText('Done');
    await expect(fullChildCard).toContainText('Done');
  } finally {
    await provider.close();
    await space.close();
    await fs.rm(projectDir, { recursive: true, force: true }).catch(() => {});
  }
});
