import JSZip from 'jszip';
import { build } from 'esbuild';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeElectronBounded, launchSpace, type SpaceInstance } from './fixtures.js';
import type { SkillScenario } from './skill-host-double.js';

const root = fileURLToPath(new URL('../../', import.meta.url));

/** Keep the real Renderer, preload, IPC, archive store and managed sessions. */
export async function launchSkillSpace(testId: string) {
  const appDirectory = await fs.mkdtemp(path.join(root, '.skill-test-'));
  const remove = () => fs.rm(appDirectory, { recursive: true, force: true });
  try {
    await fs.cp(path.join(root, 'dist-electron'), appDirectory, { recursive: true });
    await build({
      entryPoints: [path.join(root, 'apps/desktop/electron/main.ts')],
      outfile: path.join(appDirectory, 'main.js'),
      platform: 'node',
      target: 'node24',
      bundle: true,
      format: 'cjs',
      external: ['electron', 'keytar', 'better-sqlite3', '@kodax-ai/kodax', 'electron-updater'],
      logOverride: { 'empty-import-meta': 'silent' },
      plugins: [
        {
          name: 'skill-host-contract',
          setup(builder) {
            const double = path.join(root, 'tests/e2e/skill-host-double.ts');
            builder.onResolve({ filter: /\/kodax\/skill-host\.js$/ }, ({ importer }) =>
              importer === double ? undefined : { path: double },
            );
          },
        },
      ],
    });
    let space = await launchSpace(testId, { appDirectory });
    const restart = async () => {
      await closeElectronBounded(space.app, space.testDataDir);
      space = await launchSpace(testId, { appDirectory, reuseProfile: true });
      return space.page;
    };
    const setScenario = (scenario: Partial<SkillScenario>) =>
      space.app.evaluate((_, value) => {
        Object.assign(globalThis.skillScenario, value);
      }, scenario);
    return { ...space, restart, setScenario, close: () => space.close().finally(remove) };
  } catch (error) {
    await remove();
    throw error;
  }
}

export async function seedSkillSessions(space: SpaceInstance, secondSouth = false) {
  const roots = ['North', 'South'].map((name) => path.join(space.testDataDir, name));
  for (const root of roots) await fs.mkdir(root);
  const ids = await space.page.evaluate(async ({ roots: [north, south], secondSouth }) => {
    const bridge = window.kodaxSpace;
    if (!bridge) throw new Error('Missing Space bridge');
    const providers = await bridge.invoke('provider.list', undefined);
    if (!providers.ok || !providers.data.defaultProviderId)
      throw new Error('Missing default provider');
    const provider = providers.data.defaultProviderId;
    const ids: string[] = [];
    for (const [projectRoot, title, surface] of [
      [north, 'North', 'code'],
      [south, 'South', 'code'],
      [north, 'Partner North', 'partner'],
      ...(secondSouth ? ([[south, 'South 2', 'code']] as const) : []),
    ] as const) {
      const added = await bridge.invoke('project.recent.add', { path: projectRoot });
      if (!added.ok) throw new Error(added.error.message);
      const created = await bridge.invoke('session.create', {
        projectRoot,
        provider,
        surface,
      });
      if (!created.ok) throw new Error(created.error.message);
      const { sessionId } = created.data;
      const named = await bridge.invoke('session.setTitle', { sessionId, title });
      if (!named.ok) throw new Error(named.error.message);
      ids.push(sessionId);
    }
    localStorage.setItem(
      'kodax-space.expandedProjects',
      JSON.stringify({ [north]: true, [south]: true }),
    );
    return ids;
  }, { roots, secondSouth });
  await space.seedProject(roots[0]!);
  return ids;
}

export async function writeFinanceArchive(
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

export async function enableFinance(page: SpaceInstance['page'], filePath: string) {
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
}
