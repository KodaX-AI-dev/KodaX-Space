import { expect, test } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createLocalSdkProvider, launchRealSdkSpace } from './sdk-provider-fixture.js';

async function addCommand(root: string, name: string) {
  const dir = path.join(root, 'commands');
  await mkdir(dir, { recursive: true });
  await writeFile(
    path.join(dir, name + '.md'),
    '---\ndescription: Fixture command\n---\nHOST_COMMAND_BODY $ARGUMENTS\n',
  );
}

async function addSkill(root: string, name: string, visible: boolean) {
  const dir = path.join(root, 'skills', name);
  await mkdir(dir, { recursive: true });
  await writeFile(
    path.join(dir, 'SKILL.md'),
    `---\nname: ${name}\ndescription: Fixture Skill\nuser-invocable: ${visible}\n---\nSELECTED_SKILL_BODY $ARGUMENTS\n`,
  );
}

test('Space sends the selected Skill even when a project command has the same name', async () => {
  const provider = await createLocalSdkProvider();
  const { space } = await launchRealSdkSpace(
    'catalog-match-' + Date.now(),
    provider.url,
    async (home) => {
      const project = path.join(home, 'project', '.kodax');
      await addSkill(project, 'audit-local', true);
      await addCommand(project, 'audit-local');
    },
  );
  try {
    const { page } = space;
    const composer = page.getByTestId('composer-input');
    await composer.fill('/audit');
    await page.locator('[data-completion-kind="skill"]').filter({ hasText: 'audit-local' }).click();
    await page.keyboard.type('example');
    await page.keyboard.press('Enter');
    await expect
      .poll(
        () => provider.lastMessages.includes('SKILL_BODY') || provider.preparedCommandRequests > 0,
        { timeout: 15000 },
      )
      .toBe(true);
    expect(provider.preparedCommandRequests).toBe(0);
    expect(provider.lastMessages).toContain('SELECTED_SKILL_BODY');
  } finally {
    await space.close();
    await provider.close();
  }
});

test('Space discovers current project commands, valid SDK names and live additions without listing hidden Skills', async () => {
  const provider = await createLocalSdkProvider();
  const { space } = await launchRealSdkSpace(
    'catalog-live-' + Date.now(),
    provider.url,
    async (home) => {
      const root = path.join(home, 'project', '.kodax');
      await addCommand(root, 'audit-local');
      await addCommand(home, 'audit.global');
      await addCommand(home, 'audit_global');
      await addSkill(root, 'audit-hidden', false);
      await addSkill(root, 'audit-visible', true);
    },
  );
  try {
    const { page } = space;
    const editor = page.getByTestId('composer-input');
    await editor.fill('/audit');
    const options = page.getByRole('option');
    await expect(options.filter({ hasText: 'audit-visible' })).toBeVisible();
    for (const name of ['audit-local', 'audit.global', 'audit_global']) {
      await expect.soft(options.filter({ hasText: name })).toBeVisible({ timeout: 1300 });
    }
    await expect.soft(options.filter({ hasText: 'audit-hidden' })).toHaveCount(0);
    await editor.press('Escape');
    await editor.press('ControlOrMeta+a');
    await editor.press('Backspace');
    await addCommand(space.testDataDir, 'audit-later');
    await editor.pressSequentially('/audit-');
    await expect(options.filter({ hasText: 'audit-later' })).toBeVisible();
    expect(provider.requests).toHaveLength(0);
    await editor.press('Escape');
    await editor.fill('/audit.global exact-argument');
    await editor.press('Escape');
    await editor.press('Enter');
    await expect(page.getByTestId('conversation-stream')).toContainText(
      'SDK_REPLY:/audit.global exact-argument',
      { timeout: 15000 },
    );
    expect(provider.preparedCommandRequests).toBe(1);
  } finally {
    await space.close();
    await provider.close();
  }
});

test('a search finds a command and Skill past the first IPC page', async () => {
  const provider = await createLocalSdkProvider();
  const { space, projectRoot } = await launchRealSdkSpace(
    'catalog-pages-' + Date.now(),
    provider.url,
    async (home) => {
      const root = path.join(home, 'project', '.kodax');
      for (let start = 0; start < 260; start += 20) {
        await Promise.all(
          Array.from({ length: 20 }, async (_, i) => {
            await addSkill(root, 'bulk-skill-' + (start + i), true);
            await addCommand(root, 'bulk-cmd-' + (start + i));
          }),
        );
      }
      await addCommand(root, 'zztail-command');
      await addSkill(root, 'zztail-skill', true);
    },
  );
  try {
    const { page } = space;
    await page.getByTestId('composer-input').fill('/zztail');
    for (const name of ['zztail-command', 'zztail-skill']) {
      await expect.soft(page.getByRole('option').filter({ hasText: name })).toBeVisible();
    }
    const pages = await page.evaluate(async (projectRoot) => {
      const output = [];
      for (const channel of ['skill.discover', 'slash.discover'] as const) {
        const first = await window.kodaxSpace!.invoke(channel, { projectRoot });
        if (!first.ok || !first.data.nextCursor) {
          output.push(first.ok ? 'missing continuation' : first.error);
          continue;
        }
        const next = await window.kodaxSpace!.invoke(channel, {
          projectRoot,
          cursor: first.data.nextCursor,
        });
        output.push(
          next.ok
            ? ('commands' in next.data ? next.data.commands : next.data.skills).some((row) =>
                row.name.startsWith('zztail'),
              )
            : next.error,
        );
      }
      return output;
    }, projectRoot);
    expect(pages).toEqual([true, true]);
    expect(provider.requests).toHaveLength(0);
  } finally {
    await space.close();
    await provider.close();
  }
});
