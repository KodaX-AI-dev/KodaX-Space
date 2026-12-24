import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applySlideChanges,
  copiedLooks,
  nextPageId,
  type SlideChange,
} from './slide-changes.js';
import {
  estimateLines,
  layoutSlidePage,
  pageInStyle,
  seenBox,
  slideLogoElement,
  slidePageIssues,
  slidePageProblems,
} from './slide-layout.js';
import { markedElements, strokesBox } from './slide-marks.js';
import type { SlideContent } from './slide-content.js';
import { builtInPicture } from './slide-pictures.js';
import { slidePageStyle, slidePieColors, SLIDE_STYLES } from './slide-styles.js';
import {
  parseSlideDeck,
  slideDeckSchema,
  SLIDE_HEIGHT,
  SLIDE_WIDTH,
  type SlideDeck,
  type SlideStroke,
  SlideChangeError,
} from './slides.js';
import { markWords, replaceWords, retypeWords, wordLines } from './slide-words.js';

const contents: SlideContent[] = [
  { layout: 'cover', title: '三季度经营复盘', subtitle: '供经营管理会讨论' },
  { layout: 'section', title: '收入' },
  { layout: 'points', title: '四季度建议', items: ['推广预算优先给电商', '先查清门店下滑原因'] },
  {
    layout: 'numbers',
    title: '收入 2,760 万元，超出目标 2.2%',
    items: [
      { value: '+6.2%', label: '比二季度' },
      { value: '+21.0%', label: '电商' },
      { value: '−4.3%', label: '线下门店' },
    ],
  },
  {
    layout: 'chart',
    title: '电商三个月连续增长',
    chart: 'bar',
    categories: ['7 月', '8 月', '9 月'],
    series: [
      { name: '门店', values: [412, 398, 436] },
      { name: '电商', values: [286, 331, 402] },
    ],
    highlight: '电商',
    source: '来源：三季度销售明细.xlsx',
  },
  {
    layout: 'table',
    title: '渠道对比',
    rows: [
      ['渠道', '二季度', '三季度'],
      ['门店', '1,302', '1,246'],
    ],
  },
  {
    layout: 'compare',
    title: '两个方案',
    left: { heading: '追加预算', points: ['见效快', '成本高'] },
    right: { heading: '维持现状', points: ['风险低'] },
  },
  { layout: 'statement', title: '会上需要定下来的两件事', body: '是否追加推广预算。' },
  {
    layout: 'picture',
    title: '新店形象',
    image: '0123456789abcdef',
    points: ['临街', '两层'],
    source: '来源：门店部',
  },
  { layout: 'cover', title: '门店计划', subtitle: '供管理层讨论', image: '0123456789abcdef' },
  {
    layout: 'agenda',
    title: '目录',
    items: [{ title: '结论', note: '先说结果' }, { title: '渠道表现' }, { title: '下一步' }],
  },
  {
    layout: 'cards',
    title: '三个动作',
    items: [
      { heading: '补人手', body: '周末增加两名导购，先试四周。' },
      { heading: '换陈列', body: '把主推款移到进门右手边。' },
      { heading: '查缺货', body: '每天闭店前核对一次尺码。' },
    ],
  },
  {
    layout: 'steps',
    title: '六周的安排',
    items: [
      { when: '第 1 周', heading: '选址', body: '签下场地' },
      { when: '第 3 周', heading: '装修' },
      { when: '第 6 周', heading: '开业', body: '当天有活动' },
    ],
  },
  {
    layout: 'chart',
    title: '一半收入来自门店',
    chart: 'pie',
    categories: ['门店', '电商', '直销'],
    series: [{ name: '收入', values: [1246, 1019, 495] }],
    points: ['门店仍是最大的一块', '电商已接近四成'],
  },
  { layout: 'closing', title: '谢谢', subtitle: '欢迎提问' },
  {
    layout: 'figure',
    eyebrow: '整体结果',
    value: '2,760 万',
    title: '三季度收入，比目标多 60 万元',
    items: [{ value: '+6.2%', label: '比二季度' }],
    source: '来源：财务部',
  },
  { layout: 'quote', title: '等了十分钟也没人给我拿码。', by: '王女士', role: '离店回访' },
  {
    layout: 'closing',
    title: '两个决定',
    actions: [{ when: '今天', what: '追加 80 万元预算', who: '林一' }],
  },
];

const deck = (): SlideDeck => ({
  version: 1,
  title: '三季度经营复盘',
  style: 'noir',
  pages: contents.map((content, index) => layoutSlidePage(`p${index + 1}`, content, 'mist')),
});

test('every layout produces a valid page inside the canvas, without problems', () => {
  const value = deck();
  assert.ok(slideDeckSchema.safeParse(value).success);
  for (const page of value.pages) {
    assert.deepEqual(slidePageProblems(page), [], page.layout);
    const ids = page.elements.map((element) => element.id);
    assert.equal(new Set(ids).size, ids.length, `${page.layout} ids are unique`);
    for (const { id, x, y, w, h } of page.elements)
      assert.ok(x >= 0 && y >= 0 && x + w <= SLIDE_WIDTH && y + h <= SLIDE_HEIGHT, id);
  }
  assert.deepEqual(parseSlideDeck(JSON.stringify(value)), value);
  assert.equal(parseSlideDeck('{"version":2}'), null);
});

test('long text shrinks first and is reported when it still does not fit', () => {
  const long = layoutSlidePage(
    'p1',
    {
      layout: 'points',
      title: '长',
      items: ['很长的内容'.repeat(24)],
    },
    'mist',
  );
  const item = long.elements.find((element) => element.id === 'item-1');
  assert.ok(item?.type === 'text' && item.size < 34);
  const tooLong = layoutSlidePage(
    'p1',
    {
      layout: 'points',
      title: '很长的标题'.repeat(30),
      items: ['短'],
    },
    'mist',
  );
  assert.match(slidePageProblems(tooLong).join(), /p1\/title: text does not fit/);
});

test('a title is sized so that it breaks well, and what follows starts below it', () => {
  const cover = (title: string) => {
    const page = layoutSlidePage('p1', { layout: 'cover', title, subtitle: 'x' }, 'vermilion');
    const [head, below] = page.elements;
    assert.ok(head?.type === 'text' && below);
    assert.ok(below.y >= head.y + head.h, title);
    return { size: head.size, lines: estimateLines(title, head.size, head.w), h: head.h };
  };
  // One character would be left over at the largest size.
  assert.equal(cover('三季度经营复盘').lines, 1);
  assert.equal(cover('二零二六年度员工满意度调查报告').lines, 2);
  // Words are not split, so this takes a line more than its length alone suggests.
  const english = cover('Give the afternoon back');
  assert.ok(english.lines >= 2 && english.h >= english.lines * english.size * 1.28);
  assert.equal(estimateLines('Give the afternoon back', 86, 600), 3);
  assert.equal(estimateLines('一二三\n四五六七', 10, 30), 3);
});

test('one addressed edit changes that element and nothing else', () => {
  const before = deck();
  const after = applySlideChanges(before, [
    { op: 'text', page: 'p5', element: 'title', text: '电商连续增长' },
  ]);
  const title = after.pages[4]!.elements.find((element) => element.id === 'title');
  assert.ok(title?.type === 'text' && title.text === '电商连续增长');
  const others = (value: SlideDeck): unknown => [
    ...value.pages.filter((page) => page.id !== 'p5'),
    value.pages[4]!.elements.filter((element) => element.id !== 'title'),
  ];
  assert.deepEqual(others(after), others(before));
});

test('chart, format, box, pages and style edits', () => {
  const after = applySlideChanges(deck(), [
    { op: 'style', style: 'noir' },
    { op: 'chart', page: 'p5', element: 'chart', chart: 'line' },
    { op: 'format', page: 'p1', element: 'title', size: 60, color: '#112233' },
    { op: 'box', page: 'p1', element: 'subtitle', x: 200 },
    { op: 'add_text', page: 'p1', text: '草稿', x: 96, y: 40, w: 200, h: 40 },
    { op: 'remove_page', page: 'p2' },
    { op: 'add_page', after: 'p1', content: { layout: 'section', title: '新的一节' } },
  ]);
  assert.equal(after.style, 'noir');
  assert.deepEqual(
    after.pages.map((page) => page.id),
    [
      'p1',
      'p19',
      'p3',
      'p4',
      'p5',
      'p6',
      'p7',
      'p8',
      'p9',
      'p10',
      'p11',
      'p12',
      'p13',
      'p14',
      'p15',
      'p16',
      'p17',
      'p18',
    ],
  );
  const cover = after.pages[0]!.elements;
  assert.ok(cover.some((element) => element.id === 'text-1'));
  assert.equal(cover.find((element) => element.id === 'subtitle')?.x, 200);
  const chart = after.pages[4]!.elements.find((element) => element.id === 'chart');
  assert.ok(chart?.type === 'chart' && chart.chart === 'line' && chart.series.length === 2);
});

test('a bad address is refused with the ids that exist, and nothing is applied', () => {
  const value = deck();
  assert.throws(
    () =>
      applySlideChanges(value, [
        { op: 'text', page: 'p1', element: 'title', text: '改了' },
        { op: 'text', page: 'p1', element: 'chart', text: 'x' },
      ]),
    /element "chart" is not on p1 \(elements: picture, title, subtitle\)/,
  );
  assert.throws(() => applySlideChanges(value, [{ op: 'remove_page', page: 'p99' }]), /pages: p1/);
  assert.throws(
    () => applySlideChanges(value, [{ op: 'text', page: 'p5', element: 'chart', text: 'x' }]),
    /does not apply to a chart/,
  );
  assert.deepEqual(value, deck());
  assert.equal(nextPageId(value.pages), 'p19');
});

test('elements can be added whole and reordered; the id they come with is not kept', () => {
  const value = deck();
  const title = value.pages[1]!.elements.find((element) => element.id === 'title')!;
  const after = applySlideChanges(value, [
    { op: 'add', page: 'p2', element: title },
    {
      op: 'add',
      page: 'p2',
      element: { type: 'rect', id: 'x', x: 0, y: 0, w: 90, h: 90, fill: 'panel', shape: 'ellipse' },
    },
    { op: 'order', page: 'p2', element: 'shape-1', to: 'back' },
    { op: 'format', page: 'p2', element: 'shape-1', shape: 'round' },
    { op: 'notes', page: 'p2', notes: '先停三秒' },
    { op: 'background', page: 'p2', color: 'panel' },
  ]);
  const page = after.pages[1]!;
  assert.equal(page.background, 'panel');
  const [, back] = applySlideChanges(after, [{ op: 'background', page: 'p2' }]).pages;
  assert.ok(!('background' in back!));
  assert.deepEqual(
    page.elements.map((element) => element.id),
    ['shape-1', 'picture', 'title', 'text-1'],
  );
  assert.equal(page.notes, '先停三秒');
  const [shape] = page.elements;
  assert.ok(shape?.type === 'rect' && shape.shape === 'round' && shape.fill === 'panel');
});

test('pages are copied beside the original and moved by naming the page before them', () => {
  const ids = (changes: Parameters<typeof applySlideChanges>[1]): string[] =>
    applySlideChanges({ ...deck(), pages: deck().pages.slice(0, 4) }, changes).pages.map(
      (page) => page.id,
    );
  assert.deepEqual(ids([{ op: 'duplicate_page', page: 'p2' }]), ['p1', 'p2', 'p5', 'p3', 'p4']);
  assert.deepEqual(ids([{ op: 'move_page', page: 'p1', after: 'p3' }]), ['p2', 'p3', 'p1', 'p4']);
  assert.deepEqual(ids([{ op: 'move_page', page: 'p4' }]), ['p4', 'p1', 'p2', 'p3']);
  assert.deepEqual(ids([{ op: 'move_page', page: 'p2', after: 'p2' }]), ['p1', 'p2', 'p3', 'p4']);
});

test('no picture lies under the words of an opening page unless it was made for that', () => {
  const lengthy = {
    title: '二零二六年度全国门店经营情况复盘',
    subtitle: '收入超出目标，但不是每个渠道都在增长，门店还需要想想办法',
    eyebrow: '云杉生活',
  };
  const opening: SlideContent[] = [
    ...contents.filter(({ layout }) => /cover|section|closing/.test(layout)),
    { layout: 'cover', ...lengthy, meta: '经营管理会' },
    { layout: 'section', ...lengthy },
    { layout: 'closing', ...lengthy, actions: [{ when: '本周', what: '补人手', who: '林一' }] },
    { layout: 'closing', title: '谢谢\n一起走的人', subtitle: '明年见' },
  ];
  for (const { id } of SLIDE_STYLES)
    for (const content of opening) {
      const page = layoutSlidePage('p1', content, id);
      assert.deepEqual(slidePageProblems(page), [], `${id} ${content.layout}`);
      const words = page.elements.filter((element) => element.type === 'text');
      for (const { id: name, y, h, x, w } of page.elements)
        assert.ok(x >= 0 && x + w <= 1280 && y >= 0 && y + h <= 720, `${id} ${name}`);
      // What stands below the title begins where it ends.
      const at = (name: string) => page.elements.find((element) => element.id === name);
      const [title, below, action] = [at('title')!, at('subtitle'), at('when-1')];
      if (below) assert.ok(below.y >= title.y + title.h, id);
      if (action) assert.ok(action.y >= seenBox(below ?? title).y + seenBox(below ?? title).h, id);
      for (const picture of page.elements) {
        if (picture.type !== 'image' || builtInPicture(picture.asset)?.open) continue;
        for (const element of words) {
          const box = seenBox(element);
          const apart =
            picture.x >= box.x + box.w ||
            picture.x + picture.w <= box.x ||
            picture.y >= box.y + box.h ||
            picture.y + picture.h <= box.y;
          assert.ok(apart, `${id} ${content.layout}: ${element.id}`);
        }
      }
    }
});

test('another style puts the opening pages together its own way, with what the user put there', () => {
  const own = '0123456789abcdef';
  const cover = layoutSlidePage(
    'p1',
    { layout: 'cover', title: '三季度复盘', subtitle: '给管理层', meta: '10 月' },
    'silk',
  );
  const logo = { ...slideLogoElement(own, 'silk') };
  const dressed = { ...cover, elements: [...cover.elements, logo] };
  const moved = pageInStyle(dressed, 'ridge');
  const plain = layoutSlidePage(
    'p1',
    { layout: 'cover', title: '三季度复盘', subtitle: '给管理层', meta: '10 月' },
    'ridge',
  );
  assert.deepEqual(moved.elements, [...plain.elements, slideLogoElement(own, 'ridge')]);
  // There and back again is where it started.
  assert.deepEqual(pageInStyle(moved, 'silk'), dressed);

  const pictured = layoutSlidePage('p1', { layout: 'cover', title: 'A', image: own }, 'silk');
  const [picture] = pageInStyle(pictured, 'noir').elements;
  assert.ok(picture?.type === 'image' && picture.asset === own);
  const body = layoutSlidePage('p2', contents.find(({ layout }) => layout === 'points')!, 'silk');
  assert.equal(pageInStyle(body, 'noir'), body);
});

test('a unit stands small beside its number', () => {
  const page = layoutSlidePage('p1', { layout: 'figure', value: '2,760 万', title: 'x' }, 'silk');
  const figure = page.elements.find((element) => element.id === 'figure');
  assert.ok(figure?.type === 'text');
  assert.deepEqual(
    figure.marks?.map(({ start, end }) => [start, end]),
    [[5, 7]],
  );
  assert.ok(figure.marks![0]!.size! < figure.size / 2);
  for (const value of ['+6.2%', '3 / 4', '$3.20']) {
    const plain = layoutSlidePage('p1', { layout: 'figure', value, title: 'x' }, 'silk');
    assert.ok(!JSON.stringify(plain).includes('marks'), value);
  }
});

test('a deck in a style there is no longer still opens', () => {
  const old = JSON.stringify({ ...deck(), style: 'broadside' });
  assert.equal(parseSlideDeck(old)?.style, 'mist');
});

test('pie slices get a color each, however many there are', () => {
  for (const { id } of SLIDE_STYLES) {
    const colors = slidePieColors(slidePageStyle(id, { layout: 'chart' }), 9);
    assert.equal(new Set(colors).size, 9, id);
    for (const color of colors) assert.match(color, /^#[0-9A-F]{6}$/);
  }
});

const plain = (): SlideDeck => ({
  version: 1,
  title: 'A',
  style: 'noir',
  pages: [
    {
      id: 'p1',
      layout: 'points',
      elements: [
        { type: 'rect', id: 'card', x: 0, y: 0, w: 100, h: 100, fill: 'panel' },
        {
          ...{ type: 'text', id: 'a', x: 0, y: 0, w: 100, h: 40, text: 'a', size: 20 },
          ...{ bold: true, color: 'spark', align: 'center', font: 'body' },
        } as never,
        {
          type: 'chart',
          id: 'c',
          x: 0,
          y: 0,
          w: 1,
          h: 1,
          chart: 'bar',
          categories: ['x'],
          series: [{ name: 's', values: [1] }],
        },
      ],
    },
  ],
});
const at = (element: string) => ({ page: 'p1', element });
const ids = (deck: SlideDeck): string => deck.pages[0]!.elements.map((item) => item.id).join();

test('looks are set, taken away again, and refused where they mean nothing', () => {
  const border = { color: 'spark', width: 3 } as const;
  const dressed = applySlideChanges(plain(), [
    { op: 'format', ...at('a'), rotate: 30, border, typeface: 'kai', fill: 'panel', group: 'g1' },
    { op: 'format', ...at('card'), color: 'main', shape: 'star', opacity: 0.5 },
  ]);
  const [card, text] = dressed.pages[0]!.elements;
  assert.deepEqual({ ...card, x: 0 }, { ...card, x: 0, fill: 'main', shape: 'star', opacity: 0.5 });
  assert.ok(text!.type === 'text' && text.rotate === 30 && text.typeface === 'kai');
  const bare = applySlideChanges(dressed, [
    { op: 'format', ...at('a'), border: null, typeface: null, fill: null, group: null },
  ]);
  assert.deepEqual(
    ['border', 'typeface', 'fill', 'group'].filter((key) => key in bare.pages[0]!.elements[1]!),
    [],
  );
  for (const change of [{ rotate: 3 }, { size: 30 }, { fill: 'main' as const }])
    assert.throws(
      () => applySlideChanges(plain(), [{ op: 'format', ...at('c'), ...change }]),
      SlideChangeError,
    );
  // A shape cannot be left without a ground.
  assert.throws(() => applySlideChanges(plain(), [{ op: 'format', ...at('card'), fill: null }]));
});

test('copied looks take along only what the other kind has', () => {
  const [card, text] = plain().pages[0]!.elements;
  assert.deepEqual(copiedLooks(card!, text!), {
    ...{ fill: 'panel', shape: 'rect', opacity: 1, border: null },
  });
  const looks = copiedLooks(text!, card!);
  assert.deepEqual(looks, { shape: 'rect', opacity: 1, border: null });
  applySlideChanges(plain(), [{ op: 'format', ...at('card'), ...looks }]);
});

test('elements move one step or all the way in the pile', () => {
  const moved = (to: 'front' | 'forward' | 'backward' | 'back', element = 'a') =>
    ids(applySlideChanges(plain(), [{ op: 'order', ...at(element), to }]));
  assert.equal(moved('front'), 'card,c,a');
  assert.equal(moved('forward'), 'card,c,a');
  assert.equal(moved('backward'), 'a,card,c');
  assert.equal(moved('back', 'c'), 'c,card,a');
  assert.equal(moved('forward', 'c'), 'card,a,c');
});

test('comments stay with their page through a rewrite, and copies start without them', () => {
  const content = { layout: 'statement', title: 'B' } as const;
  const deck = applySlideChanges(plain(), [
    { op: 'comment', page: 'p1', x: 10, y: 20, text: 'shorter' },
    { op: 'comment', page: 'p1', element: 'a', x: 0, y: 0, text: 'why?' },
    { op: 'reply', page: 'p1', comment: 'c1', text: 'done', by: 'agent' },
    { op: 'remove_comment', page: 'p1', comment: 'c2' },
    { op: 'replace_page', page: 'p1', content },
    { op: 'duplicate_page', page: 'p1' },
  ]);
  assert.deepEqual(
    deck.pages.map((page) => page.comments?.map((comment) => comment.thread.length)),
    [[2], undefined],
  );
});

test('a planned deck counts down with pages added at its end, and can be finished early', () => {
  const content = { layout: 'statement', title: 'B' } as const;
  const [B, C, D] = ['B', 'C', 'D'].map((title) => ({ title }));
  const planned = { ...plain(), coming: [B!, C!, D!] };
  const between = applySlideChanges(planned, [{ op: 'add_page', after: 'p1', content }]);
  assert.deepEqual(between.coming, [B, C, D]);
  const next = applySlideChanges(between, [{ op: 'add_page', content }]);
  assert.deepEqual(next.coming, [C, D]);
  assert.equal(applySlideChanges(next, [{ op: 'finish' }]).coming, undefined);
});

test('no page is written while the user goes over the plan; their changes to it are what is made', () => {
  const content = { layout: 'statement', title: 'B' } as const;
  const asked = parseSlideDeck(
    JSON.stringify({ ...plain(), coming: ['B', { title: 'C', about: 'why' }], planning: true }),
  )!;
  assert.deepEqual(asked.coming, [{ title: 'B' }, { title: 'C', about: 'why' }]);
  assert.throws(() => applySlideChanges(asked, [{ op: 'add_page', content }]), /going over/);
  const coming = [{ title: 'C, first', about: 'why', layout: 'chart' }];
  const changed = applySlideChanges(asked, [{ op: 'plan', coming }]);
  assert.deepEqual([changed.planning, changed.coming], [true, coming]);
  const begun = applySlideChanges(changed, [{ op: 'start' }]);
  assert.equal(begun.planning, undefined);
  assert.equal(applySlideChanges(begun, [{ op: 'add_page', content }]).coming, undefined);
  assert.equal(applySlideChanges(asked, [{ op: 'finish' }]).planning, undefined);
});

test('words that look different stay so while the text around them changes', () => {
  const words = { text: '收入 27.6M\n目标', marks: [{ start: 3, end: 8, bold: true }] };
  assert.deepEqual(replaceWords(words, 0, 0, '总').marks, [{ start: 4, end: 9, bold: true }]);
  // What is typed at the end of a bold word is bold; what comes before it is not.
  assert.deepEqual(retypeWords(words, '收入 27.6M元\n目标').marks, [
    { start: 3, end: 9, bold: true },
  ]);
  assert.deepEqual(retypeWords(words, '').marks, []);
  const colored = markWords(words, 5, 11, { color: 'spark' });
  assert.deepEqual(
    colored.map(({ start, end }) => [start, end]),
    [
      [3, 5],
      [5, 8],
      [8, 11],
    ],
  );
  assert.deepEqual(
    wordLines({ ...words, marks: colored }).map((line) => line.map((run) => run.text)),
    [['收入 ', '27', '.6M'], ['目标']],
  );
  assert.deepEqual(markWords({ ...words, marks: colored }, 0, 11, { bold: null, color: null }), []);
});

test('a part of a text or a table is formatted alone; the whole overrides its parts', () => {
  const deck = applySlideChanges(plain(), [
    { op: 'text', ...at('a'), text: '收入 27.6M' },
    { op: 'format', ...at('a'), part: '27.6M', color: 'spark', bold: false },
  ]);
  const text = deck.pages[0]!.elements[1]!;
  assert.deepEqual('marks' in text && text.marks, [
    { start: 3, end: 8, color: 'spark', bold: false },
  ]);
  const whole = applySlideChanges(deck, [{ op: 'format', ...at('a'), color: 'main', bold: true }]);
  assert.ok(!('marks' in whole.pages[0]!.elements[1]!));
  assert.throws(
    () => applySlideChanges(deck, [{ op: 'format', ...at('a'), part: 'no such', bold: true }]),
    SlideChangeError,
  );

  const table = {
    ...plain(),
    pages: [
      {
        id: 'p1',
        layout: 'table',
        elements: [
          {
            type: 'table' as const,
            id: 't',
            x: 0,
            y: 0,
            w: 1,
            h: 1,
            size: 20,
            rows: [
              ['a', 'b'],
              ['c', 'd'],
            ],
          },
        ],
      },
    ],
  };
  const painted = applySlideChanges(table, [
    { op: 'format', ...at('t'), part: { rows: [1, 1], columns: [0, 1] }, fill: 'panel' },
    { op: 'format', ...at('t'), part: { rows: [0, 1], columns: [1, 1] }, bold: true },
    { op: 'format', ...at('t'), part: { rows: [1, 1], columns: [0, 0] }, fill: null },
  ]).pages[0]!.elements[0]!;
  assert.deepEqual('cells' in painted && painted.cells, [
    { row: 0, column: 1, bold: true },
    { row: 1, column: 1, fill: 'panel', bold: true },
  ]);
});

test('typing in a shape makes it a text with that shape as its ground', () => {
  const [card] = applySlideChanges(plain(), [
    { op: 'text', ...at('card'), text: '重点', fit: false },
  ]).pages[0]!.elements;
  assert.ok(card!.type === 'text' && card.fill === 'panel' && card.valign === 'middle');
});

test('what is seen of a text is its words, on the side they stand', () => {
  const [, text] = plain().pages[0]!.elements;
  const wide = { ...text!, x: 100, w: 1000, h: 200, text: '四个大字', size: 40 } as typeof text;
  const seen = seenBox({ ...wide, align: 'left' } as never);
  assert.ok(seen.x === 100 && seen.w > 160 && seen.w < 200 && seen.h < 60);
  assert.equal(seenBox({ ...wide, align: 'right' } as never).x, 1100 - seen.w);
});

const deckOf = (...pages: SlideContent[]): SlideDeck => ({
  ...{ version: 1, title: 'Deck', style: 'mist' },
  pages: pages.map((content, at) => layoutSlidePage(`p${at + 1}`, content, 'mist')),
});

test('a page can be left out of the show, and pasted as a page of its own', () => {
  const deck = deckOf({ layout: 'statement', title: 'One' }, { layout: 'statement', title: 'Two' });
  const skipped = applySlideChanges(deck, [{ op: 'skip', page: 'p1', skip: true }]);
  assert.equal(skipped.pages[0]!.skip, true);
  const back = applySlideChanges(skipped, [{ op: 'skip', page: 'p1', skip: false }]);
  assert.deepEqual(back.pages, deck.pages);
  const said = applySlideChanges(deck, [{ op: 'comment', page: 'p1', x: 5, y: 5, text: 'Why?' }]);
  const pasted = applySlideChanges(said, [{ op: 'paste_page', after: 'p2', copy: said.pages[0]! }]);
  assert.deepEqual(
    pasted.pages.map(({ id, comments }) => [id, comments?.length ?? 0]),
    [
      ['p1', 1],
      ['p2', 0],
      ['p3', 0],
    ],
  );
});

test('what is drawn around is known by name', () => {
  const page = deckOf({
    layout: 'chart',
    title: 'Sales grew',
    chart: 'bar',
    categories: ['Q1', 'Q2'],
    series: [{ name: 'Sales', values: [1, 2] }],
  }).pages[0]!;
  const title = page.elements.find(({ id }) => id === 'title')!;
  const chart = page.elements.find(({ id }) => id === 'chart')!;
  const loop = (x: number, y: number, w: number, h: number): SlideStroke => [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ];
  const names = (...strokes: SlideStroke[]): string[] =>
    markedElements(page, strokes).map(({ id }) => id);
  assert.deepEqual(names(loop(title.x - 10, title.y - 10, 700, title.h + 20)), ['title']);
  // A loop around one bar is about the chart it belongs to.
  const [x, y] = [chart.x + 100, chart.y + 100].map(Math.round) as [number, number];
  assert.deepEqual(names(loop(x, y, 40, 60)), ['chart']);
  assert.deepEqual(names(loop(0, 0, 1280, 720)).sort(), page.elements.map(({ id }) => id).sort());
  assert.deepEqual(strokesBox([loop(10, 20, 30, 40)]), { x: 10, y: 20, w: 30, h: 40 });
});

test('a page tells what is wrong with how it looks', () => {
  const base = deckOf({ layout: 'points', title: 'Plan', items: ['One', 'Two'] });
  const flaws = (...changes: SlideChange[]): string[] =>
    slidePageIssues(applySlideChanges(base, changes).pages[0]!).map(
      ({ element, flaw, over }) => `${element} ${flaw}${over ? ` ${over}` : ''}`,
    );
  const at = { page: 'p1', element: 'title' } as const;
  assert.deepEqual(flaws(), []);
  assert.deepEqual(flaws({ op: 'box', ...at, x: 1200 }), ['title outside']);
  assert.deepEqual(flaws({ op: 'format', ...at, size: 9 }), ['title small']);
  assert.deepEqual(flaws({ op: 'text', ...at, text: 'Plan '.repeat(90), fit: false }), [
    'title tight',
  ]);
  assert.deepEqual(
    flaws({ op: 'add_text', page: 'p1', text: 'Plan', x: 96, y: 66, w: 300, h: 50, size: 40 }),
    ['text-1 overlap title'],
  );
  const chart = { type: 'chart', id: 'new', chart: 'bar', categories: ['A'] } as const;
  const series = [{ name: 'S', values: [1] }];
  assert.deepEqual(
    flaws({
      ...{ op: 'add', page: 'p1' },
      element: { ...chart, series, x: 90, y: 60, w: 500, h: 300 },
    }).at(-1),
    'chart-1 overlap title',
  );
});
