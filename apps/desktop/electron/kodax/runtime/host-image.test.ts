import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import type { HostCallResult } from '@kodax-ai/kodax/client';
import { readHostImage } from './host-image.js';
import {
  issueHostImageAttachment,
  handleSessionAttachmentProtocolRequest,
  revokeSessionAttachmentPreviews,
} from '../../window/session-attachment-protocol.js';

type Chunk = HostCallResult<'blob.read', 'local'>;
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);
const chunk: Chunk = {
  mediaType: 'image/png',
  data: png.toString('base64'),
  sha256: createHash('sha256').update(png).digest('hex'),
  byteLength: png.length,
};

test('blob chunks reject a wrong digest, type, overflow, empty data and short totals', async () => {
  for (const invalid of [
    { ...chunk, sha256: '0'.repeat(64) },
    { ...chunk, mediaType: 'image/gif' },
    { ...chunk, mediaType: 'image/svg+xml' },
    { ...chunk, byteLength: 10 * 1024 * 1024 + 1 },
    { ...chunk, data: '' },
    { ...chunk, byteLength: png.length - 1 },
    { ...chunk, byteLength: png.length + 1 },
  ])
    await assert.rejects(readHostImage(async () => invalid, 'blob'));
});

test('continuation follows the Host cursor and pins the first digest', async () => {
  const cursors: (string | undefined)[] = [];
  const first = { ...chunk, data: png.subarray(0, 32).toString('base64'), nextCursor: 'c1' };
  const rest = { ...chunk, data: png.subarray(32).toString('base64') };
  const read = await readHostImage(async (blobId, cursor) => {
    assert.equal(blobId, 'blob');
    cursors.push(cursor);
    return cursor === undefined ? first : rest;
  }, 'blob');
  assert.deepEqual(cursors, [undefined, 'c1']);
  assert.deepEqual(read.bytes, png);
  await assert.rejects(
    readHostImage(
      async (_id, cursor) => (cursor === undefined ? first : { ...rest, sha256: '1'.repeat(64) }),
      'blob',
    ),
    /changed/,
  );
});

for (const [mediaType, base64] of [
  [
    'image/jpeg',
    '/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAf/AABEIAC4AoAMBEQACEQEDEQH/xAGiAAABBQEBAQEBAQAAAAAAAAAAAQIDBAUGBwgJCgsQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+gEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoLEQACAQIEBAMEBwUEBAABAncAAQIDEQQFITEGEkFRB2FxEyIygQgUQpGhscEJIzNS8BVictEKFiQ04SXxFxgZGiYnKCkqNTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqCg4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2dri4+Tl5ufo6ery8/T19vf4+fr/2gAMAwEAAhEDEQA/APznr/fA/wArwoAKACgAoAKACgAoAKACgAoAKACgAoAKACgAoAKACgAoAKACgAoAKACgAoAKACgAoAKACgAoAKACgAoAKACgAoAKACgAoAKACgAoAKACgAoAKACgAoAKACgAoAKACgAoAKACgAoAKACgAoAKACgAoAKACgAoAKACgAoAKACgAoAKACgAoAKACgAoAKACgAoAKACgAoAKACgAoAKACgAoAKACgAoAKACgAoAKACgAoAKACgAoAKACgAoAKACgAoAKACgAoAKACgAoAKACgAoAKAP/2Q==',
  ],
  [
    'image/webp',
    'UklGRjoAAABXRUJQVlA4IC4AAADQAQCdASoCAAIAAUAmJaACdLoB+AADsAD+771X/rgPzgPzgP5lv/zYEDND50AA',
  ],
  [
    'image/gif',
    'R0lGODlhAgACAPAAAP8AAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQACgAAACwAAAAAAgACAAACAoRRACH5BAAKAAAALAAAAAACAAIAgAAA/wAAAAIChFEAOw==',
  ],
] as const) {
  test(`Host image preserves ${mediaType} bytes and validates the actual media type`, async () => {
    const bytes = Buffer.from(base64, 'base64');
    const content: Chunk = {
      mediaType,
      data: base64,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      byteLength: bytes.length,
    };
    const result = await readHostImage(async () => content, 'blob');
    assert.equal(result.mediaType, mediaType);
    assert.deepEqual(result.bytes, bytes);
    const preview = issueHostImageAttachment(
      'formats',
      'item',
      0,
      () => readHostImage(async () => content, 'blob'),
      mediaType,
    );
    assert.equal(preview.status, 'available');
    if (preview.status !== 'available') throw new Error('missing Host preview');
    try {
      const response = await handleSessionAttachmentProtocolRequest(preview.previewUrl, 'GET');
      assert.equal(response?.headers.get('content-type'), mediaType);
      assert.deepEqual(Buffer.from(await response!.arrayBuffer()), bytes);
    } finally {
      revokeSessionAttachmentPreviews('formats');
    }
    await assert.rejects(
      readHostImage(
        async () => ({
          ...content,
          mediaType: mediaType === 'image/jpeg' ? 'image/webp' : 'image/jpeg',
        }),
        'blob',
      ),
      /integrity/,
    );
  });
}

test('a Host image whose type Space cannot preview is reported unsupported without a capability', () => {
  const preview = issueHostImageAttachment(
    'formats',
    'item',
    0,
    async () => ({ bytes: png, mediaType: 'image/png' }),
    'image/svg+xml',
  );
  assert.equal(preview.status, 'unsupported');
  assert.equal('previewUrl' in preview, false);
});
