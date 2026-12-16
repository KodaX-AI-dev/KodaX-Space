import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nProvider } from '../../../i18n/I18nProvider.js';
import { ToolCallCard } from './bubbles.js';

function renderResult(data: unknown, toolName = 'script_exec'): string {
  return renderToStaticMarkup(
    <I18nProvider>
      <ToolCallCard
        kind="tool_call"
        id="t1"
        toolId="t1"
        toolName={toolName}
        status="done"
        result={typeof data === 'string' ? data : JSON.stringify(data)}
        reveal
      />
    </I18nProvider>,
  );
}

test('an expanded Script result shows the returned value and emitted text once in order', () => {
  const markup = renderResult({
    status: 'completed',
    cellId: 'cell-17',
    value: { result: 'final-result' },
    outputs: ['first-line', 'second-line'],
    hadToolErrors: false,
    calls: [{ name: 'read', id: 17, chars: 14, notes: 'read-note' }],
  });
  assert.match(markup, /data-testid="script-exec-result"/);
  assert.match(markup, /cell-17/);
  assert.match(markup, /#17/);
  assert.match(markup, /read-note/);
  assert.deepEqual(markup.match(/first-line|second-line|final-result/g), [
    'first-line',
    'second-line',
    'final-result',
  ]);
});

test('a stopped Script shows successful calls, failure details and the warning against replay', () => {
  for (const status of ['failed', 'timed_out', 'cancelled']) {
    const markup = renderResult({
      status,
      error: 'cell-stopped',
      hadToolErrors: true,
      calls: [
        { id: 1, name: 'write', input: { path: 'saved.md' }, chars: 7, preview: 'written' },
        { id: 2, name: 'read', isError: true, content: 'file-missing' },
      ],
      settledCallsNote: 'Settled calls above already took effect; do not replay them.',
    });
    assert.match(markup, /data-testid="script-exec-result"/);
    assert.match(markup, /#1 write[\s\S]*saved.md[\s\S]*written/);
    assert.match(markup, /#2 read[\s\S]*file-missing/);
    assert.match(markup, /cell-stopped/);
    assert.equal(markup.match(/already took effect/g)?.length, 1);
    assert.match(markup, /not rolled back|未回滚/);
  }
});

test('Script observations distinguish pending calls from errors until cleanup completes', () => {
  for (const tool of ['script_exec', 'script_wait']) {
    for (const status of ['running', 'cancelling']) {
      const markup = renderResult(
        {
          cellId: 'cell-18',
          status,
          cleanupComplete: false,
          cursor: 2,
          outputs: ['work-in-progress'],
          calls: [],
          pendingCalls: [{ id: 4, name: 'read', input: { path: 'waiting.md' }, status: 'pending' }],
          hadToolErrors: false,
        },
        tool,
      );
      assert.match(markup, /data-testid="script-exec-result"/);
      assert.ok(markup.includes(`>${status}<`));
      assert.doesNotMatch(markup, /text-danger|bg-danger/);
      assert.match(markup, /#4 read[\s\S]*pending/);
      assert.match(markup, /waiting.md/);
      assert.match(markup, /work-in-progress/);
      assert.match(markup, /cursor=2/);
      assert.match(markup, /cleanupComplete=false/);
    }
  }
});

test('an observation can finish early with prior errors and a long final value', () => {
  const markup = renderResult(
    {
      status: 'completed',
      cellId: 'cell-18',
      cursor: 4,
      cleanupComplete: true,
      calls: [],
      hadToolErrors: true,
      closedForWrapUp: true,
      wrapUpNote: 'Further calls were skipped.',
      value: 'begin' + 'x'.repeat(16_384) + 'end',
      outputs: [],
    },
    'script_wait',
  );
  assert.match(markup, /data-testid="script-exec-result"/);
  assert.match(markup, /text-danger/);
  assert.match(markup, /Further calls were skipped/);
  assert.match(markup, /beginx{16384}end/);
});

test('Script cards mask nested credential fields and bearer headers in expanded details', () => {
  const markup = renderResult({
    status: 'failed',
    value: { count: 1, apiKey: 'value-secret' },
    outputs: ['Authorization: Bearer output-secret', 'Basic information'],
    calls: [
      {
        id: 1,
        name: 'write',
        input: { path: 'safe.md', headers: { Authorization: 'input-secret' } },
      },
      { id: 2, name: 'read', isError: true, content: 'rejected Bearer error-secret' },
    ],
  });
  assert.match(markup, /safe.md/);
  assert.match(markup, /Basic information/);
  assert.doesNotMatch(markup, /(?:input|value|output|error)-secret/);
});

test('unrecognized, incomplete and oversized cells keep the standard raw result', () => {
  for (const raw of [
    '{}',
    '{"status":"completed","futureField":"unrecognized"}',
    '{"status":"future","calls":[]}',
    '{"status":"failed","calls":[{"id":5}]}',
    '{"status":"running","calls":',
    JSON.stringify({ status: 'completed', value: 'x'.repeat(1024 * 1024) + 'tail' }),
  ]) {
    const markup = renderResult(raw);
    assert.ok(!markup.includes('data-testid="script-exec-result"'));
    assert.ok(markup.replaceAll('&quot;', '"').includes(raw));
  }
});

test('legacy output and IDs remain readable without repeating a migrated value', () => {
  const legacy = renderResult({
    status: 'ok',
    calls: [{ id: 'a-1', name: 'read', input: 'old.md' }],
    output: { legacy: 'old-result' },
  });
  assert.match(legacy, /#a-1 read[\s\S]*old.md[\s\S]*old-result/);
  assert.equal(renderResult({ output: 'both', value: 'both' }).match(/both/g)?.length, 1);
  for (const value of [false, 0, null, '']) {
    assert.ok(
      renderResult({ value, status: 'completed' })
        .replaceAll('&quot;', '"')
        .includes(`>${JSON.stringify(value)}<`),
    );
  }
});

test('script_read preserves the complete receipt page and continuation offset', () => {
  const page = {
    cellId: 'cell-19',
    callId: 5,
    status: 'settled',
    argumentsStage: 'canonical',
    offset: 0,
    totalLength: 20_000,
    text: 'start' + 'x'.repeat(16_376) + 'end',
    nextOffset: 16_384,
  };
  const markup = renderResult(page, 'script_read');
  assert.ok(markup.replaceAll('&quot;', '"').includes(JSON.stringify(page)));
});
