import { expect, test, type Page } from '@playwright/test';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeElectronBounded, launchSpace, type SpaceInstance } from './fixtures.js';
import { buildDeclarativeExtension } from '../../scripts/build-declarative-extension.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const OFFICE_ID = 'kodax.office-home-sample';
const DEV_ID = 'kodax.developer-home-sample';
const TEAM_ID = 'kodax.team-cards-sample';

interface BuiltSampleArchives {
  readonly dir: string;
  readonly officeArchive: string;
  readonly devArchive: string;
  readonly teamArchive: string;
}

async function buildThreeV7Samples(): Promise<BuiltSampleArchives> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'space-f157-t10-samples-'));
  const office = await buildDeclarativeExtension({
    sourceDir: path.join(repoRoot, 'extensions', 'office-home-sample'),
    outDir: dir,
  });
  const dev = await buildDeclarativeExtension({
    sourceDir: path.join(repoRoot, 'extensions', 'developer-home-sample'),
    outDir: dir,
  });
  const team = await buildDeclarativeExtension({
    sourceDir: path.join(repoRoot, 'extensions', 'team-cards-sample'),
    outDir: dir,
  });
  return {
    dir,
    officeArchive: office.archivePath,
    devArchive: dev.archivePath,
    teamArchive: team.archivePath,
  };
}

async function installAndEnablePack(page: Page, filePath: string): Promise<void> {
  const result = await page.evaluate(async (archivePath) => {
    const ins = await window.kodaxSpace!.invoke('space.extensions.install', {
      filePath: archivePath,
    });
    if (!ins.ok || !('extension' in ins.data)) {
      throw new Error(ins.ok ? 'unexpected install response' : ins.error.message);
    }
    const ext = ins.data.extension;
    if (ext.enabled) {
      throw new Error(`Expected newly installed extension ${ext.id} to start disabled`);
    }
    const en = await window.kodaxSpace!.invoke('space.extensions.setEnabled', {
      extensionId: ext.id,
      installationId: ext.installationId,
      enabled: true,
    });
    if (!en.ok) throw new Error(en.error.message);
    return en.data.extension;
  }, filePath);
  expect(result.enabled).toBe(true);
}

async function openExtensionsSettings(page: Page) {
  await page.getByTestId('settings-button').click();
  const settings = page.getByTestId('settings-workspace');
  await expect(settings).toBeVisible();
  await settings.getByRole('tab', { name: 'Extensions & components' }).click();
  return settings;
}

async function closeSettings(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('settings-workspace')).toHaveCount(0);
}

async function countSessions(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const res = await window.kodaxSpace!.invoke('session.list', {});
    if (!res.ok) throw new Error(res.error.message);
    return res.data.sessions.length;
  });
}

async function triggerApplicationMenuCommand(
  space: SpaceInstance,
  extensionId: string,
  commandId: string,
  macLabel: string,
): Promise<void> {
  const { page, app } = space;
  if (process.platform === 'darwin') {
    await app.evaluate(({ Menu }, targetLabel) => {
      const appMenu = Menu.getApplicationMenu();
      const findItem = (items: Electron.MenuItem[]): Electron.MenuItem | undefined => {
        for (const item of items) {
          if (item.label === targetLabel) return item;
          if (item.submenu) {
            const nested = findItem(item.submenu.items);
            if (nested) return nested;
          }
        }
        return undefined;
      };
      const found = appMenu ? findItem(appMenu.items) : undefined;
      if (!found || !found.enabled) {
        throw new Error(`Native menu item unavailable: ${targetLabel}`);
      }
      found.click();
    }, macLabel);
    return;
  }

  const trigger = page.getByTestId('titlebar-extensions-menu-trigger');
  await expect(trigger).toBeVisible();
  await trigger.click();
  const item = page.getByTestId(`titlebar-extension-cmd-${extensionId}-${commandId}`);
  await expect(item).toBeVisible();
  await item.click();
}

test('F157 T10: 3-pack static composition, offline preview, per-surface restart persistence, template insertion, organize, reset vs minimal', async () => {
  test.setTimeout(180_000);
  const archives = await buildThreeV7Samples();
  const testId = `f157-t10-static-${Date.now()}`;
  let space = await launchSpace(testId);
  const externalRequests: string[] = [];
  const attachNetworkGuard = (targetPage: Page): void => {
    targetPage.on('request', (req) => {
      const url = req.url();
      if (/^https?:\/\//i.test(url) && !/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/i.test(url)) {
        externalRequests.push(url);
      }
    });
  };

  try {
    let { page } = space;
    attachNetworkGuard(page);

    const composer = () => page.getByTestId('composer-input');
    await expect(composer()).toBeVisible({ timeout: 20_000 });

    // 1. Zero-extension default home untouched on both Coder and Partner
    await expect(page.getByTestId('extension-home-hero')).toHaveCount(0);
    await expect(page.getByTestId('extension-home-sections')).toHaveCount(0);
    if (process.platform !== 'darwin') {
      await expect(page.getByTestId('titlebar-extensions-menu-trigger')).toHaveCount(0);
    }
    await page.getByRole('button', { name: 'Partner', exact: true }).click();
    await expect(page.getByTestId('partner-workspace')).toBeVisible();
    await expect(page.getByTestId('extension-home-hero')).toHaveCount(0);
    await expect(page.getByTestId('extension-home-sections')).toHaveCount(0);
    await page.getByRole('button', { name: 'Coder', exact: true }).click();
    await expect(page.getByTestId('coder-workspace')).toBeVisible();

    // 2. Install & enable all 3 standalone v7 sample packs -> ZERO automatic home switch
    await installAndEnablePack(page, archives.officeArchive);
    await installAndEnablePack(page, archives.devArchive);
    await installAndEnablePack(page, archives.teamArchive);

    await expect(page.getByTestId('extension-home-hero')).toHaveCount(0);
    await expect(page.getByTestId('extension-home-sections')).toBeVisible();
    if (process.platform !== 'darwin') {
      await expect(page.getByTestId('titlebar-extensions-menu-trigger')).toBeVisible();
    }

    // Check Partner also remained on default home (zero auto switch)
    await page.getByRole('button', { name: 'Partner', exact: true }).click();
    await expect(page.getByTestId('extension-home-hero')).toHaveCount(0);
    await expect(page.getByTestId('extension-home-sections')).toBeVisible();
    await page.getByRole('button', { name: 'Coder', exact: true }).click();

    // 3. Settings static placeholder preview renders offline brand image without switching live home or creating sessions
    let settings = await openExtensionsSettings(page);
    await settings.getByTestId(`home-layout-preview-${OFFICE_ID}-office-centered`).click();
    const previewPanel = settings.getByTestId('home-layout-preview-panel');
    await expect(previewPanel).toBeVisible();
    await expect(previewPanel).toHaveAttribute('data-layout-mode', 'centered');
    const previewBrandImg = previewPanel.getByTestId('preview-hero-brand-image');
    await expect(previewBrandImg).toBeVisible();
    await expect(previewBrandImg).toHaveAttribute('alt', '');
    await expect(previewBrandImg).toHaveAttribute('aria-hidden', 'true');
    await expect(previewBrandImg).toHaveAttribute('src', /^data:image\/png;base64,/);
    const previewImgLoaded = await previewBrandImg.evaluate(
      (img: HTMLImageElement) => img.complete && img.naturalWidth > 0 && img.naturalHeight > 0,
    );
    expect(previewImgLoaded).toBe(true);
    expect(externalRequests).toEqual([]);

    // Closing preview without applying leaves both surfaces on built-in default
    await previewPanel.getByTestId('home-layout-preview-close').click();
    await expect(previewPanel).toHaveCount(0);
    await expect(settings.getByTestId('home-layout-status-code')).toContainText('Built-in default');
    await expect(settings.getByTestId('home-layout-status-partner')).toContainText(
      'Built-in default',
    );
    expect(await countSessions(page)).toBe(0);

    // 4. Apply office-home-sample to Partner and developer-home-sample to Coder independently
    await settings.getByTestId(`home-layout-apply-partner-${OFFICE_ID}-office-centered`).click();
    await settings.getByTestId(`home-layout-apply-code-${DEV_ID}-dev-compact`).click();
    await expect(settings.getByTestId('home-layout-status-partner')).toContainText('办公居中首页');
    await expect(settings.getByTestId('home-layout-status-code')).toContainText('研发紧凑工作台');
    await closeSettings(page);

    // Verify Coder: compact hero + featured above composer + deduplicated sharedCards + team-cards-sample visible
    const coderHero = page.getByTestId('extension-home-hero');
    await expect(coderHero).toBeVisible();
    await expect(coderHero).toHaveAttribute('data-layout-mode', 'compact');
    await expect(coderHero).toContainText('研发工作台');
    const coderFeatured = page.getByTestId('extension-home-featured');
    await expect(coderFeatured).toBeVisible();
    await expect(
      coderFeatured.getByTestId(`extension-home-card-${DEV_ID}:dev-featured-pr-review`),
    ).toBeVisible();
    // Deduplication: dev-featured must NOT also appear in sharedCards
    const coderShared = page.getByTestId('extension-home-sections');
    await expect(
      coderShared.getByTestId(`extension-home-section-${DEV_ID}:dev-featured`),
    ).toHaveCount(0);
    // Show all reveals team-cards-sample in sharedCards
    const showAllCoder = coderShared.getByTestId('extension-home-toggle-all');
    if ((await showAllCoder.count()) > 0) {
      await showAllCoder.click();
    }
    await expect(
      coderShared.getByTestId(`extension-home-section-${TEAM_ID}:team-shared`),
    ).toBeVisible();

    // Verify Partner: centered hero + offline brand image + featured promoted once + team-cards-sample + built-in experts preserved
    await page.getByRole('button', { name: 'Partner', exact: true }).click();
    const partnerHero = page.getByTestId('extension-home-hero');
    await expect(partnerHero).toBeVisible();
    await expect(partnerHero).toHaveAttribute('data-layout-mode', 'centered');
    await expect(partnerHero).toContainText('欢迎使用办公工作台');
    const partnerBrandImg = partnerHero.getByTestId('extension-home-hero-brand-image');
    await expect(partnerBrandImg).toBeVisible();
    await expect(partnerBrandImg).toHaveAttribute('alt', '');
    await expect(partnerBrandImg).toHaveAttribute('aria-hidden', 'true');
    await expect(partnerBrandImg).toHaveAttribute('src', /^data:image\/png;base64,/);
    expect(
      await partnerBrandImg.evaluate(
        (img: HTMLImageElement) => img.complete && img.naturalWidth > 0,
      ),
    ).toBe(true);
    // Featured promoted once and deduplicated from sharedCards
    await expect(
      page
        .getByTestId('extension-home-featured')
        .getByTestId(`extension-home-card-${OFFICE_ID}:office-featured-briefing`),
    ).toBeVisible();
    await expect(
      page
        .getByTestId('extension-home-sections')
        .getByTestId(`extension-home-section-${OFFICE_ID}:office-featured`),
    ).toHaveCount(0);
    // Partner built-in starters preserved
    await expect(page.getByTestId('extension-home-builtin')).toBeVisible();

    // 5. Full Electron app restart -> per-surface selections persist cleanly!
    await closeElectronBounded(space.app, space.testDataDir);
    space = await launchSpace(testId, { reuseProfile: true });
    page = space.page;
    attachNetworkGuard(page);
    await expect(composer()).toBeVisible({ timeout: 20_000 });
    // Space remembers Partner as last active surface -> verify Partner kept centered layout + offline brand image
    await expect(page.getByTestId('extension-home-hero')).toHaveAttribute(
      'data-layout-mode',
      'centered',
    );
    await expect(page.getByTestId('extension-home-hero-brand-image')).toBeVisible();
    // Switch to Coder -> verify Coder kept compact layout
    await page.getByRole('button', { name: 'Coder', exact: true }).click();
    await expect(page.getByTestId('extension-home-hero')).toHaveAttribute(
      'data-layout-mode',
      'compact',
    );
    await expect(page.getByTestId('extension-home-hero')).toContainText('研发工作台');

    // 6. Single persistent composer + exact template insertion from card & titlebar menu + selection & Slash protection + 0 sessions
    await composer().evaluate((el) => {
      (el as HTMLElement & { __f157Marker?: string }).__f157Marker = 'single-composer-instance';
    });

    await page
      .getByTestId(`extension-home-card-${DEV_ID}:dev-featured-pr-review`)
      .click();
    await expect(composer()).toContainText('请审阅当前代码变更差异');
    expect(await countSessions(page)).toBe(0);

    // Trigger application menu command (Team Cards Sample's "每日同步" -> distinct from Office's "每日同步")
    await triggerApplicationMenuCommand(space, TEAM_ID, 'team-daily-sync', '每日同步');
    await expect(composer()).toContainText('请按团队跨组站会口径整理每日同步');
    expect(await countSessions(page)).toBe(0);

    // Selection protection: highlight middle text "BB", insert via card -> preserves "AA BB CC" and appends template after selection
    const selectAllKey = process.platform === 'darwin' ? 'Meta+A' : 'Control+A';
    await composer().fill('AA BB CC');
    await composer().evaluate((el) => {
      el.focus();
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const node = walker.nextNode();
      if (node) {
        const range = document.createRange();
        range.setStart(node, 3);
        range.setEnd(node, 5);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
        document.dispatchEvent(new Event('selectionchange'));
      }
    });
    await page
      .getByTestId(`extension-home-card-${DEV_ID}:dev-featured-bug-triage`)
      .click();
    const afterSelection = await composer().innerText();
    expect(afterSelection).toContain('AA');
    expect(afterSelection).toContain('BB');
    expect(afterSelection).toContain('CC');
    expect(afterSelection).toContain('请根据以下报错与上下文定位故障根因');

    // Slash draft protection: "/review " is NOT overwritten by card OR application menu
    await composer().click();
    await page.keyboard.press(selectAllKey);
    await page.keyboard.press('Backspace');
    await page.keyboard.type('/review ');
    await page.keyboard.press('Escape');
    await page
      .getByTestId(`extension-home-card-${DEV_ID}:dev-featured-pr-review`)
      .click();
    await expect(composer()).toHaveText('/review ');
    await triggerApplicationMenuCommand(space, OFFICE_ID, 'briefing', '项目简报');
    await expect(composer()).toHaveText('/review ');

    // Same persistent composer DOM instance throughout
    const composerMarker = await composer().evaluate(
      (el) => (el as HTMLElement & { __f157Marker?: string }).__f157Marker,
    );
    expect(composerMarker).toBe('single-composer-instance');

    // 7. Multi-pack organize: same-title commands stay distinct with source labels, hide in homeSections != hide in applicationMenus, reorder persists
    settings = await openExtensionsSettings(page);
    const organize = settings.getByTestId('home-organize-panel');
    await expect(organize).toBeVisible();
    const homePlacement = organize.getByTestId('organize-placement-homeSections');
    const officeDailyItem = homePlacement.getByTestId(
      `organize-item-homeSections-${OFFICE_ID}-office-featured-daily-sync`,
    );
    const teamDailyItem = homePlacement.getByTestId(
      `organize-item-homeSections-${TEAM_ID}-team-shared-team-daily-sync`,
    );
    await expect(officeDailyItem).toContainText('每日同步');
    await expect(officeDailyItem).toContainText('Office Home Sample');
    await expect(teamDailyItem).toContainText('每日同步');
    await expect(teamDailyItem).toContainText('Team Cards Sample');

    // Hide Team Cards' "每日同步" in homeSections ONLY
    await homePlacement
      .getByTestId(`organize-item-hide-homeSections-${TEAM_ID}-team-shared-team-daily-sync`)
      .click();
    await expect(
      homePlacement.getByTestId(
        `organize-item-homeSections-${TEAM_ID}-team-shared-team-daily-sync`,
      ),
    ).toHaveCount(0);
    await expect(homePlacement.getByTestId('organize-hidden-toggle-homeSections')).toBeVisible();

    // Move Team Cards group all the way to the top (index 0) so it precedes Office groups in sharedCards
    const moveTeamUp = homePlacement.getByTestId(
      `organize-group-up-homeSections-${TEAM_ID}-team-shared`,
    );
    const getTeamGroupIndex = () =>
      homePlacement
        .locator('[data-testid^="organize-group-homeSections-"]')
        .evaluateAll((els, target) => els.findIndex((el) => el.getAttribute('data-testid') === target),
          `organize-group-homeSections-${TEAM_ID}-team-shared`);
    while ((await getTeamGroupIndex()) > 0) {
      const prevIdx = await getTeamGroupIndex();
      await expect(moveTeamUp).toBeEnabled();
      await moveTeamUp.click();
      await expect.poll(getTeamGroupIndex).toBeLessThan(prevIdx);
    }
    await closeSettings(page);

    // Verify hidden card gone from homeSections, STILL present in applicationMenus, and Team Cards group moved up!
    const sharedAfterOrganize = page.getByTestId('extension-home-sections');
    const toggleAfterOrganize = sharedAfterOrganize.getByTestId('extension-home-toggle-all');
    if ((await toggleAfterOrganize.count()) > 0) {
      await toggleAfterOrganize.click();
    }
    await expect(
      sharedAfterOrganize.getByTestId(`extension-home-card-${TEAM_ID}:team-shared-team-daily-sync`),
    ).toHaveCount(0);
    await expect(
      sharedAfterOrganize.getByTestId(`extension-home-card-${TEAM_ID}:team-shared-client-handoff`),
    ).toBeVisible();

    if (process.platform !== 'darwin') {
      await page.getByTestId('titlebar-extensions-menu-trigger').click();
      await expect(
        page.getByTestId(`titlebar-extension-cmd-${TEAM_ID}-team-daily-sync`),
      ).toBeVisible();
      await expect(
        page.getByTestId(`titlebar-extension-cmd-${OFFICE_ID}-daily-sync`),
      ).toBeVisible();
      await page.keyboard.press('Escape');
    }

    const sectionOrder = await sharedAfterOrganize
      .locator('[data-testid^="extension-home-section-"]')
      .evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')));
    const teamIdx = sectionOrder.indexOf(`extension-home-section-${TEAM_ID}:team-shared`);
    const officeMoreIdx = sectionOrder.indexOf(`extension-home-section-${OFFICE_ID}:office-more`);
    expect(teamIdx).toBeGreaterThanOrEqual(0);
    expect(officeMoreIdx).toBeGreaterThanOrEqual(0);
    expect(teamIdx).toBeLessThan(officeMoreIdx);

    // 8. Reset to Default Home vs Restore Minimal vs Show Extension Entries
    settings = await openExtensionsSettings(page);
    await settings.getByTestId('home-layout-reset-code').click();
    await expect(settings.getByTestId('home-layout-status-code')).toContainText('Built-in default');
    await closeSettings(page);

    // Reset Default reverts ONLY layout; home cards and titlebar menu remain visible
    await expect(page.getByTestId('extension-home-hero')).toHaveCount(0);
    await expect(page.getByTestId('extension-home-sections')).toBeVisible();
    if (process.platform !== 'darwin') {
      await expect(page.getByTestId('titlebar-extensions-menu-trigger')).toBeVisible();
    }

    // Restore Minimal hides extension entries on Coder while preserving hidden/order prefs (Partner stays untouched!)
    settings = await openExtensionsSettings(page);
    await settings.getByTestId('home-minimal-enable-code').click();
    await expect(settings.getByTestId('home-minimal-badge-code')).toBeVisible();
    await expect(settings.getByTestId('organize-minimal-notice')).toBeVisible();
    await closeSettings(page);

    await expect(page.getByTestId('extension-home-hero')).toHaveCount(0);
    await expect(page.getByTestId('extension-home-sections')).toHaveCount(0);
    if (process.platform !== 'darwin') {
      await expect(page.getByTestId('titlebar-extensions-menu-trigger')).toHaveCount(0);
    }

    // Show Extension Entries restores hidden/order prefs while staying on default home until re-selected
    settings = await openExtensionsSettings(page);
    await settings.getByTestId('home-minimal-disable-code').click();
    await expect(settings.getByTestId('home-minimal-badge-code')).toHaveCount(0);
    await expect(settings.getByTestId('home-layout-status-code')).toContainText('Built-in default');
    await closeSettings(page);

    await expect(page.getByTestId('extension-home-hero')).toHaveCount(0);
    const restoredShared = page.getByTestId('extension-home-sections');
    await expect(restoredShared).toBeVisible();
    const restoredToggle = restoredShared.getByTestId('extension-home-toggle-all');
    if ((await restoredToggle.count()) > 0) {
      await restoredToggle.click();
    }
    // Hidden item & reordered group both survived Restore Minimal -> Show Extension Entries!
    await expect(
      restoredShared.getByTestId(`extension-home-card-${TEAM_ID}:team-shared-team-daily-sync`),
    ).toHaveCount(0);
    const restoredOrder = await restoredShared
      .locator('[data-testid^="extension-home-section-"]')
      .evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')));
    expect(restoredOrder.indexOf(`extension-home-section-${TEAM_ID}:team-shared`)).toBeLessThan(
      restoredOrder.indexOf(`extension-home-section-${OFFICE_ID}:office-more`),
    );

    // Zero sessions & zero external network requests across the entire static acceptance run
    expect(await countSessions(page)).toBe(0);
    expect(externalRequests).toEqual([]);
  } finally {
    await space.close();
    await fs.rm(archives.dir, { recursive: true, force: true });
  }
});

test('F157 T10: narrow window (520px/380px), 200% zoom, keyboard navigation, and accessible roles/labels', async () => {
  test.setTimeout(120_000);
  const archives = await buildThreeV7Samples();
  const space = await launchSpace(`f157-t10-a11y-${Date.now()}`);
  try {
    const { page, app } = space;
    const composer = page.getByTestId('composer-input');
    await expect(composer).toBeVisible({ timeout: 20_000 });

    await installAndEnablePack(page, archives.officeArchive);
    await installAndEnablePack(page, archives.devArchive);
    await installAndEnablePack(page, archives.teamArchive);

    // Apply office centered layout (with decorative brand image) to Partner for a11y + responsive checks
    const settings = await openExtensionsSettings(page);
    await settings.getByTestId(`home-layout-apply-partner-${OFFICE_ID}-office-centered`).click();
    await closeSettings(page);

    await page.getByRole('button', { name: 'Partner', exact: true }).click();
    await expect(page.getByTestId('extension-home-hero')).toBeVisible();

    // 1. Accessible roles, labels, and decorative brand image attributes
    const featuredRegion = page.getByTestId('extension-home-featured');
    const sharedRegion = page.getByTestId('extension-home-sections');
    await expect(featuredRegion).toHaveAttribute('aria-label', 'Featured tasks');
    await expect(sharedRegion).toHaveAttribute('aria-label', 'Extension tasks');
    const groupCount = await sharedRegion.locator('[role="group"][aria-labelledby]').count();
    expect(groupCount).toBeGreaterThan(0);

    const brandImg = page.getByTestId('extension-home-hero-brand-image');
    await expect(brandImg).toHaveAttribute('alt', '');
    await expect(brandImg).toHaveAttribute('aria-hidden', 'true');

    // 2. Keyboard navigation: Show all toggle (aria-expanded), Enter on card, and titlebar menu ArrowDown/Escape
    const toggleAll = sharedRegion.getByTestId('extension-home-toggle-all');
    await expect(toggleAll).toBeVisible();
    await expect(toggleAll).toHaveAttribute('aria-expanded', 'false');
    await toggleAll.focus();
    await page.keyboard.press('Enter');
    await expect(toggleAll).toHaveAttribute('aria-expanded', 'true');

    const teamCard = sharedRegion.getByTestId(
      `extension-home-card-${TEAM_ID}:team-shared-client-handoff`,
    );
    await expect(teamCard).toBeVisible();
    await teamCard.focus();
    await page.keyboard.press('Enter');
    await expect(composer).toContainText('请整理一份客户交接清单');

    if (process.platform !== 'darwin') {
      const menuTrigger = page.getByTestId('titlebar-extensions-menu-trigger');
      await expect(menuTrigger).toHaveAttribute('aria-haspopup', 'menu');
      await expect(menuTrigger).toHaveAttribute('aria-expanded', 'false');
      await menuTrigger.focus();
      await page.keyboard.press('Enter');
      await expect(menuTrigger).toHaveAttribute('aria-expanded', 'true');
      const dropdown = page.getByTestId('titlebar-extensions-menu-dropdown');
      await expect(dropdown).toHaveAttribute('role', 'menu');
      await page.keyboard.press('ArrowDown');
      const focusedIsMenuItem = await page.evaluate(
        () => document.activeElement?.getAttribute('role') === 'menuitem',
      );
      expect(focusedIsMenuItem).toBe(true);
      await page.keyboard.press('Escape');
      await expect(dropdown).toHaveCount(0);
      await expect(menuTrigger).toBeFocused();
    }

    // 3. Narrow widths (520px and 380px): collapse sidebar so the workspace fills the narrow window, verify zero horizontal overflow
    const sidebarToggle = page.getByTestId('partner-left-sidebar-toggle');
    await sidebarToggle.click();
    await expect(page.getByTestId('left-sidebar')).toHaveCount(0);
    const origBounds = await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (!win) return null;
      const bounds = win.getBounds();
      win.setMinimumSize(360, 500);
      return bounds;
    });
    try {
      for (const width of [520, 380]) {
        await app.evaluate(({ BrowserWindow }, targetWidth) => {
          const win = BrowserWindow.getAllWindows()[0];
          if (!win) return;
          const b = win.getBounds();
          win.setSize(targetWidth, b.height);
        }, width);
        await expect
          .poll(async () =>
            sharedRegion.evaluate((el) => ({
              overflow: el.scrollWidth > el.clientWidth + 2,
              clientWidth: Math.round(el.clientWidth),
            })),
          )
          .toMatchObject({ overflow: false });
        await expect(composer).toBeVisible();
      }
    } finally {
      if (origBounds) {
        await app.evaluate(({ BrowserWindow }, bounds) => {
          const win = BrowserWindow.getAllWindows()[0];
          win?.setBounds(bounds);
        }, origBounds);
      }
      await sidebarToggle.click();
    }

    // 4. 200% zoom via Electron webContents.setZoomFactor(2): composer & cards remain usable without horizontal overflow
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win?.webContents.setZoomFactor(2);
    });
    try {
      await expect(composer).toBeVisible();
      await expect(
        sharedRegion.evaluate((el) => el.scrollWidth <= el.clientWidth + 2),
      ).resolves.toBe(true);
      await featuredRegion
        .getByTestId(`extension-home-card-${OFFICE_ID}:office-featured-briefing`)
        .click();
      await expect(composer).toContainText('请整理一份结构清晰的项目简报');
    } finally {
      await app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0];
        win?.webContents.setZoomFactor(1);
      });
    }

    expect(await countSessions(page)).toBe(0);
  } finally {
    await space.close();
    await fs.rm(archives.dir, { recursive: true, force: true });
  }
});
