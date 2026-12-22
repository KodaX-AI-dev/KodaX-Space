// /compact composer regression — Issue: 输入框残留 + spinner 不居中
//
// 背景（v0.1.45 回归，a583d082）：
//   1. handleSend 的 slash 分支改为 await execSlashOrSkill 之后才 setPrompt('')，
//      而 /compact 的 slash.exec 要等整段压缩完成才返回 → 压缩期间输入框一直残留
//      "/compact" 文本（真机实测近 4 分钟）。
//   2. ContextWindowIndicator 的压缩 spinner 依赖 Tailwind flex 居中，但
//      .context-liquid-gauge { display: block } 按源序覆盖了它 → 图标缩在左上角。
//
// 测试机制：SPACE_TEST_COMPACT_DELAY_MS 让 main 的 requestCompact 挂起指定毫秒，
// 提供确定性的"压缩进行中"窗口。spinner 用例走真实 Host 压缩：先有一轮对话，Host 调模型
// 生成摘要，期间手动压缩的量规 spinner 应持续显示。

import { test, expect } from '@playwright/test';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import { launchSpace } from './fixtures.js';
import { useContractProvider } from './sdk-contract-fixture.js';
import { currentSdkSession, waitSdkIdle } from './sdk-provider-fixture.js';
import { useDirectTools } from './contract-tool-steps.js';

const COMPACT_HOLD_MS = '6000';
const SEED_PROMPT = 'seed a conversation worth compacting';
const SEED_REPLY = 'Seed reply for compaction.';
const FOLLOW_UP_PROMPT = 'small follow-up after the large read';

test('S-compact-residue: /compact clears the composer immediately, not after compaction', async () => {
  test.setTimeout(90_000);
  const testId = `compact-residue-${Date.now()}`;
  const projectDir = path.join(os.tmpdir(), `kodax-test-${testId}-project`);
  await fs.mkdir(projectDir, { recursive: true });

  const space = await launchSpace(testId, {
    env: { SPACE_TEST_COMPACT_DELAY_MS: COMPACT_HOLD_MS },
  });
  const provider = await useContractProvider(space);
  try {
    await space.seedProject(projectDir);

    const textarea = space.page.getByTestId('composer-input');
    await expect(textarea).toBeEnabled({ timeout: 10_000 });

    // 点 Send 按钮走 handleSend，绕开 SlashCommandPopover 的异步加载窗口（同 S5）。
    await textarea.fill('/compact');
    await space.page.getByLabel('Send message').click();

    // 回归断言：提交即清空。修复前 slash.exec 挂起期间 textarea 一直保持 "/compact"。
    await expect(textarea).toHaveText('', { timeout: 2_000 });

    // 挂起的 slash.exec 最终仍要完成并把结果回显进消息流（防止"根本没发出去"的假绿）。
    const stream = space.page.getByTestId('conversation-stream');
    await expect(stream.getByText(/Compaction skipped|Compacted context/).first()).toBeVisible({
      timeout: 20_000,
    });
  } finally {
    await provider.close();
    await space.close();
    await fs.rm(projectDir, { recursive: true, force: true }).catch(() => {});
  }
});

test('S-compact-spinner: compacting spinner stays centered in the context gauge', async () => {
  test.setTimeout(90_000);
  const testId = `compact-spinner-${Date.now()}`;
  const projectDir = path.join(os.tmpdir(), `kodax-test-${testId}-project`);
  await fs.mkdir(projectDir, { recursive: true });
  // The SDK only summarizes turns older than its protected recent tail (20% of the trigger),
  // so the first turn reads more than that tail and a small second turn follows it.
  await fs.writeFile(
    path.join(projectDir, 'history.txt'),
    'compaction filler line\n'.repeat(8_000),
  );

  const space = await launchSpace(testId);
  const provider = await useContractProvider(
    space,
    {
      [SEED_PROMPT]: [
        // Each read returns at most ~1.7k lines, so page through the whole file.
        ...[1, 1_705, 3_409, 5_113].map((offset) => ({
          name: 'read',
          input: { path: 'history.txt', offset, limit: 2_000 },
        })),
        { text: SEED_REPLY },
      ],
    },
    // The held summary request keeps the Host compaction (and the gauge spinner) in flight.
    {
      summary: {
        // The SDK rejects summaries shorter than 80 characters as empty.
        text: [
          '## Summary',
          'The user asked the assistant to page through history.txt in four reads.',
          'The file only repeats a filler line; the user then sent a small follow-up.',
        ].join('\n'),
        delayMs: Number(COMPACT_HOLD_MS),
      },
    },
  );
  try {
    await space.seedProject(projectDir);
    await useDirectTools(space.page);

    const textarea = space.page.getByTestId('composer-input');
    await expect(textarea).toBeEnabled({ timeout: 10_000 });
    const stream = space.page.getByTestId('conversation-stream');
    for (const [prompt, reply] of [
      [SEED_PROMPT, SEED_REPLY],
      [FOLLOW_UP_PROMPT, `CONTRACT_DONE:${FOLLOW_UP_PROMPT}`],
    ]) {
      await textarea.fill(prompt);
      await textarea.press('Enter');
      await expect(stream.getByText(reply, { exact: true })).toBeVisible({ timeout: 30_000 });
      await waitSdkIdle(space, await currentSdkSession(space));
    }

    await textarea.fill('/compact');
    await space.page.getByLabel('Send message').click();

    const gauge = space.page.getByTestId('context-window-indicator');
    const spinner = gauge.locator('svg');
    await expect
      .poll(() =>
        provider.requests.some(
          ({ prompt }) =>
            prompt.startsWith('CRITICAL COMPACTION MODE:') || prompt.startsWith('<conversation>'),
        ),
      )
      .toBe(true);
    await expect(spinner).toBeVisible({ timeout: 10_000 });

    // 回归断言：spinner 必须与量规按钮同心。修复前 display:block 覆盖 flex 居中，
    // 图标缩在左上角，中心偏差约 6px。
    const centers = await space.page.evaluate(() => {
      const button = document.querySelector('[data-testid="context-window-indicator"]');
      const icon = button?.querySelector('svg');
      if (!button || !icon) return null;
      const b = button.getBoundingClientRect();
      const s = icon.getBoundingClientRect();
      return {
        dx: Math.abs(b.x + b.width / 2 - (s.x + s.width / 2)),
        dy: Math.abs(b.y + b.height / 2 - (s.y + s.height / 2)),
      };
    });
    expect(centers).not.toBeNull();
    expect(centers!.dx).toBeLessThan(2);
    expect(centers!.dy).toBeLessThan(2);

    // 等 hold 释放、压缩落地，spinner 收起，不留悬挂状态再关进程。
    await expect(spinner).toHaveCount(0, { timeout: 20_000 });
    await expect(
      space.page.getByTestId('conversation-stream').getByRole('separator', {
        name: 'Context compacted',
      }),
    ).toBeVisible();
  } finally {
    await provider.close();
    await space.close();
    await fs.rm(projectDir, { recursive: true, force: true }).catch(() => {});
  }
});
