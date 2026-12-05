import assert from 'node:assert/strict';
import test, { afterEach, beforeEach, mock } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nProvider } from '../../i18n/I18nProvider.js';
import {
  Markdown,
  _clearMarkdownLruCacheForTesting,
  markdownUrlTransform,
} from '../session/messages/Markdown.js';
import {
  formatWikiLinkHref,
  parseWikiLinkHref,
  parseWikilinkSyntax,
} from './wikilinkMarkdown.js';
import {
  OPEN_WIKI_PANEL_EVENT,
  openWikiLinkFromChat,
  useWikiNavigationStore,
} from './wikiNavigation.js';
import { useAppStore } from '../../store/appStore.js';
import { useToastStore } from '../../store/toastStore.js';

beforeEach(() => {
  _clearMarkdownLruCacheForTesting();
  mock.getter(globalThis, 'navigator', () => ({ languages: ['en-US'] }));
});

afterEach(() => {
  mock.restoreAll();
});

test('wikilink syntax and href helpers parse bare pages, aliases, headings, and reject invalid inputs', () => {
  assert.deepEqual(parseWikilinkSyntax('Architecture'), {
    target: 'Architecture',
    label: 'Architecture',
  });
  assert.deepEqual(parseWikilinkSyntax('架构设计|系统架构'), {
    target: '架构设计',
    label: '系统架构',
  });
  assert.deepEqual(parseWikilinkSyntax('LLM Wiki#Caching|缓存设计'), {
    target: 'LLM Wiki#Caching',
    label: '缓存设计',
  });
  assert.equal(parseWikilinkSyntax('   '), null);
  assert.equal(parseWikilinkSyntax('|AliasOnly'), null);
  assert.equal(parseWikilinkSyntax('#HeadingOnly'), null);

  const href = formatWikiLinkHref('架构设计#概览');
  assert.equal(parseWikiLinkHref(href), '架构设计#概览');
  assert.equal(markdownUrlTransform(href), href);
  assert.equal(parseWikiLinkHref('https://example.com'), null);
});

test('Markdown renders [[page]] and [[page|label]] as clickable wikilinks while ignoring code blocks and inline code', () => {
  const sample = [
    'See [[Architecture]], [[架构设计|系统架构]], and **[[LLM Wiki#Caching]]**.',
    '',
    'Inline code `[[InlineCodeLink]]` must stay literal.',
    '',
    '```markdown',
    '[[FencedBlockLink]]',
    '[[Another|Alias]]',
    '```',
    '',
    '| Topic | Ref |',
    '| --- | --- |',
    '| Cache | [[Cache Strategy\\|Strategy]] |',
    '| Index | [[index]] |',
    '',
    'Embedded image ![[diagram.png]] should not be a wikilink.',
  ].join('\n');

  const html = renderToStaticMarkup(
    <I18nProvider>
      <Markdown content={sample} />
    </I18nProvider>,
  );

  // Prose & table wikilinks become clickable anchors with data-wikilink-target
  assert.match(html, /data-wikilink-target="Architecture"[^>]*>Architecture<\/a>/);
  assert.match(html, /data-wikilink-target="架构设计"[^>]*>系统架构<\/a>/);
  assert.match(html, /data-wikilink-target="LLM Wiki#Caching"[^>]*>LLM Wiki#Caching<\/a>/);
  assert.match(html, /data-wikilink-target="Cache Strategy"[^>]*>Strategy<\/a>/);
  assert.match(html, /data-wikilink-target="index"[^>]*>index<\/a>/);

  // Inline code & fenced code blocks must NOT become wikilinks
  assert.doesNotMatch(html, /data-wikilink-target="InlineCodeLink"/);
  assert.doesNotMatch(html, /data-wikilink-target="FencedBlockLink"/);
  assert.doesNotMatch(html, /data-wikilink-target="Another"/);
  assert.match(html, /\[\[InlineCodeLink\]\]/);
  assert.match(html, /\[\[FencedBlockLink\]\]/);

  // Embedded ![[...]] must NOT become a wikilink
  assert.doesNotMatch(html, /data-wikilink-target="diagram\.png"/);
});

test('openWikiLinkFromChat resolves against mounted wikis and opens viewer or shows toast on redlink', async () => {
  useWikiNavigationStore.getState().reset();
  useToastStore.setState({ toasts: [] });
  const prevProject = useAppStore.getState().currentProjectPath;
  useAppStore.setState({ currentProjectPath: '/workspace/demo' });

  const events: string[] = [];
  const calls: Array<{ channel: string; payload: unknown }> = [];
  const fakeWindow = {
    dispatchEvent(event: Event) {
      events.push(event.type);
      return true;
    },
    kodaxSpace: {
      async invoke(channel: string, payload: unknown) {
        calls.push({ channel, payload });
        const target = (payload as { target: string }).target;
        if (target === 'Architecture#Caching') {
          return {
            ok: true,
            data: {
              resolved: true,
              wikiId: 'external-vault',
              relPath: 'wiki/Architecture.md',
              heading: 'Caching',
            },
          };
        }
        return {
          ok: true,
          data: {
            resolved: false,
            target,
          },
        };
      },
    },
  };

  const globalObj = globalThis as { window?: Window & typeof globalThis };
  const prevWindow = globalObj.window;
  globalObj.window = fakeWindow as unknown as Window & typeof globalThis;

  try {
    await openWikiLinkFromChat('Architecture#Caching');
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.channel, 'wiki.resolveLink');
    assert.deepEqual(calls[0]?.payload, {
      target: 'Architecture#Caching',
      projectRoot: '/workspace/demo',
    });
    assert.deepEqual(events, [OPEN_WIKI_PANEL_EVENT]);
    const pending = useWikiNavigationStore.getState().pendingRequest;
    assert.equal(pending?.wikiId, 'external-vault');
    assert.equal(pending?.relPath, 'wiki/Architecture.md');
    assert.equal(pending?.heading, 'Caching');

    // Unresolved redlink pushes an info toast and does not open the wiki panel again
    await openWikiLinkFromChat('Missing Topic');
    assert.equal(events.length, 1);
    const toasts = useToastStore.getState().toasts;
    assert.equal(toasts.length, 1);
    assert.match(toasts[0]?.message ?? '', /Missing Topic/);
  } finally {
    if (prevWindow === undefined) {
      delete globalObj.window;
    } else {
      globalObj.window = prevWindow;
    }
    useAppStore.setState({ currentProjectPath: prevProject });
    useWikiNavigationStore.getState().reset();
    useToastStore.setState({ toasts: [] });
  }
});
