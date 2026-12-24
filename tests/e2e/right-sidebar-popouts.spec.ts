import { expect, test, type Locator, type Page } from '@playwright/test';
import path from 'node:path';
import os from 'node:os';
import { promises as fs } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { saveGeneratedWorkflow } from '@kodax-ai/kodax/coding';
import { launchSpace, type SpaceInstance } from './fixtures.js';
import { useContractProvider as attachContractProvider } from './sdk-contract-fixture.js';
import { currentSdkSession, waitSdkIdle } from './sdk-provider-fixture.js';

type ContractPlans = NonNullable<Parameters<typeof attachContractProvider>[1]>;

const execFileAsync = promisify(execFile);

test.setTimeout(90_000);

const PLAN_PROMPT = 'seed expandable right sidebar plan';
const POPOUT_PROMPT = 'seed right sidebar popout e2e session';
const POPOUT_PLAN_PROMPT = 'plan the right sidebar popout checks';
const WORKFLOW_FILE = 'right-sidebar';

/** Five completed steps followed by one active step and one pending step. */
const planPlans: ContractPlans = {
  [PLAN_PROMPT]: [
    ...Array.from({ length: 5 }, (_, index) => [
      { name: 'todo_create', input: { subject: `Plan step ${index + 1}`, status: 'in_progress' } },
      { name: 'todo_update', input: { id: `todo_${index + 1}`, status: 'completed' } },
    ]).flat(),
    { name: 'todo_create', input: { subject: 'Plan step 6', status: 'in_progress' } },
    { name: 'todo_create', input: { subject: 'Plan step 7' } },
    { text: 'Plan seeded.' },
  ],
};

/** After the Workflow, a plan and then a reply held so the Run stays live while panels toggle. */
const popoutPlans: ContractPlans = {
  [POPOUT_PROMPT]: [{ text: 'Popout session seeded.' }],
  [POPOUT_PLAN_PROMPT]: [
    {
      name: 'todo_create',
      input: { subject: 'Inspect plan popout button', status: 'in_progress' },
    },
    { name: 'todo_create', input: { subject: 'Close from right sidebar section button' } },
    { text: 'Popout plan settled.', delayMs: 60_000 },
  ],
};

/** A saved project Workflow with one checker Agent, started from the Workflow launcher. */
async function writeSavedWorkflow(projectDir: string): Promise<void> {
  await saveGeneratedWorkflow({
    dir: path.join(projectDir, '.kodax', 'workflows'),
    name: WORKFLOW_FILE,
    manifest: {
      name: 'Right Sidebar Workflow',
      description: 'Inspect the right sidebar.',
      phases: ['Inspect right sidebar'],
      readOnly: true,
      maxAgents: 1,
      maxConcurrency: 1,
      patterns: ['fan-out-and-synthesize'],
    },
    source: [
      'async function run(wf, args) {',
      "  return wf.phase('Inspect right sidebar', () =>",
      "    wf.runAgent({ name: 'Sidebar checker', prompt: 'Check the right sidebar.', readOnly: true }),",
      '  );',
      '}',
    ].join('\n'),
  });
}

async function startSavedWorkflow(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: 'Activity views', exact: true }).click();
  await page.getByRole('button', { name: 'Workflow', exact: true }).click();
  const panel = page.getByTestId('workflow-management-panel');
  await panel.getByRole('button', { name: 'Start workflow', exact: true }).click();
  await panel.getByRole('button', { name: `Start ${name}`, exact: true }).click();
  await expect(page.getByText(/Workflow started:/).first()).toBeVisible({ timeout: 10_000 });
  await page
    .locator('[data-popout-kind]')
    .filter({ has: panel })
    .getByLabel('Close popout')
    .click();
  await expect(panel).toBeHidden({ timeout: 5_000 });
}

async function createGitProject(testId: string): Promise<string> {
  const projectDir = path.join(os.tmpdir(), `kodax-test-${testId}-project`);
  await fs.mkdir(projectDir, { recursive: true });
  await execFileAsync('git', ['init'], { cwd: projectDir });
  await fs.writeFile(path.join(projectDir, 'changed.txt'), 'right sidebar popout e2e\n', 'utf-8');
  return projectDir;
}

async function launchSeededSpace(
  testId: string,
  plans: ContractPlans,
): Promise<{
  space: SpaceInstance;
  projectDir: string;
  provider: Awaited<ReturnType<typeof attachContractProvider>>;
}> {
  const projectDir = await createGitProject(testId);
  const space = await launchSpace(testId);
  // The seeded draft Session keeps the provider that is default when it is created.
  const provider = await attachContractProvider(space, plans);
  await space.seedProject(projectDir);
  await space.page.evaluate(() => {
    localStorage.setItem('kodax-space.smartPopoutEnabled', '0');
    localStorage.setItem('kodax-space.rightSidebarOpen', '0');
  });
  await space.page.reload();
  await space.page.waitForLoadState('domcontentloaded');
  return { space, projectDir, provider };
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

function section(sidebar: Locator, title: RegExp): Locator {
  return sidebar.locator('section').filter({ hasText: title }).first();
}

async function expectSectionPopoutToggle(
  page: Page,
  kind: 'plan' | 'tasks' | 'workflow',
): Promise<void> {
  const target = page.getByTestId(`right-sidebar-section-${kind}`);
  await expect(target).toBeVisible({ timeout: 5_000 });
  await target.getByLabel('Open in full panel').click();
  await expect(page.getByTestId(`popout-${kind}`)).toBeVisible({ timeout: 2_000 });
  await expect(target.getByLabel('Close popout')).toBeVisible({ timeout: 2_000 });
  await target.getByLabel('Close popout').click();
  await expect(page.getByTestId(`popout-${kind}`)).toBeHidden({ timeout: 2_000 });
  await expect(target.getByLabel('Open in full panel')).toBeVisible({ timeout: 2_000 });
}

test('Changes expands a fully untracked directory into reviewable file rows', async () => {
  const testId = `right-sidebar-untracked-${Date.now()}`;
  const projectDir = await createGitProject(testId);
  const docs = ['HLD.md', 'PRD.md', 'ProductDraft.md', 'UI_DESIGN.md'];
  await fs.mkdir(path.join(projectDir, 'docs'));
  await Promise.all(
    docs.map((name) => fs.writeFile(path.join(projectDir, 'docs', name), `${name}\n`, 'utf-8')),
  );
  const space = await launchSpace(testId);
  try {
    await space.seedProject(projectDir);
    const page = space.page;
    await page.getByLabel('Show right sidebar').click();

    const changes = section(page.getByTestId('right-sidebar'), /^Changes\b/);
    await expect(changes).toBeVisible({ timeout: 10_000 });
    await expect(changes).toContainText('Changes (5)');

    const header = changes.getByTestId('task-dock-section-header');
    const toggle = changes.getByTestId('task-dock-section-toggle');
    const [headerBox, toggleBox] = await Promise.all([header.boundingBox(), toggle.boundingBox()]);
    if (!headerBox || !toggleBox)
      throw new Error('Changes section header geometry was unavailable');
    expect(toggleBox.height).toBeGreaterThanOrEqual(32);
    expect(Math.abs(toggleBox.height - headerBox.height)).toBeLessThanOrEqual(1);

    // The formerly dead top/bottom padding now belongs to the title toggle.
    await page.mouse.click(headerBox.x + 12, headerBox.y + 3);
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await page.mouse.click(headerBox.x + 12, headerBox.y + headerBox.height - 3);
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');

    for (const name of docs) {
      await expect(changes.locator(`button[title="docs/${name}"]`)).toBeVisible();
    }
  } finally {
    await space.close();
    await fs.rm(projectDir, { recursive: true, force: true }).catch(() => {});
  }
});

test('right sidebar folds only earlier completed plan steps', async () => {
  const testId = `right-sidebar-plan-more-${Date.now()}`;
  const { space, projectDir, provider } = await launchSeededSpace(testId, planPlans);
  try {
    const page = space.page;
    await sendPrompt(space, PLAN_PROMPT);
    await expect(page.getByText('Plan seeded.', { exact: true })).toBeVisible({ timeout: 30_000 });

    const showSidebar = page.getByLabel('Show right sidebar');
    if (await showSidebar.isVisible()) await showSidebar.click();

    const plan = section(page.getByTestId('right-sidebar'), /^Plan\b/);
    await expect(plan).toBeVisible({ timeout: 5_000 });
    const earlier = plan.getByTestId('right-sidebar-plan-show-more');
    await expect(earlier).toHaveAccessibleName('Show earlier completed items (2)');
    for (let index = 1; index <= 2; index += 1) {
      await expect(plan.getByText(`Plan step ${index}`, { exact: true })).toBeHidden();
    }
    for (let index = 3; index <= 7; index += 1) {
      await expect(plan.getByText(`Plan step ${index}`, { exact: true })).toBeVisible();
    }

    await earlier.click();

    for (let index = 1; index <= 7; index += 1) {
      await expect(plan.getByText(`Plan step ${index}`, { exact: true })).toBeVisible();
    }
    await expect(earlier).toHaveAccessibleName('Hide earlier completed items (2)');
    await earlier.click();
    await expect(plan.getByText('Plan step 1', { exact: true })).toBeHidden();
    await expect(plan.getByText('Plan step 7', { exact: true })).toBeVisible();
  } finally {
    await provider.close();
    await space.close();
    await fs.rm(projectDir, { recursive: true, force: true }).catch(() => {});
  }
});

test('right sidebar full-panel buttons open and close promptly while a session runs', async () => {
  const testId = `right-sidebar-popouts-${Date.now()}`;
  const { space, projectDir, provider } = await launchSeededSpace(testId, popoutPlans);
  await writeSavedWorkflow(projectDir);
  try {
    const page = space.page;
    await sendPrompt(space, POPOUT_PROMPT);
    await expect(page.getByText('Popout session seeded.', { exact: true })).toBeVisible({
      timeout: 30_000,
    });
    await startSavedWorkflow(page, WORKFLOW_FILE);

    const showSidebar = page.getByLabel('Show right sidebar');
    if (await showSidebar.isVisible()) await showSidebar.click();
    const sidebar = page.getByTestId('right-sidebar');
    const workflow = page.getByTestId('right-sidebar-section-workflow');
    await expect(workflow).toContainText('Right Sidebar Workflow', { timeout: 20_000 });
    await expect(workflow).toContainText('completed', { timeout: 30_000 });
    await waitSdkIdle(space, await currentSdkSession(space));

    // A new Run creates the plan and stays live while the panels open and close.
    await sendPrompt(space, POPOUT_PLAN_PROMPT);
    await expect(sidebar).toContainText('Inspect plan popout button', { timeout: 20_000 });

    await expectSectionPopoutToggle(page, 'plan');
    await expectSectionPopoutToggle(page, 'tasks');
    await expectSectionPopoutToggle(page, 'workflow');

    const changes = section(sidebar, /^Changes\b/);
    await expect(changes).toBeVisible({ timeout: 8_000 });
    await changes.locator('button[title="changed.txt"]').click();
    await expect(page.getByTestId('popout-diff')).toBeVisible({ timeout: 2_000 });
    await page.getByTestId('popout-diff').getByLabel('Close popout').click();
    await expect(page.getByTestId('popout-diff')).toBeHidden({ timeout: 2_000 });
  } finally {
    await provider.close();
    await space.close();
    await fs.rm(projectDir, { recursive: true, force: true }).catch(() => {});
  }
});
