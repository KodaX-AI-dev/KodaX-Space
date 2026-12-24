import { useEffect, useMemo } from 'react';
import { BOARD_MARGIN, boardExtent, parseBoard, type Board } from '@kodax-space/space-ipc-schema';
import { useArtifactRead } from '../artifact/useArtifacts.js';
import { loadAssetPicture } from '../assets/useAssets.js';
import { BoardPlane } from './BoardItems.js';

interface PrintedBoard {
  readonly id: string;
  readonly version: number;
}

/** `#board-print?id=…&v=…`, which deck-pdf.ts opens in a window nobody sees. */
export function parseBoardPrintHash(hash: string): PrintedBoard | null {
  const [name, query] = hash.replace(/^#/, '').split('?');
  const params = new URLSearchParams(query);
  const id = params.get('id');
  const version = Number(params.get('v'));
  return name === 'board-print' && id && Number.isInteger(version) ? { id, version } : null;
}

export function BoardPrint({ id, version }: PrintedBoard): JSX.Element | null {
  const { payload } = useArtifactRead(id, version);
  const board = useMemo(() => parseBoard(payload?.content ?? ''), [payload]);
  return board && <Printed board={board} />;
}

/** The board alone, its corner in the corner of the page. Says on <html> when it can be taken. */
function Printed({ board }: { readonly board: Board }): JSX.Element {
  const { x, y, w, h } = boardExtent(board.items, BOARD_MARGIN) ?? { x: 0, y: 0, w: 1280, h: 720 };
  useEffect(() => {
    let active = true;
    const pictures = board.items.flatMap((item) => (item.type === 'image' ? [item.asset] : []));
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
  }, [board]);
  return (
    <div className="board-print" style={{ width: w, height: h }}>
      <div className="board-plane" style={{ transform: `translate(${-x}px, ${-y}px)` }}>
        <BoardPlane board={board} />
      </div>
    </div>
  );
}
