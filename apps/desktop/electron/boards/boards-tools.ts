// The agent's three whiteboard tools: make one, read it, change addressed parts of it. Boards are
// stored as `board` artifacts, so versions, the output panel and export are shared.

import { z } from 'zod';
import {
  applyBoardChanges,
  BOARD_COLORS,
  BOARD_SHAPES,
  BoardChangeError,
  boardChangeSchema,
  BoardLayoutError,
  boardOfParts,
  boardPartSchema,
  boardStyleIdSchema,
  DEFAULT_BOARD_STYLE,
  describeBoard,
  parseBoard,
  SLIDES_IN_THE_MAKING,
  type Board,
} from '@kodax-space/space-ipc-schema';
import type { ArtifactStore } from '../artifact/store.js';
import type { AssetStore } from '../assets/asset-store.js';
import type { SessionRunContext } from '../kodax/session-run-context.js';
import type { TemplateStore } from '../templates/template-store.js';
import * as tool from '../slides/session-tool.js';

const STYLE_LIST = [
  'clear (light, the usual one)',
  'vivid (strong colors; workshops, brainstorming)',
  'calm (muted blue; for management)',
  'ink (black outlines; to print)',
].join(' | ');

const PARTS = [
  'Kinds of part, each {kind, title, …}; you say what is in it, and Space works out sizes, places and lines:',
  '- flow: steps [{id, text, role: step|start|end|decision|document|data, lane?}], links [{from, to, text?, dash?}] (one after the other when left out), direction right|down. Name the ways out of a decision on the links. lane is who does it, for a flow through several departments.',
  '- mindmap: center, branches [{text, children?}] · tree: root {text, children?} (who reports to whom, what consists of what)',
  '- timeline: items [{when, text, about?}] · cycle: steps [text] · fishbone: problem, causes [{name, items}]',
  '- columns: columns [{name, color?, notes [text]}] (retrospective, kanban, pros and cons, sorted ideas) · notes: notes [text] (loose ideas)',
  '- matrix: across {name, low?, high?}, up {name, low?, high?}, quarters [top left, top right, bottom left, bottom right], notes [{text, in: 1-4}]',
  '- grid: columns [name], rows [{name, cells}] (customer journey, who does what when) · table: rows [[…]], the first row is the header',
  `Colors: ${BOARD_COLORS.join(', ')}. Leave them out unless a color means something, and then give each meaning one color.`,
].join('\n');

const PART = {
  type: 'object',
  properties: {
    kind: {
      type: 'string',
      enum: boardPartSchema.options.map((option) => option.shape.kind.value),
    },
    title: { type: 'string' },
  },
  required: ['kind'],
};

export const CREATE_BOARD_TOOL = {
  name: 'create_board',
  description: [
    'Make a whiteboard (白板 / 流程图 / 思维导图 / brainstorm, retrospective, roadmap, org chart, matrix): one open plane the user sees filling in, moves everything on, writes on, and saves as a picture or PDF.',
    'Use this for anything that is to be drawn, sorted or connected, not mermaid or HTML. Not for a deck, a document, or a table that calculates.',
    'Ask first what is still open with ask_user_question, one call with at most 4 short questions with ready answers, and only when the answer changes what goes on the board. Otherwise begin.',
    'A board of several parts is made one part per call, so that the user watches it grow: this call has the title and the first part, and the names of the others in coming. Then add each with update_board {op:"add_part", part}; the answer names the next.',
    'Choose the kind that shows what the thing is: an order as a flow or timeline, belonging together as a mindmap or tree, a choice as a matrix, opinions as columns. Three to five parts say more than ten. One subject may need only one.',
    'Write short: a step or a note is a few words, not a sentence with its reasons. Only facts, names and numbers from the user or the material; what is missing is a note saying so.',
    '',
    PARTS,
  ].join('\n'),
  sideEffect: 'mutates-state' as const,
  input_schema: {
    type: 'object' as const,
    additionalProperties: false,
    properties: {
      title: { type: 'string', description: 'Written large at the top, in the user’s language.' },
      subtitle: { type: 'string', description: 'One line below it: the point, or what it is for.' },
      style: {
        type: 'string',
        enum: boardStyleIdSchema.options,
        description: `Use the one the user chose; otherwise pick a fitting one. ${STYLE_LIST}`,
      },
      template: {
        type: 'string',
        description: 'The id of a template of the user’s own; the board begins as a copy of it.',
      },
      parts: { type: 'array', items: PART, description: 'The first part, or the only one.' },
      coming: {
        type: 'array',
        items: { type: 'string' },
        description: 'The titles of the parts you will add next, in order.',
      },
    },
    required: ['title'],
  },
};

export const READ_BOARD_TOOL = {
  name: 'read_board',
  description:
    'Read a whiteboard made with create_board: its version, every area with what is in it by id, the lines between things, and the comments. The user moves and writes on it too, so read it before changing one you did not just make, and keep what they changed.',
  sideEffect: 'readonly' as const,
  input_schema: {
    type: 'object' as const,
    additionalProperties: false,
    properties: {
      artifactId: { type: 'string' },
      area: { type: 'string', description: 'Only this area, by its id.' },
    },
    required: ['artifactId'],
  },
};

export const UPDATE_BOARD_TOOL = {
  name: 'update_board',
  description: [
    'Change parts of a whiteboard made with create_board. Each change names items by id; everything else stays exactly where the user has it.',
    'When the user selected something, change only that. Never make the board anew for an edit.',
    '',
    'changes, applied together or not at all:',
    '- {op:"add_part", part} another part, below or beside the others',
    '- {op:"add", type: note|shape|text, text, color?, shape?, in?, from?, to?} one thing more: in is an area; from and to are items it gets a line from or to. It is put where there is room.',
    '- {op:"text", item, text} other words, also for the name of an area or the words on a line · {op:"rows", item, rows} for a table',
    `- {op:"look", items, color?, fill?: full|soft|none, shape?, size?, bold?, dash?} shapes: ${BOARD_SHAPES.join(', ')}`,
    '- {op:"link", from, to, text?, dash?} · {op:"move", items, to: area} · {op:"remove", items} an area goes with what is in it',
    '- {op:"tidy", section} straightens up a flow or loose notes; after adding steps to a flow, or when the user asks. Lanes, columns, quarters and timelines keep their form.',
    '- {op:"title", title} · {op:"style", style} · {op:"finish"} when the parts still to come are not needed',
    '- {op:"reply", comment, text} answers a comment. read_board lists comments. Do what the comment asks and reply in the same call, in one short sentence saying what changed.',
    'part is as in create_board. baseVersion is the version you last saw; if the board changed since, the call is refused and you read it again.',
  ].join('\n'),
  sideEffect: 'mutates-state' as const,
  input_schema: {
    type: 'object' as const,
    additionalProperties: false,
    properties: {
      artifactId: { type: 'string' },
      baseVersion: { type: 'integer' },
      changes: {
        type: 'array',
        items: {
          type: 'object',
          properties: { op: { type: 'string' }, part: PART },
          required: ['op'],
        },
      },
      summary: { type: 'string', description: 'What changed, in a few words.' },
    },
    required: ['artifactId', 'baseVersion', 'changes'],
  },
};

const createInput = z
  .object({
    title: z.string().trim().min(1).max(200),
    subtitle: z.string().trim().max(300).optional(),
    style: boardStyleIdSchema.default(DEFAULT_BOARD_STYLE),
    template: z.string().max(64).optional(),
    parts: z.array(boardPartSchema).max(20).default([]),
    coming: z.array(z.string().trim().min(1).max(200)).max(20).optional(),
  })
  .strict();
const readInput = z
  .object({ artifactId: z.string().min(1).max(128), area: z.string().max(40).optional() })
  .strict();
/** What the pointer does, and what only the user says. */
const BY_HAND: ReadonlySet<string> = new Set(['put', 'order', 'comment', 'remove_comment']);
const NOT_BY_HAND =
  'op must be one of add_part, add, text, rows, look, link, move, remove, tidy, arrange, title, style, reply, finish';
const updateInput = z
  .object({
    artifactId: z.string().min(1).max(128),
    baseVersion: z.number().int().positive(),
    changes: z
      .array(boardChangeSchema.refine(({ op }) => !BY_HAND.has(op), NOT_BY_HAND))
      .min(1)
      .max(120),
    summary: z.string().max(400).optional(),
  })
  .strict();

const movedOn = (current: number, asked: number): string =>
  tool.movedOn('board', 'read_board', current, asked);
const NO_TEMPLATE =
  'Error: that template is not there any more. Tell the user, and make the board without it.';
const FILL_IN =
  'It is a copy of the user’s template. Read what is on it, put what they gave you in the place of its samples with update_board, add what is missing in the same way, and take out what does not apply.';

/** What to do next while the board is being made part by part. */
const nextPart = ({ coming }: Board): string[] =>
  coming
    ? [
        `Next: ${JSON.stringify(coming[0])}. Add it now with update_board [{op:"add_part", part}], that one part only.`,
      ]
    : [];

/** Parts put beside the others cannot undo anything, so they go onto whatever is there now. */
const onlyAddsParts = (changes: readonly { readonly op: string }[]): boolean =>
  changes.every(({ op }) => op === 'add_part');

export interface BoardToolDeps {
  readonly store: Pick<ArtifactStore, 'upsert' | 'read'>;
  readonly assets: Pick<AssetStore, 'list' | 'get'>;
  readonly templates: Pick<TemplateStore, 'board'>;
  readonly notifyChanged: (payload: {
    id: string;
    sessionId: string;
    reason: 'created' | 'version';
  }) => void;
}

export function makeBoardToolHandlers(deps: BoardToolDeps): Record<string, tool.ToolHandler> {
  const load = async (
    id: string,
    ctx: SessionRunContext,
  ): Promise<{ board: Board; version: number } | string> => {
    const stored = await deps.store.read(id);
    if (!stored || stored.ref.kind !== 'board' || stored.ref.sessionId !== ctx.sessionId)
      return 'Error: no whiteboard with this artifactId in this session.';
    const board = parseBoard(stored.content ?? '');
    return board
      ? { board, version: stored.version }
      : 'Error: this board was made by a newer version of Space.';
  };
  const save = async (
    ctx: SessionRunContext,
    board: Board,
    summary: string,
    on?: { readonly id: string; readonly baseVersion: number },
  ): Promise<string> => {
    const saved = await deps.store.upsert({
      sessionId: ctx.sessionId,
      surface: ctx.surface,
      kind: 'board',
      title: board.title,
      content: JSON.stringify(board),
      summary: board.coming ? SLIDES_IN_THE_MAKING : summary.slice(0, 500),
      ...on,
    });
    // The user moves things too; a change of theirs may have landed since this one was read.
    if (saved.outdated) return movedOn(saved.version, on!.baseVersion);
    deps.notifyChanged({
      id: saved.id,
      sessionId: ctx.sessionId,
      reason: saved.created ? 'created' : 'version',
    });
    return [
      `Whiteboard ${saved.created ? 'created' : 'updated'}: "${board.title}" (id=${saved.id}, v${saved.version}), ${board.items.length} items. Pass this id as artifactId and the number as baseVersion. The user sees it in the output panel, moves things there and can save it as a picture.`,
      ...nextPart(board),
    ].join('\n');
  };
  const run = <T>(
    name: string,
    schema: z.ZodType<T, z.ZodTypeDef, unknown>,
    body: (input: T, ctx: SessionRunContext) => Promise<string>,
  ): tool.ToolHandler => tool.sessionTool(name, schema, BoardChangeError, body);

  return {
    [CREATE_BOARD_TOOL.name]: run('create_board', createInput, async (input, ctx) => {
      const { title, subtitle, style, coming = [] } = input;
      if (input.template) {
        const template = await deps.templates.board(input.template);
        if (!template) return NO_TEMPLATE;
        const board = applyBoardChanges(
          { ...template, title },
          input.parts.map((part) => ({ op: 'add_part' as const, part })),
        );
        const said = await save(ctx, board, 'from a template');
        return `${said}\n${FILL_IN}\n\n${describeBoard(board)}`;
      }
      if (input.parts.length === 0) return 'Error: parts: a board needs its first part.';
      try {
        const { parts } = input;
        const board = applyBoardChanges(
          {
            ...boardOfParts({ title, subtitle, style, parts }),
            ...(coming.length > 0 ? { coming } : {}),
          },
          // Nothing more; but more than a board can hold is told here, and not when it is opened.
          [],
        );
        return await save(ctx, board, `${input.parts.length} parts`);
      } catch (error) {
        if (error instanceof BoardLayoutError) throw new BoardChangeError(error.message);
        throw error;
      }
    }),
    [READ_BOARD_TOOL.name]: run('read_board', readInput, async (input, ctx) => {
      const found = await load(input.artifactId, ctx);
      if (typeof found === 'string') return found;
      const { board, version } = found;
      if (
        input.area &&
        !board.items.some(({ id, type }) => id === input.area && type === 'section')
      )
        return `Error: there is no area "${input.area}".`;
      return [
        `"${board.title}" version=${version} style=${board.style}`,
        ...(board.coming ? [`still to be put on it: ${JSON.stringify(board.coming)}`] : []),
        describeBoard(board, input.area),
      ].join('\n');
    }),
    [UPDATE_BOARD_TOOL.name]: run('update_board', updateInput, async (input, ctx) => {
      const found = await load(input.artifactId, ctx);
      if (typeof found === 'string') return found;
      if (found.version !== input.baseVersion && !onlyAddsParts(input.changes))
        return movedOn(found.version, input.baseVersion);
      // Whatever it says, a reply made here comes from the agent.
      const board = applyBoardChanges(
        found.board,
        input.changes.map((change) =>
          change.op === 'reply' ? { ...change, by: 'agent' as const } : change,
        ),
      );
      const pictures = board.items.flatMap((item) => (item.type === 'image' ? [item.asset] : []));
      return (
        (await tool.unknownPicture(deps.assets, pictures)) ??
        (await save(ctx, board, input.summary ?? `${input.changes.length} changes`, {
          id: input.artifactId,
          baseVersion: found.version,
        }))
      );
    }),
  };
}
