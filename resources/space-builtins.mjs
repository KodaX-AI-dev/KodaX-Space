// Loaded inside the shared Host through its trusted Extension API.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const IS_WIN = process.platform === 'win32';

const GUARDED_FILE_TOOLS = new Set([
  'read',
  'glob',
  'grep',
  'code_search',
  'write',
  'edit',
  'multi_edit',
  'delete',
]);

const DIRECTORY_SEARCH_TOOLS = new Set(['glob', 'grep', 'code_search']);

const CONTROL_FILE_BLOCK_MESSAGE =
  '[Tool Error] Access to KodaX Space wiki registry metadata is not allowed in chat sessions.';

const UNMOUNTED_WIKI_BLOCK_MESSAGE =
  '[Tool Error] Access to unmounted knowledge base is denied for this session. ' +
  'Only knowledge bases explicitly mounted to the current project (and permitted by the active provider) may be accessed. ' +
  'Inform the user that the requested knowledge base is unavailable in this session. Suggest checking project mounts and model provider settings.';

function normalizeKey(absPath) {
  const resolved = path.resolve(absPath);
  const trimmed =
    resolved.length > path.parse(resolved).root.length ? resolved.replace(/[\\/]+$/, '') : resolved;
  return IS_WIN ? trimmed.toLowerCase() : trimmed;
}

function isSameOrInside(candidate, root) {
  if (candidate === root) return true;
  const rel = path.relative(root, candidate);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function isStrictAncestor(ancestor, descendant) {
  if (ancestor === descendant) return false;
  return isSameOrInside(descendant, ancestor);
}

function resolveRealPathOrNearest(absPath) {
  const resolved = path.resolve(absPath);
  try {
    return fs.realpathSync(resolved);
  } catch {
    // Walk up to the nearest existing ancestor so symlinks to not-yet-created files are still resolved.
    const trailing = [];
    let current = resolved;
    while (true) {
      const parent = path.dirname(current);
      if (parent === current) return resolved;
      trailing.unshift(path.basename(current));
      current = parent;
      try {
        return path.join(fs.realpathSync(current), ...trailing);
      } catch {
        // Keep walking up.
      }
    }
  }
}

function normalizedVariants(absPath) {
  const lexical = normalizeKey(absPath);
  const real = normalizeKey(resolveRealPathOrNearest(absPath));
  return real === lexical ? [lexical] : [lexical, real];
}

function resolveKodaxHome(options = {}) {
  if (options.kodaxHome && path.isAbsolute(options.kodaxHome)) {
    return path.resolve(options.kodaxHome);
  }
  const envHome = process.env.KODAX_HOME;
  if (envHome && path.isAbsolute(envHome)) {
    return path.resolve(envHome);
  }
  return path.join(options.homeDir || os.homedir(), '.kodax');
}

function expandCandidatePath(rawPath, baseDir, homeDir) {
  if (typeof rawPath !== 'string') return null;
  const trimmed = rawPath.trim();
  if (!trimmed) return null;
  if (trimmed === '~') return path.resolve(homeDir);
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return path.resolve(homeDir, trimmed.slice(2));
  }
  if (path.isAbsolute(trimmed)) return path.resolve(trimmed);
  if (baseDir && path.isAbsolute(baseDir)) return path.resolve(baseDir, trimmed);
  return null;
}

function extractTargetPaths(event, homeDir) {
  const baseDir =
    typeof event.executionCwd === 'string' && event.executionCwd
      ? event.executionCwd
      : typeof event.gitRoot === 'string' && event.gitRoot
        ? event.gitRoot
        : undefined;
  const rawPaths = [];
  if (typeof event.targetPath === 'string') rawPaths.push(event.targetPath);
  const input = event.input;
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    for (const key of ['path', 'file_path', 'filePath', 'directory', 'root']) {
      if (typeof input[key] === 'string') rawPaths.push(input[key]);
    }
    if (Array.isArray(input.paths)) {
      for (const item of input.paths) {
        if (typeof item === 'string') rawPaths.push(item);
      }
    }
  }
  const resolved = [];
  const seen = new Set();
  for (const raw of rawPaths) {
    const abs = expandCandidatePath(raw, baseDir, homeDir);
    if (!abs) continue;
    const key = normalizeKey(abs);
    if (seen.has(key)) continue;
    seen.add(key);
    resolved.push(abs);
  }
  return resolved;
}

function createStatCachedJsonReader() {
  const cache = new Map();
  return function readJson(filePath) {
    let stat;
    try {
      stat = fs.statSync(filePath);
    } catch {
      cache.delete(filePath);
      return null;
    }
    const prev = cache.get(filePath);
    if (prev && prev.mtimeMs === stat.mtimeMs && prev.size === stat.size) {
      return prev.data;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      cache.set(filePath, { mtimeMs: stat.mtimeMs, size: stat.size, data: parsed });
      return parsed;
    } catch {
      return null;
    }
  };
}

/**
 * Creates a low-overhead `tool:before` guard that enforces Space's per-session
 * knowledge base mount isolation and provider restrictions.
 *
 * By using `tool:before` rather than `path:read`, KodaX SDK's native
 * `credentialOnlySearch` ripgrep fast path remains intact, and CLI `kodax`
 * sessions (which are absent from `wiki-session-access.json`) are untouched.
 */
export function createSpaceWikiToolBeforeGuard(options = {}) {
  const readJson = createStatCachedJsonReader();

  return function evaluateWikiToolBefore(event) {
    if (!event || typeof event !== 'object') return undefined;
    if (!GUARDED_FILE_TOOLS.has(event.name)) return undefined;
    const sessionId = typeof event.sessionId === 'string' ? event.sessionId : '';
    if (!sessionId) return undefined;

    const homeDir = options.homeDir || os.homedir();
    const kodaxHome = resolveKodaxHome({ ...options, homeDir });
    const spaceDir = path.join(kodaxHome, 'space');
    const accessPath = path.join(spaceDir, 'wiki-session-access.json');
    const accessData = readJson(accessPath);
    const sessionEntry =
      accessData &&
      accessData.version === 1 &&
      accessData.sessions &&
      typeof accessData.sessions === 'object'
        ? accessData.sessions[sessionId]
        : undefined;

    // Sessions not tracked by Space (e.g., CLI `kodax` sessions sharing the Host) are untouched.
    if (!sessionEntry || !Array.isArray(sessionEntry.allowedRoots)) return undefined;

    const targetPaths = extractTargetPaths(event, homeDir);
    if (targetPaths.length === 0) return undefined;

    const wikisRegistryPath = path.join(spaceDir, 'wikis.json');
    const registryData = readJson(wikisRegistryPath);
    const registeredRawRoots =
      registryData && Array.isArray(registryData.wikis)
        ? registryData.wikis
            .map((entry) => (entry && typeof entry.rootDir === 'string' ? entry.rootDir : ''))
            .filter(Boolean)
        : [];

    const allowedVariants = sessionEntry.allowedRoots
      .filter((item) => typeof item === 'string' && item.trim().length > 0)
      .flatMap((root) => normalizedVariants(root));

    const isSearchTool = DIRECTORY_SEARCH_TOOLS.has(event.name);
    const controlFileVariants = [
      ...normalizedVariants(wikisRegistryPath),
      ...normalizedVariants(accessPath),
    ];
    const controlDirVariants = isSearchTool
      ? [...normalizedVariants(spaceDir), ...normalizedVariants(kodaxHome)]
      : [];
    const userWikisDirVariants = normalizedVariants(path.join(kodaxHome, 'wikis'));

    const unmountedWikiVariants = [];
    for (const rawRoot of registeredRawRoots) {
      const variants = normalizedVariants(rawRoot);
      const isAllowed = variants.some((v) =>
        allowedVariants.some((allowed) => isSameOrInside(v, allowed)),
      );
      if (!isAllowed) unmountedWikiVariants.push(...variants);
    }

    const workspaceRootRaw =
      typeof event.gitRoot === 'string' && event.gitRoot
        ? event.gitRoot
        : typeof event.executionCwd === 'string' && event.executionCwd
          ? event.executionCwd
          : undefined;
    const workspaceVariants = workspaceRootRaw ? normalizedVariants(workspaceRootRaw) : [];

    for (const absTarget of targetPaths) {
      const candidateVariants = normalizedVariants(absTarget);

      // 1. Always protect Space wiki registry & access snapshot metadata.
      for (const candidate of candidateVariants) {
        if (controlFileVariants.some((ctrl) => isSameOrInside(candidate, ctrl))) {
          return CONTROL_FILE_BLOCK_MESSAGE;
        }
        if (isSearchTool && controlDirVariants.some((dir) => candidate === dir)) {
          return CONTROL_FILE_BLOCK_MESSAGE;
        }
      }

      // 2. Allow paths inside any wiki explicitly mounted (and provider-permitted) for this session.
      const insideAllowed = candidateVariants.some((candidate) =>
        allowedVariants.some((allowed) => isSameOrInside(candidate, allowed)),
      );
      if (insideAllowed) continue;

      // 3. Block direct reads/searches inside any unmounted registered wiki or `<KODAX_HOME>/wikis`.
      for (const candidate of candidateVariants) {
        if (
          unmountedWikiVariants.some((unmounted) => isSameOrInside(candidate, unmounted)) ||
          userWikisDirVariants.some((wikisDir) => isSameOrInside(candidate, wikisDir))
        ) {
          return UNMOUNTED_WIKI_BLOCK_MESSAGE;
        }
      }

      // 4. Block broad directory sweeps outside the project workspace that enclose an unmounted wiki.
      if (isSearchTool) {
        const insideWorkspace = candidateVariants.some((candidate) =>
          workspaceVariants.some((ws) => isSameOrInside(candidate, ws)),
        );
        if (!insideWorkspace) {
          for (const candidate of candidateVariants) {
            if (
              userWikisDirVariants.some((wikisDir) => isStrictAncestor(candidate, wikisDir)) ||
              unmountedWikiVariants.some((unmounted) => isStrictAncestor(candidate, unmounted))
            ) {
              return UNMOUNTED_WIKI_BLOCK_MESSAGE;
            }
          }
        }
      }
    }

    return undefined;
  };
}

export default function registerSpaceBuiltins(api) {
  const disposers = [];
  const unregisterSkills = api.registerSkillPath('./builtin-skills');
  if (typeof unregisterSkills === 'function') disposers.push(unregisterSkills);
  if (typeof api.hook === 'function') {
    const unregisterGuard = api.hook('tool:before', createSpaceWikiToolBeforeGuard());
    if (typeof unregisterGuard === 'function') disposers.push(unregisterGuard);
  }
  return () => {
    for (const dispose of disposers.splice(0).reverse()) {
      dispose();
    }
  };
}
