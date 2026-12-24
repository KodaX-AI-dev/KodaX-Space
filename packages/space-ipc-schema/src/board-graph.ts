// Where the steps of a flow go: in layers along its direction, those that belong together in line,
// and none of them over another.

export interface GraphNode {
  readonly id: string;
  readonly w: number;
  readonly h: number;
  /** The lane it belongs to, counted from 0. */
  readonly lane?: number;
}
export interface GraphEdge {
  readonly from: string;
  readonly to: string;
  /** Room its words need along the way. */
  readonly label?: number;
}
export interface GraphPlaces {
  readonly at: ReadonlyMap<string, { readonly x: number; readonly y: number }>;
  readonly w: number;
  readonly h: number;
  /** Top and height of each lane. */
  readonly lanes: readonly { readonly y: number; readonly h: number }[];
}

const [ALONG, ACROSS] = [64, 36];
/** A line of steps longer than this goes on in the next row. */
const IN_A_ROW = 6;
/** And so does a flow with branches that is longer than this; downwards there is more room. */
const [MOST_ACROSS, MOST_DOWN] = [8, 12];
/** Room between two rows of a flow, for the line that leads from one to the other. */
const ROWS_APART = 92;

/**
 * What comes after what. A link to something named earlier is a way back when it closes a ring:
 * people name the steps in the order they are done.
 */
function onwards(
  nodes: readonly GraphNode[],
  edges: readonly GraphEdge[],
): Map<string, readonly string[]> {
  const place = new Map(nodes.map(({ id }, at) => [id, at]));
  const after = new Map(nodes.map(({ id }) => [id, [] as string[]]));
  const isBack = ({ from, to }: GraphEdge): boolean => place.get(to)! <= place.get(from)!;
  const leadsTo = (from: string, to: string, seen = new Set<string>()): boolean => {
    if (from === to) return true;
    if (seen.has(from)) return false;
    seen.add(from);
    return after.get(from)!.some((next) => leadsTo(next, to, seen));
  };
  for (const edge of edges) if (!isBack(edge)) after.get(edge.from)!.push(edge.to);
  for (const edge of edges)
    if (isBack(edge) && !leadsTo(edge.to, edge.from)) after.get(edge.from)!.push(edge.to);
  return after;
}

/** The layer of each node: one behind the last of those it comes after. */
function layersOf(
  nodes: readonly GraphNode[],
  after: ReadonlyMap<string, readonly string[]>,
): Map<string, number> {
  const layers = new Map(nodes.map(({ id }) => [id, 0]));
  const settle = (id: string, least: number): void => {
    if (least > 0 && layers.get(id)! >= least) return;
    layers.set(id, least);
    for (const next of after.get(id)!) settle(next, least + 1);
  };
  const entered = new Set([...after.values()].flat());
  for (const { id } of nodes) if (!entered.has(id)) settle(id, 0);
  return layers;
}

/** As close to where they want to be as they can lie without touching, in this order. */
function spread(wanted: readonly number[], sizes: readonly number[], gap: number): number[] {
  const pack = (list: readonly number[], room: readonly number[]): number[] => {
    const tops: number[] = [];
    list.forEach((want, at) => {
      const least = at === 0 ? -Infinity : tops[at - 1]! + room[at - 1]! + gap;
      tops.push(Math.max(want - room[at]! / 2, least));
    });
    return tops;
  };
  const down = pack(wanted, sizes);
  const up = pack(
    [...wanted].reverse().map((want) => -want),
    [...sizes].reverse(),
  )
    .reverse()
    .map((top, at) => -top - sizes[at]!);
  const middle = down.map((top, at) => (top + up[at]!) / 2);
  // What the two halves have pushed into each other goes apart again.
  return pack(
    middle.map((top, at) => top + sizes[at]! / 2),
    sizes,
  );
}

function inRows(nodes: readonly GraphNode[]): GraphPlaces {
  const rows = Math.ceil(nodes.length / IN_A_ROW);
  const each = Math.ceil(nodes.length / rows);
  const [w, h] = [Math.max(...nodes.map((one) => one.w)), Math.max(...nodes.map((one) => one.h))];
  const at = new Map(
    nodes.map((node, place) => [
      node.id,
      {
        x: (place % each) * (w + ALONG) + (w - node.w) / 2,
        y: Math.floor(place / each) * (h + 72) + (h - node.h) / 2,
      },
    ]),
  );
  return { at, w: each * (w + ALONG) - ALONG, h: rows * (h + 72) - 72, lanes: [] };
}

/** `down` lays the layers below each other; otherwise they go to the right. */
export function layoutGraph(
  given: readonly GraphNode[],
  edges: readonly GraphEdge[],
  {
    down = false,
    lanes = 0,
    most = MOST_ACROSS,
  }: { readonly down?: boolean; readonly lanes?: number; readonly most?: number } = {},
): GraphPlaces {
  if (given.length === 0) return { at: new Map(), w: 0, h: 0, lanes: [] };
  if (down) {
    const lying = given.map((node) => ({ ...node, w: node.h, h: node.w }));
    const flat = layoutGraph(
      lying,
      edges.map(({ label, ...edge }) => ({ ...edge, ...(label ? { label: 26 } : {}) })),
      { lanes, most: MOST_DOWN },
    );
    return {
      at: new Map([...flat.at].map(([id, { x, y }]) => [id, { x: y, y: x }])),
      ...{ w: flat.h, h: flat.w, lanes: flat.lanes },
    };
  }
  const isChain =
    lanes === 0 &&
    edges.length === given.length - 1 &&
    given.every(
      ({ id }) =>
        edges.filter((edge) => edge.from === id).length <= 1 &&
        edges.filter((edge) => edge.to === id).length <= 1,
    );
  if (isChain && given.length > IN_A_ROW) return inRows(given);

  const onto = onwards(given, edges);
  const layers = layersOf(given, onto);
  const count = Math.max(...layers.values()) + 1;
  const byLayer = Array.from({ length: count }, (_, layer) =>
    given.filter(({ id }) => layers.get(id) === layer),
  );
  const before = (id: string): string[] =>
    given.flatMap((node) => (onto.get(node.id)!.includes(id) ? [node.id] : []));
  // How much still follows: the longest way on is the one the flow is about.
  const ahead = new Map<string, number>();
  for (const { id } of byLayer.flat().reverse())
    ahead.set(id, 1 + Math.max(0, ...onto.get(id)!.map((next) => ahead.get(next)!)));
  const childrenOf = (id: string): string[] =>
    [...onto.get(id)!].sort((a, b) => ahead.get(b)! - ahead.get(a)!);
  /** How far aside of the step it follows: on its line, one below, one above, two below. */
  const aside = (id: string, from: string): number => {
    const at = childrenOf(from).indexOf(id);
    return at % 2 === 1 ? (at + 1) / 2 : -at / 2;
  };

  // Those that follow the same step stay together, in the order they were named.
  const place = new Map<string, number>();
  for (const layer of byLayer) {
    const rank = (id: string): number => {
      const all = before(id).flatMap((from) => {
        const at = place.get(from);
        return at === undefined ? [] : [at + aside(id, from) / 100];
      });
      return all.length > 0 ? all.reduce((sum, one) => sum + one, 0) / all.length : 0;
    };
    layer.sort((a, b) => (a.lane ?? 0) - (b.lane ?? 0) || rank(a.id) - rank(b.id));
    layer.forEach(({ id }, at) => place.set(id, at));
  }

  // The way on goes straight from a step; others leave to the side.
  const middle = new Map<string, number>();
  const laneTops: { y: number; h: number }[] = [];
  if (lanes > 0) {
    let y = 0;
    for (let lane = 0; lane < lanes; lane += 1) {
      const tallest = Math.max(
        72,
        ...byLayer.map((layer) => {
          const own = layer.filter((node) => node.lane === lane);
          return own.reduce((sum, node) => sum + node.h + ACROSS, -ACROSS);
        }),
      );
      laneTops.push({ y, h: tallest + 40 });
      y += tallest + 40;
    }
  }
  for (const layer of byLayer) {
    if (lanes > 0) {
      for (let lane = 0; lane < lanes; lane += 1) {
        const own = layer.filter((node) => (node.lane ?? 0) === lane);
        const { y, h } = laneTops[lane]!;
        const wanted = own.map(() => y + h / 2);
        spread(
          wanted,
          own.map((node) => node.h),
          ACROSS,
        ).forEach((top, at) => middle.set(own[at]!.id, top + own[at]!.h / 2));
      }
      continue;
    }
    const wanted = layer.map(({ id, h }, at) => {
      const from = before(id).filter((one) => middle.has(one));
      if (from.length === 0) return at * (h + ACROSS);
      const straight = from.find((one) => childrenOf(one)[0] === id);
      if (straight !== undefined) return middle.get(straight)!;
      const [first] = from as [string];
      return middle.get(first)! + aside(id, first) * (h + ACROSS);
    });
    spread(
      wanted,
      layer.map((node) => node.h),
      ACROSS,
    ).forEach((top, at) => middle.set(layer[at]!.id, top + layer[at]!.h / 2));
  }

  const at = new Map<string, { x: number; y: number }>();
  const each =
    lanes > 0 || count <= most ? count : Math.ceil(count / Math.ceil(count / (most - 1)));
  let x = 0;
  let above = 0;
  byLayer.forEach((layer, index) => {
    if (index > 0 && index % each === 0) {
      // On in the next row, with its steps in line with each other as they were.
      const done = byLayer.slice(index - each, index).flat();
      const row = byLayer.slice(index, index + each).flat();
      const bottom = Math.max(...done.map((node) => at.get(node.id)!.y + node.h));
      const top = Math.min(...row.map((node) => middle.get(node.id)! - node.h / 2));
      above = bottom + ROWS_APART - top;
      x = 0;
    }
    const w = Math.max(...layer.map((node) => node.w));
    for (const node of layer)
      at.set(node.id, { x: x + (w - node.w) / 2, y: above + middle.get(node.id)! - node.h / 2 });
    const labels = edges.flatMap(({ from, to, label }) =>
      label && Math.min(layers.get(from)!, layers.get(to)!) === index ? [label] : [],
    );
    x += w + Math.max(ALONG, ...labels.map((label) => label + 40));
  });
  const width = Math.max(...given.map((node) => at.get(node.id)!.x + node.w));
  if (lanes > 0) {
    const end = laneTops.at(-1)!;
    return { at, w: width, h: end.y + end.h, lanes: laneTops };
  }
  const top = Math.min(...given.map((node) => at.get(node.id)!.y));
  for (const [id, one] of at) at.set(id, { x: one.x, y: one.y - top });
  const h = Math.max(...given.map((node) => at.get(node.id)!.y + node.h));
  return { at, w: width, h, lanes: [] };
}
