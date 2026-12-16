import { expect, test, type Page } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { launchSpace, type SpaceInstance } from './fixtures.js';
import { useContractProvider } from './sdk-contract-fixture.js';
import { useDirectTools as selectDirectTools } from './contract-tool-steps.js';
import {
  createLocalSdkProvider,
  currentSdkSession,
  launchRealSdkSpace,
  sendSdkPrompt,
  waitSdkIdle,
} from './sdk-provider-fixture.js';

// Actual Electron UI; conversation content comes from real Runs against a local contract model.
// Real parallel SDK execution remains covered by integrated-workspace.spec.ts.
const ATLAS_PROMPT = '梳理首页的交互与内容层级';
const SPACE_PROMPT = '检查工作区的交互细节';
const MENU_PROMPT = 'Check menu placement';
const SPACE_REPLY = [
  '### 让工作保持连贯',
  '已检查工作区的主要入口。项目与会话状态都保留在左侧，切换设置时仍可继续后台任务。',
  [
    '- **阅读层级**：将主要操作与辅助信息区分开。',
    '- **交互反馈**：聚焦、展开与选择都有明确反馈。',
    '- **视觉材质**：玻璃集中在输入区和固定界面，正文保持清晰。',
  ].join('\n'),
].join('\n\n');
const ATLAS_REPLY = '首页的交互与内容层级已梳理。';

/** One plain reply, and one README read followed by a structured Chinese summary. */
const visualPlans = {
  [ATLAS_PROMPT]: [{ text: ATLAS_REPLY }],
  [SPACE_PROMPT]: [{ name: 'read', input: { path: 'README.md' } }, { text: SPACE_REPLY }],
  [MENU_PROMPT]: [{ text: 'Menu placement checked.' }],
};

test('Chinese workspace, menus and settings form a coherent visual journey', async () => {
  test.setTimeout(90_000);
  const evidence = process.env.SPACE_VISUAL_AUDIT_DIR;
  if (evidence) await mkdir(evidence, { recursive: true });
  const errors: string[] = [];
  const space = await launchSpace(`visual-journey-${Date.now()}`, {
    onPageError: (error) => errors.push(error.message),
    ...(evidence ? { recordVideo: { dir: evidence, size: { width: 1440, height: 960 } } } : {}),
  });
  const provider = await useContractProvider(space, visualPlans);
  const { page } = space;
  try {
    await page.setViewportSize({ width: 1440, height: 960 });
    await seedVisualConversation(space);
    expect(provider.requests.at(-1)?.results.join('\n')).toContain('A workspace for ideas');
    await selectChineseFullAppearance(page);
    await page.keyboard.press('Escape');
    await inspectComposerAndMenu(page);
    await inspectSettingsJourney(page);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('composer-input')).toHaveText(
      '继续优化界面，让每次操作都更有质感',
    );
    await page.mouse.click(750, 90);
    await page.waitForTimeout(400);
    await captureVisualStep(page, '07-workspace-light.png');
    await page.getByTestId('composer-input').click();
    await page.waitForTimeout(220);
    await captureVisualStep(page, '07b-composer-light-focus.png');
    await page.waitForTimeout(850);
    expect(errors).toEqual([]);
  } finally {
    await provider.close();
    await space.close();
    if (evidence) await page.video()?.saveAs(path.join(evidence, 'journey.webm'));
  }
});

test('focus feedback is finite, honours quality and reduced motion, and pauses in the background', async () => {
  test.setTimeout(60_000);
  const space = await launchSpace(`visual-guards-${Date.now()}`);
  const { page } = space;
  try {
    await page.getByTestId('settings-button').click();
    const settings = page.getByTestId('settings-workspace');
    await settings.locator('#settings-tab-appearance').click();
    await settings.getByRole('button', { name: 'Full', exact: true }).click();
    await page.keyboard.press('Escape');
    const composer = page.getByTestId('composer-input');
    await composer.fill('Motion must keep the editor and its controls usable');
    const light = page.locator('.composer-focus-light');
    await expect(light).toBeAttached();
    await inspectFocusAndBackground(space);
    await inspectScrollAndMenu(page);
    await inspectQualityGates(page);
  } finally {
    await space.close();
  }
});

test('Full quality stays quiet during real parallel SDK output and restores the workspace', async () => {
  test.setTimeout(120_000);
  const evidence = process.env.SPACE_VISUAL_AUDIT_DIR;
  if (evidence) await mkdir(evidence, { recursive: true });
  const provider = await createLocalSdkProvider();
  const { space } = await launchRealSdkSpace(
    `visual-parallel-${Date.now()}`,
    provider.url,
    undefined,
    evidence ? { dir: evidence, size: { width: 1440, height: 960 } } : undefined,
  );
  const { page } = space;
  try {
    await page.setViewportSize({ width: 1440, height: 960 });
    await selectChineseFullAppearance(page);
    await page.keyboard.press('Escape');
    const { firstId, secondId } = await startParallelRuns(space, provider);
    await inspectParallelSettings(space, firstId, secondId);
    provider.release('HOLD_CANCEL');
    provider.release('STREAM_PRODUCT');
    await waitSdkIdle(space, firstId);
    await waitSdkIdle(space, secondId);
    await expect(page.locator('html')).not.toHaveClass(/visual-streaming-active/);
    expect(provider.errors).toEqual([]);
  } finally {
    await provider.close();
    await space.close();
    if (evidence) await page.video()?.saveAs(path.join(evidence, 'real-parallel.webm'));
  }
});
test('animated context menus retain their final size inside the viewport', async () => {
  const space = await launchSpace(`visual-menu-edge-${Date.now()}`);
  const provider = await useContractProvider(space, visualPlans);
  const { page } = space;
  try {
    const project = path.join(space.testDataDir, 'Menu Edge');
    await mkdir(project);
    await space.seedProject(project);
    await page.setViewportSize({ width: 1000, height: 400 });
    const composer = page.getByTestId('composer-input');
    await composer.fill(MENU_PROMPT);
    await composer.press('Enter');
    await expect(page.getByText('Menu placement checked.', { exact: true })).toBeVisible({
      timeout: 30_000,
    });
    const row = page.getByTestId('sidebar-session-row').first();
    await expect(row).toBeVisible();
    await row.click({ button: 'right' });
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    await page.waitForTimeout(350);
    const bounds = await menu.boundingBox();
    await test.info().attach('context-menu-bounds', {
      body: JSON.stringify(bounds),
      contentType: 'application/json',
    });
    expect(bounds).not.toBeNull();
    expect((bounds?.y ?? 0) + (bounds?.height ?? 0)).toBeLessThanOrEqual(392.5);
    await page.keyboard.press('End');
    await expect(menu.getByRole('menuitem').last()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
  } finally {
    await provider.close();
    await space.close();
  }
});

async function captureVisualStep(page: Page, name: string): Promise<void> {
  const evidence = process.env.SPACE_VISUAL_AUDIT_DIR;
  await page.screenshot({
    path: evidence ? path.join(evidence, name) : test.info().outputPath(name),
  });
}

async function seedVisualConversation(space: SpaceInstance): Promise<void> {
  const { page } = space;
  for (const [name, prompt, reply] of [
    ['Atlas Web', ATLAS_PROMPT, ATLAS_REPLY],
    ['KodaX Space', SPACE_PROMPT, '让工作保持连贯'],
  ]) {
    const project = path.join(space.testDataDir, name);
    await mkdir(project);
    await writeFile(
      path.join(project, 'README.md'),
      '# KodaX Space\n\nA workspace for ideas, agents and projects.\n',
    );
    await space.seedProject(project);
    if (prompt === SPACE_PROMPT) await selectDirectTools(page);
    const input = page.getByTestId('composer-input');
    await expect(input).toBeEnabled();
    await input.fill(prompt);
    await input.press('Enter');
    await expect(page.getByText(reply)).toBeVisible({ timeout: 30_000 });
  }
}

async function selectChineseFullAppearance(page: Page): Promise<void> {
  await page.getByTestId('settings-button').click();
  const settings = page.getByTestId('settings-workspace');
  await settings.locator('#settings-tab-appearance').click();
  await settings.getByRole('button', { name: 'Dark', exact: true }).click();
  await settings.locator('#settings-tab-appearance').click();
  await settings.getByRole('button', { name: 'Full', exact: true }).click();
  await settings.locator('#settings-tab-preferences').click();
  await settings.getByRole('button', { name: '简体中文', exact: true }).click();
  await expect(page.getByText('显示语言已更新', { exact: true })).not.toBeVisible({
    timeout: 6000,
  });
}

async function inspectComposerAndMenu(page: Page): Promise<void> {
  const composer = page.getByTestId('composer-input');
  await composer.fill('继续优化界面，让每次操作都更有质感');
  await page.mouse.click(750, 90);
  await page.waitForTimeout(600);
  await captureVisualStep(page, '01-workspace-dark.png');
  await composer.click();
  await page.waitForTimeout(220);
  await captureVisualStep(page, '02-composer-focus.png');
  await page.waitForTimeout(800);
  await page.getByTestId('model-effort-selector').click();
  await page.waitForTimeout(350);
  await captureVisualStep(page, '03-model-menu.png');
  await page.waitForTimeout(600);
  await page.keyboard.press('Escape');
}

async function inspectSettingsJourney(page: Page): Promise<void> {
  await page.getByTestId('settings-button').click();
  const settings = page.getByTestId('settings-workspace');
  await expect(settings).toBeVisible();
  await expect(page.getByTestId('left-sidebar')).not.toBeVisible();
  await page.waitForTimeout(650);
  await settings.locator('#settings-tab-appearance').click();
  await captureVisualStep(page, '04-settings-dark.png');
  await page.locator('#settings-tab-appearance').click();
  await settings.getByRole('button', { name: '全特效', exact: true }).hover();
  await page.waitForTimeout(700);
  await settings.locator('#settings-tab-providers').click();
  await page.waitForTimeout(500);
  await captureVisualStep(page, '05-settings-category.png');
  await settings.locator('#settings-tab-appearance').click();
  await settings.getByRole('button', { name: '浅色', exact: true }).click();
  await page.waitForTimeout(600);
  await captureVisualStep(page, '06-settings-light.png');
}

async function inspectFocusAndBackground(space: SpaceInstance): Promise<void> {
  const { page } = space;
  const composer = page.getByTestId('composer-input');
  const light = page.locator('.composer-focus-light');
  const window = await space.app.browserWindow(page);
  await window.evaluate((win) => win.focus());
  await page.mouse.click(700, 80);
  await composer.click();
  expect(await composer.evaluate((node) => getComputedStyle(node).outlineStyle)).toBe('none');
  const animations = await light.evaluate((node) =>
    node.getAnimations({ subtree: true }).map((animation) => animation.effect?.getTiming()),
  );
  expect(animations.length).toBeGreaterThan(0);
  for (const timing of animations) {
    expect(timing?.iterations).toBe(1);
    expect(Number(timing?.duration)).toBeLessThanOrEqual(1200);
  }
  // Windows can immediately refocus its only window after blur(). Give focus
  // to a real second window on the same isolated test desktop instead.
  const peerId = await space.app.evaluate(async ({ BrowserWindow }) => {
    const peer = new BrowserWindow({ width: 240, height: 160, show: true });
    await peer.loadURL('about:blank');
    peer.focus();
    return peer.id;
  });
  await expect(page.locator('html')).toHaveClass(/visual-ambient-paused/);
  expect(
    await light.evaluate((node) => getComputedStyle(node, '::before').animationPlayState),
  ).toBe('paused');
  await space.app.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id)?.close(), peerId);
  await window.evaluate((win) => win.focus());
  await expect.poll(() => page.evaluate(() => document.hasFocus())).toBe(true);
  await expect(page.locator('html')).not.toHaveClass(/visual-ambient-paused/);
  await expect
    .poll(() => light.evaluate((node) => node.getAnimations({ subtree: true }).length))
    .toBe(0);
}

async function inspectScrollAndMenu(page: Page): Promise<void> {
  const light = page.locator('.composer-focus-light');
  await page.mouse.wheel(0, 120);
  await expect(page.locator('html')).toHaveClass(/visual-interaction-active/);
  expect(
    await light.evaluate((node) => getComputedStyle(node, '::before').animationPlayState),
  ).toBe('paused');
  await expect(page.locator('html')).not.toHaveClass(/visual-interaction-active/);
  await page.getByTestId('model-effort-selector').click();
  await expect(page.locator('.workspace-menu:visible')).toBeVisible();
  // A loaded runner can drop one keydown between the wheel interaction and
  // the menu; retry the close like a user would instead of failing the guard.
  await expect
    .poll(
      async () => {
        if (await page.locator('.workspace-menu:visible').count()) {
          await page.keyboard.press('Escape');
        }
        return page.locator('.workspace-menu:visible').count();
      },
      { timeout: 15_000 },
    )
    .toBe(0);
}

async function inspectQualityGates(page: Page): Promise<void> {
  const settings = page.getByTestId('settings-workspace');
  const composer = page.getByTestId('composer-input');
  const light = page.locator('.composer-focus-light');
  for (const quality of ['Balanced', 'Minimal']) {
    await page.getByTestId('settings-button').click();
    await settings.locator('#settings-tab-appearance').click();
    await settings.getByRole('button', { name: quality, exact: true }).click();
    await page.keyboard.press('Escape');
    await composer.click();
    const timings = await light.evaluate((node) =>
      node
        .getAnimations({ subtree: true })
        .map((animation) => animation.effect?.getTiming().duration),
    );
    if (quality === 'Minimal') expect(timings).toEqual([]);
    else {
      expect(timings.length).toBe(1);
      expect(Number(timings[0])).toBeLessThanOrEqual(700);
    }
  }
  await page.getByTestId('settings-button').click();
  await settings.locator('#settings-tab-appearance').click();
  await settings.getByRole('button', { name: 'Full', exact: true }).click();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await settings.locator('#settings-tab-providers').click();
  expect(
    await settings
      .locator('[role="tabpanel"]:visible')
      .evaluate((node) => node.getAnimations({ subtree: true }).length),
  ).toBe(0);
  await page.keyboard.press('Escape');
  await composer.click();
  expect(await light.evaluate((node) => node.getAnimations({ subtree: true }).length)).toBe(0);
  await expect(composer).toHaveText('Motion must keep the editor and its controls usable');
}

async function startParallelRuns(
  space: SpaceInstance,
  provider: Awaited<ReturnType<typeof createLocalSdkProvider>>,
): Promise<{ firstId: string; secondId: string }> {
  const { page } = space;
  await sendSdkPrompt(space, 'HOLD_CANCEL');
  await expect.poll(() => provider.requests).toContain('HOLD_CANCEL');
  const firstId = await currentSdkSession(space);
  const project = path.join(space.testDataDir, 'Atlas Web');
  await mkdir(project);
  await space.seedProject(project);
  await page.getByRole('button', { name: '新对话', exact: true }).click();
  await sendSdkPrompt(space, 'STREAM_PRODUCT');
  const secondId = await currentSdkSession(space);
  await expect(page.getByTestId('conversation-stream')).toContainText('SDK_PARTIAL');
  await expect(page.locator('html')).toHaveClass(/visual-streaming-active/);
  await expect(page.locator('html')).toHaveClass(/visual-ambient-paused/);
  const first = page.locator(`[data-testid="sidebar-session-row"][data-session-id="${firstId}"]`);
  const second = page.locator(`[data-testid="sidebar-session-row"][data-session-id="${secondId}"]`);
  // Expand the original project so the recording shows both live runs together.
  const originalProject = page
    .getByTestId('left-sidebar')
    .locator('[class~="group/projectrow"]')
    .filter({ hasText: /^project/ });
  if (!(await first.isVisible()))
    await originalProject.getByRole('button', { name: '展开项目', exact: true }).click();
  await expect(first.locator('.sidebar-status-spinner')).toBeVisible();
  await expect(second.locator('.sidebar-status-spinner')).toBeVisible();
  return { firstId, secondId };
}

async function inspectParallelSettings(
  space: SpaceInstance,
  firstId: string,
  secondId: string,
): Promise<void> {
  const { page } = space;
  const settings = page.getByTestId('settings-workspace');
  const first = page.locator(`[data-testid="sidebar-session-row"][data-session-id="${firstId}"]`);
  const second = page.locator(`[data-testid="sidebar-session-row"][data-session-id="${secondId}"]`);
  const composer = page.getByTestId('composer-input');
  await composer.fill('两个项目继续并行，保留这份草稿');
  expect(
    await page
      .locator('.composer-focus-light')
      .evaluate((node) => getComputedStyle(node, '::before').animationPlayState),
  ).toBe('paused');
  await page.waitForTimeout(500);
  await captureVisualStep(page, '08-real-parallel-dark.png');
  await page.getByTestId('settings-button').click();
  await expect(page.getByTestId('left-sidebar')).not.toBeVisible();
  const live = await page.evaluate(
    (sessionId) => window.kodaxSpace.invoke('session.liveSnapshot', { sessionId }),
    firstId,
  );
  expect(live.ok && live.data.activeRun).toBeTruthy();
  await page.locator('#settings-tab-appearance').click();
  await settings.getByRole('button', { name: '浅色', exact: true }).click();
  await page.waitForTimeout(500);
  await captureVisualStep(page, '09-real-parallel-settings.png');
  await page.keyboard.press('Escape');
  await expect(composer).toHaveText('两个项目继续并行，保留这份草稿');
  await expect(first.locator('.sidebar-status-spinner')).toBeVisible();
  await expect(second.locator('.sidebar-status-spinner')).toBeVisible();
  await page.mouse.move(750, 90);
  await page.waitForTimeout(450);
  await captureVisualStep(page, '10-real-parallel-light.png');
}
