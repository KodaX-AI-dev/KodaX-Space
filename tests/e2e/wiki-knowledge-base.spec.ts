import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  beginWikiSnapshot,
  finishWikiSnapshot,
} from '../../apps/desktop/electron/wiki/snapshots.js';
import { launchSpace } from './fixtures.js';

async function sha256File(filePath: string): Promise<string> {
  const bytes = await fs.readFile(filePath);
  return createHash('sha256').update(bytes).digest('hex');
}

test('the full-cover knowledge base hides the conversation input and preserves its draft', async () => {
  const space = await launchSpace(`wiki-composer-${Date.now()}`);
  try {
    const { page } = space;
    const composer = page.getByTestId('composer-input');
    await composer.fill('Question for the current conversation');

    await page.getByTestId('sidebar-wiki-nav').click();
    const wiki = page.getByTestId('popout-wiki');
    await expect(wiki.getByTestId('wiki-panel')).toBeVisible();
    await expect(composer).toBeHidden();

    await wiki.getByRole('button', { name: 'Close popout' }).click();
    await expect(composer).toBeVisible();
    await expect(composer).toHaveText('Question for the current conversation');
  } finally {
    await space.close();
  }
});

test('Q14 migrates seeded partner-kb.json at startup without mutating backup and renders migrated pages', async () => {
  test.setTimeout(90_000);
  const testId = `wiki-q14-migration-${Date.now()}`;
  const projectDir = path.join(os.tmpdir(), `kodax-test-${testId}-atlas-repo`);
  await fs.mkdir(projectDir, { recursive: true });

  const expectedWikiId = `${path
    .basename(projectDir)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '')}-kb`;

  let legacyKbPath = '';
  let originalKbHash = '';

  const space = await launchSpace(testId, {
    prepareProfile: async (testDataDir) => {
      legacyKbPath = path.join(testDataDir, 'space', 'partner-kb.json');
      const payload = {
        version: 1,
        pages: [
          {
            id: 'page_arch',
            projectRoot: projectDir,
            slug: 'architecture-decision',
            title: 'Architecture Decision',
            content:
              'We store project knowledge in local Markdown files. See [[release-timeline]] for milestones.',
            pageType: 'decision',
            summary: 'Local-first Markdown storage choice',
            sources: ['src_spec_v1'],
            tags: ['architecture'],
            confidence: 'high',
            status: 'active',
            createdAt: 1_700_000_000_000,
            updatedAt: 1_700_000_100_000,
          },
          {
            id: 'page_timeline',
            projectRoot: projectDir,
            slug: 'release-timeline',
            title: 'Release Timeline',
            content: 'Milestone M1 ships in Q4 with zero data loss.',
            pageType: 'timeline',
            summary: 'Q4 release milestones',
            sources: [],
            tags: ['release'],
            status: 'active',
            createdAt: 1_700_000_200_000,
            updatedAt: 1_700_000_300_000,
          },
          {
            id: 'page_archived',
            projectRoot: projectDir,
            slug: 'legacy-draft',
            title: 'Legacy Draft',
            content: 'Archived notes retained during migration.',
            pageType: 'note',
            summary: 'Archived proposal',
            sources: [],
            tags: [],
            status: 'archived',
            createdAt: 1_700_000_400_000,
            updatedAt: 1_700_000_500_000,
          },
        ],
        events: [],
        configs: [],
        maintenanceReports: [],
      };
      await fs.writeFile(legacyKbPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
      originalKbHash = await sha256File(legacyKbPath);
    },
  });

  try {
    await space.seedProject(projectDir);

    // Original partner-kb.json MUST stay untouched byte-for-byte.
    expect(await sha256File(legacyKbPath)).toBe(originalKbHash);

    // Open Knowledge Base panel from the Coder left sidebar.
    await space.page.getByTestId('sidebar-wiki-nav').click();
    const wikiPanel = space.page.getByTestId('wiki-panel');
    await expect(wikiPanel).toBeVisible({ timeout: 10_000 });

    // Migrated wiki card exists and is already auto-mounted writable on projectDir.
    const migratedCard = wikiPanel.getByTestId(`wiki-card-${expectedWikiId}`);
    await expect(migratedCard).toBeVisible({ timeout: 10_000 });
    await expect(migratedCard.getByTestId(`wiki-writable-${expectedWikiId}`)).toBeVisible();

    // Open migrated wiki in reader, verify index.md and click through [[wikilink]] navigation.
    await migratedCard.getByTestId(`wiki-browse-${expectedWikiId}`).click();
    const reader = space.page.getByTestId('wiki-reader');
    await expect(reader).toBeVisible({ timeout: 10_000 });
    await expect(reader).toContainText('Local-first Markdown storage choice', { timeout: 10_000 });

    await reader.locator('[data-wikilink-target="architecture-decision"]').first().click();
    await expect(reader).toContainText('We store project knowledge in local Markdown files.', {
      timeout: 10_000,
    });

    await reader.locator('[data-wikilink-target="release-timeline"]').first().click();
    await expect(reader).toContainText('Milestone M1 ships in Q4 with zero data loss.', {
      timeout: 10_000,
    });

    // Backup file remains untouched after browsing.
    expect(await sha256File(legacyKbPath)).toBe(originalKbHash);
  } finally {
    await space.close();
    await fs.rm(projectDir, { recursive: true, force: true }).catch(() => undefined);
  }
});

test('creates a wiki, toggles writable/read-only mount, opens out-of-project wikilinks, and undoes snapshot changes', async () => {
  test.setTimeout(90_000);
  const testId = `wiki-lifecycle-${Date.now()}`;
  const projectDir = path.join(os.tmpdir(), `kodax-test-${testId}-project`);
  await fs.mkdir(projectDir, { recursive: true });

  const space = await launchSpace(testId);
  try {
    await space.seedProject(projectDir);

    // 1. Open WikiPanel and create a new user wiki (lives under <KODAX_HOME>/wikis/, outside projectDir).
    await space.page.getByTestId('sidebar-wiki-nav').click();
    const wikiPanel = space.page.getByTestId('wiki-panel');
    await expect(wikiPanel).toBeVisible({ timeout: 10_000 });

    await wikiPanel.getByTestId('wiki-create-open').click();
    await wikiPanel.getByTestId('wiki-create-name').fill('Field Research');
    await wikiPanel.getByTestId('wiki-template-research').click();
    await wikiPanel.getByTestId('wiki-create-submit').click();

    const wikiId = 'field-research';
    const card = wikiPanel.getByTestId(`wiki-card-${wikiId}`);
    await expect(card).toBeVisible({ timeout: 10_000 });

    // 2. Mount on current project and toggle Read-only <-> Writable.
    await card.getByTestId(`wiki-mount-toggle-${wikiId}`).click();
    const readOnlyBtn = card.getByTestId(`wiki-readonly-${wikiId}`);
    const writableBtn = card.getByTestId(`wiki-writable-${wikiId}`);
    await expect(readOnlyBtn).toBeVisible({ timeout: 10_000 });

    await readOnlyBtn.click();
    await expect(readOnlyBtn).toHaveAttribute('aria-pressed', 'true', { timeout: 10_000 });

    await writableBtn.click();
    await expect(writableBtn).toHaveAttribute('aria-pressed', 'true', { timeout: 10_000 });

    // 3. Populate out-of-project Markdown pages + record a real snapshot so we test both
    //    out-of-project [[wikilink]] navigation and Changes/Undo in WikiPanel.
    const wikiRoot = path.join(space.testDataDir, 'wikis', wikiId);
    const overviewPath = path.join(wikiRoot, 'wiki', 'overview.md');
    const deepDivePath = path.join(wikiRoot, 'wiki', 'deep-dive.md');
    const tempDraftPath = path.join(wikiRoot, 'wiki', 'temp-draft.md');
    const indexPath = path.join(wikiRoot, 'index.md');

    await fs.writeFile(
      overviewPath,
      '# Overview\n\nBaseline overview content.\n\nSee [[deep-dive]] for details.\n',
      'utf8',
    );
    await fs.writeFile(
      deepDivePath,
      '# Deep Dive\n\nDetailed findings stored outside the project workspace.\n',
      'utf8',
    );
    await fs.writeFile(
      indexPath,
      '# Field Research\n\n- [[overview]] — High-level overview\n- [[deep-dive]] — Detailed findings\n',
      'utf8',
    );

    const snapshotHandle = await beginWikiSnapshot(wikiRoot);
    await fs.writeFile(
      overviewPath,
      '# Overview\n\nBaseline overview content.\n\nUpdated with newly ingested facts.\n\nSee [[deep-dive]] for details.\n',
      'utf8',
    );
    await fs.writeFile(tempDraftPath, '# Temporary Draft\n\nShould disappear after undo.\n', 'utf8');
    const finished = await finishWikiSnapshot(wikiRoot, snapshotHandle, {
      kind: 'ingest',
      summary: 'Ingest field research memo',
      usage: { inputTokens: 120, outputTokens: 80, totalTokens: 200 },
    });

    // 4. Open out-of-project pages in WikiReaderView and click [[deep-dive]] wikilink.
    await card.getByTestId(`wiki-browse-${wikiId}`).click();
    const reader = space.page.getByTestId('wiki-reader');
    await expect(reader).toBeVisible({ timeout: 10_000 });

    await reader.locator('[data-wikilink-target="overview"]').first().click();
    await expect(reader).toContainText('Updated with newly ingested facts.', { timeout: 10_000 });

    await reader.locator('[data-wikilink-target="deep-dive"]').first().click();
    await expect(reader).toContainText('Detailed findings stored outside the project workspace.', {
      timeout: 10_000,
    });

    // 5. Switch to Changes tab, inspect snapshot diff, and trigger one-click Undo.
    await reader.getByTestId('wiki-tab-changes').click();
    const changesView = reader.getByTestId('wiki-changes-view');
    await expect(changesView).toBeVisible({ timeout: 10_000 });

    const snapshotCard = changesView.getByTestId(`wiki-snapshot-${finished.snapshotId}`);
    await expect(snapshotCard).toBeVisible({ timeout: 10_000 });
    await expect(snapshotCard).toContainText('Ingest field research memo');
    await expect(snapshotCard).toContainText('wiki/overview.md');
    await expect(snapshotCard).toContainText('wiki/temp-draft.md');

    await snapshotCard.getByTestId(`wiki-undo-${finished.snapshotId}`).click();

    // Confirm inside the in-app ConfirmDialog.
    const confirmDialog = space.page.getByRole('dialog');
    await expect(confirmDialog).toBeVisible({ timeout: 5_000 });
    await confirmDialog.getByRole('button', { name: /undo/i }).click();

    await expect(
      changesView.getByTestId(`wiki-snapshot-undone-${finished.snapshotId}`),
    ).toBeVisible({ timeout: 10_000 });

    // Verify disk state was atomically restored by undo.
    const restoredOverview = await fs.readFile(overviewPath, 'utf8');
    expect(restoredOverview).not.toContain('Updated with newly ingested facts.');
    expect(restoredOverview).toContain('Baseline overview content.');
    await expect(fs.access(tempDraftPath)).rejects.toThrow();
  } finally {
    await space.close();
    await fs.rm(projectDir, { recursive: true, force: true }).catch(() => undefined);
  }
});
