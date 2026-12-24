// A whiteboard in the real window: it is drawn part by part after a template was chosen, things are
// moved, written, joined, sized and drawn by hand, what is picked and what is commented goes to the
// agent, and the files are written. Only the model's choice of tool calls is scripted.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  createLocalSdkProvider,
  currentSdkSession,
  launchRealSdkSpace,
  waitSdkIdle,
} from './sdk-provider-fixture.js';

const SHOTS = path.join(process.cwd(), 'artifacts', 'partner-boards');
const HELD = process.platform === 'darwin' ? 'Meta' : 'Control';

test.setTimeout(150_000);
test.use({ actionTimeout: 8_000 });

/** Works on the board as a person does: by what is written on its things. */
function boardOf(page: Page) {
  const thing = (text: string): Locator =>
    page.locator('.board-item').filter({ hasText: text }).last();
  const middle = async (item: Locator): Promise<{ x: number; y: number }> => {
    const box = (await item.boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const drag = async (
    from: { x: number; y: number },
    to: { x: number; y: number },
  ): Promise<void> => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
    await page.mouse.move(to.x, to.y, { steps: 4 });
    await page.mouse.up();
  };
  return {
    ...{ thing, middle, drag },
    lines: page.locator('.board-line'),
    pick: async (text: string): Promise<void> => {
      const { x, y } = await middle(thing(text));
      await page.mouse.click(x, y);
    },
  };
}

test('a whiteboard drawn by the agent and worked on by hand, out to a picture and a PDF', async () => {
  const provider = await createLocalSdkProvider();
  const { space, projectRoot } = await launchRealSdkSpace(
    `partner-boards-${Date.now()}`,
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
    const { thing, middle, drag, lines, pick } = boardOf(page);

    // ---- a template between asking and drawing
    await page
      .getByTestId('partner-kinds')
      .getByRole('button', { name: 'Draw a whiteboard' })
      .click();
    await composer.fill('BOARD_CREATE');
    await composer.press('Enter');
    const picker = page.getByTestId('board-template-picker');
    await expect(picker.getByRole('radio')).toHaveCount(8);
    await expect(picker.getByTestId('board-template-page')).toContainText('Expense claims');
    await picker.getByRole('button', { name: 'Make it like this' }).click();
    await expect(page.getByTestId('board-starting')).toBeVisible({ timeout: 15_000 });

    // ---- part by part
    const stage = page.getByTestId('board-stage');
    const notice = page.getByTestId('slide-notice');
    await expect(thing('HR approves')).toBeVisible({ timeout: 30_000 });
    expect(provider.requests[0]).toContain('<board_template>');
    await expect(notice).toContainText('Drawing “Good to know”');
    await expect(thing('Hand in the note')).toBeVisible({ timeout: 30_000 });
    const sessionId = await currentSdkSession(space);
    await waitSdkIdle(space, sessionId);
    await expect(notice).toHaveCount(0);
    await expect(lines).toHaveCount(4);
    await shot('1-made');

    // ---- moved by hand, with its lines, and undone
    const before = await middle(thing('HR approves'));
    await drag(before, { x: before.x + 60, y: before.y + 90 });
    const after = await middle(thing('HR approves'));
    expect(after.y - before.y).toBeGreaterThan(60);
    await page.keyboard.press(`${HELD}+z`);
    await expect
      .poll(async () => Math.round((await middle(thing('HR approves'))).y))
      .toBe(Math.round(before.y));

    // ---- the next one, tied to it, with one key; then words by a double click
    await pick('On record');
    await page.keyboard.press('Tab');
    await expect(page.getByTestId('board-field')).toBeFocused();
    await page.keyboard.type('Tell payroll');
    await page.keyboard.press('Escape');
    await expect(lines).toHaveCount(5);
    const own = await middle(thing('Tell payroll'));
    await page.mouse.dblclick(own.x, own.y);
    await page.keyboard.press(`${HELD}+a`);
    await page.keyboard.type('Tell the office');
    await page.keyboard.press('Escape');
    await expect(thing('Tell the office')).toBeVisible();

    // ---- a note of one's own, and a list that becomes notes
    const box = (await stage.boundingBox())!;
    const free = { x: box.x + box.width - 150, y: box.y + box.height - 160 };
    await page.keyboard.press('Escape');
    await page.keyboard.press('n');
    await page.mouse.click(free.x, free.y);
    await page.keyboard.type('Ask about holidays');
    await page.keyboard.press('Escape');
    await expect(thing('Ask about holidays')).toHaveClass(/board-note/);
    await stage.evaluate((node) => {
      const data = new DataTransfer();
      data.setData('text/plain', '- One idea\n- Another one');
      (node as HTMLElement).focus();
      node.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true }));
    });
    await expect(thing('Another one')).toHaveClass(/board-note/);
    await expect(thing('One idea')).toBeVisible();
    await page.keyboard.press('Delete');
    await expect(thing('Another one')).toHaveCount(0);
    // ---- the text tool writes where it is clicked, and what was just written survives a drag
    await page.keyboard.press('t');
    await page.mouse.click(box.x + 120, box.y + box.height - 160);
    await page.keyboard.type('Plain words');
    await page.mouse.click(box.x + 300, box.y + box.height - 100);
    await expect(thing('Plain words')).toHaveClass(/board-text/);
    const holidays = (await thing('Ask about holidays').boundingBox())!;
    await page.mouse.dblclick(holidays.x + 30, holidays.y + 12);
    await page.keyboard.press(`${HELD}+a`);
    await page.keyboard.type('Holidays');
    const low = { x: holidays.x + holidays.width / 2, y: holidays.y + holidays.height - 8 };
    await drag(low, { x: low.x - 30, y: low.y - 20 });
    await expect(thing('Holidays')).toBeVisible();
    await page.keyboard.press('Escape');
    // ---- without the pointer: from what is picked to what is beside it, and Escape gives up a drag
    await pick('Ask for leave');
    await page.keyboard.press('Alt+ArrowRight');
    await expect(page.getByTestId('board-selection-chip')).toContainText('Over 3 days?');
    const still = await middle(thing('Over 3 days?'));
    await page.mouse.move(still.x, still.y);
    await page.mouse.down();
    await page.mouse.move(still.x + 80, still.y + 80, { steps: 4 });
    await page.keyboard.press('Escape');
    await page.mouse.up();
    expect(Math.round((await middle(thing('Over 3 days?'))).y)).toBe(Math.round(still.y));
    await page.keyboard.press('Escape');
    await shot('2-by-hand');

    // ---- what is picked goes along, and only that is changed
    await pick('Tell your team');
    await expect(page.getByTestId('board-selection-chip')).toContainText('Tell your team');
    await composer.fill('BOARD_RED');
    await composer.press('Enter');
    await expect(page.getByText('BOARD_CHANGED').first()).toBeVisible({ timeout: 30_000 });
    await waitSdkIdle(space, sessionId);
    await expect(page.getByTestId('board-selection-chip')).toHaveCount(0);
    const contentOf = () =>
      page.evaluate(async (session) => {
        const listed = await window.kodaxSpace!.invoke('artifact.list', { sessionId: session });
        const id = listed.ok ? listed.data.artifacts[0]!.id : '';
        const read = await window.kodaxSpace!.invoke('artifact.read', { id });
        return read.ok
          ? (JSON.parse(read.data.content!) as { items: Record<string, unknown>[] })
          : null;
      }, sessionId);
    const stored = async (text: string): Promise<Record<string, unknown> | undefined> =>
      (await contentOf())?.items.find((item) => item.text === text);
    expect((await stored('Tell your team'))?.color).toBe('red');
    expect((await stored('A day ahead'))?.color).toBe('blue');
    expect((await stored('Holidays'))?.type).toBe('note');

    // ---- a comment, answered under it
    await pick('A day ahead');
    await page.keyboard.press(`${HELD}+Alt+KeyM`);
    const asked = page.getByTestId('slide-comment-new');
    await asked.getByRole('textbox').fill('Make it two');
    await asked.getByRole('textbox').press('Enter');
    await expect(thing('Two days ahead')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('board-comment-pin')).toHaveAttribute('data-answered', 'true');
    await waitSdkIdle(space, sessionId);
    await shot('3-answered');

    // ---- another look, and the files
    await page.getByRole('button', { name: 'Change look' }).click();
    await page.getByTestId('board-style-menu').getByRole('button', { name: 'Vivid' }).click();
    await page.keyboard.press('Escape');
    const saveAs = async (file: string, kind: string): Promise<Buffer> => {
      const target = path.join(projectRoot, file);
      await app.evaluate(({ dialog }, filePath) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath });
      }, target);
      await page.getByRole('button', { name: 'Export' }).click();
      await page.getByTestId('slide-export').getByRole('button', { name: kind }).click();
      await expect
        .poll(() => readFile(target).catch(() => null), { timeout: 30_000 })
        .not.toBeNull();
      return readFile(target);
    };
    const picture = await saveAs('leave.png', 'Picture');
    expect(picture.subarray(1, 4).toString()).toBe('PNG');
    const [w, h] = [picture.readUInt32BE(16), picture.readUInt32BE(20)];
    expect(w).toBeGreaterThan(1500);
    expect(h).toBeGreaterThan(800);
    await mkdir(SHOTS, { recursive: true });
    await writeFile(path.join(SHOTS, 'leave.png'), picture);
    const pdf = await saveAs('leave.pdf', 'PDF');
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    await writeFile(path.join(SHOTS, 'leave.pdf'), pdf);
    expect(failures).toEqual([]);
  } finally {
    await space.close();
    await provider.close();
  }
});
