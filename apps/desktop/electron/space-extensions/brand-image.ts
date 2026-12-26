import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { PNG } from 'pngjs';
import {
  BRAND_IMAGE_ERROR_MESSAGES,
  SPACE_EXTENSION_MAX_BRAND_IMAGE_BYTES,
  SPACE_EXTENSION_MAX_BRAND_IMAGE_DATA_URL_CHARS,
  assertValidBrandPngDimensions,
  inspectBrandPngStructure,
  maxInterlacedPngInflateBytes,
  type ParsedBrandPngHeader,
} from '@kodax-space/space-ipc-schema';

/** Redacted, path-free error strings safe to surface in extension statusReason. */
export const BRAND_IMAGE_SAFE_ERROR_MESSAGES = new Set<string>(
  Object.values(BRAND_IMAGE_ERROR_MESSAGES),
);

export interface VerifiedBrandImage {
  readonly width: number;
  readonly height: number;
  readonly dataUrl: string;
}

const MAX_BRAND_IMAGE_CACHE_ENTRIES = 64;
const verifiedBrandImageCache = new Map<string, VerifiedBrandImage>();

/** Clears the in-memory verified brand PNG cache (test helper). */
export function clearBrandImageCacheForTest(): void {
  verifiedBrandImageCache.clear();
}

function guardInterlacedInflate(bytes: Buffer, header: ParsedBrandPngHeader): void {
  if (header.interlace === 0) return;
  const maxInflatedBytes = maxInterlacedPngInflateBytes(header.width, header.height);
  const idatChunks = header.idatRanges.map((range) => bytes.subarray(range.start, range.end));
  try {
    inflateSync(Buffer.concat(idatChunks), { maxOutputLength: maxInflatedBytes });
  } catch {
    throw new Error(BRAND_IMAGE_ERROR_MESSAGES.corruptPng);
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
    throw new Error(BRAND_IMAGE_ERROR_MESSAGES.sizeLimit);
  }
  const actualSha256 = createHash('sha256').update(bytes).digest('hex');
  if (actualSha256 !== expectedSha256) {
    throw new Error(BRAND_IMAGE_ERROR_MESSAGES.sha256Mismatch);
  }

  const cached = verifiedBrandImageCache.get(actualSha256);
  if (cached !== undefined) {
    verifiedBrandImageCache.delete(actualSha256);
    verifiedBrandImageCache.set(actualSha256, cached);
    return cached;
  }

  const header = inspectBrandPngStructure(bytes);
  guardInterlacedInflate(bytes, header);

  let decoded: ReturnType<typeof PNG.sync.read>;
  try {
    decoded = PNG.sync.read(bytes, { checkCRC: true });
  } catch {
    throw new Error(BRAND_IMAGE_ERROR_MESSAGES.corruptPng);
  }

  assertValidBrandPngDimensions(decoded.width, decoded.height);
  if (
    decoded.width !== header.width ||
    decoded.height !== header.height ||
    decoded.data.length !== decoded.width * decoded.height * 4
  ) {
    throw new Error(BRAND_IMAGE_ERROR_MESSAGES.corruptPng);
  }

  const clean = new PNG({ width: decoded.width, height: decoded.height });
  decoded.data.copy(clean.data);
  const reencoded = PNG.sync.write(clean, { colorType: 6 });
  const dataUrl = `data:image/png;base64,${reencoded.toString('base64')}`;
  if (dataUrl.length > SPACE_EXTENSION_MAX_BRAND_IMAGE_DATA_URL_CHARS) {
    throw new Error(BRAND_IMAGE_ERROR_MESSAGES.sizeLimit);
  }
  const verified: VerifiedBrandImage = Object.freeze({
    width: decoded.width,
    height: decoded.height,
    dataUrl,
  });
  if (verifiedBrandImageCache.size >= MAX_BRAND_IMAGE_CACHE_ENTRIES) {
    const oldestKey = verifiedBrandImageCache.keys().next().value;
    if (oldestKey !== undefined) verifiedBrandImageCache.delete(oldestKey);
  }
  verifiedBrandImageCache.set(actualSha256, verified);
  return verified;
}
