import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import {
  WIKI_TEMPLATE_IDS,
  WIKI_TEMPLATE_SCHEMAS,
  getWikiTemplateSchema,
  initWiki,
  type WikiTemplateId,
} from './index.js';

let scratch = '';

beforeEach(async () => {
  scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'kodax-wiki-init-'));
});

afterEach(async () => {
  assert.equal(path.dirname(scratch), os.tmpdir());
  await fs.rm(scratch, { recursive: true, force: true });
});

test('exports all 4 distinct schema.md templates as pure reusable data', () => {
  assert.deepEqual([...WIKI_TEMPLATE_IDS], ['general', 'project', 'research', 'dossier']);
  const contents = new Set<string>();
  for (const id of WIKI_TEMPLATE_IDS) {
    const schema = getWikiTemplateSchema(id);
    assert.equal(schema, WIKI_TEMPLATE_SCHEMAS[id].schemaMarkdown);
    assert.ok(schema.length > 100, `template ${id} schema should be non-trivial`);
    contents.add(schema);
  }
  assert.equal(contents.size, 4);
});

test('initWiki creates full directory layout and metadata for each template', async () => {
  const templates: WikiTemplateId[] = ['general', 'project', 'research', 'dossier'];
  for (const template of templates) {
    const rootDir = path.join(scratch, `wiki-${template}`);
    const result = await initWiki(rootDir, {
      template,
      name: `My ${template} wiki`,
      description: `Description for ${template}`,
    });

    assert.equal(result.rootDir, path.resolve(rootDir));
    assert.equal(result.policy.version, 1);
    assert.equal(result.policy.template, template);
    assert.equal(result.policy.name, `My ${template} wiki`);
    assert.equal(result.policy.description, `Description for ${template}`);
    assert.deepEqual(result.reservedNameWarnings, []);

    const expectedDirs = ['raw', 'wiki', '.wiki'];
    for (const dir of expectedDirs) {
      const stat = await fs.stat(path.join(rootDir, dir));
      assert.equal(stat.isDirectory(), true, `${dir} should exist`);
    }

    const schemaContent = await fs.readFile(path.join(rootDir, 'schema.md'), 'utf8');
    assert.equal(schemaContent, getWikiTemplateSchema(template));

    const indexContent = await fs.readFile(path.join(rootDir, 'index.md'), 'utf8');
    assert.match(indexContent, new RegExp(`My ${template} wiki`));

    const logContent = await fs.readFile(path.join(rootDir, 'log.md'), 'utf8');
    assert.match(logContent, /# /);

    const policyJson = JSON.parse(
      await fs.readFile(path.join(rootDir, '.wiki', 'policy.json'), 'utf8'),
    );
    assert.equal(policyJson.template, template);
    assert.equal(policyJson.name, `My ${template} wiki`);

    const manifestJson = JSON.parse(
      await fs.readFile(path.join(rootDir, '.wiki', 'manifest.json'), 'utf8'),
    );
    assert.deepEqual(manifestJson, { version: 1, sources: [] });
  }
});

test('initWiki never overwrites existing files when onboarding an existing Obsidian vault', async () => {
  const vaultDir = path.join(scratch, 'obsidian-vault');
  await fs.mkdir(path.join(vaultDir, 'wiki'), { recursive: true });
  await fs.mkdir(path.join(vaultDir, '.obsidian'), { recursive: true });
  await fs.writeFile(path.join(vaultDir, 'index.md'), '# My Existing Index\n\n- [[中文笔记]]\n');
  await fs.writeFile(path.join(vaultDir, 'schema.md'), '# Custom User Schema\n');
  await fs.writeFile(path.join(vaultDir, 'wiki', '中文笔记.md'), '# 中文笔记\n\n内容保留。\n');
  await fs.writeFile(path.join(vaultDir, '.obsidian', 'app.json'), '{"livePreview":true}\n');

  const result = await initWiki(vaultDir, {
    template: 'general',
    name: 'Imported Vault',
    description: 'Existing Obsidian notes',
  });

  assert.equal(
    await fs.readFile(path.join(vaultDir, 'index.md'), 'utf8'),
    '# My Existing Index\n\n- [[中文笔记]]\n',
  );
  assert.equal(
    await fs.readFile(path.join(vaultDir, 'schema.md'), 'utf8'),
    '# Custom User Schema\n',
  );
  assert.equal(
    await fs.readFile(path.join(vaultDir, 'wiki', '中文笔记.md'), 'utf8'),
    '# 中文笔记\n\n内容保留。\n',
  );
  assert.equal(
    await fs.readFile(path.join(vaultDir, '.obsidian', 'app.json'), 'utf8'),
    '{"livePreview":true}\n',
  );

  assert.ok(result.existingFiles.includes('index.md'));
  assert.ok(result.existingFiles.includes('schema.md'));
  assert.ok(result.createdFiles.includes('log.md'));
  assert.ok(result.createdFiles.includes('.wiki/policy.json'));
  assert.ok(result.createdFiles.includes('.wiki/manifest.json'));
});

test('initWiki emits ADR-091 reserved-name warnings when inside kodaxHome, not outside', async () => {
  const kodaxHome = path.join(scratch, 'kodax-home');
  const insideWiki = path.join(kodaxHome, 'wikis', 'my-wiki');
  await fs.mkdir(path.join(insideWiki, 'raw'), { recursive: true });
  await fs.mkdir(path.join(insideWiki, 'wiki', 'runtime'), { recursive: true });
  await fs.writeFile(path.join(insideWiki, 'raw', 'config.json'), '{"a":1}\n');
  await fs.writeFile(path.join(insideWiki, 'raw', '.env'), 'SECRET=1\n');
  await fs.writeFile(path.join(insideWiki, 'wiki', 'runtime', 'notes.md'), '# Runtime\n');

  const insideResult = await initWiki(insideWiki, {
    template: 'project',
    name: 'Inside Home',
    description: 'Stored under KODAX_HOME',
    kodaxHome,
  });

  const warnedPaths = insideResult.reservedNameWarnings.map((w) => w.relPath).sort();
  assert.deepEqual(warnedPaths, ['raw/.env', 'raw/config.json']);

  const outsideWiki = path.join(scratch, 'external-wiki');
  await fs.mkdir(path.join(outsideWiki, 'raw'), { recursive: true });
  await fs.writeFile(path.join(outsideWiki, 'raw', 'config.json'), '{"a":1}\n');

  const outsideResult = await initWiki(outsideWiki, {
    template: 'project',
    name: 'Outside Home',
    description: 'External folder',
    kodaxHome,
  });

  assert.deepEqual(outsideResult.reservedNameWarnings, []);
});
