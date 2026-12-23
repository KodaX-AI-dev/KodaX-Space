import assert from 'node:assert/strict';
import test from 'node:test';
import type { ArtifactRefT, PartnerDeliveryRefT } from '@kodax-space/space-ipc-schema';
import {
  collectPartnerWorks,
  loadPartnerWorks,
  workGroupBySession,
  workGroupOf,
} from './partnerWorks.js';

const artifact = (id: string, kind: ArtifactRefT['kind'], updatedAt: number, title = id) =>
  ({ id, kind, title, updatedAt, sessionId: 's1', surface: 'partner' }) as ArtifactRefT;
const delivery = (id: string, title: string, updatedAt: number, kind: 'file' | 'folder' = 'file') =>
  ({
    id,
    title,
    updatedAt,
    kind,
    sessionId: 's2',
    projectRoot: '/a',
    relativePath: title,
    absolutePath: `/a/${title}`,
  }) as PartnerDeliveryRefT;

test('artifacts and delivered files form one list, newest first, grouped by what they are', () => {
  const works = collectPartnerWorks(
    [artifact('deck', 'slides', 30), artifact('sheet', 'file', 10, '收入.xlsx')],
    [delivery('memo', '纪要.md', 20), delivery('dir', '输出', 40, 'folder')],
  );
  assert.deepEqual(
    works.map((work) => [work.id, work.group, work.target.kind]),
    [
      ['artifact:deck', 'slides', 'artifact'],
      ['delivery:memo', 'document', 'file'],
      ['artifact:sheet', 'spreadsheet', 'artifact'],
    ],
  );
});

test('a conversation is marked by the newest thing it made', () => {
  const works = collectPartnerWorks(
    [artifact('page', 'html', 10), artifact('deck', 'slides', 30)],
    [delivery('memo', '纪要.md', 20)],
  );
  assert.deepEqual(
    [...workGroupBySession(works)],
    [
      ['s1', 'slides'],
      ['s2', 'document'],
    ],
  );
});

test('unknown types are still listed', () => {
  assert.equal(workGroupOf('.PPTX'), 'slides');
  assert.equal(workGroupOf('react'), 'other');
  assert.equal(workGroupOf('constructor'), 'other');
  assert.equal(workGroupOf(undefined), 'other');
});

test('one unreadable project folder does not hide the rest; a failed artifact list is an error', async () => {
  const calls: unknown[] = [];
  let artifactsOk = true;
  const bridge = {
    invoke: async (channel: string, input: { projectRoot?: string }) => {
      calls.push([channel, input]);
      const failed = { ok: false, error: { code: 'INTERNAL', message: 'unreadable' } };
      if (channel === 'artifact.list')
        return artifactsOk
          ? { ok: true, data: { artifacts: [artifact('deck', 'slides', 1)] } }
          : failed;
      return input.projectRoot === '/bad'
        ? failed
        : { ok: true, data: { deliveries: [delivery('memo', '纪要.md', 2)] } };
    },
  } as unknown as Parameters<typeof loadPartnerWorks>[0];
  const works = await loadPartnerWorks(bridge, ['/bad', '/a'], 's2');
  assert.deepEqual(
    works.map((work) => work.id),
    ['delivery:memo', 'artifact:deck'],
  );
  assert.deepEqual(calls[0], ['artifact.list', { surface: 'partner', sessionId: 's2' }]);
  artifactsOk = false;
  await assert.rejects(loadPartnerWorks(bridge, []), /unreadable/);
});
