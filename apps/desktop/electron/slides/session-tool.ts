import type { z } from 'zod';
import { builtInPicture } from '@kodax-space/space-ipc-schema';
import type { AssetStore } from '../assets/asset-store.js';
import {
  resolveSessionRunContext,
  type SdkToolExecutionContextLike,
  type SessionRunContext,
} from '../kodax/session-run-context.js';

export type ToolHandler = (
  input: Record<string, unknown>,
  context?: SdkToolExecutionContextLike,
) => Promise<string>;

/** A tool that belongs to a session: checks its input and says what was wrong in words. */
export function sessionTool<T>(
  name: string,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  /** What the edits throw when they do not fit; the work is then left as it was. */
  Refused: new (message: string) => Error,
  body: (input: T, ctx: SessionRunContext) => Promise<string>,
): ToolHandler {
  return async (input, toolContext) => {
    const ctx = resolveSessionRunContext(toolContext);
    if (!ctx) return `Error: ${name} was called outside an active session run.`;
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return `Error: ${issue?.path.join('.') || 'input'}: ${issue?.message ?? 'invalid'}`;
    }
    try {
      return await body(parsed.data, ctx);
    } catch (error) {
      if (error instanceof Refused) return `Error: ${error.message}. Nothing changed.`;
      throw error;
    }
  };
}

/** An id the model made up would leave a hole on the page, so it is refused with the real ones. */
export async function unknownPicture(
  assets: Pick<AssetStore, 'list' | 'get'>,
  used: Iterable<string>,
): Promise<string | null> {
  for (const id of new Set(used)) {
    if (builtInPicture(id) || (await assets.get(id))?.kind === 'image') continue;
    const known = (await assets.list()).filter((asset) => asset.kind === 'image');
    const list = known.map((asset) => `${asset.id} (${asset.name})`).join(', ');
    return `Error: there is no picture "${id}" in Assets. Pictures: ${list || 'none yet'}. Nothing changed.`;
  }
  return null;
}

export const movedOn = (what: string, read: string, current: number, asked: number): string =>
  `Error: the ${what} is at version ${current}, not ${asked}. The user may have edited it. Read it with ${read}, then apply your change to what is there now.`;
