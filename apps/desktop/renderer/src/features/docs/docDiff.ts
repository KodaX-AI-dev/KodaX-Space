// What is different between two versions of some words: which were taken away and which came.

export interface DocPiece {
  readonly kind: 'same' | 'gone' | 'new';
  readonly text: string;
}

/** A Chinese character stands for itself; Latin words and figures are compared whole. */
const pieces = (text: string): string[] =>
  text.match(/[A-Za-z0-9.,%]+|\s+|[^\sA-Za-z0-9.,%]/g) ?? [];

/** Beyond this the two are too different, or too long, for a comparison to say anything. */
const MOST = 1500;

export function docDiff(before: string, after: string): readonly DocPiece[] {
  const [a, b] = [pieces(before), pieces(after)];
  const whole: DocPiece[] = [
    { kind: 'gone' as const, text: before },
    { kind: 'new' as const, text: after },
  ].filter(({ text }) => text !== '');
  if (a.length > MOST || b.length > MOST) return whole;
  // The longest run of pieces both have, from each place on.
  const width = b.length + 1;
  const longest = new Uint16Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i -= 1)
    for (let j = b.length - 1; j >= 0; j -= 1)
      longest[i * width + j] =
        a[i] === b[j]
          ? longest[(i + 1) * width + j + 1]! + 1
          : Math.max(longest[(i + 1) * width + j]!, longest[i * width + j + 1]!);
  const shared = longest[0]!;
  // Scraps of the old words between the new ones are harder to read than one after the other.
  if (shared < 0.4 * Math.max(a.length, b.length)) return whole;
  const found: { kind: DocPiece['kind']; text: string }[] = [];
  const add = (kind: DocPiece['kind'], text: string): void => {
    const last = found.at(-1);
    if (last?.kind === kind) last.text += text;
    else found.push({ kind, text });
  };
  let [i, j] = [0, 0];
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      add('same', a[i]!);
      i += 1;
      j += 1;
    } else if (
      i < a.length &&
      (j >= b.length || longest[(i + 1) * width + j]! >= longest[i * width + j + 1]!)
    ) {
      add('gone', a[i]!);
      i += 1;
    } else {
      add('new', b[j]!);
      j += 1;
    }
  }
  return found;
}
