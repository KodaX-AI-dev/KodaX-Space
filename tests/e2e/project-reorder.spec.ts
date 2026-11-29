// F040 v0.1.9 Step 7 — project drag-sort persistence e2e.
//
// 不在 Electron 里模拟拖动,只测持久化通路:项目顺序存 projects.json (dev 与打包版共享),
// 旧版本留在 localStorage 的顺序启动时迁移过去。
// 拖排交互 (指针拖动 + 落点预览) 由 renderer/src/shell/projectDragSort.browser.test.ts
// 和 sortPreview.test.ts 覆盖。

import { test, expect } from '@playwright/test';
import { launchSpace } from './fixtures.js';

const TEST_ID = `project-reorder-${Date.now()}`;

test('a legacy localStorage project order moves into projects.json', async () => {
  const space = await launchSpace(`${TEST_ID}-order`);
  try {
    const { page } = space;
    await page.waitForTimeout(2000);
    const listOrder = (): Promise<string[] | null> =>
      page.evaluate(async () => {
        const result = await window.kodaxSpace!.invoke('project.list', undefined);
        return result.ok ? result.data.order : null;
      });
    // main 补齐并清理旧顺序：已知项目按旧顺序排，不存在的路径被丢掉。
    const known = [...((await listOrder()) ?? [])].reverse();
    const seeded = [...known, '/proj/missing'];
    await page.evaluate((order) => {
      window.localStorage.setItem('kodax-space.projectOrder', JSON.stringify(order));
    }, seeded);

    await page.reload();
    await page.waitForLoadState('domcontentloaded');
    await expect
      .poll(() => page.evaluate(() => window.localStorage.getItem('kodax-space.projectOrder')))
      .toBeNull();
    expect(await listOrder()).toEqual(known);
  } finally {
    await space.close();
  }
});

test('projectOrder corrupt LS value is rejected gracefully (no white screen)', async () => {
  // 防回归: 之前用 useState 时坏 LS 值不会让 sidebar 崩;现在 readPersistedProjectOrder
  // 必须容错(非 JSON / 非数组 / 元素非 string / 超 256 项)。
  const space = await launchSpace(`${TEST_ID}-corrupt`);
  try {
    const { page } = space;

    await page.waitForTimeout(2000);
    await page.evaluate(() => {
      window.localStorage.setItem('kodax-space.projectOrder', 'not valid json {{{');
    });
    await page.reload();
    await page.waitForLoadState('domcontentloaded');
    await page.waitForTimeout(2000);

    // 没崩 — root 仍然有内容
    const rootPainted = await page.evaluate(() => {
      const root = document.getElementById('root');
      return root !== null && root.childNodes.length > 0;
    });
    expect(rootPainted).toBe(true);
  } finally {
    await space.close();
  }
});
