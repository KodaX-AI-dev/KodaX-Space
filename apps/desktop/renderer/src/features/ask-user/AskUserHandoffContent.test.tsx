import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nProvider } from '../../i18n/I18nProvider.js';
import { AskUserHandoffContent } from './AskUserHandoffContent.js';
import { isHandoff } from './askUserQuestionRules.js';

test('AskUserHandoffContent renders category, reason, target, instructions, note input, and 3 explicit outcomes', () => {
  const handoff = {
    kind: 'handoff' as const,
    reqId: 'h_1',
    sessionId: 's_1',
    reason: 'Complete staging SSO login',
    instructions: 'Open the target URL and sign in.',
    category: 'auth',
    target: 'https://staging.example.com/oauth',
  };
  assert.equal(isHandoff(handoff), true);

  const html = renderToStaticMarkup(
    <I18nProvider>
      <AskUserHandoffContent
        handoff={handoff}
        busy={false}
        error={null}
        errorId="err-1"
        onReply={() => {}}
      />
    </I18nProvider>,
  );

  assert.match(html, /data-testid="ask-user-handoff-content"/);
  assert.match(html, /Handoff/);
  assert.match(html, /auth/);
  assert.match(html, /Complete staging SSO login/);
  assert.match(html, /https:\/\/staging\.example\.com\/oauth/);
  assert.match(html, /Open the target URL and sign in\./);
  assert.match(html, /data-testid="handoff-complete-btn"/);
  assert.match(html, /data-testid="handoff-failed-btn"/);
  assert.match(html, /data-testid="handoff-cancel-btn"/);
});
