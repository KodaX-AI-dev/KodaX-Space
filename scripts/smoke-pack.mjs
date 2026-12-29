// Post-build smoke check for installer artifacts (F010).
//
// 跑在 electron-builder 之后；目标：
//   1. 安装包文件存在
//   2. 安装包文件大小上限（F010 最初设 200 MB；0.7.97 起主包携带 Artifact worker 与
//      DOCX 浏览器 bundle，0.1.47-alpha.3 上调为 250 MB 以容纳真实功能增长）
//   3. asar 内核心文件齐全（main.js / preload.js / renderer index.html）
//
// 不做：实际 install / launch—— Windows 上 NSIS 安装包是 GUI 流程，CI 里 driver 困难。
// 真正"装 → 启 → 退"的 e2e 留 v0.1.0-rc.1 用 spectron 或 playwright-electron 做（F010 设计 step 5）。
//
// 这层 smoke 抓的是 build 配置漂移：忘了 bundle main.js / files glob 把 dist 排除 / 误塞超大依赖。

import { constants as fsConstants, promises as fs, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { verifyArtifactSdkPackage } from './kodax-artifact-package.mjs';
import { assertKodaxReleaseDependencyState } from './kodax-runtime-release-gate.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
// Release candidates can be verified without replacing a developer's current
// out/ artifacts. Relative overrides remain anchored to the repository root.
const outDir = path.resolve(rootDir, process.env.SPACE_PACK_OUT_DIR || 'out');
const rootPackage = JSON.parse(readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const packageLock = JSON.parse(readFileSync(path.join(rootDir, 'package-lock.json'), 'utf8'));
const SPACE_VERSION = String(rootPackage.version ?? '').trim();
const KODAX_VERSION = String(
  packageLock.packages?.['node_modules/@kodax-ai/kodax']?.version ?? '',
).trim();
const FEISHU_CLI_LOCK_PATH = path.join(
  rootDir,
  'resources',
  'partner-connectors',
  'feishu-cli.lock.json',
);
const FEISHU_CLI_LICENSE_PATH = path.join(
  rootDir,
  'resources',
  'partner-connectors',
  'feishu-cli',
  'LICENSE',
);
const SIZE_LIMIT_BYTES = 250 * 1024 * 1024;
const require = createRequire(import.meta.url);
// Resolved lazily: requiring 'electron' at import time hard-fails whenever the
// electron postinstall download is broken or still racing (CI unit shards import
// this module for the updater probe without needing the binary).
let electronBinCache;
function electronBin() {
  if (!electronBinCache) electronBinCache = require('electron');
  return electronBinCache;
}

/** Packages statically imported by builtin Skill scripts that a real `node` cannot find unpacked. */
export function unresolvedBuiltinPackages(sources, unpackedFiles) {
  const packages = new Set();
  for (const source of sources) {
    for (const [, specifier] of source.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)) {
      if (specifier.startsWith('.') || specifier.startsWith('node:')) continue;
      const parts = specifier.split('/');
      packages.add(specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]);
    }
  }
  return [...packages].filter(
    (name) =>
      !unpackedFiles.some((file) =>
        file.endsWith(`/app.asar.unpacked/node_modules/${name}/package.json`),
      ),
  );
}

export async function verifyPackagedPartnerLibrary({
  asarPath,
  sourceArchivePath = path.join(
    rootDir,
    'dist-electron',
    'bundled-extensions',
    'kodax.partner-library.space-extension',
  ),
}) {
  const packaged = path.join(
    path.dirname(asarPath),
    'bundled-extensions',
    'kodax.partner-library.space-extension',
  );
  const sourceStat = await requireRegularFile(sourceArchivePath, 'built Partner library');
  const packagedStat = await requireRegularFile(packaged, 'packaged Partner library');
  if (
    sourceStat.size === 0 ||
    sourceStat.size > 4 * 1024 * 1024 ||
    packagedStat.size !== sourceStat.size
  )
    throw new Error('Packaged Partner library size differs from the built archive');
  const [sourceBytes, packagedBytes] = await Promise.all([
    fs.readFile(sourceArchivePath),
    fs.readFile(packaged),
  ]);
  if (!sourceBytes.equals(packagedBytes))
    throw new Error('Packaged Partner library differs from the built archive');
}
const KODAX_PUBLIC_FACADE_FILES = [
  'index.js',
  'sdk-a2a.js',
  'sdk-agent.js',
  'sdk-coding.js',
  'sdk-client.js',
  'sdk-browser.js',
  'sdk-llm.js',
  'sdk-mcp.js',
  'sdk-media.js',
  'sdk-repl.js',
  'sdk-runtime.js',
  'sdk-sandbox.js',
  'sdk-session.js',
  'sdk-skills.js',
  'artifacts/dist/index.js',
  'artifacts/dist/client.js',
  'artifacts/dist/runtime.js',
  'artifacts/dist/kodax.js',
];
export function verifyKodaxPackageFiles(files) {
  const required = [
    ...KODAX_PUBLIC_FACADE_FILES.map((file) => `dist/${file}`),
    'dist/constructed-handler-worker.js',
    'dist/semantic-worker.js',
    'dist/script-cell.js',
    'dist/script-worker.cjs',
    'dist/search-worker.cjs',
    'dist/kodax_cli.js',
    'dist/host-rpc-protocol.js',
    'dist/host-protocol.contract.json',
    'dist/host-protocol.conformance.json',
    'dist/client-history.js',
    'dist/history-turn.js',
    'dist/provider-capabilities.json',
    'dist/manual-topics.json',
    'dist/static-text.json',
    'dist/generated-config-templates.json',
    'dist/windows-native-scripts.json',
    'dist/windows-effect-job-programs.json',
    'dist/sandbox-network-broker.js',
    'scripts/kodax-bin.cjs',
  ];
  for (const file of required) {
    if (!files.has(file)) throw new Error(`Packaged KodaX dependency missing: ${file}`);
  }
}

const KODAX_NATIVE_TARGETS = [
  ['darwin-arm64', 'darwin', 'arm64', 'kodax-text-transaction.node'],
  ['darwin-x64', 'darwin', 'x64', 'kodax-text-transaction.node'],
  ['linux-arm64', 'linux', 'arm64', 'kodax-text-transaction.node'],
  ['linux-x64', 'linux', 'x64', 'kodax-text-transaction.node'],
  ['win32-x64', 'win32', 'x64', 'kodax-windows-text-transaction.node'],
];

function fail(msg) {
  console.error(`[smoke-pack] FAIL: ${msg}`);
  process.exit(1);
}
function ok(msg) {
  console.log(`[smoke-pack] OK: ${msg}`);
}

function resolvePackagedDependencyMetadata(files, fromMetadataPath, dependency) {
  const dependencyParts = dependency.split('/');
  let current = path.posix.dirname(fromMetadataPath);
  while (true) {
    const candidate = path.posix.join(current, 'node_modules', ...dependencyParts, 'package.json');
    const normalizedCandidate = candidate.startsWith('/') ? candidate : `/${candidate}`;
    if (files.has(normalizedCandidate)) return normalizedCandidate;
    const parent = path.posix.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return undefined;
}

async function pathExists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function listFilesRecursive(dir) {
  const out = [];
  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop();
    let entries;
    try {
      entries = await fs.readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.isFile()) {
        out.push(fullPath);
      }
    }
  }
  return out;
}

async function packagedMacTargetFromExecutable(asarPath) {
  const contentsDir = path.dirname(path.dirname(asarPath));
  const appName = path.basename(path.dirname(contentsDir), '.app');
  const executable = path.join(contentsDir, 'MacOS', appName);
  const header = Buffer.alloc(8);
  let handle;
  try {
    handle = await fs.open(executable, 'r');
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    if (bytesRead !== header.length) throw new Error('Mach-O header is truncated');
  } catch (error) {
    throw new Error(`could not inspect packaged macOS architecture: ${error.message}`);
  } finally {
    await handle?.close();
  }
  const littleEndian = [0xfeedface, 0xfeedfacf].includes(header.readUInt32LE(0));
  const bigEndian = [0xfeedface, 0xfeedfacf].includes(header.readUInt32BE(0));
  const cpuType = littleEndian
    ? header.readUInt32LE(4)
    : bigEndian
      ? header.readUInt32BE(4)
      : undefined;
  if (cpuType === 0x01000007) return 'darwin-x64';
  if (cpuType === 0x0100000c) return 'darwin-arm64';
  throw new Error(`unsupported packaged macOS Mach-O architecture: ${executable}`);
}

async function packagedFeishuCliTarget(asarPath) {
  const normalized = asarPath.replace(/\\/g, '/').toLowerCase();
  if (normalized.endsWith('/win-unpacked/resources/app.asar')) return 'win32-x64';
  if (normalized.endsWith('/linux-unpacked/resources/app.asar')) return 'linux-x64';
  if (normalized.endsWith('/linux-arm64-unpacked/resources/app.asar')) return 'linux-arm64';
  if (/\/mac-arm64\/[^/]+\.app\/contents\/resources\/app\.asar$/u.test(normalized)) {
    return 'darwin-arm64';
  }
  if (/\/mac-universal\/[^/]+\.app\/contents\/resources\/app\.asar$/u.test(normalized)) {
    throw new Error('universal macOS app.asar has no single Feishu CLI target');
  }
  if (/\/mac\/[^/]+\.app\/contents\/resources\/app\.asar$/u.test(normalized)) {
    const unpackedDir = path.dirname(path.dirname(path.dirname(path.dirname(asarPath))));
    const artifacts = await fs.readdir(path.dirname(unpackedDir));
    const artifactPrefix = `kodax-space-${SPACE_VERSION}-macos-`;
    const hasArm64Dmg = artifacts.some(
      (name) => name.toLowerCase() === `${artifactPrefix}arm64.dmg`,
    );
    const hasX64Dmg = artifacts.some((name) => name.toLowerCase() === `${artifactPrefix}x64.dmg`);
    if (hasArm64Dmg && !hasX64Dmg) return 'darwin-arm64';
    if (hasX64Dmg) return 'darwin-x64';
    return packagedMacTargetFromExecutable(asarPath);
  }
  throw new Error(`cannot infer Feishu CLI target from packaged app.asar: ${asarPath}`);
}

async function listSafePackagedFiles(dir) {
  let rootStat;
  try {
    rootStat = await fs.lstat(dir);
  } catch (error) {
    throw new Error(`could not inspect packaged Feishu CLI root ${dir}: ${error.message}`);
  }
  if (rootStat.isSymbolicLink()) {
    throw new Error(`packaged Feishu CLI root is a symbolic link: ${dir}`);
  }
  if (!rootStat.isDirectory())
    throw new Error(`packaged Feishu CLI root is not a directory: ${dir}`);
  const files = [];
  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop();
    let names;
    try {
      names = await fs.readdir(current);
    } catch (error) {
      throw new Error(`could not inspect packaged Feishu CLI resources: ${error.message}`);
    }
    for (const name of names) {
      const fullPath = path.join(current, name);
      let stat;
      try {
        stat = await fs.lstat(fullPath);
      } catch (error) {
        throw new Error(
          `could not inspect packaged Feishu CLI entry ${fullPath}: ${error.message}`,
        );
      }
      if (stat.isSymbolicLink()) {
        throw new Error(`unsafe symbolic link in packaged Feishu CLI resources: ${fullPath}`);
      }
      if (stat.isDirectory()) stack.push(fullPath);
      else if (stat.isFile()) files.push(fullPath);
      else throw new Error(`unsafe packaged Feishu CLI entry: ${fullPath}`);
    }
  }
  return files;
}

async function requireRegularFile(file, label) {
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 1) throw new Error('unsafe');
    return stat;
  } catch {
    throw new Error(`${label} missing or unsafe: ${file}`);
  }
}

async function sha256File(file) {
  return createHash('sha256')
    .update(await fs.readFile(file))
    .digest('hex');
}

async function readFeishuCliLock(lockPath, target) {
  let lock;
  try {
    lock = JSON.parse(await fs.readFile(lockPath, 'utf8'));
  } catch (error) {
    throw new Error(
      `could not read Feishu CLI lock: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const asset = lock?.assets?.[target];
  if (
    lock?.schemaVersion !== 1 ||
    lock?.component !== 'lark-cli' ||
    !/^\d+\.\d+\.\d+$/u.test(lock?.version ?? '') ||
    !Number.isSafeInteger(asset?.bytes) ||
    asset.bytes < 1 ||
    !/^[a-f0-9]{64}$/u.test(asset?.sha256 ?? '') ||
    !['tar.gz', 'zip'].includes(asset?.format)
  ) {
    throw new Error(`Feishu CLI lock has no valid ${target} asset`);
  }
  return { lock, asset };
}

export async function verifyPackagedFeishuCliResources({
  asarPath,
  lockPath = FEISHU_CLI_LOCK_PATH,
}) {
  const target = await packagedFeishuCliTarget(asarPath);
  const { lock, asset } = await readFeishuCliLock(lockPath, target);
  const componentRoot = path.join(path.dirname(asarPath), 'managed-components', 'feishu-cli');
  const packagedLicense = path.join(componentRoot, 'LICENSE');
  await requireRegularFile(packagedLicense, 'packaged Feishu CLI license');
  await requireRegularFile(FEISHU_CLI_LICENSE_PATH, 'source Feishu CLI license');
  if ((await sha256File(packagedLicense)) !== (await sha256File(FEISHU_CLI_LICENSE_PATH))) {
    throw new Error('packaged Feishu CLI license does not match the reviewed source license');
  }
  const archiveName = `lark-cli.${asset.format}`;
  const archive = path.join(componentRoot, lock.version, target, archiveName);
  const stat = await requireRegularFile(archive, `packaged Feishu CLI ${target} archive`);
  if (stat.size !== asset.bytes) {
    throw new Error(
      `packaged Feishu CLI ${target} archive size mismatch: expected ${asset.bytes}, got ${stat.size}`,
    );
  }
  if ((await sha256File(archive)) !== asset.sha256) {
    throw new Error(`packaged Feishu CLI ${target} archive SHA-256 mismatch`);
  }
  const expected = path.relative(componentRoot, archive).replace(/\\/g, '/');
  const allowed = new Set(['LICENSE', expected]);
  const packagedFiles = (await listSafePackagedFiles(componentRoot)).map((file) =>
    path.relative(componentRoot, file).replace(/\\/g, '/'),
  );
  const unexpected = packagedFiles.filter((file) => !allowed.has(file));
  if (unexpected.length > 0) {
    throw new Error(
      `unexpected Feishu CLI file packaged with ${target}: ${unexpected.sort().join(', ')}`,
    );
  }
  return { target, version: lock.version };
}

async function checkPackagedFeishuCliResources(asarPath) {
  try {
    const verified = await verifyPackagedFeishuCliResources({ asarPath });
    ok(`packaged Feishu CLI ${verified.version} archive is locked to ${verified.target}`);
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
}

async function verifyHashPinnedNativeFile(root, entry, label) {
  if (
    typeof entry !== 'object' ||
    entry === null ||
    typeof entry.file !== 'string' ||
    path.basename(entry.file) !== entry.file ||
    typeof entry.sha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(entry.sha256)
  ) {
    throw new Error(`KodaX native manifest has an invalid ${label} entry`);
  }
  const filePath = path.join(root, entry.file);
  let content;
  try {
    content = await fs.readFile(filePath);
  } catch (error) {
    throw new Error(
      `KodaX native artifact missing outside asar: ${filePath} ` +
        `(${error instanceof Error ? error.message : String(error)})`,
    );
  }
  const digest = createHash('sha256').update(content).digest('hex');
  if (digest !== entry.sha256) {
    throw new Error(`KodaX native artifact hash mismatch: ${filePath}`);
  }
}

export async function verifyPackagedAsrtRunner(asrtDirectory, manifest) {
  const runner = manifest.asrtRunner;
  if (runner?.file !== 'srt-win.exe') throw new Error('KodaX Windows ASRT runner is missing');
  const { version } = JSON.parse(
    await fs.readFile(path.join(asrtDirectory, 'package.json'), 'utf8'),
  );
  if (typeof version !== 'string' || version !== runner.version)
    throw new Error('KodaX Windows ASRT runner version mismatch');
  await verifyHashPinnedNativeFile(
    path.join(asrtDirectory, 'vendor', 'srt-win', manifest.arch),
    runner,
    'Windows ASRT',
  );
}

async function verifyPackagedKodaxNativeArtifacts(unpackedDir, physicalAsrt, hostNativeTarget) {
  for (const [directory, platform, arch, textTransactionFile] of KODAX_NATIVE_TARGETS) {
    if (hostNativeTarget && directory !== hostNativeTarget) continue;
    const nativeRoot = path.join(
      unpackedDir,
      'node_modules',
      '@kodax-ai',
      'kodax',
      'dist',
      'native',
      directory,
    );
    let manifest;
    try {
      manifest = JSON.parse(await fs.readFile(path.join(nativeRoot, 'manifest.json'), 'utf8'));
    } catch (error) {
      fail(
        `KodaX native manifest missing outside asar: ${directory} ` +
          `(${error instanceof Error ? error.message : String(error)})`,
      );
    }
    if (manifest.version !== 1 || manifest.platform !== platform || manifest.arch !== arch) {
      fail(`KodaX native manifest target mismatch: ${directory}`);
    }
    if (manifest.textTransaction?.file !== textTransactionFile) {
      fail(`KodaX native text transaction entry mismatch: ${directory}`);
    }
    await verifyHashPinnedNativeFile(nativeRoot, manifest.textTransaction, `${directory} text`);
    if (platform === 'win32') {
      if (manifest.shellSandbox?.file !== 'kodax-windows-sandbox.exe') {
        fail('KodaX Windows native sandbox entry is missing');
      }
      await verifyHashPinnedNativeFile(nativeRoot, manifest.shellSandbox, `${directory} sandbox`);
      await verifyPackagedAsrtRunner(physicalAsrt, manifest);
    }
    if (!Array.isArray(manifest.legal) || manifest.legal.length === 0) {
      fail(`KodaX native legal entries are missing: ${directory}`);
    }
    for (const legal of manifest.legal) {
      await verifyHashPinnedNativeFile(nativeRoot, legal, `${directory} legal`);
    }
    ok(`KodaX native ${directory} artifacts are physical and hash-pinned`);
  }
}

function keyringNativePatternForAsar(asarPath) {
  const normalizedPath = asarPath.replace(/\\/g, '/');
  if (normalizedPath.includes('/mac-arm64/')) {
    return /keyring\.darwin-arm64\.node$/;
  }
  if (normalizedPath.includes('/mac-universal/')) {
    return /keyring\.darwin-(universal|x64|arm64)\.node$/;
  }
  if (normalizedPath.includes('/mac/')) {
    // electron-builder may use out/mac for a single-arch mac build regardless
    // of the target arch. The DMG artifact name is the reliable release signal.
    const macArtifacts = safeReadOutEntries().filter((name) => /\.dmg$/i.test(name));
    const hasArm64Dmg = macArtifacts.some((name) => /-arm64\.dmg$/i.test(name));
    const hasX64Dmg = macArtifacts.some((name) => /-x64\.dmg$/i.test(name));
    if (hasArm64Dmg && !hasX64Dmg) return /keyring\.darwin-arm64\.node$/;
    if (hasX64Dmg && !hasArm64Dmg) return /keyring\.darwin-x64\.node$/;
    if (process.arch === 'arm64') return /keyring\.darwin-arm64\.node$/;
    if (process.arch === 'x64') return /keyring\.darwin-x64\.node$/;
    return /keyring\.darwin-x64\.node$/;
  }

  if (process.platform === 'win32') {
    if (process.arch === 'x64') return /keyring\.win32-x64-msvc\.node$/;
    if (process.arch === 'arm64') return /keyring\.win32-arm64-msvc\.node$/;
    if (process.arch === 'ia32') return /keyring\.win32-ia32-msvc\.node$/;
  }
  if (process.platform === 'darwin') {
    if (process.arch === 'x64') return /keyring\.darwin-x64\.node$/;
    if (process.arch === 'arm64') return /keyring\.darwin-arm64\.node$/;
    return /keyring\.darwin-(universal|x64|arm64)\.node$/;
  }
  if (process.platform === 'linux') {
    if (process.arch === 'x64') return /keyring\.linux-x64-(gnu|musl)\.node$/;
    if (process.arch === 'arm64') return /keyring\.linux-arm64-(gnu|musl)\.node$/;
    if (process.arch === 'arm') return /keyring\.linux-arm-gnueabihf\.node$/;
    if (process.arch === 'riscv64') return /keyring\.linux-riscv64-gnu\.node$/;
  }
  return /keyring\..+\.node$/;
}

function nodePtyRuntimePatternsForAsar(asarPath) {
  const normalizedPath = asarPath.replace(/\\/g, '/');
  let platform = process.platform;
  let arch = process.arch;

  if (normalizedPath.includes('/win-unpacked/')) {
    platform = 'win32';
    arch = 'x64';
  } else if (normalizedPath.includes('/linux-unpacked/')) {
    platform = 'linux';
    arch = 'x64';
  } else if (normalizedPath.includes('/linux-arm64-unpacked/')) {
    platform = 'linux';
    arch = 'arm64';
  } else if (normalizedPath.includes('/mac-arm64/')) {
    platform = 'darwin';
    arch = 'arm64';
  } else if (normalizedPath.includes('/mac/')) {
    platform = 'darwin';
    const macArtifacts = safeReadOutEntries().filter((name) => /\.dmg$/i.test(name));
    const hasArm64Dmg = macArtifacts.some((name) => /-arm64\.dmg$/i.test(name));
    const hasX64Dmg = macArtifacts.some((name) => /-x64\.dmg$/i.test(name));
    if (hasArm64Dmg && !hasX64Dmg) arch = 'arm64';
    else if (hasX64Dmg && !hasArm64Dmg) arch = 'x64';
  }

  if (platform === 'win32') {
    const dir = arch === 'arm64' ? 'win32-arm64' : 'win32-x64';
    return [
      new RegExp(`/node_modules/node-pty/prebuilds/${dir}/conpty\\.node$`),
      new RegExp(`/node_modules/node-pty/prebuilds/${dir}/pty\\.node$`),
      new RegExp(`/node_modules/node-pty/prebuilds/${dir}/conpty/conpty\\.dll$`),
      new RegExp(`/node_modules/node-pty/prebuilds/${dir}/conpty/OpenConsole\\.exe$`),
    ];
  }

  if (platform === 'darwin') {
    const dir = arch === 'arm64' ? 'darwin-arm64' : 'darwin-x64';
    return [
      new RegExp(`/node_modules/node-pty/prebuilds/${dir}/pty\\.node$`),
      new RegExp(`/node_modules/node-pty/prebuilds/${dir}/spawn-helper$`),
    ];
  }

  // Linux: node-pty's JS computes a spawn-helper path for every Unix platform,
  // but node-pty 1.1.0's native code only uses that helper on macOS. Linux uses
  // forkpty(3) + execvp(3), and binding.gyp does not build spawn-helper there.
  // Requiring it in Linux packages would therefore block valid builds.
  const nativeDir = String.raw`node_modules/node-pty/(?:build/Release|prebuilds/linux-(?:x64|arm64|arm))`;
  return [new RegExp(`/${nativeDir}/pty\\.node$`)];
}

function safeReadOutEntries() {
  try {
    return readdirSync(outDir);
  } catch {
    return [];
  }
}

export async function findInstaller(directory = outDir, platform = process.platform) {
  let entries;
  try {
    entries = await fs.readdir(directory);
  } catch (err) {
    fail(`out/ directory not found: ${err.message}`);
  }
  // 平台对应：Win .exe / mac .dmg / Linux .AppImage，文件名写明系统与 CPU（electron-builder.yml 的 artifactName）
  const packageMetadata = JSON.parse(await fs.readFile(path.join(rootDir, 'package.json'), 'utf8'));
  const currentVersion = String(packageMetadata.version ?? '').trim();
  if (!/^\d+\.\d+\.\d+(?:[-+].+)?$/.test(currentVersion)) {
    fail(`package.json has an invalid release version: ${currentVersion || 'empty'}`);
  }

  // Only current-version files count. Stale files in a developer's out/
  // directory must not mask a failed or incomplete package build.
  const candidates = entries.filter(
    (name) =>
      /\.(exe|dmg|AppImage|deb|zip)$/i.test(name) &&
      name.includes(currentVersion) &&
      !/^builder-/.test(name),
  );
  if (candidates.length === 0) {
    fail(`no installer artifact in out/ (entries: ${entries.join(', ') || 'empty'})`);
  }

  const requiredPatterns =
    platform === 'win32'
      ? [/-windows-x64-Setup\.exe$/i, /-windows-x64-Portable\.exe$/i]
      : platform === 'darwin'
        ? [/\.dmg$/i]
        : platform === 'linux'
          ? [/\.AppImage$/i, /\.deb$/i]
          : [];
  for (const pattern of requiredPatterns) {
    if (!candidates.some((name) => pattern.test(name))) {
      fail(
        `required ${currentVersion} platform artifact missing (expected ${pattern}; ` +
          `found: ${candidates.join(', ')})`,
      );
    }
  }
  return candidates.map((name) => path.join(directory, name));
}

async function checkSize(installerPath) {
  const stat = await fs.stat(installerPath);
  const mb = (stat.size / (1024 * 1024)).toFixed(2);
  if (stat.size > SIZE_LIMIT_BYTES) {
    fail(`${path.basename(installerPath)} is ${mb} MB — exceeds 250 MB cap`);
  }
  ok(`${path.basename(installerPath)} = ${mb} MB (< 250 MB cap)`);
}

function readIcoImages(ico) {
  if (ico.length < 6 || ico.readUInt16LE(0) !== 0 || ico.readUInt16LE(2) !== 1) {
    fail('resources/icon.ico is not a valid ICO file');
  }
  const count = ico.readUInt16LE(4);
  if (count === 0 || ico.length < 6 + count * 16) {
    fail('resources/icon.ico has no valid image entries');
  }

  const images = [];
  for (let index = 0; index < count; index++) {
    const entryOffset = 6 + index * 16;
    const width = ico[entryOffset] === 0 ? 256 : ico[entryOffset];
    const height = ico[entryOffset + 1] === 0 ? 256 : ico[entryOffset + 1];
    const size = ico.readUInt32LE(entryOffset + 8);
    const offset = ico.readUInt32LE(entryOffset + 12);
    if (size === 0 || offset + size > ico.length) {
      fail(`resources/icon.ico entry ${index} is out of bounds`);
    }
    images.push({ width, height, bytes: ico.subarray(offset, offset + size) });
  }
  return images;
}

async function checkWindowsExecutableIcons(installerPaths) {
  if (process.platform !== 'win32') return;

  const icoPath = path.join(rootDir, 'resources', 'icon.ico');
  const ico = await fs.readFile(icoPath);
  const images = readIcoImages(ico);
  const requiredSizes = [16, 32, 48, 256];
  for (const size of requiredSizes) {
    if (!images.some((image) => image.width === size && image.height === size)) {
      fail(`resources/icon.ico is missing required ${size}x${size} entry`);
    }
  }

  // NSIS and rcedit embed the PNG-compressed ICO image bytes unchanged in the
  // PE resource table. Requiring the 256px entry catches a portable launcher
  // that was produced without an application icon while avoiding shell-cache
  // dependent visual checks on CI.
  const marker = images.find((image) => image.width === 256 && image.height === 256)?.bytes;
  if (!marker) fail('resources/icon.ico is missing its 256x256 marker image');

  const executables = installerPaths.filter((installerPath) => /\.exe$/i.test(installerPath));
  const unpackedExecutable = path.join(outDir, 'win-unpacked', 'KodaX Space.exe');
  if (await pathExists(unpackedExecutable)) {
    executables.push(unpackedExecutable);
  }
  for (const executable of executables) {
    const bytes = await fs.readFile(executable);
    if (bytes.indexOf(marker) < 0) {
      fail(`${path.basename(executable)} does not contain the configured application icon`);
    }
    ok(`${path.basename(executable)} contains the configured application icon`);
  }
}

async function findAsarPaths() {
  // electron-builder 把 app.asar 放在不同位置：
  //   Win unpacked:   out/win-unpacked/resources/app.asar
  //   mac unpacked:   out/mac/KodaX Space.app/Contents/Resources/app.asar
  //   universal:      out/mac-universal/KodaX Space.app/Contents/Resources/app.asar
  //   Linux unpacked: out/linux-unpacked/resources/app.asar (arm64: linux-arm64-unpacked)
  const candidates = [
    path.join(outDir, 'win-unpacked', 'resources', 'app.asar'),
    path.join(outDir, 'mac', 'KodaX Space.app', 'Contents', 'Resources', 'app.asar'),
    path.join(outDir, 'mac-arm64', 'KodaX Space.app', 'Contents', 'Resources', 'app.asar'),
    path.join(outDir, 'mac-universal', 'KodaX Space.app', 'Contents', 'Resources', 'app.asar'),
    path.join(outDir, 'linux-unpacked', 'resources', 'app.asar'),
    path.join(outDir, 'linux-arm64-unpacked', 'resources', 'app.asar'),
  ];
  const asarPaths = [];
  for (const candidate of candidates) {
    if (await pathExists(candidate)) asarPaths.push(candidate);
  }
  if (asarPaths.length === 0) {
    fail(`app.asar not found in any expected location (checked: ${candidates.join(', ')})`);
  }
  return asarPaths;
}

async function checkAsarContents(asarPath, hostNativeTarget) {
  ok(`app.asar located at ${asarPath}`);

  const sourceBootIcon = await fs.readFile(path.join(rootDir, 'resources', 'icon.png'));
  const packagedBootIconPath = path.join(path.dirname(asarPath), 'icon.png');
  const packagedBootIcon = await fs.readFile(packagedBootIconPath).catch(() => null);
  if (!packagedBootIcon || !packagedBootIcon.equals(sourceBootIcon)) {
    fail(`Boot splash runtime icon is missing or differs: ${packagedBootIconPath}`);
  }
  ok('Boot splash runtime icon matches resources/icon.png');

  if (asarPath.replace(/\\/g, '/').includes('/win-unpacked/')) {
    const sourceIcon = await fs.readFile(path.join(rootDir, 'resources', 'icon.ico'));
    const packagedIconPath = path.join(path.dirname(asarPath), 'icon.ico');
    const packagedIcon = await fs.readFile(packagedIconPath).catch(() => null);
    if (!packagedIcon || !packagedIcon.equals(sourceIcon)) {
      fail(`Windows BrowserWindow runtime icon is missing or differs: ${packagedIconPath}`);
    }
    ok('Windows BrowserWindow runtime icon matches resources/icon.ico');
  }

  // 用 @electron/asar 的程序化 API 列内容——避免 spawn .cmd 的 Windows EUNKNOWN 坑
  // electron-builder 传递依赖了 @electron/asar
  let files = [];
  try {
    const asar = await import('@electron/asar');
    const list = asar.listPackage(asarPath);
    files = list;
  } catch (err) {
    // fallback：尝试 spawn asar CLI（shell: true on Windows for .cmd 兼容）
    const asarBin = path.join(
      rootDir,
      'node_modules',
      '.bin',
      process.platform === 'win32' ? 'asar.cmd' : 'asar',
    );
    const result = spawnSync(asarBin, ['list', asarPath], {
      encoding: 'utf-8',
      shell: process.platform === 'win32',
    });
    if (result.status !== 0) {
      fail(
        `asar list failed: programmatic (${err.message}) + CLI (status=${result.status}, ` +
          `stderr=${result.stderr || 'empty'})`,
      );
    }
    files = result.stdout.split(/\r?\n/);
  }
  // 跨平台归一化：asar list 在 Windows 上返回 `\dist-electron\main.js`
  const normalized = files.map((f) => f.replace(/\\/g, '/'));
  const normalizedSet = new Set(normalized);
  const resourceRootDir = path.dirname(asarPath);
  const resourceNodeModulesDir = path.join(resourceRootDir, 'node_modules');
  const resourceNodeModuleFiles = (await pathExists(resourceNodeModulesDir))
    ? (await listFilesRecursive(resourceNodeModulesDir)).map((file) => file.replace(/\\/g, '/'))
    : [];
  const physicalResourceSet = new Set(
    resourceNodeModuleFiles.map(
      (file) => `/${path.relative(resourceRootDir, file).replace(/\\/g, '/')}`,
    ),
  );
  const devLinkMarker = '/node_modules/@kodax-ai/kodax/.kodax-space-dev-link';
  if (normalized.some((file) => file === devLinkMarker || file.endsWith(devLinkMarker))) {
    fail('KodaX development staging marker leaked into app.asar');
  }

  let packagedKodax;
  let asar;
  try {
    asar = await import('@electron/asar');
    packagedKodax = JSON.parse(
      asar
        .extractFile(
          asarPath,
          ['node_modules', '@kodax-ai', 'kodax', 'package.json'].join(path.sep),
        )
        .toString('utf8'),
    );
  } catch (error) {
    fail(
      `could not read packaged KodaX metadata: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
  if (packagedKodax.version !== KODAX_VERSION) {
    fail(
      `app.asar contains @kodax-ai/kodax@${packagedKodax.version ?? '(unknown)'}; ` +
        `the root release manifest requires exact ${KODAX_VERSION}`,
    );
  }
  ok(`app.asar contains exact @kodax-ai/kodax@${KODAX_VERSION}`);
  if (hostNativeTarget && packagedKodax.private !== true) {
    fail('Host-only packaged KodaX must be a private local test SDK');
  }
  let packagedRendererHtml;
  try {
    packagedRendererHtml = asar
      .extractFile(asarPath, ['apps', 'desktop', 'dist', 'index.html'].join(path.sep))
      .toString('utf8');
  } catch (error) {
    fail(
      `could not read packaged renderer bootstrap document: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
  if (/boot-splash|boot-spinner|Starting up/.test(packagedRendererHtml)) {
    fail('packaged renderer still contains the retired loading surface');
  }
  if (!/<div id="root"><\/div>/.test(packagedRendererHtml)) {
    fail('packaged renderer bootstrap root is not empty');
  }
  ok('packaged renderer cannot flash the retired loading surface');

  // Traverse every required dependency reachable from the packaged KodaX
  // package using Node's ancestor lookup shape. A similarly named dependency
  // nested under an unrelated package must not satisfy this check. This catches
  // the observed tsx -> get-tsconfig omission and future transitive gaps.
  const kodaxMetadataPath = '/node_modules/@kodax-ai/kodax/package.json';
  const packagedDependencyFiles = new Set([...normalizedSet, ...physicalResourceSet]);
  const metadataQueue = [kodaxMetadataPath];
  const metadataByPath = new Map([[kodaxMetadataPath, packagedKodax]]);
  const visitedMetadata = new Set();
  while (metadataQueue.length > 0) {
    const metadataPath = metadataQueue.shift();
    if (visitedMetadata.has(metadataPath)) continue;
    visitedMetadata.add(metadataPath);
    const metadata = metadataByPath.get(metadataPath);
    for (const dependency of Object.keys(metadata.dependencies ?? {})) {
      const dependencyMetadataPath = resolvePackagedDependencyMetadata(
        packagedDependencyFiles,
        metadataPath,
        dependency,
      );
      if (!dependencyMetadataPath) {
        fail(
          `${metadata.name ?? metadataPath}@${metadata.version ?? '(unknown)'} cannot resolve ` +
            `required dependency ${dependency} from app.asar`,
        );
      }
      if (!metadataByPath.has(dependencyMetadataPath)) {
        try {
          const metadataBytes = normalizedSet.has(dependencyMetadataPath)
            ? asar.extractFile(
                asarPath,
                dependencyMetadataPath.replace(/^\//, '').split('/').join(path.sep),
              )
            : await fs.readFile(
                path.join(resourceRootDir, ...dependencyMetadataPath.replace(/^\//, '').split('/')),
              );
          metadataByPath.set(dependencyMetadataPath, JSON.parse(metadataBytes.toString('utf8')));
        } catch (error) {
          fail(
            `could not read dependency metadata at ${dependencyMetadataPath}: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
      }
      metadataQueue.push(dependencyMetadataPath);
    }
  }
  ok(
    `packaged KodaX required dependency closure is ancestor-resolvable ` +
      `(${visitedMetadata.size} packages)`,
  );

  const required = [
    '/dist-electron/main.js',
    '/dist-electron/preload.js',
    '/dist-electron/session-search-worker.js',
    '/dist-electron/partner-source-extraction-worker.js',
    '/apps/desktop/dist/index.html',
    '/package.json',
  ];
  for (const req of required) {
    if (!normalized.some((f) => f === req || f.endsWith(req))) {
      fail(`required file missing from asar: ${req}`);
    }
    ok(`asar contains ${req}`);
  }

  const sdkPrefix = '/node_modules/@kodax-ai/kodax/';
  verifyKodaxPackageFiles(
    new Set(
      normalized
        .filter((file) => file.startsWith(sdkPrefix))
        .map((file) => file.slice(sdkPrefix.length)),
    ),
  );
  ok('asar contains the KodaX public SDK, v2 Host and runtime sidecars');

  // Builtin skills are loaded from Markdown at runtime. The main files glob
  // intentionally removes package documentation, so verify the dedicated
  // KodaX builtin FileSet restored every shipped skill Markdown resource.
  const kodaxBuiltinSourceDir = path.join(
    rootDir,
    'node_modules',
    '@kodax-ai',
    'kodax',
    'dist',
    'builtin',
  );
  const kodaxBuiltinMarkdownFiles = (await listFilesRecursive(kodaxBuiltinSourceDir)).filter(
    (file) => /\.(?:md|markdown)$/i.test(file),
  );
  if (kodaxBuiltinMarkdownFiles.length === 0) {
    fail(`KodaX ${KODAX_VERSION} SDK contains no builtin skill Markdown resources`);
  }
  for (const sourceFile of kodaxBuiltinMarkdownFiles) {
    const relative = path.relative(kodaxBuiltinSourceDir, sourceFile).replace(/\\/g, '/');
    const req = `/node_modules/@kodax-ai/kodax/dist/builtin/${relative}`;
    if (!normalized.some((file) => file === req || file.endsWith(req))) {
      fail(`KodaX ${KODAX_VERSION} builtin skill resource missing from asar: ${req}`);
    }
  }
  ok(
    `asar contains all ${kodaxBuiltinMarkdownFiles.length} KodaX ${KODAX_VERSION} ` +
      'builtin skill Markdown resources',
  );

  // Space-owned builtins deliberately live beside app.asar, not inside it:
  // external tools must be able to execute their Python/Node/shell scripts and
  // read binary assets through normal filesystem paths. Compare every packaged
  // file against the checked-in integrity lock so broad documentation filters,
  // stale snapshots, or a lost watermark patch cannot silently ship.
  const spaceBuiltinLock = JSON.parse(
    await fs.readFile(path.join(rootDir, 'resources', 'builtin-skills.lock.json'), 'utf8'),
  );
  const packagedSpaceBuiltinRoot = path.join(path.dirname(asarPath), 'builtin-skills');
  const expectedSpaceBuiltinFiles = new Set();
  for (const skill of spaceBuiltinLock.skills ?? []) {
    for (const file of skill.files ?? []) {
      expectedSpaceBuiltinFiles.add(`${skill.name}/${file.path}`);
    }
  }
  const actualSpaceBuiltinFiles = new Set(
    (await listFilesRecursive(packagedSpaceBuiltinRoot)).map((file) =>
      path.relative(packagedSpaceBuiltinRoot, file).replace(/\\/g, '/'),
    ),
  );
  const missingSpaceBuiltinFiles = [...expectedSpaceBuiltinFiles].filter(
    (file) => !actualSpaceBuiltinFiles.has(file),
  );
  const unexpectedSpaceBuiltinFiles = [...actualSpaceBuiltinFiles].filter(
    (file) => !expectedSpaceBuiltinFiles.has(file),
  );
  if (missingSpaceBuiltinFiles.length > 0) {
    fail(`Space builtin resources missing outside asar: ${missingSpaceBuiltinFiles.join(', ')}`);
  }
  if (unexpectedSpaceBuiltinFiles.length > 0) {
    fail(
      `Unexpected Space builtin resources found outside asar: ` +
        unexpectedSpaceBuiltinFiles.join(', '),
    );
  }
  let verifiedSpaceBuiltinFiles = 0;
  for (const skill of spaceBuiltinLock.skills ?? []) {
    for (const file of skill.files ?? []) {
      const packagedFile = path.join(packagedSpaceBuiltinRoot, skill.name, file.path);
      let content;
      try {
        content = await fs.readFile(packagedFile);
      } catch (err) {
        fail(
          `Space builtin resource missing outside asar: ${skill.name}/${file.path} ` +
            `(${err instanceof Error ? err.message : String(err)})`,
        );
      }
      const digest = createHash('sha256').update(content).digest('hex');
      if (content.byteLength !== file.bytes || digest !== file.sha256) {
        fail(`Space builtin resource differs from lock: ${skill.name}/${file.path}`);
      }
      verifiedSpaceBuiltinFiles += 1;
    }
  }
  if (verifiedSpaceBuiltinFiles === 0) {
    fail('resources/builtin-skills.lock.json contains no Space builtin files');
  }
  ok(
    `filesystem resources contain all ${verifiedSpaceBuiltinFiles} locked Space builtin skill files`,
  );

  // Runtime dependency guards: fail the package smoke when dynamic/native
  // modules needed at app startup are missing from asar or app.asar.unpacked.
  // Keyring is loaded dynamically by the packaged main process; keep a hard
  // smoke guard so provider keys do not silently fall back to memory storage.
  const keyringRequired = [
    '/node_modules/@napi-rs/keyring/keytar.js',
    '/node_modules/@napi-rs/keyring/index.js',
    '/node_modules/@napi-rs/keyring/package.json',
  ];
  for (const req of keyringRequired) {
    if (!normalized.some((f) => f === req || f.endsWith(req))) {
      fail(
        `keychain runtime missing from asar: ${req}. ` +
          'Packaged provider keys will fall back to memory only.',
      );
    }
    ok(`asar contains ${req}`);
  }

  const nativePattern = keyringNativePatternForAsar(asarPath);
  const hasKeyringNativeInAsar = normalized.some(
    (f) => /\/node_modules\/@napi-rs\/keyring-[^/]+\/.+\.node$/.test(f) && nativePattern.test(f),
  );
  const unpackedDir = `${asarPath}.unpacked`;
  const unpackedFiles = (await pathExists(unpackedDir))
    ? (await listFilesRecursive(unpackedDir)).map((f) => f.replace(/\\/g, '/'))
    : [];
  const physicalAsrt = path.join(resourceNodeModulesDir, '@anthropic-ai/sandbox-runtime');
  await verifyPackagedKodaxNativeArtifacts(unpackedDir, physicalAsrt, hostNativeTarget);
  // Builtin Skill scripts run under a real `node`, which cannot read app.asar.
  for (const sourceFile of await listFilesRecursive(kodaxBuiltinSourceDir)) {
    const relative = path.relative(kodaxBuiltinSourceDir, sourceFile).replace(/\\/g, '/');
    const req = `/node_modules/@kodax-ai/kodax/dist/builtin/${relative}`;
    if (!unpackedFiles.some((file) => file.endsWith(req))) {
      fail(`KodaX builtin skill file is not unpacked from asar: ${req}`);
    }
  }
  ok('every KodaX builtin skill file is present in app.asar.unpacked');
  const builtinScripts = (await listFilesRecursive(kodaxBuiltinSourceDir)).filter((file) =>
    /\.(?:m?js|cjs)$/.test(file),
  );
  const missingBuiltinPackages = unresolvedBuiltinPackages(
    await Promise.all(builtinScripts.map((file) => fs.readFile(file, 'utf8'))),
    unpackedFiles,
  );
  if (missingBuiltinPackages.length > 0) {
    fail(
      `KodaX builtin skill script packages are not unpacked from asar: ${missingBuiltinPackages.join(', ')}`,
    );
  }
  ok('every package imported by KodaX builtin skill scripts is in app.asar.unpacked');
  const asrtAsarPrefix = '/node_modules/@anthropic-ai/sandbox-runtime/';
  if (normalized.some((file) => file.includes(asrtAsarPrefix))) {
    fail(
      '@anthropic-ai/sandbox-runtime leaked into app.asar. Its platform helpers must be ' +
        'resolved from physical resources/node_modules paths.',
    );
  }
  const requiredPhysicalSandboxFiles = [
    '/node_modules/@anthropic-ai/sandbox-runtime/package.json',
    '/node_modules/@anthropic-ai/sandbox-runtime/dist/index.js',
    '/node_modules/@anthropic-ai/sandbox-runtime/vendor/seccomp/arm64/apply-seccomp',
    '/node_modules/@anthropic-ai/sandbox-runtime/vendor/seccomp/x64/apply-seccomp',
    '/node_modules/@anthropic-ai/sandbox-runtime/vendor/srt-win/arm64/srt-win.exe',
    '/node_modules/@anthropic-ai/sandbox-runtime/vendor/srt-win/x64/srt-win.exe',
    '/node_modules/@anthropic-ai/sandbox-runtime/node_modules/commander/package.json',
    '/node_modules/@pondwader/socks5-server/package.json',
    '/node_modules/node-forge/package.json',
    '/node_modules/zod/package.json',
  ];
  for (const required of requiredPhysicalSandboxFiles) {
    if (!resourceNodeModuleFiles.some((file) => file.endsWith(required))) {
      fail(`sandbox runtime filesystem resource missing: ${required}`);
    }
  }
  if (process.platform === 'linux') {
    const helperArch =
      process.arch === 'arm64' ? 'arm64' : process.arch === 'x64' ? 'x64' : undefined;
    if (!helperArch) {
      fail(`unsupported Linux architecture for sandbox helper verification: ${process.arch}`);
    }
    const applySeccompPath = path.join(
      resourceNodeModulesDir,
      '@anthropic-ai',
      'sandbox-runtime',
      'vendor',
      'seccomp',
      helperArch,
      'apply-seccomp',
    );
    try {
      await fs.access(applySeccompPath, fsConstants.X_OK);
    } catch (error) {
      fail(
        `sandbox runtime helper is not executable: ${applySeccompPath} ` +
          `(${error instanceof Error ? error.message : String(error)})`,
      );
    }
    ok(`ASRT ${helperArch} seccomp helper is executable`);
  }
  ok('ASRT and its runtime dependency chain are physical filesystem resources');
  const asrtProbeRelative = 'dist/sandbox/windows-sandbox-utils.js';
  const sdkAsrt = path.join(
    rootDir,
    'node_modules/@kodax-ai/kodax/node_modules/@anthropic-ai/sandbox-runtime',
  );
  if (
    !readFileSync(path.join(physicalAsrt, asrtProbeRelative)).equals(
      readFileSync(path.join(sdkAsrt, asrtProbeRelative)),
    )
  ) {
    fail('Packaged ASRT WFP probe differs from the exact SDK-bundled repair.');
  }
  ok('physical ASRT WFP probe matches the SDK-bundled repair');
  const hasKeyringNativeUnpacked = unpackedFiles.some(
    (f) => /\/node_modules\/@napi-rs\/keyring-[^/]+\/.+\.node$/.test(f) && nativePattern.test(f),
  );
  if (!hasKeyringNativeInAsar && !hasKeyringNativeUnpacked) {
    fail(
      `current-platform @napi-rs/keyring native binding missing (expected ${nativePattern}). ` +
        'Packaged provider keys will fall back to memory only.',
    );
  }
  if (!hasKeyringNativeUnpacked) {
    fail(
      `@napi-rs/keyring native binding is present but not unpacked from asar (expected ${nativePattern}). ` +
        'Native .node modules must live under app.asar.unpacked.',
    );
  }
  ok('@napi-rs/keyring native binding present in app.asar.unpacked');

  const sqliteRequired = [
    '/node_modules/better-sqlite3/package.json',
    '/node_modules/better-sqlite3/lib/index.js',
    '/node_modules/bindings/package.json',
    '/node_modules/bindings/bindings.js',
    '/node_modules/file-uri-to-path/package.json',
    '/node_modules/file-uri-to-path/index.js',
  ];
  for (const req of sqliteRequired) {
    if (!normalizedSet.has(req)) {
      fail(`better-sqlite3 resolver chain missing from asar: ${req}`);
    }
  }
  const hasSqliteNativeUnpacked = unpackedFiles.some((file) =>
    /\/node_modules\/better-sqlite3\/build\/Release\/better_sqlite3\.node$/.test(file),
  );
  if (!hasSqliteNativeUnpacked) {
    fail(
      'better-sqlite3 native binding is missing from app.asar.unpacked; ' +
        'the packaged main process cannot open its artifact catalog.',
    );
  }
  ok('better-sqlite3 resolver chain and native binding are packaged');

  // yaml's dist/doc files are runtime code. A previous files glob stripped this
  // directory from node_modules and broke packaged startup.
  const yamlComposer = normalized.some((f) =>
    /\/node_modules\/yaml\/dist\/compose\/composer\.js$/.test(f),
  );
  if (yamlComposer) {
    const yamlDoc = normalized.some((f) =>
      /\/node_modules\/yaml\/dist\/doc\/directives\.js$/.test(f),
    );
    if (!yamlDoc) {
      fail(
        'yaml packed but yaml/dist/doc/directives.js missing — runtime doc/ stripped. ' +
          'Check electron-builder.yml files globs do not exclude **/doc/** under node_modules.',
      );
    }
    ok('yaml/dist/doc/directives.js present (runtime doc/ not stripped)');
  }

  // 只有 jest 约定的 __tests__/__mocks__ 才该被排除；它们若出现说明排除 glob 没生效（仅 WARN，体积问题）。
  // 注意：doc/docs/test/example 这类目录现在是“故意保留”的（可能是包的运行时代码），不再当泄漏报警。
  const leaks = normalized.filter((f) => /\/(__tests__|__mocks__)\//.test(f));

  // Terminal runtime: node-pty is required dynamically from the Electron main
  // process. It comes from the desktop workspace, so root-level packaging must
  // explicitly include it and unpack native bits.
  const allPackagedFiles = [...normalized, ...unpackedFiles, ...resourceNodeModuleFiles];
  const hasNodePtyEntrypoint = allPackagedFiles.some((f) =>
    /\/node_modules\/node-pty\/lib\/index\.js$/.test(f),
  );
  if (!hasNodePtyEntrypoint) {
    fail(
      'node-pty JS runtime missing from package. Built-in Terminal will fail ' +
        'with "Cannot find module node-pty".',
    );
  }
  ok('node-pty JS runtime present');

  const nativeFilesystemFiles = [...unpackedFiles, ...resourceNodeModuleFiles];
  for (const pattern of nodePtyRuntimePatternsForAsar(asarPath)) {
    if (!nativeFilesystemFiles.some((f) => pattern.test(f))) {
      fail(
        `node-pty native runtime missing from filesystem resources (expected ${pattern}). ` +
          'Built-in Terminal cannot create a PTY.',
      );
    }
  }
  ok('node-pty native runtime present in filesystem resources');
  if (process.platform !== 'win32') {
    for (const helper of nativeFilesystemFiles.filter((file) =>
      /\/node-pty\/prebuilds\/darwin-(arm64|x64)\/spawn-helper$/.test(file),
    )) {
      if (((await fs.stat(helper)).mode & 0o111) !== 0o111) {
        fail(`node-pty spawn helper is not executable: ${helper}`);
      }
    }
  }

  if (leaks.length > 0) {
    console.warn(
      `[smoke-pack] WARN: ${leaks.length} __tests__/__mocks__ paths leaked into asar (first 5):`,
    );
    leaks.slice(0, 5).forEach((f) => console.warn(`  - ${f}`));
  } else {
    ok('no __tests__/__mocks__ leaked into asar');
  }
}

export function verifyPackagedUpdater({ asarPath, executable = electronBin() }) {
  const marker = 'PACKAGED_UPDATER_PROBE=ok';
  const probeSource = `
const { createRequire } = require('node:module');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
(async () => {
  const fs = require('node:fs');
  const packageRoot = ${JSON.stringify(asarPath)};
  // Require resolution realpaths the resolved entry, and macOS runners expose tmpdir
  // through /var/folders -> /private/var/folders symlinks. Compare under one
  // realpath, or the containment check rejects a legitimately contained fixture.
  const root = fs.realpathSync.native(packageRoot);
  const resolve = createRequire(path.join(packageRoot, 'package.json')).resolve;
  const entry = fs.realpathSync.native(resolve('electron-updater'));
  const relative = path.relative(root, entry);
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('updater resolved outside the packaged app');
  const module = await import(pathToFileURL(entry).href);
  const descriptor = Object.getOwnPropertyDescriptor(module.default ?? module, 'autoUpdater');
  if (typeof descriptor?.get !== 'function') throw new Error('autoUpdater getter is missing');
  process.stdout.write(${JSON.stringify(marker)});
})().catch(error => { console.error(error.message); process.exitCode = 1; });
`;
  // Inspect the real import namespace but do not invoke the lazy getter, check
  // the release feed, download updates, or touch the user's updater cache.
  const result = spawnSync(executable, ['-e', probeSource], {
    encoding: 'utf8',
    timeout: 30_000,
    windowsHide: true,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  });
  if (result.error || result.status !== 0 || !result.stdout?.includes(marker)) {
    throw new Error(
      `packaged updater probe failed: ${result.error?.message ?? (result.stderr || result.stdout || result.status)}`,
    );
  }
}

function checkPackagedSqliteExecutesFromAsar(asarPath) {
  const packageEntry = path.join(asarPath, 'package.json');
  const marker = 'PACKAGED_SQLITE_PROBE=ok';
  const probeSource = `
const { createRequire } = require('node:module');
try {
  const requireFromPackage = createRequire(${JSON.stringify(packageEntry)});
  const Database = requireFromPackage('better-sqlite3');
  const database = new Database(':memory:');
  const result = database.prepare('select 42 as value').get();
  database.close();
  if (result?.value !== 42) throw new Error('unexpected query result');
  if (process.platform === 'darwin') {
    const version = requireFromPackage('esbuild/package.json').version;
    const cli = ${JSON.stringify(path.join(`${asarPath}.unpacked`, 'node_modules', 'esbuild', 'bin', 'esbuild'))};
    const binary = ${JSON.stringify(path.join(`${asarPath}.unpacked`, 'node_modules', '@esbuild'))} + '/darwin-' + process.arch + '/bin/esbuild';
    for (const executable of [cli, binary]) {
      const execFileSync = require('node:child_process').execFileSync;
      const options = { encoding: 'utf8', timeout: 10_000 };
      if (execFileSync(executable, ['--version'], options).trim() !== version) throw new Error('packaged esbuild version mismatch');
      const transformed = execFileSync(executable, ['--loader=ts'], { ...options, input: 'const value: number = 42;' });
      if (!transformed.includes('const value = 42;')) throw new Error('packaged esbuild transform failed');
    }
  }
  process.stdout.write(${JSON.stringify(marker)});
} catch (error) {
  console.error(error instanceof Error ? error.stack : String(error));
  process.exit(1);
}
`;
  const result = spawnSync(electronBin(), ['-e', probeSource], {
    cwd: rootDir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 30_000,
    windowsHide: true,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
    },
  });
  if (result.error) {
    fail(`packaged better-sqlite3 probe could not start: ${result.error.message}`);
  }
  if (result.status !== 0 || !result.stdout.includes(marker)) {
    fail(
      `packaged better-sqlite3 probe failed (status=${result.status}, ` +
        `signal=${result.signal ?? 'none'}): ` +
        `${(result.stderr || result.stdout || 'no output').slice(-4_000)}`,
    );
  }
  ok('better-sqlite3 opens and queries :memory: from packaged app.asar');
  if (process.platform === 'darwin')
    ok('both packaged esbuild entry points execute and transform TypeScript');
}

async function checkPackagedKodaxHost(asarPath) {
  const marker = 'KODAX_ASAR_WORKER_PROBE=';
  const probePath = path.join(__dirname, 'packaged-host-probe.mjs');
  const sdkDist = path.join(asarPath, 'node_modules', '@kodax-ai', 'kodax', 'dist');
  const runProbe = () =>
    spawnSync(
      electronBin(),
      [probePath, sdkDist, KODAX_VERSION, SPACE_VERSION, ...KODAX_PUBLIC_FACADE_FILES],
      {
        cwd: rootDir,
        encoding: 'utf8',
        timeout: 1_100_000,
        windowsHide: true,
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      },
    );
  let result = runProbe();
  // The Windows owner-state rename can briefly race a closing handle. A fresh
  // fixture still has to pass both generations and verify their exact exits.
  if (
    process.platform === 'win32' &&
    result.status !== 0 &&
    /(?:EPERM.*rename|rename.*EPERM)/i.test(`${result.stderr}\n${result.stdout}`)
  ) {
    result = runProbe();
  }
  if (result.error) {
    fail(`packaged KodaX Worker probe could not start: ${result.error.message}`);
  }
  if (result.status !== 0 || !result.stdout.includes(marker)) {
    fail(
      `packaged KodaX Worker probe failed (status=${result.status}, signal=${result.signal ?? 'none'}): ` +
        `${(result.stderr || result.stdout || 'no output').slice(-4_000)}`,
    );
  }
  const proof = JSON.parse(result.stdout.slice(result.stdout.lastIndexOf(marker) + marker.length));
  await fs.writeFile(
    path.join(outDir, 'kodax-runtime-smoke.json'),
    `${JSON.stringify(proof, null, 2)}\n`,
  );
  ok(
    `KodaX ${KODAX_VERSION} packaged workers, note operations, shell and exact Host exit verified across restart`,
  );
}

async function main() {
  const asarPaths = await findAsarPaths();
  let localSdk;
  if (
    process.argv.includes('--allow-local-kodax') &&
    packageLock.packages['node_modules/@kodax-ai/kodax']?.resolved?.startsWith('file:')
  ) {
    localSdk = await assertKodaxReleaseDependencyState(
      rootDir,
      path.join(rootDir, 'node_modules/@kodax-ai/kodax'),
      {
        allowLocalTarball: true,
        targets: await Promise.all(asarPaths.map(packagedFeishuCliTarget)),
      },
    );
  }
  const installers = localSdk && process.argv.includes('--dir') ? [] : await findInstaller();
  for (const installer of installers) {
    await checkSize(installer);
  }
  await checkWindowsExecutableIcons(installers);
  for (const asarPath of asarPaths) {
    await verifyPackagedPartnerLibrary({ asarPath });
    ok('packaged Partner library matches the built archive');
    await checkPackagedFeishuCliResources(asarPath);
    await checkAsarContents(asarPath, localSdk?.hostNativeTarget);
    await verifyArtifactSdkPackage({
      sdkDirectory: path.join(`${asarPath}.unpacked`, 'node_modules', '@kodax-ai', 'kodax'),
      probeRoot: path.dirname(asarPath),
    });
    ok('packaged Artifact SDK exports, worker and exact PNG evidence execute under Node');
    verifyPackagedUpdater({ asarPath });
    ok('packaged updater dependency loads with its CommonJS autoUpdater export');
    checkPackagedSqliteExecutesFromAsar(asarPath);
    await checkPackagedKodaxHost(asarPath);
  }
  console.log('\n[smoke-pack] all checks passed');
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main().catch((err) => {
    console.error('[smoke-pack] uncaught error:', err);
    process.exit(1);
  });
}
