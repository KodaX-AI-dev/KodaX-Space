// Send + reply roundtrip — Path D Phase 1
//
// 验 KodaX Space 最核心的"开会话 → 发消息 → 看到回复"路径不退化。
// 发送经真实 Host 跑到本地确定性 provider，不依赖任何外部 API key。

import { test, expect } from '@playwright/test';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { launchSpace } from './fixtures.js';
import { useContractProvider } from './sdk-contract-fixture.js';

test('S3: send a prompt and see the assistant reply', async () => {
  const testId = `s3-${Date.now()}`;
  const space = await launchSpace(testId);
  // 准备一个真实存在的 project 目录（Space main 端 validateProjectRoot 会查盘）
  const projectDir = path.join(space.testDataDir, 'project');
  await fs.mkdir(projectDir, { recursive: true });
  const provider = await useContractProvider(space);
  try {
    await space.seedProject(projectDir);

    const textarea = space.page.getByTestId('composer-input');
    await expect(textarea).toBeEditable({ timeout: 15_000 });

    // scope 到对话流容器：避免匹配 breadcrumb / Recents 里同 session title
    const stream = space.page.getByTestId('conversation-stream');
    const prompt = 'hello from playwright e2e';
    await textarea.fill(prompt);
    await textarea.press('Enter');

    await expect(stream.getByText(prompt, { exact: true }).first()).toBeVisible({
      timeout: 15_000,
    });
    await expect(stream.getByText(`CONTRACT_DONE:${prompt}`).first()).toBeVisible({
      timeout: 30_000,
    });
  } finally {
    await provider.close();
    await space.close();
  }
});
