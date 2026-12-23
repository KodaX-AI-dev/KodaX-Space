import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PARTNER_OFFICE_TASKS, PARTNER_SMALL_TASKS } from './partnerOfficeTasks.js';

const root = new URL('../../../../../../', import.meta.url);
const read = (path: string): string => readFileSync(new URL(path, root), 'utf8');

test('office tasks only bind experts that are still offered in the Partner library', () => {
  const manifest = JSON.parse(read('extensions/partner-library/manifest.json')) as {
    experts: { id: string; retired?: boolean }[];
  };
  const ids = new Set(
    manifest.experts.filter((expert) => !expert.retired).map((expert) => expert.id),
  );
  for (const { id, expertId } of [...PARTNER_OFFICE_TASKS, ...PARTNER_SMALL_TASKS])
    assert.ok(expertId === undefined || ids.has(expertId), id);
});
