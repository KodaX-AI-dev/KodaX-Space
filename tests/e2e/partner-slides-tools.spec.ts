// The tools that come to what is picked, and typing right on the page: words, cells and pictures,
// in the real window. Only the model's choice of tool calls is scripted.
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

test('the tools sit over what is picked; words and cells are changed where they stand', async () => {
  const provider = await createLocalSdkProvider();
  const { space, projectRoot } = await launchRealSdkSpace(
    `partner-slides-tools-${Date.now()}`,
    provider.url,
  );
  const { app, page } = space;
  provider.setProject(projectRoot);
  page.setDefaultTimeout(10_000);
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
    const openPage = (number: number) =>
      slides.getByRole('button', { name: `Page ${number}`, exact: true }).click();
    /** The bar is right over what is picked, or under it when there is no room above. */
    const followed = async (id: string): Promise<void> => {
      const [tools, target] = [(await bar.boundingBox())!, (await element(id).boundingBox())!];
      const gap = Math.min(
        Math.abs(target.y - (tools.y + tools.height)),
        Math.abs(tools.y - (target.y + target.height)),
      );
      expect(gap).toBeLessThan(52);
      expect(tools.x).toBeLessThan(target.x + target.width);
      expect(tools.x + tools.width).toBeGreaterThan(target.x);
    };

    // ---- the tools come to a text, and go where it goes
    await openPage(5);
    await element('item-2').click();
    await followed('item-2');
    await shot('30-bar-text');
    await element('item-3').click({ position: { x: 30, y: 30 } });
    await followed('item-3');

    // ---- a second press goes into the words; a few of them can look different
    await element('title').click();
    await element('title').click({ position: { x: 20, y: 12 } });
    await expect(field).toBeFocused();
    await field.press('Home');
    for (let step = 0; step < 3; step += 1) await field.press('Shift+ArrowRight');
    await bar.getByRole('button', { name: 'Text color' }).click();
    await page.getByTestId('slide-color-menu').getByRole('button', { name: 'Highlight' }).click();
    await bar.getByRole('button', { name: 'Underline' }).click();
    await expect(field).toBeFocused();
    await expect(field.locator('span').first()).toHaveText('四季度');
    await expect(field.locator('span').first()).toHaveCSS('color', 'rgb(180, 72, 63)');
    await expect(field.locator('span')).toHaveCount(2);
    await shot('31-few-words');
    // Typing goes on from there, in the plain look again, and new lines are lines.
    await field.press('End');
    await page.keyboard.type('，请过目');
    await field.press('Enter');
    await page.keyboard.type('第二行');
    await expect(field.locator('.slide-line')).toHaveCount(2);
    await field.press(`${COMMAND}+z`);
    await expect(field).not.toContainText('第二行');
    await field.press('Escape');
    await expect(field).toHaveCount(0);
    await expect(element('title')).toContainText('四季度的三条建议，请过目');
    await expect(element('title').locator('span').first()).toHaveCSS('color', 'rgb(180, 72, 63)');

    // ---- an input method writes its own way into the words
    await element('title').press('Enter');
    await expect(field).toBeFocused();
    await field.press('End');
    const system = await page.context().newCDPSession(page);
    await system.send('Input.imeSetComposition', {
      text: 'ni',
      selectionStart: 2,
      selectionEnd: 2,
    });
    await system.send('Input.imeSetComposition', {
      text: 'ni hao',
      selectionStart: 6,
      selectionEnd: 6,
    });
    await system.send('Input.insertText', { text: '你好' });
    await expect(field).toContainText('请过目你好');
    await page.keyboard.type('吗');
    await expect(field).toContainText('请过目你好吗');
    await field.press('Escape');

    // ---- every basic look is on the bar
    const pressed = async (name: string): Promise<void> => {
      // The keys for it stand behind the name.
      await bar.getByRole('button', { name: new RegExp(`^${name}( |$)`) }).click();
    };
    await element('item-1').click();
    await pressed('Bold');
    await pressed('Larger');
    await pressed('Font');
    await page
      .getByTestId('slide-face-menu')
      .getByRole('button', { name: 'Serif', exact: true })
      .click();
    await pressed('Highlight');
    await page.getByTestId('slide-color-menu').getByRole('button', { name: '#FCEFC2' }).click();
    await pressed('List');
    await page.getByTestId('slide-list-menu').getByRole('button', { name: 'Bullets' }).click();
    await expect(element('item-1').locator('.slide-words')).toHaveAttribute('data-list', 'bullet');
    await expect(element('item-1').locator('span')).toHaveCSS(
      'background-color',
      'rgb(252, 239, 194)',
    );
    await shot('32-looks');

    // ---- a new table is typed into at once, on the page
    // One row, so that it hides as little of the page as it can.
    expect((await bar.boundingBox())!.height).toBeLessThan(48);
    await openPage(1);
    const tools = page.getByTestId('slide-tools');
    await tools.getByRole('button', { name: 'Add a table' }).click();
    await page
      .getByTestId('slide-table-size')
      .getByRole('button', { name: '3 rows, 3 columns' })
      .click();
    const table = page.getByTestId('slide-table-field');
    const cell = (row: number, column: number) => table.locator(`[data-cell="${row}:${column}"]`);
    const inCell = (row: number, column: number) => cell(row, column).getByRole('textbox');
    await expect(inCell(0, 0)).toBeFocused();
    await expect(page.getByTestId('slide-data')).toHaveCount(0);
    for (const word of ['门店', '收入', '变化', '城北', '1,186']) {
      await page.keyboard.type(word);
      await page.keyboard.press('Tab');
    }
    await expect(cell(1, 1)).toHaveText('1,186');
    await expect(inCell(1, 2)).toBeFocused();
    await page.keyboard.type('−4.5%');
    await followed('table-1');
    await pressed('Bold');
    await shot('33-table');
    await expect(inCell(1, 2)).toHaveCSS('font-weight', '700');
    await expect(cell(1, 2)).toHaveText('−4.5%');

    // ---- rows and columns: from the menu around the cell, and with the plus signs
    await pressed('Rows and columns');
    await page
      .getByTestId('slide-table-menu')
      .getByRole('button', { name: 'Insert row above' })
      .click();
    await expect(table.locator('tr')).toHaveCount(4);
    await expect(cell(2, 2)).toHaveText('−4.5%');
    await expect(cell(2, 2).locator('.slide-words')).toHaveCSS('font-weight', '700');
    await stage.getByRole('button', { name: 'Add a column' }).click();
    await expect(table.locator('tr').first().locator('td')).toHaveCount(4);
    await stage.getByRole('button', { name: 'Column 2' }).click();
    await expect(table.locator('[data-picked="true"]')).toHaveCount(4);
    await pressed('Cell color');
    await page.getByTestId('slide-color-menu').getByRole('button', { name: '#CFE0FA' }).click();
    await expect(cell(3, 1)).toHaveCSS('background-color', 'rgb(207, 224, 250)');
    await shot('34-column');
    const border = (await page.locator('[data-handle="column-1"]').boundingBox())!;
    const before = (await cell(0, 0).boundingBox())!.width;
    await page.mouse.move(border.x + 4, border.y + 10);
    await page.mouse.down();
    await page.mouse.move(border.x + 64, border.y + 10, { steps: 4 });
    await page.mouse.up();
    expect((await cell(0, 0).boundingBox())!.width).toBeGreaterThan(before + 40);
    // Cells of a spreadsheet go in where the caret is.
    await cell(3, 0).click();
    await cell(3, 0).evaluate((node) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', '城南\t900\t+2%\t好\n城西\t700\t+9%\t新\n');
      node.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
      );
    });
    await expect(table.locator('tr')).toHaveCount(5);
    await expect(cell(4, 3)).toHaveText('新');
    await field.press('Escape');
    await expect(table).toHaveCount(0);
    await element('table-1').press(`${COMMAND}+z`);
    await expect(element('table-1').locator('tr')).toHaveCount(4);

    // ---- a shape: written in, turned and made larger
    await tools.getByRole('button', { name: 'Add a shape' }).click();
    await page.getByTestId('slide-shape-menu').getByRole('button', { name: 'Diamond' }).click();
    await followed('shape-1');
    const wide = (await element('shape-1').boundingBox())!.width;
    await pressed('Larger');
    expect((await element('shape-1').boundingBox())!.width).toBeGreaterThan(wide);
    await element('shape-1').dblclick();
    await expect(field).toBeFocused();
    await page.keyboard.type('重点');
    await shot('35-shape');
    await field.press('Escape');
    await expect(element('shape-1')).toContainText('重点');

    // ---- the page nearer and farther
    const near = (await stage.boundingBox())!.width;
    await slides.getByRole('button', { name: 'Zoom', exact: true }).click();
    await page.getByTestId('slide-zoom-menu').getByRole('button', { name: 'Zoom in' }).click();
    await page.keyboard.press('Escape');
    expect((await stage.boundingBox())!.width).toBeGreaterThan(near * 1.1);
    await element('shape-1').press(`${COMMAND}+0`);
    await expect.poll(async () => (await stage.boundingBox())!.width).toBe(near);

    // ---- and all of it is in the file
    const target = path.join(space.testDataDir, 'tools.pptx');
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, target);
    await page.getByTestId('right-sidebar').getByRole('button', { name: 'Export' }).click();
    await page.getByTestId('slide-export').getByRole('button', { name: 'PowerPoint' }).click();
    const read = async (): Promise<Buffer> => readFile(target).catch(() => Buffer.alloc(0));
    await expect.poll(async () => (await read()).length).toBeGreaterThan(0);
    const zip = await JSZip.loadAsync(await read());
    const xml = async (number: number): Promise<string> =>
      zip.file(`ppt/slides/slide${number}.xml`)!.async('string');
    const [first, fifth] = [await xml(1), await xml(5)];
    expect(first).toContain('城北');
    expect(first).toContain('prst="diamond"');
    expect(fifth).toMatch(/u="sng"[^>]*>(?:(?!<\/a:r>).)*B4483F(?:(?!<\/a:r>).)*四季度<\/a:t>/s);
    expect(fifth).toContain('<a:buChar');
    expect(fifth).not.toMatch(/<\/a:r><a:pPr/);
    expect(failures).toEqual([]);
  } finally {
    await space.close();
    await provider.close();
  }
});
