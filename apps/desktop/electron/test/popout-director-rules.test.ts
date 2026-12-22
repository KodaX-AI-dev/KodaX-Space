// KX-I-02 Smart Popout Director — unit tests for the pure decision rules.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ProductToolCall } from '../../renderer/src/features/session/productTools.js';
import {
  decideAutoPromote,
  type SmartPopoutKind,
} from '../../renderer/src/features/popout-director/rules.js';

function emptySet(): ReadonlySet<SmartPopoutKind> {
  return new Set<SmartPopoutKind>();
}

function call(name: string): ProductToolCall {
  return { id: 'tid-x', name, ended: false, runId: 'run' };
}

function decide(input: Partial<Parameters<typeof decideAutoPromote>[0]>): SmartPopoutKind | null {
  return decideAutoPromote({
    hasPlan: false,
    runToolCalls: [],
    activePopout: null,
    promoted: emptySet(),
    ...input,
  });
}

// ---- never-promote scenarios ----

test('returns null when activePopout is non-null (do not steal from user)', () => {
  assert.equal(
    decide({ hasPlan: true, runToolCalls: [call('write')], activePopout: 'preview' }),
    null,
  );
});

test('returns null when no relevant signal has fired', () => {
  assert.equal(decide({}), null);
});

// ---- positive triggers ----

test('promotes plan once the Session has a plan', () => {
  assert.equal(decide({ hasPlan: true }), 'plan');
});

test('promotes diff for every file-mutation call of the Run in progress', () => {
  for (const tool of ['write', 'edit', 'multi_edit', 'str_replace', 'insert_after_anchor']) {
    assert.equal(decide({ runToolCalls: [call(tool)] }), 'diff', `tool=${tool}`);
  }
});

test('does NOT promote diff on read-only tools (bash / grep / glob)', () => {
  for (const tool of ['bash', 'grep', 'glob', 'read']) {
    assert.equal(decide({ runToolCalls: [call(tool)] }), null, `tool=${tool}`);
  }
});

// ---- priority ordering and promoted set ----

test('priority: plan > diff when both triggered', () => {
  assert.equal(decide({ hasPlan: true, runToolCalls: [call('write')] }), 'plan');
});

test('skips promoted kinds — promotes the next-priority unpromoted kind', () => {
  const both = { hasPlan: true, runToolCalls: [call('write')] };
  assert.equal(decide({ ...both, promoted: new Set<SmartPopoutKind>(['plan']) }), 'diff');
  assert.equal(decide({ ...both, promoted: new Set<SmartPopoutKind>(['plan', 'diff']) }), null);
  assert.equal(
    decide({ runToolCalls: [call('write')], promoted: new Set<SmartPopoutKind>(['diff']) }),
    null,
  );
});

test('decideAutoPromote does not mutate the promoted set passed in', () => {
  const promoted = new Set<SmartPopoutKind>();
  decide({ hasPlan: true, promoted });
  assert.deepEqual([...promoted], []);
});

// 用户在 plan 信号到达之前手动开 'preview',再关掉 (activePopout 回到 null)。
// 此后 plan 信号仍在 → director 仍能 auto-promote plan (review HIGH-1 anti-regression)。
test('reopen scenario — user closes a non-director popout, plan signal still auto-promotes', () => {
  assert.equal(decide({ hasPlan: true, activePopout: 'preview' }), null);
  assert.equal(decide({ hasPlan: true }), 'plan');
});
