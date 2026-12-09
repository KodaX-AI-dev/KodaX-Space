import {
  sessionProductItemSchema,
  type SessionImageAttachment,
  type SessionProductItem,
} from '@kodax-space/space-ipc-schema';
import {
  issueSessionImageAttachment,
  issueHostImageAttachment,
} from '../../window/session-attachment-protocol.js';
import { readHostImage, type HostBlobReader } from './host-image.js';
import { imageBlobs, toProductItem, type HostViewItem } from './host-transcript.js';

/**
 * Only image capabilities are adapted; item IDs, text and order remain SDK-owned. Tool images
 * are read through the Host. A user image first tries Space's own clipboard sandbox (sessions
 * saved before KodaX 0.7.97-beta.5), then the Host, which pins every accepted input image.
 */
export async function projectProductItems(
  sessionId: string,
  items: readonly HostViewItem[],
  previous: readonly SessionProductItem[] = [],
  readBlob?: HostBlobReader,
): Promise<SessionProductItem[]> {
  return Promise.all(
    items.map(async (item) => {
      const fields = toProductItem(item);
      const imageEntries =
        fields.attachments?.filter((attachment) => attachment.kind === 'image') ?? [];
      if (imageEntries.length === 0) return sessionProductItemSchema.parse(fields);
      const retained = previous.find((candidate) => candidate.id === item.id);
      const sameImages =
        imageKey(retained?.attachments?.filter((attachment) => attachment.kind === 'image')) ===
        imageKey(imageEntries);
      const blobs = imageBlobs(item);
      const imageAttachments =
        sameImages && retained?.imageAttachments
          ? retained.imageAttachments
          : await Promise.all(
              imageEntries.map((attachment, ordinal) =>
                projectImage(
                  sessionId,
                  item,
                  attachment,
                  blobs[ordinal]!.blobId,
                  ordinal,
                  readBlob,
                ),
              ),
            );
      return sessionProductItemSchema.parse({ ...fields, imageAttachments });
    }),
  );
}

function imageKey(attachments: SessionProductItem['attachments'] | undefined): string {
  return JSON.stringify(
    attachments?.map(({ kind, path, mediaType }) => [kind, path, mediaType ?? null]),
  );
}

async function projectImage(
  sessionId: string,
  item: HostViewItem,
  attachment: { readonly path: string; readonly mediaType?: string },
  blobId: string,
  ordinal: number,
  readBlob?: HostBlobReader,
): Promise<SessionImageAttachment> {
  const local = () =>
    issueSessionImageAttachment({ sessionId, artifactPath: attachment.path, ordinal });
  if (!readBlob) return local();
  const host = () =>
    issueHostImageAttachment(
      sessionId,
      item.id,
      ordinal,
      () => readHostImage(readBlob, blobId),
      attachment.mediaType ?? 'image/png',
    );
  if (item.type === 'tool') return host();
  const sandboxed = await local();
  return sandboxed.status === 'available' ? sandboxed : host();
}
