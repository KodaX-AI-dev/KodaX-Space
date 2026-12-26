import {
  SPACE_EXTENSION_MAX_BRAND_IMAGE_BYTES,
  SPACE_EXTENSION_MAX_BRAND_IMAGE_DIMENSION,
  SPACE_EXTENSION_MAX_BRAND_IMAGE_PIXELS,
} from './channels/space-extension.js';

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const CHUNK_TYPE_RE = /^[A-Za-z]{4}$/;
const APNG_CHUNK_TYPES = new Set(['acTL', 'fcTL', 'fdAT']);
const MAX_CHUNK_DATA_LENGTH = 0x7fffffff;

export const BRAND_IMAGE_ERROR_MESSAGES = {
  sizeLimit: 'Space Extension brand image exceeds size limit',
  sha256Mismatch: 'Space Extension brand image integrity hash mismatch',
  invalidPng: 'Space Extension brand image must be a valid PNG',
  animatedPng: 'Animated PNG (APNG) brand images are not supported',
  dimensions: 'Space Extension brand image dimensions exceed limit',
  corruptPng: 'Space Extension brand image is corrupted or unreadable',
} as const;

export interface BrandPngChunkRange {
  readonly start: number;
  readonly end: number;
}

export interface ParsedBrandPngHeader {
  readonly width: number;
  readonly height: number;
  readonly interlace: number;
  readonly idatRanges: readonly BrandPngChunkRange[];
}

export function assertValidBrandPngDimensions(width: number, height: number): void {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > SPACE_EXTENSION_MAX_BRAND_IMAGE_DIMENSION ||
    height > SPACE_EXTENSION_MAX_BRAND_IMAGE_DIMENSION ||
    width * height > SPACE_EXTENSION_MAX_BRAND_IMAGE_PIXELS
  ) {
    throw new Error(BRAND_IMAGE_ERROR_MESSAGES.dimensions);
  }
}

function hasPngSignature(bytes: Uint8Array): boolean {
  if (bytes.byteLength < PNG_SIGNATURE.length) return false;
  for (let i = 0; i < PNG_SIGNATURE.length; i += 1) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return false;
  }
  return true;
}

function readChunkTypeAscii(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset] ?? 0,
    bytes[offset + 1] ?? 0,
    bytes[offset + 2] ?? 0,
    bytes[offset + 3] ?? 0,
  );
}

/**
 * Pure, dependency-free PNG structural validator shared by the Electron main-process
 * brand image verifier and the Node.js declarative extension packager.
 */
export function inspectBrandPngStructure(bytes: Uint8Array): ParsedBrandPngHeader {
  if (bytes.byteLength > SPACE_EXTENSION_MAX_BRAND_IMAGE_BYTES) {
    throw new Error(BRAND_IMAGE_ERROR_MESSAGES.sizeLimit);
  }
  if (bytes.byteLength < 45 || !hasPngSignature(bytes)) {
    throw new Error(BRAND_IMAGE_ERROR_MESSAGES.invalidPng);
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  let width = 0;
  let height = 0;
  let interlace = 0;
  let sawIhdr = false;
  let sawIend = false;
  const idatRanges: BrandPngChunkRange[] = [];

  while (offset < bytes.byteLength) {
    if (sawIend || offset + 12 > bytes.byteLength) {
      throw new Error(BRAND_IMAGE_ERROR_MESSAGES.invalidPng);
    }
    const length = view.getUint32(offset, false);
    if (length > MAX_CHUNK_DATA_LENGTH || offset + 12 + length > bytes.byteLength) {
      throw new Error(BRAND_IMAGE_ERROR_MESSAGES.invalidPng);
    }
    const type = readChunkTypeAscii(bytes, offset + 4);
    if (!CHUNK_TYPE_RE.test(type)) throw new Error(BRAND_IMAGE_ERROR_MESSAGES.invalidPng);
    if (APNG_CHUNK_TYPES.has(type)) throw new Error(BRAND_IMAGE_ERROR_MESSAGES.animatedPng);

    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (!sawIhdr) {
      if (type !== 'IHDR' || length !== 13) throw new Error(BRAND_IMAGE_ERROR_MESSAGES.invalidPng);
      width = view.getUint32(dataStart, false);
      height = view.getUint32(dataStart + 4, false);
      interlace = bytes[dataStart + 12] ?? 0;
      assertValidBrandPngDimensions(width, height);
      sawIhdr = true;
    } else if (type === 'IHDR') {
      throw new Error(BRAND_IMAGE_ERROR_MESSAGES.invalidPng);
    } else if (type === 'IDAT') {
      idatRanges.push({ start: dataStart, end: dataEnd });
    } else if (type === 'IEND') {
      if (length !== 0) throw new Error(BRAND_IMAGE_ERROR_MESSAGES.invalidPng);
      sawIend = true;
    }
    offset = dataEnd + 4;
  }

  if (!sawIhdr || !sawIend || idatRanges.length === 0) {
    throw new Error(BRAND_IMAGE_ERROR_MESSAGES.invalidPng);
  }
  return { width, height, interlace, idatRanges };
}

/** Upper bound for 16-bit RGBA Adam7 interlaced scanlines (~8 bytes/px + pass filter bytes). */
export function maxInterlacedPngInflateBytes(width: number, height: number): number {
  return width * height * 8 + height * 7 + 1024;
}
