import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import JSZip from 'jszip';
import {
  ARTIFACT_MAX_VERSIONS,
  layoutSlidePage,
  parseSlideDeck,
  type SlideDeck,
} from '@kodax-space/space-ipc-schema';
import { ArtifactStore } from '../artifact/store.js';
import { AssetStore } from '../assets/asset-store.js';
import { TemplateStore } from '../templates/template-store.js';
import { withSessionRunContext } from '../kodax/session-run-context.js';
import { writeDeckPptx } from './slides-pptx.js';
import {
  CREATE_SLIDES_TOOL,
  LIST_ASSETS_TOOL,
  makeSlideToolHandlers,
  READ_SLIDES_TOOL,
  UPDATE_SLIDES_TOOL,
} from './slides-tools.js';

const pages = [
  { layout: 'cover', title: '三季度经营复盘', subtitle: '供管理层讨论' },
  {
    layout: 'chart',
    title: '电商三个月连续增长',
    chart: 'bar',
    categories: ['7 月', '8 月'],
    series: [
      { name: '门店', values: [412, 398] },
      { name: '电商', values: [286, 331] },
    ],
    highlight: '电商',
    notes: '先看电商',
  },
  {
    layout: 'table',
    title: '渠道',
    rows: [
      ['渠道', '收入'],
      ['门店', '1,246'],
    ],
  },
];

async function setup(t: test.TestContext) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'space-slides-'));
  const store = new ArtifactStore(path.join(dir, 'artifacts.json'), dir);
  t.after(async () => {
    store.invalidate();
    await rm(dir, { recursive: true, force: true });
  });
  const assets = new AssetStore(dir);
  const events: { id: string; reason: string }[] = [];
  const tools = makeSlideToolHandlers({
    store,
    assets,
    templates: new TemplateStore(dir),
    notifyChanged: (event) => events.push(event),
  });
  const call = (name: string, input: Record<string, unknown>, sessionId = 's1') =>
    withSessionRunContext({ sessionId, surface: 'partner', projectRoot: dir }, () =>
      tools[name]!(input),
    );
  return { store, assets, events, call };
}

test('create, read, then change one element by its address', async (t) => {
  const { store, events, call } = await setup(t);
  const created = await call('create_slides', { title: '三季度经营复盘', style: 'dune', pages });
  const id = /\(id=([\w-]+), v1\)/.exec(created)?.[1];
  assert.ok(id, created);
  assert.match(await call('read_slides', { artifactId: id, page: 'p2' }), /title: "电商三个月/);

  const updated = await call('update_slides', {
    artifactId: id,
    baseVersion: 1,
    changes: [{ op: 'text', page: 'p2', element: 'title', text: '电商连续增长' }],
    summary: '标题改短',
  });
  assert.match(updated, /, v2\)/);
  assert.deepEqual(
    events.map((event) => event.reason),
    ['created', 'version'],
  );
  const first = parseSlideDeck((await store.read(id, 1))!.content!)!;
  const second = parseSlideDeck((await store.read(id))!.content!)!;
  assert.deepEqual(second.pages[0], first.pages[0]);
  assert.deepEqual(second.pages[2], first.pages[2]);
});

test('a stale version, a wrong id and another session are refused without a change', async (t) => {
  const { store, call } = await setup(t);
  const id = /\(id=([\w-]+),/.exec(await call('create_slides', { title: 'A', pages }))![1]!;
  const change = { op: 'text', page: 'p1', element: 'title', text: 'B' };
  await call('update_slides', { artifactId: id, baseVersion: 1, changes: [change] });
  assert.match(
    await call('update_slides', { artifactId: id, baseVersion: 1, changes: [change] }),
    /at version 2, not 1/,
  );
  assert.match(
    await call('update_slides', {
      artifactId: id,
      baseVersion: 2,
      changes: [{ ...change, page: 'p9' }],
    }),
    /page "p9" does not exist.*Nothing changed/,
  );
  assert.match(await call('read_slides', { artifactId: id }, 's2'), /no slide deck/);
  assert.match(
    await call('create_slides', { title: 'A', pages: [{ layout: 'x', title: 'y' }] }),
    /^Error: pages\.0\.layout/,
  );
  assert.equal((await store.read(id))!.version, 2);
});

test('the PPTX keeps text, tables and charts native, with findable and unique ids', async (t) => {
  const { store, call } = await setup(t);
  const id = /\(id=([\w-]+),/.exec(await call('create_slides', { title: 'A', pages }))![1]!;
  const zip = await JSZip.loadAsync(
    await writeDeckPptx(parseSlideDeck((await store.read(id))!.content!)!, async (asset) =>
      asset === 'space-dune'
        ? { bytes: Buffer.from('x'), extension: 'jpg', width: 1920, height: 1080 }
        : null,
    ),
  );
  const read = (name: string): Promise<string> => zip.file(name)!.async('string');
  assert.match(await read('ppt/slides/slide1.xml'), /name="title"[\s\S]*三季度经营复盘/);
  assert.match(await read('ppt/slides/slide3.xml'), /<a:tbl>/);
  const names = Object.keys(zip.files);
  const chart = names.find((name) => /ppt\/charts\/chart\d+\.xml$/.test(name))!;
  assert.match(await read(chart), /<c:v>331<\/c:v>/);
  assert.match(
    await read(chart),
    /<c:strCache>\s*<c:ptCount val="2"\/>\s*<c:pt idx="0"><c:v>7 月<\/c:v>/,
  );
  assert.ok(names.some((name) => name.startsWith('ppt/embeddings/')));
  assert.ok(!names.some((name) => /ppt\/media\/.*\.(png|jpe?g)$/.test(name)));
  assert.match(await read('ppt/notesSlides/notesSlide2.xml'), /先看电商/);
  for (const name of names.filter((entry) => /slides\/slide\d+\.xml$/.test(entry))) {
    const ids = [...(await read(name)).matchAll(/<p:cNvPr id="(\d+)"/g)].map((match) => match[1]);
    assert.equal(new Set(ids).size, ids.length, name);
  }
});

/** A valid PNG of the given size; only its header is read. */
function png(width: number, height: number): Buffer {
  const bytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
}

test('no tool says more than the runtime takes, or else no message goes out at all', () => {
  for (const { name, description } of [
    CREATE_SLIDES_TOOL,
    LIST_ASSETS_TOOL,
    READ_SLIDES_TOOL,
    UPDATE_SLIDES_TOOL,
  ])
    assert.ok(description.length <= 4096, `${name}: ${description.length}`);
});

test("the user's own pictures go into the deck by id, and the logo onto the cover by itself", async (t) => {
  const { store, assets, call } = await setup(t);
  const photo = await assets.add('门店照片.png', png(1200, 600));
  const logo = await assets.add('公司标志.png', png(400, 100));
  await assets.add('公司介绍.pdf', Buffer.from('%PDF-1.7'));
  assert.ok(photo.ok && logo.ok);
  await assets.update(logo.asset.id, { logo: true });
  const listed = await call('list_assets', {});
  assert.match(listed, new RegExp(`picture id=${logo.asset.id} "公司标志" 400x100 \\(logo\\)`));
  assert.match(listed, /file "公司介绍" pdf path=.*\.pdf/);

  const created = await call('create_slides', {
    title: '门店计划',
    pages: [
      { layout: 'cover', title: '门店计划' },
      { layout: 'picture', title: '新店形象', image: photo.asset.id, points: ['临街', '两层'] },
    ],
  });
  const id = /\(id=([\w-]+), v1\)/.exec(created)![1]!;
  const deck = parseSlideDeck((await store.read(id))!.content!)!;
  const pictures = deck.pages.map((page) =>
    page.elements.flatMap((element) => (element.type === 'image' ? [element.asset] : [])),
  );
  // The cover has the picture of its style as well.
  assert.deepEqual(pictures, [['space-orbs', logo.asset.id], [photo.asset.id]]);

  const zip = await JSZip.loadAsync(
    await writeDeckPptx(deck, async (asset) => {
      const found = await assets.readBytes(asset);
      return found
        ? {
            bytes: found.bytes,
            extension: found.asset.extension,
            width: found.asset.width!,
            height: found.asset.height!,
          }
        : null;
    }),
  );
  assert.equal(
    Object.keys(zip.files).filter((name) => /ppt\/media\/.+\.png$/.test(name)).length,
    2,
  );
  const cover = await zip.file('ppt/slides/slide1.xml')!.async('string');
  const page = await zip.file('ppt/slides/slide2.xml')!.async('string');
  // 180x48 box, 4:1 picture: 180 wide, 45 high, in EMU (9525 per pixel).
  assert.match(cover, /<a:ext cx="1714500" cy="428625"\/>/);
  // The photo fills its half of the page; what does not fit is cropped, not squeezed.
  assert.match(page, /<a:srcRect/);
  assert.match(page, /<a:ext cx="5334000" cy="6858000"\/>/);
});

test('a picture id the model made up is refused with the ones that exist', async (t) => {
  const { store, assets, call } = await setup(t);
  const photo = await assets.add('门店照片.png', png(1200, 600));
  assert.ok(photo.ok);
  const invented = '0123456789abcdef';
  assert.match(
    await call('create_slides', {
      title: 'A',
      pages: [{ layout: 'picture', title: 'B', image: invented }],
    }),
    new RegExp(`no picture "${invented}".*${photo.asset.id} \\(门店照片\\).*Nothing changed`),
  );
  const id = /\(id=([\w-]+),/.exec(await call('create_slides', { title: 'A', pages }))![1]!;
  const add = { op: 'add_image', page: 'p1', x: 700, y: 100, w: 300, h: 200 };
  assert.match(
    await call('update_slides', {
      artifactId: id,
      baseVersion: 1,
      changes: [{ ...add, image: invented }],
    }),
    /Nothing changed/,
  );
  await call('update_slides', {
    artifactId: id,
    baseVersion: 1,
    changes: [{ ...add, image: photo.asset.id }],
  });
  const deck = parseSlideDeck((await store.read(id))!.content!)!;
  assert.equal(deck.pages[0]!.elements.at(-1)!.id, 'image-1');
});

test('one sitting of editing by hand is one version, and never overwrites a newer one', async (t) => {
  const { store, call } = await setup(t);
  const id = /\(id=([\w-]+),/.exec(await call('create_slides', { title: 'A', pages }))![1]!;
  const deck = parseSlideDeck((await store.read(id))!.content!)!;
  const save = (title: string, baseVersion: number, amend = false) =>
    store.upsert({
      id,
      sessionId: 's1',
      surface: 'partner',
      kind: 'slides',
      title,
      content: JSON.stringify({ ...deck, title }),
      baseVersion,
      amend,
    });
  const titleOf = async (version?: number): Promise<string> =>
    parseSlideDeck((await store.read(id, version))!.content!)!.title;

  assert.deepEqual(await save('B', 1), { id, version: 2, created: false });
  assert.deepEqual(await save('C', 2, true), { id, version: 2, created: false });
  assert.deepEqual([await titleOf(1), await titleOf()], ['A', 'C']);
  assert.equal((await store.read(id))!.ref.versions.length, 2);

  // The agent still holds version 1: it is told to read again instead of undoing the hand edit.
  const change = { op: 'text', page: 'p1', element: 'title', text: 'B' };
  assert.match(
    await call('update_slides', { artifactId: id, baseVersion: 1, changes: [change] }),
    /at version 2, not 1\. The user may have edited it/,
  );
  await call('update_slides', { artifactId: id, baseVersion: 2, changes: [change] });
  // And the other way round: an edit made on version 2 does not land on the agent's version 3.
  assert.deepEqual(await save('D', 2, true), { id, version: 3, created: false, outdated: true });
  assert.equal(await titleOf(), 'C');
});

test('a deck edited for a long time keeps its newest versions', async (t) => {
  const { store, call } = await setup(t);
  const id = /\(id=([\w-]+),/.exec(await call('create_slides', { title: 'A', pages }))![1]!;
  const content = (await store.read(id))!.content!;
  const base = { id, sessionId: 's1', surface: 'partner', kind: 'slides', title: 'A' } as const;
  for (let index = 0; index < ARTIFACT_MAX_VERSIONS; index += 1)
    await store.upsert({ ...base, content });
  const { ref } = (await store.read(id))!;
  assert.equal(ref.currentVersion, ARTIFACT_MAX_VERSIONS + 1);
  assert.equal(ref.versions.length, ARTIFACT_MAX_VERSIONS);
  assert.equal(await store.read(id, 1), null);
});

test('lines, pies, page numbers and the picture of the cover are in the PPTX', async (t) => {
  const { store, call } = await setup(t);
  const id = /\(id=([\w-]+),/.exec(
    await call('create_slides', {
      title: 'A',
      style: 'dune',
      pages: [
        pages[0],
        {
          layout: 'chart',
          title: '收入构成',
          chart: 'pie',
          categories: ['门店', '电商'],
          series: [{ name: '收入', values: [60, 40] }],
        },
        {
          layout: 'cards',
          title: '两件事',
          items: [
            { heading: '补人手', body: '周末两名' },
            { heading: '换陈列', body: '主推款靠前' },
          ],
        },
      ],
    }),
  )![1]!;
  const zip = await JSZip.loadAsync(
    await writeDeckPptx(parseSlideDeck((await store.read(id))!.content!)!, async (asset) =>
      asset === 'space-dune'
        ? { bytes: Buffer.from('x'), extension: 'jpg', width: 1920, height: 1080 }
        : null,
    ),
  );
  const read = (name: string): Promise<string> => zip.file(name)!.async('string');
  const cover = await read('ppt/slides/slide1.xml');
  assert.match(cover, /<p:pic>[\s\S]*?name="picture"/);
  assert.doesNotMatch(cover, /type="slidenum"/);
  assert.match(await read('ppt/slides/slide2.xml'), /type="slidenum"/);
  const chart = Object.keys(zip.files).find((name) => /charts\/chart\d+\.xml$/.test(name))!;
  assert.match(await read(chart), /<c:pieChart>/);
  const cards = await read('ppt/slides/slide3.xml');
  assert.match(cards, /name="line-1"/);
  assert.match(cards, /name="heading-2"/);
});

test('a deck with an outline is made one page at a time, each naming the next', async (t) => {
  const { store, call } = await setup(t);
  const outline = pages.map((page) => page.title);
  const created = await call('create_slides', {
    ...{ title: 'A', outline, pages: pages.slice(0, 1) },
    review: false,
  });
  const id = /\(id=([\w-]+),/.exec(created)![1]!;
  assert.match(created, /Page 1 of 3 is on screen\. Next: {"title":"电商三个月连续增长"}/);

  // Someone edited the first page meanwhile; a page put at the end cannot undo that.
  await call('update_slides', {
    artifactId: id,
    baseVersion: 1,
    changes: [{ op: 'text', page: 'p1', element: 'title', text: '改过的标题' }],
  });
  const add = (content: unknown) =>
    call('update_slides', {
      artifactId: id,
      baseVersion: 1,
      changes: [{ op: 'add_page', content }],
    });
  assert.match(await add(pages[1]), /Page 2 of 3 is on screen\. Next: {"title":"渠道"}/);
  assert.doesNotMatch(await add(pages[2]), /Next:/);
  const deck = parseSlideDeck((await store.read(id))!.content!)!;
  assert.equal(deck.pages.length, 3);
  assert.equal(deck.coming, undefined);
  assert.equal(deck.pages[0]!.elements.find((item) => item.id === 'title')!.type, 'text');
  assert.match(JSON.stringify(deck.pages[0]), /改过的标题/);
});

test('the outline stays with the user until they start, and what they made of it is what is written', async (t) => {
  const { store, call } = await setup(t);
  const outline = [
    { title: '三季度经营复盘' },
    { title: '收入超出目标', about: '2,760 万，比目标多 60 万', layout: 'figure' },
    { title: '门店在下滑' },
  ];
  const created = await call('create_slides', { title: 'A', outline, pages: pages.slice(0, 1) });
  const id = /\(id=([\w-]+),/.exec(created)![1]!;
  assert.match(created, /End your turn/);
  const change = (...changes: unknown[]) =>
    call('update_slides', { artifactId: id, baseVersion: version, changes });
  let version = 1;
  assert.match(await change({ op: 'add_page', content: pages[1] }), /going over the outline/);
  // Asked for in the conversation; the user's own changes arrive the same way.
  assert.match(
    await change({ op: 'plan', coming: [outline[1], { title: '风险' }] }),
    /End your turn/,
  );
  version = 2;
  assert.match(
    await call('read_slides', { artifactId: id }),
    /outline, still with the user: .*风险/,
  );
  assert.match(
    await change({ op: 'start' }),
    /Page 1 of 3 is on screen\. Next: {"title":"收入超出目标"/,
  );
  const deck = parseSlideDeck((await store.read(id))!.content!)!;
  assert.deepEqual([deck.planning, deck.coming!.at(-1)], [undefined, { title: '风险' }]);
});

test('a comment is read with its id, and only the agent can answer as the agent', async (t) => {
  const { store, call } = await setup(t);
  const id = /\(id=([\w-]+),/.exec(await call('create_slides', { title: 'A', pages }))![1]!;
  const change = (changes: unknown[], baseVersion: number) =>
    call('update_slides', { artifactId: id, baseVersion, changes });
  await change([{ op: 'comment', page: 'p1', element: 'title', text: '太长了' }], 1);
  assert.match(
    await call('read_slides', { artifactId: id }),
    /comment c1 on title \[unanswered\] user: "太长了"/,
  );
  await change([{ op: 'reply', page: 'p1', comment: 'c1', by: 'user', text: '已改短' }], 2);
  const [comment] = parseSlideDeck((await store.read(id))!.content!)!.pages[0]!.comments!;
  assert.deepEqual(comment!.thread.at(-1), { by: 'agent', text: '已改短' });
  assert.match(await change([{ op: 'reply', page: 'p1', comment: 'c9', text: 'x' }], 3), /c9/);
});

test('what is circled is read by name, and a page left out of the show is hidden in the file', async (t) => {
  const { store, call } = await setup(t);
  const id = /\(id=([\w-]+),/.exec(await call('create_slides', { title: 'A', pages }))![1]!;
  const created = parseSlideDeck((await store.read(id))!.content!)!;
  const title = created.pages[1]!.elements.find((element) => element.id === 'title')!;
  const [left, top] = [Math.round(title.x) - 5, Math.round(title.y) - 5];
  const [right, bottom] = [Math.round(title.x + title.w) + 5, Math.round(title.y + title.h) + 5];
  const loop = [
    [left, top],
    [right, top],
    [right, bottom],
    [left, bottom],
  ];
  const changes = [
    { op: 'comment', page: 'p2', x: right, y: top, marks: [loop], text: '短一点' },
    { op: 'skip', page: 'p3', skip: true },
  ];
  await call('update_slides', { artifactId: id, baseVersion: 1, changes });
  const read = await call('read_slides', { artifactId: id });
  assert.match(read, /comment c1 on what is circled \(title\) \[unanswered\] user: "短一点"/);
  assert.match(read, /p3 \(page 3, table, left out when presented\)/);
  const deck = parseSlideDeck((await store.read(id))!.content!)!;
  const zip = await JSZip.loadAsync(await writeDeckPptx(deck, async () => null));
  const hidden = async (number: number): Promise<boolean> =>
    / show="0"/.test(await zip.file(`ppt/slides/slide${number}.xml`)!.async('string'));
  assert.deepEqual([await hidden(2), await hidden(3)], [false, true]);
});

test('the value called out is still there in the second file of a session', async () => {
  const deck = (title: string): SlideDeck => ({
    ...{ version: 1, title, style: 'mist' },
    pages: [
      layoutSlidePage(
        'p1',
        {
          ...{ layout: 'chart', title, chart: 'line', categories: ['A', 'B'], mark: 'B' },
          series: [{ name: 'S', values: [1, 2] }],
        },
        'mist',
      ),
    ],
  });
  for (const title of ['one', 'two']) {
    const zip = await JSZip.loadAsync(await writeDeckPptx(deck(title), async () => null));
    const name = Object.keys(zip.files).find((file) => /charts\/chart\d+\.xml$/.test(file))!;
    assert.match(await zip.file(name)!.async('string'), /<c:dLbl><c:idx val="1"\/>/, title);
  }
});

test('turned, bordered, see-through and many-cornered elements stay editable in the PPTX', async () => {
  const box = { x: 100, y: 100, w: 200, h: 100 };
  const looks = { rotate: -15, opacity: 0.5, border: { color: 'spark' as const, width: 4 } };
  const data = await writeDeckPptx(
    {
      version: 1,
      title: 'A',
      style: 'mist',
      brand: '云杉',
      pages: [
        {
          id: 'p1',
          layout: 'points',
          elements: [
            { type: 'rect', id: 'star', ...box, ...looks, fill: 'main', shape: 'star' },
            {
              ...{ type: 'text', id: 'words', ...box, ...looks, text: '字', size: 30, bold: false },
              ...{ color: 'ink', align: 'left', font: 'body', typeface: 'kai', leading: 2 },
            } as never,
            { type: 'image', id: 'photo', ...box, ...looks, asset: 'x', fit: 'cover' },
          ],
        },
      ],
    },
    async () => ({ bytes: Buffer.from('x'), extension: 'png', width: 200, height: 100 }),
  );
  const zip = await JSZip.loadAsync(data);
  const xml = await zip.file('ppt/slides/slide1.xml')!.async('string');
  assert.equal(xml.match(/rot="20700000"/g)?.length, 3);
  assert.match(xml, /name="star"[\s\S]*?<a:custGeom>/);
  assert.match(xml, /typeface="KaiTi"/);
  assert.match(xml, /<a:latin typeface="Arial"[^>]*><a:ea typeface="Microsoft YaHei"/);
  assert.match(xml, /name="photo"[\s\S]*?<a:ln w="38100">/);
  assert.match(xml, /云杉 {3}<\/a:t><\/a:r><a:fld [^>]*type="slidenum">.*?<a:t>1<\/a:t><\/a:fld>/);
  assert.match(xml, /<p:transition spd="med"><p:fade\/><\/p:transition><\/p:sld>$/);
});

test('words, lists and cells that look different are native in the PPTX, dots in their color', async () => {
  const box = { x: 100, y: 100, w: 600, h: 200 };
  const data = await writeDeckPptx(
    {
      version: 1,
      title: 'A',
      style: 'noir',
      pages: [
        {
          id: 'p1',
          layout: 'points',
          elements: [
            {
              ...{ type: 'text', id: 'body', ...box, text: '收入 27.6M\n目标', size: 24 },
              ...{ bold: false, color: 'muted', align: 'left', font: 'body', list: 'bullet' },
              marks: [{ start: 3, end: 8, bold: true, strike: true, highlight: '#FCEFC2' }],
            } as never,
            {
              ...{ type: 'table', id: 't', ...box, size: 20, widths: [0.75, 0.25] },
              rows: [
                ['a', 'b'],
                ['c', 'd'],
              ],
              cells: [{ row: 1, column: 1, fill: '#CFE0FA', italic: true, align: 'center' }],
            },
          ],
        },
      ],
    },
    async () => null,
  );
  const xml = await (await JSZip.loadAsync(data)).file('ppt/slides/slide1.xml')!.async('string');
  assert.equal(xml.match(/<a:buClr><a:srgbClr val="9C918A"\/><\/a:buClr><a:buSzPct/g)?.length, 2);
  assert.match(xml, /b="1"[^>]*strike="sngStrike"[^>]*>[\s\S]*?FCEFC2[\s\S]*?<a:t>27\.6M<\/a:t>/);
  assert.doesNotMatch(xml, /<\/a:r><a:pPr/);
  const [wide, narrow] = [...xml.matchAll(/<a:gridCol w="(\d+)"/g)].map((found) =>
    Number(found[1]),
  );
  assert.equal(Math.round(wide! / narrow!), 3);
  assert.match(xml, /algn="ctr"[\s\S]*?i="1"[\s\S]*?<a:t>d<\/a:t>[\s\S]*?CFE0FA/);
});

test('joined cells, own row heights and words that differ in a cell are native in the PPTX', async () => {
  const data = await writeDeckPptx(
    {
      version: 1,
      title: 'A',
      style: 'noir',
      pages: [
        {
          id: 'p1',
          layout: 'points',
          elements: [
            {
              ...{ type: 'table', id: 't', x: 0, y: 0, w: 960, h: 400, size: 20 },
              heights: [0.25, 0.5, 0.25],
              rows: [
                ['渠道', '三季度', ''],
                ['合计\n全部', '', '2,760 万'],
                ['', '', '1,019'],
              ],
              cells: [
                { row: 0, column: 1, colSpan: 2 },
                { row: 1, column: 0, rowSpan: 2, colSpan: 2, valign: 'top' },
                { row: 1, column: 2, marks: [{ start: 0, end: 5, bold: true, color: '#E4572E' }] },
              ],
            },
          ],
        },
      ],
    },
    async () => null,
  );
  const xml = await (await JSZip.loadAsync(data)).file('ppt/slides/slide1.xml')!.async('string');
  const rows = [...xml.matchAll(/<a:tr h="(\d+)">([\s\S]*?)<\/a:tr>/g)];
  assert.deepEqual(
    rows.map(([, height]) => Number(height) / 9525),
    [100, 200, 100],
  );
  // Every row has all of its places, the ones under a joined cell saying so.
  assert.deepEqual(
    rows.map(([, , row]) => [...row!.matchAll(/<a:tc( [^>]*)?>/g)].map(([, how]) => how?.trim())),
    [
      [undefined, 'gridSpan="2"', 'hMerge="1"'],
      ['rowSpan="2" gridSpan="2"', 'rowSpan="2" hMerge="1"', undefined],
      ['gridSpan="2" vMerge="1"', 'vMerge="1" hMerge="1"', undefined],
    ],
  );
  // WPS draws the line between two rows from the cell above it, others from the one below.
  assert.deepEqual(
    rows.map(([, , row]) =>
      ['lnT', 'lnB'].map((side) => row!.split(`<a:${side} w="9525"`).length - 1),
    ),
    [
      [0, 2],
      [2, 1],
      [1, 0],
    ],
  );
  assert.match(xml, /algn="ctr"[\s\S]*?<a:t>三季度<\/a:t>/);
  assert.match(xml, /<a:t>合计<\/a:t>[\s\S]*?<a:t>全部<\/a:t>[\s\S]*?anchor="t"/);
  assert.match(xml, /b="1"[^>]*>(?:(?!<\/a:r>).)*E4572E(?:(?!<\/a:r>).)*<a:t>2,760<\/a:t>/s);
  assert.doesNotMatch(xml, /<\/a:r><a:pPr/);
});
