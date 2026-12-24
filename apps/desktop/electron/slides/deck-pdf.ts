// Prints a deck, a document or a whiteboard from the same components the user sees, in a window that
// is never shown.

import type { WebContents } from 'electron';
import { BOARD_MARGIN, boardExtent, DOC_PAGE, type Board } from '@kodax-space/space-ipc-schema';
import { APP_PROTOCOL_INDEX_URL, APP_PROTOCOL_ORIGIN } from '../window/app-protocol-policy.js';
import { installNavigationGuards } from '../window/navigation-guards.js';

const READY_TIMEOUT_MS = 30_000;

interface DeckPrinting {
  readonly preloadPath: string;
  readonly devServerUrl: string | undefined;
}

let printing: DeckPrinting | null = null;

/** Called from main with the paths the app's own windows use. */
export function setUpDeckPrinting(paths: DeckPrinting): void {
  printing = paths;
}

/** The page sets this once its pictures are drawn; see SlidesPrint in the renderer. */
async function untilReady(contents: WebContents): Promise<void> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const ready: unknown = await contents.executeJavaScript(
      `document.documentElement.dataset.printReady === 'true'`,
    );
    if (ready === true) return;
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
  throw new Error('The deck could not be laid out for printing.');
}

/** Loads a page of the app that shows one finished work, and takes from it what is wanted. */
async function printWork(
  page: 'deck-print' | 'doc-print' | 'board-print',
  id: string,
  version: number,
  take: (contents: WebContents) => Promise<Buffer>,
): Promise<Buffer> {
  if (!printing) throw new Error('Printing is not set up yet.');
  const { preloadPath, devServerUrl } = printing;
  const { BrowserWindow, shell } = await import('electron');
  const window = new BrowserWindow({
    width: 1280,
    height: 720,
    show: false,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });
  try {
    installNavigationGuards(window.webContents, {
      devServerUrl,
      allowedAppOrigin: APP_PROTOCOL_ORIGIN,
      openExternal: (url) => void shell.openExternal(url),
    });
    const query = new URLSearchParams({ id, v: String(version) });
    await window.loadURL(`${devServerUrl ?? APP_PROTOCOL_INDEX_URL}#${page}?${query}`);
    await untilReady(window.webContents);
    return await take(window.webContents);
  } finally {
    window.destroy();
  }
}

const asPdf =
  (options: Electron.PrintToPDFOptions) =>
  (contents: WebContents): Promise<Buffer> =>
    contents.printToPDF({ printBackground: true, ...options });

export const printDeck = (id: string, version: number): Promise<Buffer> =>
  printWork('deck-print', id, version, asPdf({ preferCSSPageSize: true }));

const inches = (millimetres: number): number => millimetres / 25.4;
/** The pages of a document are cut by the printer, which also numbers them. */
export const printDoc = (id: string, version: number): Promise<Buffer> =>
  printWork(
    'doc-print',
    id,
    version,
    asPdf({
      pageSize: 'A4',
      margins: {
        top: inches(DOC_PAGE.top),
        bottom: inches(DOC_PAGE.top),
        left: inches(DOC_PAGE.side),
        right: inches(DOC_PAGE.side),
      },
      displayHeaderFooter: true,
      headerTemplate: '<span></span>',
      footerTemplate:
        '<div style="width:100%;text-align:center;font:8pt Arial;color:#777"><span class="pageNumber"></span></div>',
    }),
  );

/** The largest page there may be, in pixels of the board, and as much as a picture should have. */
const [MOST_PAGE, MOST_PIXELS] = [19_000, 60_000_000];
/** Longer than this no picture is taken. */
const MOST_SIDE = 16_000;
/** A board on a page as large as it is, or as a picture twice as sharp. */
export function printBoard(
  id: string,
  version: number,
  { items }: Board,
  as: 'pdf' | 'png',
): Promise<Buffer> {
  const { w, h } = boardExtent(items, BOARD_MARGIN) ?? { w: 1280, h: 720 };
  return printWork('board-print', id, version, async (contents) => {
    if (as === 'pdf') {
      const scale = Math.min(1, MOST_PAGE / Math.max(w, h));
      const pageSize = { width: (w * scale) / 96, height: (h * scale) / 96 };
      return asPdf({ pageSize, scale, margins: { marginType: 'none' }, pageRanges: '1' })(contents);
    }
    contents.debugger.attach('1.3');
    const { data } = (await contents.debugger.sendCommand('Page.captureScreenshot', {
      ...{ format: 'png', captureBeyondViewport: true },
      clip: {
        ...{ x: 0, y: 0, width: w, height: h },
        scale: Math.min(2, Math.sqrt(MOST_PIXELS / (w * h)), MOST_SIDE / Math.max(w, h)),
      },
    })) as { data: string };
    return Buffer.from(data, 'base64');
  });
}
