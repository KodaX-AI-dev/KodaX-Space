// The agent's three document tools: make a document, read it, change addressed parts of it.
// Documents are stored as `doc` artifacts, so versions, the output panel and export are shared.

import { z } from 'zod';
import {
  applyDocChanges,
  blockWords,
  DEFAULT_DOC_STYLE,
  DOC_IN_THE_MAKING,
  docBlockMarkdown,
  docBlocks,
  DocChangeError,
  docChangeSchema,
  docIds,
  docNumbers,
  DOC_STYLE_IDS,
  docStyleIdSchema,
  docTitle,
  parseDoc,
  replaceInRuns,
  sameBlock,
  type Doc,
  type DocBlock,
  type DocChange,
} from '@kodax-space/space-ipc-schema';
import type { ArtifactStore } from '../artifact/store.js';
import type { AssetStore } from '../assets/asset-store.js';
import type { SessionRunContext } from '../kodax/session-run-context.js';
import type { TemplateStore } from '../templates/template-store.js';
import * as tool from '../slides/session-tool.js';

const STYLE_LIST = [
  'plain (clean, for anything)',
  'report (navy headings with a line; work reports, business reviews, research)',
  'serif (warm, book type; essays, culture, people)',
  'official (公文: centered title, 仿宋 body; notices, requests, official letters)',
  'contract (black, 宋体; contracts, agreements, rules)',
  'fresh (green; plans, activities, training)',
].join(' | ');

const MARKDOWN = [
  'Markdown here: one line is one paragraph. "# " is the title of the document, "## ", "### " and "#### " are its headings.',
  'Lists: "- ", "1. ", "- [ ] "; three more spaces go one level in. Tables: |a|b| with a |---|---:| line under the header; the dashes set the alignment, and <br> breaks a line in a cell; a cell of only << is joined to the one on its left, of only ^^ to the one above. Quote: "> ". Set apart in a box: "> [!INFO] ", "> [!TIP] " or "> [!WARNING] ".',
  'Words: **bold**, *italic*, <u>underline</u>, ==marked==, ~~struck~~, and a state in a table as a label: ==Done=={green}, ==At risk=={red}, ==In progress=={blue}, ==Not started=={gray}, ==Waiting=={amber}, [link](https://…). A footnote for a source or a definition, right behind the words: ^[what it says]. A line that starts with {center}, {right} or {small} is set that way; {small} is for who wrote it and when, {right} for a signature and date.',
  'Code or a command: ``` and ``` around it. On a line of its own: [[toc]] a table of contents, for five sections or more; [[pagebreak]]; --- a rule; ![caption](picture id){60%} a picture from list_assets.',
  'Chart: ```chart, then one JSON object {"chart":"bar"|"line"|"area"|"pie"|"donut","categories":[…],"series":[{"name":…,"values":[…]}],"mark"?: a category to call out,"caption"?} and ```.',
].join('\n');

export const CREATE_DOC_TOOL = {
  name: 'create_doc',
  description: [
    'Write a document (Word / 文档: report, plan, proposal, notice, minutes, contract, letter) the user reads and edits as it is written, and saves as an editable Word file or PDF.',
    'Use this, not create_office_artifact or write_partner_deliverable, for anything that is to be a document. Not for slides (create_slides), and not for a short answer in the conversation.',
    'A document of three sections or more is made with the user, in this order:',
    '1. Know what it is for. Read what they gave you, then ask what is still open with ask_user_question: one call, at most 4 short questions with ready answers, such as who reads it, what they should decide, how long it may be. Leave out what you can already tell.',
    '2. The outline. Call this with the title and the line below it in markdown, and every section in outline. The user goes over it on the right, where they change headings and what each section will say. So say in a sentence what to look at and end your turn.',
    '3. The sections, once they say to start. Read the document again, it is theirs now, and write one section per call with update_doc {op:"write", block, markdown}: the answer names the next. They watch each one appear, so never write several in one call.',
    'A shorter one, such as a notice or a letter, is written at once: everything in markdown, no outline.',
    'Write for the person who reads it: the conclusion first, one idea per paragraph, headings that say something. Use a table to look things up, a list for steps or parallel points, a chart when the numbers have a shape; otherwise plain sentences. No heading over a single line, no section that only repeats another.',
    'Only use facts and numbers from the materials or the user. Write a missing one as [待补: what is missing] and tell the user. Never fill in names, amounts, dates or clauses they did not give.',
    '',
    MARKDOWN,
  ].join('\n'),
  sideEffect: 'mutates-state' as const,
  input_schema: {
    type: 'object' as const,
    additionalProperties: false,
    properties: {
      markdown: {
        type: 'string',
        description:
          'Starts with "# " and the title. With an outline: only the title and what stands before the first section. Without one: the whole document.',
      },
      outline: {
        type: 'array',
        description: 'Every section in order.',
        items: {
          type: 'object',
          properties: {
            heading: { type: 'string', description: 'As it will stand there, without a number.' },
            about: {
              type: 'string',
              description: 'What it will say in one or two sentences, with the facts it rests on.',
            },
            level: { type: 'integer', enum: [1, 2], description: '1 (default), or 2 for a part.' },
          },
          required: ['heading'],
        },
      },
      template: {
        type: 'string',
        description:
          'The id of a template of the user’s own, as they chose it. Without markdown the document begins as a copy of it; with markdown, only its look is taken.',
      },
      title: { type: 'string', description: 'With a template: what the document is called.' },
      style: {
        type: 'string',
        enum: DOC_STYLE_IDS,
        description: `Use the one the user chose; otherwise pick a fitting one. ${STYLE_LIST}`,
      },
      header: {
        type: 'string',
        description: 'Company or project, small at the head of every page of the file.',
      },
      review: {
        type: 'boolean',
        description: 'false only when the user wants it at once, without seeing an outline.',
      },
    },
    required: [],
  },
};

export const READ_DOC_TOOL = {
  name: 'read_doc',
  description:
    'Read a document made with create_doc: its version, every block as Markdown behind its id, and the comments. The user writes in it too, so read it before changing one you did not just write, and keep what they changed. In a long one, read a single section by the id of its heading.',
  sideEffect: 'readonly' as const,
  input_schema: {
    type: 'object' as const,
    additionalProperties: false,
    properties: {
      artifactId: { type: 'string' },
      section: { type: 'string', description: 'Only what this heading opens, such as b7.' },
    },
    required: ['artifactId'],
  },
};

export const UPDATE_DOC_TOOL = {
  name: 'update_doc',
  description: [
    'Change parts of a document made with create_doc. Each change names a block by its id; everything else stays exactly as it is.',
    'When the user selected something, change only that. Change words with "text" rather than writing the paragraph anew, so that the user sees what is different. Never recreate the document for an edit.',
    '',
    'changes, applied together or not at all:',
    '- {op:"write", block, markdown} puts new content in the place of a block, such as a section still to be written; it may become several blocks',
    '- {op:"insert", after?, markdown} adds blocks behind one, or at the end',
    '- {op:"text", block, find, replace} other words in a paragraph, a list item or a table; find is exactly what stands there, without Markdown signs, and the new words look like the old. It changes everywhere in the block, so take in a word beside it to mean one of several blanks: 甲方：____',
    '- {op:"cell", block, row, column, text} fills one cell of a table, such as a blank in a form; both count from 1, the header included',
    '- {op:"format", block, part?, bold?, italic?, underline?, strike?, color?, highlight?, size?, align?} part is some words of the block; colors are main, muted or #RRGGBB, size is in points; null takes color, highlight, size or align away',
    '- {op:"remove", block} · {op:"move", block, after?} (first when after is left out)',
    '- {op:"style", style} · {op:"header", header}',
    '- {op:"start"} when they say in the conversation that the outline is fine; if they pressed start themselves it is already done · {op:"finish"} when the sections not written yet are not needed',
    '- {op:"reply", comment, text} answers a comment. read_doc lists comments. Do what the comment asks and reply in the same call, in one short sentence saying what changed.',
    'markdown is as in create_doc. baseVersion is the version you last saw; if the document changed since, the call is refused and you read it again.',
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
          properties: {
            op: { type: 'string' },
            block: { type: 'string' },
            markdown: { type: 'string' },
          },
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
    markdown: z.string().trim().min(1).max(200_000).optional(),
    template: z.string().max(64).optional(),
    title: z.string().trim().min(1).max(200).optional(),
    outline: z
      .array(
        z.object({
          heading: z.string().trim().min(1).max(160),
          about: z.string().trim().max(600).default(''),
          level: z.number().int().min(1).max(2).default(1),
        }),
      )
      .max(60)
      .optional(),
    style: docStyleIdSchema.default(DEFAULT_DOC_STYLE),
    header: z.string().trim().max(80).optional(),
    review: z.boolean().default(true),
  })
  .strict();
const readInput = z
  .object({ artifactId: z.string().min(1).max(128), section: z.string().max(40).optional() })
  .strict();
const updateInput = z
  .object({
    artifactId: z.string().min(1).max(128),
    baseVersion: z.number().int().positive(),
    changes: z.array(docChangeSchema).min(1).max(120),
    summary: z.string().max(400).optional(),
  })
  .strict();

const movedOn = (current: number, asked: number): string =>
  tool.movedOn('document', 'read_doc', current, asked);

const NO_TEMPLATE =
  'Error: that template is not there any more. Tell the user, and write the document without it.';
const FILL_IN =
  'It is a copy of the user’s template, and they watch it being filled in. What stands in it is fixed wording, a sample or a blank (____, XX, 【】, [ ], “请填写”). Go through it from the top with update_doc, one section per call: put what the user gave you in the place of samples and blanks with "text", in the empty cells of a table with "cell", or with "write" where a passage is to be written; keep fixed wording, headings and tables as they are; add rows or paragraphs in the same way where there is more; take out what does not apply. A blank nobody has told you about stays as it is, and you tell the user which are left.';

/** A copy with a title of its own, where the template has a place for it. */
function titled(template: Doc, title: string | undefined): Doc {
  if (!title) return template;
  const at = template.blocks.findIndex((block) => block.type === 'heading' && block.level === 0);
  return {
    ...template,
    title,
    blocks: template.blocks.map((block, i) =>
      i === at && block.type === 'heading'
        ? { ...block, runs: replaceInRuns(block.runs, 0, blockWords(block).length, title) }
        : block,
    ),
  };
}

/** The part of the document a heading opens, itself included. */
function sectionOf(blocks: readonly DocBlock[], id: string): readonly DocBlock[] {
  const at = blocks.findIndex((block) => block.id === id);
  const opens = blocks[at];
  if (opens?.type !== 'heading') return opens ? [opens] : [];
  const rest = blocks.slice(at + 1);
  const end = rest.findIndex((block) => block.type === 'heading' && block.level <= opens.level);
  return [opens, ...(end < 0 ? rest : rest.slice(0, end))];
}

function describe({ blocks, comments = [] }: Doc, shown: readonly DocBlock[]): string {
  const numbers = docNumbers(blocks);
  return shown
    .flatMap((block) => [
      `[${block.id}] ${docBlockMarkdown(block, numbers.get(block.id))}`,
      ...comments
        .filter((comment) => comment.block === block.id)
        .map(({ id, quote, thread }) => {
          const said = thread.map(({ by, text }) => `${by}: ${JSON.stringify(text)}`).join(' / ');
          const open = thread.at(-1)!.by === 'user' ? ' [unanswered]' : '';
          const on = quote ? `on the words ${JSON.stringify(quote)}` : `on ${block.id}`;
          return `  comment ${id} ${on}${open} ${said}`;
        }),
    ])
    .join('\n');
}

/** What to do next while the document is being written section by section. */
function nextSection({ blocks, planning }: Doc): string[] {
  const waiting = blocks.filter((block) => block.type === 'pending');
  const [next] = waiting;
  if (!next) return [];
  if (planning)
    return [
      'The outline is in front of the user now. End your turn: they change it there or tell you what to change, and say when to start.',
    ];
  const before = blocks.slice(0, blocks.indexOf(next));
  const heading = [...before].reverse().find((block) => block.type === 'heading');
  return [
    `${waiting.length} sections still to be written. Next: ${next.id}, under ${JSON.stringify(heading ? blockWords(heading) : '')}: ${JSON.stringify(next.about)}. Write it now with update_doc [{op:"write", block:"${next.id}", markdown}], that one section only and without its heading.`,
  ];
}

/**
 * Whether changes meant for an earlier version still say what they were meant to say: the user goes
 * on writing while the agent works, and only the same paragraph stands in the way.
 */
function stillFit(changes: readonly DocChange[], meant: Doc | null, now: Doc): boolean {
  const find = (doc: Doc | null, id: string): DocBlock | undefined =>
    doc?.blocks.find((block) => block.id === id);
  return changes.every((change) => {
    if (change.op === 'put') return false;
    if ('after' in change && change.after !== undefined && !find(now, change.after)) return false;
    if (!('block' in change)) return true;
    const is = find(now, change.block);
    // Filling a place that is still empty cannot undo anything.
    if (change.op === 'write' && is?.type === 'pending') return true;
    const was = find(meant, change.block);
    return is !== undefined && was !== undefined && sameBlock(was, is);
  });
}

export interface DocToolDeps {
  readonly store: Pick<ArtifactStore, 'upsert' | 'read'>;
  readonly assets: Pick<AssetStore, 'list' | 'get'>;
  readonly templates: Pick<TemplateStore, 'doc'>;
  readonly notifyChanged: (payload: {
    id: string;
    sessionId: string;
    reason: 'created' | 'version';
  }) => void;
}

export function makeDocToolHandlers(deps: DocToolDeps): Record<string, tool.ToolHandler> {
  const load = async (
    id: string,
    ctx: SessionRunContext,
  ): Promise<{ doc: Doc; version: number } | string> => {
    const stored = await deps.store.read(id);
    if (!stored || stored.ref.kind !== 'doc' || stored.ref.sessionId !== ctx.sessionId)
      return 'Error: no document with this artifactId in this session.';
    const doc = parseDoc(stored.content ?? '');
    return doc
      ? { doc, version: stored.version }
      : 'Error: this document was made by a newer version of Space.';
  };
  const save = async (
    ctx: SessionRunContext,
    doc: Doc,
    summary: string,
    on?: { readonly id: string; readonly baseVersion: number },
  ): Promise<string> => {
    const missing = await tool.unknownPicture(
      deps.assets,
      doc.blocks.flatMap((block) => (block.type === 'image' ? [block.asset] : [])),
    );
    if (missing) return missing;
    const unfinished = doc.blocks.some((block) => block.type === 'pending');
    const saved = await deps.store.upsert({
      sessionId: ctx.sessionId,
      surface: ctx.surface,
      kind: 'doc',
      title: doc.title,
      content: JSON.stringify(doc),
      summary: unfinished ? DOC_IN_THE_MAKING : summary.slice(0, 500),
      ...on,
    });
    // The user writes in it too; a change of theirs may have landed since this one was read.
    if (saved.outdated) return movedOn(saved.version, on!.baseVersion);
    deps.notifyChanged({
      id: saved.id,
      sessionId: ctx.sessionId,
      reason: saved.created ? 'created' : 'version',
    });
    return [
      `Document ${saved.created ? 'created' : 'updated'}: "${doc.title}" (id=${saved.id}, v${saved.version}). Pass this id as artifactId and the number as baseVersion. The user reads and edits it in the output panel and can save it as Word there.`,
      ...nextSection(doc),
    ].join('\n');
  };
  const run = <T>(
    name: string,
    schema: z.ZodType<T, z.ZodTypeDef, unknown>,
    body: (input: T, ctx: SessionRunContext) => Promise<string>,
  ): tool.ToolHandler => tool.sessionTool(name, schema, DocChangeError, body);

  return {
    [CREATE_DOC_TOOL.name]: run('create_doc', createInput, async (input, ctx) => {
      const template = input.template ? await deps.templates.doc(input.template) : null;
      if (input.template && !template) return NO_TEMPLATE;
      if (template && !input.markdown) {
        const doc = titled(template, input.title);
        const said = await save(ctx, input.header ? { ...doc, header: input.header } : doc, 'copy');
        return said.startsWith('Error')
          ? said
          : [said, FILL_IN, describe(doc, doc.blocks)].join('\n');
      }
      if (!input.markdown) return 'Error: markdown is missing.';
      const nextId = docIds({ blocks: [] });
      const blocks = [
        ...docBlocks(input.markdown, nextId),
        ...(input.outline ?? []).flatMap(({ heading, about, level }): DocBlock[] => [
          { type: 'heading', id: nextId(), level, runs: [{ text: heading }] },
          { type: 'pending', id: nextId(), about },
        ]),
      ];
      const planned = (input.outline?.length ?? 0) > 0;
      const doc: Doc = {
        version: 1,
        title: docTitle(blocks, ''),
        style: template?.style ?? input.style,
        ...((input.header ?? template?.header) ? { header: input.header ?? template?.header } : {}),
        blocks,
        ...(planned && input.review ? { planning: true as const } : {}),
      };
      if (doc.title === '') return 'Error: markdown has to start with "# " and the title.';
      return save(ctx, doc, 'first draft');
    }),
    [READ_DOC_TOOL.name]: run('read_doc', readInput, async (input, ctx) => {
      const found = await load(input.artifactId, ctx);
      if (typeof found === 'string') return found;
      const { doc, version } = found;
      const shown = input.section ? sectionOf(doc.blocks, input.section) : doc.blocks;
      if (shown.length === 0) return `Error: block "${input.section}" does not exist.`;
      const state = doc.planning ? ' (outline, still with the user)' : '';
      return `"${doc.title}" version=${version} style=${doc.style}${state}\n${describe(doc, shown)}`;
    }),
    [UPDATE_DOC_TOOL.name]: run('update_doc', updateInput, async (input, ctx) => {
      const found = await load(input.artifactId, ctx);
      if (typeof found === 'string') return found;
      const { doc, version } = found;
      const behind = version !== input.baseVersion;
      if (behind) {
        const meant = await deps.store.read(input.artifactId, input.baseVersion);
        if (!stillFit(input.changes, parseDoc(meant?.content ?? ''), doc))
          return movedOn(version, input.baseVersion);
      }
      if (doc.planning && !input.changes.some(({ op }) => op === 'start'))
        if (input.changes.some(({ op }) => op === 'write'))
          return 'Error: the user is still going over the outline; sections come after they say to start. Nothing changed.';
      // Whatever it says, a reply made here comes from the agent.
      const changes = input.changes.map((change) =>
        change.op === 'reply' ? { ...change, by: 'agent' as const } : change,
      );
      const said = await save(ctx, applyDocChanges(doc, changes), input.summary ?? 'changed', {
        id: input.artifactId,
        baseVersion: version,
      });
      return behind && !said.startsWith('Error')
        ? `${said}\nThe user changed other parts meanwhile: read_doc before you change those.`
        : said;
    }),
  };
}
