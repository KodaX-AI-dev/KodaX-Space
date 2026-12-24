// Whole pages and the whole deck: pick several pages, leave some out of the show, see all of them at
// once, replace words everywhere and check the layout. Only the model's tool calls are scripted.
import { expect, test } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import {
  createLocalSdkProvider,
  currentSdkSession,
  launchRealSdkSpace,
  waitSdkIdle,
} from './sdk-provider-fixture.js';

const SHOTS = path.join(process.cwd(), 'artifacts', 'partner-slides');
const COMMAND = process.platform === 'darwin' ? 'Meta' : 'Control';

test.setTimeout(120_000);

test('arrange pages, leave some out, replace words everywhere and check the layout', async () => {
  const provider = await createLocalSdkProvider();
  const { space, projectRoot } = await launchRealSdkSpace(
    `partner-slides-pages-${Date.now()}`,
    provider.url,
  );
  const { page } = space;
  provider.setProject(projectRoot);
  const failures: string[] = [];
  page.on('pageerror', (error) => failures.push(error.message));
  try {
    await mkdir(SHOTS, { recursive: true });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole('button', { name: 'Partner', exact: true }).click();
    const composer = page.getByTestId('composer-input');
    await composer.fill('SLIDES_CREATE');
    await composer.press('Enter');
    const slides = page.getByTestId('slides-view');
    await expect(slides).toBeVisible({ timeout: 30_000 });
    await waitSdkIdle(space, await currentSdkSession(space));
    // Beside the conversation the keys are the deck's own while someone is in it.
    const find = page.getByTestId('slide-find');
    await page
      .getByTestId('slides-stage')
      .locator('[data-slide-element="title"]')
      .click({ position: { x: 14, y: 10 } });
    await page.keyboard.press(`${COMMAND}+f`);
    await expect(find.getByRole('textbox', { name: 'Find' })).toBeFocused();
    await expect(page.getByTestId('transcript-search-bar')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(find).toHaveCount(0);
    await page.getByTestId('slide-expand').click();

    const rail = slides.getByRole('navigation', { name: 'Pages' });
    const stage = page.getByTestId('slides-stage');
    const element = (id: string) => stage.locator(`[data-slide-element="${id}"]`);
    const sheet = (number: number) =>
      rail.getByRole('button', { name: `Page ${number}`, exact: true });
    const menu = page.getByTestId('slide-menu');
    const titles = () =>
      rail
        .locator('[data-slide-page]')
        .evaluateAll((pages) =>
          pages.map((item) => item.querySelector('.slide-words')?.textContent ?? ''),
        );
    const before = await titles();
    expect(before).toHaveLength(5);

    // ---- two pages at once, by the right mouse button and by the keys
    await sheet(2).click();
    await sheet(3).click({ modifiers: ['Shift'] });
    await expect(rail.locator('[data-picked="true"]')).toHaveCount(2);
    await sheet(3).click({ button: 'right' });
    await menu.getByRole('button', { name: 'Leave out when presenting' }).click();
    await expect(rail.locator('[data-skipped="true"]')).toHaveCount(2);
    await sheet(4).click();
    await sheet(4).press(`${COMMAND}+c`);
    await sheet(5).click();
    await sheet(5).press(`${COMMAND}+v`);
    await expect.poll(titles).toEqual([...before, before[3]]);
    await expect(rail.locator('[aria-current="true"]')).toHaveAccessibleName('Page 6');
    await sheet(6).press('Delete');
    await expect.poll(titles).toEqual(before);

    // ---- all of them at once, the last one dragged to the front
    await rail.getByRole('button', { name: 'All pages' }).click();
    await expect(stage).toBeHidden();
    await sheet(5).dragTo(sheet(1), { targetPosition: { x: 10, y: 30 } });
    await expect.poll(titles).toEqual([before[4], ...before.slice(0, 4)]);
    await page.screenshot({ path: path.join(SHOTS, '50-all-pages.png') });
    await sheet(1).press(`${COMMAND}+a`);
    await expect(rail.locator('[data-picked="true"]')).toHaveCount(5);
    await sheet(2).dblclick();
    await expect(stage).toBeVisible();

    // ---- the show goes from the second page past the two that are left out
    // Real full screen would bring the hidden test window up on this computer.
    await page.evaluate(() => {
      Element.prototype.requestFullscreen = () => Promise.reject(new Error('not in this test'));
    });
    await sheet(2).press('Escape');
    await slides.getByRole('button', { name: 'Where to start' }).click();
    await page
      .getByTestId('slide-play-menu')
      .getByRole('button', { name: /first page/ })
      .click();
    const show = page.getByTestId('slide-show');
    await expect(show).toContainText('1 / 5');
    await show.press('ArrowRight');
    await expect(show).toContainText('2 / 5');
    await show.press('ArrowRight');
    await expect(show).toContainText('5 / 5');
    await show.press('Escape');

    // ---- one word for another, everywhere
    await page.keyboard.press(`${COMMAND}+f`);
    await find.getByRole('textbox', { name: 'Find' }).fill('电商');
    const count = page.getByTestId('slide-find-count');
    await expect(count).toHaveText(/^\d+ of \d+$/);
    await find.getByRole('textbox', { name: 'Replace with' }).fill('线上');
    await page.screenshot({ path: path.join(SHOTS, '51-find.png') });
    await find.getByRole('button', { name: 'Replace all' }).click();
    await expect(count).toHaveText('Nothing found');
    await expect(rail).not.toContainText('电商');
    await expect(rail).toContainText('线上');
    await find.getByRole('button', { name: 'Close' }).click();
    await page.keyboard.press(`${COMMAND}+z`);
    await expect(rail).toContainText('电商');

    // ---- a title pushed off the page is found, and the way back to it is one press
    await sheet(5).click();
    await element('title').click({ position: { x: 14, y: 10 } });
    const settings = page.getByTestId('slide-inspector');
    await settings.getByRole('textbox', { name: 'From the left' }).fill('32');
    await settings.getByRole('textbox', { name: 'From the left' }).press('Enter');
    await sheet(1).click();
    await page
      .getByTestId('right-sidebar')
      .getByRole('button', { name: 'More', exact: true })
      .click();
    await page
      .getByTestId('deck-more-menu')
      .getByRole('button', { name: /layout/ })
      .click();
    const check = page.getByTestId('slide-check');
    await expect(check.getByRole('listitem')).toHaveCount(1);
    await expect(check).toContainText('Part of it is off the page');
    await check.getByRole('listitem').getByRole('button').click();
    await expect(rail.locator('[aria-current="true"]')).toHaveAccessibleName('Page 5');
    await expect(page.getByTestId('slide-selection')).toHaveCount(1);
    await page.screenshot({ path: path.join(SHOTS, '52-check.png') });
    expect(failures).toEqual([]);
  } finally {
    await space.close();
    await provider.close();
  }
});
