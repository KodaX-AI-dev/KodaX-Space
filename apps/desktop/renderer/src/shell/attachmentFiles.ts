import type { InputVideoMediaType } from '@kodax-space/space-ipc-schema';

export type InlineImageMediaType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
export type InlineVideoMediaType = InputVideoMediaType;

const INLINE_IMAGE_MIME_TYPES: Readonly<Record<string, InlineImageMediaType>> = {
  'image/png': 'image/png',
  'image/x-png': 'image/png',
  'image/jpeg': 'image/jpeg',
  'image/jpg': 'image/jpeg',
  'image/pjpeg': 'image/jpeg',
  'image/webp': 'image/webp',
  'image/gif': 'image/gif',
};

const INLINE_IMAGE_EXTENSION_TYPES: Readonly<Record<string, InlineImageMediaType>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.jfif': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

// Matches KodaX FEATURE_338 KODAX_VIDEO_MEDIA_TYPES strictly; .ts/.mts/.cts are never video.
const INLINE_VIDEO_MIME_TYPES: Readonly<Record<string, InlineVideoMediaType>> = {
  'video/mp4': 'video/mp4',
  'video/mpeg': 'video/mpeg',
  'video/quicktime': 'video/quicktime',
  'video/x-msvideo': 'video/x-msvideo',
  'video/avi': 'video/x-msvideo',
  'video/x-flv': 'video/x-flv',
  'video/webm': 'video/webm',
  'video/x-ms-wmv': 'video/x-ms-wmv',
  'video/3gpp': 'video/3gpp',
};

const INLINE_VIDEO_EXTENSION_TYPES: Readonly<Record<string, InlineVideoMediaType>> = {
  '.mp4': 'video/mp4',
  '.mpeg': 'video/mpeg',
  '.mpg': 'video/mpeg',
  '.mov': 'video/quicktime',
  '.avi': 'video/x-msvideo',
  '.flv': 'video/x-flv',
  '.webm': 'video/webm',
  '.wmv': 'video/x-ms-wmv',
  '.3gp': 'video/3gpp',
  '.3gpp': 'video/3gpp',
};

const NON_VIDEO_TYPESCRIPT_EXTENSIONS: ReadonlySet<string> = new Set(['.ts', '.mts', '.cts']);

/** Resolve the image type accepted by the KodaX input-artifact contract. */
export function inlineImageMediaType(
  file: Pick<File, 'name' | 'type'>,
): InlineImageMediaType | null {
  const mime = file.type.trim().toLowerCase().split(';', 1)[0] ?? '';
  const byMime = INLINE_IMAGE_MIME_TYPES[mime];
  if (byMime) return byMime;
  if (mime && mime !== 'application/octet-stream' && mime !== 'binary/octet-stream') return null;

  const dot = file.name.lastIndexOf('.');
  if (dot < 0) return null;
  return INLINE_IMAGE_EXTENSION_TYPES[file.name.slice(dot).toLowerCase()] ?? null;
}

export function isSupportedInlineImage(file: Pick<File, 'name' | 'type'>): boolean {
  return inlineImageMediaType(file) !== null;
}

/** Resolve the native video type accepted by KodaX FEATURE_338 (never .ts/.mts/.cts). */
export function inlineVideoMediaType(
  file: Pick<File, 'name' | 'type'>,
): InlineVideoMediaType | null {
  const dot = file.name.lastIndexOf('.');
  const ext = dot >= 0 ? file.name.slice(dot).toLowerCase() : '';
  if (NON_VIDEO_TYPESCRIPT_EXTENSIONS.has(ext)) return null;

  const mime = file.type.trim().toLowerCase().split(';', 1)[0] ?? '';
  const byMime = INLINE_VIDEO_MIME_TYPES[mime];
  if (byMime) return byMime;
  if (mime && mime !== 'application/octet-stream' && mime !== 'binary/octet-stream') return null;

  return ext ? (INLINE_VIDEO_EXTENSION_TYPES[ext] ?? null) : null;
}

export function isSupportedInlineVideo(file: Pick<File, 'name' | 'type'>): boolean {
  return inlineVideoMediaType(file) !== null;
}

function uniqueImageFiles(files: ArrayLike<File | null>): File[] {
  const images: File[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < files.length; index += 1) {
    const file = files[index];
    if (!file || !file.type.startsWith('image/')) continue;
    const key = `${file.name}:${file.size}:${file.type}:${file.lastModified}`;
    if (seen.has(key)) continue;
    seen.add(key);
    images.push(file);
  }
  return images;
}

/**
 * Read image files from one canonical clipboard representation.
 * Chromium can expose the same pasted bitmap through both `files` and `items`,
 * with different generated names or timestamps. Merging both lists therefore
 * creates two pending artifacts for a single paste. Prefer `files`, then fall
 * back to `items` for clipboard implementations that leave `files` empty.
 */
export function clipboardImageFiles(data: Pick<DataTransfer, 'files' | 'items'>): File[] {
  const files = uniqueImageFiles(data.files);
  if (files.length > 0) return files;

  const itemFiles: Array<File | null> = [];
  for (let index = 0; index < data.items.length; index += 1) {
    const item = data.items[index];
    if (item?.kind === 'file' && item.type.startsWith('image/')) {
      itemFiles.push(item.getAsFile());
    }
  }
  return uniqueImageFiles(itemFiles);
}

export interface PendingAttachmentGate {
  begin(): () => void;
  isPending(): boolean;
}

/**
 * Tracks asynchronous attachment preparation without relying on a React render
 * to make the pending state observable to keyboard handlers.
 */
export function createPendingAttachmentGate(
  onPendingChange: (pending: boolean) => void,
): PendingAttachmentGate {
  let pendingCount = 0;

  return {
    begin(): () => void {
      pendingCount += 1;
      if (pendingCount === 1) onPendingChange(true);

      let released = false;
      return () => {
        if (released) return;
        released = true;
        pendingCount = Math.max(0, pendingCount - 1);
        if (pendingCount === 0) onPendingChange(false);
      };
    },
    isPending(): boolean {
      return pendingCount > 0;
    },
  };
}
