import { createHash } from 'node:crypto';
import {
  readHostImage,
  type HostBlobReader,
} from '../../../apps/desktop/electron/kodax/runtime/host-image.js';

export async function visualReviewProvider(provider: string, optIn: string | undefined) {
  if (optIn !== '1') return;
  const { KODAX_PROVIDER_SNAPSHOTS } = await import('@kodax-ai/kodax/llm');
  return Object.entries(KODAX_PROVIDER_SNAPSHOTS).find(
    ([id, entry]) => id === provider && entry.capabilityProfile.transport !== 'cli-bridge',
  )?.[0];
}

export async function readReportPng(read: HostBlobReader, blobId: string, expectedSha256: string) {
  const image = await readHostImage(read, blobId);
  const bytes = Buffer.from(image.bytes);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (image.mediaType !== 'image/png' || sha256 !== expectedSha256)
    throw new Error('Host image does not match the final PNG.');
  return {
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
    sha256,
    bytes: bytes.length,
  };
}

export interface TranscriptImage {
  toolId: string;
  path: string;
  mediaType?: string;
  sourceKey?: string;
  readId?: string;
  sha256?: string;
}

// A script's result belongs to the cell, but its visual observation belongs to the read leaf.
export function findReportRead(
  images: TranscriptImage[],
  tools: readonly { toolId: string; name: string; result?: string }[],
  reportPath: string,
  sha256: string,
) {
  const succeeded = (id: string | undefined, name: string) =>
    tools.some((tool) => tool.toolId === id && tool.name === name && tool.result === 'succeeded');
  return images.findLast(
    (image) =>
      image.mediaType === 'image/png' &&
      image.sourceKey === 'read:' + reportPath &&
      image.sha256 === sha256 &&
      succeeded(image.readId, 'read') &&
      (image.toolId === image.readId || succeeded(image.toolId, 'script_exec')),
  );
}
