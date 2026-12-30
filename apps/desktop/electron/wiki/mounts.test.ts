import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import {
  MAX_READ_ONLY_ROOTS,
  MAX_WRITABLE_ROOTS,
  initWiki,
  prepareWikiSessionMounts,
  readWikiPolicy,
  writeWikiPolicy,
  type WikiMountSpec,
} from './index.js';

let scratch = '';

beforeEach(async () => {
  scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'kodax-wiki-mounts-'));
});

afterEach(async () => {
  assert.equal(path.dirname(scratch), os.tmpdir());
  await fs.rm(scratch, { recursive: true, force: true });
});

async function makeWiki(
  relDir: string,
  opts: { name: string; description: string; allowedProviders?: string[] },
): Promise<string> {
  const dir = path.join(scratch, relDir);
  await initWiki(dir, {
    template: 'project',
    name: opts.name,
    description: opts.description,
  });
  if (opts.allowedProviders) {
    const policy = await readWikiPolicy(dir);
    assert.ok(policy);
    await writeWikiPolicy(dir, { ...policy, allowedProviders: opts.allowedProviders });
  }
  return dir;
}

test('filters mounts by allowedProviders, splits rw/ro, supports protectRawInMaintenance, and renders concise promptSection without page bodies', async () => {
  const rwWiki = await makeWiki('rw-wiki', {
    name: 'Engineering Wiki',
    description: 'Core architecture\nand design decisions',
  });
  const roWiki = await makeWiki('ro-wiki', {
    name: 'Compliance Dossier',
    description: 'Read-only audit dossier',
    allowedProviders: ['anthropic', 'local-vllm'],
  });
  const blockedWiki = await makeWiki('blocked-wiki', {
    name: 'Secret Lab',
    description: 'Local only wiki',
    allowedProviders: ['ollama'],
  });

  // Put distinctive body text in a page; promptSection must NEVER leak it
  await fs.writeFile(
    path.join(rwWiki, 'wiki', 'secret-body.md'),
    '# Secret\nUNIQUE_PAGE_BODY_SHOULD_NEVER_APPEAR_IN_PROMPT\n',
  );

  const mounts: WikiMountSpec[] = [
    { wikiId: 'w-rw', rootDir: rwWiki, readOnly: false },
    { wikiId: 'w-ro', rootDir: roWiki, readOnly: true },
    { wikiId: 'w-blocked', rootDir: blockedWiki, readOnly: false },
  ];

  const prepared = await prepareWikiSessionMounts(mounts, {
    activeProvider: 'Anthropic',
    workspaceRoot: path.join(scratch, 'project-repo'),
    protectRawInMaintenance: true,
  });

  assert.deepEqual(prepared.writableRoots, [path.resolve(rwWiki)]);
  assert.deepEqual(prepared.readOnlyRoots, [
    path.resolve(roWiki),
    path.resolve(rwWiki, 'raw'),
  ]);
  assert.deepEqual(
    prepared.activeMounts.map((m) => [m.wikiId, m.readOnly]),
    [
      ['w-rw', false],
      ['w-ro', true],
    ],
  );
  assert.equal(prepared.skipped.length, 1);
  assert.equal(prepared.skipped[0]?.wikiId, 'w-blocked');
  assert.equal(prepared.skipped[0]?.reason, 'provider_not_allowed');

  assert.match(prepared.promptSection, /Engineering Wiki/);
  assert.match(prepared.promptSection, /Compliance Dossier/);
  assert.doesNotMatch(prepared.promptSection, /Secret Lab/);
  assert.match(prepared.promptSection, /index\.md/);
  assert.match(prepared.promptSection, /schema\.md/);
  assert.match(prepared.promptSection, /\.wiki[\\/]extracted/);
  assert.match(prepared.promptSection, /writable/i);
  assert.match(prepared.promptSection, /read-only/i);
  assert.match(prepared.promptSection, /external original source/i);
  assert.doesNotMatch(prepared.promptSection, /UNIQUE_PAGE_BODY_SHOULD_NEVER_APPEAR_IN_PROMPT/);
});

test('degrades writable wikis past the 16-root cap to read-only with warning', async () => {
  assert.equal(MAX_WRITABLE_ROOTS, 16);
  assert.equal(MAX_READ_ONLY_ROOTS, 16);

  const mounts: WikiMountSpec[] = [];
  for (let i = 1; i <= 18; i += 1) {
    const dir = await makeWiki(`bulk/w-${i}`, {
      name: `Wiki ${i}`,
      description: `Bulk wiki ${i}`,
    });
    mounts.push({ wikiId: `w-${i}`, rootDir: dir, readOnly: false });
  }

  const prepared = await prepareWikiSessionMounts(mounts, {
    activeProvider: 'openai',
  });

  assert.equal(prepared.writableRoots.length, 16);
  assert.equal(prepared.readOnlyRoots.length, 2);
  assert.equal(prepared.activeMounts.length, 18);

  const degraded = prepared.activeMounts.filter((m) => m.degradedToReadOnly);
  assert.deepEqual(
    degraded.map((m) => m.wikiId),
    ['w-17', 'w-18'],
  );
  const degradeWarnings = prepared.warnings.filter((w) => w.code === 'writable_limit_degraded');
  assert.equal(degradeWarnings.length, 2);
});

test('rejects Windows acl.rs conflicts: readOnlyRoot covering workspaceRoot or writableRoot nested inside readOnlyRoot', async () => {
  const parentDir = await makeWiki('parent-ro', {
    name: 'Parent RO',
    description: 'Covers child workspace and child wiki',
  });
  const workspaceInsideParent = path.join(parentDir, 'workspace-child');
  await fs.mkdir(workspaceInsideParent, { recursive: true });

  const separateRo = await makeWiki('separate-ro', {
    name: 'Separate RO',
    description: 'Read-only root containing a nested writable wiki',
  });
  const nestedWritable = await makeWiki('separate-ro/nested-rw', {
    name: 'Nested RW',
    description: 'Writable wiki nested inside read-only wiki',
  });

  const prepared = await prepareWikiSessionMounts(
    [
      { wikiId: 'covers-ws', rootDir: parentDir, readOnly: true },
      { wikiId: 'outer-ro', rootDir: separateRo, readOnly: true },
      { wikiId: 'inner-rw', rootDir: nestedWritable, readOnly: false },
    ],
    {
      activeProvider: 'anthropic',
      workspaceRoot: workspaceInsideParent,
    },
  );

  // covers-ws must be rejected because readOnlyRoot is ancestor of workspaceRoot
  assert.ok(
    prepared.skipped.some((s) => s.wikiId === 'covers-ws' && s.reason === 'workspace_conflict'),
  );
  // outer-ro stays active in readOnlyRoots
  assert.deepEqual(prepared.readOnlyRoots, [path.resolve(separateRo)]);
  // inner-rw must be rejected because writableRoot is nested inside readOnlyRoot
  assert.deepEqual(prepared.writableRoots, []);
  assert.ok(
    prepared.skipped.some((s) => s.wikiId === 'inner-rw' && s.reason === 'mount_overlap_conflict'),
  );
  assert.ok(prepared.warnings.some((w) => w.code === 'workspace_conflict'));
  assert.ok(prepared.warnings.some((w) => w.code === 'mount_overlap_conflict'));
});
