export interface AttachmentPathForOverlay {
  readonly kind: 'file' | 'directory';
  readonly path: string;
}

const OVERLAY_HEADER = [
  'Attached local paths are exact absolute paths from the operating system.',
  'JSON-decode each `path` value before passing it to filesystem tools.',
  '<attached_paths>',
].join('\n');
const OVERLAY_FOOTER = '</attached_paths>';

/**
 * Build model-only context for non-image attachments. The visible/persisted
 * user prompt keeps its renderer file link; filesystem tools receive the exact
 * native path through this overlay instead.
 */
export function buildAttachmentPathOverlay(
  paths: readonly AttachmentPathForOverlay[] | undefined,
): string | undefined {
  if (!paths || paths.length === 0) return undefined;

  return [OVERLAY_HEADER, JSON.stringify(paths, null, 2), OVERLAY_FOOTER].join('\n');
}

/**
 * The Coder daemon takes the overlay as part of the input text (`prompt\n\noverlay`), so it is
 * stored in the session history. Display surfaces show the prompt without it; the file link in
 * the prompt already identifies the attachment.
 */
export function stripAttachmentPathOverlay(text: string): string {
  const start = text.lastIndexOf(`\n\n${OVERLAY_HEADER}\n`);
  if (start < 0 || !text.trimEnd().endsWith(OVERLAY_FOOTER)) return text;
  return text.slice(0, start);
}
