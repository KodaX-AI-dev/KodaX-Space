import assert from 'node:assert/strict';
import test from 'node:test';
import { spaceExpertDraftSchema, type SpaceExpertDefinitionT } from '@kodax-space/space-ipc-schema';
import { expertDraft, expertForm } from './partnerExpertDraft.js';

const expert: SpaceExpertDefinitionT = {
  id: 'meeting-minutes',
  revision: 1,
  name: '会议纪要',
  description: '整理会议',
  prompt: '你是会议整理专家。',
  starterTasks: ['整理这些会议记录'],
  skillRef: 'partner-meeting-minutes',
  category: '文档办公',
  expertType: 'role',
  workflow: {
    inputs: ['会议笔记', '参与者'],
    deliverables: ['纪要'],
    qualityChecks: ['不补造日期'],
    connectorNeeds: [{ operation: 'read', required: false, reason: '读取文档' }],
  },
};

test('an expert goes into the form and comes out the same', () => {
  const draft = expertDraft(expertForm(expert), expert);
  assert.ok(typeof draft !== 'string');
  const { id: _id, revision: _revision, ...content } = expert;
  assert.deepEqual(draft, { ...content, listingType: 'expert' });
  assert.ok(spaceExpertDraftSchema.safeParse(draft).success);
});

test('a new expert needs a name and a way of working, and nothing else', () => {
  assert.equal(expertDraft(expertForm()), 'name');
  assert.equal(expertDraft({ ...expertForm(), name: ' 审阅 ' }), 'prompt');
  const draft = expertDraft({ ...expertForm(), name: ' 审阅 ', prompt: '逐条看' });
  assert.ok(typeof draft !== 'string');
  assert.deepEqual([draft.name, draft.workflow, draft.category], ['审阅', null, null]);
  assert.deepEqual(draft.starterTasks, []);
  assert.ok(spaceExpertDraftSchema.safeParse(draft).success);
});

test('the three lists come together, and none of them is too long', () => {
  const form = { ...expertForm(expert), qualityChecks: '' };
  assert.equal(expertDraft(form), 'workflow');
  assert.equal(expertDraft({ ...form, qualityChecks: 'x\n'.repeat(9) }), 'points');
});
