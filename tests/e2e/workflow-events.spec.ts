import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import { launchSpace, type SpaceInstance } from './fixtures.js';
import { useContractProvider as attachContractProvider } from './sdk-contract-fixture.js';
import { currentSdkSession, waitSdkIdle } from './sdk-provider-fixture.js';

type ContractPlans = NonNullable<Parameters<typeof attachContractProvider>[1]>;

const WORKFLOW_NAME = 'E2E Workflow Review';
const WORKFLOW_FILE = 'e2e-review';
const COLLECT_OBJECTIVE = 'Collect the changed files for the e2e review.';
const REVIEW_OBJECTIVE = 'Review the collected e2e changes.';
const COLLECTOR_RESULT = 'Collected changed files and commit history.';
const REVIEWER_RESULT = 'Reviewed the collected changes.';
const TAIL_MARKER = 'TAIL_MARKER_VISIBLE_IN_FULL_REPORT';

/** Two phases with one Agent each; the final report is long enough to fold in the sidebar. */
const WORKFLOW_SOURCE = `async function run(wf, args) {
  await wf.phase('Collect changes', () =>
    wf.runAgent({ name: 'Collector', prompt: '${COLLECT_OBJECTIVE}', readOnly: true }),
  );
  await wf.phase('Review', () =>
    wf.runAgent({ name: 'Reviewer', prompt: '${REVIEW_OBJECTIVE}', readOnly: true }),
  );
  return '# Final workflow report\\n\\n' + 'All checks passed with a detailed paragraph. '.repeat(30) + '\\n${TAIL_MARKER}';
}`;

/** The Workflow Agents answer after `holdMs`, so each running phase stays observable. */
function workflowPlans(seedPrompt: string, holdMs: number): ContractPlans {
  return {
    [seedPrompt]: [{ text: 'Workflow session seeded.' }],
    [COLLECT_OBJECTIVE]: [{ text: COLLECTOR_RESULT, delayMs: holdMs }],
    [REVIEW_OBJECTIVE]: [{ text: REVIEWER_RESULT, delayMs: holdMs }],
  };
}

async function launchSeededSpace(testId: string, plans: ContractPlans) {
  const projectDir = path.join(os.tmpdir(), `kodax-test-${testId}-project`);
  await fs.mkdir(path.join(projectDir, '.kodax', 'workflows'), { recursive: true });
  await fs.writeFile(
    path.join(projectDir, '.kodax', 'workflows', `${WORKFLOW_FILE}.workflow.json`),
    JSON.stringify({
      manifest: {
        name: WORKFLOW_NAME,
        description: 'Collect and review changes.',
        phases: ['Collect changes', 'Review'],
        readOnly: true,
        maxAgents: 2,
        maxConcurrency: 1,
        patterns: ['fan-out-and-synthesize'],
      },
      source: WORKFLOW_SOURCE,
    }),
  );
  const space = await launchSpace(testId);
  // The seeded draft Session keeps the provider that is default when it is created.
  const provider = await attachContractProvider(space, plans);
  await space.seedProject(projectDir);
  return { space, projectDir, provider };
}

async function seedSession(space: SpaceInstance, prompt: string): Promise<void> {
  const textarea = space.page.getByTestId('composer-input');
  await expect(textarea).toBeEnabled({ timeout: 10_000 });
  await textarea.fill(prompt);
  await textarea.press('Enter');
  await expect(space.page.getByText('Workflow session seeded.', { exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await waitSdkIdle(space, await currentSdkSession(space));
}

async function openWorkflowPanel(page: Page) {
  await page.getByRole('button', { name: 'Activity views', exact: true }).click();
  await page.getByRole('button', { name: 'Workflow', exact: true }).click();
  const panel = page.getByTestId('workflow-management-panel');
  await expect(panel).toBeVisible({ timeout: 5_000 });
  return panel;
}

/** Starts the saved project Workflow from the Workflow launcher, then closes the panel. */
async function startSavedWorkflow(page: Page): Promise<void> {
  const panel = await openWorkflowPanel(page);
  await panel.getByRole('button', { name: 'Start workflow', exact: true }).click();
  await panel.getByRole('button', { name: `Start ${WORKFLOW_FILE}`, exact: true }).click();
  await expect(page.getByText(/Workflow started:/).first()).toBeVisible({ timeout: 10_000 });
  await page
    .locator('[data-popout-kind]')
    .filter({ has: panel })
    .getByLabel('Close popout')
    .click();
  await expect(panel).toBeHidden({ timeout: 5_000 });
}

test('workflow push events update the sidebar and transcript through completion', async () => {
  test.setTimeout(150_000);
  const testId = `workflow-events-${Date.now()}`;
  const prompt = 'seed workflow e2e session';
  const { space, projectDir, provider } = await launchSeededSpace(
    testId,
    workflowPlans(prompt, 20_000),
  );
  try {
    const page = space.page;
    const stream = page.getByTestId('conversation-stream');
    await seedSession(space, prompt);
    await expect(
      page.getByTestId('left-sidebar').getByRole('button', { name: 'Open workflow panel' }),
    ).toHaveCount(0);

    await startSavedWorkflow(page);
    const showSidebar = page.getByLabel('Show right sidebar');
    if (await showSidebar.isVisible()) await showSidebar.click();

    const sidebar = page.getByTestId('right-sidebar');
    const runtimeStatus = sidebar.getByLabel('Workflow runtime status');
    await expect(sidebar).toContainText(WORKFLOW_NAME, { timeout: 15_000 });
    await expect(sidebar.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
    await expect(sidebar.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
    await expect(runtimeStatus).toContainText('Collect changes', { timeout: 15_000 });
    const pinnedSummary = page.getByTestId('pinned-task-summary');
    await expect(pinnedSummary).toContainText(WORKFLOW_NAME, { timeout: 15_000 });
    await expect(page.getByTestId('workflow-live-strip')).toHaveCount(0);

    // Live run progress (agent spawned / phase started) is NOT pushed to the
    // transcript; it surfaces only in the right-sidebar runtime status.
    await expect(runtimeStatus).toContainText('Reviewer', { timeout: 40_000 });
    await expect(pinnedSummary).toContainText('Reviewer', { timeout: 15_000 });
    await expect(stream.getByText('[workflow] agent spawned')).toHaveCount(0);

    // The Host saves the final report to the Session; it lands as one folded information notice.
    const finalReport = stream
      .locator('[data-testid="system-notice"][data-notice-variant="info"]')
      .filter({ hasText: '# Final workflow report' });
    await expect(finalReport).toBeVisible({ timeout: 40_000 });
    await expect(page.getByTestId('workflow-live-strip')).toHaveCount(0);
    await expect(sidebar).toContainText(WORKFLOW_NAME);
    await expect(runtimeStatus.getByLabel('phase status: running')).toHaveCount(0);
    await expect(finalReport).toHaveCount(1);
    await expect(finalReport.getByLabel('Copy message')).toBeVisible();
    await expect(finalReport).toContainText(/just now|\d+(?:s|m|h|d|w|mo|y) ago/);
    await expect(finalReport.getByText(TAIL_MARKER)).toBeHidden();
    await finalReport.getByText('Information', { exact: true }).click();
    await expect(finalReport.getByText(TAIL_MARKER)).toBeVisible();

    await expect(sidebar).not.toContainText(TAIL_MARKER);
    await sidebar.getByTestId('workflow-summary-toggle').click();
    await expect(sidebar).toContainText(TAIL_MARKER);
    const resultToggle = sidebar.getByTestId('workflow-result-toggle');
    await expect(resultToggle).toHaveAttribute('aria-expanded', 'false');
    await resultToggle.click();
    await expect(sidebar.getByTestId('workflow-result-body')).toContainText(TAIL_MARKER);
  } finally {
    await provider.close();
    await space.close();
    await fs.rm(projectDir, { recursive: true, force: true }).catch(() => {});
  }
});

test('workflow stays off primary navigation while the tool menu restores completed runs', async () => {
  test.setTimeout(120_000);
  const testId = `workflow-history-${Date.now()}`;
  const prompt = 'seed workflow history session';
  const { space, projectDir, provider } = await launchSeededSpace(testId, workflowPlans(prompt, 0));
  try {
    const page = space.page;
    await expect(
      page.getByTestId('left-sidebar').getByRole('button', { name: 'Open workflow panel' }),
    ).toHaveCount(0);
    await seedSession(space, prompt);
    await startSavedWorkflow(page);
    await expect(
      page
        .getByTestId('conversation-stream')
        .getByTestId('system-notice')
        .filter({ hasText: '# Final workflow report' }),
    ).toBeVisible({ timeout: 40_000 });
    await waitSdkIdle(space, await currentSdkSession(space));

    // A renderer reload drops the live store; the panel restores the run from the Host.
    await page.reload();
    await page.waitForLoadState('domcontentloaded');
    await page.getByTestId('left-sidebar').getByText(prompt, { exact: true }).click();
    await expect(page.getByText('Workflow session seeded.', { exact: true })).toBeVisible({
      timeout: 15_000,
    });
    const panel = await openWorkflowPanel(page);
    const card = panel.getByTestId('workflow-run-card').filter({ hasText: WORKFLOW_NAME });
    await expect(card).toHaveAttribute('data-status', 'completed', { timeout: 15_000 });
    await expect(card).toContainText('Collector');
    await expect(card).toContainText('Reviewer');
    await expect(panel.getByRole('button', { name: 'Run again', exact: true })).toHaveCount(0);
    await expect(panel.getByRole('button', { name: 'Rename', exact: true })).toHaveCount(0);
    await expect(panel.getByRole('button', { name: 'Delete', exact: true })).toHaveCount(0);
    await card.getByTestId('workflow-result-toggle').click();
    await expect(card.getByTestId('workflow-result-body')).toContainText(TAIL_MARKER);
  } finally {
    await provider.close();
    await space.close();
    await fs.rm(projectDir, { recursive: true, force: true }).catch(() => {});
  }
});
