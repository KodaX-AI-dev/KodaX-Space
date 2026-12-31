import assert from 'node:assert/strict';
import test from 'node:test';
import { messages, type MessageKey } from '../i18n/messages.js';
import { activityStatusKind, activityStatusText } from './activityStatus.js';

const zh = (key: MessageKey, vars?: Record<string, string | number>): string =>
  Object.entries(vars ?? {}).reduce<string>(
    (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)),
    messages['zh-CN'][key],
  );

test('every Runtime phase status reads in the UI language', () => {
  for (const status of [
    'Queued…',
    'Waiting for permission…',
    'Waiting for input…',
    'Waiting for agents…',
    'Recovering…',
    'Stopping and repairing run state…',
    'Waiting for Space…',
    'Working…',
    'Stopping…',
    'Waiting for context capacity…',
  ]) {
    const text = activityStatusText(status, false, zh);
    assert.notEqual(text, status, status);
    // Product names stay as they are.
    assert.doesNotMatch(text.replace(/Agent|Space/g, ''), /[A-Za-z]{3,}/, status);
  }
  assert.equal(
    activityStatusText('Waiting for 3 agents…', false, zh),
    zh('activity.waitingAgentCount', { count: 3 }),
  );
  assert.equal(
    activityStatusText('Waiting for 1 agent…', false, zh),
    zh('activity.waitingAgentCount', { count: 1 }),
  );
  assert.equal(
    activityStatusText('Running bash…', false, zh),
    zh('activity.runningTool', { tool: 'bash' }),
  );
  assert.equal(
    activityStatusText('Retrying 2/4…', false, zh),
    zh('activity.retryingProvider', { attempt: 2, maxAttempts: 4 }),
  );
  // A todo's own wording is shown as written.
  assert.equal(activityStatusText('调研三个上游仓库源码…', false, zh), '调研三个上游仓库源码…');
});

test('statuses split into work the live group already shows, run phases and task labels', () => {
  for (const status of [
    'Thinking…',
    'Writing…',
    'Working…',
    'Processing result…',
    'Running bash…',
    'Receiving edit…',
  ])
    assert.equal(activityStatusKind(status), 'work', status);
  for (const status of [
    'Sending…',
    'Queued…',
    'Waiting for permission…',
    'Waiting for 2 agents…',
    'Compacting context…',
    'Retrying 2/4…',
    'Stopping…',
  ])
    assert.equal(activityStatusKind(status), 'phase', status);
  assert.equal(activityStatusKind('调研三个上游仓库源码…'), 'task');
});
