import { expect, test, type Page } from '@playwright/test';
import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { launchSpace, type SpaceInstance } from './fixtures.js';
import { useContractProvider } from './sdk-contract-fixture.js';
import { currentSdkSession, waitSdkIdle } from './sdk-provider-fixture.js';

const PLAN_PROMPT = '检查多项目工作区的阅读体验';
const PLAN_REPLY = '### 多项目工作区检查\n\n项目列表应当清晰、紧凑，任务详情也需要同样的阅读尺度。';

/** A real Run that writes a four-step Chinese plan (one done, one active) and a short reply. */
const densityPlans = {
  [PLAN_PROMPT]: [
    { name: 'todo_create', input: { subject: '检查侧栏字体和留白比例', status: 'in_progress' } },
    { name: 'todo_update', input: { id: 'todo_1', status: 'completed' } },
    {
      name: 'todo_create',
      input: { subject: '验证项目切换后草稿与运行状态', status: 'in_progress' },
    },
    { name: 'todo_create', input: { subject: '检查较长任务说明的换行，保证完整内容可以阅读' } },
    { name: 'todo_create', input: { subject: '复核深色、浅色主题与窄窗口布局' } },
    { text: PLAN_REPLY },
  ],
};

// Real persisted project/session navigation and a real contract-model Run for the plan.
// Screenshots and computed text-node metrics complement, rather than replace, visual review.
test('dense Chinese project navigation and task details remain usable together', async () => {
  test.setTimeout(120_000);
  const space = await launchSpace(`sidebar-density-${Date.now()}`);
  // Registered first: the seeded Sessions are created on this default provider.
  const provider = await useContractProvider(space, densityPlans);
  try {
    const { page } = space;
    await page.setViewportSize({ width: 1920, height: 1032 });
    const primaryRoot = await seedDenseProjects(space);
    await selectAppearance(page, 'Dark');
    // Newest-first project ordering makes the globally first row belong to the newest
    // project; pick a session of the seeded git project so the Changes section has content.
    const primarySessionRow = sessionRowInProject(page, primaryRoot).first();
    const sessionId = await primarySessionRow.getAttribute('data-session-id');
    if (!sessionId) throw new Error('Missing selected session');
    await primarySessionRow.click();
    await runPlan(space);
    await page.getByLabel('显示右侧侧边栏', { exact: true }).click();
    await expect(page.locator('[data-task-dock-section="plan"]')).toContainText('验证项目切换');
    const composer = page.getByTestId('composer-input');
    await composer.fill('保留草稿，继续检查多个项目和任务详情的阅读体验');
    await captureDensity(page, '01-dense-dark');
    await selectAppearance(page, '浅色');
    await expect(composer).toHaveText('保留草稿，继续检查多个项目和任务详情的阅读体验');
    await captureDensity(page, '02-dense-light');
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(page.getByTestId('right-sidebar')).toBeVisible();
    await captureDensity(page, '03-dense-1280');
    await showAgentAndChanges(space);
    await captureDensity(page, '04-agents-changes-1280');
    await page
      .getByTestId('right-sidebar')
      .getByText('workspace-navigation.tsx', {
        exact: true,
      })
      .scrollIntoViewIfNeeded();
    await captureDensity(page, '05-changes-1280');
  } finally {
    await provider.close();
    await space.close();
  }
});

/** The Run's Root Agent card and the project's untracked file, side by side in the Task Dock. */
async function showAgentAndChanges(space: SpaceInstance): Promise<void> {
  // A settled Run's Agents section starts folded; open it as a user would.
  const agents = space.page.locator('[data-task-dock-section="agents"]');
  const toggle = agents.getByTestId('task-dock-section-toggle');
  if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
  await expect(space.page.getByTestId('task-dock-agent-card').first()).toBeVisible();
  await expect(
    space.page.getByTestId('right-sidebar').getByText('workspace-navigation.tsx', {
      exact: true,
    }),
  ).toBeVisible({ timeout: 15_000 });
}

/** Session rows of one project block; the project row carries its full path in `title`. */
function sessionRowInProject(page: Page, projectRoot: string) {
  return page
    .getByTitle(projectRoot, { exact: true })
    .locator('..')
    .getByTestId('sidebar-session-row');
}

async function seedDenseProjects(space: SpaceInstance): Promise<string> {
  const roots = ['KodaX', 'RSIHarness', 'KodaX Space'].map((name) =>
    path.join(space.testDataDir, name),
  );
  for (const root of roots) await mkdir(root);
  await promisify(execFile)('git', ['-c', 'init.defaultBranch=main', 'init', '--quiet'], {
    cwd: roots[0],
  });
  await writeFile(path.join(roots[0], 'workspace-navigation.tsx'), '// Visual review fixture\n');
  await space.page.evaluate(async (projects) => {
    const providers = await window.kodaxSpace.invoke('provider.list', undefined);
    if (!providers.ok) throw new Error(providers.error.message);
    const provider = providers.data.defaultProviderId;
    if (!provider) throw new Error('Missing default provider');
    const titles = [
      '验证多项目并行工作',
      '检查工作区视觉与交互',
      '完善设置页面的阅读层级',
      '分析上下文与运行结果',
      'Review 项目代码与测试',
      '整理组件和动态效果',
    ];
    for (const root of projects) {
      const added = await window.kodaxSpace.invoke('project.recent.add', { path: root });
      if (!added.ok) throw new Error(added.error.message);
      for (const title of titles) {
        const created = await window.kodaxSpace.invoke('session.create', {
          projectRoot: root,
          provider,
          surface: 'code',
        });
        if (!created.ok) throw new Error(created.error.message);
        const named = await window.kodaxSpace.invoke('session.setTitle', {
          sessionId: created.data.sessionId,
          title,
        });
        if (!named.ok) throw new Error(named.error.message);
      }
    }
    localStorage.setItem(
      'kodax-space.expandedProjects',
      JSON.stringify(Object.fromEntries(projects.map((root) => [root, true]))),
    );
    localStorage.setItem('kodax-space.smartPopoutEnabled', '0');
    localStorage.setItem('kodax-space.rightSidebarWidth', '320');
  }, roots);
  await space.seedProject(roots[0]);
  await expect(space.page.getByTestId('sidebar-session-row')).toHaveCount(15);
  return roots[0];
}

async function selectAppearance(page: Page, theme: string): Promise<void> {
  await page.getByTestId('settings-button').click();
  const settings = page.getByTestId('settings-workspace');
  await settings.locator('#settings-tab-appearance').click();
  await settings.getByRole('button', { name: theme, exact: true }).click();
  await settings.locator('#settings-tab-preferences').click();
  if (await settings.getByRole('button', { name: '简体中文', exact: true }).count()) {
    await settings.getByRole('button', { name: '简体中文', exact: true }).click();
  }
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
}

async function runPlan(space: SpaceInstance): Promise<void> {
  const composer = space.page.getByTestId('composer-input');
  await expect(composer).toBeEnabled({ timeout: 10_000 });
  await composer.fill(PLAN_PROMPT);
  await composer.press('Enter');
  await expect(space.page.getByText('多项目工作区检查')).toBeVisible({ timeout: 30_000 });
  await waitSdkIdle(space, await currentSdkSession(space));
}

async function captureDensity(page: Page, name: string): Promise<void> {
  await page.mouse.click(800, 90);
  await page.waitForTimeout(500);
  const metrics = await page.evaluate(() => {
    const selectors = {
      project: '.group\\/projectrow > button.flex-1',
      session: '[data-testid="sidebar-session-row"] > span:first-child',
      inactiveSession:
        '[data-testid="sidebar-session-row"]:not([aria-current="page"]) > span:first-child',
      metadata: '.sidebar-session-meta',
      section: '[data-testid="task-dock-section-header"] button > span',
      task: '[data-task-dock-section="plan"] li > span:last-child',
    };
    return Object.fromEntries(
      Object.entries(selectors).map(([key, selector]) => {
        const node = document.querySelector<HTMLElement>(selector);
        if (!node) throw new Error(`Missing typography sample: ${key}`);
        const style = getComputedStyle(node);
        return [
          key,
          {
            fontSize: style.fontSize,
            fontFamily: style.fontFamily,
            fontWeight: style.fontWeight,
            color: style.color,
            lineHeight: style.lineHeight,
            height: node.getBoundingClientRect().height,
            rowHeight: node.parentElement?.getBoundingClientRect().height,
          },
        ];
      }),
    );
  });
  const evidence = process.env.SPACE_VISUAL_AUDIT_DIR ?? test.info().outputDir;
  await mkdir(evidence, { recursive: true });
  await writeFile(path.join(evidence, `${name}.json`), JSON.stringify(metrics, null, 2));
  await writeFile(
    path.join(evidence, `${name}.fonts.json`),
    JSON.stringify(await sidebarFonts(page)),
  );
  await page.screenshot({ path: path.join(evidence, `${name}.png`) });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    page.viewportSize()?.width ?? 0,
  );
}

async function sidebarFonts(page: Page): Promise<unknown> {
  const client = await page.context().newCDPSession(page);
  try {
    await page.evaluate(() => {
      const sample = document.createElement('span');
      sample.id = 'system-ui-font-probe';
      sample.textContent = '查询当前版本号 KodaX';
      sample.style.cssText =
        'position:fixed;left:-10000px;font:14px ui-sans-serif,system-ui,sans-serif';
      document.body.append(sample);
    });
    await client.send('DOM.enable');
    await client.send('CSS.enable');
    const { root } = await client.send('DOM.getDocument');
    const fonts = [];
    for (const selector of [
      '.group\\/projectrow > button.flex-1',
      '[data-testid="sidebar-session-row"] > span:first-child',
      '#system-ui-font-probe',
    ]) {
      const { nodeId } = await client.send('DOM.querySelector', { nodeId: root.nodeId, selector });
      fonts.push({ selector, ...(await client.send('CSS.getPlatformFontsForNode', { nodeId })) });
    }
    return fonts;
  } finally {
    await page.locator('#system-ui-font-probe').evaluate((node) => node.remove());
    await client.detach();
  }
}
