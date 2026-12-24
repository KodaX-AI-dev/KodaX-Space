// A workbook in the real window: its plan is changed by hand and its tables are filled in one by
// one, cells are edited with the keys and the pointer as in Excel, selected cells and comments go
// to the agent and come back as changes that can be put back, and the files are written. Only the
// model's choice of tool calls is scripted.
import { expect, test, type Page } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import * as XLSX from 'xlsx';
import {
  createLocalSdkProvider,
  currentSdkSession,
  launchRealSdkSpace,
  waitSdkIdle,
} from './sdk-provider-fixture.js';

const SHOTS = path.join(process.cwd(), 'artifacts', 'partner-sheets');
const HELD = process.platform === 'darwin' ? 'Meta' : 'Control';

test.setTimeout(150_000);

/** Works on the table as a person does: by the names of its cells. */
function tableOf(page: Page) {
  const box = async (name: string) => {
    const [, column, row] = /^([A-Z]+)(\d+)$/.exec(name)!;
    const head = (axis: string, text: string) =>
      page
        .locator(`.sheet-head[data-axis="${axis}"]`)
        .filter({ hasText: new RegExp(`^${text}$`) })
        .boundingBox();
    const [c, r] = [(await head('column', column!))!, (await head('row', row!))!];
    return {
      x: c.x,
      y: r.y,
      width: c.width,
      height: r.height,
      cx: c.x + c.width / 2,
      cy: r.y + r.height / 2,
    };
  };
  const line = page.locator('.sheet-line-field textarea');
  return {
    box,
    line,
    click: async (name: string, dx?: number) => {
      const cell = await box(name);
      await page.mouse.click(dx === undefined ? cell.cx : cell.x + dx, cell.cy);
      await expect(page.locator('.sheet-place')).toHaveValue(name);
    },
    drag: async (from: string, to: string) => {
      const [a, b] = [await box(from), await box(to)];
      await page.mouse.move(a.cx, a.cy);
      await page.mouse.down();
      await page.mouse.move(b.cx, b.cy, { steps: 5 });
      await page.mouse.up();
    },
    cell: (text: string) => page.locator('.sheet-cell').filter({ hasText: text }).first(),
  };
}

test('a workbook from its plan to the Excel file, made by the agent and by hand', async () => {
  const provider = await createLocalSdkProvider();
  const { space, projectRoot } = await launchRealSdkSpace(
    `partner-sheets-${Date.now()}`,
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
    const composer = page.getByTestId('composer-input');
    const shot = (name: string) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
    const { box, line, click, drag, cell } = tableOf(page);

    // ---- a template between asking and making
    await page
      .getByTestId('partner-kinds')
      .getByRole('button', { name: 'Build a spreadsheet' })
      .click();
    await composer.fill('SHEET_CREATE');
    await composer.press('Enter');
    const picker = page.getByTestId('sheet-template-picker');
    await expect(picker.getByRole('radio')).toHaveCount(8);
    await expect(picker.getByTestId('sheet-template-page')).toContainText('Social media ads');
    await picker.getByRole('button', { name: 'Make it like this' }).click();
    await expect(page.getByTestId('sheet-starting')).toBeVisible({ timeout: 15_000 });

    // ---- the plan is the user's to change
    const plan = page.getByTestId('sheet-plan');
    const notice = page.getByTestId('slide-notice');
    await expect(plan.getByTestId('sheet-plan-tab')).toHaveCount(2, { timeout: 30_000 });
    expect(provider.requests[0]).toContain('<sheet_template>');
    const start = page
      .getByTestId('plan-start')
      .getByRole('button', { name: 'Looks right, start' });
    await expect(start).toBeEnabled({ timeout: 20_000 });
    await plan.getByLabel('Name of the table').first().fill('Items');
    await plan.getByRole('button', { name: 'Add a column' }).first().click();
    await page.keyboard.type('Notes');
    await page.keyboard.press('Tab');
    await shot('1-plan');
    await start.click();

    // ---- table by table
    await expect(notice).toContainText('Making “Items”', { timeout: 20_000 });
    await expect(cell('Creators')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('tab', { name: 'By channel' })).toHaveAttribute(
      'aria-selected',
      'true',
      { timeout: 30_000 },
    );
    await expect(cell('$15,150')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('.sheet-chart')).toHaveCount(1);
    const sessionId = await currentSdkSession(space);
    await waitSdkIdle(space, sessionId);
    // Making it for the first time is not a list of changes to go over.
    await expect(notice).toHaveCount(0);
    await shot('2-made');

    // ---- typing, a formula with cells pointed at, and what follows from it
    await page.getByRole('tab', { name: 'Items' }).click();
    await click('D2');
    await page.keyboard.type('8,500');
    await page.keyboard.press('Enter');
    await expect(page.locator('.sheet-place')).toHaveValue('D3');
    await expect(cell('+500')).toBeVisible();
    await click('H2');
    await page.keyboard.type('=ave');
    await expect(page.getByRole('option').first()).toContainText('AVERAGE');
    await page.keyboard.press('Tab');
    await drag('C2', 'C4');
    await expect(line).toHaveValue('=AVERAGE(C2:C4');
    await shot('3-formula');
    await page.keyboard.press('Enter');
    await click('H2');
    await expect(line).toHaveValue('=AVERAGE(C2:C4)');
    await expect(cell('$6,667')).toBeVisible();
    await page.keyboard.press('Backspace');
    await expect(cell('$6,667')).toHaveCount(0);
    await page.keyboard.press(`${HELD}+z`);
    await expect(cell('$6,667')).toBeVisible();

    // ---- a formula that points into another table
    await page.getByRole('tab', { name: 'By channel' }).click();
    await click('B5');
    await page.keyboard.type('=SUM(');
    await page.getByRole('tab', { name: 'Items' }).click();
    await expect(page.getByRole('tab', { name: 'Items' })).toHaveAttribute('aria-selected', 'true');
    await drag('D2', 'D4');
    await expect(line).toHaveValue('=SUM(Items!D2:D4');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('tab', { name: 'By channel' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await click('B5');
    await expect(line).toHaveValue('=SUM(Items!D2:D4)');
    await page.keyboard.press('Backspace');
    await page.getByRole('tab', { name: 'Items' }).click();

    // ---- a word from the list, a tick, and cells pulled on by the corner
    await click('B4', 30);
    await page.getByTestId('sheet-option-menu').getByRole('button', { name: 'Online' }).click();
    // Beside the label, which would bring the list up again.
    await click('B4', 88);
    await expect(line).toHaveValue('Online');
    await page.keyboard.press(`${HELD}+z`);
    const paid = await box('F2');
    await page.mouse.click(paid.cx, paid.cy);
    await expect(line).toHaveValue('TRUE');
    await click('A8');
    await page.keyboard.type('Week 1');
    await page.keyboard.press('Enter');
    await click('A8');
    const corner = (await page.locator('.sheet-fill').last().boundingBox())!;
    const target = await box('A11');
    await page.mouse.move(corner.x + 4, corner.y + 4);
    await page.mouse.down();
    await page.mouse.move(target.cx, target.cy, { steps: 5 });
    await page.mouse.up();
    await click('A11');
    await expect(line).toHaveValue('Week 4');

    // ---- a cell opened by two presses, cells carried by their edge, a column pulled wider
    const week = await box('A9');
    await page.mouse.dblclick(week.cx, week.cy);
    await page.keyboard.type('!');
    await page.keyboard.press('Enter');
    await click('A9');
    await expect(line).toHaveValue('Week 2!');
    await page.mouse.move(week.cx, week.y);
    await page.mouse.down();
    await page.mouse.move(week.cx, week.y + week.height * 4, { steps: 5 });
    await page.mouse.up();
    await expect(page.locator('.sheet-place')).toHaveValue('A13');
    await expect(line).toHaveValue('Week 2!');
    await page.keyboard.press(`${HELD}+z`);
    await page.keyboard.press(`${HELD}+z`);
    const names = page.locator('.sheet-head[data-axis="column"]').filter({ hasText: /^A$/ });
    const before = (await names.boundingBox())!;
    await page.mouse.move(before.x + before.width - 1, before.y + 10);
    await page.mouse.down();
    await page.mouse.move(before.x + before.width + 39, before.y + 10, { steps: 4 });
    await page.mouse.up();
    await expect
      .poll(async () => (await names.boundingBox())!.width - before.width)
      .toBeGreaterThan(35);
    await page.keyboard.press(`${HELD}+z`);

    // ---- copied with its formula, and sorted and filtered from the name of a column
    await click('E2');
    await page.keyboard.press(`${HELD}+c`);
    await click('H3');
    await page.keyboard.press(`${HELD}+v`);
    await expect(line).toHaveValue('=F3-G3');
    await page.keyboard.press(`${HELD}+z`);
    const name = await box('B1');
    await page.mouse.move(name.cx, name.cy);
    await page.getByRole('button', { name: 'Filter and sort B' }).click();
    const filter = page.getByTestId('sheet-filter');
    await filter.getByRole('checkbox', { name: 'Events' }).click();
    await expect(cell('Venue')).toHaveCount(0);
    await shot('4-filter');
    await filter.getByRole('button', { name: 'Clear this filter' }).click();
    await expect(cell('Venue')).toBeVisible();

    // ---- rows from the menu of the right button; the formulas follow
    const third = await box('A3');
    await page.mouse.click(third.cx, third.cy, { button: 'right' });
    await page
      .getByTestId('slide-menu')
      .getByRole('button', { name: 'Insert 1 columns left' })
      .waitFor();
    await page
      .getByTestId('slide-menu')
      .getByRole('button', { name: 'Insert 1 rows above' })
      .click();
    await click('C6');
    await expect(line).toHaveValue('=SUM(C2:C5)');
    await page.keyboard.press(`${HELD}+z`);

    // ---- selected cells go to the agent, and what it did can be put back
    await drag('C2', 'C3');
    await expect(page.locator('.sheet-sum')).toContainText('$15,000');
    await expect(page.getByTestId('sheet-selection-chip')).toContainText('Items C2:C3');
    await composer.fill('SHEET_MORE');
    await composer.press('Enter');
    await expect(cell('$9,900')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('user-message-bubble').last()).toContainText(
      'In the table: Items C2:C3',
    );
    await expect(page.getByTestId('user-message-bubble').last()).not.toContainText('artifactId');
    await waitSdkIdle(space, sessionId);
    await expect(notice).toContainText('The AI changed 2 cells');
    await click('C3');
    await expect(page.getByTestId('sheet-was')).toContainText('$6,000');
    await shot('5-changed');
    await page.getByTestId('sheet-was').getByRole('button', { name: 'Put back' }).click();
    await expect(notice).toContainText('The AI changed 1 cells');
    await notice.getByRole('button', { name: 'Put back' }).click();
    await expect(cell('$9,000')).toBeVisible();
    await expect(notice).toHaveCount(0);

    // ---- a comment on a cell
    await click('A4');
    await page.getByTestId('sheet-tools').getByRole('button', { name: 'Comment' }).click();
    const talk = page.getByTestId('sheet-comment');
    await talk.locator('textarea').fill('Which place is it?');
    await talk.getByRole('button', { name: 'Send to AI' }).click();
    await expect(cell('Town hall')).toBeVisible({ timeout: 30_000 });
    await expect(talk).toContainText('Named the place.');
    await waitSdkIdle(space, sessionId);
    await page.keyboard.press('Escape');
    await notice.getByRole('button', { name: 'Keep all' }).click();

    // ---- a chart of what is selected, moved and drawn otherwise
    await drag('A1', 'D4');
    await page.getByTestId('sheet-tools').getByRole('button', { name: 'Insert a chart' }).click();
    const chart = page.locator('.sheet-chart[data-picked="true"]').first();
    await expect(chart).toBeInViewport({ ratio: 0.9 });
    await page.getByTestId('sheet-chart-bar').getByRole('button', { name: 'Lying bars' }).click();
    await expect(chart.locator('[data-lying]').first()).toBeVisible();
    await shot('6-chart');

    // ---- everything is still there when the window is loaded anew
    await expect
      .poll(async () => {
        const listed = await page.evaluate(async (session) => {
          const found = await window.kodaxSpace!.invoke('artifact.list', { sessionId: session });
          return found.ok ? found.data.artifacts[0]! : null;
        }, sessionId);
        const content = await page.evaluate(async (id) => {
          const read = await window.kodaxSpace!.invoke('artifact.read', { id });
          return read.ok ? read.data.content! : '';
        }, listed!.id);
        return content.includes('"kind":"row"') && content.includes('Week 4');
      })
      .toBe(true);

    // ---- the files
    const saveAs = async (file: string, kind: string): Promise<Buffer> => {
      const target = path.join(projectRoot, file);
      await app.evaluate(({ dialog }, filePath) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath });
      }, target);
      await page.getByRole('button', { name: 'Export' }).click();
      await page.getByTestId('slide-export').getByRole('button', { name: kind }).click();
      await expect.poll(() => readFile(target).catch(() => null)).not.toBeNull();
      return readFile(target);
    };
    const saved = XLSX.read(await saveAs('budget.xlsx', 'Excel workbook'), { cellFormula: true });
    expect(saved.SheetNames).toEqual(['Items', 'By channel']);
    const items = saved.Sheets.Items!;
    expect([items.C5!.f, items.C5!.v, items.A4!.v]).toEqual(['SUM(C2:C4)', 20_000, 'Town hall']);
    expect(saved.Sheets['By channel']!.B2!.f).toBe('SUMIFS(Items!D2:D4,Items!B2:B4,A2)');
    const csv = (await saveAs('items.csv', 'CSV')).toString('utf8');
    expect(csv).toContain('Ads,Online,"$9,000","$8,500",+500,TRUE');
    expect(failures).toEqual([]);
  } finally {
    await space.close();
    await provider.close();
  }
});

test('a workbook that starts from an Excel file of the user, which stays as it was', async () => {
  const provider = await createLocalSdkProvider();
  const { space, projectRoot } = await launchRealSdkSpace(
    `partner-sheet-file-${Date.now()}`,
    provider.url,
  );
  const { page } = space;
  provider.setProject(projectRoot);
  try {
    const book = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([
      ['Month', 'Orders'],
      ['Jan', 12],
      ['Feb', 30],
    ]);
    sheet.B4 = { t: 'n', f: 'SUM(B2:B3)', v: 42 };
    sheet['!ref'] = 'A1:B4';
    XLSX.utils.book_append_sheet(book, sheet, 'Orders');
    const bytes = XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    // Outside of the folder: only what the user adds themselves may be read from there.
    const file = test.info().outputPath('orders 2026.xlsx');
    await writeFile(file, bytes);
    await page.getByRole('button', { name: 'Partner', exact: true }).click();
    const composer = page.getByTestId('composer-input');
    await page
      .getByTestId('partner-kinds')
      .getByRole('button', { name: 'Build a spreadsheet' })
      .click();
    await page.getByTestId('file-attachment-input').setInputFiles(file);
    await composer.fill('SHEET_FILE');
    await composer.press('Enter');
    const own = page.getByTestId('sheet-from-file');
    await expect(own).toContainText('orders 2026.xlsx');
    await own.click();
    const { box, line, click, cell } = tableOf(page);
    await expect(cell('Orders')).toBeVisible({ timeout: 30_000 });
    await click('B4');
    await expect(line).toHaveValue('=SUM(B2:B3)');
    await click('B2');
    await page.keyboard.type('20');
    await page.keyboard.press('Enter');
    await expect(cell('50')).toBeVisible();

    // A row put in above the total is counted in it.
    await page.mouse.click((await box('B4')).cx, (await box('B4')).cy, { button: 'right' });
    await page.getByRole('button', { name: 'Insert 1 rows above' }).click();
    await click('B4');
    await page.keyboard.type('8');
    await page.keyboard.press('Enter');
    await expect(line).toHaveValue('=SUM(B2:B4)');
    await expect(cell('58')).toBeVisible();

    // What is being typed stays in its cell when another table comes up, and the keys go there.
    await click('A6');
    await page.keyboard.type('note');
    await page.getByRole('button', { name: 'New table' }).click();
    await expect(page.locator('.sheet-tab')).toHaveCount(2);
    await page.keyboard.type('hello');
    await page.keyboard.press('Enter');
    await expect(cell('hello')).toBeVisible();
    await page.locator('.sheet-tab', { hasText: 'Orders' }).locator('button').first().click();
    await click('A6');
    await expect(line).toHaveValue('note');

    // A function is found by what it does.
    await click('C2');
    await page.getByRole('button', { name: 'Find a function' }).click();
    await page.getByPlaceholder('What to work out').fill('average');
    await page.keyboard.press('Enter');
    await expect(line).toHaveValue('=AVERAGE(');
    await page.keyboard.press('Escape');
    expect(Buffer.compare(await readFile(file), bytes)).toBe(0);
  } finally {
    await space.close();
    await provider.close();
  }
});
