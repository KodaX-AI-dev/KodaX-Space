// Editing a deck by hand, end to end in the real window: start from a template, let the agent make
// the deck, then type, drag, resize, change numbers, add and reorder pages, undo, play and export.
// Only the model's choice of tool call is scripted.
import { expect, test, type Page } from '@playwright/test';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
import {
  createLocalSdkProvider,
  currentSdkSession,
  launchRealSdkSpace,
  waitSdkIdle,
} from './sdk-provider-fixture.js';

const SHOTS = path.join(process.cwd(), 'artifacts', 'partner-slides');
const COMMAND = process.platform === 'darwin' ? 'Meta' : 'Control';

test.setTimeout(120_000);

/** The place of an element on the 1280x720 canvas. */
async function placeOf(page: Page, id: string): Promise<{ x: number; y: number; w: number }> {
  const stage = page.getByTestId('slides-stage');
  const outer = (await stage.boundingBox())!;
  const inner = (await stage.locator(`[data-slide-element="${id}"]`).boundingBox())!;
  const scale = 1280 / outer.width;
  return {
    x: Math.round((inner.x - outer.x) * scale),
    y: Math.round((inner.y - outer.y) * scale),
    w: Math.round(inner.width * scale),
  };
}

async function dragBy(page: Page, x: number, y: number, dx: number, dy: number): Promise<void> {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 });
  await page.mouse.move(x + dx, y + dy, { steps: 4 });
  await page.mouse.up();
}

test('start from a template, then change the deck by hand and take it away', async () => {
  const provider = await createLocalSdkProvider();
  const { space, projectRoot } = await launchRealSdkSpace(
    `partner-slides-edit-${Date.now()}`,
    provider.url,
  );
  const { app, page } = space;
  provider.setProject(projectRoot);
  const failures: string[] = [];
  page.on('pageerror', (error) => failures.push(error.message));
  try {
    await mkdir(SHOTS, { recursive: true });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole('button', { name: 'Partner', exact: true }).click();

    // ---- a template
    await page.getByTestId('partner-templates-nav').click();
    const gallery = page.getByTestId('partner-templates');
    await expect(gallery.getByTestId('slide-template')).toHaveCount(8);
    await page.screenshot({ path: path.join(SHOTS, '10-templates.png') });
    await gallery.getByRole('button', { name: /Business review/ }).click();
    const preview = page.getByTestId('slide-template-preview');
    await preview.press('ArrowRight');
    await expect(preview.locator('[data-slide-page="p2"]').first()).toContainText('27.6M');
    await preview.getByRole('button', { name: 'Noir' }).click();
    await page.screenshot({ path: path.join(SHOTS, '11-template-preview.png') });
    await preview.getByRole('button', { name: 'Use this one' }).click();
    await expect(gallery).toHaveCount(0);
    const chip = page.getByTestId('slide-template-chip');
    await expect(chip).toContainText('Business review');
    const kinds = page.getByTestId('partner-kinds');
    await expect(kinds.getByRole('button', { name: 'Make slides' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.screenshot({ path: path.join(SHOTS, '12-template-home.png') });
    const composer = page.getByTestId('composer-input');
    await composer.fill('SLIDES_CREATE');
    await composer.press('Enter');

    const slides = page.getByTestId('slides-view');
    await expect(slides).toBeVisible({ timeout: 30_000 });
    const sessionId = await currentSdkSession(space);
    await waitSdkIdle(space, sessionId);
    // The request is shown as it was typed, with the name of the template and not its outline.
    const bubble = page.getByTestId('user-message-bubble');
    await expect(bubble.first()).toContainText('Template: Business review');
    await expect(bubble.first()).not.toContainText('slide_template');
    await expect(chip).toHaveCount(0);

    // ---- typing
    const stage = page.getByTestId('slides-stage');
    const element = (id: string) => stage.locator(`[data-slide-element="${id}"]`);
    const rail = slides.getByRole('navigation', { name: 'Pages' }).getByRole('list');
    const openPage = (number: number) =>
      rail.getByRole('button', { name: `Page ${number}`, exact: true }).click();
    await openPage(3);
    await element('title').dblclick();
    const field = page.getByTestId('slide-text-field');
    await expect(field).toBeFocused();
    await field.fill('电商连续三个月增长');
    await page.screenshot({ path: path.join(SHOTS, '13-typing.png') });
    // Clicking elsewhere keeps what was typed.
    await element('chart').click();
    await expect(field).toHaveCount(0);
    await expect(element('title')).toHaveText('电商连续三个月增长');
    // Escape keeps it too, and undo takes it back.
    await page.keyboard.press('Escape');
    await element('title').dblclick();
    await field.fill('不要了');
    await field.press('Escape');
    await expect(element('title')).toHaveText('不要了');
    await element('title').press(`${COMMAND}+z`);
    await expect(element('title')).toHaveText('电商连续三个月增长');

    // ---- dragging, with the title snapping back to the margin it came from
    const before = await placeOf(page, 'title');
    const box = (await element('title').boundingBox())!;
    await dragBy(page, box.x + 20, box.y + 12, 2, 40);
    const moved = await placeOf(page, 'title');
    expect(moved.x).toBe(before.x);
    expect(moved.y).toBeGreaterThan(before.y + 30);
    await element('title').press(`${COMMAND}+z`);
    expect((await placeOf(page, 'title')).y).toBe(before.y);
    await element('title').press(`${COMMAND}+Shift+z`);
    expect((await placeOf(page, 'title')).y).toBe(moved.y);
    await element('title').press('Shift+ArrowDown');
    expect((await placeOf(page, 'title')).y).toBe(moved.y + 20);

    // ---- resizing
    const handle = (await page.locator('[data-handle="e"]').boundingBox())!;
    await dragBy(page, handle.x + 5, handle.y + 5, -100, 0);
    expect((await placeOf(page, 'title')).w).toBeLessThan(before.w - 100);

    // ---- the format bar
    const format = page.getByTestId('slide-format-bar');
    await format.getByRole('button', { name: 'Text color' }).click();
    await page.getByTestId('slide-color-menu').getByRole('button', { name: 'Main color' }).click();
    await expect(element('title').locator('.slide-words')).toHaveCSS('color', 'rgb(132, 44, 64)');
    await page.screenshot({ path: path.join(SHOTS, '14-selected.png') });

    // ---- numbers, pasted the way a spreadsheet copies them
    await element('chart').dblclick();
    const data = page.getByTestId('slide-data');
    await expect(data.getByRole('textbox', { name: 'Row 2, column 1' })).toHaveValue('7 月');
    await data.getByRole('textbox', { name: 'Row 2, column 1' }).evaluate((node) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', '10 月\t1,200\t900\t300\n11 月\t1,100\t950\t310\n');
      node.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
      );
    });
    await expect(element('chart')).toContainText('1,200');
    await data.getByRole('textbox', { name: 'Row 2, column 2' }).fill('many');
    await data.getByRole('textbox', { name: 'Row 2, column 2' }).press('Enter');
    await expect(data).toContainText('not a number');
    await expect(element('chart')).toContainText('1,200');
    await data.getByRole('textbox', { name: 'Row 2, column 2' }).fill('1300');
    await data.getByRole('textbox', { name: 'Row 2, column 2' }).press('Enter');
    await expect(element('chart')).toContainText('1,300');
    await page.screenshot({ path: path.join(SHOTS, '15-numbers.png') });
    await data.getByRole('button', { name: 'Close' }).click();
    await element('chart').click();
    await format.getByRole('button', { name: 'More' }).click();
    await page.getByTestId('slide-more-menu').getByRole('button', { name: 'All settings' }).click();
    const settings = page.getByTestId('slide-inspector');
    await settings.getByRole('button', { name: 'Pie' }).click();
    await expect(element('chart')).toContainText('%');

    // ---- new things on the page
    const tools = page.getByTestId('slide-tools');
    await tools.getByRole('button', { name: 'Add text' }).click();
    await expect(field).toBeFocused();
    await field.fill('补充一句');
    await field.press(`${COMMAND}+Enter`);
    await expect(element('text-1')).toHaveText('补充一句');
    await tools.getByRole('button', { name: 'Add a shape' }).click();
    await page
      .getByTestId('slide-shape-menu')
      .getByRole('button', { name: 'Rounded rectangle' })
      .click();
    await expect(element('shape-1')).toBeVisible();
    await settings.getByRole('button', { name: 'Send to back' }).click();
    // Measured in centimetres, as in PowerPoint and WPS.
    await settings.getByRole('textbox', { name: 'Distance from the left' }).fill('2');
    await settings.getByRole('textbox', { name: 'Distance from the left' }).press('Enter');
    expect((await placeOf(page, 'shape-1')).x).toBe(76);
    await settings.getByRole('button', { name: 'Duplicate' }).click();
    await expect(element('shape-2')).toBeVisible();
    await settings.getByRole('button', { name: 'Delete' }).click();
    await expect(element('shape-2')).toHaveCount(0);
    // It lies under the chart now, out of reach on the page but not in the list.
    await settings.getByRole('tab', { name: 'Layers' }).click();
    const layer = page.getByTestId('slide-layers').getByRole('button', { name: 'shape 1' });
    await layer.click();
    await expect(page.getByTestId('slide-selection')).toHaveCount(1);
    await layer.press('Delete');
    await expect(element('shape-1')).toHaveCount(0);

    // ---- several at once
    await settings.getByRole('button', { name: 'Close' }).click();
    const both = [await placeOf(page, 'title'), await placeOf(page, 'text-1')] as const;
    // By its words: the chart covers the lower part of its box since it was moved down.
    const onWords = { position: { x: 14, y: 10 } };
    await element('title').click(onWords);
    // Shift is down first, as it is for a person: the tools step aside for what comes next.
    await page.keyboard.down('Shift');
    await element('text-1').click();
    await page.keyboard.up('Shift');
    await expect(page.getByTestId('slide-selection')).toHaveCount(2);
    await element('text-1').press('Shift+ArrowRight');
    expect((await placeOf(page, 'title')).x).toBe(both[0].x + 20);
    expect((await placeOf(page, 'text-1')).x).toBe(both[1].x + 20);
    await format.getByRole('button', { name: 'Position' }).click();
    await page
      .getByTestId('slide-place-menu')
      .getByRole('button', { name: 'Align to the left' })
      .click();
    expect((await placeOf(page, 'text-1')).x).toBe((await placeOf(page, 'title')).x);
    // A drag across the empty part takes everything it touches.
    const sheet = (await stage.boundingBox())!;
    await page.mouse.move(sheet.x - 12, sheet.y - 12);
    await page.mouse.down();
    await page.mouse.move(sheet.x + sheet.width / 2, sheet.y + sheet.height * 0.45, { steps: 5 });
    await page.mouse.up();
    expect(await page.getByTestId('slide-selection').count()).toBeGreaterThan(1);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('slide-selection')).toHaveCount(0);

    // ---- pages
    await expect(rail.getByRole('listitem')).toHaveCount(5);
    await slides.getByRole('button', { name: 'Add page' }).click();
    await page.screenshot({ path: path.join(SHOTS, '16-add-page.png') });
    await page.getByTestId('slide-add-page').getByRole('button', { name: 'Cards' }).click();
    await expect(rail.getByRole('listitem')).toHaveCount(6);
    await expect(element('heading-1')).toBeVisible();
    await rail.getByRole('button', { name: 'Page 4', exact: true }).press('Alt+ArrowUp');
    await expect(rail.locator('[aria-current="true"]')).toHaveAccessibleName('Page 3');
    await expect(stage.locator('[data-slide-element="heading-1"]')).toBeVisible();
    await page
      .getByTestId('right-sidebar')
      .getByRole('button', { name: 'Settings', exact: true })
      .click();
    await page.getByRole('textbox', { name: 'Speaker notes' }).fill('先讲左边这张');
    await settings.getByRole('button', { name: 'Close' }).click();

    // ---- all of it is one version, next to the agent's
    const versions = page.getByTestId('slide-history').getByRole('button');
    const history = page.getByTestId('right-sidebar').getByRole('button', { name: 'Versions' });
    await history.click();
    await expect(versions).toHaveCount(2);
    await expect(versions.first()).toContainText('Changed by hand');
    await expect(versions.last()).toContainText('First draft');
    await page.screenshot({ path: path.join(SHOTS, '18-history.png') });
    await page.keyboard.press('Escape');

    // ---- the whole window, with the agent at hand; its change keeps the hand edits
    await page.getByTestId('slide-expand').click();
    await expect(page.getByTestId('partner-workspace')).toBeHidden();
    await expect(settings).toBeVisible();
    await openPage(4);
    await element('title').click(onWords);
    await page.getByTestId('ask-agent').click();
    const ask = page.getByTestId('slide-ask');
    await expect(ask).toHaveAttribute('placeholder', 'Ask AI to change: title…');
    await page.screenshot({ path: path.join(SHOTS, '19-expanded.png') });
    await ask.fill('SLIDES_SHORTER');
    await ask.press('Enter');
    await expect(element('title')).toHaveText('电商连续增长', { timeout: 30_000 });
    await waitSdkIdle(space, sessionId);
    await expect(element('text-1')).toHaveText('补充一句');
    // The answer is in the conversation, one click away.
    await page.getByRole('button', { name: 'See it' }).click();
    await expect(page.getByTestId('partner-workspace')).toBeVisible();
    await expect(bubble.last()).toContainText('Page 4, title');

    // ---- its version can be left again
    await history.click();
    await expect(versions).toHaveCount(3);
    await versions.nth(1).click();
    await expect(element('title')).toHaveCount(0);
    await expect(stage).toContainText('电商连续三个月增长');
    await slides.getByRole('button', { name: 'Go back to this version' }).click();
    await expect(element('title')).toHaveText('电商连续三个月增长');
    await history.click();
    await expect(versions).toHaveCount(4);
    await page.keyboard.press('Escape');

    // ---- closer, and back to fitting
    const zoom = slides.getByRole('button', { name: 'Zoom', exact: true });
    const fitted = (await stage.boundingBox())!.width;
    await zoom.click();
    await page.getByTestId('slide-zoom-menu').getByRole('button', { name: '100%' }).click();
    await expect(zoom).toHaveText('100%');
    expect(Math.round((await stage.boundingBox())!.width)).toBe(1280);
    await zoom.click();
    await page
      .getByTestId('slide-zoom-menu')
      .getByRole('button', { name: 'Fit the window' })
      .click();
    await expect.poll(async () => (await stage.boundingBox())!.width).toBe(fitted);

    // ---- on the whole screen
    // Real full screen would bring the hidden test window up on this computer.
    await page.evaluate(() => {
      Element.prototype.requestFullscreen = () => Promise.reject(new Error('not in this test'));
    });
    await slides.getByRole('button', { name: 'Play' }).click();
    const show = page.getByTestId('slide-show');
    await expect(show.locator('[data-slide-page]')).toContainText('电商连续三个月增长');
    await page.screenshot({ path: path.join(SHOTS, '17-show.png') });
    await show.press('ArrowRight');
    await show.press('Escape');
    await expect(show).toHaveCount(0);
    await expect(rail.locator('[aria-current="true"]')).toHaveAccessibleName('Page 5');

    // ---- the files
    const saveTo = async (name: string): Promise<string> => {
      const target = path.join(space.testDataDir, name);
      await app.evaluate(({ dialog }, filePath) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath });
      }, target);
      return target;
    };
    const sizeOf = async (target: string): Promise<number> =>
      (await readFile(target).catch(() => Buffer.alloc(0))).length;
    const pptx = await saveTo('edited.pptx');
    const takeAway = async (kind: string): Promise<void> => {
      await page.getByTestId('right-sidebar').getByRole('button', { name: 'Export' }).click();
      await page.getByTestId('slide-export').getByRole('button', { name: kind }).click();
    };
    await takeAway('PowerPoint');
    await expect.poll(() => sizeOf(pptx)).toBeGreaterThan(0);
    const zip = await JSZip.loadAsync(await readFile(pptx));
    const slide = async (number: number): Promise<string> =>
      zip.file(`ppt/slides/slide${number}.xml`)!.async('string');
    expect(await slide(3)).toContain('name="heading-1"');
    expect(await slide(4)).toContain('电商连续三个月增长');
    expect(await slide(4)).toContain('补充一句');
    const pdf = await saveTo('edited.pdf');
    await takeAway('PDF');
    await expect.poll(() => sizeOf(pdf), { timeout: 30_000 }).toBeGreaterThan(0);
    const printed = (await readFile(pdf)).toString('latin1');
    expect(printed.startsWith('%PDF')).toBe(true);
    expect(printed.match(/\/Type\s*\/Page\b/g)).toHaveLength(6);
    // 1280x720 CSS pixels in points: every page is a slide, not a sheet of paper.
    expect(printed).toMatch(/\/MediaBox\s*\[0 0 960 540\]/);
    expect(failures).toEqual([]);
  } finally {
    await space.close();
    await provider.close();
  }
});
