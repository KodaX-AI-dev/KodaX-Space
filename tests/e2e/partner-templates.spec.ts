// Templates of the user's own in the real window: files from other programs are brought in, a deck, a
// document and a workbook are made from them, and a work made here becomes a template itself. Only
// the model's choice of tool calls is scripted.
import { expect, test } from '@playwright/test';
import JSZip from 'jszip';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import PptxGenJS from 'pptxgenjs';
import * as XLSX from 'xlsx';
import {
  createLocalSdkProvider,
  launchRealSdkSpace,
  waitSdkIdle,
  currentSdkSession,
} from './sdk-provider-fixture.js';

test.setTimeout(150_000);

async function writeDeck(file: string): Promise<void> {
  const Pptx = (PptxGenJS as unknown as { default?: typeof PptxGenJS }).default ?? PptxGenJS;
  const deck = new Pptx();
  deck.layout = 'LAYOUT_WIDE';
  const cover = deck.addSlide();
  cover.background = { color: '0B3D2E' };
  cover.addShape('rect', { x: 0, y: 6.5, w: 13.33, h: 1, fill: { color: 'E0A526' } });
  cover.addText('Sample title', {
    x: 1,
    y: 2,
    w: 9,
    h: 1.2,
    fontSize: 44,
    color: 'FFFFFF',
    fontFace: 'Georgia',
  });
  const page = deck.addSlide();
  page.addText('Sample heading', {
    x: 0.8,
    y: 0.5,
    w: 9,
    h: 0.8,
    fontSize: 30,
    color: '0B3D2E',
    fontFace: 'Georgia',
  });
  page.addText('Sample point', {
    x: 0.8,
    y: 2,
    w: 9,
    h: 0.6,
    fontSize: 18,
    color: '333333',
    fontFace: 'Georgia',
  });
  page.addText('Another sample', {
    x: 0.8,
    y: 3,
    w: 9,
    h: 0.6,
    fontSize: 18,
    color: '333333',
    fontFace: 'Georgia',
  });
  await deck.writeFile({ fileName: file });
}

async function writeContract(file: string): Promise<void> {
  const line = (text: string, looks = '', props = ''): string =>
    `<w:p><w:pPr>${props}</w:pPr><w:r><w:rPr>${looks}</w:rPr><w:t>${text}</w:t></w:r></w:p>`;
  const cell = (text: string, props = ''): string =>
    `<w:tc><w:tcPr>${props}</w:tcPr>${line(text)}</w:tc>`;
  const form = [
    cell('Signatures', '<w:gridSpan w:val="3"/>'),
    cell('Name') + cell('') + cell('Stamp', '<w:vMerge w:val="restart"/>'),
    cell('Date') + cell('') + cell('', '<w:vMerge/>'),
  ].map((row) => `<w:tr>${row}</w:tr>`);
  const table = `<w:tbl><w:tblGrid>${'<w:gridCol w:w="2000"/>'.repeat(3)}</w:tblGrid>${form.join('')}</w:tbl>`;
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<Types/>');
  zip.file(
    'word/document.xml',
    `<w:document><w:body>${line('Purchase agreement', '<w:b/><w:sz w:val="40"/>', '<w:jc w:val="center"/>')}${line('Party A: ________')}${line('Goods are delivered within ten days after signing, free of charge.')}${table}</w:body></w:document>`,
  );
  await writeFile(file, await zip.generateAsync({ type: 'nodebuffer' }));
}

test('files of the user become templates, and works are made from them', async () => {
  const provider = await createLocalSdkProvider();
  const { space, projectRoot } = await launchRealSdkSpace(
    `partner-own-${Date.now()}`,
    provider.url,
  );
  const { app, page } = space;
  const failures: string[] = [];
  page.on('pageerror', (error) => failures.push(error.message));
  provider.setProject(projectRoot);
  try {
    const [deck, contract, costs] = ['House style.pptx', 'Contract.docx', 'Costs.xltx'].map(
      (name) => test.info().outputPath(name),
    ) as [string, string, string];
    await writeDeck(deck);
    await writeContract(contract);
    const book = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([
      ['Item', 'Cost'],
      ['Sample', 1],
    ]);
    sheet.B3 = { t: 'n', f: 'SUM(B2:B2)', v: 1 };
    sheet['!ref'] = 'A1:B3';
    XLSX.utils.book_append_sheet(book, sheet, 'Costs');
    const bytes = XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    await writeFile(costs, bytes);

    // ---- bringing them in
    await page.getByRole('button', { name: 'Partner', exact: true }).click();
    const open = () => page.getByRole('button', { name: 'Templates', exact: true }).first().click();
    await open();
    const section = page.getByTestId('own-templates');
    await section.getByTestId('own-template-file').setInputFiles([deck, contract, costs]);
    const dialog = page.getByTestId('own-template');
    await expect(dialog.getByRole('textbox')).toHaveValue('House style', { timeout: 20_000 });
    await expect(dialog.getByText('Sample title').first()).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(section.getByTestId('own-template-card')).toHaveCount(3);
    await section.getByTestId('own-template-file').setInputFiles({
      name: 'old.ppt',
      mimeType: 'application/vnd.ms-powerpoint',
      buffer: Buffer.from('x'),
    });
    await expect(page.getByText('is in an older format')).toBeVisible();

    // ---- a deck, begun from the templates page
    await section.getByTestId('own-template-card').filter({ hasText: 'House style' }).click();
    await dialog.getByRole('button', { name: 'Use this one' }).click();
    const composer = page.getByTestId('composer-input');
    await expect(page.getByTestId('slide-template-chip')).toContainText('House style');
    await composer.fill('OWN_DECK');
    await composer.press('Enter');
    const slides = page.getByTestId('slides-view');
    await expect(slides.getByText('Spring plan').first()).toBeVisible({ timeout: 30_000 });
    await expect(slides.getByText('Hire two people').first()).toBeVisible();
    await expect(slides.getByText('Another sample')).toHaveCount(0);
    await waitSdkIdle(space, await currentSdkSession(space));
    const target = path.join(projectRoot, 'plan.pptx');
    await app.evaluate(({ dialog: system }, filePath) => {
      system.showSaveDialog = async () => ({ canceled: false, filePath });
    }, target);
    await page.getByRole('button', { name: 'Export' }).click();
    await page.getByTestId('slide-export').getByRole('button', { name: 'PowerPoint' }).click();
    await expect.poll(() => readFile(target).catch(() => null)).not.toBeNull();
    const written = await JSZip.loadAsync(await readFile(target));
    const cover = await written.file('ppt/slides/slide1.xml')!.async('string');
    expect(cover).toContain('Spring plan');
    // Its own typeface and its colors go with it.
    expect(cover).toMatch(/typeface="Georgia"/);
    expect(cover).toContain('E0A526');

    // ---- a document, with the template chosen on the way
    const begin = async (kind: string, words: string, picker: string, name: string) => {
      await page.getByRole('button', { name: 'New', exact: true }).first().click();
      await page.getByTestId('partner-kinds').getByRole('button', { name: kind }).click();
      await composer.fill(words);
      await composer.press('Enter');
      const chosen = page.getByTestId(picker);
      await chosen.getByTestId('own-template-choice').filter({ hasText: name }).click();
      await chosen.getByRole('button', { name: 'Make it like this' }).click();
    };
    await begin('Write a document', 'OWN_DOC', 'doc-template-picker', 'Contract');
    const doc = page.locator('.doc-body').first();
    await expect(doc).toContainText('Party A: Cedar Ltd', { timeout: 30_000 });
    await expect(doc).toContainText('Office chairs');
    await expect(doc).toContainText('Goods are delivered within ten days');
    // The form at its end keeps its joined cells, and the empty one beside "Name" is filled.
    await expect(doc.locator('.doc-table tr').nth(1)).toHaveText('NameLin YiStamp');
    await expect(doc.locator('.doc-table [colspan="3"]')).toHaveText('Signatures');
    await expect(doc.locator('.doc-table [rowspan="2"]')).toHaveText('Stamp');
    // It is being made, not changed: there is nothing to go over.
    await waitSdkIdle(space, await currentSdkSession(space));
    await expect(page.locator('[data-changed="true"]')).toHaveCount(0);

    // ---- a workbook
    // Called by its name, it is picked already and nobody has to say which kind of work it is.
    await page.getByRole('button', { name: 'New', exact: true }).first().click();
    await composer.fill('OWN_SHEET: make one from Costs');
    await composer.press('Enter');
    const sheets = page.getByTestId('sheet-template-picker');
    await expect(sheets.getByTestId('own-template-choice')).toHaveAttribute('aria-checked', 'true');
    await sheets.getByRole('button', { name: 'Make it like this' }).click();
    await expect(page.locator('.sheet-cell').filter({ hasText: 'Taxi' })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.locator('.sheet-cell').filter({ hasText: '70' })).toHaveCount(2);
    await waitSdkIdle(space, await currentSdkSession(space));

    // ---- a work made here is kept as one, and another is taken away
    await page.getByRole('button', { name: 'Export' }).click();
    await page
      .getByTestId('slide-export')
      .getByRole('button', { name: 'Save as a template' })
      .click();
    await expect(page.getByText('Saved to My templates: October')).toBeVisible();
    await open();
    await expect(section.getByTestId('own-template-card')).toHaveCount(4);
    await section.getByTestId('own-template-card').filter({ hasText: 'Contract' }).click();
    await dialog.getByRole('button', { name: 'Delete this template' }).click();
    await page
      .getByRole('alertdialog')
      .or(page.getByRole('dialog'))
      .last()
      .getByRole('button', { name: 'Delete', exact: true })
      .click();
    await expect(section.getByTestId('own-template-card')).toHaveCount(3);
    expect(Buffer.compare(await readFile(costs), bytes)).toBe(0);
    expect(failures).toEqual([]);
  } finally {
    await space.close();
    await provider.close();
  }
});
