import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPartnerAgentProfile,
  buildPartnerSourceSummary,
  PARTNER_AGENT_PROFILE,
  PARTNER_PROFILE_INSTRUCTIONS,
} from '../kodax/partner-profile.js';

test('Partner agent profile steers knowledge work without leaving managed task harness', () => {
  const profile = buildPartnerAgentProfile();
  assert.deepEqual(profile, PARTNER_AGENT_PROFILE);
  assert.equal(profile.surface, 'partner');
  assert.equal(profile.id, 'kodax-space.partner');
  assert.match(profile.instructions, new RegExp(PARTNER_PROFILE_INSTRUCTIONS.slice(0, 32)));
  assert.match(profile.instructions, /knowledge-work surface/);
  assert.match(profile.instructions, /evidence-first/);
  assert.match(profile.instructions, /artifact/);
  assert.match(profile.instructions, /checkpointed workspace-file tools/);
  assert.match(profile.instructions, /selected permission mode/);
  assert.match(profile.instructions, /small task-local helper tools/);
  assert.match(profile.instructions, /run_partner_helper/);
  assert.match(profile.instructions, /Partner run output workspace/);
  assert.match(profile.instructions, /Knowledge Base wikis/);
  assert.doesNotMatch(profile.instructions, /Partner KB tools/);
  assert.match(profile.instructions, /approvals/);
  assert.match(profile.instructions, /including shell, file writes and child agents/);
  assert.equal(profile.verification.rubricFamily, 'partner-research');
  assert.ok(profile.verification.requiredChecks?.includes('source-faithfulness'));
});

test('Partner source summary exposes selected source ids and paths', () => {
  const summary = buildPartnerSourceSummary([
    {
      id: 'src_1',
      sessionId: 's1',
      kind: 'workspace_path',
      projectRoot: '/project',
      path: 'docs/spec.md',
      targetKind: 'file',
      label: 'spec.md',
      addedAt: 1,
    },
  ]);
  assert.match(summary, /src_1/);
  assert.match(summary, /docs\/spec\.md/);
  assert.match(summary, /projectRoot=\/project/);
});
