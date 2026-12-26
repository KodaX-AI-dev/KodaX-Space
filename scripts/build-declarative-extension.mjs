import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import {
  serializeExtensionManifest,
  spaceExtensionManifestSchema,
  SPACE_EXTENSION_MAX_MANIFEST_BYTES_V5,
} from '@kodax-space/space-ipc-schema';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const archiveDate = new Date('2000-01-01T00:00:00.000Z');

/** Build a pure declarative hostApiVersion 5/6/7 .space-extension archive (manifest.json only). */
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
  const zip = new JSZip();
  zip.file('manifest.json', serialized, {
    date: archiveDate,
    createFolders: false,
    unixPermissions: 0o100644,
  });
  const bytes = await zip.generateAsync({
    type: 'nodebuffer',
    platform: 'UNIX',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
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
