// Slash command dispatch — Path D Phase 1
//
// 验 /clear 路径：发 prompt → 看见 user+reply → /clear → 与 KodaX CLI 一样开启新对话，
// 当前对话流为空，被清掉的对话仍留在 Recents（会话列表）里。
//
// 不测 /help 因为它仅 echo "/help"，没有可观察的显著状态变化；用 /clear 的
// "消息消失"作可视化断言更稳。

import { test, expect } from '@playwright/test';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import { launchSpace } from './fixtures.js';
import { useContractProvider } from './sdk-contract-fixture.js';

test('S5: /clear starts a new conversation and keeps the cleared one in Recents', async () => {
  const testId = `s5-${Date.now()}`;
  const projectDir = path.join(os.tmpdir(), `kodax-test-${testId}-project`);
  await fs.mkdir(projectDir, { recursive: true });

  const space = await launchSpace(testId);
  const provider = await useContractProvider(space);
  try {
    await space.seedProject(projectDir);

    const textarea = space.page.getByTestId('composer-input');
    await expect(textarea).toBeEnabled({ timeout: 10_000 });

    // 范围限定到对话流容器（避免匹到 breadcrumb / Recents 里同名的 session title）
    const stream = space.page.getByTestId('conversation-stream');

    // 1) 发个 prompt 让对话流非空
    const prompt = 'hello before clear';
    await textarea.fill(prompt);
    await textarea.press('Enter');
    await expect(stream.getByText(prompt).first()).toBeVisible({ timeout: 10_000 });
    const reply = `CONTRACT_DONE:${prompt}`;
    await expect(stream.getByText(reply).first()).toBeVisible({ timeout: 30_000 });

    // 2) /clear —— SlashCommandPopover 在 fill('/...') 后异步打开 (要拉 commands)，
    // 用 textarea.press('Enter') 会撞 popover-still-loading 的空窗。直接点 Send 按钮
    // 走 handleSend 路径，跳过 popover：BottomBar 见到 /clear 自己路由到 slash.exec。
    await textarea.fill('/clear');
    await space.page.getByLabel('Send message').click();

    // 3) 切到新的空对话：之前的对话流内容消失
    await expect(stream.getByText(prompt).first()).not.toBeVisible({ timeout: 5_000 });
    await expect(stream.getByText(reply).first()).not.toBeVisible({ timeout: 5_000 });
    await expect(textarea).toHaveText('');

    // 4) 被清掉的对话仍在会话列表里，且不再是当前会话
    const recents = space.page.getByTestId('left-sidebar');
    const clearedRow = recents.getByText(prompt, { exact: true });
    await expect(clearedRow).toBeVisible({ timeout: 10_000 });
    await clearedRow.click();
    await expect(stream.getByText(reply).first()).toBeVisible({ timeout: 10_000 });
  } finally {
    await provider.close();
    await space.close();
    await fs.rm(projectDir, { recursive: true, force: true }).catch(() => {});
  }
});
