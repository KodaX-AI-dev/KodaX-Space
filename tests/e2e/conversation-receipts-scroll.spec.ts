import { test, expect, type Locator, type Page } from '@playwright/test';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import { launchSpace, type SpaceInstance } from './fixtures.js';
import { useContractProvider } from './sdk-contract-fixture.js';
import { currentSdkSession, waitSdkIdle } from './sdk-provider-fixture.js';
import { useDirectTools, waitForToolReply } from './contract-tool-steps.js';

interface RectSnapshot {
  x: number;
  y: number;
  width: number;
  height: number;
  right: number;
  bottom: number;
}

interface ScrollSnapshot {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  distanceFromBottom: number;
  receiptTop: number;
}

interface ExpandedReceiptLayout {
  rowClientWidth: number;
  rowScrollWidth: number;
  tool: RectSnapshot;
  toolHeader: RectSnapshot;
  toolCardCount: number;
}

const TOOL_ROW = '[data-testid="process-receipt-tool_cluster"]';

function receiptRow(page: Page) {
  return page
    .locator('[data-testid="process-receipt-row"]')
    .filter({ has: page.locator(TOOL_ROW) })
    .last();
}

async function createProject(testId: string): Promise<string> {
  const projectDir = path.join(os.tmpdir(), `kodax-test-${testId}-project`);
  await fs.mkdir(projectDir, { recursive: true });
  await fs.writeFile(path.join(projectDir, 'main.ts'), 'export const receiptAudit = true;\n');
  return projectDir;
}

/** Send one prompt through the real Host and wait until its Run settles on `reply`. */
async function runTurn(
  space: SpaceInstance,
  prompt: string,
  reply: string,
  commands: readonly string[],
): Promise<void> {
  const textarea = space.page.getByTestId('composer-input');
  await expect(textarea).toBeEnabled({ timeout: 10_000 });
  await textarea.fill(prompt);
  await textarea.press('Enter');
  const stream = space.page.getByTestId('conversation-stream');
  await waitForToolReply(space.page, stream.getByText(reply).first(), commands);
  await waitSdkIdle(space, await currentSdkSession(space));
}

function fillerParagraphs(label: string, count: number): string {
  return Array.from({ length: count }, (_, index) => {
    const n = index + 1;
    return `${label} ${n}. This paragraph is intentionally long enough to create vertical scroll room while keeping the transcript content deterministic for layout regression testing.`;
  }).join('\n\n');
}

const RECEIPT_PROMPT = 'seed conversation receipt layout audit';
const RECEIPT_REPLY = 'Receipt layout filler after 1.';
const RECEIPT_COMMANDS = [1, 2, 3].map((index) => `echo inspect receipt layout ${index}`);

/** Three commands, then a thinking reply; the Normal view folds that thinking into the group. */
function receiptPlan() {
  const thinking =
    'Preserve the compact receipt row while keeping thinking token count readable. '.repeat(8);
  return {
    [RECEIPT_PROMPT]: [
      ...RECEIPT_COMMANDS.map((command) => ({ name: 'bash', input: { command } })),
      { thinking, text: fillerParagraphs('Receipt layout filler after', 40) },
    ],
  };
}

async function getReceiptLayout(page: Page): Promise<{ row: RectSnapshot; tool: RectSnapshot }> {
  const row = await receiptRow(page).evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  });
  const tool = await receiptRow(page)
    .locator(TOOL_ROW)
    .evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    });
  return {
    row: { ...row, right: row.x + row.width, bottom: row.y + row.height },
    tool: { ...tool, right: tool.x + tool.width, bottom: tool.y + tool.height },
  };
}

async function getExpandedReceiptLayout(page: Page): Promise<ExpandedReceiptLayout> {
  const row = receiptRow(page);
  const tool = row.locator(TOOL_ROW);
  const header = tool.locator('button[aria-expanded="true"]').first();
  const [widths, toolRect, headerRect, toolCardCount] = await Promise.all([
    row.evaluate((element) => ({
      rowClientWidth: element.clientWidth,
      rowScrollWidth: element.scrollWidth,
    })),
    tool.evaluate((element) => element.getBoundingClientRect().toJSON() as DOMRect),
    header.evaluate((element) => element.getBoundingClientRect().toJSON() as DOMRect),
    tool.getByTestId('tool-call-card').count(),
  ]);
  return { ...widths, tool: toolRect, toolHeader: headerRect, toolCardCount };
}

async function getHoveredReceiptClipEvidence(page: Page): Promise<{
  rowOverflowY: string;
  hoverTranslateY: number;
  topEdgeHitTestsToButton: boolean;
}> {
  const chip = receiptRow(page).locator(`${TOOL_ROW} button`).first();
  await chip.hover();
  await page.waitForTimeout(180);

  return chip.evaluate((button) => {
    const row = button.closest('[data-testid="process-receipt-row"]');
    if (!(row instanceof HTMLElement)) throw new Error('Missing hovered receipt row');
    const buttonRect = button.getBoundingClientRect();
    const transform = getComputedStyle(button).transform;
    const matrix = transform === 'none' ? null : new DOMMatrixReadOnly(transform);
    const hitTarget = document.elementFromPoint(
      buttonRect.left + Math.min(12, buttonRect.width / 2),
      buttonRect.top + 1,
    );
    return {
      rowOverflowY: getComputedStyle(row).overflowY,
      hoverTranslateY: matrix?.m42 ?? 0,
      topEdgeHitTestsToButton: hitTarget === button || button.contains(hitTarget),
    };
  });
}

async function getScrollSnapshot(page: Page): Promise<ScrollSnapshot> {
  return receiptRow(page).evaluate((row) => {
    const scroller = document.querySelector('[data-testid="conversation-scroll-container"]');
    if (!(scroller instanceof HTMLElement)) throw new Error('Missing conversation scroller');
    const scrollerRect = scroller.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    return {
      scrollTop: scroller.scrollTop,
      scrollHeight: scroller.scrollHeight,
      clientHeight: scroller.clientHeight,
      distanceFromBottom: scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight,
      receiptTop: rowRect.top - scrollerRect.top,
    };
  });
}

/** A windowed transcript mounts only rows near the reader: scroll up a screen at a time to the row. */
async function scrollUpUntilMounted(page: Page, row: Locator): Promise<void> {
  const scroller = page.getByTestId('conversation-scroll-container');
  await expect
    .poll(async () => {
      if ((await row.count()) > 0) return true;
      await scroller.evaluate((element) => {
        element.scrollTop -= element.clientHeight;
      });
      return false;
    })
    .toBe(true);
}

async function centerLastReceipt(page: Page): Promise<void> {
  await receiptRow(page).evaluate((row) => {
    const scroller = document.querySelector('[data-testid="conversation-scroll-container"]');
    if (!(scroller instanceof HTMLElement)) throw new Error('Missing conversation scroller');
    const scrollerRect = scroller.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    const rowTop = rowRect.top - scrollerRect.top + scroller.scrollTop;
    scroller.scrollTop = Math.max(0, rowTop - scroller.clientHeight * 0.42);
    scroller.dispatchEvent(
      new WheelEvent('wheel', { deltaY: -24, bubbles: true, cancelable: true }),
    );
    scroller.dispatchEvent(new Event('scroll', { bubbles: true }));
  });
  await page.waitForTimeout(240);
}

// v2 Product view keeps a reply's thinking as its own item after the tools, and the Normal view
// folds it into the settled tool group ("Thinking" tag), so no thinking chip sits beside it.
test('conversation receipt strip stays top-anchored on expand and preserves scroll through sidebar resizing', async () => {
  test.setTimeout(60_000);
  const testId = `conversation-receipts-scroll-${Date.now()}`;
  const projectDir = await createProject(testId);
  const space = await launchSpace(testId);
  const provider = await useContractProvider(space, receiptPlan());

  try {
    const { page } = space;
    await page.setViewportSize({ width: 1600, height: 900 });
    await space.seedProject(projectDir);

    await runTurn(space, RECEIPT_PROMPT, RECEIPT_REPLY, RECEIPT_COMMANDS);

    if ((await page.getByTestId('right-sidebar').count()) === 0) {
      await page.getByLabel('Show right sidebar').click();
    }
    await expect(page.getByTestId('right-sidebar')).toBeVisible({ timeout: 8_000 });
    await scrollUpUntilMounted(page, receiptRow(page));
    await expect(receiptRow(page)).toBeVisible({ timeout: 8_000 });

    await centerLastReceipt(page);
    const toolReceipt = receiptRow(page).getByTestId('process-receipt-tool_cluster');
    await expect(toolReceipt).toContainText('Thinking');
    const layout = await getReceiptLayout(page);
    expect(layout.tool.width, 'tool chip should size to content, not fill the row').toBeLessThan(
      layout.row.width * 0.65,
    );

    await toolReceipt.getByRole('button').first().click();
    await expect(toolReceipt.getByTestId('tool-call-card')).toHaveCount(3);

    const expandedLayout = await getExpandedReceiptLayout(page);
    expect(expandedLayout.toolCardCount).toBe(3);
    expect(
      expandedLayout.tool.height,
      'expanded tool group should be tall enough to hold its tool cards',
    ).toBeGreaterThan(expandedLayout.toolHeader.height * 3);
    expect(
      Math.abs(expandedLayout.tool.y - expandedLayout.toolHeader.y),
      'the expanded group should stay top-anchored at its summary line',
    ).toBeLessThan(6);

    await page.setViewportSize({ width: 900, height: 900 });
    await page.waitForTimeout(320);
    await centerLastReceipt(page);
    const narrowLayout = await getExpandedReceiptLayout(page);
    expect(
      narrowLayout.rowScrollWidth,
      'responsive receipt row should not create horizontal overflow',
    ).toBeLessThanOrEqual(narrowLayout.rowClientWidth + 1);

    await toolReceipt.getByRole('button').first().click();
    await expect(toolReceipt.getByTestId('tool-call-card')).toHaveCount(0);
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.waitForTimeout(320);
    await centerLastReceipt(page);

    const hoverEvidence = await getHoveredReceiptClipEvidence(page);
    expect(hoverEvidence.rowOverflowY, 'hovered receipt edge should not be clipped by row').toBe(
      'visible',
    );
    expect(hoverEvidence.hoverTranslateY, 'receipt hover should keep the subtle lift').toBeLessThan(
      -0.2,
    );
    expect(
      hoverEvidence.topEdgeHitTestsToButton,
      'hovered top edge should remain visible and hittable',
    ).toBe(true);

    const before = await getScrollSnapshot(page);
    expect(before.distanceFromBottom, 'test setup should be away from bottom').toBeGreaterThan(180);

    await page.getByLabel('Max width').click();
    await page.waitForTimeout(420);
    // Max mode intentionally removes the conversation pane from layout so Task Dock
    // becomes the focused workspace. The pane stays mounted; verify its scroll state
    // after restoring a visible preset instead of reading zero-sized hidden geometry.
    await expect(page.getByTestId('coder-workspace')).toBeHidden();

    await page.getByLabel('Default width').click();
    await page.waitForTimeout(420);
    const afterDefault = await getScrollSnapshot(page);
    expect(
      afterDefault.distanceFromBottom,
      'default width should not jump to bottom',
    ).toBeGreaterThan(120);
    expect(
      Math.abs(afterDefault.receiptTop - before.receiptTop),
      'receipt anchor after restoring from max width',
    ).toBeLessThan(90);

    await page.getByLabel('Jump to bottom').click();
    // At the bottom the receipt row may be windowed away; read the scroller alone.
    await expect
      .poll(
        () =>
          page
            .getByTestId('conversation-scroll-container')
            .evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight),
        { timeout: 3_000 },
      )
      .toBeLessThan(8);
  } finally {
    await provider.close();
    await space.close();
    await fs.rm(projectDir, { recursive: true, force: true }).catch(() => {});
  }
});

const SCROLLBACK_TURNS = 6;
const SCROLLBACK_COMMANDS = ['echo fixture complete 1', 'echo fixture complete 2'];
const HELD_PROMPT = 'keep this Run active while scrolling back';

function scrollbackReply(turn: number): string {
  const blocks = Array.from({ length: 5 }, (_, offset) => {
    const index = turn * 5 + offset;
    return (
      `Scrollback block ${index}\n\n` +
      '这是一段用于验证窗口宽度改变后历史内容滚动位置的确定性文本。'.repeat(3 + (index % 4))
    );
  });
  const tail = turn === SCROLLBACK_TURNS - 1 ? [fillerParagraphs('Scrollback live tail', 8)] : [];
  return [...blocks, ...tail].join('\n\n');
}

/** Each turn runs two commands, then replies with five text blocks of varied height. */
function scrollbackPlan() {
  return Object.fromEntries(
    Array.from({ length: SCROLLBACK_TURNS }, (_, turn) => [
      `Question ${turn * 5}`,
      [
        ...SCROLLBACK_COMMANDS.map((command) => ({ name: 'bash', input: { command } })),
        { text: scrollbackReply(turn) },
      ],
    ]).concat([[HELD_PROMPT, [{ text: 'Held reply.', delayMs: 120_000 }]]]),
  );
}

/** Turns arrive one at a time, which exercises remembered row sizes; bulk restore conceals this. */
async function streamScrollbackTurns(space: SpaceInstance): Promise<void> {
  for (let turn = 0; turn < SCROLLBACK_TURNS; turn++)
    await runTurn(
      space,
      `Question ${turn * 5}`,
      `Scrollback block ${turn * 5}`,
      SCROLLBACK_COMMANDS,
    );
}

async function expectStableReadingWhileScrollingBack(page: Page): Promise<void> {
  const scroller = page.getByTestId('conversation-scroll-container');
  const bounds = await scroller.boundingBox();
  if (!bounds) throw new Error('Missing conversation viewport');
  // Keep the pointer over the transcript, clear of the query navigation rail.
  await page.mouse.move(bounds.x + bounds.width * 0.6, bounds.y + bounds.height / 2);
  let checkedAnchors = 0;
  for (let step = 0; step < 18; step++) {
    const anchor = await scroller.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const paragraph = [0.25, 0.35, 0.45, 0.55, 0.65]
        .map((fraction) =>
          document
            .elementFromPoint(rect.left + rect.width * 0.6, rect.top + rect.height * fraction)
            ?.closest('p'),
        )
        .find((node) => node instanceof HTMLElement);
      if (!(paragraph instanceof HTMLElement)) return null;
      paragraph.dataset.scrollbackAnchor = 'true';
      return { top: paragraph.getBoundingClientRect().top, scrollTop: element.scrollTop };
    });
    await page.mouse.wheel(0, -180);
    // Measure the entire gesture, including delayed offscreen layout corrections.
    await page.waitForTimeout(450);
    if (!anchor) continue;
    checkedAnchors++;
    const paragraph = page.locator('[data-scrollback-anchor="true"]');
    const top = await paragraph.evaluate((node) => node.getBoundingClientRect().top);
    await paragraph.evaluate((node) => node.removeAttribute('data-scrollback-anchor'));
    const expectedTop = anchor.top + Math.min(180, anchor.scrollTop);
    expect(
      Math.abs(top - expectedTop),
      `extra text displacement on wheel ${step}`,
    ).toBeLessThanOrEqual(3);
  }
  expect(
    checkedAnchors,
    'must sample enough actual text, not empty row gaps',
  ).toBeGreaterThanOrEqual(12);
}

for (const scenario of [
  { label: 'completed', completed: true, quality: 'full' },
  { label: 'active', completed: false, quality: 'balanced' },
] as const) {
  test(`scrollback stays stable after resizing a ${scenario.label} streamed conversation`, async () => {
    test.setTimeout(120_000);
    const testId = `conversation-scrollback-${scenario.label}-${Date.now()}`;
    const projectDir = await createProject(testId);
    const space = await launchSpace(testId);
    const provider = await useContractProvider(space, scrollbackPlan());
    try {
      const { page } = space;
      await page.setViewportSize({ width: 1080, height: 900 });
      await page.evaluate(
        (quality) => localStorage.setItem('kodax-space.visualQuality', quality),
        scenario.quality,
      );
      await space.seedProject(projectDir);
      await streamScrollbackTurns(space);
      // The active scenario keeps a Run in flight: its model reply is held by the fixture.
      if (!scenario.completed) {
        const composer = page.getByTestId('composer-input');
        await composer.fill(HELD_PROMPT);
        await composer.press('Enter');
        await expect
          .poll(() => provider.requests.some((request) => request.prompt === HELD_PROMPT))
          .toBe(true);
      }
      await page.waitForTimeout(600);
      await page.setViewportSize({ width: 1600, height: 900 });
      await page.waitForTimeout(600);
      const jump = page.getByLabel('Jump to bottom');
      if (await jump.isVisible()) await jump.click();
      await page.waitForTimeout(800);
      await expectStableReadingWhileScrollingBack(page);
    } finally {
      await provider.close();
      await space.close();
      await fs.rm(projectDir, { recursive: true, force: true });
    }
  });
}

const WIDTH_PROMPT = 'seed receipt width audit';
const WIDTH_COMMAND = 'echo receipt-width-check';

/** Seven calls (an eighth would add a plan reminder to the prompt) across five tool families. */
function wideClusterPlan() {
  const tools: Array<[string, Record<string, unknown>]> = [
    ['read', { path: 'src/receipt-width/first.ts' }],
    ['write', { path: 'src/receipt-width/second.ts', content: 'export {};\n' }],
    [
      'edit',
      {
        path: 'src/receipt-width/first.ts',
        old_string: 'receiptWidth = 1',
        new_string: 'receiptWidth = 2',
      },
    ],
    ['bash', { command: WIDTH_COMMAND }],
    ['skill', { skill: 'receipt-width-skill' }],
    ['todo_list', {}],
    ['kodax_manual', {}],
  ];
  return {
    [WIDTH_PROMPT]: [
      ...tools.map(([name, input]) => ({ name, input })),
      { thinking: 'Check the remaining files.', text: 'Wide tool group settled.' },
    ],
  };
}

test('a settled tool group shows every tally instead of clipping them', async () => {
  test.setTimeout(60_000);
  const testId = `conversation-receipt-width-${Date.now()}`;
  const projectDir = await createProject(testId);
  await fs.mkdir(path.join(projectDir, 'src', 'receipt-width'), { recursive: true });
  await fs.writeFile(
    path.join(projectDir, 'src', 'receipt-width', 'first.ts'),
    'export const receiptWidth = 1;\n',
  );
  const space = await launchSpace(testId);
  const provider = await useContractProvider(space, wideClusterPlan());
  try {
    const { page } = space;
    await page.setViewportSize({ width: 1600, height: 900 });
    await space.seedProject(projectDir);
    await useDirectTools(page);
    await runTurn(space, WIDTH_PROMPT, 'Wide tool group settled.', [WIDTH_COMMAND]);
    const receipt = page.getByTestId('process-receipt-tool_cluster').last();
    await expect(receipt.getByTestId('tool-cluster-tallies')).toBeVisible({ timeout: 10_000 });
    await expect(receipt.locator('[data-family]')).toHaveCount(5);

    const fit = await receipt.evaluate((element) => {
      const chip = element.querySelector('button');
      const summary = chip?.querySelector('.truncate');
      const tallies = element.querySelector('[data-testid="tool-cluster-tallies"]');
      const stats = element.querySelector('[data-testid="tool-cluster-stats"]');
      if (!(chip instanceof HTMLElement) || !(summary instanceof HTMLElement) || !tallies) {
        throw new Error('Missing tool chip parts');
      }
      return {
        chipOverflow: chip.scrollWidth - chip.clientWidth,
        summaryOverflow: summary.scrollWidth - summary.clientWidth,
        talliesOverflow: tallies.getBoundingClientRect().right - chip.getBoundingClientRect().right,
        statsOverflow: stats
          ? stats.getBoundingClientRect().right - element.getBoundingClientRect().right
          : 0,
      };
    });
    // A wide row has room for the whole group: nothing is clipped or ellipsized.
    expect(fit.summaryOverflow, 'tool names should not be ellipsized').toBeLessThanOrEqual(1);
    expect(fit.chipOverflow, 'chip content must not be clipped').toBeLessThanOrEqual(1);
    expect(fit.talliesOverflow, 'tallies must stay inside the chip').toBeLessThanOrEqual(1);
    expect(fit.statsOverflow, 'stats must stay inside the receipt').toBeLessThanOrEqual(1);
  } finally {
    await provider.close();
    await space.close();
    await fs.rm(projectDir, { recursive: true, force: true });
  }
});
