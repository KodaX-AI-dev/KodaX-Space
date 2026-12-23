import { useEffect, useMemo } from 'react';
import { parseSlideDeck, type SlideDeck } from '@kodax-space/space-ipc-schema';
import { useArtifactRead } from '../artifact/useArtifacts.js';
import { loadAssetPicture } from '../assets/useAssets.js';
import { SlidePageView } from './SlidePageView.js';

interface PrintedDeck {
  readonly id: string;
  readonly version: number;
}

/** `#deck-print?id=…&v=…`, which deck-pdf.ts opens in a window nobody sees. */
export function parseDeckPrintHash(hash: string): PrintedDeck | null {
  const [name, query] = hash.replace(/^#/, '').split('?');
  const params = new URLSearchParams(query);
  const id = params.get('id');
  const version = Number(params.get('v'));
  return name === 'deck-print' && id && Number.isInteger(version) ? { id, version } : null;
}

export function DeckPrint({ id, version }: PrintedDeck): JSX.Element | null {
  const { payload } = useArtifactRead(id, version);
  const deck = useMemo(() => parseSlideDeck(payload?.content ?? ''), [payload]);
  return deck && <SlidesPrint deck={deck} />;
}

/**
 * Every page of the deck on a sheet of its own size, for the PDF. Says on <html> when it can be
 * printed; the main process waits for that (see deck-pdf.ts).
 */
function SlidesPrint({ deck }: { readonly deck: SlideDeck }): JSX.Element {
  useEffect(() => {
    let active = true;
    const pictures = deck.pages.flatMap((page) =>
      page.elements.flatMap((element) => (element.type === 'image' ? [element.asset] : [])),
    );
    void (async () => {
      await Promise.all(pictures.map(loadAssetPicture));
      await document.fonts.ready;
      // One more turn, so the pictures just read are in the page before they are decoded.
      await new Promise((resolve) => setTimeout(resolve, 0));
      await Promise.all([...document.images].map((image) => image.decode().catch(() => undefined)));
      if (active) document.documentElement.dataset.printReady = 'true';
    })();
    return () => {
      active = false;
    };
  }, [deck]);
  return (
    <div className="slides-print">
      {deck.pages.map((page, index) => (
        <div key={page.id} className="slides-print-page">
          <SlidePageView page={page} styleId={deck.style} number={index + 1} brand={deck.brand} />
        </div>
      ))}
    </div>
  );
}
