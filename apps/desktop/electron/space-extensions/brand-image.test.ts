import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { PNG } from 'pngjs';
import {
  BRAND_IMAGE_SAFE_ERROR_MESSAGES,
  clearBrandImageCacheForTest,
  verifyAndReencodeBrandImage,
} from './brand-image.js';

function sha256Hex(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function crc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= bytes[i]!;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function makeSolidPng(width: number, height: number, rgba: [number, number, number, number]): Buffer {
  const png = new PNG({ width, height });
  for (let i = 0; i < width * height; i += 1) {
    png.data[i * 4] = rgba[0];
    png.data[i * 4 + 1] = rgba[1];
    png.data[i * 4 + 2] = rgba[2];
    png.data[i * 4 + 3] = rgba[3];
  }
  return PNG.sync.write(png, { colorType: 6 });
}

function insertChunkBeforeIend(pngBytes: Buffer, chunk: Buffer): Buffer {
  // Standard PNG ends with 12-byte IEND chunk
  const iendOffset = pngBytes.length - 12;
  assert.equal(pngBytes.subarray(iendOffset + 4, iendOffset + 8).toString('ascii'), 'IEND');
  return Buffer.concat([pngBytes.subarray(0, iendOffset), chunk, pngBytes.subarray(iendOffset)]);
}

function listChunkTypes(pngBytes: Buffer): string[] {
  const types: string[] = [];
  let offset = 8;
  while (offset + 12 <= pngBytes.length) {
    const length = pngBytes.readUInt32BE(offset);
    types.push(pngBytes.subarray(offset + 4, offset + 8).toString('ascii'));
    offset += 12 + length;
  }
  return types;
}

test('accepts valid PNG, preserves RGBA pixels, and re-encodes cleanly stripping tEXt/iTXt/zTXt metadata', () => {
  const basePng = makeSolidPng(16, 8, [0x12, 0x34, 0x56, 0xee]);
  const withText = insertChunkBeforeIend(
    basePng,
    makeChunk('tEXt', Buffer.from('Comment\0secret-author-metadata', 'latin1')),
  );
  const withItxt = insertChunkBeforeIend(
    withText,
    makeChunk('iTXt', Buffer.from('Description\0\0\0\0\0<script>alert(1)</script>', 'utf8')),
  );
  assert.ok(listChunkTypes(withItxt).includes('tEXt'));
  assert.ok(listChunkTypes(withItxt).includes('iTXt'));

  const result = verifyAndReencodeBrandImage(withItxt, sha256Hex(withItxt));
  assert.equal(result.width, 16);
  assert.equal(result.height, 8);
  assert.ok(result.dataUrl.startsWith('data:image/png;base64,'));

  const reencoded = Buffer.from(result.dataUrl.slice('data:image/png;base64,'.length), 'base64');
  const chunks = listChunkTypes(reencoded);
  assert.deepEqual(chunks, ['IHDR', 'IDAT', 'IEND']);
  assert.equal(reencoded.includes(Buffer.from('secret-author-metadata')), false);
  assert.equal(reencoded.includes(Buffer.from('<script>')), false);

  const decoded = PNG.sync.read(reencoded);
  assert.equal(decoded.width, 16);
  assert.equal(decoded.height, 8);
  assert.equal(decoded.data[0], 0x12);
  assert.equal(decoded.data[1], 0x34);
  assert.equal(decoded.data[2], 0x56);
  assert.equal(decoded.data[3], 0xee);
});

test('accepts maximum allowed 1024x1024 PNG within 512 KiB', () => {
  const maxPng = makeSolidPng(1024, 1024, [0x22, 0x44, 0x88, 0xff]);
  assert.ok(maxPng.length <= 512 * 1024);
  const result = verifyAndReencodeBrandImage(maxPng, sha256Hex(maxPng));
  assert.equal(result.width, 1024);
  assert.equal(result.height, 1024);
  assert.ok(result.dataUrl.startsWith('data:image/png;base64,'));
});

test('rejects sha256 mismatch, oversized > 512 KiB, and dimension > 1024 px', () => {
  const valid = makeSolidPng(4, 4, [255, 0, 0, 255]);
  assert.throws(
    () => verifyAndReencodeBrandImage(valid, '0'.repeat(64)),
    /integrity hash mismatch/i,
  );

  // Oversized (> 512 KiB) via padded valid tEXt chunk
  const oversized = insertChunkBeforeIend(
    valid,
    makeChunk('tEXt', Buffer.concat([Buffer.from('Pad\0'), Buffer.alloc(512 * 1024, 0x41)])),
  );
  assert.ok(oversized.length > 512 * 1024);
  assert.throws(
    () => verifyAndReencodeBrandImage(oversized, sha256Hex(oversized)),
    /size limit/i,
  );

  // > 1024 width
  const tooWide = makeSolidPng(1025, 1, [0, 0, 0, 255]);
  assert.throws(() => verifyAndReencodeBrandImage(tooWide, sha256Hex(tooWide)), /dimensions/i);

  // > 1024 height
  const tooTall = makeSolidPng(1, 1025, [0, 0, 0, 255]);
  assert.throws(() => verifyAndReencodeBrandImage(tooTall, sha256Hex(tooTall)), /dimensions/i);

  // Crafted IHDR claiming 50000x50000 (decompression bomb) is rejected before decode
  const fakeHuge = Buffer.from(valid);
  fakeHuge.writeUInt32BE(50000, 16);
  fakeHuge.writeUInt32BE(50000, 20);
  const ihdrPayload = fakeHuge.subarray(12, 29);
  fakeHuge.writeUInt32BE(crc32(ihdrPayload), 29);
  assert.throws(
    () => verifyAndReencodeBrandImage(fakeHuge, sha256Hex(fakeHuge)),
    /dimensions/i,
  );
});

test('rejects animated PNG (APNG acTL/fcTL/fdAT), spoofed JPEG/SVG/GIF/WebP, trailing bytes, and broken PNG structure', () => {
  const valid = makeSolidPng(8, 8, [0, 255, 0, 255]);

  // APNG with acTL chunk
  const actlData = Buffer.alloc(8);
  actlData.writeUInt32BE(2, 0); // num_frames
  actlData.writeUInt32BE(0, 4); // num_plays
  const apng = insertChunkBeforeIend(valid, makeChunk('acTL', actlData));
  assert.throws(() => verifyAndReencodeBrandImage(apng, sha256Hex(apng)), /animated|APNG/i);

  // Spoofed formats renamed to brand.png
  const spoofedSamples: Array<[string, Buffer]> = [
    ['JPEG', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46])],
    ['SVG', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')],
    ['GIF', Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;')],
    ['WebP', Buffer.from('RIFF\x1a\x00\x00\x00WEBPVP8 ')],
    ['Empty', Buffer.alloc(0)],
  ];
  for (const [label, buf] of spoofedSamples) {
    assert.throws(
      () => verifyAndReencodeBrandImage(buf, sha256Hex(buf)),
      /valid PNG/i,
      `expected rejection for spoofed ${label}`,
    );
  }

  // Trailing bytes appended after IEND (polyglot defense)
  const polyglot = Buffer.concat([valid, Buffer.from('<html>evil</html>')]);
  assert.throws(
    () => verifyAndReencodeBrandImage(polyglot, sha256Hex(polyglot)),
    /valid PNG|trailing/i,
  );

  // Corrupted CRC inside IDAT
  const badCrc = Buffer.from(valid);
  badCrc[badCrc.length - 13] = (badCrc[badCrc.length - 13]! ^ 0xff) & 0xff;
  assert.throws(
    () => verifyAndReencodeBrandImage(badCrc, sha256Hex(badCrc)),
    /corrupted|valid PNG/i,
  );

  // Truncated PNG
  const truncated = valid.subarray(0, valid.length - 6);
  assert.throws(
    () => verifyAndReencodeBrandImage(truncated, sha256Hex(truncated)),
    /valid PNG/i,
  );

  assert.ok(BRAND_IMAGE_SAFE_ERROR_MESSAGES.size >= 5);
});

test('caches verified brand PNGs by verified sha256 with bounded LRU eviction while always rejecting tampered bytes', () => {
  clearBrandImageCacheForTest();

  const imgA = makeSolidPng(4, 4, [1, 2, 3, 255]);
  const shaA = sha256Hex(imgA);
  const firstA = verifyAndReencodeBrandImage(imgA, shaA);
  const secondA = verifyAndReencodeBrandImage(imgA, shaA);
  assert.equal(secondA, firstA, 'verified cache hit must reuse cached VerifiedBrandImage');

  // Tampered bytes with the cached expectedSha256 MUST still fail SHA-256 verification immediately
  const tampered = makeSolidPng(4, 4, [9, 9, 9, 255]);
  assert.throws(
    () => verifyAndReencodeBrandImage(tampered, shaA),
    /integrity hash mismatch/i,
  );

  // Hot entry imgB stays cached when touched before filling 64 other entries, while oldest imgA is evicted
  const imgB = makeSolidPng(4, 4, [4, 5, 6, 255]);
  const shaB = sha256Hex(imgB);
  const firstB = verifyAndReencodeBrandImage(imgB, shaB);

  // Insert 62 distinct entries (cache now at 64: [A, B, 2..63])
  for (let i = 0; i < 62; i += 1) {
    const filler = makeSolidPng(4, 4, [10 + i, 20, 30, 255]);
    verifyAndReencodeBrandImage(filler, sha256Hex(filler));
  }
  // Touch B to refresh its LRU position before overflow
  assert.equal(verifyAndReencodeBrandImage(imgB, shaB), firstB);

  // Insert 1 more entry -> evicts oldest (A), keeps refreshed B
  const overflow = makeSolidPng(4, 4, [200, 201, 202, 255]);
  verifyAndReencodeBrandImage(overflow, sha256Hex(overflow));

  assert.equal(verifyAndReencodeBrandImage(imgB, shaB), firstB, 'LRU-refreshed entry must remain cached');
  const recomputedA = verifyAndReencodeBrandImage(imgA, shaA);
  assert.notEqual(recomputedA, firstA, 'evicted oldest entry must be recomputed');
  assert.deepEqual(recomputedA, firstA);
});
