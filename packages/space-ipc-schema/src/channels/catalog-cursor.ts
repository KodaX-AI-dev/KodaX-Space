import { z } from 'zod';

// A continuation identifies an offset and the ordered catalog it belongs to.
export const catalogCursor = z
  .string()
  .max(80)
  .regex(/^[1-9][0-9]{0,14}:[a-f0-9]{64}$/)
  .optional();

export function parseCatalogCursor(value: string) {
  const parsed = catalogCursor.safeParse(value);
  if (!parsed.success || !parsed.data) return undefined;
  const separator = parsed.data.indexOf(':');
  return {
    offset: Number(parsed.data.slice(0, separator)),
    digest: parsed.data.slice(separator + 1),
  };
}

export function formatCatalogCursor(offset: number, digest: string): string {
  return catalogCursor.unwrap().parse(String(offset) + ':' + digest);
}
