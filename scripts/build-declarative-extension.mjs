import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { PNG } from 'pngjs';
import {
  getDeclaredBrandImage,
  serializeExtensionManifest,
  spaceExtensionManifestSchema,
  SPACE_EXTENSION_BRAND_IMAGE_PATH,
  SPACE_EXTENSION_MAX_BRAND_IMAGE_BYTES,
  SPACE_EXTENSION_MAX_BRAND_IMAGE_DIMENSION,
  SPACE_EXTENSION_MAX_BRAND_IMAGE_PIXELS,
  SPACE_EXTENSION_MAX_MANIFEST_BYTES_V5,
} from '@kodax-space/space-ipc-schema';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const archiveDate = new Date('2000-01-01T00:00:00.000Z');
const MAX_ARCHIVE_BYTES = 4 * 1024 * 1024;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const APNG_CHUNKS = new Set(['acTL', 'fcTL', 'fdAT']);

function validateBrandPng(bytes, expectedSha256) {
  if (bytes.length > SPACE_EXTENSION_MAX_BRAND_IMAGE_BYTES) {
    throw new Error(
      `Brand image exceeds size limit ${SPACE_EXTENSION_MAX_BRAND_IMAGE_BYTES} bytes`,
    );
  }
  const actualSha = createHash('sha256').update(bytes).digest('hex');
  if (actualSha !== expectedSha256) {
    throw new Error(
      `Brand image sha256 mismatch: manifest declares ${expectedSha256} but file is ${actualSha}`,
    );
  }
  if (bytes.length < 45 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error('Brand image must be a valid PNG');
  }
  let offset = 8;
  let sawIhdr = false;
  let sawIend = false;
  let sawIdat = false;
  while (offset < bytes.length) {
    if (sawIend || offset + 12 > bytes.length) throw new Error('Brand image must be a valid PNG');
    const length = bytes.readUInt32BE(offset);
    if (length > 0x7fffffff || offset + 12 + length > bytes.length) {
      throw new Error('Brand image must be a valid PNG');
    }
    const type = bytes.subarray(offset + 4, offset + 8).toString('ascii');
    if (!/^[A-Za-z]{4}$/.test(type)) throw new Error('Brand image must be a valid PNG');
    if (APNG_CHUNKS.has(type)) throw new Error('Animated PNG (APNG) brand images are not supported');
    if (!sawIhdr) {
      if (type !== 'IHDR' || length !== 13) throw new Error('Brand image must be a valid PNG');
      const w = bytes.readUInt32BE(offset + 8);
      const h = bytes.readUInt32BE(offset + 12);
      if (
        w < 1 ||
        h < 1 ||
        w > SPACE_EXTENSION_MAX_BRAND_IMAGE_DIMENSION ||
        h > SPACE_EXTENSION_MAX_BRAND_IMAGE_DIMENSION ||
        w * h > SPACE_EXTENSION_MAX_BRAND_IMAGE_PIXELS
      ) {
        throw new Error('Brand image dimensions exceed 1024x1024 limit');
      }
      sawIhdr = true;
    } else if (type === 'IHDR') {
      throw new Error('Brand image must be a valid PNG');
    } else if (type === 'IDAT') {
      sawIdat = true;
    } else if (type === 'IEND') {
      if (length !== 0) throw new Error('Brand image must be a valid PNG');
      sawIend = true;
    }
    offset += 12 + length;
  }
  if (!sawIhdr || !sawIend || !sawIdat) throw new Error('Brand image must be a valid PNG');
  const decoded = PNG.sync.read(bytes, { checkCRC: true });
  if (
    decoded.width < 1 ||
    decoded.height < 1 ||
    decoded.width > SPACE_EXTENSION_MAX_BRAND_IMAGE_DIMENSION ||
    decoded.height > SPACE_EXTENSION_MAX_BRAND_IMAGE_DIMENSION ||
    decoded.width * decoded.height > SPACE_EXTENSION_MAX_BRAND_IMAGE_PIXELS
  ) {
    throw new Error('Brand image dimensions exceed 1024x1024 limit');
  }
}

async function readDeclaredBrandImage(resolvedSource, declaredBrand) {
  const topEntries = await fs.readdir(resolvedSource);
  for (const name of topEntries) {
    if (name === 'manifest.json' || name === 'README.md') continue;
    if (name === 'assets' && declaredBrand) continue;
    throw new Error(`Unexpected undeclared entry "${name}" in declarative extension directory`);
  }
  if (!declaredBrand) return undefined;

  const assetsDir = path.join(resolvedSource, 'assets');
  const assetsStat = await fs.lstat(assetsDir);
  if (!assetsStat.isDirectory() || assetsStat.isSymbolicLink()) {
    throw new Error('assets must be a regular directory');
  }
  const assetEntries = await fs.readdir(assetsDir);
  for (const name of assetEntries) {
    if (name !== 'brand.png') {
      throw new Error(
        `Unexpected undeclared file "assets/${name}" in declarative extension directory`,
      );
    }
  }
  const brandPath = path.join(resolvedSource, SPACE_EXTENSION_BRAND_IMAGE_PATH);
  const brandStat = await fs.lstat(brandPath);
  if (!brandStat.isFile() || brandStat.isSymbolicLink()) {
    throw new Error('assets/brand.png must be a regular file');
  }
  const brandBytes = await fs.readFile(brandPath);
  validateBrandPng(brandBytes, declaredBrand.sha256);
  return brandBytes;
}

/** Build a declarative hostApiVersion 5/6/7 .space-extension archive (manifest.json + optional v7 assets/brand.png). */
export async function buildDeclarativeExtension({
  sourceDir,
  outDir = path.join(repositoryRoot, 'out', 'extensions'),
}) {
  if (!sourceDir || !sourceDir.trim()) {
    throw new Error('Source extension directory is required');
  }
  const resolvedSource = path.resolve(sourceDir);
  const manifestRaw = await fs.readFile(path.join(resolvedSource, 'manifest.json'), 'utf8');
  const manifest = spaceExtensionManifestSchema.parse(JSON.parse(manifestRaw));
  if (
    manifest.hostApiVersion !== 5 &&
    manifest.hostApiVersion !== 6 &&
    manifest.hostApiVersion !== 7
  ) {
    throw new Error(
      `build-declarative-extension supports only hostApiVersion 5, 6, or 7 packages (got v${manifest.hostApiVersion})`,
    );
  }
  const serialized = JSON.stringify(serializeExtensionManifest(manifest), null, 2);
  const byteLength = Buffer.byteLength(serialized, 'utf8');
  if (byteLength > SPACE_EXTENSION_MAX_MANIFEST_BYTES_V5) {
    throw new Error(
      `Manifest exceeds v5 size limit ${SPACE_EXTENSION_MAX_MANIFEST_BYTES_V5} bytes (got ${byteLength} bytes)`,
    );
  }
  const declaredBrand = getDeclaredBrandImage(manifest);
  const brandBytes = await readDeclaredBrandImage(resolvedSource, declaredBrand);

  const zip = new JSZip();
  zip.file('manifest.json', serialized, {
    date: archiveDate,
    createFolders: false,
    unixPermissions: 0o100644,
  });
  if (brandBytes) {
    zip.file(SPACE_EXTENSION_BRAND_IMAGE_PATH, brandBytes, {
      date: archiveDate,
      createFolders: false,
      unixPermissions: 0o100644,
    });
  }
  const bytes = await zip.generateAsync({
    type: 'nodebuffer',
    platform: 'UNIX',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
  if (bytes.length > MAX_ARCHIVE_BYTES) {
    throw new Error(`Archive exceeds size limit ${MAX_ARCHIVE_BYTES} bytes`);
  }
  const outputDirectory = path.resolve(outDir);
  await fs.mkdir(outputDirectory, { recursive: true });
  const archivePath = path.join(
    outputDirectory,
    `${manifest.id}-${manifest.version}.space-extension`,
  );
  const temporaryPath = path.join(outputDirectory, `.${manifest.id}-${randomUUID()}.tmp`);
  await fs.writeFile(temporaryPath, bytes, { flag: 'wx', mode: 0o600 });
  try {
    await fs.rename(temporaryPath, archivePath);
  } catch (error) {
    await fs.unlink(temporaryPath);
    throw error;
  }
  return { archivePath, manifest };
}

function parseArgs(args) {
  let sourceDir = '';
  let outDir;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--out-dir') {
      const next = args[i + 1];
      if (!next || !next.trim()) {
        throw new Error(
          'Usage: node scripts/build-declarative-extension.mjs <extension-dir> [--out-dir <directory>]',
        );
      }
      outDir = next;
      i += 1;
    } else if (!sourceDir && arg && !arg.startsWith('-')) {
      sourceDir = arg;
    } else {
      throw new Error(
        'Usage: node scripts/build-declarative-extension.mjs <extension-dir> [--out-dir <directory>]',
      );
    }
  }
  if (!sourceDir) {
    throw new Error(
      'Usage: node scripts/build-declarative-extension.mjs <extension-dir> [--out-dir <directory>]',
    );
  }
  return { sourceDir, ...(outDir ? { outDir } : {}) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildDeclarativeExtension(parseArgs(process.argv.slice(2))).then(
    ({ archivePath }) => process.stdout.write(`${archivePath}\n`),
    (error) => {
      process.stderr.write(
        `Declarative extension build failed: ${error instanceof Error ? error.message : String(error)}\n`,
      );
      process.exitCode = 1;
    },
  );
}
