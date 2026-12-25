import { test, expect } from '@playwright/test';
import path from 'node:path';
import { launchSpace } from './fixtures.js';
import { useContractProvider } from './sdk-contract-fixture.js';

test('plugins hold the experts, the skills, the bundled services and MCP', async () => {
  const space = await launchSpace(`partner-library-navigation-${Date.now()}`);
  try {
    const { page } = space;
    page.setDefaultTimeout(6_000);
    const shot = (name: string): Promise<Buffer> =>
      page.screenshot({ path: path.join('artifacts', 'partner-ui-audit', `${name}.png`) });
    await page.getByRole('button', { name: 'Partner', exact: true }).click();
    await page.getByTestId('partner-plugins-nav').click();
    const tab = (name: string) => page.getByRole('tab', { name, exact: true }).click();

    // ---- experts: retired ones stay away, a kind narrows them down
    const experts = page.getByTestId('partner-expert');
    await expect(experts).toHaveCount(16);
    await shot('plugins-experts');
    await page.getByRole('button', { name: '人力资源', exact: true }).click();
    await expect(experts).toHaveCount(2);
    await page.getByRole('button', { name: 'All', exact: true }).click();
    await experts.filter({ hasText: '会议纪要与行动项' }).click();
    const expert = page.getByTestId('partner-expert-dialog');
    await expect(expert).toContainText('What to give them');
    await shot('plugins-expert');

    // ---- one of the user's own, starting from a bundled one
    await expert.getByRole('button', { name: 'Make my own version' }).click();
    const editor = page.getByTestId('partner-expert-editor');
    await expect(editor.getByLabel('Name', { exact: true })).toHaveValue('会议纪要与行动项 (mine)');
    await editor.getByLabel('Name', { exact: true }).fill('周会记录员');
    await shot('plugins-expert-editor');
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(editor).toHaveCount(0);
    await expect(experts).toHaveCount(17);
    await expect(experts.first()).toContainText('周会记录员');
    await experts.first().click();
    await expert.getByRole('button', { name: 'Edit expert' }).click();
    await editor.getByLabel('In one sentence').fill('记下每周例会');
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(experts.first()).toContainText('记下每周例会');
    await experts.first().click();
    await expert.getByRole('button', { name: 'Delete', exact: true }).click();
    await page
      .getByRole('dialog', { name: 'Delete expert' })
      .getByRole('button', { name: 'Delete', exact: true })
      .click();
    await expect(experts).toHaveCount(16);

    // ---- skills go by names a reader knows; using one names it in the composer
    await tab('Skills');
    const skills = page.getByTestId('partner-skill');
    await expect(skills.filter({ hasText: 'Meeting minutes' })).toHaveCount(1);
    await shot('plugins-skills');
    await skills.filter({ hasText: 'Meeting minutes' }).click();
    const skill = page.getByTestId('partner-skill-dialog');
    await expect(skill).toContainText('partner-meeting-minutes');
    await shot('plugins-skill');
    await skill.getByRole('button', { name: 'Use it' }).click();
    await expect(page.getByTestId('partner-skills')).toHaveCount(0);
    await expect(page.getByTestId('composer-input')).toContainText('partner-meeting-minutes');

    // ---- connectors, which the composer's own menu also leads to
    await page.getByTestId('partner-plugins-nav').click();
    await tab('Connectors');
    const connections = page.getByTestId('partner-connections');
    await expect(connections.getByTestId('partner-connection')).toHaveCount(13);
    await expect(connections.getByTestId('partner-mcp-servers')).toBeVisible();
    await shot('connections');
    await connections.getByTestId('partner-connection').filter({ hasText: 'Notion' }).click();
    await expect(page.getByRole('dialog')).toContainText('Notion');
    await page.keyboard.press('Escape');
    await page.getByTestId('partner-new-nav').click();
    await page.getByTestId('composer-attach-menu-trigger').click();
    const menu = page.getByTestId('partner-attach-menu');
    await menu.getByRole('button', { name: 'Experts' }).click();
    await menu.getByRole('button', { name: 'All experts' }).click();
    await expect(experts).toHaveCount(16);
  } finally {
    await space.close();
  }
});

test('bundled Partner is available with the default Coder runtime', async () => {
  test.setTimeout(60_000);
  const space = await launchSpace(`partner-default-runtime-${Date.now()}`, {
    executablePath: process.env.SPACE_BUNDLED_TEST_EXECUTABLE,
  });
  try {
    const { page } = space;
    await expect
      .poll(
        async () => {
          const profile = await page.evaluate(() =>
            window.kodaxSpace!.invoke('runtime.profileSnapshot', undefined),
          );
          if (!profile.ok) throw new Error(profile.error.message);
          return profile.data.connection.state;
        },
        { timeout: 20_000 },
      )
      .toBe('ready');
    await page.getByRole('button', { name: 'Partner', exact: true }).click();
    await expect(page.getByTestId('partner-plugins-nav')).toBeVisible();
    await page.getByTestId('partner-dock-more').click();
    await page
      .getByTestId('partner-starter-tasks')
      .getByRole('button', { name: /Polish your writing/ })
      .click();
    await expect(page.getByTestId('partner-expert-chip')).toHaveText('营销文案');
    await page.getByRole('button', { name: 'Coder', exact: true }).click();
    await expect(page.getByTestId('coder-workspace')).toBeVisible();
    await expect(page.getByTestId('partner-plugins-nav')).toHaveCount(0);
  } finally {
    await space.close();
  }
});

test('a fresh Space profile can select and use the bundled Partner expert', async () => {
  const space = await launchSpace(`partner-bundled-${Date.now()}`, {
    executablePath: process.env.SPACE_BUNDLED_TEST_EXECUTABLE,
  });
  const provider = await useContractProvider(space);
  const { page } = space;
  try {
    // The renderer reads the default provider at startup; pick up the fixture model.
    await page.reload();
    await page.waitForLoadState('domcontentloaded');
    const installed = await page.evaluate(async () => {
      const result = await window.kodaxSpace!.invoke('space.extensions.list', {});
      if (!result.ok) throw new Error(result.error.message);
      return result.data.extensions;
    });
    expect(installed).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'kodax.partner-library', enabled: true }),
      ]),
    );

    await page.getByRole('button', { name: 'Partner', exact: true }).click();
    const composer = page.getByTestId('composer-input');
    await page.getByTestId('partner-dock-more').click();
    await page
      .getByTestId('partner-starter-tasks')
      .getByRole('button', { name: /Polish your writing/ })
      .click();
    await expect(page.getByTestId('partner-expert-chip')).toHaveText('营销文案');
    await expect(composer).toHaveText('');
    await expect(page.getByTestId('sidebar-session-row')).toHaveCount(0);
    // From the plugins page an expert starts a conversation of their own, with the task that was
    // picked there.
    await page.getByTestId('partner-plugins-nav').click();
    await page.getByTestId('partner-expert').filter({ hasText: '营销文案' }).click();
    await page
      .getByTestId('partner-expert-dialog')
      .getByRole('button', { name: /请根据【产品、受众和证据】/ })
      .click();
    await expect(page.getByTestId('partner-experts')).toHaveCount(0);
    await expect(page.getByTestId('partner-expert-chip')).toHaveText('营销文案');
    await expect(composer).toContainText('请根据【产品、受众和证据】');

    await expect(composer).toBeEnabled();
    await composer.fill('请为测试产品起草一段首页文案。');
    await composer.press('Enter');
    await expect(
      page
        .getByTestId('conversation-stream')
        .getByText(/CONTRACT_DONE:/)
        .first(),
    ).toBeVisible({ timeout: 20_000 });
    const expert = await page.evaluate(async () => {
      const bridge = window.kodaxSpace!;
      const projectRoot = localStorage.getItem('kodax-space.currentProjectPath');
      if (!projectRoot) throw new Error('Current workspace unavailable');
      const sessions = await bridge.invoke('session.list', { projectRoot, surface: 'partner' });
      if (!sessions.ok) throw new Error(sessions.error.message);
      if (sessions.data.sessions.length !== 1) throw new Error('Expected one Partner session');
      const state = await bridge.invoke('session.partnerExpert.get', {
        sessionId: sessions.data.sessions[0].sessionId,
      });
      if (!state.ok) throw new Error(state.error.message);
      return state.data;
    });
    expect(expert).toMatchObject({
      available: true,
      expert: {
        extensionId: 'kodax.partner-library',
        useSkill: true,
        expert: { id: 'writing-mentor', skillRef: 'copywriting' },
      },
    });
    await expect(page.getByTestId('partner-expert-chip')).toHaveText('营销文案');
    await page.screenshot({
      path: path.join('artifacts', 'partner-ui-audit', 'bundled-expert.png'),
    });
    await page.reload();
    await page
      .getByTestId('sidebar-session-row')
      .filter({ hasText: '请为测试产品起草一段首页文案。' })
      .click();
    await expect(page.getByTestId('partner-expert-chip')).toHaveText('营销文案');

    // Another expert, chosen while this conversation is open, begins a new one and leaves it alone.
    await page.getByTestId('partner-plugins-nav').click();
    await page.getByTestId('partner-expert').filter({ hasText: '项目管理' }).click();
    await page.getByRole('button', { name: 'Work with this expert' }).click();
    await expect(page.getByTestId('partner-expert-chip')).toHaveText('项目管理');
    await expect(composer).toHaveText('');
    await expect(page.getByTestId('partner-welcome')).toBeVisible();
    await page
      .getByTestId('sidebar-session-row')
      .filter({ hasText: '请为测试产品起草一段首页文案。' })
      .click();
    await expect(page.getByTestId('partner-expert-chip')).toHaveText('营销文案');

    await page.getByRole('button', { name: 'Coder', exact: true }).click();
    await expect(page.getByTestId('partner-expert-chip')).toHaveCount(0);
    await expect(page.getByTestId('partner-plugins-nav')).toHaveCount(0);
  } finally {
    await provider.close();
    await space.close();
  }
});
