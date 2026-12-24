// The agent's three slide tools: make a deck, look up its ids, change addressed parts of it.
// Decks are stored as `slides` artifacts, so versions, the output panel and export are shared.

import { z } from 'zod';
import {
  applySlideChanges,
  cellsOfRow,
  markedElements,
  DEFAULT_SLIDE_STYLE,
  MAX_SLIDE_PAGES,
  parseSlideDeck,
  SLIDE_STYLES,
  SlideChangeError,
  slideChangeSchema,
  slideChartKindSchema,
  slideContentSchema,
  slideLogoElement,
  slidePageOf,
  slidePageProblems,
  slidePlanSchema,
  slideStyleIdSchema,
  slideToneSchema,
  SLIDE_PICTURES,
  templatePages,
  withTemplatePage,
  SLIDES_IN_THE_MAKING,
  type SlideChange,
  type SlideDeck,
  type SlidePage,
} from '@kodax-space/space-ipc-schema';
import type { ArtifactStore } from '../artifact/store.js';
import type { AssetStore } from '../assets/asset-store.js';
import type { SessionRunContext } from '../kodax/session-run-context.js';
import type { TemplateStore } from '../templates/template-store.js';
import * as tool from './session-tool.js';

const STYLE_LIST = [
  'mist (cool, light, glass; technology, training, anything neutral)',
  'silk (white with wine red; business reviews, finance)',
  'ridge (navy with cyan; strategy, plans, engineering)',
  'gallery (warm paper, serif; portfolios, design, culture)',
  'studio (warm white; products, launches)',
  'vermilion (red poster type; brands, campaigns)',
  'noir (black, serif; events, art, luxury)',
  'dune (sand, serif; year in review, travel, people)',
].join(' | ');
const PICTURE_LIST = Object.entries(SLIDE_PICTURES)
  .map(([id, { about }]) => `${id} (${about})`)
  .join(', ');
const PAGE_CONTENT = [
  'Page content by layout. Every page has a title, and can have eyebrow (a few words over the title naming the topic), notes (for the speaker) and tone (base | bold | deep | soft; leave it out and the layout picks).',
  '- cover: subtitle?, meta? (occasion, date, who presents), image? (a picture id, in the place of the one the style has) · a line break in the title is kept',
  '- agenda: items [{title, note?, aside?}] (2-6) · aside is short, such as "10 min"',
  '- section: subtitle? · opens a part of a longer deck',
  '- figure: value ("27.6M", at most 12 characters), items? [{value, label}] (1-3), source? · one number fills the page and the title says what it is; use it for the result that matters most',
  '- chart: chart "area"|"line"|"bar"|"donut"|"pie", categories, series [{name, values}] (area, donut and pie use one), mark? (the category to call out), figure? {value, label} (the number to remember), points? (1-4 readings), highlight? (series name), source? · area for a trend, bar to compare, donut for shares',
  '- table: rows (first row is the header), mark? (the row that matters, 1 is the first below the header), source?',
  '- cards: items [{heading, body, image? (a picture id, over the heading; for all of them or none), eyebrow?, tags? (1-3 of a few letters), points? (1-3)}] (2-4), mark? (the card that matters most, from 1), source? · parallel ideas, reasons, products',
  '- steps: items [{when, heading, body?}] (2-5), mark? (the step to watch, from 1), remark? {label, text}, source? · a plan or history in order; when is a date, week or number',
  '- numbers: items [{value, label}] (1-4), source? · several numbers of equal weight',
  '- compare: left/right {heading, points}',
  '- quote: by, role?, source? · the title is what they said, word for word; only real quotes',
  '- picture: image (a picture id), points? (1-3), source? · half the page is the picture',
  '- statement: body? · one sentence that matters',
  '- points: items (1-7 short strings) · the last choice, not the first',
  '- closing: subtitle?, actions? [{when, what, who?}] (1-3) · the decisions or next steps asked for',
  'A good deck changes pace: a cover, one big figure, a chart, cards with one marked, a quote or statement between dense pages, a closing with actions. Never the same layout twice in a row.',
].join('\n');

const texts = { type: 'array', items: { type: 'string' } };
const contentJsonSchema = {
  type: 'object' as const,
  properties: {
    layout: {
      type: 'string',
      enum: slideContentSchema.options.map((option) => option.shape.layout.value),
    },
    title: { type: 'string' },
    eyebrow: { type: 'string' },
    tone: { type: 'string', enum: slideToneSchema.options },
    subtitle: { type: 'string' },
    meta: { type: 'string' },
    value: { type: 'string' },
    items: { type: 'array', items: { anyOf: [{ type: 'string' }, { type: 'object' }] } },
    actions: { type: 'array', items: { type: 'object' } },
    mark: { anyOf: [{ type: 'integer' }, { type: 'string' }] },
    remark: { type: 'object' },
    chart: { type: 'string', enum: slideChartKindSchema.options },
    categories: texts,
    series: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          values: { type: 'array', items: { type: 'number' } },
        },
        required: ['name', 'values'],
      },
    },
    figure: { type: 'object' },
    highlight: { type: 'string' },
    rows: { type: 'array', items: texts },
    left: { type: 'object' },
    right: { type: 'object' },
    body: { type: 'string' },
    by: { type: 'string' },
    role: { type: 'string' },
    image: { type: 'string', description: 'A picture id from list_assets.' },
    points: texts,
    source: { type: 'string' },
    from: { type: 'string', description: 'layout own: the page of the template.' },
    texts: { type: 'object', additionalProperties: { type: 'string' } },
    put: { type: 'array', items: { type: 'object' } },
    drop: texts,
    notes: { type: 'string' },
  },
  required: ['layout', 'title'],
};

export const CREATE_SLIDES_TOOL = {
  name: 'create_slides',
  description: [
    'Make a slide deck (PPT / presentation) the user sees page by page, can point at, and saves as an editable PPTX.',
    'Use this, not create_office_artifact, for any PPT or slide deck. Use a web page instead only when the user asks for an HTML or web presentation.',
    'A deck of three pages or more is made with the user, in this order:',
    '1. Know what it is for. Read what they gave you, then ask what is still open with ask_user_question: one call, at most 4 short questions with ready answers, such as who it is for, how long it may take, what they should decide, which figure counts. Leave out what you can already tell.',
    '2. The outline. Call this with outline (every page in order, the cover first) and only the cover in pages. The user goes over it on the right, where they change, add, move and drop pages. So say in a sentence what to look at and end your turn.',
    '3. The pages, once they say to start. Read the deck again, it is theirs now, and write what each page of the outline says. One page per call with update_slides {op:"add_page", content}: the answer names the next. They watch each page appear, so never write several first, nor several in one script.',
    'You supply what each page says; Space sets position, size and color. One idea per page, titles that state the point, text short enough to read aloud.',
    'Only use facts and numbers from the materials or the user. Write a missing one as [待补: what is missing] and tell the user.',
    '',
    PAGE_CONTENT,
    '',
    "The user keeps a logo, product photos and other pictures in Assets. When a picture would help, call list_assets and use its id; it also names pictures of Space's own. Never invent an id. Covers get a picture from the style, and a logo set in Assets, by themselves.",
  ].join('\n'),
  sideEffect: 'mutates-state' as const,
  input_schema: {
    type: 'object' as const,
    additionalProperties: false,
    properties: {
      title: { type: 'string', description: 'Deck name, used as the file name.' },
      style: {
        type: 'string',
        enum: SLIDE_STYLES.map((style) => style.id),
        description: `Use the one the user chose; otherwise pick a fitting one. ${STYLE_LIST}`,
      },
      template: {
        type: 'string',
        description:
          'The id of a template of the user’s own, as they chose it. Its look comes along.',
      },
      brand: {
        type: 'string',
        description: 'Company, team or project, small at the foot of pages.',
      },
      outline: {
        type: 'array',
        description: 'Every page, the first included.',
        items: {
          type: 'object',
          properties: {
            title: {
              type: 'string',
              description: 'The point of the page, as it will stand there.',
            },
            about: {
              type: 'string',
              description: 'What it says in one or two sentences, with the figures it rests on.',
            },
            layout: {
              type: 'string',
              description: 'As in pages; with a template, the id of the page it is made from.',
            },
          },
          required: ['title'],
        },
      },
      review: {
        type: 'boolean',
        description: 'false only when the user wants the deck at once, without seeing an outline.',
      },
      pages: { type: 'array', items: contentJsonSchema },
    },
    required: ['title', 'pages'],
  },
};

export const LIST_ASSETS_TOOL = {
  name: 'list_assets',
  description:
    'List the pictures and files the user keeps in Assets for reuse: logo, product photos, company profile and so on. Pictures have an id that create_slides and update_slides take. Everything has a path to read. Call it when the user mentions something from their assets, or when a page would be better with a picture.',
  sideEffect: 'readonly' as const,
  input_schema: { type: 'object' as const, additionalProperties: false, properties: {} },
};

export const READ_SLIDES_TOOL = {
  name: 'read_slides',
  description:
    'Read a deck made with create_slides: its current version, and the page and element ids that update_slides takes. The user edits decks by hand too, so read it before changing a deck you did not just write, and keep what they changed.',
  sideEffect: 'readonly' as const,
  input_schema: {
    type: 'object' as const,
    additionalProperties: false,
    properties: {
      artifactId: { type: 'string' },
      page: { type: 'string', description: 'Only this page id, such as p3.' },
    },
    required: ['artifactId'],
  },
};

export const UPDATE_SLIDES_TOOL = {
  name: 'update_slides',
  description: [
    'Change parts of a deck made with create_slides. Each change names a page id and an element id; everything else stays exactly as it is.',
    'When the user selected something, change only that element. Never recreate the deck for a small edit.',
    '',
    'changes, applied together or not at all:',
    '- {op:"text", page, element, text}',
    '- {op:"format", page, element, part?, ...} text: size, bold, italic, underline, strike, color, highlight, align (left|center|right|justify), valign (top|middle|bottom), list (bullet|number, one point per line), spacing, leading, typeface (sans|serif|kai|fangsong|mono), fill; shapes: fill, shape (rect|round|pill|ellipse|triangle|diamond|arrow|star); text, shapes and pictures: rotate, opacity (0-1), border {color, width}; shapes and pictures: flipX, flipY; tables: size, header; null takes typeface, fill, highlight, list or border away. part limits it to some words, given exactly as they stand in the text, or to cells of a table {rows:[from,to], columns:[from,to]} counted from 0, which take bold, italic, underline, strike, color, highlight, size, typeface, fill, align, valign, and merge (true makes one cell of them, false splits it again). Colors: ink | muted | accent | spark | main | second | third | panel | line | background | #RRGGBB',
    '- {op:"box", page, element, x?, y?, w?, h?} pixels on a 1280x720 page',
    '- {op:"chart", page, element, chart?, categories?, series?, highlight?, mark?}',
    '- {op:"table", page, element, rows, mark?, widths?, heights?} widths by column and heights by row are shares of the table that add up to 1. rows is always the whole grid; what a joined cell lies over stays ""',
    '- {op:"image", page, element, image?, fit?, crop?} swaps or cuts a picture, crop {x,y,w,h} in shares of the picture · {op:"add_image", page, image, x, y, w, h, fit?} fit: contain | cover',
    '- {op:"remove", page, element} · {op:"add_text", page, text, x, y, w, h, size?, color?}',
    '- {op:"add", page, element} adds a whole element: {type:"rect", id:"new", x, y, w, h, fill, shape?}, or a chart or table as read_slides shows them, with an id and a box',
    '- {op:"order", page, element, to:"front"|"forward"|"backward"|"back"} · {op:"notes", page, notes} · {op:"tone", page, tone?} · {op:"background", page, color?} (the style\'s own when left out)',
    '- {op:"add_page", after?, content} · {op:"replace_page", page, content} · {op:"duplicate_page", page} · {op:"move_page", page, after?} (first when after is left out) · {op:"skip", page, skip} leaves it out when presenting · {op:"remove_page", page}',
    '- {op:"plan", coming} the whole outline from the page after the last one made, items as in create_slides, when the user asks for changes to it in the conversation · {op:"start"} when they say there that it is fine; if they pressed start themselves it is already done',
    '- {op:"finish"} when fewer pages are needed than the outline had · {op:"style", style} · {op:"brand", brand}',
    '- {op:"reply", page, comment, text} answers a comment the user pinned to a page. read_slides lists comments. Do what the comment asks and reply in the same call, in one short sentence saying what changed.',
    'content is one page as in create_slides. baseVersion is the version you last saw; if the deck changed since, the call is refused and you read it again.',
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
          properties: { op: { type: 'string' }, content: contentJsonSchema },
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
    style: slideStyleIdSchema.default(DEFAULT_SLIDE_STYLE),
    template: z.string().max(64).optional(),
    brand: z.string().trim().max(60).optional(),
    outline: z.array(slidePlanSchema).max(MAX_SLIDE_PAGES).optional(),
    review: z.boolean().default(true),
    pages: z.array(slideContentSchema).min(1).max(MAX_SLIDE_PAGES),
  })
  .strict();
const readInput = z
  .object({ artifactId: z.string().min(1).max(128), page: z.string().max(40).optional() })
  .strict();
const updateInput = z
  .object({
    artifactId: z.string().min(1).max(128),
    baseVersion: z.number().int().positive(),
    changes: z.array(slideChangeSchema).min(1).max(80),
    summary: z.string().max(400).optional(),
  })
  .strict();

const movedOn = (current: number, asked: number): string =>
  tool.movedOn('deck', 'read_slides', current, asked);
const NO_TEMPLATE =
  'Error: that template is not there any more. Tell the user, and make the page with one of the other layouts. Nothing changed.';

function describePage(page: SlidePage, index: number): string {
  const lines = page.elements.map((element) => {
    if (element.type === 'text') return `  ${element.id}: ${JSON.stringify(element.text)}`;
    if (element.type === 'chart')
      return `  ${element.id}: ${element.chart} chart ${JSON.stringify({ categories: element.categories, series: element.series })}`;
    if (element.type === 'table') {
      const joined = element.rows.flatMap((_, row) =>
        cellsOfRow(element, row).filter(
          ({ rows, columns }) => rows[1] > rows[0] || columns[1] > columns[0],
        ),
      );
      const note = joined.length > 0 ? ` joined cells ${JSON.stringify(joined)}` : '';
      return `  ${element.id}: table ${JSON.stringify(element.rows)}${note}`;
    }
    if (element.type === 'image') return `  ${element.id}: picture ${element.asset}`;
    return `  ${element.id}: shape`;
  });
  const comments = (page.comments ?? []).map(({ id, element, x, y, marks, thread }) => {
    const said = thread.map(({ by, text }) => `${by}: ${JSON.stringify(text)}`).join(' / ');
    const open = thread.at(-1)!.by === 'user' ? ' [unanswered]' : '';
    const about = marks ? markedElements(page, marks).map((item) => item.id) : [];
    const place =
      about.length > 0 ? `what is circled (${about.join(', ')})` : `the page at ${x},${y}`;
    return `  comment ${id} on ${element ?? place}${open} ${said}`;
  });
  const skipped = page.skip ? ', left out when presented' : '';
  return [`${page.id} (page ${index + 1}, ${page.layout}${skipped})`, ...lines, ...comments].join(
    '\n',
  );
}

/** What to do next while the deck is being made page by page. */
const nextPage = ({ pages, coming, planning }: SlideDeck): string[] => {
  if (!coming) return [];
  return [
    planning
      ? 'The outline is in front of the user now. End your turn: they change it there or tell you what to change, and say when to start.'
      : `Page ${pages.length} of ${pages.length + coming.length} is on screen. Next: ${JSON.stringify(coming[0])}. Add it now with update_slides [{op:"add_page", content}], that one page only.`,
  ];
};

/** Pages put at the end cannot undo anything, so they go onto whatever is there now. */
const onlyAddsPages = (changes: readonly SlideChange[]): boolean =>
  changes.every((change) => change.op === 'add_page' && change.after === undefined);

export interface SlideToolDeps {
  readonly store: Pick<ArtifactStore, 'upsert' | 'read'>;
  readonly assets: Pick<AssetStore, 'list' | 'get' | 'logo' | 'pathOf'>;
  readonly templates: Pick<TemplateStore, 'deck'>;
  readonly notifyChanged: (payload: {
    id: string;
    sessionId: string;
    reason: 'created' | 'version';
  }) => void;
}

export function makeSlideToolHandlers(deps: SlideToolDeps): Record<string, tool.ToolHandler> {
  const load = async (
    id: string,
    ctx: SessionRunContext,
  ): Promise<{ deck: SlideDeck; version: number } | string> => {
    const stored = await deps.store.read(id);
    if (!stored || stored.ref.kind !== 'slides' || stored.ref.sessionId !== ctx.sessionId)
      return 'Error: no slide deck with this artifactId in this session.';
    const deck = parseSlideDeck(stored.content ?? '');
    return deck
      ? { deck, version: stored.version }
      : 'Error: this deck was made by a newer version of Space.';
  };
  const save = async (
    ctx: SessionRunContext,
    deck: SlideDeck,
    summary: string,
    on?: { readonly id: string; readonly baseVersion: number },
  ): Promise<string> => {
    const saved = await deps.store.upsert({
      sessionId: ctx.sessionId,
      surface: ctx.surface,
      kind: 'slides',
      title: deck.title,
      content: JSON.stringify(deck),
      summary: deck.coming ? SLIDES_IN_THE_MAKING : summary.slice(0, 500),
      ...on,
    });
    // The user edits decks too; a change of theirs may have landed since this one was read.
    if (saved.outdated) return movedOn(saved.version, on!.baseVersion);
    deps.notifyChanged({
      id: saved.id,
      sessionId: ctx.sessionId,
      reason: saved.created ? 'created' : 'version',
    });
    const problems = deck.pages.flatMap(slidePageProblems);
    return [
      `Slides ${saved.created ? 'created' : 'updated'}: "${deck.title}" (id=${saved.id}, v${saved.version}), ${deck.pages.length} pages. Pass this id as artifactId and the number as baseVersion. The user sees them in the output panel and can save them as PPTX there.`,
      ...nextPage(deck),
      ...(problems.length > 0 ? ['Fix these with update_slides:', ...problems] : []),
    ].join('\n');
  };
  const run = <T>(
    name: string,
    schema: z.ZodType<T, z.ZodTypeDef, unknown>,
    body: (input: T, ctx: SessionRunContext) => Promise<string>,
  ): tool.ToolHandler => tool.sessionTool(name, schema, SlideChangeError, body);
  /** What a deck from a template of the user's can go on taking from it. */
  const pagesToTake = async (id: string): Promise<readonly string[]> => {
    const template = await deps.templates.deck(id);
    return template
      ? ['', 'Pages of the template (layout "own"):', ...templatePages(template)]
      : [];
  };
  const unknownPicture = (deck: SlideDeck): Promise<string | null> =>
    tool.unknownPicture(
      deps.assets,
      deck.pages.flatMap((page) =>
        page.elements.flatMap((element) => (element.type === 'image' ? [element.asset] : [])),
      ),
    );

  return {
    [LIST_ASSETS_TOOL.name]: run('list_assets', z.object({}).strict(), async () => {
      const assets = await deps.assets.list();
      const own = `Pictures of Space's own, for when none of the user's fits: ${PICTURE_LIST}`;
      if (assets.length === 0)
        return `Assets is empty. The user can add pictures and files there.\n${own}`;
      return assets
        .map((asset) =>
          asset.kind === 'image'
            ? `picture id=${asset.id} ${JSON.stringify(asset.name)} ${asset.width}x${asset.height}${asset.logo ? ' (logo)' : ''} path=${deps.assets.pathOf(asset)}`
            : `file ${JSON.stringify(asset.name)} ${asset.extension} path=${deps.assets.pathOf(asset)}`,
        )
        .concat(own)
        .join('\n');
    }),
    [CREATE_SLIDES_TOOL.name]: run('create_slides', createInput, async (input, ctx) => {
      const logo = await deps.assets.logo();
      const template = input.template ? await deps.templates.deck(input.template) : null;
      if (input.template && !template) return NO_TEMPLATE;
      const style = template?.style ?? input.style;
      const pages = input.pages.map((given, index) => {
        const content = template ? withTemplatePage(given, template) : given;
        const page = slidePageOf(`p${index + 1}`, content, style);
        return logo && content.layout === 'cover'
          ? { ...page, elements: [...page.elements, slideLogoElement(logo.id, style)] }
          : page;
      });
      const coming = input.outline?.slice(pages.length) ?? [];
      const deck: SlideDeck = {
        version: 1,
        title: input.title,
        style,
        ...(input.template ? { template: input.template } : {}),
        ...((input.brand ?? template?.brand) ? { brand: input.brand ?? template?.brand } : {}),
        pages,
        ...(coming.length > 0 ? { coming } : {}),
        ...(coming.length > 0 && input.review ? { planning: true as const } : {}),
      };
      return (await unknownPicture(deck)) ?? (await save(ctx, deck, `${input.pages.length} pages`));
    }),
    [READ_SLIDES_TOOL.name]: run('read_slides', readInput, async (input, ctx) => {
      const found = await load(input.artifactId, ctx);
      if (typeof found === 'string') return found;
      const { deck, version } = found;
      const pages = deck.pages.map((page, index) => ({ page, index }));
      const wanted = input.page ? pages.filter(({ page }) => page.id === input.page) : pages;
      if (wanted.length === 0) return `Error: page "${input.page}" does not exist.`;
      return [
        `"${deck.title}" version=${version} style=${deck.style}`,
        ...(deck.coming
          ? [
              `${deck.planning ? 'outline, still with the user' : 'still to be written'}: ${JSON.stringify(deck.coming)}`,
            ]
          : []),
        ...wanted.map(({ page, index }) => describePage(page, index)),
        ...(deck.template && !input.page ? await pagesToTake(deck.template) : []),
      ].join('\n');
    }),
    [UPDATE_SLIDES_TOOL.name]: run('update_slides', updateInput, async (input, ctx) => {
      const found = await load(input.artifactId, ctx);
      if (typeof found === 'string') return found;
      if (found.version !== input.baseVersion && !onlyAddsPages(input.changes))
        return movedOn(found.version, input.baseVersion);
      // Whatever it says, a reply made here comes from the agent.
      const changes = input.changes.map((change) =>
        change.op === 'reply' ? { ...change, by: 'agent' as const } : change,
      );
      const isOwn = changes.some(
        (change) => 'content' in change && change.content.layout === 'own',
      );
      const { template: from } = found.deck;
      const template = isOwn && from ? await deps.templates.deck(from) : null;
      if (isOwn && !template) return NO_TEMPLATE;
      const deck = applySlideChanges(
        found.deck,
        changes.map((change) =>
          template && 'content' in change
            ? { ...change, content: withTemplatePage(change.content, template) }
            : change,
        ),
      );
      return (
        (await unknownPicture(deck)) ??
        (await save(ctx, deck, input.summary ?? `${input.changes.length} changes`, {
          id: input.artifactId,
          baseVersion: found.version,
        }))
      );
    }),
  };
}
