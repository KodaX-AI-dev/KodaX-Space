import assert from 'node:assert/strict';
import { type Page } from 'playwright';
import {
  historyTest,
  isLoaded,
  loadedIds,
  openHistoryFixture,
  rowInView,
  sendHistoryPointer,
  startUnread,
  waitLoaded,
} from './conversationHistoryBrowserFixture.js';

const atBottom = (page: Page) =>
  page.waitForFunction(() => {
    const element = document.querySelector('[data-testid="conversation-scroll-container"]')!;
    return element.scrollHeight - element.scrollTop - element.clientHeight < 2;
  });

historyTest(
  'the live view and saved history read as one transcript down to the conversation start',
  async (t) => {
    const { page, errors } = await openHistoryFixture(t);
    page.setDefaultTimeout(3500);
    await page.evaluate(
      'window.singlePage=true;window.historyStatus="resolved";window.primeLive()',
    );
    const scroller = page.getByTestId('conversation-scroll-container');
    await page.getByText('Live 19', { exact: true }).waitFor();
    // Opening at the latest row settles before the reader scrolls.
    await page.evaluate('window.settle(24)');
    const ids = await loadedIds(page);
    assert.ok(
      ids.indexOf('info-NEWEST') >= 0 && ids.indexOf('info-NEWEST') < ids.indexOf('view-0'),
      'saved rows sit directly above the live rows',
    );
    await scroller.evaluate((element) => {
      element.scrollTop = 0;
    });
    await page.getByText('Start of this conversation', { exact: true }).waitFor();
    await page.getByText('NEWEST 0', { exact: true }).waitFor();
    assert.equal(await page.getByTestId('transcript-gap').count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Return to reading position' }).count(), 0);
    await scroller.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    await page.evaluate('window.settle(24)');
    // A live row branches by its stable item id, like a saved one.
    await page
      .locator('[data-msg-id="view-19"]')
      .getByRole('button', { name: 'Keep through this turn and create a branch' })
      .evaluate((button: HTMLElement) => button.click());
    assert.deepEqual(await page.evaluate('JSON.parse(JSON.stringify(window.selectedTurn))'), {
      kind: 'item',
      itemId: 'view-19',
    });
    await page.keyboard.press('Control+f');
    const search = page.getByTestId('transcript-search-bar');
    assert.equal(await search.getByRole('combobox').inputValue(), 'page');
    assert.equal(
      await search.getByRole('option', { name: 'Loaded content', exact: true }).count(),
      1,
    );
    await search.getByRole('searchbox').fill('not in the loaded content');
    await search.getByRole('button', { name: 'Search saved conversation', exact: true }).click();
    assert.equal(await search.getByRole('combobox').inputValue(), 'session');
    assert.deepEqual(errors, []);
  },
);

historyTest(
  'saved history read before the live view fills the gap between them as the reader reaches it',
  async (t) => {
    const { page, errors } = await openHistoryFixture(t);
    page.setDefaultTimeout(5000);
    await page.evaluate('window.primeGap()');
    await page.getByText('Live 19', { exact: true }).waitFor();
    const scroller = page.getByTestId('conversation-scroll-container');
    const gap = page.getByTestId('transcript-gap');
    for (let step = 0; step < 60 && !(await isLoaded(page, 'MIDDLE0')); step += 1) {
      await scroller.evaluate((element) => {
        element.scrollTop -= element.clientHeight;
      });
      await page.evaluate('window.settle()');
    }
    assert.ok(await isLoaded(page, 'MIDDLE0'), 'the rows around the gap edge are read');
    const ids = await loadedIds(page);
    assert.ok(ids.indexOf('info-NEWEST') < ids.indexOf('view-0'));
    assert.equal(await gap.count(), 0);
    assert.ok(
      (await page.evaluate<string[]>('window.requests')).includes('view-0'),
      'a gap reached from below and without a cursor is read around its lower edge item',
    );
    assert.deepEqual(errors, []);
  },
);

historyTest('a live view that starts mid-turn counts its steps as a minimum', async (t) => {
  const { page, errors } = await openHistoryFixture(t);
  page.setDefaultTimeout(3500);
  await page.evaluate('window.primeTurn(false)');
  await page.getByText('Ran at least 3 commands', { exact: true }).waitFor();
  // Clusters after a query in the transcript are complete.
  await page.getByText('Ran 2 commands', { exact: true }).waitFor();
  assert.equal(await page.getByText('Ran 3 commands', { exact: true }).count(), 0);
  assert.deepEqual(errors, []);
});

historyTest('a live view that starts at a query keeps exact counts', async (t) => {
  const { page, errors } = await openHistoryFixture(t);
  page.setDefaultTimeout(3500);
  await page.evaluate('window.primeTurn(true)');
  await page.getByText('Ran 3 commands', { exact: true }).waitFor();
  assert.equal(await page.getByText('Ran at least 3 commands', { exact: true }).count(), 0);
  assert.deepEqual(errors, []);
});

historyTest(
  'earlier-history boundary keeps readable messages during failure and offers a working retry',
  async (t) => {
    const { page, errors } = await openHistoryFixture(t);
    page.setDefaultTimeout(3500);
    await page.evaluate('window.historyStatus="resolved";window.middle()');
    // The gap below the located page fills first; only the earlier read is held.
    await waitLoaded(page, 'NEWEST0');
    await page.evaluate('window.settle(48)');
    await page.evaluate('window.hold=true');
    await page.getByRole('button', { name: 'Load earlier messages', exact: true }).click();
    await page.waitForFunction('window.requests.at(-1)==="oldest"');
    await page.getByTestId('history-paging-status').waitFor();
    await page.evaluate('window.fail=true;window.release()');
    const error = page.getByTestId('history-paging-error');
    await error.waitFor();
    assert.ok(await isLoaded(page, 'MIDDLE0'), 'the read page stays during the failure');
    assert.equal(await page.getByText('Start of this conversation', { exact: true }).count(), 0);
    await page.evaluate('window.fail=false;window.hold=false');
    await error.getByRole('button', { name: 'Retry', exact: true }).click();
    await waitLoaded(page, 'OLDEST0');
    await page.getByText('Start of this conversation', { exact: true }).waitFor();
    assert.ok(await isLoaded(page, 'MIDDLE0'), 'the read page is retained');
    assert.deepEqual(errors, []);
  },
);

historyTest(
  'an expired cursor reads the same edge again by id and keeps the reader on their row',
  async (t) => {
    const { page, errors } = await openHistoryFixture(t);
    page.setDefaultTimeout(3500);
    await page.evaluate('window.middle()');
    await waitLoaded(page, 'NEWEST0');
    await page.evaluate('window.settle(48)');
    // The receipt above it turns its minimum count exact once the turn start is read.
    const before = await rowInView(page, 'info-MIDDLE');
    const count = await page.evaluate<number>('window.requests.length');
    await page.evaluate('window.dataChanged=true');
    // A pointer click would first scroll the button at the top into view.
    await page
      .getByRole('button', { name: 'Load earlier messages', exact: true })
      .evaluate((button: HTMLElement) => button.click());
    await waitLoaded(page, 'OLDEST0');
    await page.evaluate('window.settle(24)');
    assert.deepEqual((await page.evaluate<string[]>('window.requests')).slice(count), [
      'oldest',
      'MIDDLE0',
    ]);
    assert.ok(await isLoaded(page, 'MIDDLE0'), 'the read rows stay');
    const after = await rowInView(page, before.id);
    assert.ok(
      Math.abs(after.offset - before.offset) <= 2,
      `${before.id} moved from ${before.offset} to ${after.offset}`,
    );
    assert.deepEqual(errors, []);
  },
);

historyTest(
  'partial and unverified saved histories never claim to be the conversation start',
  async (t) => {
    for (const status of ['partial', 'ambiguous', undefined]) {
      const { page, errors } = await openHistoryFixture(t);
      page.setDefaultTimeout(3500);
      await page.evaluate((value) => {
        Object.assign(window, { singlePage: true, historyStatus: value });
      }, status);
      await page.evaluate('window.primeLive()');
      await page.getByText('Live 19', { exact: true }).waitFor();
      await page.evaluate('window.settle(24)');
      await page.getByTestId('conversation-scroll-container').evaluate((element) => {
        element.scrollTop = 0;
      });
      await page.getByText('NEWEST 0', { exact: true }).waitFor();
      await page.evaluate('window.settle(24)');
      assert.equal(await page.getByText('Start of this conversation', { exact: true }).count(), 0);
      if (status)
        await page
          .getByText('Showing available history; its full range could not be verified.', {
            exact: true,
          })
          .waitFor();
      assert.deepEqual(errors, []);
    }
  },
);

historyTest(
  'find counts every loaded row and its scrolling never reads adjacent history',
  async (t) => {
    const { page, errors } = await openHistoryFixture(t);
    const cdp = await page.context().newCDPSession(page);
    await page.evaluate('window.start()');
    const scroller = page.getByTestId('conversation-scroll-container');
    await waitLoaded(page, 'OLDEST11');
    const requests = await page.evaluate<string[]>('window.requests');
    assert.deepEqual(requests.slice(-2), ['middle', 'oldest']);
    await page.keyboard.press('Control+f');
    const search = page.getByTestId('transcript-search-bar');
    await search.getByRole('searchbox').fill('concealed tool result');
    await search.getByText('0/0').waitFor();
    // Verbose view shows tool details, so every loaded tool result counts, mounted or not.
    await page.evaluate('window.detail("verbose")');
    await search.getByText('1/3').waitFor();
    // Slow rendering must not turn a programmatic search jump into history paging.
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 12 });
    await search.getByRole('searchbox').fill('no current-page match');
    await search.getByText('0/0').waitFor();
    await scroller.hover();
    await page.mouse.wheel(0, -(await scroller.evaluate((element) => element.scrollHeight)));
    await page.waitForFunction(
      () =>
        document.querySelector('[data-testid="conversation-scroll-container"]')!.scrollTop === 0,
    );
    await page.evaluate('window.settle()');
    await search.getByRole('searchbox').fill('concealed tool result');
    await search.getByText('1/3').waitFor();
    await page.evaluate('window.settle()');
    await page.evaluate('window.settle()');
    assert.deepEqual(
      await page.evaluate('window.requests'),
      requests,
      'search scrolling must not request an adjacent history page',
    );
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await page.evaluate('window.detail("summary")');
    await search.getByText('0/0').waitFor();
    assert.deepEqual(errors, []);
  },
);

historyTest(
  'a saved-search jump lands in the transcript and back to results returns to the reading row',
  async (t) => {
    const { page, errors } = await openHistoryFixture(t);
    await page.evaluate('window.start()');
    const stream = page.getByTestId('conversation-stream');
    await waitLoaded(page, 'OLDEST11');
    await page.evaluate('window.settle(48)');
    await page.keyboard.press('Control+f');
    const search = page.getByTestId('transcript-search-bar');
    await search.getByRole('searchbox').fill('needle');
    await search.getByText('0/0').waitFor();
    await search.getByRole('combobox').selectOption('session', { timeout: 1500 });
    await page.evaluate('window.settle(12)');
    const reading = await rowInView(page);
    await search.getByText('Archived needle', { exact: true }).click();
    assert.equal(await search.getByText('0/0').count(), 0);
    await stream.getByText('Located record', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Back to results' }).click();
    await waitLoaded(page, reading.id);
    await page.locator(`[data-msg-id="${reading.id}"]`).waitFor();
    await search.getByText('Archived needle', { exact: true }).waitFor();
    await page.waitForFunction(
      () => document.activeElement?.getAttribute('data-hit-id') === 'unique-hit',
    );
    for (const [kind, mode] of [
      ['tool', 'summary'],
      ['thinking', 'summary'],
      ['thinking', 'normal'],
      ['mixed', 'normal'],
    ]) {
      await page.evaluate((value) => {
        Object.assign(window, { locatedKind: value });
      }, kind);
      await page.evaluate((value) => {
        const detail = (window as unknown as { detail: (mode: string) => void }).detail;
        detail(value);
      }, mode);
      await search.getByText('Archived needle', { exact: true }).click();
      await stream
        .getByText(`Located ${kind === 'mixed' ? 'tool' : kind} detail`, { exact: true })
        .waitFor({ timeout: 3000 });
      if (kind === 'mixed') {
        await stream.getByText('Second located tool detail', { exact: true }).waitFor();
        await stream.getByText('Located thinking detail', { exact: true }).waitFor();
      }
      assert.equal(
        await page.evaluate(() => document.activeElement?.getAttribute('data-source-item')),
        kind === 'mixed' ? 'located-answer' : `located-${kind}`,
      );
      await page.getByRole('button', { name: 'Back to results' }).click();
      if (mode === 'summary') assert.equal(await stream.getByTestId('tool-call-card').count(), 0);
      await page.waitForFunction(
        () => document.activeElement?.getAttribute('data-hit-id') === 'unique-hit',
      );
    }
    await page.evaluate('window.detail("normal")');
    await page.keyboard.press('Escape');
    assert.deepEqual(errors, []);
  },
);

historyTest(
  'closing a search opened before the first follow returns to the newest rows',
  async (t) => {
    const { page, errors } = await openHistoryFixture(t);
    // Rows mount in one task and the follow to them runs in a later frame. Open the search between
    // the two, as a key press on a slow runner does (Issue 256).
    await page.evaluate(async () => {
      const frame = window.requestAnimationFrame.bind(window);
      const held: FrameRequestCallback[] = [];
      window.requestAnimationFrame = ((callback: FrameRequestCallback) => {
        held.push(callback);
        return 0;
      }) as typeof window.requestAnimationFrame;
      try {
        const mounted = new Promise<void>((resolve) => {
          const observer = new MutationObserver(() => {
            if (!document.querySelector('[data-testid="conversation-stream"] [data-window-row]'))
              return;
            observer.disconnect();
            resolve();
          });
          observer.observe(document.getElementById('root')!, { childList: true, subtree: true });
        });
        await (window as unknown as { start(): Promise<void> }).start();
        await mounted;
        window.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'f',
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
          }),
        );
      } finally {
        window.requestAnimationFrame = frame;
        for (const callback of held) frame(callback);
      }
    });
    await page.getByTestId('transcript-search-bar').waitFor();
    await atBottom(page);
    await page.evaluate('window.settle(24)');
    await page.keyboard.press('Escape');
    await page.getByTestId('transcript-search-bar').waitFor({ state: 'detached' });
    await page.evaluate('window.settle(24)');
    const distance = await page
      .getByTestId('conversation-scroll-container')
      .evaluate((element) => element.scrollHeight - element.scrollTop - element.clientHeight);
    assert.ok(distance < 32, `reader left ${distance}px above the newest rows`);
    assert.deepEqual(errors, []);
  },
);

historyTest(
  'a search hit already in the transcript reuses its rows and their open state',
  async (t) => {
    const { page, errors } = await openHistoryFixture(t);
    const cdp = await page.context().newCDPSession(page);
    // Keep this interaction valid on a slower renderer too.
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 });
    await page.evaluate('window.locatedKind="same-page";window.locate("newest")');
    const stream = page.getByTestId('conversation-stream');
    await stream.getByText('NEWEST 11', { exact: true }).waitFor();
    await page.evaluate('window.settle(24)');
    const requests = await page.evaluate<string[]>('window.requests');
    await stream.getByTestId('process-receipt-tool_cluster').getByRole('button').first().click();
    const reusedTool = stream.getByTestId('tool-call-card');
    await reusedTool.waitFor();
    assert.equal(
      await reusedTool.getByRole('button').first().getAttribute('aria-expanded'),
      'false',
    );
    await page.keyboard.press('Control+f');
    const search = page.getByTestId('transcript-search-bar');
    await search.getByRole('searchbox').fill('needle');
    await search.getByRole('combobox').selectOption('session');
    await search.getByText('Archived needle', { exact: true }).click();
    await page.waitForFunction(
      () => document.activeElement?.getAttribute('data-source-item') === 'NEWEST0',
    );
    await page.getByRole('button', { name: 'Back to results' }).click();
    await reusedTool.waitFor();
    await page.waitForFunction(
      () => document.activeElement?.getAttribute('data-hit-id') === 'unique-hit',
    );
    assert.deepEqual(await page.evaluate('window.requests'), requests);
    assert.equal(
      await reusedTool.getByRole('button').first().getAttribute('aria-expanded'),
      'false',
    );
    assert.deepEqual(errors, []);
  },
);

type HistoryGesture = 'keyboard' | 'touch' | 'scrollbar';

async function sendHistoryTouch(
  page: Page,
  type: 'touchstart' | 'touchmove',
  clientY: number,
): Promise<void> {
  await page.getByTestId('conversation-scroll-container').evaluate(
    (element, { type, clientY }) => {
      const touch = new Touch({ identifier: 1, target: element, clientX: 100, clientY });
      element.dispatchEvent(new TouchEvent(type, { touches: [touch], bubbles: true }));
    },
    { type, clientY },
  );
}

async function dispatchHistoryGesture(
  page: Page,
  input: HistoryGesture,
  direction: 'older' | 'newer',
): Promise<void> {
  const stream = page.getByTestId('conversation-stream');
  if (input === 'keyboard') {
    // Any mounted row: key presses from inside the transcript page it.
    await stream.locator('[data-msg-id]').first().focus();
    await page.keyboard.press(direction === 'newer' ? 'End' : 'Home');
    return;
  }
  if (input === 'touch') {
    await sendHistoryTouch(page, 'touchstart', 300);
    await sendHistoryTouch(page, 'touchmove', direction === 'newer' ? 200 : 400);
  } else await sendHistoryPointer(page, 'pointerdown');
  await page.getByTestId('conversation-scroll-container').evaluate((element, direction) => {
    element.scrollTop = direction === 'newer' ? element.scrollHeight : 0;
  }, direction);
}

for (const input of ['keyboard', 'touch', 'scrollbar'] as const) {
  historyTest(`${input} reads earlier history and keeps every already-read row`, async (t) => {
    const { page, errors } = await openHistoryFixture(t, input === 'scrollbar');
    const scroller = page.getByTestId('conversation-scroll-container');
    await startUnread(page, 'older');
    await scroller.evaluate((element) => {
      element.scrollTop = 100;
    });
    await page.evaluate('window.settle()');
    const before = await page.evaluate<number>('window.requests.length');
    await dispatchHistoryGesture(page, input, 'older');
    await page.waitForFunction(
      (count) => (window as unknown as { requests: string[] }).requests.length > count,
      before,
    );
    await waitLoaded(page, 'MIDDLE11');
    assert.ok(await isLoaded(page, 'NEWEST11'));
    await page.evaluate('window.settle(48)');
    if (input === 'scrollbar') await sendHistoryPointer(page, 'pointerup');
    // Reversing over already-read content must not refetch or change source.
    const requests = await page.evaluate('window.requests');
    const ids = await loadedIds(page);
    await dispatchHistoryGesture(page, input, 'newer');
    await page.evaluate('window.settle(48)');
    if (input === 'scrollbar') await sendHistoryPointer(page, 'pointercancel');
    assert.deepEqual(await page.evaluate('window.requests'), requests);
    assert.deepEqual(await loadedIds(page), ids);
    assert.deepEqual(errors, []);
  });
}

historyTest(
  'a located page reads the rows below it as the reader nears them and keeps what it read',
  async (t) => {
    const { page, errors } = await openHistoryFixture(t);
    page.setDefaultTimeout(5000);
    const scroller = page.getByTestId('conversation-scroll-container');
    await startUnread(page, 'newer');
    for (let step = 0; step < 60 && !(await isLoaded(page, 'NEWEST11')); step += 1) {
      await scroller.evaluate((element) => {
        element.scrollTop = element.scrollHeight;
      });
      await page.evaluate('window.settle()');
    }
    assert.ok(await isLoaded(page, 'MIDDLE11'));
    assert.ok(await isLoaded(page, 'NEWEST11'));
    assert.ok(await isLoaded(page, 'OLDEST0'));
    assert.equal(await page.getByTestId('transcript-gap').count(), 0);
    await scroller.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    await atBottom(page);
    const requests = await page.evaluate<string[]>('window.requests');
    assert.deepEqual(requests.slice(-2), ['middle', 'newest']);
    await scroller.evaluate((element) => {
      element.scrollTop = 0;
    });
    await page.evaluate('window.settle(48)');
    assert.deepEqual(await page.evaluate('window.requests'), requests);
    assert.deepEqual(errors, []);
  },
);
