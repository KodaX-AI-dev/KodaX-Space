import { z } from 'zod';

/**
 * KodaX Memory notes (FEATURE_308), served by the Host's v2 `memory.*`
 * methods. A `user` note follows the person into every project; a `project`
 * note stays with the session's project. The agent writes what it infers as a
 * `candidate` (or marks a note `disputed`); only `active` notes are read into
 * a Run.
 */
const ID = 64;
const TEXT = 64 * 1024;
const MAX_NOTES = 2048;

const SessionId = z.string().min(1).max(128);
const NoteScope = z.enum(['user', 'project']);
const NoteId = z.string().min(1).max(ID);
const Revision = z.string().min(1).max(ID);

export const memoryNoteSchema = z.object({
  id: NoteId,
  scope: NoteScope,
  type: z.enum(['user', 'feedback', 'project', 'reference', 'procedure']),
  /** `candidate`, `active`, `disputed` or `archived`. */
  status: z.string().max(ID),
  /** `user` when the person wrote or approved it, `inferred` when the agent did. */
  source: z.string().max(ID).optional(),
  description: z.string().max(1024),
  why: z.string().max(TEXT).optional(),
  check: z.string().max(TEXT).optional(),
  used: z.number().int().min(0),
  lastUsedAt: z.number().int().optional(),
  revision: Revision,
});
export type MemoryNoteT = z.infer<typeof memoryNoteSchema>;

export const memoryNoteWithBodySchema = memoryNoteSchema.extend({
  body: z.string().max(TEXT),
  path: z.string().max(4096).optional(),
});
export type MemoryNoteWithBodyT = z.infer<typeof memoryNoteWithBodySchema>;

const NoteRef = { sessionId: SessionId, scope: NoteScope, id: NoteId };

export const memoryListChannel = {
  name: 'memory.list',
  direction: 'invoke',
  input: z.object({ sessionId: SessionId }),
  output: z.object({ notes: z.array(memoryNoteSchema).max(MAX_NOTES) }),
} as const;

export const memoryGetChannel = {
  name: 'memory.get',
  direction: 'invoke',
  input: z.object(NoteRef),
  output: z.object({ note: memoryNoteWithBodySchema }),
} as const;

/** Makes a note active and the person's own. Fails if it changed since `ifRevision`. */
export const memoryApproveChannel = {
  name: 'memory.approve',
  direction: 'invoke',
  input: z.object({ ...NoteRef, ifRevision: Revision }),
  output: z.object({ note: memoryNoteWithBodySchema }),
} as const;

/** Removes a note; forgetting a candidate rejects it. */
export const memoryForgetChannel = {
  name: 'memory.forget',
  direction: 'invoke',
  input: z.object({ ...NoteRef, ifRevision: Revision.optional() }),
  output: z.object({}),
} as const;
