import type { ChannelOutput, SessionProductItem } from '@kodax-space/space-ipc-schema';

const MAX_BODY_LENGTH = 16 * 1024 * 1024;

async function readBeforeDeadline(
  read: () => Promise<ChannelOutput<'session.productItem'>>,
  deadline: number,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      read(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('SDK item body read timed out.')),
          Math.max(0, deadline - Date.now()),
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export function productItemBodyLength(
  item: SessionProductItem,
  part: 'text' | 'input',
): number | undefined {
  if (part === 'input') return item.tool?.totalInputLength;
  // A positive offset denotes a suffix, even if an older snapshot omitted the optional total.
  const offset = item.textOffset ?? 0;
  return item.totalTextLength ?? (offset > 0 ? offset + item.text.length : undefined);
}

export function isProductItemPreview(item: SessionProductItem, part: 'text' | 'input'): boolean {
  const length = productItemBodyLength(item, part);
  if (length === undefined) return false;
  return part === 'input'
    ? (item.tool?.inputText ?? '').length !== length
    : item.text.length !== length || (item.textOffset ?? 0) !== 0;
}

/**
 * Reads a whole item part through Host cursors (`item.read`). The Host fences each cursor
 * to the item's text version: a rewritten item answers `changed` and the read fails.
 */
export async function readProductItemText(
  item: SessionProductItem,
  read: (cursor?: string) => Promise<ChannelOutput<'session.productItem'>>,
  part: 'text' | 'input' | 'output' = 'text',
): Promise<string> {
  if (part !== 'output' && !isProductItemPreview(item, part))
    return part === 'input' ? (item.tool?.inputText ?? '') : item.text;
  let text = '';
  let total: number | undefined;
  let cursor: string | undefined;
  const deadline = Date.now() + 15_000;
  for (;;) {
    if (Date.now() > deadline) throw new Error('SDK item body read timed out.');
    const chunk = await readBeforeDeadline(() => read(cursor), deadline);
    if (!chunk || 'changed' in chunk) throw new Error('SDK item changed during body read.');
    total ??= chunk.total;
    if (total > MAX_BODY_LENGTH) throw new Error('SDK item exceeds the body read limit.');
    if (chunk.total !== total || text.length + chunk.text.length > total)
      throw new Error('SDK item changed during body read.');
    text += chunk.text;
    if (chunk.nextCursor === undefined) {
      if (text.length !== total) throw new Error('SDK item body ended before its declared length.');
      return text;
    }
    if (chunk.nextCursor === cursor || chunk.text.length === 0)
      throw new Error('SDK item changed during body read.');
    cursor = chunk.nextCursor;
  }
}
