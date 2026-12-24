// Working on a deck together with the agent, in the real window: pages appear one after another,
// comments go to the agent and come back answered, and the deck is presented. Only the model's
// choice of tool calls is scripted.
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

test('watch a deck being made, comment on it, arrange it and present it', async () => {
  const provider = await createLocalSdkProvider();
  const { space, projectRoot } = await launchRealSdkSpace(
    `partner-slides-agent-${Date.now()}`,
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
    // ---- the look is chosen between asking and making
    await page.getByTestId('partner-kinds').getByRole('button', { name: 'Make slides' }).click();
    await expect(composer).toHaveText('');
    await composer.fill('SLIDES_PAGES');
    await composer.press('Enter');
    const picker = page.getByTestId('slide-template-picker');
    await expect(picker.getByRole('radio')).toHaveCount(8);
    await expect(picker.locator('[data-slide-page]').first()).toContainText('SLIDES_PAGES');
    await expect(page.getByTestId('sidebar-session-row')).toHaveCount(0);
    await picker.getByRole('radio', { name: 'Portfolio' }).click();
    await page.screenshot({ path: path.join(SHOTS, '18-picker.png') });
    await picker.getByRole('button', { name: 'Make it like this' }).click();
    // The deck has its place beside the conversation before there is a page of it.
    const starting = page.getByTestId('slides-starting');
    await expect(starting).toContainText('SLIDES_PAGES', { timeout: 15_000 });
    await expect(starting.getByRole('status')).toContainText('planning the pages');
    await page.screenshot({ path: path.join(SHOTS, '19-starting.png') });
    await expect(composer).toBeFocused();

    // ---- the outline comes first, and is the user's to change
    const outline = page.getByTestId('slides-outline');
    const start = outline.getByRole('button', { name: 'Start making it' });
    await expect(start).toBeEnabled({ timeout: 30_000 });
    await expect(starting).toHaveCount(0);
    await expect(outline.getByTestId('slide-plan')).toHaveCount(4);
    const titles = () =>
      outline
        .getByRole('textbox', { name: /^Title of page/ })
        .evaluateAll((fields) => fields.map((field) => (field as HTMLTextAreaElement).value));
    const [cover, second, third, fourth, fifth] = await titles();
    await outline.getByRole('textbox', { name: 'Title of page 2' }).fill('A title of my own');
    await outline.getByRole('textbox', { name: 'Title of page 2' }).press('Enter');
    await outline.getByRole('button', { name: 'Move page 4 up' }).click();
    await outline.getByRole('button', { name: 'Add a page after page 4' }).click();
    await page.getByTestId('slide-add-page').getByRole('button', { name: 'One sentence' }).click();
    await page.keyboard.type('One more thing');
    await page.keyboard.press('Enter');
    await outline.getByRole('button', { name: 'Delete page 6' }).click();
    await expect
      .poll(titles)
      .toEqual([cover, 'A title of my own', fourth, third, 'One more thing']);
    // The page just deleted comes back with undo, and goes again.
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
    await expect.poll(titles).toContain(fifth);
    await outline.getByRole('button', { name: 'Delete page 6' }).click();
    expect(second).not.toBe('A title of my own');
    await expect(page.getByTestId('slide-view-chip')).toHaveText('The outline is open');
    await expect(page.getByTestId('slide-export')).toHaveCount(0);
    await page.screenshot({ path: path.join(SHOTS, '19b-outline.png') });
    await start.click();

    // ---- page by page
    const slides = page.getByTestId('slides-view');
    await expect(slides).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('partner-detail-tabs').getByRole('tab')).toHaveCount(1);
    expect(provider.requests[0]).toContain('style "gallery"');
    const rail = slides.getByRole('navigation', { name: 'Pages' });
    const pages = rail.getByRole('button', { name: /^Page \d+$/ });
    const coming = rail.getByTestId('slide-coming');
    const notice = page.getByTestId('slide-notice');
    await expect(notice).toContainText(/^Page 2 of 5/);
    await expect(coming).toHaveCount(4);
    await expect(rail.getByTestId('slide-agent-badge')).toHaveText('AI');
    await page.screenshot({ path: path.join(SHOTS, '20-making.png') });
    // The newest page is the one on the desk.
    await expect(pages).toHaveCount(3, { timeout: 20_000 });
    await expect(rail.locator('[aria-current="true"]')).toHaveAccessibleName('Page 3');
    // Going back to an earlier one stops that, until it is taken up again.
    await pages.first().click();
    await expect(pages).toHaveCount(4, { timeout: 20_000 });
    await expect(rail.locator('[aria-current="true"]')).toHaveAccessibleName('Page 1');
    await notice.getByRole('button', { name: 'Follow' }).click();
    await expect(pages).toHaveCount(5, { timeout: 20_000 });
    await expect(coming).toHaveCount(0);
    await expect(rail.locator('[aria-current="true"]')).toHaveAccessibleName('Page 5');
    await expect(page.getByText('Done, 5 pages.')).toBeVisible();
    const sessionId = await currentSdkSession(space);
    await waitSdkIdle(space, sessionId);
    // All of it is one version to the person who asked for it.
    await page.getByTestId('right-sidebar').getByRole('button', { name: 'Versions' }).click();
    await expect(page.getByTestId('slide-history').getByRole('button')).toHaveCount(1);
    await expect(page.getByTestId('slide-history')).toContainText('First draft');
    await page.keyboard.press('Escape');

    // ---- a comment about what is drawn around, answered where it was made
    await page.getByTestId('slide-expand').click();
    await rail.getByRole('button', { name: 'Page 3', exact: true }).click();
    const stage = page.getByTestId('slides-stage');
    const element = (id: string) => stage.locator(`[data-slide-element="${id}"]`);
    const tools = page.getByTestId('slide-tools');
    await tools.getByRole('button', { name: 'Add a comment' }).click();
    const marks = page.getByTestId('slide-mark-tools');
    await marks.getByRole('button', { name: 'Pen' }).click();
    const title = (await element('title').boundingBox())!;
    const loop = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
      [0, 0],
    ] as const;
    await page.mouse.move(title.x - 6, title.y - 6);
    await page.mouse.down();
    for (const [x, y] of loop)
      await page.mouse.move(
        title.x - 6 + x * (title.width + 12),
        title.y - 6 + y * (title.height + 12),
        { steps: 4 },
      );
    await page.mouse.up();
    // The words can be typed right after the line.
    await expect(page.getByTestId('slide-comment-text')).toBeFocused();
    await page.keyboard.type('太长了，一行说完');
    await page.screenshot({ path: path.join(SHOTS, '21-comment.png') });
    await page.getByRole('button', { name: 'Keep for later' }).click();
    await marks.getByRole('button', { name: 'Stop commenting' }).click();
    const pin = page.getByTestId('slide-comment-pin');
    await expect(pin).toHaveAttribute('data-answered', 'false');
    await expect(notice).toContainText('Comments for AI: 1');
    await notice.getByRole('button', { name: 'Send to AI' }).click();
    await expect(pin).toHaveAttribute('data-asked', 'true');
    await expect(element('title')).toHaveText('电商连续增长', { timeout: 30_000 });
    await expect(pin).toHaveAttribute('data-answered', 'true');
    await waitSdkIdle(space, sessionId);
    expect(provider.requests.at(-1)).toContain('1. Page 3 what I circled: title: 太长了，一行说完');
    await pin.click();
    await expect(page.getByTestId('slide-comment')).toContainText('标题改短了');
    await page.screenshot({ path: path.join(SHOTS, '22-answered.png') });
    // Saying more is sent with Return, and answered in the same place.
    await page.getByTestId('slide-comment-text').fill('再短一点');
    await page.getByTestId('slide-comment-text').press('Enter');
    await expect(page.getByTestId('slide-comment')).toContainText('AI is working on it');
    await expect(page.getByTestId('slide-comment').getByRole('listitem')).toHaveCount(4, {
      timeout: 30_000,
    });
    await waitSdkIdle(space, sessionId);
    await page.getByTestId('slide-comment').getByRole('button', { name: 'Done, remove' }).click();
    await expect(pin).toHaveCount(0);

    // ---- a table by pointing at its size, and the menu of the right mouse button
    await tools.getByRole('button', { name: 'Add a table' }).click();
    await page
      .getByTestId('slide-table-size')
      .getByRole('button', { name: '2 rows, 4 columns' })
      .click();
    await expect(element('table-1').locator('td')).toHaveCount(8);
    // It is typed into at once; Escape leaves the cells and keeps the table picked.
    await page.keyboard.press('Escape');
    const menu = page.getByTestId('slide-menu');
    const choose = async (id: string, name: string): Promise<void> => {
      await element(id).click({ button: 'right', position: { x: 14, y: 8 } });
      await menu.getByRole('button', { name, exact: true }).click();
    };
    await element('table-1').click({ button: 'right', position: { x: 14, y: 8 } });
    await page.screenshot({ path: path.join(SHOTS, '23-menu.png') });
    await menu.getByRole('button', { name: 'Delete table', exact: true }).click();
    await expect(element('table-1')).toHaveCount(0);
    await tools.getByRole('button', { name: 'Add a shape' }).click();
    await page.getByTestId('slide-shape-menu').getByRole('button', { name: 'Star' }).click();
    await expect(element('shape-1')).toBeVisible();

    // ---- turning it by the handle below, a quarter to the left
    const turn = (await page.locator('[data-handle="turn"]').boundingBox())!;
    const star = (await element('shape-1').boundingBox())!;
    await page.mouse.move(turn.x + 6, turn.y + 6);
    await page.mouse.down();
    await page.mouse.move(star.x + star.width + 60, star.y + star.height / 2, { steps: 6 });
    await page.mouse.up();
    const settings = page.getByTestId('slide-inspector');
    await expect(settings.getByRole('textbox', { name: 'Rotation' })).toHaveValue('-90');
    await page.screenshot({ path: path.join(SHOTS, '24-turned.png') });

    // ---- a group moves as one; what is locked does not move at all
    await element('title').click({ modifiers: ['Shift'], position: { x: 14, y: 10 } });
    await expect(page.getByTestId('slide-selection')).toHaveCount(2);
    await element('title').press(`${COMMAND}+g`);
    await page.keyboard.press('Escape');
    await element('shape-1').click();
    await expect(page.getByTestId('slide-selection')).toHaveCount(2);
    const left = async (id: string): Promise<number> => (await element(id).boundingBox())!.x;
    const before = [await left('title'), await left('shape-1')] as const;
    await page.keyboard.press('Shift+ArrowRight');
    expect(await left('title')).toBeGreaterThan(before[0] + 5);
    expect(await left('shape-1')).toBeGreaterThan(before[1] + 5);
    await page.keyboard.press(`${COMMAND}+Shift+g`);
    await page.keyboard.press('Escape');
    await choose('title', 'Lock');
    const held = await left('title');
    await element('title').press('Shift+ArrowRight');
    await element('title').press('Delete');
    expect(await left('title')).toBe(held);

    // ---- presenting, with the notes at hand
    await page.keyboard.press('Escape');
    await settings.getByRole('textbox', { name: 'Speaker notes' }).fill('先讲电商');
    await settings.getByRole('button', { name: 'Dark' }).click();
    // Real full screen would bring the hidden test window up on this computer.
    await page.evaluate(() => {
      Element.prototype.requestFullscreen = () => Promise.reject(new Error('not in this test'));
    });
    await slides.getByRole('button', { name: 'Play' }).click();
    const show = page.getByTestId('slide-show');
    await expect(show).toContainText('电商连续增长');
    await show.press('n');
    await expect(page.getByTestId('slide-show-notes')).toHaveText('先讲电商');
    await page.waitForTimeout(1500);
    await page.screenshot({ path: path.join(SHOTS, '25-show.png') });
    await show.getByRole('button', { name: 'Next page' }).click();
    await expect(show).toContainText('4 / 5');
    await show.getByRole('button', { name: 'End the show' }).click();
    await expect(show).toHaveCount(0);
    await expect(rail.locator('[aria-current="true"]')).toHaveAccessibleName('Page 4');
    expect(failures).toEqual([]);
  } finally {
    await space.close();
    await provider.close();
  }
});
