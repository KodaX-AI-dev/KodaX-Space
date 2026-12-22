import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import {
  INDEX_OVERSIZED_TOKEN_THRESHOLD,
  initWiki,
  lintWiki,
  registerRawSource,
} from './index.js';

let scratch = '';
let wikiDir = '';

beforeEach(async () => {
  scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'kodax-wiki-lint-'));
  wikiDir = path.join(scratch, 'my-wiki');
  await initWiki(wikiDir, {
    template: 'general',
    name: 'Lint Wiki',
    description: 'Deterministic lint tests',
  });
});

afterEach(async () => {
  assert.equal(path.dirname(scratch), os.tmpdir());
  await fs.rm(scratch, { recursive: true, force: true });
});

test('lintWiki produces zero false positives on Chinese filenames, spaced titles, and Obsidian vaults without YAML frontmatter', async () => {
  await fs.mkdir(path.join(wikiDir, '.obsidian'), { recursive: true });
  await fs.writeFile(path.join(wikiDir, '.obsidian', 'workspace.json'), '{}');

  await fs.writeFile(
    path.join(wikiDir, 'wiki', '架构设计.md'),
    [
      '# 架构设计',
      '',
      '无 YAML frontmatter 的中文页面，链接到 [[My Project Notes 2026#Summary|项目笔记]]。',
      '嵌入图不应被误判为断链：![[architecture.png]]。',
      '行内代码 `[[not-a-real-link]]` 也不应误报。',
      '```markdown',
      '[[code-block-example]]',
      '```',
      '',
    ].join('\n'),
  );
  await fs.writeFile(
    path.join(wikiDir, 'wiki', 'My Project Notes 2026.md'),
    '# My Project Notes 2026\n\nSee [[架构设计]] for details.\n',
  );
  await fs.writeFile(
    path.join(wikiDir, 'index.md'),
    [
      '# Lint Wiki',
      '',
      '- [[架构设计]] — 核心架构',
      '- [[My Project Notes 2026]] — Project notes',
      '',
    ].join('\n'),
  );
  await fs.writeFile(path.join(wikiDir, 'raw', '说明文档.md'), '# 原始说明\n');
  await registerRawSource(wikiDir, 'raw/说明文档.md', { origin: 'manual' });

  const report = await lintWiki(wikiDir);
  assert.equal(report.pageCount, 2);
  assert.deepEqual(report.issues, []);
});

test('lintWiki separates broken_link from frontier_redlink in open_questions.md and flags path_link', async () => {
  await fs.writeFile(
    path.join(wikiDir, 'wiki', 'alpha.md'),
    [
      '# Alpha',
      'Links to [[beta]], [[missing-target]], [[wiki/beta.md]], and [[sub/gamma]].',
      '',
    ].join('\n'),
  );
  await fs.writeFile(path.join(wikiDir, 'wiki', 'beta.md'), '# Beta\nBack to [[alpha]].\n');
  await fs.writeFile(
    path.join(wikiDir, 'wiki', 'open_questions.md'),
    '# Open Questions\n\n- Need info on [[Unresolved Frontier Topic]] (from [[alpha]]).\n',
  );
  await fs.writeFile(
    path.join(wikiDir, 'index.md'),
    '# Lint Wiki\n- [[alpha]]\n- [[beta]]\n- [[open_questions]]\n',
  );

  const report = await lintWiki(wikiDir);

  const broken = report.issues.filter((i) => i.code === 'broken_link');
  assert.equal(broken.length, 1);
  assert.equal(broken[0]?.relPath, 'wiki/alpha.md');
  assert.equal(broken[0]?.target, 'missing-target');

  const frontier = report.issues.filter((i) => i.code === 'frontier_redlink');
  assert.equal(frontier.length, 1);
  assert.equal(frontier[0]?.relPath, 'wiki/open_questions.md');
  assert.equal(frontier[0]?.target, 'Unresolved Frontier Topic');
  assert.equal(frontier[0]?.severity, 'info');

  const pathLinks = report.issues.filter((i) => i.code === 'path_link');
  assert.deepEqual(
    pathLinks.map((i) => i.target).sort(),
    ['sub/gamma', 'wiki/beta.md'],
  );
});

test('lintWiki detects orphan_page, bidirectional index_drift, and index_oversized', async () => {
  await fs.writeFile(path.join(wikiDir, 'wiki', 'hub.md'), '# Hub\nLinks to [[linked]].\n');
  await fs.writeFile(path.join(wikiDir, 'wiki', 'linked.md'), '# Linked\nLinks to [[hub]].\n');
  await fs.writeFile(path.join(wikiDir, 'wiki', 'lonely.md'), '# Lonely\nNo inbound links.\n');
  await fs.writeFile(path.join(wikiDir, 'wiki', 'unlisted.md'), '# Unlisted\nSee [[hub]].\n');

  const filler = 'word '.repeat(7000); // > 8k tokens (~35k chars / 4 ≈ 8750 tokens)
  await fs.writeFile(
    path.join(wikiDir, 'index.md'),
    `# Index\n- [[hub]]\n- [[linked]]\n- [[lonely]]\n- [[ghost-page]]\n\n${filler}\n`,
  );

  const report = await lintWiki(wikiDir);
  assert.ok(report.indexEstimatedTokens > INDEX_OVERSIZED_TOKEN_THRESHOLD);

  const orphans = report.issues.filter((i) => i.code === 'orphan_page').map((i) => i.relPath);
  assert.ok(orphans.includes('wiki/lonely.md'));
  assert.ok(orphans.includes('wiki/unlisted.md'));
  assert.equal(orphans.includes('wiki/hub.md'), false);
  assert.equal(orphans.includes('wiki/linked.md'), false);

  const notIndexed = report.issues.filter(
    (i) => i.code === 'index_drift' && i.detail === 'not_indexed',
  );
  assert.deepEqual(
    notIndexed.map((i) => i.relPath),
    ['wiki/unlisted.md'],
  );

  const indexedMissing = report.issues.filter(
    (i) => i.code === 'index_drift' && i.detail === 'indexed_missing',
  );
  assert.deepEqual(
    indexedMissing.map((i) => i.target),
    ['ghost-page'],
  );

  const oversized = report.issues.filter((i) => i.code === 'index_oversized');
  assert.equal(oversized.length, 1);
});

test('lintWiki checks raw_integrity (modified, missing, untracked, missing extracted) and ADR-091 reserved_name', async () => {
  const kodaxHome = path.join(scratch, 'kodax-home');
  const homeWiki = path.join(kodaxHome, 'wikis', 'w1');
  await initWiki(homeWiki, {
    template: 'dossier',
    name: 'Dossier',
    description: 'Integrity and ADR-091 tests',
    kodaxHome,
  });

  await fs.writeFile(path.join(homeWiki, 'raw', 'tampered.txt'), 'v1\n');
  await fs.writeFile(path.join(homeWiki, 'raw', 'gone.txt'), 'gone\n');
  await fs.mkdir(path.join(homeWiki, '.wiki', 'extracted'), { recursive: true });
  await fs.writeFile(path.join(homeWiki, '.wiki', 'extracted', 'gone.md'), 'extracted\n');

  await registerRawSource(homeWiki, 'raw/tampered.txt', { origin: 'manual' });
  await registerRawSource(homeWiki, 'raw/gone.txt', {
    origin: 'manual',
    extractedPaths: ['.wiki/extracted/gone.md'],
  });

  // Mutate disk state
  await fs.writeFile(path.join(homeWiki, 'raw', 'tampered.txt'), 'v2 tampered\n');
  await fs.unlink(path.join(homeWiki, 'raw', 'gone.txt'));
  await fs.unlink(path.join(homeWiki, '.wiki', 'extracted', 'gone.md'));
  await fs.writeFile(path.join(homeWiki, 'raw', 'untracked.txt'), 'extra\n');
  await fs.writeFile(path.join(homeWiki, 'raw', 'auth.json'), '{}');
  await registerRawSource(homeWiki, 'raw/auth.json', { origin: 'manual' });

  const report = await lintWiki(homeWiki, { kodaxHome });
  const rawDetails = report.issues
    .filter((i) => i.code === 'raw_integrity')
    .map((i) => `${i.detail}:${i.relPath}`)
    .sort();
  assert.deepEqual(rawDetails, [
    'extracted_missing:.wiki/extracted/gone.md',
    'raw_missing:raw/gone.txt',
    'raw_modified:raw/tampered.txt',
    'raw_untracked:raw/untracked.txt',
  ]);

  const reserved = report.issues.filter((i) => i.code === 'reserved_name');
  assert.deepEqual(
    reserved.map((i) => i.relPath),
    ['raw/auth.json'],
  );
});

test('lintWiki scans external Obsidian vault markdown pages outside wiki/ and skips hidden entries', async () => {
  const vaultDir = path.join(scratch, 'obsidian-vault');
  await fs.mkdir(path.join(vaultDir, 'Notes'), { recursive: true });
  await fs.mkdir(path.join(vaultDir, '.obsidian'), { recursive: true });
  await fs.mkdir(path.join(vaultDir, '.hidden-folder'), { recursive: true });
  await fs.mkdir(path.join(vaultDir, 'node_modules', 'pkg'), { recursive: true });

  await fs.writeFile(path.join(vaultDir, '.obsidian', 'ignored.md'), '# Ignored [[Broken]]\n');
  await fs.writeFile(path.join(vaultDir, '.hidden-folder', 'secret.md'), '# Hidden [[Broken]]\n');
  await fs.writeFile(path.join(vaultDir, '.draft.md'), '# Hidden File [[Broken]]\n');
  await fs.writeFile(path.join(vaultDir, 'node_modules', 'pkg', 'README.md'), '# Pkg [[Broken]]\n');

  await fs.writeFile(
    path.join(vaultDir, 'RootNote.md'),
    '# Root Note\n\nLinks to [[alpha]] and [[MissingTarget]] and [[Notes/alpha.md]].\n',
  );
  await fs.writeFile(
    path.join(vaultDir, 'Notes', 'alpha.md'),
    '---\naliases: [Alpha Note]\n---\n\n# Alpha\n\nBack to [[RootNote]].\n',
  );
  await fs.writeFile(
    path.join(vaultDir, 'Notes', 'orphan.md'),
    '# Orphan\n\nNobody links here.\n',
  );
  await fs.writeFile(
    path.join(vaultDir, 'index.md'),
    '# Vault Index\n\n- [[RootNote]]\n- [[alpha]]\n',
  );

  const report = await lintWiki(vaultDir);
  assert.equal(report.pageCount, 3);

  const broken = report.issues.filter((i) => i.code === 'broken_link');
  assert.equal(broken.length, 1);
  assert.equal(broken[0]?.relPath, 'RootNote.md');
  assert.equal(broken[0]?.target, 'MissingTarget');

  const pathLinks = report.issues.filter((i) => i.code === 'path_link');
  assert.equal(pathLinks.length, 1);
  assert.equal(pathLinks[0]?.relPath, 'RootNote.md');
  assert.equal(pathLinks[0]?.target, 'Notes/alpha.md');

  const orphans = report.issues.filter((i) => i.code === 'orphan_page').map((i) => i.relPath);
  assert.deepEqual(orphans, ['Notes/orphan.md']);

  const notIndexed = report.issues
    .filter((i) => i.code === 'index_drift' && i.detail === 'not_indexed')
    .map((i) => i.relPath);
  assert.deepEqual(notIndexed, ['Notes/orphan.md']);
});
