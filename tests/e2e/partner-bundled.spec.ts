import { test, expect } from '@playwright/test';
import path from 'node:path';
import { launchSpace } from './fixtures.js';
import { useContractProvider } from './sdk-contract-fixture.js';

test('Partner host switches the same library between connectors and experts', async () => {
  const space = await launchSpace(`partner-library-navigation-${Date.now()}`);
  try {
    const { page } = space;
    await page.getByRole('button', { name: 'Partner', exact: true }).click();
    await page.getByTestId('partner-plugins-nav').click();
    const library = page.frameLocator('[data-testid="space-extension-frame"]');
    await expect(
      library.getByRole('button', { name: '查看 营销文案 详情', exact: true }),
    ).toBeVisible();
    await library.locator('body').evaluate((body) => {
      body.dataset.navigationProbe = 'retained';
    });
    for (const kind of ['connector', 'expert', 'connector', 'expert']) {
      await page.evaluate((kind) => {
        window.dispatchEvent(
          new CustomEvent(`kodax-space.partner-${kind}-manage`, {
            detail: {
              context: {
                surface: 'partner',
                projectRoot: localStorage.getItem('kodax-space.currentProjectPath'),
                sessionId: null,
              },
            },
          }),
        );
      }, kind);
      await expect(
        library.locator(kind === 'connector' ? '#connectors-tab' : '#experts-tab'),
      ).toHaveAttribute('aria-selected', 'true');
    }
    await expect(library.locator('body')).toHaveAttribute('data-navigation-probe', 'retained');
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
    await page
      .getByTestId('partner-starter-tasks')
      .getByRole('button', { name: /Polish your writing/ })
      .click();
    await expect(page.getByTestId('partner-expert-chip')).toHaveText('营销文案');
    await expect(composer).not.toHaveText('');
    const starterDraft = await composer.innerText();
    await expect(page.getByTestId('sidebar-session-row')).toHaveCount(0);
    await page.getByTestId('partner-plugins-nav').click();
    const library = page.frameLocator('[data-testid="space-extension-frame"]');
    // Enter the freshly painted child frame before activation. Headless
    // Electron can otherwise deliver its first click to the iframe container.
    await library.getByRole('button', { name: '查看 营销文案 详情', exact: true }).hover();
    await library.getByRole('button', { name: '查看 营销文案 详情', exact: true }).click();
    await expect(library.getByRole('checkbox', { name: '使用默认方法' })).toBeChecked();
    await library.getByRole('button', { name: '使用专家', exact: true }).click();
    await expect(page.getByTestId('partner-expert-chip')).toHaveText('营销文案');
    await expect(composer).toHaveText(starterDraft);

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

    await page.getByRole('button', { name: 'Coder', exact: true }).click();
    await expect(page.getByTestId('partner-expert-chip')).toHaveCount(0);
    await expect(page.getByTestId('partner-plugins-nav')).toHaveCount(0);
  } finally {
    await provider.close();
    await space.close();
  }
});
