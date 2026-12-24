// Reads the XML inside Office files into a tree. Names lose the prefix of their namespace: the same
// shape is `p:sp` on a slide and `wps:wsp` in Word, and what is inside of it is called the same.

export interface Xml {
  readonly name: string;
  readonly attrs: Readonly<Record<string, string>>;
  readonly kids: readonly Xml[];
  /** The words directly in it. */
  readonly text: string;
}
interface Open extends Xml {
  readonly kids: Xml[];
  text: string;
}

const SIGNS: Readonly<Record<string, string>> = {
  ...{ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" },
};
const plain = (text: string): string =>
  text.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, ten?: string, hex?: string, name = '') =>
    ten || hex ? String.fromCodePoint(parseInt(ten ?? hex!, ten ? 10 : 16)) : (SIGNS[name] ?? all),
  );
/** Relations keep their prefix: `r:id` is something else than `id`. */
const local = (name: string): string => (name.startsWith('r:') ? name : name.replace(/^.*:/, ''));

/** Newer ways to say something that are not known here, for which the older one is taken. */
const UNKNOWN = /^(?:cx|aink|am3d|p16|psez|pslz|iact|we)/;
/** Of the same thing said in several ways only one stays. */
function settle(done: Open, parent: Open): void {
  if (done.name !== 'AlternateContent') return;
  const choice = done.kids.find(
    (one) => one.name === 'Choice' && !UNKNOWN.test(one.attrs.Requires ?? ''),
  );
  parent.kids.splice(-1, 1, ...((choice ?? kid(done, 'Fallback'))?.kids ?? []));
}

const TOKEN =
  /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([\w.:-]+)((?:\s+[\w.:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
const MOST_DEEP = 200;

export function parseXml(source: string): Xml {
  const root: Open = { name: '', attrs: {}, kids: [], text: '' };
  const open: Open[] = [root];
  for (const [, raw, closes, name, attributes, isEmpty, words] of source.matchAll(TOKEN)) {
    const now = open.at(-1)!;
    if (raw !== undefined) now.text += raw;
    else if (words !== undefined) now.text += plain(words);
    else if (closes) {
      if (open.length > 1) settle(open.pop()!, open.at(-1)!);
    } else if (name) {
      const attrs: Record<string, string> = {};
      for (const [, key, double, single] of (attributes ?? '').matchAll(
        /([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g,
      ))
        attrs[local(key!)] = plain(double ?? single ?? '');
      const next: Open = { name: local(name), attrs, kids: [], text: '' };
      now.kids.push(next);
      if (!isEmpty) open.push(next);
      if (open.length > MOST_DEEP) throw new Error('the file is nested too deeply');
    }
  }
  return root;
}

/** The first of its children with this name, or further down along several names. */
export function kid(node: Xml | null | undefined, ...path: readonly string[]): Xml | null {
  let now: Xml | null = node ?? null;
  for (const name of path) now = now?.kids.find((one) => one.name === name) ?? null;
  return now;
}
export const kidsOf = (node: Xml | null | undefined, name: string): readonly Xml[] =>
  node?.kids.filter((one) => one.name === name) ?? [];
/** Everywhere below it, but for what is inside of `closed`. */
export function* within(
  node: Xml | null | undefined,
  name: string,
  closed: readonly string[] = [],
): Generator<Xml> {
  for (const one of node?.kids ?? []) {
    if (one.name === name) yield one;
    if (!closed.includes(one.name)) yield* within(one, name, closed);
  }
}
export const first = (node: Xml | null | undefined, name: string): Xml | null =>
  within(node, name).next().value ?? null;
export const numberOf = (node: Xml | null | undefined, name: string): number | undefined => {
  const value = Number(node?.attrs[name] ?? NaN);
  return Number.isFinite(value) ? value : undefined;
};
/** Yes unless it says no: a sign that is only there means yes. */
export const isOn = (value: string | undefined): boolean =>
  value === undefined || !['0', 'false', 'off', 'none'].includes(value);
