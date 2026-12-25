// Partner visual layout e2e coverage.
//
// This catches the class of regressions that normal interaction tests miss:
// usable-width collapse, panel overlap, clipped menus, and modal/composer
// layering problems on the Partner surface.
import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import { launchSpace } from './fixtures.js';
import { useContractProvider } from './sdk-contract-fixture.js';

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
  right: number;
  bottom: number;
}

interface LayoutSnapshot {
  viewport: { width: number; height: number };
  rects: Record<string, Rect | null>;
}

const AUDIT_DIR = path.join(process.cwd(), 'artifacts', 'partner-ui-audit');

async function createProject(testId: string): Promise<string> {
  const projectDir = path.join(os.tmpdir(), `kodax-test-${testId}-project`);
  await fs.mkdir(path.join(projectDir, 'docs'), { recursive: true });
  await fs.writeFile(
    path.join(projectDir, 'brief.md'),
    '# Partner brief\n\nUse this file as evidence for visual layout checks.\n',
    'utf-8',
  );
  await fs.writeFile(
    path.join(projectDir, 'docs', 'long-file-name-for-layout-overflow-testing.md'),
    '# Long file\n',
    'utf-8',
  );
  return projectDir;
}

async function switchToPartner(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Partner', exact: true }).click();
  await expect(page.getByTestId('partner-workspace')).toBeVisible({ timeout: 10_000 });
}

/** The materials panel has no button in the interface; the event that opens it is still served. */
async function openMaterials(page: Page): Promise<void> {
  await page.evaluate(() =>
    window.dispatchEvent(new Event('kodax-space.partner-material-picker.open')),
  );
}

async function sendPrompt(page: Page, prompt: string): Promise<void> {
  const textarea = page.getByTestId('composer-input');
  await expect(textarea).toBeEnabled({ timeout: 10_000 });
  await textarea.fill(prompt);
  await textarea.press('Enter');
  const stream = page.getByTestId('conversation-stream');
  await expect(stream.getByTestId('user-message-bubble').filter({ hasText: prompt })).toBeVisible({
    timeout: 10_000,
  });
  await expect(stream.getByText(/CONTRACT_DONE:/).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('activity-spinner-row')).toHaveCount(0, { timeout: 20_000 });
}

async function saveScreenshot(page: Page, name: string): Promise<void> {
  await fs.mkdir(AUDIT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(AUDIT_DIR, `${name}.png`), fullPage: false });
}

async function dragRightSidebarBy(page: Page, deltaX: number): Promise<void> {
  const resizeHandle = page.getByRole('separator', { name: 'Resize right sidebar' });
  const handleBox = await resizeHandle.boundingBox();
  expect(handleBox, 'Right sidebar resize handle').not.toBeNull();
  const startX = handleBox!.x + handleBox!.width / 2;
  const pointerY = handleBox!.y + Math.min(20, handleBox!.height / 2);
  await page.mouse.move(startX, pointerY);
  await page.mouse.down();
  await page.mouse.move(startX + deltaX, pointerY);
  await page.mouse.up();
}

async function snapshotLayout(page: Page): Promise<LayoutSnapshot> {
  return page.evaluate(() => {
    const selectors: Record<string, string> = {
      left: '[data-testid="left-sidebar"]',
      workspace: '[data-testid="partner-workspace"]',
      conversation: '[data-testid="partner-conversation"]',
      detail: '[data-testid="right-sidebar"]',
      stream: '[data-testid="conversation-stream"]',
      textarea: '[data-testid="composer-input"]',
      send: '[aria-label="Send message"]',
      menu: '[role="menu"]',
      dialog: '[role="dialog"]',
    };
    const rectFor = (selector: string): Rect | null => {
      const element = document.querySelector(selector);
      if (!element) return null;
      if (window.getComputedStyle(element).display === 'none') return null;
      const rect = element.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      return {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        right: rect.right,
        bottom: rect.bottom,
      };
    };
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      rects: Object.fromEntries(
        Object.entries(selectors).map(([name, selector]) => [name, rectFor(selector)]),
      ),
    };
  });
}

function horizontallySeparated(left: Rect, right: Rect): boolean {
  return left.right <= right.x + 0.5;
}

function insideViewport(rect: Rect, viewport: { width: number; height: number }): boolean {
  return (
    rect.x >= -0.5 &&
    rect.y >= -0.5 &&
    rect.right <= viewport.width + 0.5 &&
    rect.bottom <= viewport.height + 0.5
  );
}

async function expectUsablePartnerLayout(page: Page): Promise<void> {
  const snap = await snapshotLayout(page);
  const { viewport, rects } = snap;
  expect(rects.workspace, 'Partner workspace exists').not.toBeNull();
  expect(rects.conversation, 'Partner conversation exists').not.toBeNull();
  expect(rects.textarea, 'Composer exists').not.toBeNull();

  const workspace = rects.workspace!;
  const conversation = rects.conversation!;
  const textarea = rects.textarea!;

  expect(insideViewport(workspace, viewport), 'workspace is clipped by viewport').toBe(true);
  expect(insideViewport(conversation, viewport), 'conversation is clipped by viewport').toBe(true);
  expect(insideViewport(textarea, viewport), 'composer is clipped by viewport').toBe(true);
  expect(conversation.width, 'conversation needs a readable lane').toBeGreaterThanOrEqual(360);

  if (rects.left) {
    expect(horizontallySeparated(rects.left, workspace), 'left sidebar overlaps workspace').toBe(
      true,
    );
  }
  if (rects.detail) {
    expect(insideViewport(rects.detail, viewport), 'detail panel is clipped by viewport').toBe(
      true,
    );
    expect(horizontallySeparated(workspace, rects.detail), 'workspace overlaps detail panel').toBe(
      true,
    );
  }
}

async function expectSelectorInViewport(
  page: Page,
  selector: string,
  label: string,
): Promise<void> {
  const handle = await page.waitForFunction((targetSelector) => {
    const element = document.querySelector(targetSelector);
    if (!element) return false;
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    return {
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
    };
  }, selector);
  const box = (await handle.jsonValue()) as {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  const viewport = await page.viewportSize();
  expect(viewport, 'viewport size').not.toBeNull();
  expect(box.x, `${label} left edge`).toBeGreaterThanOrEqual(-0.5);
  expect(box.y, `${label} top edge`).toBeGreaterThanOrEqual(-0.5);
  expect(box.x + box.width, `${label} right edge`).toBeLessThanOrEqual(viewport!.width + 0.5);
  expect(box.y + box.height, `${label} bottom edge`).toBeLessThanOrEqual(viewport!.height + 0.5);
}

test('Partner layout remains usable without panel overlap across common widths', async () => {
  const testId = `partner-layout-${Date.now()}`;
  const projectDir = await createProject(testId);
  const space = await launchSpace(testId);
  const provider = await useContractProvider(space);

  try {
    const { page } = space;
    await space.seedProject(projectDir);
    await switchToPartner(page);

    await page.setViewportSize({ width: 1280, height: 760 });
    await saveScreenshot(page, '01-desktop-welcome');
    await expect(page.getByTestId('partner-workbench')).toHaveCount(0);
    // What to make is a row of things below the line; the last one holds everything else.
    const kinds = page.getByTestId('partner-kinds');
    await expect(kinds.getByRole('button')).toHaveCount(5);
    const thing = kinds.getByRole('button', { name: 'Make slides' });
    const small = (await thing.boundingBox())!;
    await thing.hover();
    await expect
      .poll(async () => (await thing.boundingBox())!.width)
      .toBeGreaterThan(small.width * 1.4);
    await page.getByTestId('partner-dock-more').click();
    const others = page.getByTestId('partner-starter-tasks');
    await expect(others.getByRole('button')).toHaveCount(6);
    await page.keyboard.press('Escape');
    await expect(others).toHaveCount(0);
    await page.mouse.move(4, 4);
    const composer = page.getByTestId('composer-input');
    await expect(composer).toHaveAttribute('data-placeholder', /Say what you need to deliver/);
    await expect(composer).toHaveText('');
    // Home has nothing to fold away yet, and nothing waits for a decision.
    await expect(page.getByTestId('partner-detail-toggle')).toHaveCount(0);
    await expect(page.getByTestId('right-sidebar')).toBeHidden();
    await expect(page.getByTestId('partner-session-bar')).toHaveCount(0);
    // Left alone, the page says one thing after another that could be asked for.
    const stage = page.getByTestId('partner-stage');
    await expectSelectorInViewport(page, '[data-testid="partner-stage"]', 'stage');
    const headline = page.getByTestId('partner-headline');
    const first = await headline.getAttribute('data-text');
    expect(first).toBeTruthy();
    await expect(headline).toHaveText(new RegExp(`^${first}`));
    await expect(composer).toHaveText('');
    await expect(headline).not.toHaveAttribute('data-text', first!, { timeout: 9_000 });
    // Pointing at a kind of work brings the finished ones of that kind forward, for as long.
    const work = (name: string) => stage.locator(`[title="${name}"]`);
    await kinds.getByRole('button', { name: 'Build a spreadsheet' }).hover();
    await expect(stage).toHaveAttribute('data-kind', 'spreadsheet');
    await expect(headline).toHaveAttribute('data-text', 'Make a launch budget');
    await expect(work('Make a stock list')).toHaveAttribute('data-rank', 'near');
    await expect(work('Make a brand guide')).toHaveAttribute('data-rank', 'away');
    await saveScreenshot(page, '01-desktop-pointed');
    await page.mouse.move(4, 4);
    await expect(stage).toHaveAttribute('data-kind', '');
    // Someone who types sees it on the works themselves, and is asked nothing else.
    await composer.fill('Slides about the spring launch for investors');
    await expect(work('Make a brand guide')).toContainText('the spring launch');
    await expect(headline).toHaveText('What is due today?');
    await composer.fill('A report about the store visits');
    await expect(stage).toHaveAttribute('data-kind', 'document');
    await composer.fill('');
    await expect(stage).not.toContainText('the store visits');
    // Choosing keeps it on, and still writes nothing into the line.
    await kinds.getByRole('button', { name: 'Build a spreadsheet' }).click();
    await page.mouse.move(4, 4);
    await expect(headline).toHaveAttribute('data-text', 'Make a launch budget');
    await expect(composer).toHaveText('');
    await kinds.getByRole('button', { name: 'Build a spreadsheet' }).click();
    await page.mouse.move(4, 4);
    await expect(stage).toHaveAttribute('data-kind', '');
    // A finished work that is pressed is the template for the next request, until pressed again.
    await work('Make a stock list').dispatchEvent('click');
    await expect(page.getByTestId('sheet-template-chip')).toContainText('Stock');
    await expect(headline).toHaveAttribute('data-text', 'Make a stock list');
    await work('Make a stock list').dispatchEvent('click');
    await expect(page.getByTestId('sheet-template-chip')).toHaveCount(0);
    await expectUsablePartnerLayout(page);

    await sendPrompt(page, 'partner visual overlap audit prompt');
    await expect(page.getByTestId('right-sidebar')).toBeHidden();
    await saveScreenshot(page, '03-desktop-after-send');
    await expectUsablePartnerLayout(page);

    await page.getByTestId('partner-detail-toggle').click();
    await expect(page.getByTestId('right-sidebar')).toBeVisible();
    await expect(page.getByTestId('partner-detail-launcher')).toBeVisible();
    await expect(page.getByTestId('partner-detail-launcher').getByRole('button')).toHaveCount(3);
    await saveScreenshot(page, '02-desktop-detail');
    await expectUsablePartnerLayout(page);

    await openMaterials(page);
    const sourcesPanel = page.getByTestId('partner-sources-panel');
    await expect(sourcesPanel).toBeVisible();
    await sourcesPanel.getByRole('button', { name: 'brief.md' }).click();
    await expect(page.getByTestId('file-viewer')).toBeVisible();
    await page
      .getByTestId('partner-detail-tabs')
      .getByRole('tab', { name: 'Task materials', exact: true })
      .click();
    await expect(sourcesPanel).toBeVisible();
    await sourcesPanel.getByRole('button', { name: 'Attach selected file' }).click();
    await expect(sourcesPanel.getByText('brief.md').first()).toBeVisible();
    await saveScreenshot(page, '04-source-attached');
    await expectUsablePartnerLayout(page);

    await page.getByTestId('partner-detail-toggle').click();
    await expect(page.getByTestId('right-sidebar')).toBeHidden();

    for (const [width, height, name] of [
      [980, 680, '05-narrow-width'],
      [820, 620, '06-compact-width'],
    ] as const) {
      await page.setViewportSize({ width, height });
      await saveScreenshot(page, name);
      await expect(page.getByTestId('partner-detail-toggle')).toBeVisible();
      await expectUsablePartnerLayout(page);
    }

    await page.getByTestId('partner-detail-toggle').click();
    await expect(page.getByTestId('right-sidebar')).toBeVisible();
    await expect(page.getByTestId('partner-sources-panel')).toBeVisible();
    await expectUsablePartnerLayout(page);
  } finally {
    await provider.close();
    await space.close();
    await fs.rm(projectDir, { recursive: true, force: true }).catch(() => {});
  }
});

test('Partner detail history and width survive a Coder round trip without changing Coder width', async () => {
  test.setTimeout(60_000);
  const testId = `partner-detail-round-trip-${Date.now()}`;
  const projectDir = await createProject(testId);
  const space = await launchSpace(testId);
  const provider = await useContractProvider(space);

  try {
    const { page } = space;
    await space.seedProject(projectDir);
    await page.setViewportSize({ width: 1440, height: 760 });
    await page.evaluate(() => {
      window.localStorage.setItem('kodax-space.currentSurface', 'code');
    });
    await page.reload();
    await page.waitForLoadState('domcontentloaded');

    await page.getByLabel('Show right sidebar').click();
    const coderDock = page.locator('[data-dock-kind="task-dock"]');
    await expect(coderDock).toBeVisible();
    await dragRightSidebarBy(page, -36);
    await expect
      .poll(() => page.evaluate(() => window.localStorage.getItem('kodax-space.rightSidebarWidth')))
      .not.toBeNull();
    const coderPersistedWidth = await page.evaluate(() =>
      window.localStorage.getItem('kodax-space.rightSidebarWidth'),
    );
    expect(coderPersistedWidth).not.toBeNull();
    await expect(coderDock).toHaveCSS('width', `${coderPersistedWidth}px`);
    const coderWidthBefore = (await coderDock.boundingBox())?.width ?? 0;
    expect(coderWidthBefore).toBeGreaterThan(0);

    await switchToPartner(page);
    await sendPrompt(page, 'partner detail round trip prompt');
    await page.getByTestId('partner-detail-toggle').click();
    const partnerDock = page.locator('[data-dock-kind="partner-detail-dock"]');
    await expect(partnerDock).toBeVisible();
    await page.getByTestId('partner-detail-open-files').click();
    await expect(partnerDock.getByTestId('files-panel')).toBeVisible();
    await expect(partnerDock.locator('webview')).toHaveCount(0);
    await expect(
      partnerDock.getByTestId('partner-detail-tabs').getByRole('tab', { name: 'Files' }),
    ).toBeVisible();

    await dragRightSidebarBy(page, -48);

    await expect
      .poll(() => page.evaluate(() => window.localStorage.getItem('kodax-space.rightSidebarWidth')))
      .toBe(coderPersistedWidth);

    // Navigation is narrowed beside the panel; Coder is still one click away.
    await page.getByTestId('partner-to-coder').click();
    await expect(page.getByTestId('coder-workspace')).toBeVisible();
    await expect(partnerDock).toHaveCount(1);
    await expect(partnerDock).toBeHidden();
    await expect(
      partnerDock
        .getByTestId('partner-detail-tabs')
        .getByRole('tab', { name: 'Files', includeHidden: true }),
    ).toHaveCount(1);
    await expect(coderDock).toBeVisible();
    await expect
      .poll(async () => (await coderDock.boundingBox())?.width ?? 0)
      .toBeCloseTo(coderWidthBefore, 0);

    await switchToPartner(page);
    await expect(partnerDock).toBeVisible();
    await expect(
      partnerDock.getByTestId('partner-detail-tabs').getByRole('tab', { name: 'Files' }),
    ).toBeVisible();
  } finally {
    await provider.close();
    await space.close();
    await fs.rm(projectDir, { recursive: true, force: true }).catch(() => {});
  }
});

test('Partner menu and delete dialog stay above layout and inside the viewport', async () => {
  const testId = `partner-overlays-${Date.now()}`;
  const projectDir = await createProject(testId);
  const space = await launchSpace(testId);
  const provider = await useContractProvider(space);

  try {
    const { page } = space;
    await space.seedProject(projectDir);
    await switchToPartner(page);
    await page.setViewportSize({ width: 980, height: 680 });

    const prompt = 'partner overlay visual audit prompt';
    await sendPrompt(page, prompt);

    const row = page.getByTestId('sidebar-session-row').filter({ hasText: prompt }).first();
    await expect(row).toBeVisible();
    // F149: archive first — the session context menu offers Delete only for archived rows.
    await row.click({ button: 'right' });
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    const archiveMenuItem = page.getByRole('menuitem', { name: /^Archive\b/ });
    await expect(archiveMenuItem).toBeVisible();
    await expectSelectorInViewport(page, '[role="menu"]', 'session context menu');
    await saveScreenshot(page, '06-session-menu');

    try {
      // A late session-list refresh can legitimately remount the row after the
      // screenshot. Use a short click deadline, then reopen the menu instead of
      // waiting 30 seconds on a locator that has already disappeared.
      await archiveMenuItem.click({ timeout: 3_000 });
    } catch {
      await row.click({ button: 'right' });
      const reopenedArchiveMenuItem = page.getByRole('menuitem', { name: /^Archive\b/ });
      await expect(reopenedArchiveMenuItem).toBeVisible();
      await reopenedArchiveMenuItem.click();
    }
    // F152: archived tasks leave the sidebar for Settings › Archived, reached from the footer.
    await page.getByTestId('archived-entry').click();
    const archivedPage = page.getByTestId('archived-settings');
    const archivedRow = archivedPage.locator('li').filter({ hasText: prompt }).first();
    await expect(archivedRow).toBeVisible();
    await archivedRow.getByRole('button', { name: /^Delete task/ }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expectSelectorInViewport(page, '[role="dialog"]', 'delete dialog');
    await saveScreenshot(page, '07-delete-dialog');
    // Cancel the dialog, then leave Settings: each Escape closes one layer.
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(archivedPage).toBeHidden();
    await expectUsablePartnerLayout(page);
  } finally {
    await provider.close();
    await space.close();
    await fs.rm(projectDir, { recursive: true, force: true }).catch(() => {});
  }
});

test('the editors and the templates are only loaded and drawn once they are looked at', async () => {
  const testId = `partner-parts-${Date.now()}`;
  const projectDir = await createProject(testId);
  const space = await launchSpace(testId);
  const { page } = space;
  /** The files of the window that have been read so far. */
  const read: string[] = [];
  page.on('request', (request) => read.push(request.url()));
  const isLoaded = (part: string): boolean => read.some((url) => url.includes(`/${part}-`));
  const editors = ['SlidesView', 'DocsView', 'SheetsView', 'BoardsView'];
  try {
    await space.seedProject(projectDir);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.reload();
    await expect(page.getByTestId('composer-input')).toBeVisible({ timeout: 10_000 });
    // Shows that a file is counted once it is there.
    expect(isLoaded('index')).toBe(true);
    for (const part of [...editors, 'PartnerOrbit', 'PartnerTemplatesPage'])
      expect(isLoaded(part), part).toBe(false);

    await switchToPartner(page);
    await expect(page.locator('.partner-work').first()).toBeVisible();
    expect(isLoaded('PartnerOrbit')).toBe(true);
    expect(isLoaded('PartnerTemplatesPage')).toBe(false);

    await page.getByRole('button', { name: /^(?:Templates|模版)$/ }).click();
    const first = page.getByTestId('slide-template').first();
    await expect(first.locator('[aria-hidden] span span').first()).toBeVisible();
    const last = page.getByTestId('board-template').last();
    await expect(last).toBeAttached();
    await expect(last.locator('.board-thumb')).toHaveCount(0);
    const before = await last.boundingBox();
    await last.scrollIntoViewIfNeeded();
    await expect(last.locator('.board-thumb')).toBeVisible();
    // The room for it was there all along, so nothing moves when it comes.
    expect((await last.boundingBox())!.height).toBeCloseTo(before!.height, 0);
    for (const part of editors) expect(isLoaded(part), part).toBe(false);
  } finally {
    await space.close();
    await fs.rm(projectDir, { recursive: true, force: true });
  }
});
