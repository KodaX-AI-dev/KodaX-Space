// Takes out of a Word file what only stands around its content: fields to fill in, marks of who
// wrote what. What was struck out goes, so that the text is as it would be with all changes taken.

import { kid, type Xml } from './xml.js';

const AROUND = new Set(['ins', 'moveTo', 'smartTag', 'customXml', 'sdtContent']);
const SETTINGS = new Set(['sdtPr', 'sdtEndPr', 'customXmlPr', 'smartTagPr']);
const STRUCK = new Set(['del', 'moveFrom']);

const isStruck = (node: Xml): boolean =>
  STRUCK.has(node.name) || (node.name === 'tr' && kid(node, 'trPr', 'del') !== null);

export function settled(node: Xml): Xml {
  const kids = node.kids.flatMap((one): readonly Xml[] => {
    if (isStruck(one)) return [];
    const inner = settled(one);
    // Around words, cells, rows and paragraphs alike; a control has its settings beside them.
    if (one.name === 'sdt') return inner.kids.filter(({ name }) => !SETTINGS.has(name));
    if (AROUND.has(one.name)) return inner.kids.filter(({ name }) => !SETTINGS.has(name));
    const isGone =
      one.name === 'p' &&
      [...STRUCK].some((mark) => kid(one, 'pPr', 'rPr', mark) !== null) &&
      !inner.kids.some(({ name }) => name !== 'pPr');
    return isGone ? [] : [inner];
  });
  return { ...node, kids };
}
