// Reads a PPTX into pages as Space draws them. A slide is what lies on it, on its layout, and on the
// master below that; what the slide itself does not say about a shape is said there.

import { setImmediate } from 'node:timers/promises';
import {
  OWN_NUMBERED_PAGE,
  OWN_PAGE,
  type PartnerTemplateLossT,
  type SlideCrop,
  type SlideElement,
  type SlidePage,
} from '@kodax-space/space-ipc-schema';
import { readChart } from './charts-read.js';
import { drawnPaths, namedOutline } from './outlines.js';
import { OfficePackage, type Part } from './package.js';
import {
  angleOf,
  boxOf,
  effortOf,
  frameIn,
  near,
  pictured,
  placeInGroup,
  shapeHere,
  within,
  type Drawn,
  type Frame,
  type Place,
} from './pptx-shapes.js';
import { readTable } from './pptx-table.js';
import { readWords, roomOf, type ReadWords } from './pptx-text.js';
import { slideLook } from './slide-look.js';
import {
  colorIn,
  fillByNumber,
  fillIn,
  kindOfFace,
  readTheme,
  USUAL_MAP,
  type ColorMap,
  type Colors,
  type Fill,
  type Theme,
} from './theme.js';
import { first, isOn, kid, kidsOf, numberOf, type Xml } from './xml.js';

/** What could not be taken along, by what it is. */
export type Lost = PartnerTemplateLossT['what'];
export type Losses = Map<Lost, number>;
/** Keeps a picture and gives the name it is asked for by; null for a kind that cannot be shown. */
export type KeepPicture = (name: string, bytes: Buffer) => Promise<string | null>;

const MOST_PAGES = 40;
const MOST_ELEMENTS = 70;
/** More than this takes seconds to paint, and is a map or a scan rather than a design. */
const MOST_EFFORT = 2_000_000;
/** As many as a page may have. */
const MOST_ON_PAGE = 80;
/** A group of at least so many shapes without words is a drawing, and becomes one picture. */
const DRAWING = 4;
const MAIN = 'ppt/presentation.xml';

interface Item {
  readonly id: string;
  readonly group?: string;
  readonly fixed: boolean;
  readonly made: Drawn | SlideElement;
}
const isDrawn = (made: Item['made']): made is Drawn => 'isEvenOdd' in made;

/** The file as a whole, while its pages are read. */
interface Reading {
  readonly file: OfficePackage;
  readonly keep: KeepPicture;
  readonly kept: Map<string, Promise<string | null>>;
  readonly lost: Losses;
  readonly faces: Map<string, number>;
  readonly headFaces: Map<string, number>;
  /** What stands beside the number at the foot of the pages, such as whose they are. */
  readonly feet: string[];
  effort: number;
  /** How much of each color is seen. */
  readonly seen: Map<string, number>;
  readonly place: Place;
  /** Pixels of the page for each point of the file. */
  readonly scale: number;
  readonly words: Xml | null;
}
/** One sheet with those below it. */
interface Sheet {
  readonly part: Part;
  readonly below: readonly Part[];
  readonly colors: Colors;
  readonly master: Part;
}

const lose = (lost: Losses, what: Lost): void => void lost.set(what, (lost.get(what) ?? 0) + 1);
const treeOf = (part: Part | null | undefined): Xml | null =>
  part ? kid(part.xml.kids[0], 'cSld', 'spTree') : null;
const placeholderOf = (node: Xml): Xml | null => kid(node.kids[0], 'nvPr', 'ph');
const propsOf = (node: Xml): Xml | null => kid(node, 'spPr') ?? kid(node, 'grpSpPr');

const SAME: Readonly<Record<string, string>> = { ctrTitle: 'title', subTitle: 'body', obj: 'body' };
const kindOf = (place: Xml): string =>
  SAME[place.attrs.type ?? 'obj'] ?? place.attrs.type ?? 'body';
/** The same place on the sheet below. A master has one of each kind, whatever its number there. */
function below(place: Xml, part: Part, isMaster: boolean): Xml | null {
  const all = (treeOf(part)?.kids ?? []).filter((one) => placeholderOf(one));
  const { idx } = place.attrs;
  const same = all.find((one) => kindOf(placeholderOf(one)!) === kindOf(place));
  if (isMaster || idx === undefined) return same ?? null;
  return all.find((one) => placeholderOf(one)!.attrs.idx === idx) ?? same ?? null;
}

/** What only goes with the number at the foot of a page: "第 3 页 / 共 10 页", "Page 3 of 10". */
const AROUND_NUMBER = /第\s*页|共\s*\d*\s*页|\bpage\b|\bof\s+\d+/gi;
const EDGES = /^[\s·|/,，–—-]+|[\s·|/,，–—-]+$/g;

/** A sheet read into what lies on it, from the bottom up. */
class SheetReader {
  readonly items: Item[] = [];
  hasNumber = false;
  private count = 0;
  private groups = 0;

  constructor(
    private readonly reading: Reading,
    private readonly sheet: Sheet,
    /** Below the pages themselves: the same on every page, and not to be written in. */
    private readonly fixed: boolean,
    /** Places for words show what they are for, as there are no words in them. */
    private readonly prompts: boolean,
  ) {}

  async read(): Promise<void> {
    for (const node of treeOf(this.sheet.part)?.kids ?? [])
      await this.node(node, this.reading.place, undefined);
  }

  private add(made: Item['made'], group: string | undefined, name?: string): void {
    const id = name ?? `${this.fixed ? 'd' : 'e'}${(this.count += 1)}`;
    this.items.push({ id, fixed: this.fixed, made, ...(group ? { group } : {}) });
  }

  private async node(node: Xml, place: Place, group: string | undefined): Promise<void> {
    if (kid(node.kids[0], 'cNvPr')?.attrs.hidden === '1') return;
    if (node.name === 'sp' || node.name === 'cxnSp') return this.shape(node, place, group);
    if (node.name === 'pic') return this.picture(node, place, group);
    if (node.name === 'graphicFrame') return this.graphic(node, place, group);
    if (node.name !== 'grpSp') return;
    const inner = placeInGroup(kid(node, 'grpSpPr', 'xfrm'), place);
    const own = group ?? `${this.fixed ? 'f' : 'g'}${(this.groups += 1)}`;
    const from = this.items.length;
    for (const one of node.kids.slice(2)) await this.node(one, inner, own);
    if (group !== undefined) return;
    const members = this.items.slice(from);
    const drawn = members.flatMap(({ made }) => (isDrawn(made) ? [made] : []));
    if (drawn.length < DRAWING || drawn.length < members.length) return;
    const picture = await this.drawing(drawn);
    this.items.length = from;
    if (picture) this.add(picture, undefined);
  }

  /** Several drawn things as one picture. */
  async drawing(drawn: readonly Drawn[]): Promise<SlideElement | null> {
    // It takes a while, and there is only one thread for all windows.
    await setImmediate();
    this.reading.effort += effortOf(drawn);
    if (this.reading.effort > MOST_EFFORT) {
      lose(this.reading.lost, 'pictures');
      return null;
    }
    const made = pictured(drawn);
    const asset = made && (await this.reading.keep('drawing.png', made.png));
    return asset ? { type: 'image', id: 'e', ...made.box, asset, fit: 'cover' } : null;
  }

  // ---- shapes and words

  private async shape(node: Xml, place: Place, group: string | undefined): Promise<void> {
    const hold = node.name === 'sp' ? placeholderOf(node) : null;
    // What belongs to a layout or a master is filled in on the page, and does not show below it.
    if (hold && this.fixed) return;
    const kind = hold?.attrs.type ?? (hold ? 'obj' : '');
    if (kind === 'sldNum') {
      if (!this.prompts) this.hasNumber = true;
      return;
    }
    if (kind === 'dt' || ((kind === 'ftr' || kind === 'hdr') && this.prompts)) return;
    const chain = hold
      ? this.sheet.below.reduce<Xml[]>((all, part) => [...all, ...this.under(hold, part)], [node])
      : [node];
    const local = chain.map((one) => frameIn(kid(propsOf(one), 'xfrm'))).find(Boolean);
    if (!local) return;
    const frame = place(local);
    const colors = this.sheet.colors;
    const { scale, faces, headFaces } = this.reading;
    const style = kid(node, 'style');
    const isTitle = kind === 'title' || kind === 'ctrTitle';
    const bodies = chain.map((one) => kid(one, 'txBody', 'bodyPr'));
    const sources = {
      styles: [
        ...chain.map((one) => kid(one, 'txBody', 'lstStyle')),
        hold
          ? kid(this.sheet.master.xml.kids[0], 'txStyles', isTitle ? 'titleStyle' : 'bodyStyle')
          : this.reading.words,
      ],
      ...{ bodies, colors, scale, isHeading: isTitle, faces: isTitle ? headFaces : faces },
      ink: colorIn(kid(style, 'fontRef'), colors)?.hex ?? this.ink(),
      usual: this.usual(),
    };
    const own = readWords(kid(node, 'txBody'), sources);
    this.hasNumber ||= own.hasNumber;
    // Space draws the foot itself, as the numbers change when pages are moved.
    if (own.hasNumber && own.words && frame.y > 560 && own.words.text.length <= 60) {
      const besides = own.words.text.replace(AROUND_NUMBER, '').replace(EDGES, '');
      if (besides) this.reading.feet.push(besides);
      return;
    }
    const isPlace = hold !== null && own.words === null;
    if (isPlace && ['pic', 'chart', 'tbl', 'media', 'clipArt', 'dgm'].includes(kind))
      return this.add(
        { type: 'rect', id: 'e', ...boxOf(frame), fill: 'panel' },
        group,
        `place-${(this.count += 1)}`,
      );
    /** Below the first line it only says how deeper levels look. */
    const firstLine = (said: ReadWords): ReadWords => ({
      ...said,
      ...{ text: said.text.split('\n')[0]!, marks: undefined },
    });
    const prompt = isPlace
      ? chain
          .slice(1)
          .map((one) => readWords(kid(one, 'txBody'), sources).words)
          .find(Boolean)
      : null;
    const said = own.words ?? prompt ?? null;
    const words = said && (prompt || (hold && this.prompts)) ? firstLine(said) : said;
    const props = chain.map(propsOf);
    const filling = props.map((one) => fillIn(one, colors)).find((one) => one !== null);
    if (filling?.kind === 'picture') {
      const picture = await this.pictureOf(filling.blip, frame);
      if (picture) this.add({ ...picture, ...this.cutOf(props, frame) }, group);
    }
    const drawn = this.drawnOf(node, chain, frame);
    const isFlat = words && !frame.flipX && !frame.flipY;
    const native = drawn?.native;
    if (words) {
      const color = drawn && (native?.type === 'rect' || native?.type === 'text') ? drawn : null;
      if (drawn && !(color && isFlat)) this.add(drawn, group);
      const plain = roomOf(bodies);
      // Written from top to bottom, letters stand upright and Latin words lie on their side.
      const isLying = plain.way === 'eaVert' && !/[\u2e80-\uffff]/.test(words.text);
      const room = isLying ? { ...plain, way: 'vert' } : plain;
      this.add(
        {
          type: 'text',
          id: 'e',
          ...words,
          ...this.wordBox(frame, room, words, color !== null && Boolean(isFlat), bodies),
          ...(color && isFlat ? this.ground(color) : {}),
          ...(angleOf(frame.rotate + turnOf(room.way)) === 0
            ? {}
            : { rotate: angleOf(frame.rotate + turnOf(room.way)) }),
        },
        group,
        // The title of a page is called that, whatever else is on it.
        isTitle && !this.items.some(({ id }) => id === 'title') ? 'title' : undefined,
      );
      this.saw(words.color, words.text.length * words.size * words.size);
    } else if (drawn) this.add(drawn, group);
  }

  private under(hold: Xml, part: Part): readonly Xml[] {
    const found = below(hold, part, part === this.sheet.master);
    return found ? [found] : [];
  }
  private ink(): string {
    const { theme, map } = this.sheet.colors;
    return theme.colors[map.tx1 ?? 'dk1'] ?? '#000000';
  }
  private usual() {
    const { major, minor } = this.sheet.colors.theme.fonts;
    return { heading: kindOfFace(major), body: kindOfFace(minor) };
  }
  private saw(hex: string, much: number): void {
    this.reading.seen.set(hex, (this.reading.seen.get(hex) ?? 0) + much);
  }

  /** The words stand in from the edges of their box; one with a ground of its own keeps it whole. */
  private wordBox(
    frame: Frame,
    room: ReturnType<typeof roomOf>,
    words: ReadWords,
    hasGround: boolean,
    bodies: readonly (Xml | null)[],
  ) {
    if (hasGround) return boxOf(frame);
    const { scale } = this.reading;
    let { x, y, w, h } = frame;
    if (turnOf(room.way) !== 0) {
      // Turned words run along the height of the box.
      [x, y, w, h] = [x + (w - h) / 2, y + (h - w) / 2, h, w];
    }
    const [left, right] = [room.left * scale, room.right * scale];
    if (w - left - right > words.size) [x, w] = [x + left, w - left - right];
    const [top, bottom] = [room.top * scale, room.bottom * scale];
    if (h - top - bottom > words.size) [y, h] = [y + top, h - top - bottom];
    // The last letter of a line has its space behind it here as well.
    w += (words.spacing ?? 0) + words.size * 0.04;
    // A line that just fits there may not do so here, where the letters are a little wider.
    const longest = Math.max(
      ...words.text
        .split('\n')
        .map((line) =>
          [...line].reduce(
            (sum, letter) =>
              sum + (letter > '\u2e80' ? 1.03 : 0.6) * words.size + (words.spacing ?? 0),
            words.size * 0.1,
          ),
        ),
    );
    const isLine = h < words.size * 2.1 && !words.text.includes('\n');
    const isFree = bodies.some((body) => body?.attrs.wrap === 'none');
    if (longest > w && (isFree || longest < w * (isLine ? 1.35 : 1.12))) {
      const more = longest - w;
      x -= words.align === 'center' ? more / 2 : words.align === 'right' ? more : 0;
      w = longest;
    }
    return boxOf({ ...frame, x, y, w, h });
  }

  private ground(drawn: Drawn): Partial<Extract<SlideElement, { type: 'text' }>> {
    const { native, line } = drawn;
    if (native?.type !== 'rect' && native?.type !== 'text') return {};
    return {
      ...(native.type === 'rect' ? { fill: native.fill } : {}),
      ...(native.shape ? { shape: native.shape } : {}),
      ...(line && 'hex' in line.paint ? { border: borderOf(line.paint.hex, line.width) } : {}),
    };
  }

  /** How a shape is drawn; null when nothing of it is seen. */
  private drawnOf(node: Xml, chain: readonly Xml[], frame: Frame): Drawn | null {
    const { colors } = this.sheet;
    const { scale } = this.reading;
    const props = chain.map(propsOf);
    const style = kid(node, 'style');
    const said = props.map((one) => fillIn(one, colors)).find((one) => one !== null);
    const fill = said ?? fillByNumber(kid(style, 'fillRef'), colors.theme, colors);
    const lineNode = props.map((one) => kid(one, 'ln')).find((one) => one !== null) ?? null;
    const lineRef = kid(style, 'lnRef');
    const usual = colors.theme.lines[(numberOf(lineRef, 'idx') ?? 0) - 1] ?? null;
    const lineFill =
      fillIn(lineNode, colors) ??
      ((numberOf(lineRef, 'idx') ?? 0) > 0
        ? ({ kind: 'solid', hex: '#000000', alpha: 1, ...colorIn(lineRef, colors) } as Fill)
        : null);
    const width = ((numberOf(lineNode, 'w') ?? numberOf(usual, 'w') ?? 9525) / 12_700) * scale;
    const line =
      lineFill && (lineFill.kind === 'solid' || lineFill.kind === 'gradient') && width > 0
        ? { paint: lineFill, width }
        : null;
    const paint = fill && (fill.kind === 'solid' || fill.kind === 'gradient') ? fill : null;
    const isSeen = (one: typeof paint): boolean =>
      one !== null && (one.kind === 'gradient' || one.alpha > 0.02);
    const [shown, edge] = [isSeen(paint) ? paint : null, line && isSeen(line.paint) ? line : null];
    if (!shown && !edge) return null;

    const geometry = props.map((one) => kid(one, 'prstGeom') ?? kid(one, 'custGeom')).find(Boolean);
    const name = geometry?.attrs.prst ?? (geometry ? '' : 'rect');
    const base = {
      frame,
      fill: shown,
      line: edge,
      isEvenOdd: name === 'frame' || name === 'donut',
    };
    if (shown && 'hex' in shown)
      this.saw(shown.hex, Math.min(frame.w, 1280) * Math.min(frame.h, 720));
    if (node.name === 'cxnSp' || name === 'line' || /Connector/.test(name)) {
      if (!edge) return null;
      const outline = [
        [
          [0, 0],
          [frame.w, frame.h],
        ],
      ] as const;
      return { ...base, fill: null, outline, isClosed: false, native: ruleOf(frame, edge) };
    }
    if (geometry?.name === 'custGeom') {
      const paths = drawnPaths(geometry, frame.w, frame.h);
      const filled = paths.filter((one) => one.isFilled);
      return {
        ...base,
        outline: (shown && filled.length > 0 ? filled : paths).flatMap((one) => one.outline),
        isClosed: paths.some((one) => one.isClosed),
        native: null,
      };
    }
    const adjusted = adjustedIn(geometry ?? null);
    const outline =
      namedOutline(name, adjusted, frame.w, frame.h) ?? namedOutline('rect', [], frame.w, frame.h)!;
    const shape = shapeHere(name, adjusted);
    const isSolid = shown !== null && 'hex' in shown;
    const hasPlainEdge = !edge || 'hex' in edge.paint;
    const native: SlideElement | null =
      shape === null || !hasPlainEdge
        ? null
        : isSolid
          ? {
              ...{ type: 'rect', id: 'e', ...boxOf(frame), fill: shown.hex },
              ...(shape ? { shape } : {}),
              ...(shown.alpha < 0.97 ? { opacity: Math.max(0.05, near(shown.alpha)) } : {}),
              ...(angleOf(frame.rotate) === 0 ? {} : { rotate: angleOf(frame.rotate) }),
              ...(frame.flipX ? { flipX: true } : {}),
              ...(frame.flipY ? { flipY: true } : {}),
              ...(edge && 'hex' in edge.paint
                ? { border: borderOf(edge.paint.hex, edge.width) }
                : {}),
            }
          : null;
    // See-through grounds would take the words on them along.
    return { ...base, outline, isClosed: name !== 'arc', native };
  }

  /** The outline a picture is cut to, where it is not simply its box. */
  private cutOf(
    props: readonly (Xml | null)[],
    frame: Frame,
  ): Partial<Extract<SlideElement, { type: 'image' }>> {
    const geometry = props.map((one) => kid(one, 'prstGeom') ?? kid(one, 'custGeom')).find(Boolean);
    const turn = angleOf(frame.rotate);
    const lies = {
      ...(turn === 0 ? {} : { rotate: turn }),
      ...(frame.flipX ? { flipX: true } : {}),
      ...(frame.flipY ? { flipY: true } : {}),
    };
    const name = geometry?.attrs.prst;
    if (!geometry || name === 'rect') return lies;
    if (name === 'ellipse') return { ...lies, shape: 'ellipse' };
    if (name === 'roundRect') return { ...lies, shape: 'round' };
    const rings = name
      ? namedOutline(name, adjustedIn(geometry), frame.w, frame.h)
      : drawnPaths(geometry, frame.w, frame.h).flatMap((one) => one.outline);
    const ring = [...(rings ?? [])].sort((a, b) => b.length - a.length)[0];
    if (!ring || ring.length < 3) return lies;
    const step = Math.ceil(ring.length / 240);
    return {
      ...lies,
      outline: ring
        .filter((_, at) => at % step === 0)
        .map(([x, y]): [number, number] => [share(x / frame.w), share(y / frame.h)]),
    };
  }

  // ---- pictures, tables, charts

  private async picture(node: Xml, place: Place, group: string | undefined): Promise<void> {
    const hold = placeholderOf(node);
    if (hold && this.fixed) return;
    const chain = hold
      ? [node, ...this.sheet.below.flatMap((part) => this.under(hold, part))]
      : [node];
    const local = chain.map((one) => frameIn(kid(propsOf(one), 'xfrm'))).find(Boolean);
    const fill = kid(node, 'blipFill');
    if (!local || !fill) return;
    const frame = place(local);
    const element = await this.pictureOf(fill, frame);
    if (!element) return;
    this.add({ ...element, ...this.cutOf(chain.map(propsOf), frame) }, group);
  }

  /** What fills a picture, or a shape or a page filled with one. */
  async pictureOf(
    fill: Xml,
    frame: Frame,
    part = this.sheet.part,
  ): Promise<Extract<SlideElement, { type: 'image' }> | null> {
    const blip = kid(fill, 'blip');
    const target = part.links.get(blip?.attrs['r:embed'] ?? '')?.target;
    if (!target) return null;
    const asset = await this.kept(target);
    if (!asset) {
      lose(this.reading.lost, 'pictures');
      return null;
    }
    // Cut at its sides, or drawn larger than the box, which comes to the same.
    const grown = kid(fill, 'stretch', 'fillRect');
    const out = (side: string): number => Math.max(0, -(numberOf(grown, side) ?? 0) / 100_000);
    const whole = { x: 1 + out('l') + out('r'), y: 1 + out('t') + out('b') };
    const cut = kid(fill, 'srcRect');
    const [l, t, r, b] = ['l', 't', 'r', 'b'].map((side) =>
      Math.max(
        out(side) / (side === 'l' || side === 'r' ? whole.x : whole.y),
        (numberOf(cut, side) ?? 0) / 100_000,
      ),
    );
    const crop: SlideCrop = {
      ...{ x: Math.min(0.98, l!), y: Math.min(0.98, t!) },
      ...{ w: Math.max(0.02, 1 - l! - r!), h: Math.max(0.02, 1 - t! - b!) },
    };
    const alpha = (numberOf(kid(blip, 'alphaModFix'), 'amt') ?? 100_000) / 100_000;
    return {
      ...{ type: 'image', id: 'e', ...boxOf(frame), asset, fit: 'cover' },
      ...(crop.w < 0.995 || crop.h < 0.995 ? { crop } : {}),
      ...(alpha < 0.97 ? { opacity: Math.max(0.05, near(alpha)) } : {}),
    };
  }
  private kept(target: string): Promise<string | null> {
    const { kept, file, keep } = this.reading;
    const known =
      kept.get(target) ??
      file.bytes(target).then((bytes) => (bytes ? keep(target.replace(/^.*\//, ''), bytes) : null));
    kept.set(target, known);
    return known;
  }

  private async graphic(node: Xml, place: Place, group: string | undefined): Promise<void> {
    const local = frameIn(kid(node, 'xfrm'));
    const data = kid(node, 'graphic', 'graphicData');
    if (!local || !data) return;
    const frame = place(local);
    const table = kid(data, 'tbl');
    if (table) {
      const made = readTable(table, boxOf(frame), {
        ...{ colors: this.sheet.colors, scale: this.reading.scale, faces: this.reading.faces },
        ...{ ink: this.ink(), usual: this.usual() },
      });
      if (made) this.add({ id: 'e', ...made.drawn }, group);
      if (made?.isPart) lose(this.reading.lost, 'tables');
      return;
    }
    const chart = kid(data, 'chart');
    if (chart) {
      const part = await this.reading.file.linked(this.sheet.part, chart.attrs['r:id']);
      const read = part && readChart(part.xml);
      if (read) this.add({ type: 'chart', id: 'e', ...boxOf(frame), ...read.drawn }, group);
      if (!read) lose(this.reading.lost, 'charts');
      else if (read.isPart) lose(this.reading.lost, 'chartData');
      return;
    }
    const diagram = kid(data, 'relIds');
    if (diagram) return this.diagram(diagram, local, place, group);
    // Something of another program, which shows a picture of itself.
    const shown = first(data, 'pic');
    if (shown) await this.picture(shown, place, group);
  }

  /** A diagram keeps a drawing of itself in the file. */
  private async diagram(
    node: Xml,
    at: Frame,
    place: Place,
    group: string | undefined,
  ): Promise<void> {
    const { file, lost } = this.reading;
    const data = await file.linked(this.sheet.part, node.attrs['r:dm']);
    const link = first(data?.xml, 'dataModelExt')?.attrs.relId;
    const drawing =
      (await file.linked(this.sheet.part, link)) ??
      (await file.following(this.sheet.part, 'diagramDrawing'));
    const tree = first(drawing?.xml, 'spTree');
    if (!tree) return lose(lost, 'charts');
    const own = group ?? `g${(this.groups += 1)}`;
    const inner: Place = (frame) => place({ ...frame, x: frame.x + at.x, y: frame.y + at.y });
    for (const one of tree.kids) await this.node(one, inner, own);
  }
}

const borderOf = (color: string, width: number): { color: string; width: number } => ({
  color,
  width: within(near(width), 1, 24),
});
/** By how much a shape was pulled out of its usual form. */
const adjustedIn = (geometry: Xml | null): readonly number[] =>
  kidsOf(kid(geometry, 'avLst'), 'gd').map(
    (one) => Number((one.attrs.fmla ?? '').replace(/^val\s+/, '')) || 0,
  );
const share = (value: number): number => within(Math.round(value * 10_000) / 10_000, -1, 2);
const turnOf = (way: string): number => (way === 'vert' ? 90 : way === 'vert270' ? -90 : 0);

/** A line is a thin box, turned the way it runs. */
function ruleOf(frame: Frame, line: NonNullable<Drawn['line']>): SlideElement | null {
  if (!('hex' in line.paint)) return null;
  const { x, y, w, h, rotate, flipX, flipY } = frame;
  const [long, thick] = [Math.hypot(w, h), Math.max(1, line.width)];
  const slope = (Math.atan2(h, w) * 180) / Math.PI;
  const turn = angleOf((flipX !== flipY ? -slope : slope) + rotate);
  return {
    ...{ type: 'rect', id: 'e', fill: line.paint.hex },
    ...boxOf({ ...frame, x: x + w / 2 - long / 2, y: y + h / 2 - thick / 2, w: long, h: thick }),
    ...(turn === 0 ? {} : { rotate: turn }),
    ...(line.paint.alpha < 0.97 ? { opacity: Math.max(0.05, near(line.paint.alpha)) } : {}),
  };
}

/** What lies on a page, with drawings turned into pictures where there is no counterpart here. */
async function settled(items: readonly Item[], reader: SheetReader): Promise<SlideElement[]> {
  const crowded = items.length > MOST_ELEMENTS;
  const elements: SlideElement[] = [];
  const looksOf = ({ id, fixed, group }: Item) => ({
    id,
    ...(group ? { group } : {}),
    ...(fixed ? { locked: true } : {}),
  });
  for (let at = 0; at < items.length; at += 1) {
    const item = items[at]!;
    const { made } = item;
    if (!isDrawn(made)) {
      elements.push({ ...made, ...looksOf(item) } as SlideElement);
      continue;
    }
    const run = [made];
    // On a crowded page everything drawn between two texts is one picture.
    while (crowded && items[at + 1] && isDrawn(items[at + 1]!.made))
      run.push(items[(at += 1)]!.made as Drawn);
    const element = run.length === 1 && made.native ? made.native : await reader.drawing(run);
    if (element) elements.push({ ...element, ...looksOf(item) } as SlideElement);
  }
  return elements;
}

/** A page is told by its title. Where none is marked as one, it is the largest words in the upper part. */
function titled(elements: readonly SlideElement[]): SlideElement[] {
  if (elements.some(({ id }) => id === 'title')) return [...elements];
  const texts = elements.flatMap((one) =>
    one.type === 'text' && !one.locked && one.text.length <= 40 && /[\p{L}]{2}/u.test(one.text)
      ? [one]
      : [],
  );
  const upper = texts.filter((one) => one.y < 200);
  const size = (list: typeof texts) => [...list].sort((a, b) => b.size - a.size)[0];
  const [most, high] = [size(texts), size(upper)];
  const title = most && most.size > (high?.size ?? 0) * 1.6 ? most : (high ?? most);
  return elements.map((one) => (one === title ? { ...one, id: 'title' } : one));
}

async function readSheet(reading: Reading, sheet: Sheet, prompts: boolean): Promise<SlidePage> {
  const { part, below: under } = sheet;
  const chain = [part, ...under];
  const readers: SheetReader[] = [];
  // Drawn from the master up, as far as nobody says that what is below is not to be shown.
  const shown = chain.slice(
    0,
    chain.findIndex((one) => !isOn(one.xml.kids[0]?.attrs.showMasterSp)) + 1 || undefined,
  );
  for (const one of [...shown].reverse()) {
    const reader = new SheetReader(
      reading,
      one === part ? sheet : { ...sheet, part: one },
      one !== part,
      prompts,
    );
    await reader.read();
    readers.push(reader);
  }
  const top = readers.at(-1)!;
  const said = chain
    .map((one) => ({ one, node: kid(one.xml.kids[0], 'cSld', 'bg') }))
    .find(({ node }) => node !== null);
  const paper =
    fillIn(kid(said?.node ?? null, 'bgPr'), sheet.colors) ??
    fillByNumber(kid(said?.node ?? null, 'bgRef'), sheet.colors.theme, sheet.colors);
  const whole: Frame = { x: 0, y: 0, w: 1280, h: 720, rotate: 0, flipX: false, flipY: false };
  let ground: SlideElement | null = null;
  if (paper?.kind === 'picture') ground = await top.pictureOf(paper.blip, whole, said!.one);
  if (paper?.kind === 'gradient')
    ground = await top.drawing([
      {
        ...{
          frame: whole,
          fill: paper,
          line: null,
          native: null,
          isClosed: true,
          isEvenOdd: false,
        },
        outline: namedOutline('rect', [], 1280, 720)!,
      },
    ]);
  const laid: SlideElement[] = [];
  for (const [at, reader] of readers.entries())
    laid.push(
      ...(await settled(reader.items, reader)).map((one) =>
        // Two sheets below number what is on them from one on.
        one.locked
          ? { ...one, id: `${one.id}-${at}`, ...(one.group ? { group: `${one.group}-${at}` } : {}) }
          : one,
      ),
    );
  const color = paper?.kind === 'solid' ? paper.hex : undefined;
  if (color) reading.seen.set(color, (reading.seen.get(color) ?? 0) + 1280 * 720);
  const elements = [
    ...(ground ? [{ ...ground, id: 'ground', locked: true } as SlideElement] : []),
    ...titled(laid),
  ];
  if (elements.length > MOST_ON_PAGE) lose(reading.lost, 'elements');
  return {
    id: 't1',
    layout: readers.some((one) => one.hasNumber) ? OWN_NUMBERED_PAGE : OWN_PAGE,
    ...(color ? { background: color } : {}),
    elements: elements.slice(0, MOST_ON_PAGE),
  };
}

const CLEAR = { background: '#FFFFFF', ink: '#1F2329' };

export interface ReadDeck {
  readonly pages: readonly SlidePage[];
  readonly style: string;
  readonly brand?: string;
  readonly lost: Losses;
}

/** The pages of a file and the look they share. Throws when it is not a presentation. */
export async function readPptx(bytes: Buffer, keep: KeepPicture): Promise<ReadDeck> {
  const file = await OfficePackage.open(bytes, MAIN);
  const main = (await file.part(MAIN))!;
  const root = main.xml.kids[0]!;
  const size = kid(root, 'sldSz');
  const [across, down] = [
    (numberOf(size, 'cx') ?? 12_192_000) / 12_700,
    (numberOf(size, 'cy') ?? 6_858_000) / 12_700,
  ];
  const scale = Math.min(1280 / across, 720 / down);
  const [left, top] = [(1280 - across * scale) / 2, (720 - down * scale) / 2];
  const reading: Reading = {
    ...{ file, keep, kept: new Map(), lost: new Map(), faces: new Map(), headFaces: new Map() },
    ...{ feet: [], effort: 0, seen: new Map(), scale, words: kid(root, 'defaultTextStyle') },
    place: (frame) =>
      widened(
        {
          ...frame,
          ...{ x: frame.x * scale + left, y: frame.y * scale + top },
          ...{ w: frame.w * scale, h: frame.h * scale },
        },
        left,
        top,
      ),
  };
  const themes = new Map<string, Theme>();
  const sheetOf = async (part: Part): Promise<Sheet | null> => {
    const layout = await file.following(part, 'slideLayout');
    const master = await file.following(layout ?? part, 'slideMaster');
    if (!master) return null;
    const theme =
      themes.get(master.name) ?? readTheme((await file.following(master, 'theme'))?.xml);
    themes.set(master.name, theme);
    const over = [part, layout]
      .map((one) => kid(one?.xml.kids[0], 'clrMapOvr', 'overrideClrMapping'))
      .find((one) => one !== null);
    const map: ColorMap = { ...USUAL_MAP, ...(over ?? kid(master.xml.kids[0], 'clrMap'))?.attrs };
    return { part, master, below: layout ? [layout, master] : [master], colors: { theme, map } };
  };
  const pages: SlidePage[] = [];
  const sheets: Sheet[] = [];
  const add = async (part: Part | null, prompts: boolean): Promise<void> => {
    const sheet = part && (await sheetOf(part));
    if (!sheet) return;
    sheets.push(sheet);
    if (pages.length >= MOST_PAGES) return lose(reading.lost, 'pages');
    const page = await readSheet(reading, sheet, prompts);
    // A sheet with no place for words is of no use to write on.
    if (page.elements.some((one) => !one.locked) || (!prompts && page.elements.length > 0))
      pages.push({ ...page, id: `t${pages.length + 1}` });
  };
  for (const one of kidsOf(kid(root, 'sldIdLst'), 'sldId')) {
    const part = await file.linked(main, one.attrs['r:id']);
    if (part && isOn(part.xml.kids[0]?.attrs.show)) await add(part, false);
    else if (part) lose(reading.lost, 'hiddenPages');
  }
  // A file made as a template may have nothing but its layouts.
  const used = new Set([...sheets].flatMap((one) => one.below[0]?.name ?? []));
  if (pages.length < 3)
    for (const one of kidsOf(kid(root, 'sldMasterIdLst'), 'sldMasterId')) {
      const master = await file.linked(main, one.attrs['r:id']);
      for (const { attrs } of kidsOf(kid(master?.xml.kids[0], 'sldLayoutIdLst'), 'sldLayoutId')) {
        const layout = await file.linked(master, attrs['r:id']);
        if (layout && !used.has(layout.name)) await add(layout, true);
      }
    }
  if (pages.length === 0) throw new Error('there is nothing on its pages');
  const [theme] = themes.values();
  const [brand] = [...new Set(reading.feet)].sort(
    (a, b) =>
      reading.feet.filter((one) => one === b).length -
      reading.feet.filter((one) => one === a).length,
  );
  return {
    ...{ pages, lost: reading.lost, style: slideLook(pages, theme!, reading, CLEAR) },
    ...(brand ? { brand } : {}),
  };
}

/** On a page of the old, narrower kind, what went from edge to edge goes on doing so. */
function widened(frame: Frame, left: number, top: number): Frame {
  let { x, y, w, h } = frame;
  if (frame.rotate === 0 && left > 2) {
    if (x <= left + 2 && x + w >= 1278 - left) [x, w] = [0, 1280];
  }
  if (frame.rotate === 0 && top > 2) {
    if (y <= top + 2 && y + h >= 718 - top) [y, h] = [0, 720];
  }
  return { ...frame, x, y, w, h };
}
