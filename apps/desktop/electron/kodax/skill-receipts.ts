import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import {
  canonProjectRoot,
  spaceExtensionsRecoverSkillChannel,
  type ChannelInput,
  type ChannelOutput,
} from '@kodax-space/space-ipc-schema';
import { getSpaceDataDir } from './data-paths.js';
import { replaceFileWithoutFollowingAliases, writeNewFileExclusive } from './atomic-file.js';

type Query = ChannelInput<'space.extensions.recoverSkill'>;
type Receipt = ChannelOutput<'space.extensions.recoverSkill'>;

const record = z
  .object({
    owner: z.string(),
    fingerprint: z.string(),
    receipt: spaceExtensionsRecoverSkillChannel.output,
  })
  .strict()
  .or(z.literal('chat'));
const conflict = 'Operation reused for a different request';
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
// One local Host store per KODAX_HOME. Keep its fences there across daemon
// restarts and Session deletion. Host Run receipts have no fixed expiry.
const file = (id: string) => path.join(getSpaceDataDir(), 'skill-receipts', digest(id));

export function skillFingerprint(
  senderId: number,
  input: ChannelInput<'space.extensions.sendSkill'>,
) {
  return 'skill:' + digest(JSON.stringify([senderId, input]));
}

function owner({ sessionId, surface, projectRoot, operationId }: Query) {
  const root = canonProjectRoot(projectRoot, process.platform === 'win32');
  return digest(JSON.stringify([sessionId, surface, root, operationId]));
}

async function read(id: string) {
  try {
    return record.parse(JSON.parse(await fs.readFile(file(id), 'utf8')));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw new Error('Skill receipt unavailable');
  }
}

async function reserve(id: string, value: z.infer<typeof record>) {
  const name = file(id);
  try {
    await fs.mkdir(path.dirname(name), { recursive: true });
    await writeNewFileExclusive(name, Buffer.from(JSON.stringify(value)), conflict);
  } catch {
    throw new Error('Operation reservation unavailable');
  }
}

export async function checkChatOperation(operationId: string, supportsSkills: boolean) {
  const saved = await read(operationId);
  if (saved === 'chat') return;
  if (saved) throw new Error(conflict);
  // Only a profile with exact admission needs a cross-kind reservation for a new chat.
  if (supportsSkills) await reserve(operationId, 'chat');
}

export async function skillOperation(query: Query, fingerprint?: string) {
  const saved = await read(query.operationId);
  if (!saved) return;
  if (
    saved === 'chat' ||
    saved.owner !== owner(query) ||
    (fingerprint && fingerprint !== saved.fingerprint)
  )
    throw new Error(conflict);
  return saved;
}

// Reserve before the first possible Host call. Keep the binding and its evidence in memory only.
export async function reserveSkillOperation(
  query: Query,
  fingerprint: string,
  reason?: Extract<Receipt, { state: 'rejected' }>['reason'],
): Promise<Receipt> {
  const receipt: Receipt = reason ? { state: 'rejected', reason } : { state: 'unknown' };
  try {
    await reserve(query.operationId, { owner: owner(query), fingerprint, receipt });
    return receipt;
  } catch {
    return { state: 'rejected', reason: 'unavailable' };
  }
}

export async function saveSkillReceipt(query: Query, fingerprint: string, receipt: Receipt) {
  if (receipt.state !== 'unknown') {
    const bytes = Buffer.from(JSON.stringify({ owner: owner(query), fingerprint, receipt }));
    try {
      await replaceFileWithoutFollowingAliases(file(query.operationId), bytes, conflict);
    } catch {
      // The prior reservation still fences off resubmission. Keep the factual reply.
      console.warn('[skill] Unable to persist the admission receipt');
    }
  }
  return receipt;
}
