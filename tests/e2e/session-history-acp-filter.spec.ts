import { test, expect } from '@playwright/test';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { createSessionManager } from '@kodax-ai/kodax/session';
import { launchSpace } from './fixtures.js';

const TEST_ID = `session-history-acp-filter-${Date.now()}`;

test('session search excludes ACP, locates old messages and reconciles rewrites and deletions', async () => {
  // The full Windows shard runs this serially after a packaged-host startup;
  // the complete project scan needs more than Playwright's default 120s budget.
  test.setTimeout(300_000);
  const space = await launchSpace(TEST_ID);
  try {
    await expect
      .poll(
        () =>
          space.page
            .evaluate(async () => {
              const result = await window.kodaxSpace.invoke('session.list', { surface: 'code' });
              return result.ok;
            })
            .catch(() => false),
        { timeout: 30_000 },
      )
      .toBe(true);

    // Windows runners can expose the temp directory through an alias. KodaX's
    // precise project scan compares canonical project identities, so keep the
    // fixture paths identical to the filesystem's resolved representation.
    const canonicalTestDataDir = await fs.realpath(space.testDataDir);
    const projectDir = path.join(canonicalTestDataDir, 'workspace');
    const secondaryProjectDir = path.join(canonicalTestDataDir, 'secondary-workspace');
    await fs.mkdir(projectDir, { recursive: true });
    await fs.mkdir(secondaryProjectDir, { recursive: true });
    const manager = createSessionManager({
      sessionsDir: path.join(canonicalTestDataDir, 'sessions'),
    });
    const realSessionCount = 201;
    const acpSessionCount = 1;

    for (let index = 0; index < 3; index += 1) {
      await manager.storage.save(`secondary-${index}`, {
        messages: [{ role: 'user', content: `secondary prompt ${index}` }],
        title: `Secondary retained session ${index}`,
        gitRoot: secondaryProjectDir,
        scope: 'user',
        tag: 'code',
        runtimeInfo: {
          workspaceRoot: secondaryProjectDir,
          executionCwd: secondaryProjectDir,
          surface: 'code',
        },
      });
    }

    for (let index = 0; index < realSessionCount; index += 1) {
      await manager.storage.save(`code-${index}`, {
        messages: [
          {
            role: 'user',
            content: index === 0 ? 'KVoice语音分段精确定位 R++' : `real prompt ${index}`,
          },
        ],
        title: index === 0 ? 'Oldest hidden session' : `Real session ${index}`,
        gitRoot: projectDir,
        scope: 'user',
        tag: 'code',
        runtimeInfo: {
          workspaceRoot: projectDir,
          executionCwd: projectDir,
          surface: 'code',
        },
      });
    }
    for (let index = 0; index < acpSessionCount; index += 1) {
      await manager.storage.save(`acp-${index}`, {
        messages: [],
        title: 'ACP Session',
        gitRoot: projectDir,
        scope: 'user',
        runtimeInfo: {
          workspaceRoot: projectDir,
          executionCwd: projectDir,
          surface: 'acp',
        },
      });
    }

    await space.page.evaluate((projectPath) => {
      return window.kodaxSpace.invoke('project.recent.add', { path: projectPath });
    }, secondaryProjectDir);
    // A global workflow read walks every page of the Host's session list.
    await space.app.evaluate(({ ipcMain }) => {
      const scopes: string[] = [];
      Reflect.set(globalThis, 'workflowScopes', scopes);
      ipcMain.removeHandler('workflow.list');
      ipcMain.handle('workflow.list', (_event, input?: { sessionId?: string }) => {
        scopes.push(input?.sessionId ?? '*');
        return { ok: true, data: { runs: [] } };
      });
    });
    const workflowScopes = () =>
      space.app.evaluate(() => Reflect.get(globalThis, 'workflowScopes') as string[]);
    await space.seedProject(projectDir);
    const recent = await space.page.evaluate(async (projectRoot) => {
      return window.kodaxSpace.invoke('session.list', {
        projectRoot,
        surface: 'code',
      });
    }, projectDir);
    expect(recent.ok).toBe(true);
    if (!recent.ok) throw new Error(recent.error?.message ?? 'recent session.list failed');
    expect(recent.data.sessions).toHaveLength(200);
    expect(recent.data.sessions.some((session) => session.title === 'ACP Session')).toBe(false);
    expect(recent.data.sessions.some((session) => session.title === 'Oldest hidden session')).toBe(
      false,
    );

    const secondary = await space.page.evaluate(async (projectRoot) => {
      return window.kodaxSpace.invoke('session.list', {
        projectRoot,
        surface: 'code',
      });
    }, secondaryProjectDir);
    expect(secondary.ok).toBe(true);
    if (!secondary.ok) {
      throw new Error(secondary.error?.message ?? 'secondary session.list failed');
    }
    expect(secondary.data.sessions).toHaveLength(3);
    expect(
      secondary.data.sessions.every((session) => session.projectRoot === secondaryProjectDir),
    ).toBe(true);

    // Windows can deliver the SDK's file watcher event after the bounded
    // sidebar refresh. Wait for the same unbounded project query used by the
    // picker to observe the complete fixture before opening the modal.
    await expect
      .poll(
        () =>
          space.page
            .evaluate(async (projectRoot) => {
              const result = await window.kodaxSpace.invoke('session.searchSummaries', {
                projectRoot,
                surface: 'code',
              });
              return result.ok ? result.data.sessions.length : -1;
            }, projectDir)
            .catch(() => -1),
        { timeout: 30_000 },
      )
      .toBe(realSessionCount);

    // Searching a small project first must not suppress the scheduled full build.
    const early = await space.page.evaluate(
      (projectRoot) =>
        window.kodaxSpace.invoke('session.searchBody', {
          surface: 'code',
          projectRoot,
          query: 'secondary',
          limit: 1,
        }),
      secondaryProjectDir,
    );
    expect(early.ok).toBe(true);
    const secondaryProjectButton = space.page
      .getByTestId('left-sidebar')
      .getByRole('button', { name: 'secondary-workspace', exact: true });
    if ((await secondaryProjectButton.getAttribute('aria-expanded')) !== 'true') {
      await secondaryProjectButton.click();
    }
    await expect(
      space.page.getByText('Secondary retained session 2', { exact: true }),
    ).toBeVisible();

    for (let index = 0; index < 3; index += 1) {
      await space.page.getByRole('button', { name: 'Show more' }).click();
    }
    await space.page
      .getByRole('button', { name: /Browse all \d+ sessions in this project/i })
      .click();

    const dialog = space.page.getByRole('dialog', { name: /Sessions in/ });
    await expect(dialog).toBeVisible();
    const indexFile = path.join(canonicalTestDataDir, 'space', 'session-search-v1.sqlite');
    expect.soft(await workflowScopes()).not.toContain('*');
    await expect(
      dialog.getByRole('button', { name: 'Session titles', exact: true }),
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(
      dialog.getByText(`${realSessionCount} title results`, { exact: true }),
    ).toBeVisible({ timeout: 30000 });
    await dialog.getByRole('combobox').fill('Oldest hidden session');
    await expect(dialog.getByRole('option', { name: /Oldest hidden session/ })).toBeVisible();
    await expect(dialog.getByText('ACP Session', { exact: true })).toHaveCount(0);
    // No global body query has run yet. The automatic job must reach the older project too.
    await expect
      .poll(
        async () => {
          if (!(await fs.stat(indexFile).catch(() => null))?.size) return 0;
          const { DatabaseSync } = await import('node:sqlite');
          const db = new DatabaseSync(indexFile, { readOnly: true });
          try {
            return Number(
              db.prepare("SELECT count(*) AS n FROM sources WHERE id LIKE 'code-%'").get()?.n,
            );
          } finally {
            db.close();
          }
        },
        { timeout: 45000 },
      )
      .toBe(realSessionCount);
    // 'R++' has many false positives for the letter R. Switching scopes republishes
    // the same file stamps, and verification must still make forward progress.
    let local = true;
    await expect
      .poll(
        async () => {
          local = !local;
          return space.page.evaluate(
            async (projectRoot) => {
              const res = await window.kodaxSpace.invoke('session.searchBody', {
                surface: 'code',
                projectRoot,
                query: 'R++',
                limit: 1,
              });
              return res.ok ? res.data.hits[0]?.sessionId : null;
            },
            local ? projectDir : undefined,
          );
        },
        { timeout: 30000, intervals: [200] },
      )
      .toBe('code-0');
    await space.page.keyboard.press('Escape');
    const filter = space.page.getByRole('textbox', { name: 'Filter projects or sessions' });
    await filter.fill('Oldest hidden');
    await expect(space.page.getByTestId('sidebar-session-row')).toHaveCount(0);
    await filter.press('ControlOrMeta+p');
    const globalSearch = space.page.getByRole('dialog', { name: 'Global search' });
    const search = globalSearch.getByRole('combobox');
    await expect(search).toHaveValue('Oldest hidden');
    await expect(globalSearch.getByRole('option', { name: /Oldest hidden session/ })).toBeVisible({
      timeout: 30_000,
    });
    await search.fill('secondary-workspace');
    await expect(globalSearch.getByRole('option')).toHaveCount(3);
    await search.fill('Oldest hidden');
    await search.press('Enter');
    await expect(space.page.locator('[data-session-id="code-0"][aria-current="page"]')).toBeVisible(
      { timeout: 30_000 },
    );
    await expect(filter).toHaveValue('');
    await space.page.locator('[data-session-id="code-200"]').first().click();
    await expect.poll(workflowScopes, { timeout: 15_000 }).toContain('code-200');
    await filter.press('ControlOrMeta+p');
    await globalSearch.getByRole('button', { name: 'Messages', exact: true }).click();
    await search.fill('分段 语音');
    const body = globalSearch.getByTestId('session-body-hit');
    await expect(body).toHaveCount(1, { timeout: 45000 });
    await expect(body).toContainText('KVoice语音分段精确定位');
    await body.click();
    await expect(
      space.page.getByRole('button', { name: 'Back to results', exact: true }),
    ).toBeVisible({ timeout: 30000 });
    await space.page.getByRole('button', { name: 'Back to results', exact: true }).click();
    await expect(search).toHaveValue('分段 语音');
    await search.press('Escape');

    const bodies = async (query: string, projectRoot?: string) =>
      space.page.evaluate(
        async (input) => {
          const res = await window.kodaxSpace.invoke('session.searchBody', {
            ...input,
            surface: 'code',
            limit: 12,
          });
          if (!res.ok) throw new Error(res.error.message);
          return res.data.pending ? null : res.data.hits.map((h) => h.sessionId);
        },
        { query, projectRoot },
      );
    await expect
      .poll(() => bodies('语音分段', secondaryProjectDir), { timeout: 30000 })
      .toEqual([]);
    await expect.poll(() => bodies('语音分段'), { timeout: 30000 }).toEqual(['code-0']);
    const archive = (archived: boolean) =>
      space.page.evaluate(async (archived) => {
        const result = await window.kodaxSpace.invoke('session.flags.set', {
          sessionId: 'secondary-1',
          archived,
        });
        if (!result.ok) throw new Error(result.error.message);
      }, archived);
    await archive(true);
    await expect.poll(() => bodies('secondary prompt 1'), { timeout: 15000 }).toEqual([]);
    await archive(false);
    await expect
      .poll(() => bodies('secondary prompt 1'), { timeout: 15000 })
      .toEqual(['secondary-1']);
    await manager.storage.save('secondary-1', {
      messages: [{ role: 'user', content: '重写消息内容' }],
      title: 'Secondary retained session 1',
      gitRoot: secondaryProjectDir,
      scope: 'user',
      tag: 'code',
      runtimeInfo: {
        workspaceRoot: secondaryProjectDir,
        executionCwd: secondaryProjectDir,
        surface: 'code',
      },
    });
    await expect.poll(() => bodies('重写消息'), { timeout: 35000 }).toEqual(['secondary-1']);
    await expect.poll(() => bodies('secondary prompt 1'), { timeout: 15000 }).toEqual([]);
    const deleted = await manager.deleteSession('secondary-1');
    expect('ok' in deleted).toBe(true);
    await expect.poll(() => bodies('重写消息'), { timeout: 30000 }).toEqual([]);
  } finally {
    await space.close();
  }
});
