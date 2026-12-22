import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { IpcMainInvokeEvent, WebContents } from 'electron';
import { withSessionRunContext } from '../kodax/session-run-context.js';
import { setRendererTarget } from '../ipc/push.js';
import { registerSpaceExtensionChannels } from '../ipc/space-extensions.js';
import {
  normalizeDeclarativeManifestDraft,
  SpaceExtensionProposalService,
} from './proposals.js';
import { makeSpaceExtensionProposeHandler } from './propose-tool.js';
import { SpaceExtensionStore } from './store.js';

function sampleDraft(version = '0.1.0') {
  return {
    id: 'user.sales-shortcuts',
    name: 'Sales Shortcuts',
    description: 'Quick follow-up buttons',
    version,
    commands: [
      {
        id: 'follow-up',
        title: 'Follow-up Email',
        icon: 'mail',
        action: {
          type: 'composer.insertText',
          text: 'Draft a concise follow-up email based on the meeting notes.',
        },
      },
      {
        id: 'weekly-brief',
        title: 'Weekly Brief',
        icon: 'clipboard-list',
        surfaces: ['partner'],
        action: {
          type: 'composer.insertText',
          text: 'Summarize this week’s pipeline progress and blockers.',
        },
      },
    ],
    contributes: {
      composerQuickActions: [{ command: 'follow-up' }],
      composerMenus: [
        { id: 'sales-kit', title: 'Sales Kit', commands: ['follow-up', 'weekly-brief'] },
      ],
      commandPalette: [{ command: 'follow-up' }, { command: 'weekly-brief' }],
    },
  };
}

test('normalizeDeclarativeManifestDraft fills envelope defaults and rejects unsafe or invalid manifests', () => {
  const valid = normalizeDeclarativeManifestDraft(sampleDraft());
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.manifest.formatVersion, 1);
    assert.equal(valid.manifest.hostApiVersion, 5);
    assert.deepEqual(valid.manifest.requiredHostCapabilities, ['spaceUiQuickActionsV1']);
  }

  const slashPrefix = normalizeDeclarativeManifestDraft({
    ...sampleDraft(),
    commands: [
      {
        id: 'bad',
        title: 'Bad',
        action: { type: 'composer.insertText', text: '/danger command' },
      },
    ],
    contributes: { composerQuickActions: [{ command: 'bad' }] },
  });
  assert.equal(slashPrefix.ok, false);
  if (!slashPrefix.ok) {
    assert.match(slashPrefix.errors.join('\n'), /cannot start with/i);
  }

  const emptyContributes = normalizeDeclarativeManifestDraft({
    ...sampleDraft(),
    contributes: { composerQuickActions: [], composerMenus: [], commandPalette: [] },
  });
  assert.equal(emptyContributes.ok, false);

  const htmlV4 = normalizeDeclarativeManifestDraft({
    ...sampleDraft(),
    hostApiVersion: 4,
  });
  assert.equal(htmlV4.ok, false);
});

test('space_extension_propose stages preview without installing, and user apply enables live UI catalog', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'space-ext-proposal-'));
  const store = new SpaceExtensionStore(path.join(dir, 'extensions'));
  const stagedDir = path.join(dir, 'extensions', '.staged');
  let pushedCount = 0;
  const service = new SpaceExtensionProposalService({
    store,
    stagedDir,
    onChange: () => {
      pushedCount += 1;
    },
  });
  t.after(async () => {
    await service.dispose();
    await fs.rm(dir, { recursive: true, force: true });
  });

  const handlers = new Map<
    string,
    (input: unknown, event: IpcMainInvokeEvent) => Promise<unknown>
  >();
  let publishedChanges = 0;
  registerSpaceExtensionChannels(
    ((
      channel: string,
      handler: (input: unknown, event: IpcMainInvokeEvent) => Promise<unknown>,
    ) => {
      handlers.set(channel, handler);
    }) as never,
    {
      store,
      proposals: service,
      deactivateConnector: () => assert.fail('unexpected connector deactivation'),
      publishChanged: async () => {
        publishedChanges += 1;
      },
    },
  );

  const sender = {
    id: 901,
    mainFrame: { url: 'app://space/index.html' },
    isDestroyed: () => false,
  } as WebContents;
  setRendererTarget(() => sender);
  t.after(() => setRendererTarget(() => null));
  const event = { sender, senderFrame: sender.mainFrame } as IpcMainInvokeEvent;
  const invoke = (channel: string, input: unknown) => handlers.get(channel)!(input, event);

  const runContext = {
    sessionId: 'sess_proposal_1',
    projectRoot: dir,
    surface: 'code' as const,
    permissionMode: 'accept-edits' as const,
    toolCallId: 'tc_1',
    taskSurface: 'repl' as const,
  };
  const toolHandler = makeSpaceExtensionProposeHandler({
    proposals: service,
    resolveContext: async (ctx) => ctx,
  });

  // Plan mode is blocked from proposing UI extension installs.
  const planBlocked = await withSessionRunContext(
    { ...runContext, permissionMode: 'plan', taskSurface: 'plan' },
    () => toolHandler({ manifest: sampleDraft() }),
  );
  assert.match(planBlocked, /Plan Mode/);
  assert.equal(service.list().length, 0);

  // Normal run proposes successfully without installing anything yet.
  const rawResponse = await withSessionRunContext(runContext, () =>
    toolHandler({
      summary: 'Add sales follow-up shortcuts',
      manifest: sampleDraft('0.1.0'),
    }),
  );
  const parsed = JSON.parse(rawResponse) as {
    status: string;
    proposalId: string;
    commandCount: number;
    isReplace: boolean;
  };
  assert.equal(parsed.status, 'proposed');
  assert.equal(parsed.commandCount, 2);
  assert.equal(parsed.isReplace, false);
  assert.equal(pushedCount, 1);

  // Security invariant: proposing MUST NOT install or activate anything.
  assert.equal((await store.list()).length, 0);
  assert.equal((await store.listUiCatalog()).length, 0);

  // Primary renderer lists the staged proposal and applies with enable=true.
  const listed = (await invoke('space.extensions.proposal.list', {})) as {
    proposals: { proposalId: string; inspection: { archiveSha256: string } }[];
  };
  assert.equal(listed.proposals.length, 1);
  const proposal = listed.proposals[0]!;

  const applied = (await invoke('space.extensions.proposal.apply', {
    proposalId: proposal.proposalId,
    enable: true,
    expectedArchiveSha256: proposal.inspection.archiveSha256,
  })) as { extension: { id: string; enabled: boolean; status: string; installationId: string } };
  assert.equal(applied.extension.id, 'user.sales-shortcuts');
  assert.equal(applied.extension.enabled, true);
  assert.equal(applied.extension.status, 'active');
  assert.equal(publishedChanges, 1);
  assert.equal(service.list().length, 0);

  // Live UI catalog now immediately serves the new buttons & menus.
  const uiCatalog = await store.listUiCatalog();
  assert.equal(uiCatalog.length, 1);
  assert.equal(uiCatalog[0]!.commands.length, 2);

  // Staged archive temp file was cleaned up after apply.
  const remainingStaged = await fs.readdir(stagedDir);
  assert.equal(remainingStaged.length, 0);

  // Proposing v0.2.0 with the same ID detects replacement and requires TOCTOU replaceConfirmation.
  const replaceRaw = await withSessionRunContext(runContext, () =>
    toolHandler({ manifest: sampleDraft('0.2.0') }),
  );
  const replaceParsed = JSON.parse(replaceRaw) as { isReplace: boolean; proposalId: string };
  assert.equal(replaceParsed.isReplace, true);
  const replaceProposal = service.list()[0]!;
  assert.ok(replaceProposal.inspection.replace);

  await assert.rejects(
    () =>
      invoke('space.extensions.proposal.apply', {
        proposalId: replaceProposal.proposalId,
        enable: true,
        expectedArchiveSha256: replaceProposal.inspection.archiveSha256,
      }),
    /replacement confirmation is required|state changed during confirmation/i,
  );

  const replaced = (await invoke('space.extensions.proposal.apply', {
    proposalId: replaceProposal.proposalId,
    enable: true,
    expectedArchiveSha256: replaceProposal.inspection.archiveSha256,
    replaceConfirmation: {
      expectedArchiveSha256: replaceProposal.inspection.archiveSha256,
      expectedInstallationId: replaceProposal.inspection.replace!.existingInstallationId,
      expectedVersion: replaceProposal.inspection.replace!.existingVersion,
      expectedInstalledAt: replaceProposal.inspection.replace!.existingInstalledAt,
    },
  })) as { extension: { version: string; enabled: boolean } };
  assert.equal(replaced.extension.version, '0.2.0');
  assert.equal(replaced.extension.enabled, true);

  // Dismiss cleans up staged archive and clears queue.
  await withSessionRunContext(runContext, () =>
    toolHandler({ manifest: sampleDraft('0.3.0') }),
  );
  const toDismiss = service.list()[0]!;
  const dismissed = (await invoke('space.extensions.proposal.dismiss', {
    proposalId: toDismiss.proposalId,
  })) as { dismissed: boolean };
  assert.equal(dismissed.dismissed, true);
  assert.equal(service.list().length, 0);
  assert.equal((await fs.readdir(stagedDir)).length, 0);
});
