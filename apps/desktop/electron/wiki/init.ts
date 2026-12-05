import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  WIKI_INTERNAL_DIR,
  WIKI_MANIFEST_REL,
  WIKI_POLICY_REL,
  atomicWriteFile,
  checkReservedAgentHomePaths,
  pathExists,
  walkFiles,
} from './fs-utils.js';
import {
  buildInitialIndexMarkdown,
  buildInitialLogMarkdown,
  getWikiTemplateSchema,
} from './templates.js';
import type { InitWikiOptions, InitWikiResult, WikiManifest, WikiPolicy } from './types.js';

async function ensureFileWithoutOverwrite(
  rootDir: string,
  relPath: string,
  content: string,
  createdFiles: string[],
  existingFiles: string[],
): Promise<void> {
  const absPath = path.join(rootDir, relPath);
  if (await pathExists(absPath)) {
    existingFiles.push(relPath);
    return;
  }
  await atomicWriteFile(absPath, content);
  createdFiles.push(relPath);
}

async function readExistingPolicy(policyPath: string): Promise<WikiPolicy> {
  const raw = await fs.readFile(policyPath, 'utf8');
  return JSON.parse(raw) as WikiPolicy;
}

export async function initWiki(
  rootDir: string,
  options: InitWikiOptions,
): Promise<InitWikiResult> {
  const resolvedRoot = path.resolve(rootDir);
  const now = new Date().toISOString();

  await fs.mkdir(path.join(resolvedRoot, 'raw'), { recursive: true });
  await fs.mkdir(path.join(resolvedRoot, 'wiki'), { recursive: true });
  await fs.mkdir(path.join(resolvedRoot, WIKI_INTERNAL_DIR), { recursive: true });

  const createdFiles: string[] = [];
  const existingFiles: string[] = [];

  await ensureFileWithoutOverwrite(
    resolvedRoot,
    'index.md',
    buildInitialIndexMarkdown(options.name, options.description),
    createdFiles,
    existingFiles,
  );
  await ensureFileWithoutOverwrite(
    resolvedRoot,
    'log.md',
    buildInitialLogMarkdown(options.name, now),
    createdFiles,
    existingFiles,
  );
  await ensureFileWithoutOverwrite(
    resolvedRoot,
    'schema.md',
    getWikiTemplateSchema(options.template),
    createdFiles,
    existingFiles,
  );

  const policyPath = path.join(resolvedRoot, WIKI_POLICY_REL);
  let policy: WikiPolicy;
  if (await pathExists(policyPath)) {
    existingFiles.push(WIKI_POLICY_REL);
    policy = await readExistingPolicy(policyPath);
  } else {
    policy = {
      version: 1,
      name: options.name.trim(),
      description: options.description.trim(),
      template: options.template,
      createdAt: now,
      updatedAt: now,
    };
    await atomicWriteFile(policyPath, `${JSON.stringify(policy, null, 2)}\n`);
    createdFiles.push(WIKI_POLICY_REL);
  }

  const initialManifest: WikiManifest = { version: 1, sources: [] };
  await ensureFileWithoutOverwrite(
    resolvedRoot,
    WIKI_MANIFEST_REL,
    `${JSON.stringify(initialManifest, null, 2)}\n`,
    createdFiles,
    existingFiles,
  );

  const existingWikiFiles = await walkFiles(resolvedRoot);
  const reservedNameWarnings = await checkReservedAgentHomePaths(
    resolvedRoot,
    existingWikiFiles,
    options.kodaxHome,
  );

  return {
    rootDir: resolvedRoot,
    policy,
    createdFiles,
    existingFiles,
    reservedNameWarnings,
  };
}
