import { createHash } from 'node:crypto';
import path from 'node:path';
import type { Readable } from 'node:stream';
import yauzl from 'yauzl';
import {
  getDeclaredBrandImage,
  spaceExtensionManifestSchema,
  SPACE_EXTENSION_BRAND_IMAGE_PATH,
  SPACE_EXTENSION_MAX_BRAND_IMAGE_BYTES,
  SPACE_EXTENSION_MAX_HTML_BYTES,
  SPACE_EXTENSION_MAX_MANIFEST_BYTES_V4,
  SPACE_EXTENSION_MAX_MANIFEST_BYTES_V5,
  type SpaceExtensionManifestT,
} from '@kodax-space/space-ipc-schema';
import { verifyAndReencodeBrandImage } from './brand-image.js';
import { readRegularFile } from './files.js';

const MAX_ARCHIVE_BYTES = 4 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES = 16;
const PERMITTED_ARCHIVE_ENTRIES = new Set([
  'manifest.json',
  'ui/',
  'ui/index.html',
  'assets/',
  SPACE_EXTENSION_BRAND_IMAGE_PATH,
]);

export interface SpaceExtensionArchive {
  readonly manifest: SpaceExtensionManifestT;
  readonly html: string | undefined;
  readonly brandImageBytes: Buffer | undefined;
  readonly brandImageDataUrl: string | undefined;
  readonly archiveSha256: string;
  readonly manifestSha256: string;
}

function openZip(bytes: Buffer): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(bytes, { lazyEntries: true, strictFileNames: true }, (error, zip) => {
      if (error || !zip) reject(error ?? new Error('Invalid Space Extension archive'));
      else resolve(zip);
    });
  });
}

function openEntry(zip: yauzl.ZipFile, entry: yauzl.Entry): Promise<Readable> {
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (error, stream) => {
      if (error || !stream) reject(error ?? new Error('Cannot read extension archive entry'));
      else resolve(stream);
    });
  });
}

async function readEntry(zip: yauzl.ZipFile, entry: yauzl.Entry): Promise<Buffer> {
  if (!PERMITTED_ARCHIVE_ENTRIES.has(entry.fileName)) {
    throw new Error(
      'Unexpected archive entry: Space Extension permits only manifest.json (plus ui/index.html for v1-v4 or assets/brand.png for v7)',
    );
  }
  const fileType = (entry.externalFileAttributes >>> 16) & 0o170000;
  const expectedType = entry.fileName.endsWith('/') ? 0o040000 : 0o100000;
  if (fileType !== 0 && fileType !== expectedType) {
    throw new Error('Space Extension archive contains a symlink or non-regular entry');
  }
  const limit =
    entry.fileName === 'manifest.json'
      ? SPACE_EXTENSION_MAX_MANIFEST_BYTES_V5
      : entry.fileName === SPACE_EXTENSION_BRAND_IMAGE_PATH
        ? SPACE_EXTENSION_MAX_BRAND_IMAGE_BYTES
        : entry.fileName.endsWith('/')
          ? 0
          : SPACE_EXTENSION_MAX_HTML_BYTES;
  if (entry.uncompressedSize > limit)
    throw new Error(`Archive entry exceeds size limit ${limit} bytes`);
  if (entry.uncompressedSize / Math.max(1, entry.compressedSize) > 100) {
    throw new Error('Space Extension archive exceeds compression ratio 100:1');
  }
  const stream = await openEntry(zip, entry);
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of stream) {
    const bytes = Buffer.from(chunk as Uint8Array);
    total += bytes.length;
    if (total > limit) throw new Error(`Archive entry exceeds size limit ${limit} bytes`);
    chunks.push(bytes);
  }
  return Buffer.concat(chunks);
}

function readEntries(zip: yauzl.ZipFile): Promise<Map<string, Buffer>> {
  return new Promise((resolve, reject) => {
    const entries = new Map<string, Buffer>();
    let failed = false;
    const fail = (error: unknown): void => {
      if (failed) return;
      failed = true;
      zip.close();
      reject(error);
    };
    zip.on('error', fail);
    zip.on('end', () => resolve(entries));
    zip.on('entry', (entry: yauzl.Entry) => {
      if (entries.has(entry.fileName)) {
        fail(new Error('Duplicate archive entry'));
        return;
      }
      void readEntry(zip, entry).then((bytes) => {
        entries.set(entry.fileName, bytes);
        if (!failed) zip.readEntry();
      }, fail);
    });
    zip.readEntry();
  });
}

export function verifyExtensionHtml(manifest: SpaceExtensionManifestT, bytes: Buffer): string {
  if (!manifest.ui) {
    throw new Error('Space Extension does not declare a UI view');
  }
  if (bytes.length > SPACE_EXTENSION_MAX_HTML_BYTES)
    throw new Error('Extension HTML exceeds size limit');
  if (createHash('sha256').update(bytes).digest('hex') !== manifest.ui.sha256) {
    throw new Error('Space Extension UI integrity hash mismatch');
  }
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
}

export async function readSpaceExtensionArchive(
  archivePath: string,
): Promise<SpaceExtensionArchive> {
  if (
    !path.isAbsolute(archivePath) ||
    path.extname(archivePath).toLowerCase() !== '.space-extension'
  ) {
    throw new Error('Select an absolute .space-extension archive path');
  }
  const archiveBytes = await readRegularFile(archivePath, MAX_ARCHIVE_BYTES);
  const archiveSha256 = createHash('sha256').update(archiveBytes).digest('hex');
  const zip = await openZip(archiveBytes);
  if (zip.entryCount > MAX_ARCHIVE_ENTRIES) {
    zip.close();
    throw new Error(`Space Extension archive entry count exceeds limit ${MAX_ARCHIVE_ENTRIES}`);
  }
  const entries = await readEntries(zip);
  const manifestBytes = entries.get('manifest.json');
  if (!manifestBytes) throw new Error('Space Extension manifest.json is missing');
  const manifestSha256 = createHash('sha256').update(manifestBytes).digest('hex');
  const manifestText = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
    manifestBytes,
  );
  const parsedRaw: unknown = JSON.parse(manifestText);
  const rawHostApiVersion =
    parsedRaw !== null && typeof parsedRaw === 'object' && !Array.isArray(parsedRaw)
      ? (parsedRaw as { readonly hostApiVersion?: unknown }).hostApiVersion
      : undefined;
  const maxManifestBytes =
    rawHostApiVersion === 5 || rawHostApiVersion === 6 || rawHostApiVersion === 7
      ? SPACE_EXTENSION_MAX_MANIFEST_BYTES_V5
      : SPACE_EXTENSION_MAX_MANIFEST_BYTES_V4;
  if (manifestBytes.length > maxManifestBytes) {
    throw new Error(`Space Extension manifest exceeds size limit ${maxManifestBytes} bytes`);
  }
  const manifest = spaceExtensionManifestSchema.parse(parsedRaw);
  if (manifest.hostApiVersion === 5 || manifest.hostApiVersion === 6) {
    if (entries.size !== 1 || !entries.has('manifest.json')) {
      throw new Error(
        'Unexpected archive entry: declarative extensions permit only manifest.json',
      );
    }
    return {
      manifest,
      html: undefined,
      brandImageBytes: undefined,
      brandImageDataUrl: undefined,
      archiveSha256,
      manifestSha256,
    };
  }
  if (manifest.hostApiVersion === 7) {
    const declaredBrand = getDeclaredBrandImage(manifest);
    if (!declaredBrand) {
      if (entries.size !== 1 || !entries.has('manifest.json')) {
        throw new Error(
          'Unexpected archive entry: declarative extensions permit only manifest.json unless hero.image is declared',
        );
      }
      return {
        manifest,
        html: undefined,
        brandImageBytes: undefined,
        brandImageDataUrl: undefined,
        archiveSha256,
        manifestSha256,
      };
    }
    for (const entryName of entries.keys()) {
      if (
        entryName !== 'manifest.json' &&
        entryName !== 'assets/' &&
        entryName !== SPACE_EXTENSION_BRAND_IMAGE_PATH
      ) {
        throw new Error(
          'Unexpected archive entry: v7 extensions with hero.image permit only manifest.json and assets/brand.png',
        );
      }
    }
    const brandImageBytes = entries.get(SPACE_EXTENSION_BRAND_IMAGE_PATH);
    if (!brandImageBytes) {
      throw new Error('Space Extension brand image assets/brand.png is missing');
    }
    const verifiedBrand = verifyAndReencodeBrandImage(brandImageBytes, declaredBrand.sha256);
    return {
      manifest,
      html: undefined,
      brandImageBytes,
      brandImageDataUrl: verifiedBrand.dataUrl,
      archiveSha256,
      manifestSha256,
    };
  }
  for (const entryName of entries.keys()) {
    if (entryName !== 'manifest.json' && entryName !== 'ui/' && entryName !== 'ui/index.html') {
      throw new Error(
        'Unexpected archive entry: v1-v4 extensions permit only manifest.json and ui/index.html',
      );
    }
  }
  if (!manifest.ui) {
    throw new Error('Space Extension ui/index.html is missing');
  }
  const htmlBytes = entries.get(manifest.ui.entry);
  if (!htmlBytes) throw new Error('Space Extension ui/index.html is missing');
  return {
    manifest,
    html: verifyExtensionHtml(manifest, htmlBytes),
    brandImageBytes: undefined,
    brandImageDataUrl: undefined,
    archiveSha256,
    manifestSha256,
  };
}
