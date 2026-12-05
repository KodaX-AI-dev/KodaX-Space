import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nProvider } from '../../i18n/I18nProvider.js';
import { ProposedChange } from './ProposedChange.js';

function render(diff: Parameters<typeof ProposedChange>[0]['diff']): string {
  return renderToStaticMarkup(
    <I18nProvider>
      <ProposedChange diff={diff} />
    </I18nProvider>,
  );
}

test('the proposed change shows its counts and marks added and removed lines', () => {
  const html = render({ added: 1, removed: 1, unified: '@@ -1 +1 @@\n-old\n+new' });
  assert.match(html, /\+1/);
  assert.match(html, /−1/);
  assert.match(html, /data-line="removed"[^>]*>-old/);
  assert.match(html, /data-line="added"[^>]*>\+new/);
  assert.match(html, /data-line="hunk"[^>]*>@@ -1 \+1 @@/);
  assert.doesNotMatch(html, /data-truncated/);
});

test('a cut change says the hunks are only part of it', () => {
  const html = render({ added: 900, removed: 0, unified: '+a', truncated: true });
  assert.match(html, /data-truncated/);
});
