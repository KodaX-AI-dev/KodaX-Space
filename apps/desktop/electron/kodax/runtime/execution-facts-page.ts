/**
 * A v2 stats cursor the Host let go of fails with `resync_required`; the read
 * restarts from the first page and says so. Executable input is never replayed.
 */
export async function readExecutionFactsPage<T extends object>(
  read: (options: { readonly cursor?: string; readonly limit?: number }) => Promise<T>,
  options: { readonly cursor?: string; readonly limit?: number },
): Promise<T & { readonly reset?: true }> {
  try {
    return await read(options);
  } catch (error: unknown) {
    if (
      options.cursor === undefined ||
      !error ||
      typeof error !== 'object' ||
      !('kodaxCode' in error) ||
      error.kodaxCode !== 'resync_required'
    )
      throw error;
    return { ...(await read({ limit: options.limit })), reset: true };
  }
}
