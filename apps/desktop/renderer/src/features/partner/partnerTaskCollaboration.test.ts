import assert from 'node:assert/strict';
import test from 'node:test';
import type { SkillMeta } from '@kodax-space/space-ipc-schema';
import {
  collectPartnerTaskSkillNames,
  partnerTaskCollaborationScopeKey,
  selectPartnerTaskSkillsForScope,
} from './partnerTaskCollaboration.js';

const skills: readonly SkillMeta[] = [
  {
    name: 'deep-research',
    description: 'Research with evidence.',
    source: 'project',
    path: '/workspace/.kodax/skills/deep-research/SKILL.md',
  },
  {
    name: 'documents:documents',
    description: 'Create documents.',
    source: 'plugin',
    path: '/plugins/documents/SKILL.md',
  },
];

test('collects only installed Skills referenced by accepted task messages', () => {
  assert.deepEqual(
    collectPartnerTaskSkillNames({
      skills,
      messageTexts: [
        '请使用 /deep-research 调研市场',
        '再调用 /skill:documents:documents 输出文档',
        '不要把 /unknown 当成 Skill',
      ],
      toolCalls: [],
    }),
    ['deep-research', 'documents:documents'],
  );
});

test('includes runtime Skill tool calls and the configured expert Skill without duplicates', () => {
  const toolCalls = [
    { id: 'tool-a', name: 'skill', inputText: '{"name":"deep-research"}', ended: false },
  ];

  assert.deepEqual(
    collectPartnerTaskSkillNames({
      skills,
      messageTexts: ['/deep-research 再检查一次'],
      toolCalls,
      expertSkillName: 'documents:documents',
    }),
    ['documents:documents', 'deep-research'],
  );
});

test('hides a previous project skill catalog as soon as the task scope changes', () => {
  const previousScope = partnerTaskCollaborationScopeKey('/workspace/project-a', 'session-a');
  const nextScope = partnerTaskCollaborationScopeKey('/workspace/project-b', 'session-b');

  assert.equal(
    selectPartnerTaskSkillsForScope({ scopeKey: previousScope, skills }, previousScope),
    skills,
  );
  assert.deepEqual(
    selectPartnerTaskSkillsForScope({ scopeKey: previousScope, skills }, nextScope),
    [],
  );
});

test('Partner recognizes full names and explicit picks without treating paths, links or commands as Skills', () => {
  const names = [
    'a'.repeat(65),
    'b'.repeat(256),
    'org:review',
    'deploy.prod',
    'short',
    'false',
    'review',
  ];
  const catalog = names.map((name) => ({ ...skills[0]!, name }));
  const input = {
    skills: catalog,
    toolCalls: [],
    commands: [{ name: 'deploy.prod', aliases: ['short'] }],
    messageTexts: [
      '/skill:' + names[0] + ', next /skill:' + names[1] + '.',
      '/skill:org:review! /deploy.prod /short /review，',
      'https://host/false and /dir/false or /skill:false/child',
    ],
  };
  assert.deepEqual(collectPartnerTaskSkillNames(input), [
    names[0],
    names[1],
    'org:review',
    'review',
  ]);
  assert.deepEqual(
    collectPartnerTaskSkillNames({ ...input, messageTexts: ['/skill:deploy.prod'] }),
    ['deploy.prod'],
  );
  assert.deepEqual(
    collectPartnerTaskSkillNames({ ...input, messageTexts: ['/skill:' + names[1] + 'c'] }),
    [],
  );
  assert.deepEqual(
    collectPartnerTaskSkillNames({
      ...input,
      commands: null,
      messageTexts: ['/review /skill:org:review'],
    }),
    ['org:review'],
  );
});
