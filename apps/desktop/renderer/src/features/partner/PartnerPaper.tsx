// Sheets of paper being worked on: a document written line by line, a table filled in cell by cell,
// a contract read and marked. All motion on them hangs on one number, --feed: how far the work has
// come (see partner.css).

import type { CSSProperties } from 'react';
import { useI18n } from '../../i18n/I18nProvider.js';
import { paperSamples, type PaperSamples } from './paperSamples.js';
import type { PartnerOfficeTaskId } from './partnerOfficeTasks.js';

/** Something on the sheet, written when the sheet has come out this far. */
const at = (share: number, style?: CSSProperties): CSSProperties =>
  ({ '--at': share, ...style }) as CSSProperties;

/** How long a sheet gets, in percent of its width: a low window has to follow the work on it. */
const long = (length: number): CSSProperties => ({ '--length': `${length}cqw` }) as CSSProperties;

export type PaperKind = Exclude<PartnerOfficeTaskId, 'slides'>;
export interface Sheet {
  readonly kind: PaperKind;
  readonly topic: string;
  /** False once it carries the user's own words: what is below is then theirs to fill. */
  readonly sample: boolean;
}

/** Sample words, or a plain bar where the user's own would be. */
function Ink({
  sheet,
  share,
  width,
  className = '',
  children,
}: {
  readonly sheet: Sheet;
  readonly share: number;
  readonly width: number;
  readonly className?: string;
  readonly children: string;
}): JSX.Element {
  return (
    <p className={`paper-ink ${className}`} style={at(share)}>
      {sheet.sample ? children : <span className="paper-bar" style={{ width: `${width}%` }} />}
    </p>
  );
}

function DocumentSheet({ sheet, samples }: { sheet: Sheet; samples: PaperSamples }): JSX.Element {
  let row = 0;
  const next = (): number => 0.11 + row++ * 0.077;
  return (
    <div
      className="paper-scroll px-[10cqw] pt-[7cqw] text-[2.55cqw] leading-[1.85]"
      style={long(74)}
    >
      <p className="paper-ink mb-[2.6cqw] text-[4.6cqw] font-bold leading-[1.2]" style={at(0.03)}>
        {sheet.topic}
      </p>
      {samples.document.parts.map(({ head, lines }, part) => (
        <div key={head} className="mb-[2cqw]">
          <Ink sheet={sheet} share={next()} width={24} className="font-semibold">
            {head}
          </Ink>
          {lines.map((line, index) => (
            <Ink
              key={line}
              sheet={sheet}
              share={next()}
              width={[96, 78, 90, 84, 62, 88, 70][part * 2 + index]!}
              className="whitespace-nowrap text-fg-secondary"
            >
              {line}
            </Ink>
          ))}
        </div>
      ))}
    </div>
  );
}

function TableSheet({ sheet, samples }: { sheet: Sheet; samples: PaperSamples }): JSX.Element {
  const { rows } = samples.spreadsheet;
  const last = rows.length - 1;
  return (
    <div className="paper-scroll text-[2.4cqw]" style={long(58)}>
      <p className="paper-ink px-[4cqw] py-[2.6cqw] text-[2.9cqw] font-semibold" style={at(0.02)}>
        {sheet.topic}
      </p>
      <div className="relative">
        {rows.map((row, y) => (
          <div
            key={y}
            className={`grid h-[8.1cqw] grid-cols-[1.2fr_1fr_1.2fr_1fr] items-center border-t border-border-default ${
              y === 0 ? 'text-fg-muted' : y === last ? 'font-semibold text-accent-ink' : ''
            }`}
          >
            {row.map((cell, x) => (
              <span
                key={x}
                className={`flex h-full items-center border-border-default px-[4cqw] ${x === 0 ? '' : 'border-l'} ${x === 3 ? 'justify-end' : ''}`}
              >
                <span className="paper-ink" style={at(0.09 + y * 0.145 + x * 0.036)}>
                  {sheet.sample || cell === '' ? (
                    cell
                  ) : (
                    <span className="paper-bar" style={{ width: `${x === 3 ? 6 : 9}cqw` }} />
                  )}
                </span>
              </span>
            ))}
          </div>
        ))}
        {/* The cell being filled in, moving down with the sheet. */}
        <span className="paper-cell" aria-hidden />
      </div>
    </div>
  );
}

function ReviewSheet({ sheet, samples }: { sheet: Sheet; samples: PaperSamples }): JSX.Element {
  return (
    <div className="paper-scroll px-[8cqw] pt-[7cqw] text-[2.6cqw]" style={long(52)}>
      <p className="paper-ink mb-[3cqw] text-[4.2cqw] font-bold leading-[1.2]" style={at(0.03)}>
        {sheet.topic}
      </p>
      {samples.review.lines.map(([before, marked, after, note], index) => {
        const share = 0.13 + index * 0.26;
        return (
          <div key={note} className="mb-[3.2cqw]">
            <p className="paper-ink whitespace-nowrap leading-[1.7]" style={at(share)}>
              {sheet.sample ? (
                <>
                  {before}
                  <mark className="paper-mark" style={at(share + 0.1)}>
                    {marked}
                  </mark>
                  {after}
                </>
              ) : (
                <span className="paper-bar" style={{ width: `${[88, 74, 82][index]}%` }} />
              )}
            </p>
            <p
              className="paper-pop text-[2.1cqw] leading-[1.7] text-accent-ink"
              style={at(share + 0.14)}
            >
              {sheet.sample ? note : '\u00a0'}
            </p>
          </div>
        );
      })}
    </div>
  );
}

const SHEETS: Readonly<
  Record<PaperKind, (props: { sheet: Sheet; samples: PaperSamples }) => JSX.Element>
> = { document: DocumentSheet, spreadsheet: TableSheet, review: ReviewSheet };

export function PartnerPaper({
  sheet,
  feed,
  pace,
}: {
  readonly sheet: Sheet;
  readonly feed: number;
  /** A demonstration takes its time; a sheet someone writes for keeps up with them. */
  readonly pace: 'demo' | 'quick';
}): JSX.Element {
  const { effectiveLocale } = useI18n();
  const Content = SHEETS[sheet.kind];
  return (
    <div className="partner-paper-feed">
      <div className="partner-paper" data-pace={pace} style={{ '--until': feed } as CSSProperties}>
        <Content sheet={sheet} samples={paperSamples(effectiveLocale)} />
      </div>
    </div>
  );
}
