// The asset library, end to end: a logo and a photo are added on the page, a deck made in a
// conversation uses both, and they are in the saved PPTX. Only the model's tool calls are scripted.
import { expect, test } from '@playwright/test';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
import { createContractProvider } from './sdk-contract-fixture.js';
import {
  currentSdkSession,
  launchRealSdkSpace,
  sendSdkPrompt,
  waitSdkIdle,
} from './sdk-provider-fixture.js';

const SHOTS = path.join(process.cwd(), 'artifacts', 'partner-slides');
const LOGO = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 100"><circle cx="50" cy="50" r="42" fill="#355A86"/><rect x="118" y="30" width="270" height="40" rx="6" fill="#355A86"/></svg>`;

test.setTimeout(90_000);

test('a logo and a photo kept in Assets end up in the deck and in the saved PPTX', async () => {
  const provider = await createContractProvider({
    ASSET_DECK: [
      {
        name: 'script_exec',
        // Finds the photo the way the model would: by the name the user gave it.
        input: {
          code: `const listed = JSON.stringify(await tools.list_assets({}));
const photo = /picture id=(\\w+) [^ ]*storefront/.exec(listed)[1];
return await tools.create_slides({ title: 'New store', pages: [
  { layout: 'cover', title: 'New store' },
  { layout: 'picture', title: 'On the corner', image: photo, points: ['Two floors', 'Opens in May'] },
] });`,
        },
      },
    ],
  });
  const { space } = await launchRealSdkSpace(`partner-assets-${Date.now()}`, provider.url);
  const { app, page } = space;
  const failures: string[] = [];
  page.on('pageerror', (error) => failures.push(error.message));
  try {
    await mkdir(SHOTS, { recursive: true });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole('button', { name: 'Partner', exact: true }).click();
    const openAssets = async (): Promise<void> => {
      await page.getByTestId('partner-templates-nav').click();
      await page.getByRole('tab', { name: 'My assets' }).click();
    };
    await openAssets();
    const library = page.getByTestId('partner-assets');
    const assets = library.getByTestId('partner-asset');

    // Asked for a logo, so the first file becomes it. An SVG is kept as a picture PowerPoint reads.
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      library.getByRole('button', { name: /Your logo/ }).click(),
    ]);
    await chooser.setFiles({
      name: 'mark.svg',
      mimeType: 'image/svg+xml',
      buffer: Buffer.from(LOGO),
    });
    await expect(assets).toHaveCount(1);
    await expect(assets.getByText('Logo', { exact: true })).toBeVisible();

    const photo = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 1200;
      canvas.height = 800;
      const context = canvas.getContext('2d')!;
      const sky = context.createLinearGradient(0, 0, 0, 800);
      sky.addColorStop(0, '#9db7d3');
      sky.addColorStop(1, '#e8c9a8');
      context.fillStyle = sky;
      context.fillRect(0, 0, 1200, 800);
      context.fillStyle = '#3b3f46';
      context.fillRect(250, 260, 700, 540);
      return canvas.toDataURL('image/jpeg').split(',')[1]!;
    });
    await page.getByTestId('partner-assets-input').setInputFiles([
      { name: 'storefront.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(photo, 'base64') },
      { name: 'profile.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7\n') },
      { name: 'setup.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ') },
    ]);
    await expect(assets).toHaveCount(3);
    // The one that cannot be kept says so and does not stop the others.
    await expect(page.getByText(/setup\.exe: only pictures/)).toBeVisible();
    await expect(library.locator('figure img')).toHaveCount(2);
    await page.screenshot({ path: path.join(SHOTS, '6-assets.png') });

    // Using one names it in the composer and returns there.
    await library.getByRole('button', { name: 'Use storefront' }).click();
    await expect(library).toHaveCount(0);
    const composer = page.getByTestId('composer-input');
    await expect(composer).toHaveText(/Use the picture “storefront” from my assets/);
    await expect(composer).toBeFocused();
    await composer.fill('');

    await sendSdkPrompt(space, 'ASSET_DECK');
    const slides = page.getByTestId('slides-view');
    await expect(slides).toBeVisible({ timeout: 30_000 });
    await waitSdkIdle(space, await currentSdkSession(space));
    const stage = page.getByTestId('slides-stage');
    await expect(stage.locator('[data-slide-element="logo"] img')).toBeVisible();
    await page.screenshot({ path: path.join(SHOTS, '7-logo.png') });
    await slides.getByRole('button', { name: 'Page 2', exact: true }).click();
    await stage.locator('[data-slide-element="picture"]').click();
    await expect(page.getByTestId('slide-selection-chip')).toHaveText('Only this: page 2, picture');
    await page.screenshot({ path: path.join(SHOTS, '8-picture.png') });

    // Cut on the page: the frame closes over the picture, and the picture slides under it.
    const picture = stage.locator('[data-slide-element="picture"]');
    const wide = (await picture.boundingBox())!.width;
    await picture.dblclick();
    const crop = page.getByTestId('slide-crop');
    await expect(crop.locator('[data-handle="crop-e"]')).toBeVisible();
    const drag = async (selector: string, dx: number): Promise<void> => {
      const box = (await crop.locator(selector).boundingBox())!;
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx, y, { steps: 4 });
      await page.mouse.up();
    };
    await drag('[data-handle="crop-e"]', -60);
    await page.screenshot({ path: path.join(SHOTS, '9-crop.png') });
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(crop).toHaveCount(0);
    expect((await picture.boundingBox())!.width).toBeLessThan(wide - 40);
    const bar = page.getByTestId('slide-format-bar');
    await bar.getByRole('button', { name: 'Flip left and right' }).click();
    await expect(picture.locator('div').first()).toHaveCSS('scale', '-1 1');

    // Deleting it from the library leaves the deck, and what is exported from it, whole.
    await openAssets();
    await library
      .locator('figure', { hasText: 'storefront' })
      .getByRole('button', { name: 'Delete' })
      .click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
    await expect(assets).toHaveCount(2);
    await page.getByTestId('partner-works-nav').click();
    await page.getByTestId('partner-work').first().click();
    await expect(slides).toBeVisible();
    const target = path.join(space.testDataDir, 'assets.pptx');
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, target);
    await page.getByTestId('right-sidebar').getByRole('button', { name: 'Export' }).click();
    await page.getByTestId('slide-export').getByRole('button', { name: 'PowerPoint' }).click();
    await expect
      .poll(async () => (await readFile(target).catch(() => Buffer.alloc(0))).length)
      .toBeGreaterThan(0);
    const media = Object.keys((await JSZip.loadAsync(await readFile(target))).files).filter(
      (name) => /ppt\/media\/.+\.(png|jpe?g)$/.test(name),
    );
    // The logo, the photo, and the picture the style puts on the cover.
    expect(media).toHaveLength(3);
    const second = await (await JSZip.loadAsync(await readFile(target)))
      .file('ppt/slides/slide2.xml')!
      .async('string');
    expect(second).toMatch(/<a:srcRect [^>]*r="[1-9]/);
    expect(second).toContain('flipH="1"');
    expect(failures).toEqual([]);
  } finally {
    await space.close();
    await provider.close();
  }
});
