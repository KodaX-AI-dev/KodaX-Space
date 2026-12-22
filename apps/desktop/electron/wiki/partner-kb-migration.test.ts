import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { lintWiki } from './lint.js';
import { readWikiManifest } from './manifest.js';
import {
  migratePartnerKbJson,
  type PartnerKbMigrationRegistry,
} from './partner-kb-migration.js';
import { WikiRegistryStore } from './registry-store.js';

async function sha256File(filePath: string): Promise<string> {
  const bytes = await fs.readFile(filePath);
  return createHash('sha256').update(bytes).digest('hex');
}

async function withMigrationEnv(
  run: (ctx: {
    readonly root: string;
    readonly kodaxHome: string;
    readonly partnerKbPath: string;
    readonly registryFile: string;
    readonly wikisBaseDir: string;
    readonly projectA: string;
    readonly projectB: string;
  }) => Promise<void>,
): Promise<void> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'kodax-partner-kb-migrate-'));
  const kodaxHome = path.join(root, '.kodax');
  const spaceDir = path.join(kodaxHome, 'space');
  const partnerKbPath = path.join(spaceDir, 'partner-kb.json');
  const registryFile = path.join(spaceDir, 'wikis.json');
  const wikisBaseDir = path.join(kodaxHome, 'wikis');
  const projectA = path.join(root, 'workspace', 'Alpha Project');
  const projectB = path.join(root, 'workspace', 'Beta_Repo');
  await fs.mkdir(spaceDir, { recursive: true });
  await fs.mkdir(projectA, { recursive: true });
  await fs.mkdir(projectB, { recursive: true });
  try {
    await run({
      root,
      kodaxHome,
      partnerKbPath,
      registryFile,
      wikisBaseDir,
      projectA,
      projectB,
    });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}

test('returns not_found when legacy partner-kb.json does not exist', async () => {
  await withMigrationEnv(async ({ kodaxHome, partnerKbPath, registryFile, wikisBaseDir }) => {
    const registry = new WikiRegistryStore({ filePath: registryFile, kodaxHome, wikisBaseDir });
    const result = await migratePartnerKbJson({
      partnerKbPath,
      wikisBaseDir,
      registry,
      kodaxHome,
    });
    assert.equal(result.status, 'not_found');
    assert.deepEqual(result.migratedProjects, []);
    assert.deepEqual(result.skippedProjects, []);
    assert.deepEqual(result.failedProjects, []);
  });
});

test('returns invalid without throwing when partner-kb.json is corrupt', async () => {
  await withMigrationEnv(async ({ kodaxHome, partnerKbPath, registryFile, wikisBaseDir }) => {
    await fs.writeFile(partnerKbPath, '{not valid json', 'utf8');
    const originalHash = await sha256File(partnerKbPath);
    const registry = new WikiRegistryStore({ filePath: registryFile, kodaxHome, wikisBaseDir });

    const result = await migratePartnerKbJson({
      partnerKbPath,
      wikisBaseDir,
      registry,
      kodaxHome,
    });
    assert.equal(result.status, 'invalid');
    assert.ok(result.error);
    assert.equal(await sha256File(partnerKbPath), originalHash);
  });
});

test('migrates multi-project partner-kb.json losslessly, preserves archived & source records, auto-mounts, and is idempotent', async () => {
  await withMigrationEnv(
    async ({ kodaxHome, partnerKbPath, registryFile, wikisBaseDir, projectA, projectB }) => {
      const legacyPayload = {
        version: 1,
        pages: [
          {
            id: 'page_dec_1',
            projectRoot: projectA,
            slug: 'architecture-decision',
            title: 'Architecture Decision',
            content: 'We chose SQLite FTS5 for Partner sources and Markdown for [[release-plan]].',
            pageType: 'decision',
            summary: 'Storage architecture choice',
            sources: ['src_spec_1'],
            tags: ['architecture', 'storage'],
            confidence: 'high',
            status: 'active',
            createdAt: 1_700_000_000_000,
            updatedAt: 1_700_000_100_000,
          },
          {
            id: 'page_note_2',
            projectRoot: projectA,
            slug: 'release-plan',
            title: 'Release Plan',
            content: 'Target release window is Q4 with staged rollout.',
            pageType: 'timeline',
            summary: 'Q4 rollout schedule',
            sources: ['src_spec_1', 'src_timeline_2'],
            tags: ['release'],
            status: 'active',
            createdAt: 1_700_000_200_000,
            updatedAt: 1_700_000_300_000,
          },
          {
            id: 'page_arch_3',
            projectRoot: projectA,
            slug: 'old-draft',
            title: 'Old Draft Proposal',
            content: 'Superseded draft notes that must not be lost.',
            pageType: 'concept',
            summary: 'Legacy superseded concept',
            sources: [],
            tags: ['deprecated'],
            status: 'archived',
            createdAt: 1_700_000_400_000,
            updatedAt: 1_700_000_500_000,
          },
          {
            id: 'page_src_4',
            projectRoot: projectA,
            slug: 'source-spec-1',
            title: 'Source: Product Spec v1',
            content: 'Key excerpt from product spec document.',
            pageType: 'source',
            summary: 'Primary spec source reference',
            sources: ['src_spec_1'],
            tags: ['source'],
            status: 'active',
            createdAt: 1_700_000_600_000,
            updatedAt: 1_700_000_700_000,
          },
          {
            id: 'page_b_1',
            projectRoot: projectB,
            slug: 'beta-overview',
            title: 'Beta Overview',
            content: 'Overview for beta project.',
            pageType: 'synthesis',
            summary: 'Beta synthesis summary',
            sources: [],
            tags: ['beta'],
            status: 'active',
            createdAt: 1_700_000_800_000,
            updatedAt: 1_700_000_900_000,
          },
        ],
        events: [],
        configs: [],
        maintenanceReports: [],
      };
      await fs.writeFile(partnerKbPath, `${JSON.stringify(legacyPayload, null, 2)}\n`, 'utf8');
      const originalHash = await sha256File(partnerKbPath);

      const registry = new WikiRegistryStore({ filePath: registryFile, kodaxHome, wikisBaseDir });
      const first = await migratePartnerKbJson({
        partnerKbPath,
        wikisBaseDir,
        registry,
        kodaxHome,
      });

      assert.equal(first.status, 'migrated');
      assert.equal(first.migratedProjects.length, 2);
      assert.equal(first.failedProjects.length, 0);

      // Original partner-kb.json MUST remain byte-for-byte untouched.
      assert.equal(await sha256File(partnerKbPath), originalHash);

      const alphaMigration = first.migratedProjects.find(
        (item) => item.wikiId === 'alpha-project-kb',
      );
      const betaMigration = first.migratedProjects.find(
        (item) => item.wikiId === 'beta-repo-kb',
      );
      assert.ok(alphaMigration, 'expected alpha-project-kb migration');
      assert.ok(betaMigration, 'expected beta-repo-kb migration');
      assert.equal(alphaMigration.activePageCount, 2);
      assert.equal(alphaMigration.archivedPageCount, 1);
      assert.equal(alphaMigration.legacySourceCount, 2);
      assert.equal(alphaMigration.sourcesSummaryWritten, true);

      // Check exported active page content & metadata.
      const decisionMd = await fs.readFile(
        path.join(alphaMigration.rootDir, 'wiki', 'architecture-decision.md'),
        'utf8',
      );
      assert.match(decisionMd, /# Architecture Decision/);
      assert.match(decisionMd, /Storage architecture choice/);
      assert.match(decisionMd, /architecture/);
      assert.match(decisionMd, /SQLite FTS5/);

      // Check archived page is exported under wiki/archived/.
      const archivedMd = await fs.readFile(
        path.join(alphaMigration.rootDir, 'wiki', 'archived', 'old-draft.md'),
        'utf8',
      );
      assert.match(archivedMd, /# Old Draft Proposal/);
      assert.match(archivedMd, /Superseded draft notes/);

      // Check sources-migrated.md and .wiki/manifest.json legacySourceId records.
      const sourcesMd = await fs.readFile(
        path.join(alphaMigration.rootDir, 'wiki', 'sources-migrated.md'),
        'utf8',
      );
      assert.match(sourcesMd, /Source: Product Spec v1/);
      assert.match(sourcesMd, /Key excerpt from product spec document/);

      const manifest = await readWikiManifest(alphaMigration.rootDir);
      const legacyIds = manifest.sources.map((s) => s.legacySourceId).sort();
      assert.deepEqual(legacyIds, ['src_spec_1', 'src_timeline_2']);

      // Check index.md groups by pageType and log.md records migration.
      const indexMd = await fs.readFile(path.join(alphaMigration.rootDir, 'index.md'), 'utf8');
      assert.match(indexMd, /## Decision/);
      assert.match(indexMd, /\[\[architecture-decision\]\]/);
      assert.match(indexMd, /Storage architecture choice/);
      assert.match(indexMd, /## Timeline/);
      assert.match(indexMd, /\[\[release-plan\]\]/);
      assert.match(indexMd, /## Archived/);
      assert.match(indexMd, /\[\[old-draft\]\]/);
      assert.match(indexMd, /\[\[sources-migrated\]\]/);

      const logMd = await fs.readFile(path.join(alphaMigration.rootDir, 'log.md'), 'utf8');
      assert.match(logMd, /migrate \|/);

      // Migrated wiki passes deterministic lint cleanly (no broken links, index drift, or raw integrity errors).
      const lintReport = await lintWiki(alphaMigration.rootDir, { kodaxHome });
      const errors = lintReport.issues.filter(
        (issue) =>
          issue.code === 'broken_link' ||
          issue.code === 'path_link' ||
          issue.code === 'index_drift' ||
          issue.code === 'raw_integrity',
      );
      assert.deepEqual(errors, []);

      // Verify auto-mount (writable) on both projects & persistence across store reload.
      const reloaded = new WikiRegistryStore({ filePath: registryFile, kodaxHome, wikisBaseDir });
      assert.deepEqual(await reloaded.listProjectMounts(projectA), [
        { wikiId: alphaMigration.wikiId, readOnly: false },
      ]);
      assert.deepEqual(await reloaded.listProjectMounts(projectB), [
        { wikiId: betaMigration.wikiId, readOnly: false },
      ]);
      assert.equal(await reloaded.isPartnerKbProjectMigrated(projectA), true);
      assert.equal(await reloaded.isPartnerKbProjectMigrated(projectB), true);

      // Second run is strictly idempotent (skips already-migrated projects, creates nothing new).
      const second = await migratePartnerKbJson({
        partnerKbPath,
        wikisBaseDir,
        registry: reloaded,
        kodaxHome,
      });
      assert.equal(second.status, 'up_to_date');
      assert.equal(second.migratedProjects.length, 0);
      assert.equal(second.skippedProjects.length, 2);
      assert.equal((await reloaded.listWikis()).length, 2);
      assert.equal(await sha256File(partnerKbPath), originalHash);
    },
  );
});

test('handles target directory collisions, cleans up staging on failure, and retries only unmigrated projects', async () => {
  await withMigrationEnv(
    async ({ kodaxHome, partnerKbPath, registryFile, wikisBaseDir, projectA, projectB }) => {
      // Pre-create a colliding directory at <wikisBaseDir>/alpha-project-kb
      await fs.mkdir(path.join(wikisBaseDir, 'alpha-project-kb'), { recursive: true });
      await fs.writeFile(path.join(wikisBaseDir, 'alpha-project-kb', 'existing.txt'), 'keep\n');

      const legacyPayload = {
        version: 1,
        pages: [
          {
            id: 'p1',
            projectRoot: projectA,
            slug: 'note-a',
            title: 'Note A',
            content: 'Alpha content.',
            pageType: 'note',
            summary: 'Alpha note',
            sources: [],
            tags: [],
            status: 'active',
            createdAt: 1,
            updatedAt: 2,
          },
          {
            id: 'p2',
            projectRoot: projectB,
            slug: 'note-b',
            title: 'Note B',
            content: 'Beta content.',
            pageType: 'note',
            summary: 'Beta note',
            sources: [],
            tags: [],
            status: 'active',
            createdAt: 3,
            updatedAt: 4,
          },
        ],
      };
      await fs.writeFile(partnerKbPath, JSON.stringify(legacyPayload), 'utf8');

      const realRegistry = new WikiRegistryStore({
        filePath: registryFile,
        kodaxHome,
        wikisBaseDir,
      });

      // Inject failure on the 2nd project registration to verify staging cleanup & partial recovery.
      let registerCount = 0;
      const flakyRegistry: PartnerKbMigrationRegistry = {
        listWikis: () => realRegistry.listWikis(),
        isPartnerKbProjectMigrated: (root) => realRegistry.isPartnerKbProjectMigrated(root),
        registerMigratedPartnerKbWiki: async (input) => {
          registerCount += 1;
          if (registerCount === 2) {
            throw new Error('simulated disk error during registry persist');
          }
          return realRegistry.registerMigratedPartnerKbWiki(input);
        },
      };

      const partial = await migratePartnerKbJson({
        partnerKbPath,
        wikisBaseDir,
        registry: flakyRegistry,
        kodaxHome,
      });

      assert.equal(partial.status, 'partial');
      assert.equal(partial.migratedProjects.length, 1);
      assert.equal(partial.failedProjects.length, 1);
      assert.equal(partial.migratedProjects[0]?.wikiId, 'alpha-project-kb-2');

      // Existing colliding directory was untouched.
      assert.equal(
        await fs.readFile(path.join(wikisBaseDir, 'alpha-project-kb', 'existing.txt'), 'utf8'),
        'keep\n',
      );

      // No leftover staging or orphaned beta-repo-kb directory remains.
      const dirNames = await fs.readdir(wikisBaseDir);
      assert.equal(
        dirNames.some((name) => name.startsWith('.partner-kb-migrate-')),
        false,
      );
      assert.equal(dirNames.includes('beta-repo-kb'), false);

      // Next boot retries ONLY the unmigrated project (projectB).
      const retry = await migratePartnerKbJson({
        partnerKbPath,
        wikisBaseDir,
        registry: realRegistry,
        kodaxHome,
      });
      assert.equal(retry.status, 'migrated');
      assert.equal(retry.skippedProjects.length, 1);
      assert.equal(retry.migratedProjects.length, 1);
      assert.equal(retry.migratedProjects[0]?.wikiId, 'beta-repo-kb');
      assert.equal((await realRegistry.listWikis()).length, 2);
    },
  );
});

test('supports rollback by unregistering & deleting migrated wiki without affecting read-only partner-kb.json', async () => {
  await withMigrationEnv(
    async ({ kodaxHome, partnerKbPath, registryFile, wikisBaseDir, projectA }) => {
      const legacyPayload = {
        version: 1,
        pages: [
          {
            id: 'p1',
            projectRoot: projectA,
            slug: 'critical-fact',
            title: 'Critical Fact',
            content: 'Important legacy fact.',
            pageType: 'entity',
            summary: 'Legacy fact summary',
            sources: [],
            tags: [],
            status: 'active',
            createdAt: 1,
            updatedAt: 2,
          },
        ],
      };
      const rawJson = `${JSON.stringify(legacyPayload, null, 2)}\n`;
      await fs.writeFile(partnerKbPath, rawJson, 'utf8');

      const registry = new WikiRegistryStore({ filePath: registryFile, kodaxHome, wikisBaseDir });
      const migrated = await migratePartnerKbJson({
        partnerKbPath,
        wikisBaseDir,
        registry,
        kodaxHome,
      });
      assert.equal(migrated.status, 'migrated');
      const target = migrated.migratedProjects[0]!;

      // Rollback: unregister & delete exported wiki directory.
      await registry.unregisterWiki(target.wikiId);
      await fs.rm(target.rootDir, { recursive: true, force: true });

      assert.equal((await registry.listWikis()).length, 0);
      assert.deepEqual(await registry.listProjectMounts(projectA), []);
      assert.equal(await fs.readFile(partnerKbPath, 'utf8'), rawJson);
    },
  );
});
