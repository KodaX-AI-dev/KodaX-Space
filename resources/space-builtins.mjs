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
  'insert_after_anchor',
  'file_outline',
  'find_symbol',
  'semantic_lookup',
  'lsp_definition',
  'lsp_hover',
  'lsp_references',
  'lsp_document_symbols',
  'lsp_implementation',
  'lsp_prepare_call_hierarchy',
  'lsp_incoming_calls',
  'lsp_outgoing_calls',
  'repo_overview',
  'changed_scope',
  'changed_diff',
  'changed_diff_bundle',
  'module_context',
  'symbol_context',
  'process_context',
  'impact_estimate',
  'relationship_scan',
]);

const DIRECTORY_SEARCH_TOOLS = new Set([
  'glob',
  'grep',
  'code_search',
  'semantic_lookup',
  'find_symbol',
  'repo_overview',
  'changed_scope',
  'module_context',
  'symbol_context',
  'process_context',
  'impact_estimate',
  'relationship_scan',
]);

const BASH_CD_COMMANDS = new Set(['cd', 'pushd', 'chdir', 'set-location', 'sl']);

const BASH_SEARCH_COMMANDS = new Set([
  'ls',
  'dir',
  'find',
  'rg',
  'grep',
  'egrep',
  'fgrep',
  'fd',
  'tree',
  'gci',
  'get-childitem',
  'select-string',
  'sls',
  'where',
  'du',
]);

const BASH_INLINE_SCRIPT_RUNNERS = new Set([
  'node',
  'python',
  'python3',
  'py',
  'ruby',
  'perl',
  'pwsh',
  'powershell',
  'bash',
  'sh',
  'zsh',
]);

const MUTATING_FILE_TOOLS = new Set([
  'write',
  'edit',
  'multi_edit',
  'delete',
  'insert_after_anchor',
]);

const CONTROL_FILE_BLOCK_MESSAGE =
  '[Tool Error] Access to KodaX Space wiki registry metadata is not allowed in chat sessions.';

const READ_ONLY_WIKI_BLOCK_MESSAGE =
  '[Tool Error] Cannot modify a read-only mounted knowledge base or an external original source file referenced by it in this session. ' +
  'Inform the user that the knowledge base is mounted read-only and suggest switching it to writable in KodaX Space if edits are intended.';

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

function stripGlobBase(rawPath) {
  if (typeof rawPath !== 'string') return { value: '', hasGlob: false };
  const trimmed = rawPath.trim();
  const globIndex = trimmed.search(/[*?[{]/);
  if (globIndex === -1) return { value: trimmed, hasGlob: false };
  const prefix = trimmed.slice(0, globIndex);
  if (!prefix) return { value: '', hasGlob: true };
  if (prefix.endsWith('/') || prefix.endsWith('\\')) {
    const cleaned = prefix.replace(/[\\/]+$/, '');
    return { value: cleaned === '.' ? '' : cleaned, hasGlob: true };
  }
  const sepIndex = Math.max(prefix.lastIndexOf('/'), prefix.lastIndexOf('\\'));
  if (sepIndex < 0) return { value: '', hasGlob: true };
  const base = sepIndex === 0 ? prefix[0] : prefix.slice(0, sepIndex);
  return { value: base === '.' ? '' : base, hasGlob: true };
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

function resolveEventBaseDir(event) {
  if (typeof event.executionCwd === 'string' && event.executionCwd) return event.executionCwd;
  if (typeof event.gitRoot === 'string' && event.gitRoot) return event.gitRoot;
  return undefined;
}

function extractTargetPaths(event, homeDir) {
  const baseDir = resolveEventBaseDir(event);
  const candidates = [];
  if (typeof event.targetPath === 'string') {
    candidates.push({ raw: event.targetPath, base: baseDir });
  }
  const input = event.input;
  let explicitBaseDir = baseDir;
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    for (const key of ['path', 'file_path', 'filePath', 'target_path', 'targetPath', 'directory', 'root']) {
      if (typeof input[key] === 'string') {
        candidates.push({ raw: input[key], base: baseDir });
        if (key === 'path') {
          const resolvedExplicit = expandCandidatePath(input[key], baseDir, homeDir);
          if (resolvedExplicit) explicitBaseDir = resolvedExplicit;
        }
      }
    }
    if (Array.isArray(input.paths)) {
      for (const item of input.paths) {
        if (typeof item === 'string') candidates.push({ raw: item, base: baseDir });
      }
    }
    if (event.name === 'glob' && typeof input.pattern === 'string') {
      const { value } = stripGlobBase(input.pattern);
      if (value) candidates.push({ raw: value, base: explicitBaseDir });
    } else if (event.name === 'grep' && typeof input.glob === 'string' && /[\\/]/.test(input.glob)) {
      const { value } = stripGlobBase(input.glob);
      if (value) candidates.push({ raw: value, base: explicitBaseDir });
    }
  }
  const resolved = [];
  const seen = new Set();
  for (const { raw, base } of candidates) {
    const abs = expandCandidatePath(raw, base, homeDir);
    if (!abs) continue;
    const key = normalizeKey(abs);
    if (seen.has(key)) continue;
    seen.add(key);
    resolved.push(abs);
  }
  return resolved;
}

function unquoteToken(token) {
  if (token.length >= 2) {
    const first = token[0];
    const last = token[token.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return token.slice(1, -1);
    }
  }
  return token;
}

function splitShellStages(command) {
  const stages = [];
  let tokens = [];
  let current = '';
  let quote = '';
  const flushToken = () => {
    if (current.length > 0) {
      tokens.push(current);
      current = '';
    }
  };
  const flushStage = () => {
    flushToken();
    if (tokens.length > 0) {
      stages.push(tokens);
      tokens = [];
    }
  };
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    if (quote) {
      if (quote === '"' && ch === '\\' && command[i + 1] === '"') {
        current += '"';
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = '';
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '\n' || ch === '\r' || ch === ';') {
      flushStage();
      continue;
    }
    if (ch === '&' && command[i + 1] === '&') {
      flushStage();
      i += 1;
      continue;
    }
    if (ch === '|') {
      flushStage();
      if (command[i + 1] === '|') i += 1;
      continue;
    }
    if (ch === '<' || ch === '>') {
      flushToken();
      if (command[i + 1] === ch) i += 1;
      continue;
    }
    if (/\s/.test(ch)) {
      flushToken();
      continue;
    }
    current += ch;
  }
  flushStage();
  return stages;
}

function expandShellVars(raw, homeDir, kodaxHome) {
  let hasWinVar = false;
  let expanded = raw.replace(
    /(?:\$\{?env:KODAX_HOME\}?|%KODAX_HOME%|\$\{KODAX_HOME\}|\$KODAX_HOME\b)/gi,
    (match) => {
      if (match.startsWith('%') || /env:/i.test(match)) hasWinVar = true;
      return kodaxHome;
    },
  );
  expanded = expanded.replace(
    /(?:\$\{?env:(?:HOME|USERPROFILE)\}?|%(?:HOME|USERPROFILE)%|\$\{(?:HOME|USERPROFILE)\}|\$(?:HOME|USERPROFILE)\b)/gi,
    (match) => {
      if (match.startsWith('%') || /env:/i.test(match)) hasWinVar = true;
      return homeDir;
    },
  );
  if (!IS_WIN && hasWinVar) {
    expanded = expanded.replace(/\\/g, '/');
  }
  return expanded;
}

function extractEmbeddedPaths(raw) {
  const results = [];
  const pattern = /(?:~[\\/][^\s'"`(),;]+|[A-Za-z]:[\\/][^\s'"`(),;]+|(?:^|[\s'"`(,=])(\/(?:[^\s'"`(),;]+)))/g;
  let match;
  while ((match = pattern.exec(raw)) !== null) {
    const candidate = (match[1] ?? match[0]).trim();
    if (candidate) results.push(candidate);
  }
  return results;
}

function normalizeCommandName(rawExecutable) {
  return path
    .basename(unquoteToken(rawExecutable).replace(/\\/g, '/'))
    .toLowerCase()
    .replace(/\.(exe|cmd|bat)$/i, '');
}

function checkInlineScriptWikiProbe(stageTokens, allowedBasenames) {
  const cmd = normalizeCommandName(stageTokens[0] || '');
  if (!BASH_INLINE_SCRIPT_RUNNERS.has(cmd)) return undefined;
  const joined = stageTokens.slice(1).join(' ');
  const referencesKodax = /\.kodax\b|kodax_home/i.test(joined);
  if (!referencesKodax) return undefined;
  if (/wikis\.json|wiki-session-access\.json/i.test(joined)) {
    return CONTROL_FILE_BLOCK_MESSAGE;
  }
  if (/['"`\\/]\s*wikis(?:['"`\\/\s)]|$)/i.test(joined)) {
    const targetsAllowed = allowedBasenames.some((name) => joined.includes(name));
    if (!targetsAllowed) return UNMOUNTED_WIKI_BLOCK_MESSAGE;
  }
  return undefined;
}

function extractBashTargets(command, baseDir, homeDir, kodaxHome) {
  const stages = splitShellStages(command);
  const targets = [];
  const cdDirs = [];
  let stageCwd = baseDir;

  for (const stage of stages) {
    if (stage.length === 0) continue;
    const cmd = normalizeCommandName(stage[0]);

    if (BASH_CD_COMMANDS.has(cmd)) {
      const targetArg = stage
        .slice(1)
        .find((arg) => arg && arg !== '-' && !arg.startsWith('-'));
      if (targetArg) {
        const expanded = expandShellVars(unquoteToken(targetArg), homeDir, kodaxHome);
        const resolved = expandCandidatePath(expanded, stageCwd, homeDir);
        if (resolved) {
          stageCwd = resolved;
          cdDirs.push(resolved);
        }
      }
      continue;
    }

    const isSearchCmd = BASH_SEARCH_COMMANDS.has(cmd);
    let sawExplicitPathArg = false;

    for (let i = 1; i < stage.length; i += 1) {
      const cleaned = unquoteToken(stage[i]).replace(/^(?:\d*[<>]+)+/, '');
      if (!cleaned) continue;

      const rawCandidates = [];
      if (cleaned.startsWith('-')) {
        const eqIdx = cleaned.indexOf('=');
        if (eqIdx > 0 && eqIdx < cleaned.length - 1) {
          rawCandidates.push(unquoteToken(cleaned.slice(eqIdx + 1)));
        } else {
          continue;
        }
      } else {
        sawExplicitPathArg = true;
        rawCandidates.push(cleaned);
      }

      for (const raw of rawCandidates) {
        const expanded = expandShellVars(raw, homeDir, kodaxHome);
        const direct = stripGlobBase(expanded);
        if (direct.value) {
          const abs = expandCandidatePath(direct.value, stageCwd, homeDir);
          if (abs) targets.push({ absPath: abs, isSearch: isSearchCmd || direct.hasGlob });
        }
        for (const embedded of extractEmbeddedPaths(expanded)) {
          const parsed = stripGlobBase(embedded);
          if (!parsed.value) continue;
          const abs = expandCandidatePath(parsed.value, stageCwd, homeDir);
          if (abs) targets.push({ absPath: abs, isSearch: isSearchCmd || parsed.hasGlob });
        }
      }
    }

    if (isSearchCmd && !sawExplicitPathArg && stageCwd) {
      targets.push({ absPath: stageCwd, isSearch: true });
    }
  }

  return { stages, cdDirs, targets };
}

function evaluateTargetPath(absTarget, isSearch, boundary) {
  const candidateVariants = normalizedVariants(absTarget);

  // 1. Always protect Space wiki registry & access snapshot metadata.
  for (const candidate of candidateVariants) {
    if (boundary.controlFileVariants.some((ctrl) => isSameOrInside(candidate, ctrl))) {
      return CONTROL_FILE_BLOCK_MESSAGE;
    }
    if (isSearch && boundary.controlDirVariants.some((dir) => candidate === dir)) {
      return CONTROL_FILE_BLOCK_MESSAGE;
    }
  }

  // 2. Allow paths inside any wiki explicitly mounted (and provider-permitted) for this session.
  const insideAllowed = candidateVariants.some((candidate) =>
    boundary.allowedVariants.some((allowed) => isSameOrInside(candidate, allowed)),
  );
  if (insideAllowed) return undefined;

  // 3. Block direct reads/searches inside any unmounted registered wiki or `<KODAX_HOME>/wikis`.
  for (const candidate of candidateVariants) {
    if (
      boundary.unmountedWikiVariants.some((unmounted) => isSameOrInside(candidate, unmounted)) ||
      boundary.userWikisDirVariants.some((wikisDir) => isSameOrInside(candidate, wikisDir))
    ) {
      return UNMOUNTED_WIKI_BLOCK_MESSAGE;
    }
  }

  // 4. Block broad directory sweeps outside the project workspace that enclose an unmounted wiki.
  if (isSearch) {
    const insideWorkspace = candidateVariants.some((candidate) =>
      boundary.workspaceVariants.some((ws) => isSameOrInside(candidate, ws)),
    );
    if (!insideWorkspace) {
      for (const candidate of candidateVariants) {
        if (
          boundary.userWikisDirVariants.some((wikisDir) => isStrictAncestor(candidate, wikisDir)) ||
          boundary.unmountedWikiVariants.some((unmounted) => isStrictAncestor(candidate, unmounted))
        ) {
          return UNMOUNTED_WIKI_BLOCK_MESSAGE;
        }
      }
    }
  }

  return undefined;
}

function collectReadOnlyExternalOriginVariants(readOnlyRoots, workspaceVariants, readJson) {
  const originVariants = [];
  for (const root of readOnlyRoots) {
    const manifestPath = path.join(root, '.wiki', 'manifest.json');
    const manifest = readJson(manifestPath);
    if (!manifest || !Array.isArray(manifest.sources)) continue;
    for (const entry of manifest.sources) {
      if (!entry || typeof entry.origin !== 'string' || !path.isAbsolute(entry.origin)) continue;
      const variants = normalizedVariants(entry.origin);
      const insideWorkspace = variants.some((v) =>
        workspaceVariants.some((ws) => isSameOrInside(v, ws)),
      );
      if (!insideWorkspace) originVariants.push(...variants);
    }
  }
  return originVariants;
}

function evaluateReadOnlyMutationBlock(absTarget, readOnlyWikiVariants, readOnlyOriginVariants) {
  const candidateVariants = normalizedVariants(absTarget);
  for (const candidate of candidateVariants) {
    if (
      readOnlyWikiVariants.some((roRoot) => isSameOrInside(candidate, roRoot)) ||
      readOnlyOriginVariants.some((origin) => candidate === origin)
    ) {
      return READ_ONLY_WIKI_BLOCK_MESSAGE;
    }
  }
  return undefined;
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
    const isBash = event.name === 'bash';
    if (!isBash && !GUARDED_FILE_TOOLS.has(event.name)) return undefined;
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

    const wikisRegistryPath = path.join(spaceDir, 'wikis.json');
    const registryData = readJson(wikisRegistryPath);
    const registeredRawRoots =
      registryData && Array.isArray(registryData.wikis)
        ? registryData.wikis
            .map((entry) => (entry && typeof entry.rootDir === 'string' ? entry.rootDir : ''))
            .filter(Boolean)
        : [];

    const allowedRoots = sessionEntry.allowedRoots.filter(
      (item) => typeof item === 'string' && item.trim().length > 0,
    );
    const allowedVariants = allowedRoots.flatMap((root) => normalizedVariants(root));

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

    const boundary = {
      allowedVariants,
      controlFileVariants: [
        ...normalizedVariants(wikisRegistryPath),
        ...normalizedVariants(accessPath),
      ],
      controlDirVariants: [...normalizedVariants(spaceDir), ...normalizedVariants(kodaxHome)],
      userWikisDirVariants: normalizedVariants(path.join(kodaxHome, 'wikis')),
      unmountedWikiVariants,
      workspaceVariants: workspaceRootRaw ? normalizedVariants(workspaceRootRaw) : [],
    };

    if (isBash) {
      const command =
        event.input && typeof event.input.command === 'string' ? event.input.command : '';
      if (!command.trim()) return undefined;
      const baseDir = resolveEventBaseDir(event);
      const allowedBasenames = allowedRoots.map((root) => path.basename(root)).filter(Boolean);
      const spaceDirVariants = normalizedVariants(spaceDir);
      const { stages, cdDirs, targets } = extractBashTargets(command, baseDir, homeDir, kodaxHome);
      for (const stage of stages) {
        const inlineBlock = checkInlineScriptWikiProbe(stage, allowedBasenames);
        if (inlineBlock) return inlineBlock;
      }
      for (const dir of cdDirs) {
        const dirVariants = normalizedVariants(dir);
        if (dirVariants.some((v) => spaceDirVariants.some((sd) => isSameOrInside(v, sd)))) {
          return CONTROL_FILE_BLOCK_MESSAGE;
        }
        const enclosesAllowed = dirVariants.some((v) =>
          allowedVariants.some((allowed) => isStrictAncestor(v, allowed)),
        );
        if (!enclosesAllowed) {
          const blocked = evaluateTargetPath(dir, false, boundary);
          if (blocked) return blocked;
        }
      }
      for (const target of targets) {
        const blocked = evaluateTargetPath(target.absPath, target.isSearch, boundary);
        if (blocked) return blocked;
      }
      return undefined;
    }

    const targetPaths = extractTargetPaths(event, homeDir);
    if (targetPaths.length === 0) return undefined;
    const isSearchTool = DIRECTORY_SEARCH_TOOLS.has(event.name);
    for (const absTarget of targetPaths) {
      const blocked = evaluateTargetPath(absTarget, isSearchTool, boundary);
      if (blocked) return blocked;
    }

    if (MUTATING_FILE_TOOLS.has(event.name) && Array.isArray(sessionEntry.readOnlyRoots)) {
      const readOnlyRoots = sessionEntry.readOnlyRoots.filter(
        (item) => typeof item === 'string' && item.trim().length > 0,
      );
      if (readOnlyRoots.length > 0) {
        const readOnlyWikiVariants = readOnlyRoots.flatMap((root) => normalizedVariants(root));
        const readOnlyOriginVariants = collectReadOnlyExternalOriginVariants(
          readOnlyRoots,
          boundary.workspaceVariants,
          readJson,
        );
        for (const absTarget of targetPaths) {
          const readOnlyBlock = evaluateReadOnlyMutationBlock(
            absTarget,
            readOnlyWikiVariants,
            readOnlyOriginVariants,
          );
          if (readOnlyBlock) return readOnlyBlock;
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
