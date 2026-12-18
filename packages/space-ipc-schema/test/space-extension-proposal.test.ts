import assert from 'node:assert/strict';
import test from 'node:test';
import {
  INVOKE_CHANNEL_NAMES,
  PUSH_CHANNEL_NAMES,
  spaceExtensionProposalSchema,
  spaceExtensionsProposalApplyChannel,
  spaceExtensionsProposalDismissChannel,
  spaceExtensionsProposalListChannel,
  spaceExtensionsProposalUpdatedChannel,
} from '../src/index.js';

const SHA = 'a'.repeat(64);
const UUID_1 = '11111111-1111-4111-8111-111111111111';
const UUID_2 = '22222222-2222-4222-8222-222222222222';

test('space extension proposal channels are registered in IPC allowlists', () => {
  assert.ok(INVOKE_CHANNEL_NAMES.has('space.extensions.proposal.list'));
  assert.ok(INVOKE_CHANNEL_NAMES.has('space.extensions.proposal.apply'));
  assert.ok(INVOKE_CHANNEL_NAMES.has('space.extensions.proposal.dismiss'));
  assert.ok(PUSH_CHANNEL_NAMES.has('space.extensions.proposal.updated'));
});

test('spaceExtensionProposalSchema validates declarative v5 proposal and apply/dismiss payloads', () => {
  const proposal = spaceExtensionProposalSchema.parse({
    proposalId: UUID_1,
    sessionId: 'sess_1',
    createdAt: 1_000,
    expiresAt: 10_000,
    summary: 'Add 2 quick review buttons',
    manifest: {
      formatVersion: 1,
      hostApiVersion: 5,
      id: 'user.review-shortcuts',
      name: 'Review Shortcuts',
      description: 'Quick code review templates',
      version: '0.1.0',
      requiredHostCapabilities: ['spaceUiQuickActionsV1'],
      commands: [
        {
          id: 'diff-review',
          title: 'Diff Review',
          icon: 'code',
          action: { type: 'composer.insertText', text: 'Review the staged diff for bugs.' },
        },
      ],
      contributes: {
        composerQuickActions: [{ command: 'diff-review' }],
        composerMenus: [],
        commandPalette: [{ command: 'diff-review' }],
      },
    },
    inspection: {
      filePath: '/tmp/staged.space-extension',
      archiveSha256: SHA,
      id: 'user.review-shortcuts',
      name: 'Review Shortcuts',
      description: 'Quick code review templates',
      version: '0.1.0',
      hostApiVersion: 5,
      hasView: false,
      commandCount: 1,
      expertCount: 0,
      connectorCount: 0,
      requiredHostCapabilities: ['spaceUiQuickActionsV1'],
    },
  });

  assert.equal(proposal.manifest.id, 'user.review-shortcuts');
  assert.equal(
    spaceExtensionsProposalListChannel.output.parse({ proposals: [proposal] }).proposals.length,
    1,
  );
  assert.equal(
    spaceExtensionsProposalUpdatedChannel.payload.parse({ proposals: [proposal] }).proposals.length,
    1,
  );

  const applyInput = spaceExtensionsProposalApplyChannel.input.parse({
    proposalId: UUID_1,
    enable: true,
    expectedArchiveSha256: SHA,
    replaceConfirmation: {
      expectedArchiveSha256: SHA,
      expectedInstallationId: UUID_2,
      expectedVersion: '0.0.9',
      expectedInstalledAt: 500,
    },
  });
  assert.equal(applyInput.enable, true);

  assert.equal(
    spaceExtensionsProposalApplyChannel.input.safeParse({
      proposalId: UUID_1,
      enable: true,
      expectedArchiveSha256: 'not-a-sha256',
    }).success,
    false,
  );

  assert.equal(
    spaceExtensionsProposalDismissChannel.input.parse({ proposalId: UUID_1 }).proposalId,
    UUID_1,
  );
});
