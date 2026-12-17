import { parseCatalogCursor, formatCatalogCursor } from '@kodax-space/space-ipc-schema';
import { createHash } from 'node:crypto';

export class CatalogChangedError extends Error {}

// Host lists are complete. Keep IPC bounded without holding per-window snapshots.
// A changed ordering invalidates the continuation instead of skipping or repeating rows.
export function catalogPage<T>(
  rows: readonly T[],
  limit: number,
  cursor?: string,
  identity?: (row: T) => string,
) {
  if (cursor === undefined && rows.length <= limit) return { items: [...rows] };
  const digest = createHash('sha256')
    .update(JSON.stringify(identity ? rows.map(identity) : rows))
    .digest('hex');
  const page = cursor === undefined ? undefined : parseCatalogCursor(cursor);
  const offset = page?.offset ?? 0;
  if (
    cursor !== undefined &&
    (page?.digest !== digest || offset % limit !== 0 || offset >= rows.length)
  ) {
    throw new CatalogChangedError('Catalog changed. Refresh to read the current list.');
  }
  const end = offset + limit;
  return {
    items: rows.slice(offset, end),
    ...(end < rows.length ? { nextCursor: formatCatalogCursor(end, digest) } : {}),
  };
}
