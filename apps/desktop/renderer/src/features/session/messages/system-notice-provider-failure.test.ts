import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement, type ComponentType, type PropsWithChildren } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { I18nProvider } from '../../../i18n/I18nProvider.js';
import { AssistantBubble, SystemNotice, QueuedUserBubble } from './bubbles.js';

const TestI18nProvider = I18nProvider as ComponentType<PropsWithChildren<Record<string, never>>>;

test('a user-withdrawn queued input is distinct from failed delivery', () => {
  withEnglishLocale(() => {
    const markup = renderToStaticMarkup(
      createElement(
        TestI18nProvider,
        null,
        createElement(QueuedUserBubble, {
          kind: 'queued_user',
          id: 'withdrawn',
          content: 'question',
          queueMode: 'after-turn',
          status: 'failed',
          withdrawn: true,
          sentAt: 0,
        }),
      ),
    );
    assert.match(markup, /Withdrawn/);
    // Only inputs with images stay as a bubble; the text has already gone back to the composer.
    assert.match(markup, /add the images again/);
    assert.doesNotMatch(markup, /Not delivered|run ended before insertion/);
  });
});

test('a Host-confirmed queued input can be taken back even without an admission error', () => {
  withEnglishLocale(() => {
    const markup = renderToStaticMarkup(
      createElement(
        TestI18nProvider,
        null,
        createElement(QueuedUserBubble, {
          kind: 'queued_user',
          id: 'local-input',
          queueId: 'host-input',
          content: 'Original question',
          queueMode: 'after-turn',
          status: 'queued',
          sentAt: 0,
        }),
      ),
    );
    assert.match(markup, /Take back message/);
    assert.match(markup, /Original question/);
    assert.doesNotMatch(markup, /execution_binding_rejected/);
  });
});

test('queued ephemeral capability admission errors explain model mismatch instead of binding failure', () => {
  withEnglishLocale(() => {
    const mediaMarkup = renderToStaticMarkup(
      createElement(
        TestI18nProvider,
        null,
        createElement(QueuedUserBubble, {
          kind: 'queued_user',
          id: 'eph-media',
          queueId: 'q-eph-media',
          content: 'Analyze screenshot',
          queueMode: 'after-turn',
          status: 'queued',
          admissionError: {
            code: 'ephemeral_media_unsupported',
            message: 'Selected model does not support images.',
          },
          sentAt: 0,
        }),
      ),
    );
    assert.match(mediaMarkup, /data-admission-error-code="ephemeral_media_unsupported"/);
    assert.match(mediaMarkup, /vision-capable model|ephemeral images/);
    assert.match(mediaMarkup, /Selected model does not support images\./);
    assert.doesNotMatch(
      mediaMarkup.replace(/<[^>]+>/g, ' '),
      /role, method or authorization|ephemeral_media_unsupported/,
    );

    const contextMarkup = renderToStaticMarkup(
      createElement(
        TestI18nProvider,
        null,
        createElement(QueuedUserBubble, {
          kind: 'queued_user',
          id: 'eph-ctx',
          queueId: 'q-eph-ctx',
          content: 'Check context',
          queueMode: 'after-turn',
          status: 'queued',
          admissionError: {
            code: 'ephemeral_context_unsupported',
            message: 'Provider does not accept ephemeral context.',
          },
          sentAt: 0,
        }),
      ),
    );
    assert.match(contextMarkup, /data-admission-error-code="ephemeral_context_unsupported"/);
    assert.match(contextMarkup, /ephemeral context/);
    assert.match(contextMarkup, /Provider does not accept ephemeral context\./);
    assert.doesNotMatch(
      contextMarkup.replace(/<[^>]+>/g, ' '),
      /role, method or authorization|ephemeral_context_unsupported/,
    );
  });
});

test('thinking text without a Host estimate does not invent a token count', () => {
  withEnglishLocale(() => {
    const markup = renderToStaticMarkup(
      createElement(
        TestI18nProvider,
        null,
        createElement(AssistantBubble, { text: '', thinking: 'reasoning '.repeat(100) }),
      ),
    );
    assert.match(markup, /Thinking/);
    assert.doesNotMatch(markup, /tokens/);
  });
});

function withEnglishLocale(render: () => void): void {
  const previousDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: () => 'en-US', setItem: () => undefined },
  });
  try {
    render();
  } finally {
    if (previousDescriptor) {
      Object.defineProperty(globalThis, 'localStorage', previousDescriptor);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
  }
}

test('provider failure notice renders the SDK safe message and structured diagnostics', () => {
  withEnglishLocale(() => {
    const markup = renderToStaticMarkup(
      createElement(
        TestI18nProvider,
        null,
        createElement(SystemNotice, {
          kind: 'system_notice',
          id: 'failure_notice',
          variant: 'error',
          text: 'Provider authentication failed.',
          failureKind: 'auth',
          runtimeRunId: 'run_failure_details',
          failureDetail: {
            failureKind: 'auth',
            stage: 'credential',
            providerErrorCode: 'authentication_failed',
            safeMessage: 'Provider authentication failed.',
            httpStatus: 401,
            upstreamErrorCode: 'invalid_api_key',
            requestId: 'req_failure_details',
          },
        }),
      ),
    );

    assert.match(markup, /Provider authentication failed\./);
    assert.match(markup, /Run failed/);
    assert.match(
      markup,
      /aria-expanded="false"[^>]*>Details/,
      'diagnostics stay behind a collapsed Details toggle on the notice row',
    );
    assert.doesNotMatch(markup, /Runtime failure details/);
    assert.match(
      markup,
      /class="[^"]*text-fg-secondary[^"]*">Provider authentication failed./,
      'the error message itself reads as body text, not as a red alarm',
    );
    assert.match(markup, /authentication_failed/);
    assert.match(markup, /credential/);
    assert.match(markup, /401/);
    assert.match(markup, /req_failure_details/);
    assert.match(markup, /run_failure_details/);
  });
});

test('malformed report envelopes and ordinary entities stay literal, and report HTML cannot execute', () => {
  withEnglishLocale(() => {
    const render = (text: string) =>
      renderToStaticMarkup(
        createElement(
          TestI18nProvider,
          null,
          createElement(SystemNotice, { kind: 'system_notice', id: 'info', variant: 'info', text }),
        ),
      );
    assert.match(render('Ordinary &quot;literal&quot;'), /Ordinary &amp;quot;literal&amp;quot;/);
    assert.match(render('<agent-completed>\nmissing close'), /&lt;agent-completed&gt;/);
    const hostile = render(
      '<agent-completed state="completed">\n&lt;script&gt;alert(1)&lt;/script&gt;\n\n**Report preserved**\n</agent-completed>',
    );
    assert.doesNotMatch(hostile, /<script>|onclick=/);
    assert.match(hostile, /Report preserved/);
  });
});

test('unknown tags and multiple report envelopes are preserved verbatim', () => {
  withEnglishLocale(() => {
    for (const text of [
      '<agent-completed-extra>\n&quot;unknown&quot;\n</agent-completed>',
      '<agent-completed>\nfirst\n</agent-completed>\n<agent-completed>\nsecond\n</agent-completed>',
    ]) {
      const markup = renderToStaticMarkup(
        createElement(
          TestI18nProvider,
          null,
          createElement(SystemNotice, { kind: 'system_notice', id: 'info', variant: 'info', text }),
        ),
      );
      assert.match(markup, /&lt;agent-completed/);
      assert.doesNotMatch(markup, /Task report/);
    }
  });
});

test('context-capacity notice shows the required and available token counts', () => {
  withEnglishLocale(() => {
    const markup = renderToStaticMarkup(
      createElement(
        TestI18nProvider,
        null,
        createElement(SystemNotice, {
          kind: 'system_notice',
          id: 'capacity_notice',
          variant: 'error',
          text: 'The request still exceeds the model context capacity after recovery.',
          failureKind: 'context_capacity',
          failureDetail: {
            failureKind: 'context_capacity',
            stage: 'runtime_control',
            providerErrorCode: 'context_capacity_exceeded',
            safeMessage: 'The request still exceeds the model context capacity after recovery.',
            contextTokens: { required: 143_400, available: 131_072 },
          },
        }),
      ),
    );

    assert.match(markup, /context_capacity_exceeded/);
    assert.match(markup, /143400 \/ 131072/);
  });
});

test('a failed Run shows the redacted Provider error text as a detail row', () => {
  const markup = renderNotice({
    id: 'detail_notice',
    variant: 'error',
    text: 'Provider request failed.',
    failureKind: 'provider',
    failureDetail: {
      failureKind: 'provider',
      stage: 'transport',
      providerErrorCode: 'provider_error',
      safeMessage: 'Provider request failed.',
      detail: 'model "gpt-x" does not exist\ncaused by: 404 Not Found',
    },
  });
  assert.match(markup, /Error detail/);
  assert.match(markup, /model &quot;gpt-x&quot; does not exist\ncaused by: 404 Not Found/);
});

test('Host wrap-ups, blocked runs and budget stops have distinct labels', () => {
  for (const [kind, code, label] of [
    ['completed', 'stall_wrapped_up', /Wrapped up after progress stalled/],
    ['completed', 'iteration_limit_wrapped_up', /Wrapped up at the turn limit/],
    ['failed', 'stall_circuit_breaker', /Stopped because progress stalled/],
    ['failed', 'blocked', /Run blocked/],
    ['interrupted', 'time_limit', /Time limit reached/],
    ['cancelled', 'time_limit', /Time limit reached/],
    ['interrupted', 'token_limit', /Token limit reached/],
    ['interrupted', 'output_limit', /Output limit reached/],
  ] as const) {
    const markup = renderNotice({
      id: code,
      variant: kind === 'completed' ? 'info' : 'error',
      text: kind === 'cancelled' ? 'Runtime run was cancelled by the user.' : '',
      ...(kind === 'cancelled' ? { failureKind: 'cancelled' as const } : {}),
      terminal: { revision: 0, kind, code, effectOutcome: 'known' },
    });
    assert.match(markup, label);
    assert.doesNotMatch(markup, /Run failed|You stopped this run|cancelled by the user/);
  }
});

test('output_limit notice replaces generic interruption text with partial-answer guidance and preserves noticeCode on info notices', () => {
  const truncated = renderNotice({
    id: 'output-limit-generic',
    variant: 'error',
    text: 'Runtime run interrupted',
    terminal: { revision: 0, kind: 'interrupted', code: 'output_limit', effectOutcome: 'known' },
  });
  assert.match(truncated, /Output limit reached/);
  assert.match(truncated, /partial answer above was preserved/i);
  assert.doesNotMatch(truncated, /Runtime run interrupted/);

  const continuing = renderNotice({
    id: 'output-continuing',
    variant: 'info',
    noticeCode: 'output_limit_continuing',
    text: 'Model output truncated; continuing automatically (1/3)',
  });
  assert.match(continuing, /data-notice-code="output_limit_continuing"/);
});

test('a newer Host can report completion while the effects are uncertain', () => {
  const markup = renderNotice({
    id: 'new-code',
    variant: 'error',
    text: '',
    terminal: { revision: 0, kind: 'completed', code: 'unknown', effectOutcome: 'unknown' },
  });
  assert.match(markup, /Run complete/);
  assert.match(markup, /Execution ended with unknown effects/);
  assert.doesNotMatch(markup, /Run failed/);
});

test('a Host signal stays in Details alongside the original SDK notice', () => {
  const markup = renderNotice({
    id: 'blocked',
    variant: 'error',
    text: 'Access denied.',
    terminal: {
      revision: 0,
      kind: 'failed',
      code: 'blocked',
      signal: 'decide',
      signalReason: 'Choose a writable folder.',
      effectOutcome: 'known',
    },
  });
  assert.match(markup, /Access denied\./);
  assert.match(markup, /decide/);
  assert.match(markup, /Choose a writable folder\./);
});

test('a Stop whose Actor state was not saved reads as a recovering Session, not a model error', () => {
  const markup = renderNotice({
    id: 'recovering_notice',
    variant: 'error',
    text: 'Actor settlement persistence is unknown.',
    runtimeRunId: 'run_fenced',
    action: 'retry',
    terminal: {
      revision: 3,
      kind: 'failed',
      code: 'actor_settlement_not_persisted',
      effectOutcome: 'unknown',
    },
  });
  assert.match(markup, /Run stopped/);
  assert.match(markup, /This session is recovering/);
  assert.match(markup, /Execution ended with unknown effects/);
  assert.doesNotMatch(markup, /Run failed|Actor settlement persistence is unknown|>Retry</);
  assert.doesNotMatch(markup, /font-medium text-danger/);
  assert.match(markup, /actor_settlement_not_persisted/, 'the terminal code stays in Details');
});

function renderNotice(props: Omit<Parameters<typeof SystemNotice>[0], 'kind'>): string {
  let markup = '';
  withEnglishLocale(() => {
    markup = renderToStaticMarkup(
      createElement(
        TestI18nProvider,
        null,
        createElement(SystemNotice, { kind: 'system_notice', ...props }),
      ),
    );
  });
  return markup;
}

test('history lineage events render as a thin divider instead of a card', () => {
  const compaction = renderNotice({
    id: 'compaction',
    variant: 'lineage',
    lineageKind: 'compaction',
    text: '',
  });
  assert.match(compaction, /role="separator"/);
  assert.match(compaction, /Conversation compacted/);
  assert.doesNotMatch(compaction, /conversation-notice|border-warn|text-warn/);

  const truncated = renderNotice({
    id: 'truncated',
    variant: 'lineage',
    lineageKind: 'history_truncation',
    historyTruncationScope: 'turn',
    omittedItems: 12,
    text: '',
  });
  assert.match(truncated, /role="separator"/);
  assert.match(truncated, /12 items omitted from this long turn/);
});

test('a branch summary divider keeps its summary collapsed until opened', () => {
  const markup = renderNotice({
    id: 'branch',
    variant: 'lineage',
    lineageKind: 'branch_summary',
    text: 'Tried zod on the other branch and dropped it.',
  });
  assert.match(markup, /<details/);
  assert.doesNotMatch(markup, /<details[^>]* open/);
  assert.match(markup, /<summary[^>]*>[\s\S]*Returned from another branch[\s\S]*<\/summary>/);
  assert.match(markup, /Tried zod on the other branch and dropped it\./);
  assert.doesNotMatch(markup, /Returned from another branch: /);
});

test('workflow and sidecar notices are neutral, not warnings', () => {
  for (const variant of ['workflow', 'sidecar'] as const) {
    const markup = renderNotice({ id: variant, variant, text: '[workflow] agent spawned' });
    assert.match(markup, new RegExp(`data-notice-variant="${variant}"`));
    assert.doesNotMatch(markup, /text-warn|border-warn|text-danger/);
  }
});

test('a one-line notice keeps its copy action on the same row, revealed on hover or focus', () => {
  const markup = renderNotice({ id: 'workflow', variant: 'workflow', text: 'Collector done' });
  assert.match(markup, /group\/notice/);
  assert.match(markup, /group-hover\/notice:opacity-100[^"]*focus-within:opacity-100/);
  assert.doesNotMatch(markup, /conversation-message-footer[^"]*mt-2/);
});
