import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import {
  _resetSpaceBuiltinSkillsForTests,
  isSpaceBuiltinSkillPath,
  registerSpaceBuiltinSkills,
} from '../skill/space-builtins.js';
import { refuseIfUnsafeContent, toSkillMeta } from '../skill/registry.js';
import { WIKI_TEMPLATE_IDS, WIKI_TEMPLATE_SCHEMAS, getWikiTemplateSchema } from './index.js';

const REPOSITORY_ROOT = path.resolve(import.meta.dirname, '..', '..', '..', '..');
const FIRST_PARTY_WIKI_ROOT = path.join(REPOSITORY_ROOT, 'resources', 'first-party-skills', 'wiki');
const BUILTIN_SKILLS_ROOT = path.join(REPOSITORY_ROOT, 'resources', 'builtin-skills');
const BUILTIN_WIKI_ROOT = path.join(BUILTIN_SKILLS_ROOT, 'wiki');

let scratch = '';

beforeEach(async () => {
  _resetSpaceBuiltinSkillsForTests();
  scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'kodax-wiki-skill-pack-'));
});

afterEach(async () => {
  _resetSpaceBuiltinSkillsForTests();
  if (scratch) {
    assert.equal(path.dirname(scratch), os.tmpdir());
    await fs.rm(scratch, { recursive: true, force: true });
  }
});

test('builtin wiki skill is discoverable via Space builtin root, safe, and bundles all 4 templates', async () => {
  const registered = await registerSpaceBuiltinSkills(BUILTIN_SKILLS_ROOT);
  assert.ok(registered.skillNames.includes('wiki'), 'builtin snapshot must include wiki skill');

  const sdk = await import('@kodax-ai/kodax/skills');
  const projectRoot = path.join(scratch, 'project');
  await fs.mkdir(projectRoot, { recursive: true });
  const registry = new sdk.SkillRegistry(projectRoot, { userPaths: [] });
  await registry.discover();

  const discovered = registry.get('wiki');
  assert.ok(discovered, 'SkillRegistry should discover builtin wiki skill');
  assert.equal(discovered.name, 'wiki');
  assert.equal(discovered.source, 'plugin');
  assert.equal(path.resolve(discovered.path), path.resolve(BUILTIN_WIKI_ROOT));
  assert.equal(isSpaceBuiltinSkillPath(discovered.path), true);
  assert.equal(toSkillMeta(discovered).source, 'builtin');
  assert.ok(discovered.description.length > 0 && discovered.description.length <= 512);

  const safetyRefusal = await refuseIfUnsafeContent(registry, 'wiki');
  assert.equal(safetyRefusal, null, `wiki skill should pass safety check: ${safetyRefusal}`);

  const full = await registry.loadFull('wiki');
  assert.equal(full.name, 'wiki');
  const templateNames = (full.templates ?? []).map((file) => file.name).sort();
  assert.deepEqual(templateNames, ['dossier.md', 'general.md', 'project.md', 'research.md']);

  // Verify core F154 §4.4 natural-language disciplines are present in SKILL.md
  assert.match(full.content, /index\.md/);
  assert.match(full.content, /\.wiki\/extracted\//);
  assert.match(full.content, /schema\.md/);
  assert.match(full.content, /config\.json/);
  assert.match(full.content, /auth\.json/);
  assert.match(full.content, /\.env/);
  assert.match(full.content, /Ingest/i);
  assert.match(full.content, /Organize/i);
});

test('user and project wiki skills override Space builtin wiki skill by precedence', async () => {
  const registered = await registerSpaceBuiltinSkills(BUILTIN_SKILLS_ROOT);
  assert.ok(registered.skillNames.includes('wiki'), 'builtin snapshot must include wiki skill');
  const sdk = await import('@kodax-ai/kodax/skills');

  const userSkillsRoot = path.join(scratch, 'user-skills');
  const userWikiDir = path.join(userSkillsRoot, 'wiki');
  await fs.mkdir(userWikiDir, { recursive: true });
  await fs.writeFile(
    path.join(userWikiDir, 'SKILL.md'),
    '---\nname: wiki\ndescription: User override wiki skill\n---\nUser custom wiki rules.\n',
    'utf8',
  );

  const projectRoot = path.join(scratch, 'project');
  await fs.mkdir(projectRoot, { recursive: true });

  const userOverrideRegistry = new sdk.SkillRegistry(projectRoot, {
    userPaths: [userSkillsRoot],
  });
  await userOverrideRegistry.discover();
  const userResolved = userOverrideRegistry.get('wiki');
  assert.ok(userResolved);
  assert.equal(userResolved.source, 'user');
  assert.equal(path.resolve(userResolved.path), path.resolve(userWikiDir));
  assert.equal(toSkillMeta(userResolved).source, 'user');

  const projectWikiDir = path.join(projectRoot, '.kodax', 'skills', 'wiki');
  await fs.mkdir(projectWikiDir, { recursive: true });
  await fs.writeFile(
    path.join(projectWikiDir, 'SKILL.md'),
    '---\nname: wiki\ndescription: Project override wiki skill\n---\nProject custom wiki rules.\n',
    'utf8',
  );

  const projectOverrideRegistry = new sdk.SkillRegistry(projectRoot, {
    userPaths: [userSkillsRoot],
  });
  await projectOverrideRegistry.discover();
  const projectResolved = projectOverrideRegistry.get('wiki');
  assert.ok(projectResolved);
  assert.equal(projectResolved.source, 'project');
  assert.equal(path.resolve(projectResolved.path), path.resolve(projectWikiDir));
  assert.equal(toSkillMeta(projectResolved).source, 'project');
});

test('first-party and vendored wiki skill templates match WIKI_TEMPLATE_SCHEMAS byte-for-byte with LF endings', async () => {
  for (const id of WIKI_TEMPLATE_IDS) {
    const expected = getWikiTemplateSchema(id);
    assert.equal(expected, WIKI_TEMPLATE_SCHEMAS[id].schemaMarkdown);

    const firstPartyPath = path.join(FIRST_PARTY_WIKI_ROOT, 'templates', `${id}.md`);
    const vendoredPath = path.join(BUILTIN_WIKI_ROOT, 'templates', `${id}.md`);

    const [firstPartyRaw, vendoredRaw] = await Promise.all([
      fs.readFile(firstPartyPath),
      fs.readFile(vendoredPath),
    ]);

    assert.equal(
      firstPartyRaw.includes(Buffer.from('\r\n')),
      false,
      `${firstPartyPath} must use LF line endings`,
    );
    assert.equal(
      vendoredRaw.includes(Buffer.from('\r\n')),
      false,
      `${vendoredPath} must use LF line endings`,
    );
    assert.equal(firstPartyRaw.toString('utf8'), expected);
    assert.equal(vendoredRaw.toString('utf8'), expected);
  }
});
