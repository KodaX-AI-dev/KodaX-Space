// Partner slides, end to end through the real SDK Host, artifact store and Electron window:
// the agent makes a deck, the user points at one element, only that element changes, and the
// result is saved as a PPTX. Only the model's own choice of tool call is scripted.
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

test.setTimeout(120_000);

test('make a deck, point at one title, change only it, save as PPTX', async () => {
  const provider = await createLocalSdkProvider();
  const { space, projectRoot } = await launchRealSdkSpace(
    `partner-slides-${Date.now()}`,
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
    // An empty line stands for the example above it; Return asks for that one.
    const picker = page.getByTestId('slide-template-picker');
    await page.getByTestId('partner-kinds').getByRole('button', { name: 'Make slides' }).hover();
    const headline = page.getByTestId('partner-headline');
    await expect(headline).toHaveAttribute('data-text', 'Review the third quarter');
    await page.getByTestId('composer-input').press('Enter');
    await expect(picker).toContainText('Review the third quarter');
    await picker.press('Escape');
    await expect(page.getByTestId('composer-input')).toHaveText('');
    await page.getByTestId('partner-kinds').getByRole('button', { name: 'Make slides' }).click();
    await page.getByTestId('composer-input').fill('SLIDES_CREATE');
    await page.getByTestId('composer-input').press('Enter');
    await picker.getByRole('button', { name: 'No template' }).click();

    // The deck opens beside the conversation without being asked for.
    const slides = page.getByTestId('slides-view');
    await expect(slides).toBeVisible({ timeout: 30_000 });
    // It must not take the cursor from someone already typing their next message.
    await expect(page.getByTestId('composer-input')).toBeFocused();
    const sessionId = await currentSdkSession(space);
    await waitSdkIdle(space, sessionId);
    await expect(slides.getByRole('listitem')).toHaveCount(5);
    // The agent is told that slides were chosen; the conversation shows only what was typed.
    expect(provider.requests[0]).toContain('<requested_work>');
    const asked = page.getByTestId('user-message-bubble').first();
    await expect(asked).toContainText('SLIDES_CREATE');
    await expect(asked).not.toContainText('requested_work');
    // "This page" means something: the composer says which one is open.
    await expect(page.getByTestId('slide-view-chip')).toHaveText('Page 1 is open');
    // The conversation is now known by what it made, not by how it was asked for.
    await expect(page.getByTestId('partner-session-title')).toHaveText('三季度经营复盘');
    await page.screenshot({ path: path.join(SHOTS, '1-created.png') });

    await slides.getByRole('button', { name: 'Page 3', exact: true }).click();
    const stage = page.getByTestId('slides-stage');
    const element = (id: string) => stage.locator(`[data-slide-element="${id}"]`);
    const chartBefore = await element('chart').innerHTML();
    await element('title').click();
    const chip = page.getByTestId('slide-selection-chip');
    await expect(chip).toHaveText('Only this: page 3, title');
    await page.screenshot({ path: path.join(SHOTS, '2-selected.png') });

    const composer = page.getByTestId('composer-input');
    await composer.fill('SLIDES_SHORTER');
    await composer.press('Enter');
    await expect(element('title')).toHaveText('电商连续增长', { timeout: 30_000 });
    await waitSdkIdle(space, sessionId);
    // The user stays on the page they were looking at, and nothing else on it moved.
    expect(await element('chart').innerHTML()).toBe(chartBefore);
    await expect(chip).toHaveCount(0);
    // The conversation shows the user's own words and where they pointed, not the address.
    const sent = page.getByTestId('user-message-bubble').last();
    await expect(sent).toContainText('Page 3, title');
    await expect(sent).toContainText('SLIDES_SHORTER');
    await expect(sent).not.toContainText('artifactId');
    await page.screenshot({ path: path.join(SHOTS, '3-changed.png') });

    const target = path.join(space.testDataDir, 'deck.pptx');
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, target);
    await page.getByTestId('right-sidebar').getByRole('button', { name: 'Export' }).click();
    await page.getByTestId('slide-export').getByRole('button', { name: 'PowerPoint' }).click();
    await expect
      .poll(async () => (await readFile(target).catch(() => Buffer.alloc(0))).length)
      .toBeGreaterThan(0);
    const saved = await readFile(target);
    const zip = await JSZip.loadAsync(saved);
    const third = await zip.file('ppt/slides/slide3.xml')!.async('string');
    expect(third).toContain('电商连续增长');
    expect(third).toContain('graphicFrame');
    // What has just been saved opens in the system's own program; no other path does.
    await app.evaluate(({ shell }) => {
      const opened: string[] = [];
      Reflect.set(globalThis, 'openedPaths', opened);
      shell.openPath = async (file) => {
        opened.push(file);
        return '';
      };
    });
    await page.getByRole('button', { name: 'Open', exact: true }).last().click();
    const openedPaths = () =>
      app.evaluate(() => Reflect.get(globalThis, 'openedPaths') as string[]);
    await expect.poll(openedPaths).toEqual([target]);
    const other = await page.evaluate(
      (file) => window.kodaxSpace!.invoke('partner.openSaved', { path: file }),
      path.join(space.testDataDir, 'other.pptx'),
    );
    expect(other).toMatchObject({ ok: true, data: { opened: false } });

    // The work takes the larger side, and leaves the conversation a readable column.
    const width = async (id: string) => (await page.getByTestId(id).boundingBox())!.width;
    expect(await width('right-sidebar')).toBeGreaterThan(await width('partner-workspace'));
    expect(await width('partner-workspace')).toBeGreaterThanOrEqual(420);

    // Navigation steps aside for the work by itself, and can be widened for as long as it is open.
    await expect(page.getByTestId('left-sidebar')).toHaveCSS('width', '60px');
    await page.getByTestId('partner-left-sidebar-toggle').click();
    await expect(page.getByTestId('left-sidebar')).not.toHaveCSS('width', '60px');
    await page.getByTestId('partner-left-sidebar-toggle').click();
    await expect(page.getByTestId('left-sidebar')).toHaveCSS('width', '60px');

    // The conversation says what was made, not which commands ran, and the card opens it again.
    const stream = page.getByTestId('conversation-stream');
    await expect(stream.getByText('How it was done').first()).toBeVisible();
    await expect(stream.getByText(/create_slides|script_exec|Ran \d+ command/)).toHaveCount(0);
    await page.getByTestId('partner-detail-toggle').click();
    await expect(slides).toBeHidden();
    await stream.getByRole('button', { name: /三季度经营复盘/ }).click();
    await expect(slides).toBeVisible();

    // The look can change without asking the agent; every word and number stays.
    const words = await stage.innerText();
    const deckTools = page.getByTestId('right-sidebar');
    await deckTools.getByRole('button', { name: 'Change look' }).click();
    const looks = page.getByTestId('slide-style-menu');
    await expect(looks.getByRole('button', { name: 'Silk' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.screenshot({ path: path.join(SHOTS, '3b-looks.png') });
    await looks.getByRole('button', { name: 'Noir' }).click();
    await expect(stage.locator('[data-slide-page]')).toHaveCSS(
      'background-color',
      'rgb(10, 9, 11)',
    );
    expect(await stage.innerText()).toBe(words);

    // Home starts with an empty line again; what was made is in the list beside it.
    await page.getByTestId('partner-new-nav').click();
    await expect(page.getByTestId('right-sidebar')).toBeHidden();
    await expect(page.getByTestId('partner-welcome')).toBeVisible();
    // Conversations are one recent list; folders are not a level to click through.
    await expect(page.getByTestId('partner-recent-sessions')).toBeVisible();
    // The list says at a glance which of them made slides.
    await expect(page.getByTestId('session-made')).toHaveAccessibleName('Slides');
    await expect(
      page.getByTestId('left-sidebar').locator('[class~="group/projectrow"]'),
    ).toHaveCount(0);
    await page.screenshot({ path: path.join(SHOTS, '4-home.png') });

    // From the works page, back to the conversation that made it, with the work beside it.
    await page.getByTestId('partner-works-nav').click();
    const works = page.getByTestId('partner-works');
    await expect(works.getByTestId('partner-work')).toHaveCount(1);
    await expect(page.getByTestId('partner-workspace')).toBeHidden();
    await page.screenshot({ path: path.join(SHOTS, '5-works.png') });
    // The page can bring the navigation back by itself.
    const navigation = page.getByTestId('left-sidebar');
    await works.getByTestId('partner-works-sidebar-toggle').click();
    await expect(navigation).toHaveCSS('width', '60px');
    await works.getByTestId('partner-works-sidebar-toggle').click();
    await expect(navigation).not.toHaveCSS('width', '60px');
    await works.getByTestId('partner-work').click();
    await expect(slides).toBeVisible();
    await expect(page.getByTestId('user-message-bubble')).toHaveCount(2);
    expect(await currentSdkSession(space)).toBe(sessionId);

    // Closing the work is respected while staying in the conversation, even across Coder.
    await page.getByTestId('partner-detail-toggle').click();
    await expect(slides).toBeHidden();
    await page.getByRole('button', { name: 'Coder', exact: true }).click();
    await expect(page.getByTestId('coder-workspace')).toBeVisible();
    // Automations and the knowledge base are Coder pages; an open one does not follow into Partner.
    await expect(page.getByTestId('sidebar-wiki-nav')).toBeVisible();
    await page.getByTestId('sidebar-automations-nav').click();
    await expect(page.getByTestId('automations-workspace')).toBeVisible();
    await page
      .getByTestId('left-sidebar')
      .getByRole('button', { name: 'Partner', exact: true })
      .click();
    await expect(page.getByTestId('automations-workspace')).toHaveCount(0);
    await expect(page.getByTestId('sidebar-automations-nav')).toHaveCount(0);
    await expect(page.getByTestId('sidebar-wiki-nav')).toHaveCount(0);
    await expect(page.getByTestId('user-message-bubble')).toHaveCount(2);
    await expect(slides).toBeHidden();

    // Coming back to the conversation from elsewhere brings its latest work along.
    await page.getByTestId('partner-new-nav').click();
    await expect(page.getByTestId('partner-welcome')).toBeVisible();
    await page.getByTestId('sidebar-session-row').first().click();
    await expect(slides).toBeVisible();
    expect(failures).toEqual([]);
  } finally {
    await space.close();
    await provider.close();
  }
});
