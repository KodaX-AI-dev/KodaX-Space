// What is pasted from Word, WPS, a web page or a chat becomes blocks like any others: headings,
// lists and tables stay what they are, while typefaces, sizes and colors are the document's own.

import {
  MAX_DOC_COLUMNS,
  tidyRuns,
  type DocContent,
  type DocLooks,
  type DocRun,
} from '@kodax-space/space-ipc-schema';

const INLINE: Readonly<Record<string, DocLooks>> = {
  ...{ B: { bold: true }, STRONG: { bold: true }, I: { italic: true }, EM: { italic: true } },
  ...{ U: { underline: true }, INS: { underline: true }, S: { strike: true } },
  ...{ DEL: { strike: true }, STRIKE: { strike: true }, CODE: { code: true } },
};
const SKIPPED = new Set(['STYLE', 'SCRIPT', 'META', 'LINK', 'TITLE', 'HEAD', 'TEMPLATE']);
const BLOCKS = new Set([
  ...['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'TABLE', 'BLOCKQUOTE'],
  ...['PRE', 'HR', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'MAIN', 'FIGURE', 'DL', 'DT', 'DD'],
]);

function looksIn(element: HTMLElement): DocLooks {
  const { fontWeight, fontStyle, textDecoration, textDecorationLine } = element.style;
  const lines = `${textDecoration} ${textDecorationLine}`;
  return {
    ...INLINE[element.tagName],
    ...(fontWeight === 'bold' || Number(fontWeight) >= 600 ? { bold: true } : {}),
    ...(fontStyle === 'italic' ? { italic: true } : {}),
    ...(lines.includes('underline') && element.tagName !== 'A' ? { underline: true } : {}),
    ...(lines.includes('line-through') ? { strike: true } : {}),
  };
}

const holdsBlocks = (element: Element): boolean =>
  [...element.children].some((child) => BLOCKS.has(child.tagName) || holdsBlocks(child));

function wordsIn(node: Node, looks: DocLooks): DocRun[] {
  if (node.nodeType === Node.TEXT_NODE) {
    // A line break in the source is a space, as a browser shows it.
    const text = (node.textContent ?? '').replace(/[\t\r\n ]+/g, ' ');
    return text === '' ? [] : [{ ...looks, text }];
  }
  if (!(node instanceof HTMLElement) || SKIPPED.has(node.tagName)) return [];
  if (node.tagName === 'BR') return [{ ...looks, text: '\n' }];
  const own = { ...looks, ...looksIn(node) };
  const href = node.tagName === 'A' ? node.getAttribute('href') : null;
  if (href && /^(https?:|mailto:)/i.test(href)) own.link = href.slice(0, 2000);
  return [...node.childNodes].flatMap((child) => wordsIn(child, own));
}

/** Without the spaces around, which belong to the source and not to the words. */
function lineOf(element: Node): DocRun[] {
  const runs = tidyRuns(wordsIn(element, {}));
  const [first, last] = [runs[0], runs.at(-1)];
  if (first) runs[0] = { ...first, text: first.text.trimStart() };
  if (last) runs[runs.length - 1] = { ...runs.at(-1)!, text: runs.at(-1)!.text.trimEnd() };
  return runs.filter((run) => run.text !== '');
}

function tableOf(table: HTMLElement): DocContent[] {
  const rows = [...table.querySelectorAll('tr')].filter((row) => row.closest('table') === table);
  const cells = rows.map((row) =>
    [...row.children].flatMap((cell) => {
      // A joined cell keeps its words in its first place.
      const across = Math.min(20, Number(cell.getAttribute('colspan')) || 1);
      return [lineOf(cell), ...Array<DocRun[]>(across - 1).fill([])];
    }),
  );
  const across = Math.min(MAX_DOC_COLUMNS, Math.max(0, ...cells.map((row) => row.length)));
  if (across === 0) return [];
  return [
    {
      type: 'table',
      rows: cells
        .slice(0, 300)
        .map((row) => Array.from({ length: across }, (_, at) => row[at] ?? [])),
    },
  ];
}

/** Word writes its lists as paragraphs with the sign in front, as words. */
const WORD_SIGN = /^(?:[·•●■○◦▪§ü\-–]|\(?\d{1,3}[.)、]|[a-z][.)])[\s\u00a0]+/i;
function paragraphOf(element: HTMLElement): DocContent[] {
  const runs = lineOf(element);
  if (runs.length === 0) return [];
  const listed = /mso-list:\s*l\d+ level(\d)/i.exec(element.getAttribute('style') ?? '');
  const sign = listed ? WORD_SIGN.exec(runs.map((run) => run.text).join('')) : null;
  if (!listed) return [{ type: 'text', runs }];
  let left = sign?.[0].length ?? 0;
  const words = runs.flatMap((run) => {
    const cut = Math.min(left, run.text.length);
    left -= cut;
    return cut === run.text.length ? [] : [{ ...run, text: run.text.slice(cut) }];
  });
  return [
    {
      ...{ type: 'item', runs: words, level: Math.min(4, Number(listed[1]) - 1) },
      list: sign && /[\da-z]/i.test(sign[0]) && !/^ü/.test(sign[0]) ? 'number' : 'bullet',
    },
  ];
}

function blocksIn(nodes: Iterable<Node>, level = 0): DocContent[] {
  const blocks: DocContent[] = [];
  let loose: DocRun[] = [];
  const settle = (): void => {
    const runs = tidyRuns(loose);
    if (runs.some((run) => run.text.trim() !== '')) blocks.push({ type: 'text', runs });
    loose = [];
  };
  for (const node of nodes) {
    if (!(node instanceof HTMLElement) || (!BLOCKS.has(node.tagName) && !holdsBlocks(node))) {
      loose.push(...wordsIn(node, {}));
      continue;
    }
    settle();
    const { tagName } = node;
    const heading = /^H([1-6])$/.exec(tagName);
    if (heading)
      blocks.push({ type: 'heading', level: Math.min(3, Number(heading[1])), runs: lineOf(node) });
    else if (tagName === 'HR') blocks.push({ type: 'rule' });
    else if (tagName === 'TABLE') blocks.push(...tableOf(node));
    else if (tagName === 'PRE')
      blocks.push({
        type: 'text',
        runs: [{ code: true, text: (node.textContent ?? '').trimEnd() }],
      });
    else if (tagName === 'UL' || tagName === 'OL')
      for (const item of node.children) {
        if (item.tagName === 'UL' || item.tagName === 'OL') {
          blocks.push(...blocksIn([item], level + 1));
          continue;
        }
        const nested = [...item.children].filter((child) => /^[UO]L$/.test(child.tagName));
        const own = item.cloneNode(true) as Element;
        for (const inner of own.querySelectorAll('ul, ol')) inner.remove();
        const box = own.querySelector('input[type="checkbox"]');
        const checked = box?.hasAttribute('checked');
        blocks.push({
          ...{ type: 'item', level: Math.min(4, level), runs: lineOf(own) },
          list: box ? 'check' : tagName === 'OL' ? 'number' : 'bullet',
          ...(checked ? { checked: true as const } : {}),
        });
        blocks.push(...nested.flatMap((inner) => blocksIn([inner], level + 1)));
      }
    else if (tagName === 'BLOCKQUOTE') blocks.push({ type: 'quote', runs: lineOf(node) });
    else if (holdsBlocks(node)) blocks.push(...blocksIn(node.childNodes, level));
    else blocks.push(...paragraphOf(node));
  }
  settle();
  return blocks.filter((block) => !('runs' in block) || block.runs.length > 0);
}

export const blocksFromHtml = (html: string): DocContent[] =>
  blocksIn(new DOMParser().parseFromString(html, 'text/html').body.childNodes);

/** Plain words: a line is a paragraph, and cells copied from a sheet are a table. */
export function blocksFromText(text: string): DocContent[] {
  const lines = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n');
  if (lines.length > 1 && lines.every((line) => line.includes('\t'))) {
    const cells = lines.map((line) => line.split('\t').slice(0, MAX_DOC_COLUMNS));
    const across = Math.max(...cells.map((row) => row.length));
    return [
      {
        type: 'table',
        rows: cells.map((row) =>
          Array.from({ length: across }, (_, at) => (row[at] ? [{ text: row[at] }] : [])),
        ),
      },
    ];
  }
  return lines
    .filter((line) => line.trim() !== '')
    .map((line) => ({ type: 'text', runs: [{ text: line }] }));
}
