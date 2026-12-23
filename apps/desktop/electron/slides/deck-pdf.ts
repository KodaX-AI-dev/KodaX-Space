// Prints a deck to PDF from the same page component the user sees, in a window that is never shown.

import type { WebContents } from 'electron';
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

export async function printDeck(id: string, version: number): Promise<Buffer> {
  if (!printing) throw new Error('Printing is not set up yet.');
  const { preloadPath, devServerUrl } = printing;
  const { BrowserWindow, shell } = await import('electron');
  const page = new BrowserWindow({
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
    installNavigationGuards(page.webContents, {
      devServerUrl,
      allowedAppOrigin: APP_PROTOCOL_ORIGIN,
      openExternal: (url) => void shell.openExternal(url),
    });
    const query = new URLSearchParams({ id, v: String(version) });
    await page.loadURL(`${devServerUrl ?? APP_PROTOCOL_INDEX_URL}#deck-print?${query}`);
    await untilReady(page.webContents);
    return await page.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true });
  } finally {
    page.destroy();
  }
}
