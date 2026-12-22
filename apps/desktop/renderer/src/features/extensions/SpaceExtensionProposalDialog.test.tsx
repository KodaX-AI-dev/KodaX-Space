import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { SpaceExtensionProposalT } from '@kodax-space/space-ipc-schema';
import { I18nProvider } from '../../i18n/I18nProvider.js';
import { SpaceExtensionProposalCard } from './SpaceExtensionProposalDialog.js';

const SHA = 'b'.repeat(64);

function makeProposal(withReplace: boolean): SpaceExtensionProposalT {
  return {
    proposalId: '11111111-1111-4111-8111-111111111111',
    sessionId: 's_1',
    createdAt: 1_000,
    expiresAt: 100_000,
    summary: 'Adds two quick review shortcuts above the composer.',
    manifest: {
      formatVersion: 1,
      hostApiVersion: 5,
      id: 'user.review-kit',
      name: 'Review Kit',
      description: 'Code review shortcuts',
      version: '0.2.0',
      requiredHostCapabilities: ['spaceUiQuickActionsV1'],
      experts: [],
      connectors: [],
      commands: [
        {
          id: 'diff-check',
          title: 'Diff Check',
          icon: 'code',
          action: { type: 'composer.insertText', text: 'Inspect the current git diff.' },
        },
      ],
      contributes: {
        composerQuickActions: [{ command: 'diff-check' }],
        composerMenus: [{ id: 'review', title: 'Review Tools', commands: ['diff-check'] }],
        commandPalette: [{ command: 'diff-check' }],
      },
    },
    inspection: {
      filePath: '/tmp/proposal.space-extension',
      archiveSha256: SHA,
      id: 'user.review-kit',
      name: 'Review Kit',
      description: 'Code review shortcuts',
      version: '0.2.0',
      hostApiVersion: 5,
      hasView: false,
      commandCount: 1,
      expertCount: 0,
      connectorCount: 0,
      requiredHostCapabilities: ['spaceUiQuickActionsV1'],
      ...(withReplace
        ? {
            replace: {
              existingInstallationId: '22222222-2222-4222-8222-222222222222',
              existingVersion: '0.1.0',
              existingSource: 'user',
              existingRegistry: 'v2',
              existingInstalledAt: 500,
              incomingRegistry: 'v2',
              crossRegistryMigration: false,
              isDowngrade: false,
              addedCapabilities: [],
            },
          }
        : {}),
    },
  };
}

test('SpaceExtensionProposalCard renders live preview pills, menu groups, templates, and explicit install buttons', () => {
  const html = renderToStaticMarkup(
    <I18nProvider>
      <SpaceExtensionProposalCard
        proposal={makeProposal(false)}
        totalCount={1}
        busy={false}
        error={null}
        onApply={() => {}}
        onDismiss={() => {}}
      />
    </I18nProvider>,
  );

  assert.match(html, /data-testid="space-extension-proposal-dialog"/);
  assert.match(html, /Review Kit/);
  assert.match(html, /user\.review-kit/);
  assert.match(html, /Diff Check/);
  assert.match(html, /Review Tools/);
  assert.match(html, /Inspect the current git diff\./);
  assert.match(html, /data-testid="space-extension-proposal-install-enable-btn"/);
  assert.match(html, /data-testid="space-extension-proposal-install-disabled-btn"/);
  assert.match(html, /data-testid="space-extension-proposal-dismiss-btn"/);
  assert.doesNotMatch(html, /space-extension-proposal-replace-warning/);
});

test('SpaceExtensionProposalCard shows replacement warning banner when replacing an existing extension', () => {
  const html = renderToStaticMarkup(
    <I18nProvider>
      <SpaceExtensionProposalCard
        proposal={makeProposal(true)}
        totalCount={2}
        busy={false}
        error={null}
        onApply={() => {}}
        onDismiss={() => {}}
      />
    </I18nProvider>,
  );

  assert.match(html, /data-testid="space-extension-proposal-replace-warning"/);
  assert.match(html, /v0\.1\.0/);
  assert.match(html, /v0\.2\.0/);
  assert.match(html, /Replace &amp; Enable|替换并启用/);
});
