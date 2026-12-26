import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { PNG } from 'pngjs';
import {
  SPACE_EXTENSION_MAX_BRAND_IMAGE_BYTES,
  SPACE_EXTENSION_MAX_BRAND_IMAGE_DATA_URL_CHARS,
  SPACE_EXTENSION_MAX_BRAND_IMAGE_DIMENSION,
  SPACE_EXTENSION_MAX_BRAND_IMAGE_PIXELS,
} from '@kodax-space/space-ipc-schema';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CHUNK_TYPE_RE = /^[A-Za-z]{4}$/;
const APNG_CHUNK_TYPES = new Set(['acTL', 'fcTL', 'fdAT']);
const MAX_CHUNK_DATA_LENGTH = 0x7fffffff;

const ERR_SIZE_LIMIT = 'Space Extension brand image exceeds size limit';
const ERR_SHA256_MISMATCH = 'Space Extension brand image integrity hash mismatch';
const ERR_INVALID_PNG = 'Space Extension brand image must be a valid PNG';
const ERR_ANIMATED_PNG = 'Animated PNG (APNG) brand images are not supported';
const ERR_DIMENSIONS = 'Space Extension brand image dimensions exceed limit';
const ERR_CORRUPT_PNG = 'Space Extension brand image is corrupted or unreadable';

/** Redacted, path-free error strings safe to surface in extension statusReason. */
export const BRAND_IMAGE_SAFE_ERROR_MESSAGES = new Set<string>([
  ERR_SIZE_LIMIT,
  ERR_SHA256_MISMATCH,
  ERR_INVALID_PNG,
  ERR_ANIMATED_PNG,
  ERR_DIMENSIONS,
  ERR_CORRUPT_PNG,
]);

export interface VerifiedBrandImage {
  readonly width: number;
  readonly height: number;
  readonly dataUrl: string;
}

interface ParsedPngHeader {
  readonly width: number;
  readonly height: number;
  readonly interlace: number;
  readonly idatChunks: readonly Buffer[];
}

function assertValidDimensions(width: number, height: number): void {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > SPACE_EXTENSION_MAX_BRAND_IMAGE_DIMENSION ||
    height > SPACE_EXTENSION_MAX_BRAND_IMAGE_DIMENSION ||
    width * height > SPACE_EXTENSION_MAX_BRAND_IMAGE_PIXELS
  ) {
    throw new Error(ERR_DIMENSIONS);
  }
}

function inspectPngStructure(bytes: Buffer): ParsedPngHeader {
  if (bytes.length < 45 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error(ERR_INVALID_PNG);
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let interlace = 0;
  let sawIhdr = false;
  let sawIend = false;
  const idatChunks: Buffer[] = [];

  while (offset < bytes.length) {
    if (sawIend || offset + 12 > bytes.length) throw new Error(ERR_INVALID_PNG);
    const length = bytes.readUInt32BE(offset);
    if (length > MAX_CHUNK_DATA_LENGTH || offset + 12 + length > bytes.length) {
      throw new Error(ERR_INVALID_PNG);
    }
    const type = bytes.subarray(offset + 4, offset + 8).toString('ascii');
    if (!CHUNK_TYPE_RE.test(type)) throw new Error(ERR_INVALID_PNG);
    if (APNG_CHUNK_TYPES.has(type)) throw new Error(ERR_ANIMATED_PNG);

    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (!sawIhdr) {
      if (type !== 'IHDR' || length !== 13) throw new Error(ERR_INVALID_PNG);
      width = bytes.readUInt32BE(dataStart);
      height = bytes.readUInt32BE(dataStart + 4);
      interlace = bytes[dataStart + 12] ?? 0;
      assertValidDimensions(width, height);
      sawIhdr = true;
    } else if (type === 'IHDR') {
      throw new Error(ERR_INVALID_PNG);
    } else if (type === 'IDAT') {
      idatChunks.push(bytes.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      if (length !== 0) throw new Error(ERR_INVALID_PNG);
      sawIend = true;
    }
    offset = dataEnd + 4;
  }

  if (!sawIhdr || !sawIend || idatChunks.length === 0) {
    throw new Error(ERR_INVALID_PNG);
  }
  return { width, height, interlace, idatChunks };
}

function guardInterlacedInflate(header: ParsedPngHeader): void {
  if (header.interlace === 0) return;
  // Upper bound for 16-bit RGBA Adam7 interlaced scanlines (~8 bytes/px + pass filter bytes).
  const maxInflatedBytes = header.width * header.height * 8 + header.height * 7 + 1024;
  try {
    inflateSync(Buffer.concat(header.idatChunks), { maxOutputLength: maxInflatedBytes });
  } catch {
    throw new Error(ERR_CORRUPT_PNG);
  }
}

/**
 * Strictly validates an untrusted brand PNG buffer against byte size, SHA-256, PNG/non-APNG
 * structure, dimensions, decoded pixel count, and re-encodes RGBA pixels cleanly via pngjs
 * (stripping all ancillary/metadata chunks) into a host-owned PNG data URL.
 */
export function verifyAndReencodeBrandImage(
  bytes: Buffer,
  expectedSha256: string,
): VerifiedBrandImage {
  if (bytes.length > SPACE_EXTENSION_MAX_BRAND_IMAGE_BYTES) {
    throw new Error(ERR_SIZE_LIMIT);
  }
  const actualSha256 = createHash('sha256').update(bytes).digest('hex');
  if (actualSha256 !== expectedSha256) {
    throw new Error(ERR_SHA256_MISMATCH);
  }

  const header = inspectPngStructure(bytes);
  guardInterlacedInflate(header);

  let decoded: ReturnType<typeof PNG.sync.read>;
  try {
    decoded = PNG.sync.read(bytes, { checkCRC: true });
  } catch {
    throw new Error(ERR_CORRUPT_PNG);
  }

  assertValidDimensions(decoded.width, decoded.height);
  if (
    decoded.width !== header.width ||
    decoded.height !== header.height ||
    decoded.data.length !== decoded.width * decoded.height * 4
  ) {
    throw new Error(ERR_CORRUPT_PNG);
  }

  const clean = new PNG({ width: decoded.width, height: decoded.height });
  decoded.data.copy(clean.data);
  const reencoded = PNG.sync.write(clean, { colorType: 6 });
  const dataUrl = `data:image/png;base64,${reencoded.toString('base64')}`;
  if (dataUrl.length > SPACE_EXTENSION_MAX_BRAND_IMAGE_DATA_URL_CHARS) {
    throw new Error(ERR_SIZE_LIMIT);
  }
  return { width: decoded.width, height: decoded.height, dataUrl };
}
