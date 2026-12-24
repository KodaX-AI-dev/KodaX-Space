// A document to look at: the small ones on cards, earlier versions, and the print. The one being
// written in is drawn by the text editor, with the same classes.

import { createElement, Fragment, type CSSProperties, type ReactNode } from 'react';
import {
  blockWords,
  DOC_CHART,
  docChartStyle,
  docFeet,
  docItemSign,
  docNumbers,
  docStyle,
  endsFoot,
  isWritten,
  type Doc,
  type DocBlock,
  type DocRun,
  docCellAlign,
  docCells,
  docRowCells,
} from '@kodax-space/space-ipc-schema';
import { useAssetPicture } from '../assets/useAssets.js';
import { SlideChart } from '../slides/SlideCharts.js';
import { docData, docVars, lineData, lineTag, looksCss, type DocLine } from './docLook.js';

/** Only addresses that open a page or a letter lead anywhere. */
const isAddress = (link: string): boolean => /^(https?:\/\/|mailto:)/i.test(link);

function Words({ runs }: { readonly runs: readonly DocRun[] }): JSX.Element {
  return (
    <>
      {runs.map((run, at) => {
        const { text, bold, italic, underline, strike, code, link } = run;
        const css = looksCss(run);
        let words: ReactNode = text;
        if (code) words = <code className="doc-code">{words}</code>;
        if (bold) words = <strong>{words}</strong>;
        if (italic) words = <em>{words}</em>;
        const lines = [underline && 'underline', strike && 'line-through'].filter(Boolean);
        const style: CSSProperties = {
          ...{ color: css.color, backgroundColor: css['background-color'] },
          ...{ fontSize: css['font-size'], fontFamily: css['font-family'] },
          ...(lines.length > 0 ? { textDecoration: lines.join(' ') } : {}),
        };
        const plain = Object.keys(css).length === 0 && lines.length === 0;
        if (!plain) words = <span style={style}>{words}</span>;
        const foot = endsFoot(runs, at) && <span className="doc-foot" title={run.foot} />;
        return link && isAddress(link) ? (
          <Fragment key={at}>
            <a className="doc-link" href={link} target="_blank" rel="noreferrer">
              {words}
            </a>
            {foot}
          </Fragment>
        ) : (
          <span key={at}>
            {words}
            {foot}
          </span>
        );
      })}
    </>
  );
}

/** A chart as wide as the text, in the colors of the document. */
export function DocChart({
  block,
  styleId,
}: {
  readonly block: Extract<DocBlock, { type: 'chart' }>;
  readonly styleId: string;
}): JSX.Element {
  const { id, chart, categories, series, mark, caption } = block;
  return (
    <figure className="doc-figure">
      <div style={{ aspectRatio: `${DOC_CHART.w} / ${DOC_CHART.h}` }}>
        <SlideChart
          element={{
            ...{ type: 'chart', id, x: 0, y: 0, ...DOC_CHART, chart, categories, series },
            ...(mark === undefined ? {} : { mark }),
          }}
          style={docChartStyle(docStyle(styleId))}
        />
      </div>
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  );
}

export function DocPicture({
  block,
}: {
  readonly block: Extract<DocBlock, { type: 'image' }>;
}): JSX.Element {
  const url = useAssetPicture(block.asset);
  return (
    <figure className="doc-figure" data-align={block.align ?? 'center'}>
      {url ? (
        <img src={url} alt={block.caption ?? ''} style={{ width: `${block.width * 100}%` }} />
      ) : (
        <span className="doc-missing" style={{ width: `${block.width * 100}%` }} />
      )}
      {block.caption && <figcaption>{block.caption}</figcaption>}
    </figure>
  );
}

export function DocContents({
  blocks,
  onGo,
}: {
  readonly blocks: readonly DocBlock[];
  /** In the editor a heading is gone to by a press. */
  readonly onGo?: (block: string) => void;
}): JSX.Element {
  return (
    <div className="doc-toc">
      {blocks.flatMap((block) =>
        block.type === 'heading' && block.level > 0 && blockWords(block) !== ''
          ? [
              <span
                key={block.id}
                data-level={block.level}
                {...(onGo ? { role: 'link', onClick: () => onGo(block.id) } : {})}
              >
                {blockWords(block)}
              </span>,
            ]
          : [],
      )}
    </div>
  );
}

/** What the footnotes say, below everything. In the Word file each is at the foot of its page. */
export function DocFeet({
  blocks,
  onGo,
}: {
  readonly blocks: readonly DocBlock[];
  /** In the editor a press leads to the number in the text. */
  readonly onGo?: (at: number) => void;
}): JSX.Element | null {
  const feet = docFeet(blocks);
  if (feet.length === 0) return null;
  return (
    <ol className="doc-feet" data-testid="doc-feet">
      {feet.map(({ text }, at) => (
        <li key={at} {...(onGo ? { role: 'link', onClick: () => onGo(at) } : {})}>
          {text}
        </li>
      ))}
    </ol>
  );
}

function Block({
  block,
  doc,
  number,
}: {
  readonly block: DocBlock;
  readonly doc: Doc;
  readonly number: number | undefined;
}): JSX.Element | null {
  if (isWritten(block)) {
    const { runs, ...line } = block;
    return createElement(
      lineTag(line as DocLine),
      {
        className: 'doc-line',
        ...lineData(line as DocLine),
        ...(line.type === 'item'
          ? { 'data-sign': docItemSign(line.list, line.level, number) }
          : {}),
        ...(line.leading === undefined ? {} : { style: { lineHeight: line.leading } }),
      },
      <Words runs={runs} />,
    );
  }
  switch (block.type) {
    case 'table':
      return (
        <table className="doc-table">
          {block.widths && (
            <colgroup>
              {block.widths.map((width, at) => (
                <col key={at} style={{ width: `${width * 100}%` }} />
              ))}
            </colgroup>
          )}
          <tbody>
            {docCells(block).map((_, at, all) => (
              <tr key={at}>
                {docRowCells(all, at).map((cell) => {
                  const { column, down, across } = cell;
                  const Cell = at === 0 && block.header !== false ? 'th' : 'td';
                  return (
                    <Cell
                      key={column}
                      rowSpan={down}
                      colSpan={across}
                      style={{ textAlign: docCellAlign(block, cell) }}
                    >
                      <Words runs={block.rows[at]![column]!} />
                    </Cell>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      );
    case 'chart':
      return <DocChart block={block} styleId={doc.style} />;
    case 'image':
      return <DocPicture block={block} />;
    case 'rule':
      return <hr className="doc-rule" />;
    case 'break':
      return <div className="doc-break" />;
    case 'toc':
      return <DocContents blocks={doc.blocks} />;
    case 'pending':
      return <div className="doc-pending">{block.about}</div>;
  }
}

/** The words of a document on their own; the paper around them belongs to whoever shows it. */
export function DocBody({
  doc,
  most,
}: {
  readonly doc: Doc;
  /** Only so many blocks, for a small one whose end nobody sees. */
  readonly most?: number;
}): JSX.Element {
  const numbers = docNumbers(doc.blocks);
  return (
    <div className="doc-body" style={docVars(doc.style)} {...docData(doc.style)}>
      {doc.blocks.slice(0, most).map((block) => (
        <Block key={block.id} block={block} doc={doc} number={numbers.get(block.id)} />
      ))}
      {most === undefined && <DocFeet blocks={doc.blocks} />}
    </div>
  );
}

/** The first page, as small as the room it is given. */
export const DocThumb = ({ doc }: { readonly doc: Doc }): JSX.Element => (
  <div className="doc-thumb" aria-hidden>
    <div className="doc-sheet">
      <DocBody doc={doc} most={24} />
    </div>
  </div>
);
