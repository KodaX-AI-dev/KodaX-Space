import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nProvider } from '../../../i18n/I18nProvider.js';
import { AssistantBubble, LocalNoticeBubble, ToolCallCard, UserBubble } from './bubbles.js';
import { loadSlashCommands } from '../../../shell/SlashCommandPopover.js';

/** The provider follows the system languages; pin them so assertions never depend on the host OS. */
function withSystemLanguages<T>(languages: readonly string[], render: () => T): T {
  const original = Object.getOwnPropertyDescriptor(navigator, 'languages');
  Object.defineProperty(navigator, 'languages', { value: languages, configurable: true });
  try {
    return render();
  } finally {
    if (original) Object.defineProperty(navigator, 'languages', original);
    else delete (navigator as { languages?: readonly string[] }).languages;
  }
}

test('saved slash references retain the composer appearance without turning arguments into commands', () => {
  const markup = renderToStaticMarkup(
    <I18nProvider>
      <UserBubble content="/compact preserve /some/path" />
    </I18nProvider>,
  );
  assert.match(markup, /data-composer-token="command"/);
  assert.equal((markup.match(/data-composer-token=/g) ?? []).length, 1);
  assert.match(markup, /preserve \/some\/path/);
});

test('local command receipts are distinct from user queries and show the same reference', () => {
  const markup = renderToStaticMarkup(
    <I18nProvider>
      <LocalNoticeBubble
        kind="local_notice"
        id="compact"
        content="/compact"
        sentAt={1}
        variant="echo"
      />
    </I18nProvider>,
  );
  assert.doesNotMatch(markup, /user-query-label/);
  assert.match(markup, /data-composer-token="command"/);
});

test('history colors explicit skill and file references while email and ordinary paths stay prose', () => {
  const markup = renderToStaticMarkup(
    <I18nProvider>
      <UserBubble
        content={
          'Inspect @src/入口.ts /skill:code-review user@example.com /tmp/example [My file](<file:///C:/work/My%20file.ts>)'
        }
      />
    </I18nProvider>,
  );
  assert.equal((markup.match(/data-composer-token="file"/g) ?? []).length, 2);
  assert.equal((markup.match(/data-composer-token="skill"/g) ?? []).length, 1);
  assert.doesNotMatch(markup, /data-composer-token="command"/);
  assert.match(markup, /user@example.com \/tmp\/example/);
  assert.match(markup, /title="C:\\work\\My file.ts"/);
});

test('a long attached file name truncates before its extension so the file type stays visible', () => {
  const markup = renderToStaticMarkup(
    <I18nProvider>
      <UserBubble content="Restyle [KodaX 功能展示-法律实务案例集.pptx](<file:///D:/Work/deck.pptx>)" />
    </I18nProvider>,
  );
  assert.match(
    markup,
    /<span class="conversation-reference-stem">KodaX 功能展示-法律实务案例集<\/span><span class="conversation-reference-ext">\.pptx<\/span>/,
  );
  // The global button sheen would otherwise replace the file icon drawn on ::before.
  assert.match(markup, /class="[^"]*conversation-file-reference no-button-sheen/);
});

test('user queries have a persistent localized sender label distinct from assistant prose', () => {
  const markup = withSystemLanguages(['zh-CN'], () =>
    renderToStaticMarkup(
      <I18nProvider>
        <UserBubble content="Find the original task" turnActions={{ savedTurn: true }} />
      </I18nProvider>,
    ),
  );
  assert.match(markup, /data-testid="user-query-label"/);
  assert.match(markup, /你的消息/);
  assert.match(markup, /Find the original task/);
  assert.match(markup, /data-testid="user-query-content"/);
  assert.match(markup, /aria-label="复制消息"/);
  assert.match(markup, /保留到这轮，创建分支/);
});

test('a tool that finished with an error result shows a failed badge, not done', () => {
  const markup = withSystemLanguages(['en-US'], () =>
    renderToStaticMarkup(
      <I18nProvider>
        <ToolCallCard
          kind="tool_call"
          id="t1"
          toolId="t1"
          toolName="script_exec"
          status="done"
          failed
          result="[Blocked] Task actions were deferred"
        />
      </I18nProvider>,
    ),
  );
  assert.match(markup, />failed</);
  assert.doesNotMatch(markup, />done</);
});

test('history references read like composer tokens: no wire prefix, skills by catalog, file names', async () => {
  const invoke = async () => ({
    ok: true,
    data: {
      commands: [
        { name: 'compact', description: 'Compact' },
        { name: 'deploy.prod', description: 'Deploy' },
      ],
    },
  });
  Object.defineProperty(globalThis, 'window', {
    value: { kodaxSpace: { invoke }, setTimeout, clearTimeout },
    configurable: true,
  });
  try {
    await loadSlashCommands();
    const render = (content: string): string =>
      renderToStaticMarkup(
        <I18nProvider>
          <UserBubble content={content} />
        </I18nProvider>,
      );
    // Hidden wire text keeps the DOM text verbatim; only the label is shown.
    const shown = (markup: string): string =>
      markup.replace(/<span class="composer-token-wire">[^<]*<\/span>/g, '');
    const text = (markup: string): string => markup.replace(/<[^>]+>/g, '');
    const skillMarkup = render('/im-export now');
    assert.match(shown(skillMarkup), /data-composer-token="skill"[^>]*>im-export</);
    assert.match(text(skillMarkup), /\/im-export now/);
    assert.match(shown(render('/compact')), /data-composer-token="command"[^>]*>compact</);
    const prompt = '/deploy.prod now /skill:org:review, https://host/skill:other';
    const marked = render(prompt);
    assert.match(marked, /data-composer-token="command" title="\/deploy\.prod"/);
    assert.match(marked, /data-composer-token="skill" title="\/skill:org:review"/);
    assert.equal(marked.match(/data-composer-token=/g)?.length, 2);
    assert.ok(text(marked).includes(prompt));
    const refsMarkup = render('see /skill:code-review and @src/README.md in @src/components/');
    assert.match(
      text(refsMarkup),
      /see \/skill:code-review and @src\/README.md in @src\/components\//,
    );
    const refs = shown(refsMarkup);
    assert.match(refs, /data-composer-token="folder" title="@src\/components\/">components</);
    assert.match(refs, /data-composer-token="skill"[^>]*>code-review</);
    assert.match(refs, /data-composer-token="file" title="@src\/README.md">README.md</);
  } finally {
    Reflect.deleteProperty(globalThis, 'window');
  }
});

test('a user query is a compact left-aligned bubble led by a sender avatar instead of a label row', () => {
  const markup = withSystemLanguages(['zh-CN'], () =>
    renderToStaticMarkup(
      <I18nProvider>
        <UserBubble content="Find the original task" />
      </I18nProvider>,
    ),
  );
  assert.match(markup, /items-start/);
  assert.doesNotMatch(markup, /items-end|justify-end/);
  assert.match(markup, /data-testid="user-query-label"[^>]*title="你的消息"/);
  assert.ok(
    markup.indexOf('data-testid="user-query-label"') < markup.indexOf('conversation-user-content'),
    'the avatar leads the bubble',
  );
  assert.doesNotMatch(markup, /border-l-\[3px\]/);
});

/** The class list of the first message footer in the markup. */
function footerClass(markup: string): string {
  const match = /class="(conversation-message-footer[^"]*)"/.exec(markup);
  assert.ok(match, 'a message footer renders');
  return match[1]!;
}

test('message actions stay hidden until the pointer is anywhere on the message', () => {
  const markups = [
    renderToStaticMarkup(
      <I18nProvider>
        <UserBubble content="Plan the migration" sentAt={1} />
      </I18nProvider>,
    ),
    renderToStaticMarkup(
      <I18nProvider>
        <AssistantBubble text="Done." sentAt={1} completed />
      </I18nProvider>,
    ),
  ];
  for (const markup of markups) {
    assert.match(markup, /^<div class="[^"]*group\/message/);
    const footer = footerClass(markup);
    assert.match(footer, /(^| )opacity-0( |$)/);
    assert.match(footer, /group-hover\/message:opacity-100/);
    assert.match(footer, /focus-within:opacity-100/);
  }
});

test('the latest reply keeps its actions visible without hover', () => {
  const markup = renderToStaticMarkup(
    <I18nProvider>
      <AssistantBubble text="Done." sentAt={1} completed latest />
    </I18nProvider>,
  );
  assert.doesNotMatch(footerClass(markup), /(^| )opacity-0( |$)/);
});

/** Every footer action button in the markup. */
function footerButtons(markup: string): string[] {
  const footer = markup.slice(markup.indexOf('conversation-message-footer'));
  return footer.match(/<button[^>]*>[^]*?<\/button>/g) ?? [];
}

test('message actions are icon-only 24px targets, so hovering never resizes or moves one', () => {
  const markups = withSystemLanguages(['en-US'], () => [
    renderToStaticMarkup(
      <I18nProvider>
        <UserBubble content="Plan the migration" sentAt={1} turnActions={{ savedTurn: true }} />
      </I18nProvider>,
    ),
    renderToStaticMarkup(
      <I18nProvider>
        <LocalNoticeBubble
          kind="local_notice"
          id="status"
          content="/status"
          variant="echo"
          sentAt={1}
        />
      </I18nProvider>,
    ),
  ]);
  for (const markup of markups) {
    const buttons = footerButtons(markup);
    assert.ok(buttons.length > 0, 'the footer has actions');
    for (const button of buttons) {
      assert.match(button, /class="[^"]*(^| )h-6 w-6( |")/, 'a fixed 24px square target');
      assert.match(button, /aria-label="[^"]+"/, 'named for assistive tech');
      // The tooltip names the action; a native title would show a second bubble.
      assert.doesNotMatch(button, / title=/);
      assert.match(button, /^<button[^>]*><svg[^]*<\/svg><\/button>$/, 'icon only');
    }
  }
  assert.equal(footerButtons(markups[0]!).length, 3);
});
