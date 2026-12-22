// AST-safe [[wikilink]] support for react-markdown (F154 T4).
//
// Operates strictly on mdast `text` nodes outside code blocks, inline code,
// existing links, and raw HTML so `[[...]]` inside code is never altered.

export const WIKI_LINK_HREF_PREFIX = 'kodax-wiki:';

const WIKILINK_RE = /(?<!!)\[\[([^[\]\r\n]+)\]\]/g;
const SKIP_NODE_TYPES = new Set([
  'code',
  'inlineCode',
  'link',
  'linkReference',
  'definition',
  'html',
  'yaml',
  'toml',
]);

interface MdastNode {
  type: string;
  value?: string;
  url?: string;
  children?: MdastNode[];
}

export interface ParsedWikilink {
  readonly target: string;
  readonly label: string;
}

export function parseWikilinkSyntax(raw: string): ParsedWikilink | null {
  const pipeIndex = raw.indexOf('|');
  const rawTarget = (pipeIndex >= 0 ? raw.slice(0, pipeIndex) : raw).trim();
  const rawAlias = pipeIndex >= 0 ? raw.slice(pipeIndex + 1).trim() : '';

  if (!rawTarget) return null;
  const pagePart = rawTarget.split('#')[0]?.trim() ?? '';
  if (!pagePart) return null;

  return {
    target: rawTarget,
    label: rawAlias || rawTarget,
  };
}

export function formatWikiLinkHref(target: string): string {
  return `${WIKI_LINK_HREF_PREFIX}${encodeURIComponent(target)}`;
}

export function parseWikiLinkHref(href: string | undefined): string | null {
  if (!href || !href.startsWith(WIKI_LINK_HREF_PREFIX)) return null;
  const encoded = href.slice(WIKI_LINK_HREF_PREFIX.length);
  if (!encoded) return null;
  try {
    const decoded = decodeURIComponent(encoded).trim();
    return decoded.length > 0 ? decoded : null;
  } catch {
    return null;
  }
}

function splitTextIntoWikilinkNodes(value: string): MdastNode[] | null {
  let lastIndex = 0;
  let nodes: MdastNode[] | null = null;
  WIKILINK_RE.lastIndex = 0;

  for (const match of value.matchAll(WIKILINK_RE)) {
    const start = match.index ?? 0;
    const rawInner = match[1] ?? '';
    const parsed = parseWikilinkSyntax(rawInner);
    if (!parsed) continue;

    if (!nodes) nodes = [];
    if (start > lastIndex) {
      nodes.push({ type: 'text', value: value.slice(lastIndex, start) });
    }
    nodes.push({
      type: 'link',
      url: formatWikiLinkHref(parsed.target),
      children: [{ type: 'text', value: parsed.label }],
    });
    lastIndex = start + match[0].length;
  }

  if (!nodes) return null;
  if (lastIndex < value.length) {
    nodes.push({ type: 'text', value: value.slice(lastIndex) });
  }
  return nodes;
}

function transformNode(node: MdastNode): void {
  if (!node.children || SKIP_NODE_TYPES.has(node.type)) return;

  const nextChildren: MdastNode[] = [];
  let changed = false;

  for (const child of node.children) {
    if (child.type === 'text' && typeof child.value === 'string' && child.value.includes('[[')) {
      const replacement = splitTextIntoWikilinkNodes(child.value);
      if (replacement) {
        nextChildren.push(...replacement);
        changed = true;
        continue;
      }
    }
    transformNode(child);
    nextChildren.push(child);
  }

  if (changed) {
    node.children = nextChildren;
  }
}

export function remarkWikilinks(): (tree: MdastNode) => void {
  return (tree: MdastNode) => {
    transformNode(tree);
  };
}
