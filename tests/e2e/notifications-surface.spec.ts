import { expect, test, type Locator, type Page } from '@playwright/test';
import path from 'node:path';
import os from 'node:os';
import { promises as fs } from 'node:fs';
import { launchSpace, type SpaceInstance } from './fixtures.js';
import { useContractProvider } from './sdk-contract-fixture.js';

// Each notice needs a real Run longer than the 60s long-task threshold.
test.setTimeout(240_000);

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const FIRST_PROMPT = 'first long task for the notification surface';
const SECOND_PROMPT = 'second long task for outside dismissal';
const FIRST_REPLY = 'First long task done.';
const SECOND_REPLY = 'Second long task done.';
// The reply is held past the threshold, so the Run ends long after it started.
const LONG_HOLD_MS = 62_000;

/** Two Runs that each outlast the long-task threshold, so their completion raises a notice. */
const longTaskPlans = {
  [FIRST_PROMPT]: [{ text: FIRST_REPLY, delayMs: LONG_HOLD_MS }],
  [SECOND_PROMPT]: [{ text: SECOND_REPLY, delayMs: LONG_HOLD_MS }],
};

async function createProject(testId: string): Promise<string> {
  const projectDir = path.join(os.tmpdir(), `kodax-test-${testId}-project`);
  await fs.mkdir(projectDir, { recursive: true });
  return projectDir;
}

async function resizeMainWindow(space: SpaceInstance): Promise<void> {
  await space.app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (!win) throw new Error('No BrowserWindow available');
    win.setSize(760, 720);
  });
  await space.page.waitForTimeout(150);
}

/** A completion notice is raised only while the window is unfocused, as when the user looks away. */
async function runLongTaskAway(space: SpaceInstance, prompt: string, reply: string): Promise<void> {
  const textarea = space.page.getByTestId('composer-input');
  await expect(textarea).toBeEnabled({ timeout: 10_000 });
  await textarea.fill(prompt);
  await textarea.press('Enter');
  // Playwright emulates page focus, so a native blur does not reach document.hasFocus().
  await space.page.evaluate(() => {
    document.hasFocus = () => false;
  });
  await expect(space.page.getByText(reply, { exact: true })).toBeVisible({ timeout: 120_000 });
  // The Run's terminal state reaches the Runtime profile shortly after the reply renders.
  await expect(doneNotification(space.page)).toHaveCount(1, { timeout: 20_000 });
  await space.page.evaluate(() => {
    document.hasFocus = Document.prototype.hasFocus;
  });
}

function doneNotification(page: Page): Locator {
  return page.getByTestId('notification-row').filter({ hasText: /Done · / });
}

async function requireBox(locator: Locator, label: string): Promise<Box> {
  const box = await locator.boundingBox();
  expect(box, `${label} should have a layout box`).not.toBeNull();
  return box!;
}

function expectClose(actual: number, expected: number, label: string): void {
  // Hover only swaps background/text color (no layout-affecting CSS), so any
  // delta here is sub-pixel reflow/rounding noise. 2px absorbs that while still
  // catching a real jump (border/padding shifts move the button several px).
  expect(Math.abs(actual - expected), label).toBeLessThanOrEqual(2);
}

test('completion notification close affordance is stable and dismissible', async () => {
  const testId = `notifications-surface-${Date.now()}`;
  const projectDir = await createProject(testId);
  const space = await launchSpace(testId);
  const provider = await useContractProvider(space, longTaskPlans);

  try {
    await resizeMainWindow(space);
    await space.seedProject(projectDir);
    const page = space.page;
    await runLongTaskAway(space, FIRST_PROMPT, FIRST_REPLY);

    const row = doneNotification(page);
    await expect(row).toHaveCount(1, { timeout: 10_000 });
    await expect(page.getByTestId('notifications-surface')).toBeVisible();

    const dismiss = row.getByTestId('notification-dismiss');
    // The notice slides in (`notice-in`); geometry read mid-animation is not its resting place.
    await row.evaluate((element) =>
      Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished)),
    );
    const rowBox = await requireBox(row, 'notification row');
    const buttonBox = await requireBox(dismiss, 'notification dismiss button');

    expect(buttonBox.width, 'dismiss button width should stay icon-sized').toBeGreaterThanOrEqual(
      22,
    );
    expect(buttonBox.width, 'dismiss button width should stay icon-sized').toBeLessThanOrEqual(28);
    expect(buttonBox.height, 'dismiss button height should stay icon-sized').toBeGreaterThanOrEqual(
      22,
    );
    expect(buttonBox.height, 'dismiss button height should stay icon-sized').toBeLessThanOrEqual(
      28,
    );

    const rightInset = rowBox.x + rowBox.width - (buttonBox.x + buttonBox.width);
    expect(rightInset, 'dismiss button should sit near the row right edge').toBeGreaterThanOrEqual(
      4,
    );
    expect(rightInset, 'dismiss button should sit near the row right edge').toBeLessThanOrEqual(14);
    expect(buttonBox.y, 'dismiss button should stay inside the row').toBeGreaterThanOrEqual(
      rowBox.y,
    );
    expect(
      buttonBox.y + buttonBox.height,
      'dismiss button should stay inside the row',
    ).toBeLessThanOrEqual(rowBox.y + rowBox.height + 1);

    const backgroundBeforeHover = await dismiss.evaluate(
      (el) => getComputedStyle(el).backgroundColor,
    );
    // Re-hover on each poll: notification store updates can re-render the row
    // between a single hover and read, dropping the :hover match (flaky in-suite).
    await expect
      .poll(
        async () => {
          await dismiss.hover();
          return dismiss.evaluate((el) => getComputedStyle(el).backgroundColor);
        },
        { timeout: 5_000, message: 'hover should visibly mark the clickable area' },
      )
      .not.toBe(backgroundBeforeHover);

    const buttonBoxAfterHover = await requireBox(
      dismiss,
      'notification dismiss button after hover',
    );
    expectClose(buttonBoxAfterHover.x, buttonBox.x, 'dismiss button x should not move on hover');
    expectClose(buttonBoxAfterHover.y, buttonBox.y, 'dismiss button y should not move on hover');
    expectClose(
      buttonBoxAfterHover.width,
      buttonBox.width,
      'dismiss button width should not change on hover',
    );
    expectClose(
      buttonBoxAfterHover.height,
      buttonBox.height,
      'dismiss button height should not change on hover',
    );

    const hitTargetIsDismiss = await dismiss.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const target = document.elementFromPoint(
        rect.left + rect.width / 2,
        rect.top + rect.height / 2,
      );
      return (
        target instanceof Element && target.closest('[data-testid="notification-dismiss"]') === el
      );
    });
    expect(hitTargetIsDismiss, 'visible dismiss affordance should match the hit target').toBe(true);

    await dismiss.click();
    await expect(row).toHaveCount(0);

    await runLongTaskAway(space, SECOND_PROMPT, SECOND_REPLY);
    await expect(row).toHaveCount(1, { timeout: 10_000 });

    await page.getByTestId('conversation-stream').click({ position: { x: 24, y: 24 } });
    await expect(row).toHaveCount(0);
  } finally {
    await provider.close();
    await space.close();
    await fs.rm(projectDir, { recursive: true, force: true }).catch(() => {});
  }
});
