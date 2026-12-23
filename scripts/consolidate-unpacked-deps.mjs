// Consolidate physical pure-JS packages shipped outside app.asar into single-file
// esbuild bundles so Windows NSIS extraction / Portable startup does not write
// thousands of tiny loose .js files scanned individually by Windows Defender.
//
// Electron itself continues reading untouched packages directly from app.asar;
// this module only optimizes:
//   1. Real-Node packages staged into resources/app.asar.unpacked/node_modules/
//      (for Artifact workers & Builtin Skill scripts running under real `node`).
//   2. Pure-JS ASRT dependencies already copied into resources/node_modules/.
//   3. Duplicate Windows node-pty build/Release/conpty binaries when prebuilds exist.

import { existsSync, readFileSync } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';

const LICENSE_FILE_RE = /^(?:LICENSE|LICENCE|NOTICE|COPYING|PATENTS)(?:\.[^/\\]+)?$/i;
const VALID_JS_IDENT_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const JS_RESERVED_WORDS = new Set([
  'await',
  'break',
  'case',
  'catch',
  'class',
  'const',
  'continue',
  'debugger',
  'default',
  'delete',
  'do',
  'else',
  'enum',
  'export',
  'extends',
  'false',
  'finally',
  'for',
  'function',
  'if',
  'implements',
  'import',
  'in',
  'instanceof',
  'interface',
  'let',
  'new',
  'null',
  'package',
  'private',
  'protected',
  'public',
  'return',
  'static',
  'super',
  'switch',
  'this',
  'throw',
  'true',
  'try',
  'typeof',
  'var',
  'void',
  'while',
  'with',
  'yield',
]);
const ESM_REQUIRE_BANNER =
  "import { createRequire as __spaceCreateRequire } from 'node:module';\n" +
  'const require = __spaceCreateRequire(import.meta.url);\n';

// Pure-JS packages imported by real-Node scripts in @kodax-ai/kodax/dist/{artifacts,builtin}.
const UNPACKED_REAL_NODE_SPECS = [
  { name: 'yaml', cjs: './dist/index.js', extraCjs: { './util': './dist/util.js' } },
  { name: 'fflate', esm: './esm/index.mjs', cjs: './lib/node.cjs', aliases: ['./node'] },
  { name: 'jszip', cjs: './lib/index.js' },
  { name: 'pngjs', cjs: './lib/png.js' },
  { name: 'fast-xml-parser', esm: './src/fxp.js', cjs: './lib/fxp.cjs' },
  {
    name: 'pptxgenjs',
    esm: './dist/pptxgen.es.js',
    cjs: './dist/pptxgen.cjs.js',
    external: ['jszip'],
  },
];

// Pure-JS ASRT runtime dependencies copied via extraResources into resources/node_modules/.
const EXTRA_RESOURCE_SPECS = [
  {
    relTarget: 'zod',
    source: 'node_modules/@kodax-ai/kodax/node_modules/zod',
    esm: './index.js',
    cjs: './index.cjs',
  },
  {
    relTarget: 'node-forge',
    source: 'node_modules/@kodax-ai/kodax/node_modules/node-forge',
    cjs: './lib/index.js',
  },
  {
    relTarget: '@anthropic-ai/sandbox-runtime/node_modules/commander',
    source:
      'node_modules/@kodax-ai/kodax/node_modules/@anthropic-ai/sandbox-runtime/node_modules/commander',
    cjs: './index.js',
    esm: './esm.mjs',
    esmOutFile: 'esm.mjs',
    esmSubpath: './esm.mjs',
  },
];

function resolvePackageSourceDir(pkgName, searchRoots) {
  const parts = pkgName.split('/');
  for (const root of searchRoots) {
    const candidate = path.join(root, ...parts);
    if (existsSync(path.join(candidate, 'package.json'))) return candidate;
  }
  throw new Error(`[consolidate] could not locate source package ${pkgName}`);
}

async function copyLicenseFiles(srcDir, destDir) {
  for (const entry of await readdir(srcDir, { withFileTypes: true })) {
    if (entry.isFile() && LICENSE_FILE_RE.test(entry.name)) {
      await copyFile(path.join(srcDir, entry.name), path.join(destDir, entry.name));
    }
  }
}

async function discoverCjsNamedExports(entryFilePath) {
  const isValidExport = (key) =>
    key !== 'default' &&
    key !== '__esModule' &&
    VALID_JS_IDENT_RE.test(key) &&
    !JS_RESERVED_WORDS.has(key);
  try {
    const mod = await import(pathToFileURL(entryFilePath).href);
    return Object.keys(mod).filter(isValidExport);
  } catch {
    try {
      const loaded = createRequire(import.meta.url)(entryFilePath);
      if (loaded && (typeof loaded === 'object' || typeof loaded === 'function')) {
        return Object.keys(loaded).filter(isValidExport);
      }
    } catch {
      return [];
    }
  }
  return [];
}

async function buildCjsBundle({ entryFile, outFile, external, nodePaths }) {
  await mkdir(path.dirname(outFile), { recursive: true });
  await esbuild.build({
    entryPoints: [entryFile],
    outfile: outFile,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    minify: true,
    legalComments: 'none',
    sourcemap: false,
    external,
    nodePaths,
    logLevel: 'error',
  });
  const namedExports = await discoverCjsNamedExports(entryFile);
  if (namedExports.length > 0) {
    const code = await readFile(outFile, 'utf8');
    await writeFile(outFile, `${code}\n0 && (module.exports = { ${namedExports.join(', ')} });\n`);
  }
}

async function buildEsmBundle({ entryFile, outFile, external, nodePaths }) {
  await mkdir(path.dirname(outFile), { recursive: true });
  await esbuild.build({
    entryPoints: [entryFile],
    outfile: outFile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    minify: true,
    legalComments: 'none',
    sourcemap: false,
    external,
    nodePaths,
    logLevel: 'error',
  });
  const code = await readFile(outFile, 'utf8');
  if (/\b__require\b|\btypeof require\b/.test(code) && !code.includes('__spaceCreateRequire')) {
    await writeFile(outFile, ESM_REQUIRE_BANNER + code, 'utf8');
  }
}

async function bundlePackageIntoDir({ spec, srcDir, destDir, nodePaths }) {
  const srcPkg = JSON.parse(readFileSync(path.join(srcDir, 'package.json'), 'utf8'));
  const external = spec.external ?? [];
  const esmFileName = spec.esmOutFile ?? 'index.mjs';
  const cjsFileName = 'index.cjs';

  await rm(destDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  await mkdir(destDir, { recursive: true });
  await copyLicenseFiles(srcDir, destDir);

  const rootExport = {};
  if (spec.esm) {
    await buildEsmBundle({
      entryFile: path.resolve(srcDir, spec.esm),
      outFile: path.join(destDir, esmFileName),
      external,
      nodePaths,
    });
    rootExport.import = `./${esmFileName}`;
  }
  if (spec.cjs) {
    await buildCjsBundle({
      entryFile: path.resolve(srcDir, spec.cjs),
      outFile: path.join(destDir, cjsFileName),
      external,
      nodePaths,
    });
    rootExport.require = `./${cjsFileName}`;
  }

  const exportsMap = {
    '.': spec.esm && spec.cjs ? rootExport : (rootExport.import ?? rootExport.require),
    './package.json': './package.json',
  };
  for (const alias of spec.aliases ?? []) {
    exportsMap[alias] = exportsMap['.'];
  }
  if (spec.esmSubpath && spec.esm) {
    exportsMap[spec.esmSubpath] = `./${esmFileName}`;
  }
  for (const [subpath, relEntry] of Object.entries(spec.extraCjs ?? {})) {
    const outName = `${subpath.replace(/^\.\//, '')}.cjs`;
    await buildCjsBundle({
      entryFile: path.resolve(srcDir, relEntry),
      outFile: path.join(destDir, outName),
      external,
      nodePaths,
    });
    exportsMap[subpath] = `./${outName}`;
  }

  const dependencies = {};
  for (const ext of external) {
    if (srcPkg.dependencies?.[ext]) dependencies[ext] = srcPkg.dependencies[ext];
  }
  const outPkg = {
    name: srcPkg.name,
    version: srcPkg.version,
    ...(srcPkg.license !== undefined ? { license: srcPkg.license } : {}),
    ...(srcPkg.licenses !== undefined ? { licenses: srcPkg.licenses } : {}),
    main: spec.cjs ? `./${cjsFileName}` : `./${esmFileName}`,
    ...(spec.esm ? { module: `./${esmFileName}` } : {}),
    exports: exportsMap,
    dependencies,
  };
  await writeFile(
    path.join(destDir, 'package.json'),
    `${JSON.stringify(outPkg, null, 2)}\n`,
    'utf8',
  );
}

export async function deduplicateNodePtyWindowsConpty(resourcesDir, { platform, arch }) {
  if (platform !== 'win32') return false;
  const ptyRoot = path.join(resourcesDir, 'node_modules', 'node-pty');
  const prebuildExe = path.join(ptyRoot, 'prebuilds', `win32-${arch}`, 'conpty', 'OpenConsole.exe');
  const releaseConptyDir = path.join(ptyRoot, 'build', 'Release', 'conpty');
  const releaseNative = path.join(ptyRoot, 'build', 'Release', 'conpty.node');
  if (!existsSync(prebuildExe) || !existsSync(releaseConptyDir) || existsSync(releaseNative)) {
    return false;
  }
  await rm(releaseConptyDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  for (const parent of [path.join(ptyRoot, 'build', 'Release'), path.join(ptyRoot, 'build')]) {
    if (existsSync(parent) && (await readdir(parent)).length === 0) {
      await rm(parent, { recursive: true, force: true });
    }
  }
  return true;
}

export async function consolidatePackagedResources({
  repoRoot,
  resourcesDir,
  platform = process.platform,
  arch = process.arch,
}) {
  const rootNm = path.join(repoRoot, 'node_modules');
  const sdkNm = path.join(rootNm, '@kodax-ai', 'kodax', 'node_modules');
  const searchRoots = [rootNm, sdkNm].filter((dir) => existsSync(dir));

  const stagedPackages = [];
  const unpackedKodaxDist = path.join(
    resourcesDir,
    'app.asar.unpacked',
    'node_modules',
    '@kodax-ai',
    'kodax',
    'dist',
  );
  if (
    existsSync(path.join(unpackedKodaxDist, 'artifacts')) ||
    existsSync(path.join(unpackedKodaxDist, 'builtin'))
  ) {
    const unpackedNm = path.join(resourcesDir, 'app.asar.unpacked', 'node_modules');
    for (const spec of UNPACKED_REAL_NODE_SPECS) {
      const srcDir = resolvePackageSourceDir(spec.name, searchRoots);
      const destDir = path.join(unpackedNm, ...spec.name.split('/'));
      await bundlePackageIntoDir({ spec, srcDir, destDir, nodePaths: searchRoots });
      stagedPackages.push(spec.name);
    }
  }

  const consolidatedResources = [];
  const resourceNm = path.join(resourcesDir, 'node_modules');
  for (const spec of EXTRA_RESOURCE_SPECS) {
    const destDir = path.join(resourceNm, ...spec.relTarget.split('/'));
    if (!existsSync(destDir)) continue;
    const srcDir = path.join(repoRoot, ...spec.source.split('/'));
    if (!existsSync(path.join(srcDir, 'package.json'))) continue;
    await bundlePackageIntoDir({ spec, srcDir, destDir, nodePaths: [sdkNm, rootNm] });
    consolidatedResources.push(spec.relTarget);
  }

  const deduplicatedNodePtyConpty = await deduplicateNodePtyWindowsConpty(resourcesDir, {
    platform,
    arch,
  });

  return { stagedPackages, consolidatedResources, deduplicatedNodePtyConpty };
}
