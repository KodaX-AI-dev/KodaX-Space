// A formula of Office in one line of words. Its layout is lost, what it says is not.

import { kid, type Xml } from './xml.js';

const RAISED: Readonly<Record<string, string>> = Object.fromEntries(
  [...'0123456789+-n'].map((sign, at) => [sign, [...'⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻ⁿ'][at]!]),
);
const LOWERED: Readonly<Record<string, string>> = Object.fromEntries(
  [...'0123456789+-'].map((sign, at) => [sign, [...'₀₁₂₃₄₅₆₇₈₉₊₋'][at]!]),
);
const set = (text: string, signs: Readonly<Record<string, string>>, mark: string): string =>
  [...text].every((sign) => signs[sign])
    ? [...text].map((sign) => signs[sign]).join('')
    : text === ''
      ? ''
      : `${mark}${held(text)}`;
/** In brackets, unless it is one thing anyway. */
const held = (text: string): string => (/^[\p{L}\p{N}.]*$/u.test(text) ? text : `(${text})`);

export function mathText(node: Xml | null): string {
  if (!node) return '';
  const part = (name: string): string => mathText(kid(node, name));
  switch (node.name) {
    case 't':
      return node.text;
    case 'f':
      return `${held(part('num'))}/${held(part('den'))}`;
    case 'sSup':
      return `${held(part('e'))}${set(part('sup'), RAISED, '^')}`;
    case 'sSub':
      return `${part('e')}${set(part('sub'), LOWERED, '_')}`;
    case 'sSubSup':
      return `${part('e')}${set(part('sub'), LOWERED, '_')}${set(part('sup'), RAISED, '^')}`;
    case 'rad':
      return `${set(part('deg'), RAISED, '')}√${held(part('e'))}`;
    case 'nary': {
      const sign = kid(node, 'naryPr', 'chr')?.attrs.val ?? '∫';
      return `${sign}${set(part('sub'), LOWERED, '_')}${set(part('sup'), RAISED, '^')} ${part('e')}`;
    }
    case 'd': {
      const looks = kid(node, 'dPr');
      const [from, to] = [kid(looks, 'begChr')?.attrs.val, kid(looks, 'endChr')?.attrs.val];
      const inside = node.kids.filter((one) => one.name === 'e').map(mathText);
      return `${from ?? '('}${inside.join(', ')}${to ?? ')'}`;
    }
    default:
      return node.kids.map(mathText).join('');
  }
}
