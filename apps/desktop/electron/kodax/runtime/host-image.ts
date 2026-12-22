import { createHash } from 'node:crypto';
import type { HostCallResult } from '@kodax-ai/kodax/client';

type HostBlobChunk = HostCallResult<'blob.read', 'local'>;
/** Reads one chunk of a Session blob through the Host (`blob.read`). */
export type HostBlobReader = (blobId: string, cursor?: string) => Promise<HostBlobChunk>;

export type HostImageMediaType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';

/** Formats Space previews; the SDK Host reads exactly these image types. */
export const HOST_IMAGE_MEDIA_TYPES: ReadonlySet<string> = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

export interface HostImage {
  readonly bytes: Uint8Array;
  readonly mediaType: HostImageMediaType;
}

/** Read only the Host-named blob of an item, never a renderer-supplied file path. */
export async function readHostImage(reader: HostBlobReader, blobId: string): Promise<HostImage> {
  const chunks: Buffer[] = [];
  let length = 0;
  let cursor: string | undefined;
  let first: HostBlobChunk | undefined;
  for (let count = 0; count < 64; count++) {
    const chunk = validateChunk(await reader(blobId, cursor), first);
    first ??= chunk;
    const bytes = Buffer.from(chunk.data, 'base64');
    length += bytes.length;
    if (!bytes.length || length > chunk.byteLength) throw new Error('Invalid Host image length.');
    chunks.push(bytes);
    if (chunk.nextCursor !== undefined) {
      cursor = chunk.nextCursor;
      continue;
    }
    const complete = Buffer.concat(chunks);
    await validateImage(complete, chunk);
    return { bytes: complete, mediaType: chunk.mediaType as HostImageMediaType };
  }
  throw new Error('Host image exceeded the chunk limit.');
}

function validateChunk(chunk: HostBlobChunk, first?: HostBlobChunk): HostBlobChunk {
  if (
    !HOST_IMAGE_MEDIA_TYPES.has(chunk.mediaType) ||
    !Number.isSafeInteger(chunk.byteLength) ||
    chunk.byteLength <= 0 ||
    chunk.byteLength > MAX_IMAGE_BYTES ||
    !/^[a-f0-9]{64}$/.test(chunk.sha256) ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(chunk.data)
  )
    throw new Error('Invalid Host image chunk.');
  if (
    first &&
    (chunk.sha256 !== first.sha256 ||
      chunk.mediaType !== first.mediaType ||
      chunk.byteLength !== first.byteLength)
  )
    throw new Error('Host image changed during reading.');
  return chunk;
}

async function validateImage(bytes: Buffer, chunk: HostBlobChunk): Promise<void> {
  if (
    bytes.length !== chunk.byteLength ||
    createHash('sha256').update(bytes).digest('hex') !== chunk.sha256
  )
    throw new Error('Host image integrity check failed.');
  const { validateImageBytes } = await import('@kodax-ai/kodax/media');
  const validation = await validateImageBytes(bytes);
  if (validation.status !== 'valid' || validation.mediaType !== chunk.mediaType)
    throw new Error('Host image integrity check failed.');
}
