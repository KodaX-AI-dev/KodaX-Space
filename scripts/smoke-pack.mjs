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
import { createHash, randomUUID } from 'node:crypto';
import { resolvePackagedLifecycleHome } from './packaged-lifecycle-home.mjs';
import {
  createPackagedShellProbeToolInput,
  getPackagedShellProbeBackend,
} from './packaged-shell-probe.mjs';
import { verifyArtifactSdkPackage } from './kodax-artifact-package.mjs';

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
  'sdk-experimental-memory.js',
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
    fail(`KodaX native manifest has an invalid ${label} entry`);
  }
  const filePath = path.join(root, entry.file);
  let content;
  try {
    content = await fs.readFile(filePath);
  } catch (error) {
    fail(
      `KodaX native artifact missing outside asar: ${filePath} ` +
        `(${error instanceof Error ? error.message : String(error)})`,
    );
  }
  const digest = createHash('sha256').update(content).digest('hex');
  if (digest !== entry.sha256) {
    fail(`KodaX native artifact hash mismatch: ${filePath}`);
  }
}

async function verifyPackagedKodaxNativeArtifacts(unpackedDir) {
  for (const [directory, platform, arch, textTransactionFile] of KODAX_NATIVE_TARGETS) {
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

async function checkAsarContents(asarPath) {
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
  if (packagedKodax.kodaxRuntimeContracts?.actorSettlementConvergence !== 3) {
    fail('packaged KodaX metadata does not advertise actorSettlementConvergence v3');
  }
  ok('packaged KodaX metadata advertises actorSettlementConvergence v3');
  if (packagedKodax.kodaxRuntimeContracts?.integrationConfigResilience !== 1) {
    fail('packaged KodaX metadata does not advertise integrationConfigResilience v1');
  }
  ok('packaged KodaX metadata advertises integrationConfigResilience v1');
  if (packagedKodax.kodaxRuntimeContracts?.daemonShutdownVerification !== 1) {
    fail('packaged KodaX metadata does not advertise daemonShutdownVerification v1');
  }
  ok('packaged KodaX metadata advertises daemonShutdownVerification v1');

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

  // KodaX's public Runtime facade uses Worker sidecars. The SDK
  // resolves these files relative to its installed dist directory, so an
  // installer that prunes any one of them can pass compilation and fail only
  // when Runtime or a constructed handler first starts.
  const kodaxRuntimeRequired = [
    ...KODAX_PUBLIC_FACADE_FILES.map((file) => `/node_modules/@kodax-ai/kodax/dist/${file}`),
    '/node_modules/@kodax-ai/kodax/dist/constructed-handler-worker.js',
    '/node_modules/@kodax-ai/kodax/dist/semantic-worker.js',
    '/node_modules/@kodax-ai/kodax/dist/script-cell.js',
    '/node_modules/@kodax-ai/kodax/dist/script-worker.cjs',
    // Windows tray "quit completely" and stale-daemon recovery launch this
    // trusted CLI entry in Electron's Node mode after releasing Space's client.
    '/node_modules/@kodax-ai/kodax/dist/kodax_cli.js',
    '/node_modules/@kodax-ai/kodax/dist/provider-capabilities.json',
    '/node_modules/@kodax-ai/kodax/dist/runtime-daemon-schema.json',
    '/node_modules/@kodax-ai/kodax/dist/windows-effect-job-programs.json',
    '/node_modules/@kodax-ai/kodax/scripts/kodax-bin.cjs',
  ];
  for (const req of kodaxRuntimeRequired) {
    if (!normalized.some((f) => f === req || f.endsWith(req))) {
      fail(`KodaX ${KODAX_VERSION} Runtime dependency missing from asar: ${req}`);
    }
    ok(`asar contains ${req}`);
  }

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
  await verifyPackagedKodaxNativeArtifacts(unpackedDir);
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
  const physicalAsrt = path.join(resourceNodeModulesDir, '@anthropic-ai/sandbox-runtime');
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

async function checkKodaxWorkersExecuteFromAsar(asarPath) {
  const runtimeModuleUrl = pathToFileURL(
    path.join(asarPath, 'node_modules', '@kodax-ai', 'kodax', 'dist', 'sdk-runtime.js'),
  ).href;
  const codingModuleUrl = pathToFileURL(
    path.join(asarPath, 'node_modules', '@kodax-ai', 'kodax', 'dist', 'sdk-coding.js'),
  ).href;
  const mediaModuleUrl = pathToFileURL(
    path.join(asarPath, 'node_modules', '@kodax-ai', 'kodax', 'dist', 'sdk-media.js'),
  ).href;
  const sandboxModuleUrl = pathToFileURL(
    path.join(asarPath, 'node_modules', '@kodax-ai', 'kodax', 'dist', 'sdk-sandbox.js'),
  ).href;
  const publicFacadeUrls = KODAX_PUBLIC_FACADE_FILES.map(
    (file) =>
      pathToFileURL(path.join(asarPath, 'node_modules', '@kodax-ai', 'kodax', 'dist', file)).href,
  );
  const marker = 'KODAX_ASAR_WORKER_PROBE=';
  const probeSource = `
import { mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  ensureKodaXRuntime,
  waitForRuntimeDaemonShutdown,
  KODAX_RUNTIME_SDK_CAPABILITIES,
} from ${JSON.stringify(runtimeModuleUrl)};
import { randomUUID } from 'node:crypto';
import { readKodaXClientExits } from ${JSON.stringify(pathToFileURL(path.join(asarPath, 'node_modules', '@kodax-ai', 'kodax', 'dist', 'sdk-client.js')).href)};
import { loadHandler } from ${JSON.stringify(codingModuleUrl)};
import { validateImageBytes } from ${JSON.stringify(mediaModuleUrl)};
import {
  KODAX_ASRT_VERSION,
  doctorKodaXSandbox,
  getKodaXSandboxCapability,
  runKodaXSandboxed,
  setupKodaXSandbox,
} from ${JSON.stringify(sandboxModuleUrl)};

if (process.platform === 'win32') {
  for (const name of Object.keys(process.env)) {
    if (name.toLowerCase() === 'psmodulepath') delete process.env[name];
  }
}
const resolvePackagedLifecycleHome = ${resolvePackagedLifecycleHome.toString()};
const createPackagedShellProbeToolInput = ${createPackagedShellProbeToolInput.toString()};
const getPackagedShellProbeBackend = ${getPackagedShellProbeBackend.toString()};
const isolatedHome = await resolvePackagedLifecycleHome({
  platform: process.platform,
  configuredKodaXHome: process.env.KODAX_HOME?.trim(),
  tmpdir,
  mkdtemp,
  realpath,
  join: path.join,
  dirname: path.dirname,
  resolve: path.resolve,
});
if (isolatedHome.tmpdir !== undefined) process.env.TMPDIR = isolatedHome.tmpdir;
process.env.KODAX_HOME = isolatedHome.kodaxHome;
const ownsHomeDir = isolatedHome.ownsHomeDir;
const homeDir = isolatedHome.homeDir;
let runtime;
let daemonRuntime;
let daemonClientInfo;
let providerServer;
// One Host serves each data root (ADR-075). The lifecycle probe stops and restarts its
// Host while the worker Host stays attached, so it owns a separate root.
const lifecycleHomeDir = path.join(homeDir, 'lifecycle');
const lifecycleConfigHome = path.join(lifecycleHomeDir, '.kodax');
await mkdir(lifecycleHomeDir, { recursive: true });
const workerClientInfo = { name: 'kodax-space-pack-smoke', version: ${JSON.stringify(SPACE_VERSION)}, instanceId: randomUUID(), instanceSecret: randomUUID() + randomUUID() };
const providerName = 'space-pack-shell-probe';
const providerModel = 'space-pack-shell-model';
const providerKeyEnv = 'KODAX_SPACE_PACK_SHELL_PROBE_KEY';
let pendingDaemonShellMarker = '';
function writeProviderChunk(response, chunk) {
  response.write('data: ' + JSON.stringify(chunk) + '\\n\\n');
}
async function startProviderServer() {
  providerServer = createServer((request, response) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const hasToolResult = Array.isArray(body.messages) && body.messages.some(
        (message) => message?.role === 'tool',
      );
      response.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'close',
      });
      const base = {
        id: 'chatcmpl-space-pack-shell',
        object: 'chat.completion.chunk',
        created: Math.floor(Date.now() / 1000),
        model: providerModel,
      };
      if (hasToolResult) {
        writeProviderChunk(response, {
          ...base,
          choices: [{ index: 0, delta: { content: 'done' }, finish_reason: null }],
        });
        writeProviderChunk(response, {
          ...base,
          choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
        });
      } else {
        const command = process.platform === 'win32'
          ? "if ($env:ELECTRON_RUN_AS_NODE) { exit 41 }; [Console]::Out.Write('" + pendingDaemonShellMarker + "')"
          : 'if [ -n "$ELECTRON_RUN_AS_NODE" ]; then exit 41; fi; printf "' + pendingDaemonShellMarker + '"';
        writeProviderChunk(response, {
          ...base,
          choices: [{
            index: 0,
            delta: {
              role: 'assistant',
              tool_calls: [{
                index: 0,
                id: 'call-space-pack-shell',
                type: 'function',
                function: {
                  name: 'bash',
                  arguments: JSON.stringify(createPackagedShellProbeToolInput(command)),
                },
              }],
            },
            finish_reason: null,
          }],
        });
        writeProviderChunk(response, {
          ...base,
          choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
        });
      }
      response.end('data: [DONE]\\n\\n');
    });
  });
  await new Promise((resolve, reject) => {
    providerServer.once('error', reject);
    providerServer.listen({ host: '127.0.0.1', port: 0 }, resolve);
  });
  const address = providerServer.address();
  if (address === null || typeof address === 'string') {
    throw new Error('packaged shell probe provider did not bind a loopback port');
  }
  process.env[providerKeyEnv] = 'space-pack-shell-probe-key';
  return 'http://127.0.0.1:' + address.port + '/v1';
}
async function closeProviderServer() {
  if (!providerServer) return;
  providerServer.closeAllConnections?.();
  await new Promise((resolve) => providerServer.close(resolve));
  providerServer = undefined;
  delete process.env[providerKeyEnv];
}
function shellExecutionContract() {
  return {
    version: 1,
    shell: process.platform === 'win32'
      ? {
          kind: 'powershell',
          executable: path.join(
            process.env.SystemRoot ?? path.join(path.parse(process.execPath).root, 'Windows'),
            'System32',
            'WindowsPowerShell',
            'v1.0',
            'powershell.exe',
          ),
          profile: 'none',
        }
      : { kind: 'bash', executable: '/bin/bash', profile: 'none' },
    environment: {
      inherit: 'filtered',
      ...(process.platform === 'win32' ? { windowsPath: 'registry' } : {}),
    },
    cache: { ttlMs: 30_000, refreshToken: 'space-pack-shell-probe' },
    probeTimeoutMs: 60_000,
  };
}
async function configureProbeProvider(runtime, providerBaseUrl) {
  await runtime.catalog.upsertCustomProvider({
    name: providerName,
    protocol: 'openai',
    baseUrl: providerBaseUrl,
    apiKeyEnv: providerKeyEnv,
    model: providerModel,
    reasoning: 'none',
  });
}
async function runDaemonShellProbe(runtime, marker) {
  pendingDaemonShellMarker = marker;
  // Scope the probe workspace to a dedicated directory that is disjoint from
  // the Runtime home so no derived read policy targets the SDK's protected
  // native text state (darwin refuses such policies).
  const daemonProbeWorkDir = path.join(homeDir, 'daemon-probe-work');
  await mkdir(daemonProbeWorkDir, { recursive: true });
  const session = await runtime.sessions.create({
    title: 'Packaged daemon Shell probe',
    projectPath: daemonProbeWorkDir,
    surface: 'space-desktop',
    tag: 'code',
  });
  const contract = shellExecutionContract();
  await runtime.sessions.updateSettings(session.id, {
    provider: providerName,
    model: providerModel,
    permissionMode: 'accept-edits',
    executionCwd: daemonProbeWorkDir,
    shellExecution: contract,
    agentMode: 'sa',
  });
  const events = [];
  const permissionFailures = [];
  const subscription = runtime.events.subscribe({ sessionId: session.id }, (event) => {
    events.push(event);
    if (event.type === 'permission.requested' && typeof event.payload?.id === 'string') {
      runtime.permissions.respond(
        event.payload.id,
        { type: 'allow_once' },
        { runId: event.runId },
      ).catch((error) => permissionFailures.push(error));
    }
  });
  await subscription.ready;
  try {
    const handle = await runtime.runs.start({
      sessionId: session.id,
      prompt: 'Execute the exact marker command once, then finish.',
      options: {
        provider: providerName,
        model: providerModel,
        agentMode: 'sa',
        maxIter: 2,
        context: {
          gitRoot: daemonProbeWorkDir,
          executionCwd: daemonProbeWorkDir,
          shellExecution: contract,
        },
      },
    });
    const completed = await handle.result;
    if (permissionFailures.length > 0) throw permissionFailures[0];
    const sandboxUpdates = events
      .filter((event) => event.type === 'tool.sandbox')
      .map((event) => event.payload?.update);
    const shellBackend = getPackagedShellProbeBackend(sandboxUpdates);
    const finishedToolContent = events
      .filter(
        (event) => event.type === 'tool.finished' && event.payload?.result?.name === 'bash',
      )
      .map((event) => event.payload.result.content)
      .join('\\n');
    const markerSeen = finishedToolContent.includes(marker);
    const exitedCleanly = finishedToolContent.includes('Exit: 0');
    const inheritedElectronEnv = finishedToolContent.includes('Exit: 41');
    const toolReportedError = finishedToolContent.includes('[Error]');
    if (
      completed.phase !== 'completed' ||
      shellBackend === undefined ||
      !markerSeen ||
      !exitedCleanly ||
      inheritedElectronEnv ||
      toolReportedError
    ) {
      throw new Error(
        'packaged daemon Shell probe failed: ' +
          JSON.stringify({
            transcript: JSON.stringify({ completed, events }).slice(-2_000),
            phase: completed.phase,
            shellBackend,
            sandboxUpdates,
            finishedToolContent,
            markerSeen,
            exitedCleanly,
            inheritedElectronEnv,
            toolReportedError,
          }),
      );
    }
    return shellBackend;
  } finally {
    subscription.close();
  }
}
function daemonRequirements() {
  return {
    daemonManagement: 1,
    daemonOrphanExit: 1,
    actorSettlementConvergence: 3,
    crashOutcomeModel: 2,
    managedRunDurability: 1,
    runtimeEventCoalescing: 1,
    sharedSessionSettings: 2,
    sandboxRuntime: 11,
    productClient: 1,
    productHistoryBoundaries: 1,
    productHistoryLocation: 2,
    productHistoryTurnResolution: 2,
    productExitControl: 1,
    ...(process.platform === 'win32' ? { daemonShutdownVerification: 1 } : {}),
    integrationConfigResilience: 1,
    runtimeAutoModeGuardrail: 6,
  };
}
function createDaemonProbeRuntime(clientName) {
  daemonClientInfo = { name: clientName, version: ${JSON.stringify(SPACE_VERSION)}, instanceId: randomUUID(), instanceSecret: randomUUID() + randomUUID() };
  return ensureKodaXRuntime({
    homeDir: lifecycleHomeDir,
    sessionsDir: path.join(homeDir, 'daemon-sessions'),
    daemonOrphanExitMs: 1_000,
    requirements: daemonRequirements(),
    clientInfo: daemonClientInfo,
  });
}
async function settleProbeClientExit({
  runtime,
  clientInfo = daemonClientInfo,
  homeDir: probeHomeDir = homeDir,
  configHome = process.env.KODAX_HOME,
}) {
  const requestId = randomUUID();
  const identity = runtime.identity;
  let receipt = await runtime.lifecycle.requestExit({ requestId, shutdownHost: true });
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (receipt.cleanup.state === 'succeeded' && receipt.host.state === 'succeeded') {
      if (receipt.runtimeId !== identity.runtimeId || receipt.host.owner?.runtimeId !== identity.runtimeId || receipt.host.replacementRunning === true)
        throw new Error('Packaged SDK exit owner changed or a replacement is running.');
      const stopped = await waitForRuntimeDaemonShutdown({ configHome,
        owner: receipt.host.owner, timeoutMs: 20_000 });
      if (stopped.status !== 'succeeded') throw new Error('Packaged Host shutdown unverified: ' + JSON.stringify(stopped));
      await runtime.close();
      return { status: 'clean', receipt };
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
    try {
      receipt = await runtime.lifecycle.readExit(requestId) ?? receipt;
    } catch (error) {
      const offline = (await readKodaXClientExits({ homeDir: probeHomeDir, clientInfo })).find((item) => item.requestId === requestId);
      if (!offline) throw error;
      receipt = offline;
    }
  }
  throw new Error('Packaged SDK exit is not verified: ' + JSON.stringify(receipt));
}
try {
  await Promise.all(${JSON.stringify(publicFacadeUrls)}.map((moduleUrl) => import(moduleUrl)));
  // Exercise the lazy decoder Worker and its WASM from the actual archive.
  // An unavailable decoder returns unverified, which must fail this release probe.
  const validImage = await validateImageBytes(Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    'base64',
  ));
  const corruptImage = await validateImageBytes(Buffer.from(
    'ffd8ffe000104a46494600010100000100010000ffe10008457869660000ffd9', 'hex',
  ));
  if (validImage.status !== 'valid' || validImage.mediaType !== 'image/png' || corruptImage.status !== 'invalid') {
    throw new Error('packaged image decoder failed: ' + JSON.stringify({ validImage, corruptImage }));
  }
  const sandboxCapability = getKodaXSandboxCapability();
  if (
    sandboxCapability.version !== 11 ||
    sandboxCapability.asrtVersion !== KODAX_ASRT_VERSION ||
    sandboxCapability.unavailableBehavior !== 'structured-no-execution' ||
    sandboxCapability.ordinaryCallsTriggerSetup !== false ||
    sandboxCapability.permissionFallback !== 'normal-permission-policy' ||
    sandboxCapability.trustedTextAuthority !== 'host-transaction' ||
    sandboxCapability.windowsShellAuthority !== 'native-token-job-v2' ||
    sandboxCapability.commandLifetimeFilesystemLease !== false
  ) {
    throw new Error(
      'packaged sandbox facade is not fail-closed: ' + JSON.stringify(sandboxCapability),
    );
  }
  const sandboxDoctor = process.platform === 'win32' && ownsHomeDir
    ? await setupKodaXSandbox()
    : await doctorKodaXSandbox({ refresh: true });
  const sandboxPathFailure = sandboxDoctor.diagnostics.find((diagnostic) =>
    /(?:(?:ENOENT|EACCES|EPERM).*(?:srt-win|apply-seccomp)|(?:srt-win|apply-seccomp).*(?:ENOENT|EACCES|EPERM)|app\\.asar.*(?:srt-win|apply-seccomp|vendor)|(?:srt-win|apply-seccomp|vendor).*app\\.asar)/i.test(
      diagnostic,
    ),
  );
  if (sandboxPathFailure) {
    throw new Error(
      'packaged sandbox runtime resolved a non-physical helper path: ' + sandboxPathFailure,
    );
  }
  if (process.platform === 'win32' && !sandboxDoctor.ready) {
    throw new Error(
      'packaged Windows sandbox is not ready: ' + JSON.stringify(sandboxDoctor.diagnostics),
    );
  }
  let directSandboxProbe;
  if (sandboxDoctor.ready) {
    const sandboxMarker = 'KODAX_ASAR_SANDBOX_PROBE=ok';
    // Scope the explicit policy to a dedicated work directory that is disjoint
    // from the Runtime home: a read policy targeting the home itself also
    // targets the SDK's protected native text state, which darwin refuses.
    const sandboxProbeWorkDir = path.join(homeDir, 'sandbox-probe-work');
    await mkdir(sandboxProbeWorkDir, { recursive: true });
    const command =
      process.platform === 'win32'
        ? path.join(
            process.env.SystemRoot ?? path.join(path.parse(process.execPath).root, 'Windows'),
            'System32',
            'WindowsPowerShell',
            'v1.0',
            'powershell.exe',
          )
        : '/bin/sh';
    const args =
      process.platform === 'win32'
        ? ['-NoProfile', '-NonInteractive', '-Command', "[Console]::Out.Write('" + sandboxMarker + "')"]
        : ['-c', 'printf ' + sandboxMarker];
    directSandboxProbe = await runKodaXSandboxed({
      command,
      args,
      cwd: sandboxProbeWorkDir,
      filesystem: { allowRead: [sandboxProbeWorkDir], allowWrite: [sandboxProbeWorkDir] },
      network: { mode: 'deny' },
      inheritEnvironment: true,
      timeoutMs: 30_000,
    });
    if (
      directSandboxProbe.status !== 'completed' ||
      directSandboxProbe.exitCode !== 0 ||
      directSandboxProbe.sandboxed !== true ||
      directSandboxProbe.stdout !== sandboxMarker ||
      directSandboxProbe.stderr !== ''
    ) {
      throw new Error(
        'packaged sandbox command probe failed: ' + JSON.stringify(directSandboxProbe),
      );
    }
  }
  runtime = await ensureKodaXRuntime({
    homeDir,
    daemonOrphanExitMs: 1_000,
    sessionsDir: path.join(homeDir, 'sessions'),
    clientInfo: workerClientInfo,
  });
  const created = await runtime.sessions.create({
    title: 'Packaged Runtime compatibility probe',
    projectPath: process.cwd(),
    surface: 'space-desktop',
  });
  const loaded = await runtime.sessions.load(created.id);
  const handler = await loadHandler(
    { name: 'pack-worker-check', version: '1.0.0', cwd: homeDir },
    {
      kind: 'script',
      language: 'javascript',
      code: "import { isMainThread } from 'node:worker_threads'; export async function handler() { return String(isMainThread); }",
    },
    { tools: [] },
    { timeoutMs: 5_000 },
  );
  const handlerResult = await handler({}, {
    backups: new Map(),
    executionCwd: homeDir,
  });
  if (KODAX_RUNTIME_SDK_CAPABILITIES?.daemonOrphanExit !== 1) {
    throw new Error('packaged SDK does not advertise daemonOrphanExit v1 before auto-start');
  }
  if (KODAX_RUNTIME_SDK_CAPABILITIES?.actorSettlementConvergence !== 3) {
    throw new Error(
      'packaged SDK does not advertise actorSettlementConvergence v3 before auto-start',
    );
  }
  if (KODAX_RUNTIME_SDK_CAPABILITIES?.daemonShutdownVerification !== 1) {
    throw new Error(
      'packaged SDK does not advertise daemonShutdownVerification v1 before auto-start',
    );
  }
  if (KODAX_RUNTIME_SDK_CAPABILITIES?.productClient !== 1) {
    throw new Error('packaged SDK does not advertise productClient v1 before auto-start');
  }
  if (KODAX_RUNTIME_SDK_CAPABILITIES?.conversationHistory !== 2) {
    throw new Error('packaged SDK does not advertise conversationHistory v2 before auto-start');
  }
  if (KODAX_RUNTIME_SDK_CAPABILITIES?.crashOutcomeModel !== 2) {
    throw new Error('packaged SDK does not advertise crashOutcomeModel v2 before auto-start');
  }
  if (KODAX_RUNTIME_SDK_CAPABILITIES?.sandboxRuntime !== 11) {
    throw new Error('packaged SDK does not advertise sandboxRuntime v11 before auto-start');
  }
  if (KODAX_RUNTIME_SDK_CAPABILITIES?.runtimeAutoModeGuardrail !== 6) {
    throw new Error(
      'packaged SDK does not advertise runtimeAutoModeGuardrail v6 before auto-start',
    );
  }
  if (KODAX_RUNTIME_SDK_CAPABILITIES?.sharedSessionSettings !== 2) {
    throw new Error('packaged SDK does not advertise sharedSessionSettings v2 before auto-start');
  }
  // Ordinary Bash must also execute through the SDK permission fallback when
  // doctor is unavailable; a direct sandbox probe is the only readiness-gated path.
  const providerBaseUrl = await startProviderServer();
  daemonRuntime = await createDaemonProbeRuntime('kodax-space-pack-lifecycle-smoke');
  const cancellation = daemonRuntime.capabilities?.sessionCancellation;
  if (cancellation?.version !== 1 || cancellation.durableFrontier !== true) {
    throw new Error('packaged daemon does not support sessionCancellation v1 durableFrontier');
  }
  if (daemonRuntime.capabilities?.toolInvocation?.version !== 1) {
    throw new Error('packaged daemon does not support toolInvocation v1');
  }
  const lifecycle = daemonRuntime.capabilities?.runLifecycleControl;
  if (
    lifecycle?.version !== 1 ||
    lifecycle?.structuredStopReceipt !== true ||
    lifecycle?.protocolCancellation !== true ||
    lifecycle?.responseAcknowledgement !== true
  ) {
    throw new Error(
      'packaged daemon does not support runLifecycleControl v1: ' +
        JSON.stringify(daemonRuntime.capabilities?.runLifecycleControl),
    );
  }
  const daemonOrphanExit = daemonRuntime.capabilities?.daemonOrphanExit;
  if (
    typeof daemonOrphanExit !== 'object' ||
    daemonOrphanExit === null ||
    daemonOrphanExit.version !== 1
  ) {
    throw new Error(
      'packaged daemon did not negotiate daemonOrphanExit v1: ' +
        JSON.stringify(daemonOrphanExit),
    );
  }
  if (process.platform === 'win32') {
    const shutdownVerification = daemonRuntime.capabilities?.daemonShutdownVerification;
    if (
      typeof shutdownVerification !== 'object' ||
      shutdownVerification === null ||
      shutdownVerification.version !== 1
    ) {
      throw new Error(
        'packaged daemon did not negotiate daemonShutdownVerification v1: ' +
          JSON.stringify(shutdownVerification),
      );
    }
  }
  const productHistory = daemonRuntime.capabilities?.productHistoryBoundaries;
  if (productHistory?.version !== 1 || daemonRuntime.capabilities?.productExitControl?.version !== 1)
    throw new Error('packaged daemon did not negotiate public history and exit contracts');
  if (
    daemonRuntime.capabilities?.productHistoryLocation?.version !== 2 ||
    daemonRuntime.capabilities?.productHistoryTurnResolution?.version !== 2
  )
    throw new Error('packaged daemon did not negotiate history contract v2');
  const daemonSandboxRuntime = daemonRuntime.capabilities?.sandboxRuntime;
  if (
    typeof daemonSandboxRuntime !== 'object' ||
    daemonSandboxRuntime === null ||
    daemonSandboxRuntime.version !== 11
  ) {
    throw new Error(
      'packaged daemon did not negotiate sandboxRuntime v11: ' +
        JSON.stringify(daemonSandboxRuntime),
    );
  }
  const journalSession = await daemonRuntime.sessions.create({
    title: 'Packaged Session current-view probe',
    projectPath: homeDir,
    surface: 'space-desktop',
    tag: 'code',
  });
  const journalObservation = await daemonRuntime.sessions.observe(journalSession.id, () => {});
  const journalCursor = { sessionId: journalObservation.snapshot.session.id, seq: journalObservation.snapshot.seq };
  journalObservation.close();
  if (
    journalCursor.sessionId !== journalSession.id ||
    !Number.isSafeInteger(journalCursor.seq) ||
    journalCursor.seq < 0
  ) {
    throw new Error(
      'packaged daemon returned an invalid Session cursor: ' + JSON.stringify(journalCursor),
    );
  }
  await configureProbeProvider(daemonRuntime, providerBaseUrl);
  const firstDaemonShellBackend = await runDaemonShellProbe(
    daemonRuntime,
    'KODAX_DAEMON_SHELL_PROBE_1=ok',
  );
  const management = await daemonRuntime.daemon.inspect();
  if (
    management.integrations?.state !== 'healthy' ||
    management.integrations.domains.length !== 3
  ) {
    throw new Error(
      'packaged daemon did not expose healthy integration state: ' +
        JSON.stringify(management.integrations),
    );
  }
  if (!management.preflight.canStop) {
    throw new Error(
      'packaged lifecycle probe daemon is not safely stoppable: ' +
        management.preflight.blockers.join(','),
    );
  }
  const firstExitSettlement = await settleProbeClientExit({
    homeDir: lifecycleHomeDir,
    configHome: lifecycleConfigHome,
    runtime: daemonRuntime,
  });
  if (firstExitSettlement.status !== 'clean') {
    throw new Error(
      'packaged lifecycle probe did not exit cleanly: ' +
        JSON.stringify(firstExitSettlement),
    );
  }
  daemonRuntime = undefined;
  let restartedRuntimeExitSettlement;
  daemonRuntime = await createDaemonProbeRuntime('kodax-space-pack-restart-smoke');
  await configureProbeProvider(daemonRuntime, providerBaseUrl);
  const restartedDaemonShellBackend = await runDaemonShellProbe(
    daemonRuntime,
    'KODAX_DAEMON_SHELL_PROBE_2=ok',
  );
  const restartedManagement = await daemonRuntime.daemon.inspect();
  if (!restartedManagement.preflight.canStop) {
    throw new Error(
      'restarted packaged lifecycle probe daemon is not safely stoppable: ' +
        restartedManagement.preflight.blockers.join(','),
    );
  }
  const restartedExitSettlement = await settleProbeClientExit({
    homeDir: lifecycleHomeDir,
    configHome: lifecycleConfigHome,
    runtime: daemonRuntime,
  });
  if (restartedExitSettlement.status !== 'clean') {
    throw new Error(
      'restarted packaged lifecycle probe did not exit cleanly: ' +
        JSON.stringify(restartedExitSettlement),
    );
  }
  restartedRuntimeExitSettlement = restartedExitSettlement.status;
  daemonRuntime = undefined;
  const result = {
    version: runtime.identity.version,
    mode: runtime.identity.mode,
    isolation: runtime.identity.isolation,
    workerThreadId: runtime.identity.workerThreadId,
    sessionRoundTrip: loaded.id === created.id,
    constructedHandlerIsMainThread: handlerResult,
    daemonOrphanExit: daemonOrphanExit.version,
    daemonSandboxRuntime: daemonSandboxRuntime.version,
    productHistoryBoundaries: productHistory.version,
    sessionCursorValid: true,
    integrationHealth: management.integrations.state,
    runtimeExitSettlement: firstExitSettlement.status,
    restartedRuntimeExitSettlement,
    sandboxVersion: sandboxCapability.version,
    sandboxUnavailableBehavior: sandboxCapability.unavailableBehavior,
    sandboxPermissionFallback: sandboxCapability.permissionFallback,
    sandboxDoctorReady: sandboxDoctor.ready,
    sandboxDoctorDiagnostics: sandboxDoctor.diagnostics.length,
    sandboxCommandExecuted: directSandboxProbe?.status === 'completed',
    firstDaemonShellBackend,
    restartedDaemonShellBackend,
  };
  if (
    result.version !== ${JSON.stringify(KODAX_VERSION)} ||
    result.mode !== 'daemon' ||
    result.isolation !== 'process' ||
    !result.sessionRoundTrip ||
    result.constructedHandlerIsMainThread !== 'false' ||
    result.daemonOrphanExit !== 1 ||
    result.daemonSandboxRuntime !== 11 ||
    result.productHistoryBoundaries !== 1 ||
    !result.sessionCursorValid ||
    result.integrationHealth !== 'healthy' ||
    result.runtimeExitSettlement !== 'clean' ||
    result.restartedRuntimeExitSettlement !== 'clean' ||
    result.sandboxVersion !== 11 ||
    result.sandboxUnavailableBehavior !== 'structured-no-execution' ||
    result.sandboxPermissionFallback !== 'normal-permission-policy' ||
    (result.sandboxDoctorReady && !result.sandboxCommandExecuted) ||
    ![sandboxCapability.backend, 'normal-permission-policy'].includes(result.firstDaemonShellBackend) ||
    ![sandboxCapability.backend, 'normal-permission-policy'].includes(result.restartedDaemonShellBackend)
  ) {
    throw new Error('unexpected packaged Worker result: ' + JSON.stringify(result));
  }
  await settleProbeClientExit({ runtime, clientInfo: workerClientInfo });
  runtime = undefined;
  await closeProviderServer();
  await rm(ownsHomeDir ? homeDir : lifecycleHomeDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  await new Promise((resolve) => {
    process.stdout.write(${JSON.stringify(marker)} + JSON.stringify(result), resolve);
  });
  // loadHandler intentionally keeps its Worker cached for reuse. This probe is
  // a disposable process, so terminate it after the result has been flushed.
  process.exit(0);
} catch (error) {
  let daemonBootstrapTail = '';
  try {
    const bootstrapLog = await readFile(
      path.join(
        lifecycleConfigHome,
        'runtime',
        'daemon',
        'default',
        'bootstrap.log',
      ),
      'utf8',
    );
    daemonBootstrapTail = bootstrapLog
      .slice(-8_000)
      .replace(/(bearer\\s+)[^\\s"']+/gi, '$1[REDACTED]')
      .replace(
        /((?:api[_-]?key|authorization|token|secret|password)\\s*[:=]\\s*)[^\\s"']+/gi,
        '$1[REDACTED]',
      );
  } catch {
    daemonBootstrapTail = '';
  }
  if (daemonRuntime) {
    try {
      const cleanupSettlement = await settleProbeClientExit({
        homeDir: lifecycleHomeDir,
        configHome: lifecycleConfigHome,
        runtime: daemonRuntime,
      });
      if (cleanupSettlement.status === 'blocked') {
        console.error(
          'KODAX_PACK_SMOKE_SETTLEMENT_CLEANUP_BLOCKED=' +
            JSON.stringify(cleanupSettlement),
        );
      }
    } catch (cleanupError) {
      console.error(
        'KODAX_PACK_SMOKE_SETTLEMENT_CLEANUP_FAILED=' +
          (cleanupError instanceof Error ? cleanupError.stack : String(cleanupError)),
      );
    }
    try {
      await daemonRuntime.close();
    } catch (closeError) {
      console.error(
        'KODAX_PACK_SMOKE_RUNTIME_CLOSE_FAILED=' +
          (closeError instanceof Error ? closeError.stack : String(closeError)),
      );
    }
    daemonRuntime = undefined;
  }
  if (runtime) {
    try { await settleProbeClientExit({ runtime, clientInfo: workerClientInfo }); }
    catch (cleanupError) { console.error('KODAX_PACK_SMOKE_WORKER_CLEANUP_FAILED=' + String(cleanupError)); }
    try { await runtime.close(); }
    catch (closeError) { console.error('KODAX_PACK_SMOKE_WORKER_CLOSE_FAILED=' + String(closeError)); }
  }
  await closeProviderServer().catch(() => undefined);
  if (ownsHomeDir) console.error('KODAX_PACK_SMOKE_HOME_RETAINED=' + homeDir);
  if (daemonBootstrapTail) {
    console.error('KODAX_DAEMON_BOOTSTRAP_TAIL\\n' + daemonBootstrapTail);
  }
  console.error(error instanceof Error ? error.stack : String(error));
  process.exit(1);
}
`;

  // A real module entry avoids leaking --input-type=module into SDK eval Workers.
  const probePath = path.join(outDir, `.kodax-worker-probe-${randomUUID()}.mjs`);
  await fs.writeFile(probePath, probeSource, { flag: 'wx' });
  const runProbe = () =>
    spawnSync(electronBin(), [probePath], {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 1_100_000,
      windowsHide: true,
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
      },
    });
  let result;
  try {
    result = runProbe();
    const probeOutput = `${result.stderr || ''}\n${result.stdout || ''}`;
    if (
      process.platform === 'win32' &&
      result.status !== 0 &&
      /(?:EPERM.*rename|rename.*EPERM)/i.test(probeOutput)
    ) {
      // Windows file-handle release can race the daemon's atomic owner-state
      // rename when the packaged probe exits. Retry the disposable smoke probe;
      // this does not alter Runtime behavior or weaken the ownership contract.
      result = runProbe();
    }
  } finally {
    await fs.rm(probePath, { force: true });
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
  ok(`KodaX ${KODAX_VERSION} Runtime and constructed-handler Workers execute from packaged asar`);
}

async function main() {
  const installers = await findInstaller();
  for (const installer of installers) {
    await checkSize(installer);
  }
  await checkWindowsExecutableIcons(installers);
  for (const asarPath of await findAsarPaths()) {
    await verifyPackagedPartnerLibrary({ asarPath });
    ok('packaged Partner library matches the built archive');
    await checkPackagedFeishuCliResources(asarPath);
    await checkAsarContents(asarPath);
    await verifyArtifactSdkPackage({
      sdkDirectory: path.join(`${asarPath}.unpacked`, 'node_modules', '@kodax-ai', 'kodax'),
      probeRoot: path.dirname(asarPath),
    });
    ok('packaged Artifact SDK exports, worker and exact PNG evidence execute under Node');
    verifyPackagedUpdater({ asarPath });
    ok('packaged updater dependency loads with its CommonJS autoUpdater export');
    checkPackagedSqliteExecutesFromAsar(asarPath);
    await checkKodaxWorkersExecuteFromAsar(asarPath);
  }
  console.log('\n[smoke-pack] all checks passed');
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main().catch((err) => {
    console.error('[smoke-pack] uncaught error:', err);
    process.exit(1);
  });
}
