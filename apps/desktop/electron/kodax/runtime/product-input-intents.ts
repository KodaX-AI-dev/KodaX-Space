import { createHash } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import type { ClientSubmitInput, HostCallParams } from '@kodax-ai/kodax/client';
import { getSpaceDataDir } from '../data-paths.js';
import { writeNewFileExclusive } from '../atomic-file.js';

/** An input as Space sends it, with the prompt entries it carries (a Partner's evidence). */
export type ProductInputIntent = ClientSubmitInput & {
  readonly prompt?: HostCallParams<'input.submit'>['prompt'];
};

const MANAGED_RUN_CONTEXT_MARKER = /=+\s*(End\s+)?Managed\s+Run\s+Context\s*=+/i;
const MAX_EPHEMERAL_TEXT_TOTAL = 16_000;
const MAX_EPHEMERAL_IMAGES_TOTAL = 8;

const artifact = z
  .object({
    kind: z.enum(['image', 'file', 'video']),
    path: z.string(),
    mediaType: z.string().optional(),
    mimeType: z.string().optional(),
    name: z.string().optional(),
    source: z.enum(['user-inline', 'clipboard', 'drag-drop', 'file-picker']).optional(),
    description: z.string().optional(),
  })
  .strict();
const inputSchema = z
  .object({
    sessionId: z.string(),
    inputId: z.string(),
    text: z.string(),
    delivery: z.enum(['immediate', 'after_turn', 'steer', 'redirect']).optional(),
    targetRunId: z.string().optional(),
    inputArtifacts: z.array(artifact).optional(),
    prompt: z
      .object({
        kodaxGuidance: z.enum(['keep', 'omit']).optional(),
        context: z
          .array(
            z
              .object({ key: z.string(), kind: z.enum(['rule', 'reference']), text: z.string() })
              .strict(),
          )
          .optional(),
        ephemeral: z
          .array(
            z
              .object({
                key: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/),
                text: z.string().max(MAX_EPHEMERAL_TEXT_TOTAL).regex(/\S/).optional(),
                images: z
                  .array(
                    z
                      .object({
                        blobId: z.string().min(1).max(1024),
                        name: z.string().max(256).regex(/\S/).optional(),
                      })
                      .strict(),
                  )
                  .min(1)
                  .max(MAX_EPHEMERAL_IMAGES_TOTAL)
                  .optional(),
              })
              .strict()
              .refine(
                (entry) => entry.text !== undefined || (entry.images && entry.images.length > 0),
                { message: 'ephemeral entry requires text or images' },
              ),
          )
          .max(16)
          .superRefine((entries, ctx) => {
            const seen = new Set<string>();
            let totalImages = 0;
            let totalText = 0;
            entries.forEach((entry, index) => {
              if (seen.has(entry.key)) {
                ctx.addIssue({
                  code: z.ZodIssueCode.custom,
                  message: `duplicate ephemeral key ${entry.key}`,
                  path: [index, 'key'],
                });
              }
              seen.add(entry.key);
              if (entry.text !== undefined) {
                if (MANAGED_RUN_CONTEXT_MARKER.test(entry.text)) {
                  ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    message: 'ephemeral text contains reserved Managed Run Context marker',
                    path: [index, 'text'],
                  });
                }
                totalText += entry.text.length;
              }
              entry.images?.forEach((image, imageIndex) => {
                if (image.name !== undefined && MANAGED_RUN_CONTEXT_MARKER.test(image.name)) {
                  ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    message: 'ephemeral image name contains reserved Managed Run Context marker',
                    path: [index, 'images', imageIndex, 'name'],
                  });
                }
              });
              totalImages += entry.images?.length ?? 0;
            });
            if (totalText > MAX_EPHEMERAL_TEXT_TOTAL) {
              ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: `ephemeral text total ${totalText}; the limit is ${MAX_EPHEMERAL_TEXT_TOTAL}`,
              });
            }
            if (totalImages > MAX_EPHEMERAL_IMAGES_TOTAL) {
              ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: `ephemeral images total ${totalImages}; the limit is ${MAX_EPHEMERAL_IMAGES_TOTAL}`,
              });
            }
          })
          .optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .transform(({ inputArtifacts, ...input }) =>
    inputArtifacts?.length ? { ...input, inputArtifacts } : input,
  );
const recordSchema = z
  .object({ principal: z.string(), input: inputSchema, withdrawn: z.literal(true).optional() })
  .strict();
const MAX_BYTES = 32 * 1024 * 1024;

function intentPath(principal: string, sessionId: string, inputId: string) {
  const id = createHash('sha256')
    .update(JSON.stringify([principal, sessionId, inputId]))
    .digest('hex');
  return path.join(getSpaceDataDir(), 'input-intents', `${id}.json`);
}

/** Space recovery material only; the Host remains the single input/Session authority. */
export async function captureProductInput(
  principal: string,
  input: ProductInputIntent,
): Promise<void> {
  const value = recordSchema.parse({
    principal,
    input: JSON.parse(JSON.stringify(input)) as unknown,
  });
  const bytes = Buffer.from(JSON.stringify(value));
  if (bytes.length > MAX_BYTES) throw new Error('Input recovery record is too large.');
  const file = intentPath(principal, input.sessionId, input.inputId);
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  try {
    await writeNewFileExclusive(file, bytes, 'Input recovery record already exists.');
  } catch (error) {
    const existing = await readProductInput(principal, input.sessionId, input.inputId);
    if (!isDeepStrictEqual(existing, value.input)) throw error;
  }
}

async function readProductRecord(principal: string, sessionId: string, inputId: string) {
  const file = intentPath(principal, sessionId, inputId);
  let handle;
  try {
    const before = await fs.lstat(file);
    if (!before.isFile() || before.isSymbolicLink() || before.size > MAX_BYTES)
      throw new Error('Invalid input recovery record.');
    handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const opened = await handle.stat();
    if (opened.dev !== before.dev || opened.ino !== before.ino || opened.size !== before.size)
      throw new Error('Input recovery record changed.');
    const bytes = Buffer.alloc(opened.size + 1);
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
    if (bytesRead !== opened.size) throw new Error('Input recovery record changed.');
    let value: unknown;
    try {
      value = JSON.parse(bytes.subarray(0, bytesRead).toString('utf8')) as unknown;
    } catch {
      throw new Error('Invalid input recovery record.');
    }
    const parsed = recordSchema.safeParse(value);
    if (!parsed.success) throw new Error('Invalid input recovery record.');
    const record = parsed.data;
    if (
      record.principal !== principal ||
      record.input.sessionId !== sessionId ||
      record.input.inputId !== inputId
    )
      throw new Error('Input recovery identity changed.');
    // Artifact variants have already crossed the SDK Product input boundary when captured.
    // `withdrawn` marks a record an earlier Space took back through the v1 Host.
    return { input: record.input as ProductInputIntent, withdrawn: record.withdrawn };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  } finally {
    await handle?.close();
  }
}

export async function readProductInput(principal: string, sessionId: string, inputId: string) {
  return (await readProductRecord(principal, sessionId, inputId))?.input;
}

export async function readPendingProductInput(
  principal: string,
  sessionId: string,
  inputId: string,
) {
  const record = await readProductRecord(principal, sessionId, inputId);
  return record?.withdrawn ? undefined : record?.input;
}
