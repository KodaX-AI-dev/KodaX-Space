// A table edited where it stands, in the real window: words marked inside a cell, joined cells, rows
// of their own height, and the menu of the right button. Only the model's tool calls are scripted.
import { expect, test } from '@playwright/test';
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

test('cells are written in, marked, joined, split and made taller on the page', async () => {
  const provider = await createLocalSdkProvider();
  const { space, projectRoot } = await launchRealSdkSpace(
    `partner-slides-table-${Date.now()}`,
    provider.url,
  );
  const { app, page } = space;
  provider.setProject(projectRoot);
  page.setDefaultTimeout(8_000);
  const failures: string[] = [];
  page.on('pageerror', (error) => failures.push(error.message));
  const shot = (name: string): Promise<Buffer> =>
    page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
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
    const stage = page.getByTestId('slides-stage');
    const element = (id: string) => stage.locator(`[data-slide-element="${id}"]`);
    const bar = page.getByTestId('slide-format-bar');
    const field = page.getByTestId('slide-text-field');
    const table = page.getByTestId('slide-table-field');
    const cell = (row: number, column: number) => table.locator(`[data-cell="${row}:${column}"]`);
    const words = (row: number, column: number) => cell(row, column).locator('.slide-words');
    const inCell = (row: number, column: number) => cell(row, column).getByRole('textbox');
    const pressed = (name: string): Promise<void> =>
      bar.getByRole('button', { name: new RegExp(`^${name}( |$)`) }).click();
    const middle = async (row: number, column: number): Promise<{ x: number; y: number }> => {
      const box = (await cell(row, column).boundingBox())!;
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const drag = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: 6 });
      await page.mouse.up();
    };

    await page.getByTestId('slide-tools').getByRole('button', { name: 'Add a table' }).click();
    await page
      .getByTestId('slide-table-size')
      .getByRole('button', { name: '4 rows, 4 columns' })
      .click();
    await expect(inCell(0, 0)).toBeFocused();
    const typed =
      '渠道|三季度|||门店|1,246 万|−4.3%|回升|电商|1,019 万|+21%|投放|合计|2,760 万|+6.2%|达标';
    for (const word of typed.split('|')) {
      await page.keyboard.type(word);
      if (word !== '达标') await page.keyboard.press('Tab');
    }
    await expect(cell(3, 3)).toHaveText('达标');
    await expect(cell(1, 1)).toHaveText('1,246 万');

    // A press in another cell goes on as marking its words, as in any text.
    const own = (await words(2, 0).locator('span').boundingBox())!;
    const height = own.y + own.height / 2;
    await drag({ x: own.x + 1, y: height }, { x: own.x + own.width - 1, y: height });
    expect(await page.evaluate(() => window.getSelection()!.toString())).toBe('电商');

    // ---- a few words of a cell look different, whatever else is done to it
    const spot = (await words(1, 1).locator('span').boundingBox())!;
    await page.mouse.click(spot.x + spot.width / 2, spot.y + spot.height / 2);
    await expect(inCell(1, 1)).toBeFocused();
    await inCell(1, 1).press('Home');
    for (let step = 0; step < 5; step += 1) await inCell(1, 1).press('Shift+ArrowRight');
    await pressed('Bold');
    await pressed('Text color');
    await page.getByTestId('slide-color-menu').getByRole('button', { name: 'Highlight' }).click();
    await expect(inCell(1, 1)).toBeFocused();
    await expect(inCell(1, 1).locator('span')).toHaveText(['1,246', ' 万']);
    await expect(inCell(1, 1).locator('span').first()).toHaveCSS('font-weight', '700');
    await expect(inCell(1, 1).locator('span').last()).toHaveCSS('font-weight', '400');
    await shot('40-cell-words');
    // Dragging over the words of the cell one is in marks them; a double press takes a word.
    await inCell(1, 1).press('End');
    await page.keyboard.type('元');
    await page.mouse.dblclick(spot.x + spot.width / 2 - 20, spot.y + spot.height / 2);
    await expect(inCell(1, 1)).toBeFocused();
    expect(await page.evaluate(() => window.getSelection()!.toString().trim())).not.toBe('');
    // The arrows go from cell to cell at the ends of the words.
    await inCell(1, 1).press('ArrowDown');
    await expect(inCell(2, 1)).toBeFocused();
    await inCell(2, 1).press('ArrowRight');
    await expect(inCell(2, 2)).toBeFocused();
    await expect(cell(1, 1)).toHaveText('1,246 万元');
    await expect(words(1, 1).locator('span')).toHaveText(['1,246', ' 万元']);
    // One cell alone gets a size and a typeface.
    const plain = await words(2, 1).evaluate((node) => getComputedStyle(node).fontSize);
    await pressed('Larger');
    const larger = await words(2, 2).evaluate((node) => getComputedStyle(node).fontSize);
    expect(parseFloat(larger)).toBeGreaterThan(parseFloat(plain));
    await expect(words(2, 1)).toHaveCSS('font-size', plain);

    // ---- cells marked with the pointer are joined, and what is in them stays
    await drag(await middle(0, 1), await middle(0, 3));
    await expect(table.locator('[data-picked="true"]')).toHaveCount(3);
    // The tools stay in one row, so that they hide little of the page.
    expect((await bar.boundingBox())!.height).toBeLessThan(48);
    await shot('41-several');
    await pressed('Merge cells');
    await expect(cell(0, 1)).toHaveAttribute('colspan', '3');
    await expect(inCell(0, 1)).toBeFocused();
    await expect(cell(0, 1)).toHaveText('三季度');
    await expect(inCell(0, 1)).toHaveCSS('text-align', 'center');
    await drag(await middle(1, 3), await middle(2, 3));
    await pressed('Merge cells');
    await expect(cell(1, 3)).toHaveAttribute('rowspan', '2');
    await expect(cell(1, 3).locator('.slide-line')).toHaveText(['回升', '投放']);
    await shot('42-joined');
    // Tab passes over what lies under them.
    await inCell(1, 3).press('Tab');
    await expect(inCell(2, 0)).toBeFocused();
    await inCell(2, 0).press('Tab');
    await inCell(2, 1).press('Tab');
    await inCell(2, 2).press('Tab');
    await expect(inCell(3, 0)).toBeFocused();

    // ---- the menu of the right button is about the cell under the pointer
    const menu = page.getByTestId('slide-menu');
    await cell(1, 3).click({ button: 'right' });
    await expect(menu.getByRole('button', { name: 'Split cell' })).toBeVisible();
    await shot('43-menu');
    await menu.getByRole('button', { name: 'Insert row below' }).click();
    await expect(table.locator('tr')).toHaveCount(5);
    await expect(inCell(3, 3)).toBeFocused();
    await expect(cell(1, 3)).toHaveAttribute('rowspan', '2');
    await cell(3, 0).click({ button: 'right' });
    await menu.getByRole('button', { name: 'Delete row' }).click();
    await expect(table.locator('tr')).toHaveCount(4);

    // ---- one row taller; the others keep their height and the table grows
    const tall = async (row: number): Promise<number> =>
      (await table.locator('tr').nth(row).boundingBox())!.height;
    const [first, third] = [await tall(0), await tall(2)];
    const line = (await page.locator('[data-handle="row-1"]').boundingBox())!;
    const from = { x: line.x + 40, y: line.y + line.height / 2 };
    await drag(from, { x: from.x, y: from.y + 20 });
    expect(Math.abs((await tall(0)) - first - 20)).toBeLessThan(3);
    expect(Math.abs((await tall(2)) - third)).toBeLessThan(2);
    await cell(0, 0).click();
    await pressed('Align');
    await page.getByTestId('slide-align-menu').getByRole('button', { name: 'Top' }).click();
    await expect(cell(0, 0)).toHaveCSS('vertical-align', 'top');
    await shot('44-taller');
    await pressed('Rows and columns');
    await page
      .getByTestId('slide-table-menu')
      .getByRole('button', { name: 'Even row heights' })
      .click();
    expect(Math.abs((await tall(0)) - (await tall(2)))).toBeLessThan(3);

    // ---- what is typed is kept when a whole row is chosen, and split cells come back
    await cell(3, 0).click();
    await inCell(3, 0).press('End');
    await page.keyboard.type('数');
    await stage.getByRole('button', { name: 'Row 2', exact: true }).click();
    await expect(cell(3, 0)).toHaveText('合计数');
    await cell(1, 3).click();
    await pressed('Split cell');
    await expect(cell(2, 3)).toHaveCount(1);
    await expect(inCell(1, 3)).toBeFocused();
    await field.press(`${COMMAND}+z`);
    await expect(cell(1, 3)).toHaveAttribute('rowspan', '2');
    await field.press('Escape');
    await expect(table).toHaveCount(0);
    await expect(element('table-1').locator('td[rowspan="2"]')).toHaveCount(1);
    await shot('45-table-done');

    const target = path.join(space.testDataDir, 'table.pptx');
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, target);
    await page.getByTestId('right-sidebar').getByRole('button', { name: 'Export' }).click();
    await page.getByTestId('slide-export').getByRole('button', { name: 'PowerPoint' }).click();
    const read = async (): Promise<Buffer> => readFile(target).catch(() => Buffer.alloc(0));
    await expect.poll(async () => (await read()).length).toBeGreaterThan(0);
    const slide = (await JSZip.loadAsync(await read())).file('ppt/slides/slide1.xml')!;
    const xml = await slide.async('string');
    expect(xml).toContain('gridSpan="3"');
    expect(xml).toContain('rowSpan="2"');
    expect(xml).toMatch(/<a:r><a:rPr[^>]* b="1"[^>]*>(?:(?!<\/a:r>).)*<a:t>1,246<\/a:t>/s);
    expect(failures).toEqual([]);
  } finally {
    await space.close();
    await provider.close();
  }
});
