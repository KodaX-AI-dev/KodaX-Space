// A document in the real window: its outline is changed by hand and written section by section, the
// page is edited like any word processor's, marked words and comments go to the agent and come back
// as changes that can be put back, and the files are written. Only the model's choice of tool calls
// is scripted.
import { expect, test } from '@playwright/test';
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
import {
  createLocalSdkProvider,
  currentSdkSession,
  launchRealSdkSpace,
  waitSdkIdle,
} from './sdk-provider-fixture.js';

const SHOTS = path.join(process.cwd(), 'artifacts', 'partner-docs');
const HELD = process.platform === 'darwin' ? 'Meta' : 'Control';
const LINE_END = process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End';

test.setTimeout(150_000);

test('a document from its outline to the Word file, written by the agent and by hand', async () => {
  const provider = await createLocalSdkProvider();
  const { space, projectRoot } = await launchRealSdkSpace(
    `partner-docs-${Date.now()}`,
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

    // ---- the look is chosen between asking and writing
    await page
      .getByTestId('partner-kinds')
      .getByRole('button', { name: 'Write a document' })
      .click();
    await composer.fill('DOC_CREATE');
    await composer.press('Enter');
    const picker = page.getByTestId('doc-template-picker');
    await expect(picker.getByRole('radio')).toHaveCount(8);
    await expect(picker.getByTestId('doc-template-page')).toContainText('DOC_CREATE');
    await shot('1-picker');
    await picker.getByRole('button', { name: 'Make it like this' }).click();
    await expect(page.getByTestId('doc-starting')).toBeVisible({ timeout: 15_000 });

    // ---- the outline is the user's to change
    const body = page.getByTestId('doc-body');
    const plan = page.getByTestId('plan-start');
    const notice = page.getByTestId('slide-notice');
    const line = (words: string) => body.locator('.doc-line', { hasText: words }).first();
    await expect(body).toContainText('Next steps', { timeout: 30_000 });
    expect(provider.requests[0]).toContain('<doc_template>');
    await expect(plan.getByRole('button', { name: 'Start writing' })).toBeEnabled({
      timeout: 20_000,
    });
    await line('Next steps').click();
    await page.keyboard.press(LINE_END);
    await page.keyboard.type(' for us');
    await shot('2-outline');
    await plan.getByRole('button', { name: 'Start writing' }).click();

    // ---- section by section
    await expect(notice).toContainText('Writing “Results”', { timeout: 20_000 });
    await expect(body.locator('td', { hasText: '1246' })).toBeVisible({ timeout: 20_000 });
    await expect(line('gift boxes')).toBeVisible({ timeout: 30_000 });
    await expect(line('Next steps for us')).toBeVisible();
    await expect(body.locator('[data-object="pending"]')).toHaveCount(0);
    const sessionId = await currentSdkSession(space);
    await waitSdkIdle(space, sessionId);
    // Writing it for the first time is not a list of changes to go over.
    await expect(page.getByTestId('doc-change-pin')).toHaveCount(0);
    await shot('3-written');

    // ---- the headings: lines at the edge that grow into a list, and lead there
    const outline = page.getByTestId('doc-outline');
    const goTo = outline.getByRole('button', { name: 'Next steps for us' });
    await expect(goTo).toBeHidden();
    await outline.hover();
    await expect(goTo).toBeVisible();
    await shot('3b-outline');
    await goTo.click();
    await expect(goTo).toBeHidden();
    await expect(line('Next steps for us')).toBeInViewport();
    await expect(outline.locator('[aria-current="true"]')).toHaveText('Next steps for us');

    // ---- by hand: signs and the slash menu
    await line('gift boxes').click();
    await page.keyboard.press(LINE_END);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('# Appendix');
    // While someone types there is only the text.
    const tools = page.getByTestId('doc-tools');
    await expect(tools).toHaveCSS('opacity', '0');
    await page.mouse.move(1000, 420);
    await expect(tools).toHaveCSS('opacity', '1');
    await page.keyboard.press('Enter');
    await page.keyboard.type('[] Ask the stores');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('/quo');
    await expect(page.getByTestId('doc-slash-menu').getByRole('option')).toHaveText([/^Quote/]);
    await page.keyboard.press('Enter');
    await page.keyboard.type('Said by a customer');
    await expect(line('Appendix')).toHaveAttribute('data-line', 'heading');
    await expect(line('Ask the stores')).toHaveAttribute('data-list', 'check');
    await expect(line('Said by a customer')).toHaveAttribute('data-line', 'quote');

    // ---- everything the slash offers can be got to, also with the pointer resting on the list
    await page.keyboard.press('Enter');
    await page.keyboard.type('/');
    const slash = page.getByTestId('doc-slash-menu');
    const lastOffered = slash.getByRole('option', { name: 'Page break' });
    await expect(lastOffered).not.toBeInViewport({ ratio: 1 });
    const list = (await slash.boundingBox())!;
    await page.mouse.move(list.x + 60, list.y + 80);
    await expect(async () => {
      await page.keyboard.press('ArrowDown');
      await expect(lastOffered).toHaveAttribute('aria-selected', 'true', { timeout: 60 });
    }).toPass({ timeout: 10_000, intervals: [20] });
    await expect(lastOffered).toBeInViewport({ ratio: 1 });
    await page.mouse.move(list.x + 64, list.y + 84);
    await page.mouse.wheel(0, -2000);
    await expect(slash.getByRole('option').first()).toBeInViewport({ ratio: 1 });
    await shot('3c-slash');
    await page.keyboard.press('Escape');
    await expect(slash).toHaveCount(0);
    await page.keyboard.press('Backspace');
    // Sent away once, it is there again for the next slash.
    await page.keyboard.type('/');
    await expect(slash).toBeVisible();
    await page.keyboard.press('Backspace');
    await expect(slash).toHaveCount(0);

    // ---- what is chosen first: a label, a day, and what a footnote says
    const here = page.getByTestId('doc-here');
    const choose = async (typed: string): Promise<void> => {
      await page.keyboard.type(typed);
      await expect(slash).toBeVisible();
      await page.keyboard.press('Enter');
    };
    await choose('Packaging: /label');
    await here.getByRole('button', { name: 'At risk' }).click();
    await choose('until /date');
    await here.getByRole('button', { name: 'Tomorrow' }).click();
    await choose(' /foot');
    await page.keyboard.type('From the stores');
    await page.keyboard.press('Enter');
    await page.keyboard.type(' at noon');
    await expect(page.getByTestId('doc-feet')).toHaveText('From the stores');
    // Pressed, a label can say something else, and typing on puts the choice away.
    await line('Packaging').getByText('At risk').click();
    await here.getByRole('button', { name: 'Done' }).click();
    await expect(line('Packaging')).toHaveText(/^Packaging: Done until \w+ \d+, \d{4} {2}at noon$/);
    await line('Packaging').click({ position: { x: 5, y: 8 } });
    await page.keyboard.press(LINE_END);
    await page.keyboard.press('Enter');
    await choose('/code');
    await page.keyboard.type('a  b');
    await page.keyboard.press('Enter');
    await page.keyboard.type('c');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await expect(body.locator('[data-line="code"]')).toHaveText('a  b\nc', { useInnerText: true });

    // ---- and the agent writes where the caret is
    await page.keyboard.type('/DOC_HERE');
    await expect(slash.getByRole('option')).toHaveText(['Let AI write: DOC_HERE']);
    await page.keyboard.press('Enter');
    await expect(body.locator('[data-awaited]')).toHaveCount(1);
    await expect(line('Written at the caret')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('doc-feet').locator('li')).toHaveCount(2);
    await waitSdkIdle(space, sessionId);
    await expect(body.locator('[data-awaited]')).toHaveCount(0);
    await shot('3d-here');
    await notice.getByRole('button', { name: 'Keep all' }).click();

    // ---- a table
    await body.locator('td', { hasText: '1019' }).click();
    await page
      .getByTestId('doc-table-bar')
      .getByRole('button', { name: 'Insert row below' })
      .click();
    await page.keyboard.press('Tab');
    await page.keyboard.type('Resellers');
    await expect(body.locator('tr')).toHaveCount(4);
    await body.locator('td', { hasText: '1019' }).hover();
    await page.getByTestId('doc-view').getByRole('button', { name: 'Add a row' }).click();
    await expect(body.locator('tr')).toHaveCount(5);
    await page.keyboard.press(`${HELD}+z`);
    await expect(body.locator('tr')).toHaveCount(4);

    // ---- marked words go to the agent, and what it did can be put back
    const said = line('Revenue came to');
    await said.click({ clickCount: 3 });
    const words = page.getByTestId('doc-words-bar');
    await words.getByRole('button', { name: 'AI' }).click();
    await expect(composer).toBeFocused();
    await expect(page.getByTestId('doc-selection-chip')).toContainText('Revenue came to');
    await page.keyboard.type('DOC_SHORTER');
    await page.keyboard.press('Enter');
    const change = page.getByTestId('doc-change-pin');
    await expect(change).toHaveCount(1, { timeout: 30_000 });
    await expect(line('Online leads.')).toBeVisible();
    await expect(page.getByTestId('user-message-bubble').last()).toContainText('In the document:');
    await expect(page.getByTestId('user-message-bubble').last()).not.toContainText('artifactId');
    await waitSdkIdle(space, sessionId);
    await change.click();
    const card = page.getByTestId('doc-margin-card');
    await expect(card.locator('del').first()).toBeVisible();
    // The text has moved over, so that nothing of it is covered.
    await expect
      .poll(async () => {
        const [words, beside] = [
          await line('Online leads.').boundingBox(),
          await card.boundingBox(),
        ];
        return words!.x + words!.width <= beside!.x + 1;
      })
      .toBe(true);
    await shot('4-change');
    await page.getByTestId('doc-margin-card').getByRole('button', { name: 'Put it back' }).click();
    await expect(line('Revenue came to')).toBeVisible();
    await expect(line('Revenue came to').locator('.doc-bold')).toHaveText('27.6 million');
    await expect(change).toHaveCount(0);

    // ---- a comment on some words
    await line('New members').dblclick({ position: { x: 45, y: 10 } });
    await words.getByRole('button', { name: 'Comment' }).click();
    await page.keyboard.type('Say customers');
    await page.getByTestId('doc-comment-new').getByRole('button', { name: 'Send to AI' }).click();
    await expect(line('New customers')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('doc-margin-card')).toContainText('Called them customers.');
    await waitSdkIdle(space, sessionId);
    await shot('5-comment');
    await page.keyboard.press('Escape');

    // ---- words from Word or a web page keep what they are
    await line('Said by a customer').click();
    await page.keyboard.press(LINE_END);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await body.evaluate((node) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/html', '<h2>Pasted</h2><p>With <b>weight</b></p>');
      clipboardData.setData('text/plain', 'Pasted\nWith weight');
      node.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
      );
    });
    await expect(line('With weight')).toBeVisible();
    await page.keyboard.press('Enter');
    await page.keyboard.type('/break');
    await expect(page.getByTestId('doc-slash-menu').getByRole('option')).toHaveText(['Page break']);
    await page.keyboard.press('Enter');
    await page.keyboard.type('On a page of its own');
    await page.keyboard.press('Enter');
    await page.keyboard.type('/chart');
    await expect(page.getByTestId('doc-slash-menu').getByRole('option')).toHaveText(['Chart']);
    await page.keyboard.press('Enter');
    const picked = body.locator('[data-object="chart"] [data-picked="true"]');
    await expect(picked).toBeVisible();
    await page.keyboard.press('Backspace');
    await expect(body.locator('[data-object="chart"]')).toHaveCount(1);
    await expect(line('Pasted')).toHaveAttribute('data-line', 'heading');
    await expect(line('With weight').locator('.doc-bold')).toHaveText('weight');

    // ---- find and replace, and back again
    await page.keyboard.press(`${HELD}+f`);
    await page.keyboard.type('stores');
    const find = page.getByTestId('slide-find');
    await expect(find).toContainText('of 4');
    await find.getByPlaceholder('Replace with').fill('shops');
    await find.getByRole('button', { name: 'Replace all' }).click();
    await expect(body).toContainText('why shops fell');
    await page.keyboard.press('Escape');
    await page.keyboard.press(`${HELD}+z`);
    await expect(body).toContainText('why stores fell');

    // ---- the files
    const saveAs = async (name: string, kind: string): Promise<Buffer> => {
      const target = path.join(space.testDataDir, name);
      await app.evaluate(({ dialog }, filePath) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath });
      }, target);
      await page.getByTestId('right-sidebar').getByRole('button', { name: 'Export' }).click();
      await page.getByTestId('slide-export').getByRole('button', { name: kind }).click();
      const read = () => readFile(target).catch(() => Buffer.alloc(0));
      await expect.poll(async () => (await read()).length, { timeout: 30_000 }).toBeGreaterThan(0);
      // The last piece may still be on its way to the disk.
      await expect(
        page
          .getByText(`Saved ${name}`)
          .or(page.getByRole('button', { name: 'Open', exact: true }))
          .last(),
      ).toBeVisible();
      await copyFile(target, path.join(SHOTS, name));
      return read();
    };
    const zip = await JSZip.loadAsync(await saveAs('report.docx', 'Word file'));
    const text = await zip.file('word/document.xml')!.async('string');
    for (const words of ['Next steps for us', 'Resellers', 'New customers', 'Said by a customer'])
      expect(text).toContain(words);
    expect(text).toContain('w:val="Heading1"');
    expect(Object.keys(zip.files)).toContain('word/charts/chart1.xml');
    const feet = await zip.file('word/footnotes.xml')!.async('string');
    for (const words of ['From the stores', 'Counted by hand']) expect(feet).toContain(words);
    const pdf = (await saveAs('report.pdf', 'PDF')).toString('latin1');
    expect(pdf.startsWith('%PDF')).toBe(true);
    expect(pdf).toMatch(/\/MediaBox\s*\[0 0 59[45](\.\d+)? 84[12](\.\d+)?\]/);
    expect(pdf.match(/\/Type\s*\/Page\b/g)).toHaveLength(3);
    const markdown = (await saveAs('report.md', 'Markdown')).toString('utf8');
    expect(markdown).toMatch(/^# Quarterly report/);
    expect(markdown).toContain('| Resellers |');
    expect(markdown).toContain('- [ ] Ask the stores');
    expect(markdown).toContain('[^1]: From the stores\n[^2]: Counted by hand');

    // ---- and it is all still there after the window is loaded again
    await page.reload();
    await page.getByRole('button', { name: 'Works', exact: true }).first().click();
    await page.getByTestId('partner-work').first().click();
    await expect(line('Said by a customer')).toBeVisible({ timeout: 20_000 });
    await expect(line('New customers')).toBeVisible();
    await shot('6-again');
    expect(failures).toEqual([]);
  } finally {
    await space.close();
    await provider.close();
  }
});
