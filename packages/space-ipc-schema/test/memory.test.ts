import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  INVOKE_CHANNEL_NAMES,
  invokeChannels,
  memoryApproveChannel,
  memoryForgetChannel,
  memoryGetChannel,
  memoryListChannel,
  memoryNoteSchema,
} from '../src/index.js';

const note = {
  id: 'build-cmd',
  scope: 'project' as const,
  type: 'project' as const,
  status: 'candidate',
  source: 'inferred',
  description: 'Build with npm run build:smoke before e2e',
  why: 'The e2e run does not rebuild dist.',
  used: 0,
  revision: 'r1',
};

test('memory channels are the four KodaX note operations', () => {
  const names = [...INVOKE_CHANNEL_NAMES].filter((name) => name.startsWith('memory.')).sort();
  assert.deepEqual(names, ['memory.approve', 'memory.forget', 'memory.get', 'memory.list']);
  assert.equal(invokeChannels['memory.list'], memoryListChannel);
});

test('memory.list returns notes of both scopes without bodies', () => {
  assert.ok(memoryListChannel.input.safeParse({ sessionId: 's1' }).success);
  const parsed = memoryListChannel.output.parse({ notes: [note] });
  assert.equal(parsed.notes[0]?.status, 'candidate');
  assert.equal('body' in parsed.notes[0]!, false);
});

test('a note keeps the Host status string and rejects unknown scopes and types', () => {
  assert.ok(memoryNoteSchema.safeParse({ ...note, status: 'disputed' }).success);
  assert.equal(memoryNoteSchema.safeParse({ ...note, scope: 'session' }).success, false);
  assert.equal(memoryNoteSchema.safeParse({ ...note, type: 'policy' }).success, false);
});

test('memory.get returns the body and the local note path', () => {
  assert.ok(memoryGetChannel.input.safeParse({ sessionId: 's1', scope: 'user', id: 'x' }).success);
  const parsed = memoryGetChannel.output.parse({
    note: { ...note, body: 'Run it from the repo root.', path: 'C:/notes/build-cmd.md' },
  });
  assert.equal(parsed.note.body, 'Run it from the repo root.');
});

test('approve needs the revision the person reviewed; forget may omit it', () => {
  const ref = { sessionId: 's1', scope: 'project' as const, id: 'build-cmd' };
  assert.equal(memoryApproveChannel.input.safeParse(ref).success, false);
  assert.ok(memoryApproveChannel.input.safeParse({ ...ref, ifRevision: 'r1' }).success);
  assert.ok(memoryForgetChannel.input.safeParse(ref).success);
  assert.ok(memoryForgetChannel.output.safeParse({}).success);
});
