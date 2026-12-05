import assert from 'node:assert/strict';
import test from 'node:test';
import { projectLiveView } from './host-live.js';
import type { HostView } from './host-transcript.js';

test('session workMode survives live view projection; an unset Session stays unknown', () => {
  const baseView = {
    session: { id: 's', title: 'T' },
    items: [],
    runs: [{ id: 'r', phase: 'running', provider: 'p' }],
    queue: [],
    interactions: [],
    settings: {},
    workflows: [],
  } as unknown as HostView;
  const base = projectLiveView({
    sessionId: 's',
    view: baseView,
    runs: new Map(),
    queue: [],
    settingsRevision: 0,
  });
  assert.equal(base.settings?.value.workMode, undefined);
  assert.equal(base.activeRun?.phase, 'running');

  const withWorkMode = projectLiveView({
    sessionId: 's',
    view: {
      ...baseView,
      settings: { workMode: 'agent' },
    } as unknown as HostView,
    runs: new Map(),
    queue: [],
    settingsRevision: 1,
  });
  assert.equal(withWorkMode.settings?.value.workMode, 'agent');
});
