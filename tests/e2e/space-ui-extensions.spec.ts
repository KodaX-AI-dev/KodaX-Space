import { expect, test } from '@playwright/test';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { launchSpace } from './fixtures.js';
import { buildDeclarativeExtension } from '../../scripts/build-declarative-extension.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

async function writeFinanceArchive(
  filePath: string,
  version: string,
  provider: string,
  extra = false,
) {
  const manifest = {
    formatVersion: 1,
    hostApiVersion: 6,
    id: 'org.example.finance-actions',
    name: '财务助手',
    version,
    requiredHostCapabilities: ['spaceUiQuickActionsV1', 'spaceSkillDraftV1'],
    commands: [
      {
        id: 'checklist',
        title: '填入报销清单模板',
        action: { type: 'composer.insertText', text: '请整理报销所需材料。' },
      },
      {
        id: 'expense',
        title: '用报销助手查询',
        action: {
          type: 'composer.prepareSkill',
          target: { kind: 'skill', provider, key: 'expense-query' },
          text: '查询本月报销进度',
        },
      },
    ],
    contributes: {
      composerQuickActions: [{ command: 'expense' }],
      composerMenus: [{ id: 'finance', title: '财务', commands: ['checklist', 'expense'] }],
      commandPalette: [{ command: 'expense' }],
    },
  };
  if (extra) {
    manifest.commands.push({
      id: 'annual',
      title: '全年报销进度',
      action: {
        type: 'composer.prepareSkill',
        target: { kind: 'skill', provider, key: 'expense-query' },
        text: '查询全年报销进度',
      },
    });
  }
  const zip = new JSZip().file('manifest.json', JSON.stringify(manifest));
  await fs.writeFile(filePath, await zip.generateAsync({ type: 'nodebuffer' }));
}

test('F156: review finance Skill changes, cancel, reject a changed archive and replace disabled', async () => {
  test.setTimeout(90_000);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'space-f156-review-'));
  const filePath = path.join(dir, 'finance.space-extension');
  const space = await launchSpace(`space-f156-review-${Date.now()}`);
  try {
    const { page } = space;
    await writeFinanceArchive(filePath, '1.0.0', 'org.example.finance');
    await space.app.evaluate(({ dialog }, picked) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] });
    }, filePath);
    await page.getByTestId('settings-button').click();
    const settings = page.getByTestId('settings-workspace');
    await settings.getByRole('tab', { name: 'Extensions & components' }).click();
    const install = settings.getByTestId('extension-install');
    const item = settings.getByTestId('extension-item').filter({ hasText: '财务助手' });
    const dialog = page.getByRole('dialog', { name: /财务助手/ });
    await install.click();
    await expect(dialog).toContainText('org.example.finance');
    await expect(dialog).toContainText('expense-query');
    await expect(dialog).toContainText(/unverified/i);
    await expect(item).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Install package' }).click();
    await expect(item).toContainText('org.example.finance');
    const toggle = item.getByRole('switch');
    await expect(toggle).not.toBeChecked();
    await toggle.click();
    await expect(toggle).toBeChecked();

    await writeFinanceArchive(filePath, '2.0.0', 'org.example.updated');
    await install.click();
    await expect(dialog).toContainText(/Changed.*org.example.finance.*org.example.updated/s);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(toggle).toBeChecked();
    await expect(item).toContainText('v1.0.0');
    await install.click();
    await expect(dialog).toContainText('org.example.updated');
    await writeFinanceArchive(filePath, '2.0.0', 'org.example.different');
    await dialog.getByRole('button', { name: 'Replace package' }).click();
    await expect(settings.getByRole('alert')).toContainText(/archive changed/i);
    await expect(toggle).toBeChecked();
    await expect(item).toContainText('org.example.finance');
    await install.click();
    await expect(dialog).toContainText('org.example.different');
    await dialog.getByRole('button', { name: 'Replace package' }).click();
    await expect(item).toContainText('v2.0.0');
    await expect(toggle).not.toBeChecked();
    await expect(item).toContainText('org.example.different');
    await writeFinanceArchive(filePath, '2.1.0', 'org.example.different', true);
    await install.click();
    await expect(dialog).toContainText('annual');
    await expect(dialog).not.toContainText('Removed Skill');
    await expect(dialog).not.toContainText('Added Skill');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
  } finally {
    await space.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('F156: unsupported finance bindings explain why while local templates still work', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'space-f156-offline-'));
  const filePath = path.join(dir, 'finance.space-extension');
  const space = await launchSpace(`space-f156-offline-${Date.now()}`);
  try {
    const { page } = space;
    await writeFinanceArchive(filePath, '1.0.0', 'org.example.finance');
    await page.evaluate(async (archive) => {
      const install = await window.kodaxSpace!.invoke('space.extensions.install', {
        filePath: archive,
      });
      if (!install.ok || !('extension' in install.data)) throw new Error('Install failed');
      const enabled = await window.kodaxSpace!.invoke('space.extensions.setEnabled', {
        extensionId: install.data.extension.id,
        enabled: true,
      });
      if (!enabled.ok) throw new Error(enabled.error.message);
    }, filePath);
    const composer = page.getByTestId('composer-input');
    await composer.fill('已有草稿');
    const bar = page.getByTestId('extension-quick-actions-bar');
    await bar.getByRole('button', { name: /用报销助手查询.*Skill/ }).click({ timeout: 5000 });
    await expect(page.getByText(/cannot verify the exact Skill/)).toBeVisible();
    await expect(composer).toHaveText('已有草稿');
    await bar.getByTestId('extension-quick-actions-more').click();
    await expect(page.getByRole('menuitem', { name: /用报销助手查询.*Skill/ })).toBeVisible();
    await page.getByRole('menuitem', { name: /填入报销清单模板/ }).click();
    await expect(composer).toHaveText(/已有草稿\s+请整理报销所需材料。/, { useInnerText: true });
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+P' : 'Control+Shift+P');
    const palette = page.getByRole('dialog');
    await palette.getByRole('textbox').fill('org.example.finance-actions:expense');
    await expect(palette).toContainText(/cannot verify the exact Skill/);
    await page.keyboard.press('Enter');
    await expect(palette).toHaveCount(0);
    await expect(composer).toHaveText(/已有草稿\s+请整理报销所需材料。$/, { useInnerText: true });
    const sessions = await page.evaluate(() => window.kodaxSpace!.invoke('session.list', {}));
    if (!sessions.ok) throw new Error(sessions.error.message);
    expect(sessions.data.sessions).toHaveLength(0);
  } finally {
    await space.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('F155: pure declarative quick-action extensions transform Space dynamically across Scenarios A-D and cleanly restore default UI', async () => {
  test.setTimeout(90_000);
  const archiveDir = await fs.mkdtemp(path.join(os.tmpdir(), 'space-f155-e2e-archives-'));
  const office = await buildDeclarativeExtension({
    sourceDir: path.join(repoRoot, 'extensions', 'office-essentials'),
    outDir: archiveDir,
  });
  const dev = await buildDeclarativeExtension({
    sourceDir: path.join(repoRoot, 'extensions', 'developer-essentials'),
    outDir: archiveDir,
  });

  const space = await launchSpace(`space-ui-extensions-${Date.now()}`);
  try {
    const { page } = space;
    const composer = page.getByTestId('composer-input');
    await expect(composer).toBeVisible({ timeout: 20_000 });

    // Scenario A: default Space is minimal (zero quick-action bar)
    await expect(page.getByTestId('extension-quick-actions-bar')).toHaveCount(0);

    // Scenario B: install & enable Office Essentials via trusted IPC (starts disabled!)
    const officeInstalled = await page.evaluate(async (filePath) => {
      const res = await window.kodaxSpace!.invoke('space.extensions.install', { filePath });
      if (!res.ok || !('extension' in res.data)) {
        throw new Error(res.ok ? 'unexpected install response' : res.error.message);
      }
      return res.data.extension;
    }, office.archivePath);
    expect(officeInstalled.enabled).toBe(false);
    expect(officeInstalled.status).toBe('disabled');
    await expect(page.getByTestId('extension-quick-actions-bar')).toHaveCount(0);

    await page.evaluate(async ({ id, installationId }) => {
      const res = await window.kodaxSpace!.invoke('space.extensions.setEnabled', {
        extensionId: id,
        installationId,
        enabled: true,
      });
      if (!res.ok) throw new Error(res.error.message);
    }, officeInstalled);

    const bar = page.getByTestId('extension-quick-actions-bar');
    await expect(bar).toBeVisible();
    await expect(bar.getByRole('button', { name: '写文档' })).toBeVisible();
    await expect(bar.getByRole('button', { name: '做 PPT' })).toBeVisible();
    await expect(bar.getByRole('button', { name: '数据分析' })).toBeVisible();
    await expect(bar.getByRole('button', { name: '翻译' })).toBeVisible();
    await expect(bar.getByTestId('extension-quick-actions-more')).toBeVisible();

    // Narrow container dynamically collapses primary actions into the More menu without horizontal overflow
    const origBounds = await space.app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (!win) return null;
      const bounds = win.getBounds();
      win.setMinimumSize(360, 500);
      win.setSize(480, bounds.height);
      return bounds;
    });
    await expect(bar.getByRole('button', { name: '翻译' })).toHaveCount(0);
    await expect(bar.getByTestId('extension-quick-actions-more')).toBeVisible();
    const hasOverflow = await bar.evaluate((el) => el.scrollWidth > el.clientWidth + 2);
    expect(hasOverflow).toBe(false);
    const moreMenu = page.getByTestId('extension-quick-actions-menu');
    await bar.getByTestId('extension-quick-actions-more').click();
    await expect(moreMenu.getByRole('menuitem', { name: /翻译.*Office Essentials/ })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(moreMenu).toHaveCount(0);
    if (origBounds) {
      await space.app.evaluate(({ BrowserWindow }, bounds) => {
        const win = BrowserWindow.getAllWindows()[0];
        win?.setBounds(bounds);
      }, origBounds);
      await expect(bar.getByRole('button', { name: '翻译' })).toBeVisible();
    }

    // F156: a highlighted selection stays intact when inserting from the bar.
    const selectAllKey = process.platform === 'darwin' ? 'Meta+A' : 'Control+A';
    await composer.fill('我的草稿前缀');
    await composer.press(selectAllKey);
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('我的草稿前缀');
    await bar.getByRole('button', { name: '写文档' }).click();
    await expect(composer).toHaveText(/我的草稿前缀[\s\S]*请围绕【主题】/);

    // Active slash draft blocks ordinary template insertion without mutating the slash command
    await composer.click();
    await page.keyboard.press(selectAllKey);
    await page.keyboard.press('Backspace');
    await page.keyboard.type('/review ');
    await page.keyboard.press('Escape'); // dismiss slash completion popover so quick actions bar is clickable
    await bar.getByRole('button', { name: '翻译' }).click();
    await expect(composer).toHaveText('/review ');

    await composer.click();
    await page.keyboard.press(selectAllKey);
    await page.keyboard.press('Backspace');
    await page.keyboard.type('保留我选中的用户文字');

    // Scenario D: install & enable Developer Essentials alongside Office Essentials
    const devInstalled = await page.evaluate(async (filePath) => {
      const res = await window.kodaxSpace!.invoke('space.extensions.install', { filePath });
      if (!res.ok || !('extension' in res.data)) {
        throw new Error(res.ok ? 'unexpected install response' : res.error.message);
      }
      const en = await window.kodaxSpace!.invoke('space.extensions.setEnabled', {
        extensionId: res.data.extension.id,
        installationId: res.data.extension.installationId,
        enabled: true,
      });
      if (!en.ok) throw new Error(en.error.message);
      return en.data.extension;
    }, dev.archivePath);

    // Open More menu -> shows both 办公助手 and 研发助手 groups
    await bar.getByTestId('extension-quick-actions-more').click();
    await expect(moreMenu).toBeVisible();
    await expect(moreMenu).toContainText('办公助手');
    await expect(moreMenu).toContainText('研发助手');
    await moreMenu.getByRole('menuitem', { name: /数据分析/ }).click();
    await expect(moreMenu).toHaveCount(0);
    await expect(composer).toHaveText(/保留我选中的用户文字[\s\S]*请分析以下数据/);

    // Command Palette (Ctrl/Cmd+Shift+P) surfaces extension commands
    const paletteKey = process.platform === 'darwin' ? 'Meta+Shift+P' : 'Control+Shift+P';
    await page.keyboard.press(paletteKey);
    const palette = page.getByRole('dialog');
    await expect(palette).toBeVisible();
    await expect(palette).toContainText('代码审查');
    await expect(palette).toContainText('生成周报');
    await palette.getByRole('textbox').fill('kodax.developer-essentials:code-review');
    await expect(palette.getByRole('button')).toHaveCount(1);
    await page.keyboard.press('Enter');
    await expect(composer).toContainText('请审查当前改动或指定代码');

    await page.getByRole('button', { name: 'Partner', exact: true }).click();
    await expect(page.getByTestId('partner-workspace')).toBeVisible();
    await composer.fill('Partner 草稿');
    await page.getByTestId('extension-quick-actions-more').click();
    await moreMenu.getByRole('menuitem', { name: /代码审查/ }).first().click();
    await expect(composer).toHaveText(/Partner 草稿[\s\S]*请审查当前改动或指定代码/);
    await page.getByRole('button', { name: 'Coder', exact: true }).click();
    await expect(page.getByTestId('coder-workspace')).toBeVisible();
    await composer.fill('保留我选中的用户文字');
    await page.keyboard.press(paletteKey);
    await expect(palette).toContainText('生成周报');

    // Scenario C: disable Office Essentials -> Developer Essentials leads primary 4 slots
    await page.evaluate(async ({ id, installationId }) => {
      const res = await window.kodaxSpace!.invoke('space.extensions.setEnabled', {
        extensionId: id,
        installationId,
        enabled: false,
      });
      if (!res.ok) throw new Error(res.error.message);
    }, officeInstalled);

    await expect(palette).not.toContainText('生成周报');
    await expect(palette).toContainText('代码审查');
    await page.keyboard.press('Escape');
    await expect(bar.getByRole('button', { name: '代码审查' })).toBeVisible();
    await expect(bar.getByRole('button', { name: '生成测试' })).toBeVisible();
    await expect(bar.getByRole('button', { name: '解释代码' })).toBeVisible();
    await expect(bar.getByRole('button', { name: '分析报错' })).toBeVisible();

    // Disable & uninstall both -> default minimal Space restored and user draft retained!
    await page.evaluate(async (targets) => {
      for (const target of targets) {
        const res = await window.kodaxSpace!.invoke('space.extensions.uninstall', {
          extensionId: target.id,
          installationId: target.installationId,
        });
        if (!res.ok) throw new Error(res.error.message);
      }
    }, [officeInstalled, devInstalled]);

    await expect(page.getByTestId('extension-quick-actions-bar')).toHaveCount(0);
    await expect(composer).toHaveText('保留我选中的用户文字');
    const sessions = await page.evaluate(() => window.kodaxSpace!.invoke('session.list', {}));
    if (!sessions.ok) throw new Error(sessions.error.message);
    expect(sessions.data.sessions).toHaveLength(0);
  } finally {
    await space.close();
    await fs.rm(archiveDir, { recursive: true, force: true });
  }
});

test('F155: legal long-title commands fit without horizontal overflow at 520px, 380px, and 260px widths', async () => {
  test.setTimeout(90_000);
  const archiveDir = await fs.mkdtemp(path.join(os.tmpdir(), 'space-f155-e2e-long-titles-'));
  const srcDir = path.join(archiveDir, 'long-titles');
  await fs.mkdir(srcDir, { recursive: true });
  await fs.writeFile(
    path.join(srcDir, 'manifest.json'),
    JSON.stringify({
      formatVersion: 1,
      hostApiVersion: 5,
      id: 'kodax.long-title-essentials',
      name: 'Long Title Essentials',
      description: 'Tests legal long command titles in narrow containers',
      version: '0.1.0',
      requiredHostCapabilities: ['spaceUiQuickActionsV1'],
      commands: [
        {
          id: 'exec-summary',
          title: 'Generate Executive Summary Doc',
          icon: 'file-text',
          action: { type: 'composer.insertText', text: 'Please generate an executive summary.' },
        },
        {
          id: 'fin-perf',
          title: 'Analyze Quarterly Financial Data',
          icon: 'bar-chart',
          action: { type: 'composer.insertText', text: 'Please analyze quarterly financials.' },
        },
        {
          id: 'tech-translate',
          title: 'Translate Technical Spec Report',
          icon: 'languages',
          action: { type: 'composer.insertText', text: 'Please translate this specification.' },
        },
        {
          id: 'eng-status',
          title: 'Prepare Weekly Status Document',
          icon: 'clipboard-list',
          action: { type: 'composer.insertText', text: 'Please prepare a weekly status report.' },
        },
        {
          id: 'extra-audit',
          title: 'Review Security Audit Checklist',
          icon: 'shield-check',
          action: { type: 'composer.insertText', text: 'Please review the security checklist.' },
        },
      ],
      contributes: {
        composerQuickActions: [
          { command: 'exec-summary' },
          { command: 'fin-perf' },
          { command: 'tech-translate' },
          { command: 'eng-status' },
          { command: 'extra-audit' },
        ],
      },
    }),
  );
  const built = await buildDeclarativeExtension({ sourceDir: srcDir, outDir: archiveDir });
  const space = await launchSpace(`space-ui-ext-long-titles-${Date.now()}`);
  try {
    const { page } = space;
    await expect(page.getByTestId('composer-input')).toBeVisible({ timeout: 20_000 });
    await page.evaluate(async (filePath) => {
      const ins = await window.kodaxSpace!.invoke('space.extensions.install', { filePath });
      if (!ins.ok || !('extension' in ins.data)) {
        throw new Error(ins.ok ? 'unexpected install response' : ins.error.message);
      }
      const en = await window.kodaxSpace!.invoke('space.extensions.setEnabled', {
        extensionId: ins.data.extension.id,
        installationId: ins.data.extension.installationId,
        enabled: true,
      });
      if (!en.ok) throw new Error(en.error.message);
    }, built.archivePath);

    const bar = page.getByTestId('extension-quick-actions-bar');
    await expect(bar).toBeVisible();

    for (const targetWidth of [520, 380, 260]) {
      await bar.evaluate((el, widthPx) => {
        const parent = el.parentElement as HTMLElement | null;
        if (parent) {
          parent.style.width = `${widthPx}px`;
          parent.style.maxWidth = `${widthPx}px`;
        }
      }, targetWidth);

      await expect
        .poll(async () => {
          return bar.evaluate((el) => {
            const row = el.firstElementChild as HTMLElement | null;
            const measured = row ?? el;
            return {
              clientWidth: Math.round(measured.clientWidth),
              scrollWidth: Math.round(measured.scrollWidth),
              overflow: measured.scrollWidth > measured.clientWidth + 1,
            };
          });
        })
        .toMatchObject({ overflow: false });

      await expect(bar.getByTestId('extension-quick-actions-more')).toBeVisible();
    }
  } finally {
    await space.close();
    await fs.rm(archiveDir, { recursive: true, force: true });
  }
});
