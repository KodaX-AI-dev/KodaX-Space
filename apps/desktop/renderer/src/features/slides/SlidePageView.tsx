import { type CSSProperties, type HTMLAttributes, type ReactNode } from 'react';
import { ImageOff } from 'lucide-react';
import {
  cellsOfRow,
  resolveSlideColor,
  slideBackground,
  slideCellText,
  slideCornerRadius,
  slideFootText,
  slideHasFoot,
  slidePageStyle,
  SLIDE_FOOT,
  SLIDE_POLYGONS,
  SLIDE_WIDTH,
  wordLines,
  type SlideColor,
  type SlideElement,
  type SlideLooks,
  type SlidePage,
  type SlideShape,
  type SlideStyle,
  type SlideTable,
  type SlideTypeface,
} from '@kodax-space/space-ipc-schema';
import { useAssetPicture } from '../assets/useAssets.js';
import { SlideChart } from './SlideCharts.js';

// Everything is sized in cqw, so a thumbnail and the large page are the same markup.
export const slideUnit = (pixels: number): string => `${pixels / 12.8}cqw`;
const u = slideUnit;
// Latin letters and figures come first, so that each script gets a typeface of its own.
const FONTS = {
  serif: 'Georgia, "Songti SC", SimSun, serif',
  sans: '"Helvetica Neue", Arial, "PingFang SC", "Microsoft YaHei", sans-serif',
};

export const SLIDE_FACES: Readonly<Record<SlideTypeface, string>> = {
  ...FONTS,
  kai: '"Kaiti SC", STKaiti, KaiTi, serif',
  fangsong: 'STFangsong, FangSong, serif',
  mono: '"SF Mono", Menlo, Consolas, "PingFang SC", monospace',
};

/** A typeface a file of the user's names comes first, for whoever has it. */
export const namedFace = (name: string | undefined, usual: string): string =>
  name ? `"${name}", ${usual}` : usual;

export function slideBox(element: {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}): CSSProperties {
  return {
    position: 'absolute',
    left: u(element.x),
    top: u(element.y),
    width: u(element.w),
    height: u(element.h),
  };
}

export function slideCorners(shape: SlideShape | undefined, w: number, h: number): CSSProperties {
  if (shape === 'ellipse') return { borderRadius: '50%' };
  const radius = slideCornerRadius(shape, w, h);
  return radius > 0 ? { borderRadius: u(radius) } : {};
}

/** Where an element lies and how it lies there; `at` is its turn when a page builds up. */
export function slidePlace(
  element: SlideElement,
  at: number,
  box: Parameters<typeof slideBox>[0] = element,
): CSSProperties {
  const { rotate, opacity } = element.type === 'table' || element.type === 'chart' ? {} : element;
  return {
    ...slideBox(box),
    // Not as a transform: the app takes those off its buttons, which elements are in the editor.
    ...(rotate ? { rotate: `${rotate}deg` } : {}),
    ...(opacity === undefined ? {} : { opacity }),
    ['--n' as string]: at,
  };
}

/** A line around it, half inside and half outside as in the exported file. */
function edge(border: Border | undefined, style: SlideStyle): CSSProperties {
  if (!border) return {};
  return {
    outline: `${u(border.width)} solid ${resolveSlideColor(style, border.color)}`,
    outlineOffset: u(-border.width / 2),
  };
}

type Border = NonNullable<TextElement['border']>;
type TextElement = Extract<SlideElement, { type: 'text' }>;
type ImageElement = Extract<SlideElement, { type: 'image' }>;

function SlidePicture({
  element,
  style,
}: {
  element: ImageElement;
  style: SlideStyle;
}): JSX.Element {
  const url = useAssetPicture(element.asset);
  if (!url)
    return (
      <div
        className="flex h-full w-full items-center justify-center"
        style={{ background: style.muted, opacity: 0.25 }}
      >
        {url === null && <ImageOff style={{ width: u(48), height: u(48) }} aria-hidden />}
      </div>
    );
  const { crop, fit, flipX, flipY, shape, outline, w, h } = element;
  const corners = outline?.map(([x, y]) => `${x * 100}% ${y * 100}%`).join(', ');
  const turned = flipX || flipY ? { scale: `${flipX ? -1 : 1} ${flipY ? -1 : 1}` } : {};
  // Inside a wider box a picture keeps to the side it was put on, as in the exported file.
  const side = element.x + w / 2 > SLIDE_WIDTH / 2 ? 'right' : 'left';
  const place: CSSProperties = crop
    ? {
        position: 'absolute',
        maxWidth: 'none',
        left: `${(-crop.x / crop.w) * 100}%`,
        top: `${(-crop.y / crop.h) * 100}%`,
        width: `${100 / crop.w}%`,
        height: `${100 / crop.h}%`,
      }
    : {
        width: '100%',
        height: '100%',
        objectFit: fit,
        objectPosition: fit === 'cover' ? 'center' : side,
      };
  return (
    <div
      className="relative h-full w-full overflow-hidden"
      style={{
        ...turned,
        ...slideCorners(shape, w, h),
        ...edge(element.border, style),
        ...(corners ? { clipPath: `polygon(${corners})` } : {}),
      }}
    >
      <img src={url} alt="" draggable={false} style={place} />
    </div>
  );
}

/** How words look; for a whole text, and again for each part of it that is different. */
export function slideLooksStyle(looks: SlideLooks, style: SlideStyle): CSSProperties {
  const { bold, italic, underline, strike, color, highlight, size, typeface } = looks;
  const lines = [underline && 'underline', strike && 'line-through'].filter(Boolean).join(' ');
  return {
    ...(bold === undefined ? {} : { fontWeight: bold ? 700 : 400 }),
    ...(italic === undefined ? {} : { fontStyle: italic ? 'italic' : 'normal' }),
    ...(lines ? { textDecorationLine: lines } : {}),
    ...(color ? { color: resolveSlideColor(style, color) } : {}),
    ...(highlight ? { background: resolveSlideColor(style, highlight) } : {}),
    ...(size ? { fontSize: u(size) } : {}),
    ...(typeface ? { fontFamily: SLIDE_FACES[typeface] } : {}),
  };
}

export function slideTextStyle(element: TextElement, style: SlideStyle): CSSProperties {
  const heading = element.font === 'heading';
  const { faces } = style;
  return {
    fontFamily: element.typeface
      ? SLIDE_FACES[element.typeface]
      : heading
        ? namedFace(faces?.heading, FONTS[style.font])
        : namedFace(faces?.body, FONTS.sans),
    fontWeight: element.bold ? 700 : heading ? style.weight : 400,
    fontSize: u(element.size),
    lineHeight: element.leading ?? 1.28,
    color: resolveSlideColor(style, element.color),
    textAlign: element.align,
    ...(element.italic ? { fontStyle: 'italic' as const } : {}),
    ...(element.spacing ? { letterSpacing: u(element.spacing) } : {}),
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
  };
}

/** Lines through and under words are drawn part by part, so a part can do without them. */
export const slideRunLooks = (element: TextElement, looks: SlideLooks): SlideLooks => ({
  underline: element.underline,
  strike: element.strike,
  ...looks,
});

/** The words, a block for each line. The field for typing draws the same (SlideTextField.tsx). */
export function SlideWordsView({
  element,
  style,
}: {
  readonly element: TextElement;
  readonly style: SlideStyle;
}): JSX.Element {
  return (
    <div style={slideTextStyle(element, style)} className="slide-words" data-list={element.list}>
      {wordLines({ text: element.text, marks: element.marks ?? [] }).map((runs, line) => (
        <div key={line} className="slide-line">
          {runs.length === 0 && <br />}
          {runs.map(({ text, looks }, at) => (
            <span key={at} style={slideLooksStyle(slideRunLooks(element, looks), style)}>
              {text}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

/** The box a text stands in: its ground, its border, and where in it the words are. */
export function SlideTextBox({
  element,
  style,
  children,
}: {
  readonly element: TextElement;
  readonly style: SlideStyle;
  readonly children: ReactNode;
}): JSX.Element {
  const { x, y, w, h, fill, border, shape } = element;
  return (
    <div
      className="slide-text-box relative isolate grid h-full w-full"
      style={{
        alignContent: { top: 'start', middle: 'center', bottom: 'end' }[element.valign ?? 'top'],
      }}
    >
      {(fill || border) && (
        <div className="absolute inset-0 -z-10">
          <SlideShapeBody
            element={{
              type: 'rect',
              id: 'ground',
              x,
              y,
              w,
              h,
              shape,
              border,
              fill: fill ?? 'none',
            }}
            style={style}
          />
        </div>
      )}
      {children}
    </div>
  );
}

function SlideShapeBody({
  element,
  style,
}: {
  element: Omit<Extract<SlideElement, { type: 'rect' }>, 'fill'> & { fill: SlideColor | 'none' };
  style: SlideStyle;
}): JSX.Element {
  const { shape, w, h, border, flipX, flipY } = element;
  const fill = element.fill === 'none' ? 'transparent' : resolveSlideColor(style, element.fill);
  const polygon = shape && SLIDE_POLYGONS[shape];
  if (!polygon)
    return (
      <div
        className="h-full w-full"
        style={{ background: fill, ...slideCorners(shape, w, h), ...edge(border, style) }}
      />
    );
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className="block h-full w-full overflow-visible"
      style={flipX || flipY ? { scale: `${flipX ? -1 : 1} ${flipY ? -1 : 1}` } : undefined}
      aria-hidden
    >
      <polygon
        points={polygon.map(([x, y]) => `${x * w},${y * h}`).join(' ')}
        fill={fill}
        {...(border
          ? { stroke: resolveSlideColor(style, border.color), strokeWidth: border.width }
          : {})}
      />
    </svg>
  );
}

export function SlideElementBody({
  element,
  style,
}: {
  element: SlideElement;
  style: SlideStyle;
}): JSX.Element {
  switch (element.type) {
    case 'text':
      return (
        <SlideTextBox element={element} style={style}>
          <SlideWordsView element={element} style={style} />
        </SlideTextBox>
      );
    case 'rect':
      return <SlideShapeBody element={element} style={style} />;
    case 'chart':
      return <SlideChart element={element} style={style} />;
    case 'image':
      return <SlidePicture element={element} style={style} />;
    case 'table':
      return <SlideTableBody element={element} style={style} />;
  }
}

/** A table. The editor makes its cells ones to press on, and puts a field into the one typed in. */
export function SlideTableBody({
  element,
  style,
  cellProps,
  field,
}: {
  readonly element: SlideTable;
  readonly style: SlideStyle;
  readonly cellProps?: (row: number, column: number) => HTMLAttributes<HTMLTableCellElement>;
  /** What stands in a cell instead of its words; null for the words. */
  readonly field?: (row: number, column: number) => ReactNode;
}): JSX.Element {
  const { rows, widths, cells = [], mark, header = true } = element;
  // A row that lies wholly under a joined cell has no words to give it a height.
  const joined = cells.some((cell) => cell.rowSpan !== undefined);
  const heights = element.heights ?? (joined ? rows.map(() => 1 / rows.length) : undefined);
  return (
    <table className="h-full w-full table-fixed border-collapse">
      {widths && (
        <colgroup>
          {widths.map((width, column) => (
            <col key={column} style={{ width: `${width * 100}%` }} />
          ))}
        </colgroup>
      )}
      <tbody>
        {rows.map((_, at) => (
          <tr
            key={at}
            style={{
              ...(heights ? { height: `${heights[at]! * 100}%` } : {}),
              ...(at === mark ? { background: style.panel } : {}),
            }}
          >
            {cellsOfRow(element, at).map(({ rows: [row, lastRow], columns: [column, last] }) => {
              const text = slideCellText(element, row, column, style);
              const line = row === 1 && header ? style.muted : style.line;
              return (
                <td
                  key={column}
                  rowSpan={lastRow - row + 1}
                  colSpan={last - column + 1}
                  data-cell={`${row}:${column}`}
                  {...cellProps?.(row, column)}
                  style={{
                    paddingInline: u(14),
                    verticalAlign: text.valign,
                    ...(row > 0 ? { borderTop: `1px solid ${line}` } : {}),
                    ...(text.fill ? { background: resolveSlideColor(style, text.fill) } : {}),
                  }}
                >
                  {field?.(row, column) ?? <SlideWordsView element={text} style={style} />}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The page itself: its ground and its foot. Elements go on top. */
export function SlideSheet({
  page,
  styleId,
  number,
  brand,
  children,
}: {
  readonly page: SlidePage;
  readonly styleId: string;
  readonly number?: number;
  readonly brand?: string;
  readonly children: ReactNode;
}): JSX.Element {
  const style = slidePageStyle(styleId, page);
  return (
    <div
      className="relative aspect-video w-full overflow-hidden text-left"
      style={{ containerType: 'inline-size', background: slideBackground(style, page) }}
      data-slide-page={page.id}
    >
      {number !== undefined && slideHasFoot(page.layout) && (
        <div
          style={{
            ...slideBox(SLIDE_FOOT),
            fontFamily: FONTS.sans,
            fontSize: u(SLIDE_FOOT.size),
            textAlign: 'right',
            whiteSpace: 'pre',
            color: style.muted,
          }}
          aria-hidden
        >
          {slideFootText(brand, number)}
        </div>
      )}
      {children}
    </div>
  );
}

/** A picture of a page: thumbnails, previews, the show. The editor draws its own on the sheet. */
export function SlidePageView({
  page,
  styleId,
  number,
  brand,
}: {
  readonly page: SlidePage;
  readonly styleId: string;
  readonly number?: number;
  readonly brand?: string;
}): JSX.Element {
  const style = slidePageStyle(styleId, page);
  return (
    <SlideSheet page={page} styleId={styleId} number={number} brand={brand}>
      {page.elements.map((element, at) => (
        <div
          key={element.id}
          className="slide-part"
          data-kind={element.type}
          style={slidePlace(element, at)}
        >
          <SlideElementBody element={element} style={style} />
        </div>
      ))}
    </SlideSheet>
  );
}
