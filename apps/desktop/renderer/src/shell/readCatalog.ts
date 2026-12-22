import {
  parseCatalogCursor,
  type ChannelInput,
  type ChannelOutput,
  type IpcResult,
} from '@kodax-space/space-ipc-schema';
import { invokeComposerIpc } from './composerInvoke.js';

type Catalog =
  | 'slash.discover'
  | 'skill.discover'
  | 'mcp.discover'
  | 'mcp.servers'
  | 'mcp.tools'
  | 'agent.discover'
  | 'agent.external.registration.list'
  | 'agent.external.dispatchable.list';

function rows(data: ChannelOutput<Catalog>): unknown[] {
  if ('agents' in data) return data.agents;
  if ('registrations' in data) return data.registrations;
  if ('commands' in data) return data.commands;
  if ('skills' in data) return data.skills;
  if ('tools' in data) return data.tools;
  return data.servers;
}

// Search and count the whole catalog. Never display a partial result on a failed continuation.
export async function readCatalog<C extends Catalog>(
  channel: C,
  input: ChannelInput<C>,
): Promise<IpcResult<ChannelOutput<C>>> {
  const result = await readPages(channel, input);
  // The Host may finish activating an extension between pages. Retry a read once.
  if (!result.ok && result.error.code === 'CATALOG_CHANGED') {
    return readPages(channel, channel === 'mcp.tools' ? { ...input, forceRefresh: false } : input);
  }
  return result;
}

async function readPages<C extends Catalog>(
  channel: C,
  input: ChannelInput<C>,
): Promise<IpcResult<ChannelOutput<C>>> {
  const first = await invokeComposerIpc(channel, input);
  if (!first.ok || !first.data.nextCursor) return first;
  const all = rows(first.data);
  const failures = 'failed' in first.data ? first.data.failed : [];
  let cursor: string | undefined = first.data.nextCursor;
  while (cursor) {
    if (parseCatalogCursor(cursor)?.offset !== all.length + failures.length)
      return { ok: false, error: { code: 'INTERNAL', message: 'Invalid catalog cursor' } };
    const page: IpcResult<ChannelOutput<C>> = await invokeComposerIpc(channel, {
      ...input,
      cursor,
    });
    if (!page.ok) return page;
    const more = rows(page.data);
    const failed = 'failed' in page.data ? page.data.failed : [];
    if (!more.length && !failed.length)
      return { ok: false, error: { code: 'INTERNAL', message: 'Empty catalog continuation' } };
    all.push(...more);
    failures.push(...failed);
    cursor = page.data.nextCursor;
  }
  delete first.data.nextCursor;
  return first;
}
