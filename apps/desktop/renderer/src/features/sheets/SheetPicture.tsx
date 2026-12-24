// A table that is only looked at: an earlier version, a card, a template.

import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  chartData,
  hiddenRows,
  ruledLooks,
  SheetCalc,
  sheetStyle,
  type SheetBook,
} from '@kodax-space/space-ipc-schema';
import { SheetCells, SheetLines } from './SheetCells.js';
import { SheetChartDraw } from './SheetChartDraw.js';
import { chartBox } from './SheetChartBox.js';
import { geometryOf } from './sheetGeometry.js';
import { SheetGrid, type GridActs, type GridHandle } from './SheetGrid.js';
import { pickArea, pickOne, pickTo, type SheetPick } from './sheetPick.js';
import { SheetTabs } from './SheetTabs.js';

const NOTHING: ReadonlySet<string> = new Set();

function useTable(book: SheetBook, at: number, zoom: number) {
  const calc = useMemo(() => new SheetCalc(book), [book]);
  const hidden = useMemo(() => hiddenRows(calc, at), [calc, at]);
  const ruled = useMemo(() => ruledLooks(calc, at), [calc, at]);
  const geometry = useMemo(
    () => geometryOf(book, book.tabs[at]!, hidden, zoom, { r: 0, c: 0 }),
    [book, at, hidden, zoom],
  );
  return { calc, hidden, ruled, geometry };
}

/** The upper left of a table, as large as the room it is given. */
export function SheetThumb({
  book,
  at = 0,
  width = 780,
  height = 440,
}: {
  readonly book: SheetBook;
  readonly at?: number;
  /** How much of the table is shown, in its own pixels. */
  readonly width?: number;
  readonly height?: number;
}): JSX.Element {
  const box = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(0);
  const { calc, ruled, geometry } = useTable(book, at, 1);
  useLayoutEffect(() => {
    const node = box.current!;
    const measure = (): void => setScale(node.clientWidth / width);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [width]);
  const tab = book.tabs[at]!;
  const area = { r1: 0, c1: 0, r2: geometry.rows.at(height), c2: geometry.columns.at(width) };
  return (
    <div
      ref={box}
      className="sheet-thumb"
      style={{ aspectRatio: `${width} / ${height}` }}
      aria-hidden
    >
      {scale > 0 && (
        <div
          className="sheet-ground"
          style={{
            width,
            height,
            transform: `scale(${scale})`,
            transformOrigin: '0 0',
            fontSize: 13,
          }}
        >
          {tab.gridlines !== false && <SheetLines geometry={geometry} area={area} />}
          <SheetCells
            calc={calc}
            at={at}
            geometry={geometry}
            area={area}
            ruled={ruled}
            commented={NOTHING}
            changed={NOTHING}
          />
          {(tab.charts ?? []).map((chart) => (
            <div key={chart.id} className="sheet-chart" style={chartBox(geometry, chart)}>
              <SheetChartDraw
                chart={chart}
                data={chartData(calc, at, chart)}
                style={sheetStyle(book.style)}
                w={chart.w}
                h={chart.h}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const IDLE: GridActs = {
  press: () => {},
  drag: () => {},
  click: () => {},
  open: () => {},
  menu: () => {},
  fill: () => {},
  fillDown: () => {},
  move: () => {},
  size: () => {},
  fit: () => {},
  filter: () => {},
};
const nothing = (): void => {};

/** The whole workbook, to be read and scrolled through. */
export function SheetReader({ book }: { readonly book: SheetBook }): JSX.Element {
  const [tabId, setTabId] = useState(book.tabs[0]!.id);
  const at = Math.max(
    0,
    book.tabs.findIndex((tab) => tab.id === tabId),
  );
  const tab = book.tabs[at]!;
  const { calc, ruled, geometry } = useTable(book, at, 1);
  const [pick, setPick] = useState<SheetPick>(() => pickOne(tab, { r: 0, c: 0 }));
  const handle = useRef<GridHandle | null>(null);
  const acts = useMemo<GridActs>(
    () => ({
      ...IDLE,
      press: (hit, event) =>
        setPick((now) =>
          event.shiftKey ? pickTo(tab, now, hit) : pickArea(tab, pickOne(tab, hit).area),
        ),
      drag: (hit) => setPick((now) => pickTo(tab, now, hit)),
    }),
    [tab],
  );
  return (
    <div className="sheet-main">
      <div className="sheet-stage slides-desk" data-reading="true">
        <SheetGrid
          key={tab.id}
          handle={handle}
          calc={calc}
          at={at}
          geometry={geometry}
          ruled={ruled}
          commented={NOTHING}
          changed={NOTHING}
          pick={pick}
          marks={[]}
          lines={tab.gridlines !== false}
          isEditing
          filter={null}
          acts={acts}
          over={(tab.charts ?? []).map((chart) => {
            const box = chartBox(geometry, chart);
            return {
              box,
              node: (
                <div key={chart.id} className="sheet-chart" style={box}>
                  <SheetChartDraw
                    chart={chart}
                    data={chartData(calc, at, chart)}
                    style={sheetStyle(book.style)}
                    w={chart.w}
                    h={chart.h}
                  />
                </div>
              ),
            };
          })}
          onScroll={nothing}
        />
      </div>
      <SheetTabs tabs={book.tabs} current={tab.id} making={null} changed={NOTHING} go={setTabId} />
    </div>
  );
}
