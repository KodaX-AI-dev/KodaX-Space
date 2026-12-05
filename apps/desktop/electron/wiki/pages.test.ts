import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { initWiki } from './init.js';
import {
  listWikiPages,
  readWikiLog,
  readWikiPage,
  resolveWikiLink,
} from './index.js';

async function withTempDir(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kodax-wiki-pages-'));
  try {
    await run(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test('listWikiPages lists standard wiki and Obsidian vault pages while excluding .wiki/ and raw/', async () => {
  await withTempDir(async (root) => {
    const wikiDir = path.join(root, 'obsidian-vault');
    await initWiki(wikiDir, {
      template: 'research',
      name: 'Research Vault',
      description: 'Notes and papers',
    });

    await fs.writeFile(path.join(wikiDir, 'open_questions.md'), '# Open Questions\n\n- [[TBD]]\n');
    await fs.mkdir(path.join(wikiDir, 'wiki', 'concepts'), { recursive: true });
    await fs.writeFile(
      path.join(wikiDir, 'wiki', '架构设计.md'),
      '---\ntitle: 系统架构设计\n---\n\n# Ignored H1\n',
    );
    await fs.writeFile(
      path.join(wikiDir, 'wiki', 'concepts', 'LLM Wiki.md'),
      '# LLM Wiki Pattern\n\nBody text.\n',
    );
    await fs.writeFile(path.join(wikiDir, 'wiki', 'plain-note.md'), 'No heading here.\n');
    await fs.mkdir(path.join(wikiDir, 'Projects'), { recursive: true });
    await fs.writeFile(path.join(wikiDir, 'Projects', 'Alpha Plan.md'), '# Alpha Plan\n');
    await fs.writeFile(path.join(wikiDir, 'raw', 'source-note.md'), '# Raw Should Be Excluded\n');
    await fs.mkdir(path.join(wikiDir, '.obsidian'), { recursive: true });
    await fs.writeFile(path.join(wikiDir, '.obsidian', 'workspace.md'), '# Ignored\n');
    await fs.writeFile(path.join(wikiDir, '.wiki', 'internal.md'), '# Ignored\n');
    await fs.writeFile(path.join(wikiDir, 'wiki', 'diagram.png'), Buffer.from([1, 2, 3]));

    const pages = await listWikiPages(wikiDir);
    const relPaths = pages.map((page) => page.relPath);

    assert.equal(relPaths.includes('index.md'), true);
    assert.equal(relPaths.includes('schema.md'), true);
    assert.equal(relPaths.includes('open_questions.md'), true);
    assert.equal(relPaths.includes('wiki/架构设计.md'), true);
    assert.equal(relPaths.includes('wiki/concepts/LLM Wiki.md'), true);
    assert.equal(relPaths.includes('wiki/plain-note.md'), true);
    assert.equal(relPaths.includes('Projects/Alpha Plan.md'), true);

    assert.equal(relPaths.includes('raw/source-note.md'), false);
    assert.equal(relPaths.includes('.wiki/internal.md'), false);
    assert.equal(relPaths.includes('.obsidian/workspace.md'), false);
    assert.equal(relPaths.includes('log.md'), false);
    assert.equal(relPaths.includes('wiki/diagram.png'), false);

    // Priority root docs come first
    assert.deepEqual(relPaths.slice(0, 3), ['index.md', 'schema.md', 'open_questions.md']);

    const byPath = new Map(pages.map((page) => [page.relPath, page]));
    assert.equal(byPath.get('wiki/架构设计.md')?.title, '系统架构设计');
    assert.equal(byPath.get('wiki/架构设计.md')?.group, 'wiki');
    assert.equal(byPath.get('wiki/concepts/LLM Wiki.md')?.title, 'LLM Wiki Pattern');
    assert.equal(byPath.get('wiki/concepts/LLM Wiki.md')?.group, 'wiki/concepts');
    assert.equal(byPath.get('wiki/plain-note.md')?.title, 'plain-note');
    assert.equal(byPath.get('Projects/Alpha Plan.md')?.group, 'Projects');
    assert.equal(byPath.get('index.md')?.group, 'root');
    assert.ok((byPath.get('wiki/架构设计.md')?.sizeBytes ?? 0) > 0);
    assert.match(byPath.get('wiki/架构设计.md')?.updatedAt ?? '', /^\d{4}-\d{2}-\d{2}T/);
  });
});

test('readWikiPage reads valid pages and rejects traversal, .wiki internals, symlinks, and oversized files', async () => {
  await withTempDir(async (root) => {
    const wikiDir = path.join(root, 'my-wiki');
    const outsideDir = path.join(root, 'outside');
    await initWiki(wikiDir, {
      template: 'general',
      name: 'General Wiki',
      description: '',
    });
    await fs.mkdir(outsideDir, { recursive: true });
    await fs.writeFile(path.join(outsideDir, 'secret.md'), '# Secret Outside\n');

    await fs.writeFile(
      path.join(wikiDir, 'wiki', '中文 页面.md'),
      '# 中文标题\n\n指向 [[index]]。\n',
    );

    const page = await readWikiPage(wikiDir, 'wiki/中文 页面.md');
    assert.equal(page.relPath, 'wiki/中文 页面.md');
    assert.equal(page.title, '中文标题');
    assert.match(page.content, /指向 \[\[index\]\]/);
    assert.ok(page.sizeBytes > 0);

    // Path traversal & absolute path rejections
    for (const badPath of [
      '../outside/secret.md',
      'wiki/../../outside/secret.md',
      'wiki/../index.md',
      '/etc/passwd',
      'C:\\Windows\\win.ini',
      '\\\\server\\share\\a.md',
      '.wiki/policy.json',
      '.wiki/manifest.json',
      'wiki/bad\x00.md',
      '',
    ]) {
      await assert.rejects(
        () => readWikiPage(wikiDir, badPath),
        /invalid|escape|forbidden|internal|path/i,
        `expected rejection for "${badPath}"`,
      );
    }

    // Oversized file rejection
    await fs.writeFile(path.join(wikiDir, 'wiki', 'big.md'), 'x'.repeat(2048));
    await assert.rejects(
      () => readWikiPage(wikiDir, 'wiki/big.md', { maxBytes: 1024 }),
      /too large|size|limit/i,
    );

    // Symlink / junction escape outside rootDir (junction works without admin on Windows)
    const linkDir = path.join(wikiDir, 'wiki', 'escaped-dir');
    await fs.symlink(outsideDir, linkDir, process.platform === 'win32' ? 'junction' : 'dir');
    await assert.rejects(
      () => readWikiPage(wikiDir, 'wiki/escaped-dir/secret.md'),
      /escape|outside|symlink/i,
    );

    // Symlink / junction pointing into .wiki internals
    const internalLinkDir = path.join(wikiDir, 'wiki', 'sneak-internal');
    await fs.symlink(
      path.join(wikiDir, '.wiki'),
      internalLinkDir,
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    await assert.rejects(
      () => readWikiPage(wikiDir, 'wiki/sneak-internal/policy.json'),
      /internal|\.wiki|forbidden/i,
    );
  });
});

test('readWikiLog returns empty when missing and supports bounded limit and maxBytes reads', async () => {
  await withTempDir(async (root) => {
    const emptyWiki = path.join(root, 'empty-wiki');
    await fs.mkdir(emptyWiki, { recursive: true });

    const missing = await readWikiLog(emptyWiki);
    assert.deepEqual(missing, {
      exists: false,
      content: '',
      totalBytes: 0,
      truncated: false,
      entryCount: 0,
    });

    const entries = [
      '# Wiki Log',
      '',
      '## [2026-12-01 10:00:00] ingest | First source',
      '- Changes: +10 / -0',
      '',
      '## [2026-12-02 10:00:00] save | Second note',
      '- Changes: +5 / -1',
      '',
      '## [2026-12-03 10:00:00] lint | Fixed links',
      '- Changes: +2 / -2',
      '',
    ].join('\n');
    await fs.writeFile(path.join(emptyWiki, 'log.md'), entries, 'utf8');

    const full = await readWikiLog(emptyWiki);
    assert.equal(full.exists, true);
    assert.equal(full.truncated, false);
    assert.equal(full.entryCount, 3);
    assert.equal(full.content, entries);

    const limited = await readWikiLog(emptyWiki, { limit: 2 });
    assert.equal(limited.exists, true);
    assert.equal(limited.truncated, true);
    assert.equal(limited.entryCount, 3);
    assert.match(limited.content, /# Wiki Log/);
    assert.doesNotMatch(limited.content, /First source/);
    assert.match(limited.content, /Second note/);
    assert.match(limited.content, /Fixed links/);

    const byteCapped = await readWikiLog(emptyWiki, { maxBytes: 120 });
    assert.equal(byteCapped.exists, true);
    assert.equal(byteCapped.truncated, true);
    assert.ok(Buffer.byteLength(byteCapped.content, 'utf8') <= 120);
    assert.match(byteCapped.content, /Fixed links/);
  });
});

test('resolveWikiLink resolves aliases, headings, Chinese/spaced names, relative paths, and candidate order', async () => {
  await withTempDir(async (root) => {
    const wikiA = path.join(root, 'wiki-a');
    const wikiB = path.join(root, 'wiki-b');
    await initWiki(wikiA, { template: 'project', name: 'Wiki A', description: '' });
    await initWiki(wikiB, { template: 'research', name: 'Wiki B', description: '' });

    await fs.mkdir(path.join(wikiA, 'wiki', 'concepts'), { recursive: true });
    await fs.writeFile(
      path.join(wikiA, 'wiki', 'concepts', 'LLM Wiki.md'),
      '---\naliases: [Knowledge Base Pattern, 知识库模式]\n---\n\n# LLM Wiki\n\n## Caching\n',
    );
    await fs.writeFile(path.join(wikiA, 'wiki', '架构设计.md'), '# 架构设计\n');
    await fs.writeFile(path.join(wikiA, 'wiki', 'Shared.md'), '# Shared in A\n');

    await fs.writeFile(path.join(wikiB, 'wiki', 'Shared.md'), '# Shared in B\n');
    await fs.writeFile(path.join(wikiB, 'wiki', 'Only In B.md'), '# Only In B\n');

    const candidates = [
      { wikiId: 'wiki-a', rootDir: wikiA },
      { wikiId: 'wiki-b', rootDir: wikiB },
    ];

    // Bare stem, case-insensitive, Chinese, spaced
    assert.deepEqual(await resolveWikiLink(candidates, 'llm wiki'), {
      resolved: true,
      wikiId: 'wiki-a',
      relPath: 'wiki/concepts/LLM Wiki.md',
    });
    assert.deepEqual(await resolveWikiLink(candidates, '架构设计'), {
      resolved: true,
      wikiId: 'wiki-a',
      relPath: 'wiki/架构设计.md',
    });

    // Alias + heading syntax
    assert.deepEqual(await resolveWikiLink(candidates, 'LLM Wiki#Caching|Cache Section'), {
      resolved: true,
      wikiId: 'wiki-a',
      relPath: 'wiki/concepts/LLM Wiki.md',
      heading: 'Caching',
    });
    assert.deepEqual(await resolveWikiLink(candidates, '[[知识库模式|模式]]'), {
      resolved: true,
      wikiId: 'wiki-a',
      relPath: 'wiki/concepts/LLM Wiki.md',
    });

    // Relative path inside wiki/
    assert.deepEqual(await resolveWikiLink(candidates, 'concepts/LLM Wiki'), {
      resolved: true,
      wikiId: 'wiki-a',
      relPath: 'wiki/concepts/LLM Wiki.md',
    });
    assert.deepEqual(await resolveWikiLink(candidates, 'wiki/架构设计.md'), {
      resolved: true,
      wikiId: 'wiki-a',
      relPath: 'wiki/架构设计.md',
    });

    // Candidate priority order
    assert.deepEqual(await resolveWikiLink(candidates, 'Shared'), {
      resolved: true,
      wikiId: 'wiki-a',
      relPath: 'wiki/Shared.md',
    });
    assert.deepEqual(await resolveWikiLink([...candidates].reverse(), 'Shared'), {
      resolved: true,
      wikiId: 'wiki-b',
      relPath: 'wiki/Shared.md',
    });

    // Fallback to second candidate
    assert.deepEqual(await resolveWikiLink(candidates, 'Only In B'), {
      resolved: true,
      wikiId: 'wiki-b',
      relPath: 'wiki/Only In B.md',
    });

    // Root doc resolution
    assert.deepEqual(await resolveWikiLink(candidates, 'index'), {
      resolved: true,
      wikiId: 'wiki-a',
      relPath: 'index.md',
    });

    // Unresolved redlink and unsafe paths
    assert.deepEqual(await resolveWikiLink(candidates, 'Does Not Exist|Missing'), {
      resolved: false,
      target: 'Does Not Exist',
    });
    assert.deepEqual(await resolveWikiLink(candidates, '../secret'), {
      resolved: false,
      target: '../secret',
    });
    assert.deepEqual(await resolveWikiLink(candidates, '.wiki/policy.json'), {
      resolved: false,
      target: '.wiki/policy.json',
    });
  });
});

test('listWikiPages scans external Obsidian vault without wiki/ dir and skips dot-prefixed hidden dirs/files', async () => {
  await withTempDir(async (root) => {
    const vaultDir = path.join(root, 'obsidian-vault');
    await fs.mkdir(path.join(vaultDir, 'Notes'), { recursive: true });
    await fs.mkdir(path.join(vaultDir, '.hidden-dir'), { recursive: true });
    await fs.writeFile(path.join(vaultDir, 'RootNote.md'), '# Root Note\n');
    await fs.writeFile(path.join(vaultDir, 'Notes', 'alpha.md'), '# Alpha Note\n');
    await fs.writeFile(path.join(vaultDir, '.hidden-dir', 'secret.md'), '# Secret\n');
    await fs.writeFile(path.join(vaultDir, '.draft.md'), '# Draft\n');

    const pages = await listWikiPages(vaultDir);
    const relPaths = pages.map((page) => page.relPath);
    assert.deepEqual(relPaths, ['RootNote.md', 'Notes/alpha.md']);
  });
});
