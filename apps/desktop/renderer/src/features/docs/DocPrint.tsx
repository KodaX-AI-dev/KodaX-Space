import { useEffect, useMemo } from 'react';
import { parseDoc, type Doc } from '@kodax-space/space-ipc-schema';
import { useArtifactRead } from '../artifact/useArtifacts.js';
import { loadAssetPicture } from '../assets/useAssets.js';
import { DocBody } from './DocView.js';

interface PrintedDoc {
  readonly id: string;
  readonly version: number;
}

/** `#doc-print?id=…&v=…`, which deck-pdf.ts opens in a window nobody sees. */
export function parseDocPrintHash(hash: string): PrintedDoc | null {
  const [name, query] = hash.replace(/^#/, '').split('?');
  const params = new URLSearchParams(query);
  const id = params.get('id');
  const version = Number(params.get('v'));
  return name === 'doc-print' && id && Number.isInteger(version) ? { id, version } : null;
}

export function DocPrint({ id, version }: PrintedDoc): JSX.Element | null {
  const { payload } = useArtifactRead(id, version);
  const doc = useMemo(() => parseDoc(payload?.content ?? ''), [payload]);
  return doc && <Printed doc={doc} />;
}

/** The words alone: the printer cuts them into pages. Says on <html> when it can begin. */
function Printed({ doc }: { readonly doc: Doc }): JSX.Element {
  useEffect(() => {
    let active = true;
    const pictures = doc.blocks.flatMap((block) => (block.type === 'image' ? [block.asset] : []));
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
  }, [doc]);
  return (
    <div className="doc-print">
      <DocBody doc={{ ...doc, blocks: doc.blocks.filter((block) => block.type !== 'pending') }} />
    </div>
  );
}
