import { randomUUID } from 'node:crypto';
import {
  memoryNoteSchema,
  memoryNoteWithBodySchema,
  type ChannelInput,
  type ChannelOutput,
} from '@kodax-space/space-ipc-schema';
import type { KodaXHostClient } from '@kodax-ai/kodax/client';
import { kodaxHost } from '../kodax/host.js';

/**
 * KodaX Memory notes (FEATURE_308). The Host owns the notes; Space reads and
 * changes them only through the Host's v2 `memory.*` methods, naming the
 * session's project so the Host picks the same notes its Runs read.
 */
export interface MemorySessionContext {
  readonly sessionId: string;
  readonly projectRoot: string;
  readonly surface?: 'code' | 'partner';
}

/** The part of the v2 Host client this service uses. */
export type MemoryNotesHost = Pick<KodaXHostClient<'local'>, 'call'>;

export interface MemoryNotesServiceDeps {
  readonly hostClient: () => Promise<MemoryNotesHost>;
  readonly resolveSession: (sessionId: string) => Promise<MemorySessionContext | null>;
}

export class MemoryNotesService {
  constructor(private readonly deps: MemoryNotesServiceDeps) {}

  /** The Host and the project whose notes this session's Runs read. */
  private async target(
    sessionId: string,
  ): Promise<{ readonly host: MemoryNotesHost; readonly projectRoot: string }> {
    const session = await this.deps.resolveSession(sessionId);
    if (!session) throw new Error(`session not found: ${sessionId}`);
    if (session.surface === 'partner') {
      throw new Error('KodaX Memory is available from the Coder surface only');
    }
    return { host: await this.deps.hostClient(), projectRoot: session.projectRoot };
  }

  async list(input: ChannelInput<'memory.list'>): Promise<ChannelOutput<'memory.list'>> {
    const { host, projectRoot } = await this.target(input.sessionId);
    const result = await host.call('memory.list', { projectRoot });
    return { notes: result.items.map((item) => memoryNoteSchema.parse(item)) };
  }

  async get(input: ChannelInput<'memory.get'>): Promise<ChannelOutput<'memory.get'>> {
    const { host, projectRoot } = await this.target(input.sessionId);
    const result = await host.call('memory.get', { projectRoot, scope: input.scope, id: input.id });
    return { note: memoryNoteWithBodySchema.parse(result.note) };
  }

  async approve(input: ChannelInput<'memory.approve'>): Promise<ChannelOutput<'memory.approve'>> {
    const { host, projectRoot } = await this.target(input.sessionId);
    const result = await host.call('memory.approve', {
      requestId: randomUUID(),
      projectRoot,
      scope: input.scope,
      id: input.id,
      ifRevision: input.ifRevision,
    });
    return { note: memoryNoteWithBodySchema.parse(result.note) };
  }

  async forget(input: ChannelInput<'memory.forget'>): Promise<ChannelOutput<'memory.forget'>> {
    const { host, projectRoot } = await this.target(input.sessionId);
    await host.call('memory.forget', {
      requestId: randomUUID(),
      projectRoot,
      scope: input.scope,
      id: input.id,
      ...(input.ifRevision !== undefined ? { ifRevision: input.ifRevision } : {}),
    });
    return {};
  }
}

export const memoryNotesService = new MemoryNotesService({
  hostClient: async () => {
    const { runtimeHostAdapter } = await import('../kodax/runtime-host-adapter.js');
    return runtimeHostAdapter.hostClient();
  },
  resolveSession: async (sessionId) => {
    let session = kodaxHost.get(sessionId);
    if (!session && (await kodaxHost.tryResume(sessionId))) {
      session = kodaxHost.get(sessionId);
    }
    if (!session) return null;
    return {
      sessionId: session.sessionId,
      projectRoot: session.projectRoot,
      surface: session.surface,
    };
  },
});
