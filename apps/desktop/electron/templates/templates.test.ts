import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import JSZip from 'jszip';
import {
  blockWords,
  docStyle,
  lookOf,
  parseBook,
  parseDoc,
  parseSlideDeck,
  slideStyle,
  templatePages,
  type Doc,
  type SheetBook,
  type SlideDeck,
  type SlideElement,
} from '@kodax-space/space-ipc-schema';
import { AssetStore } from '../assets/asset-store.js';
import { ArtifactStore } from '../artifact/store.js';
import { writeDocx } from '../docs/docs-docx.js';
import { makeDocToolHandlers } from '../docs/docs-tools.js';
import { withSessionRunContext } from '../kodax/session-run-context.js';
import { makeSheetToolHandlers } from '../sheets/sheets-tools.js';
import { writeXlsx } from '../sheets/sheets-xlsx.js';
import { makeSlideToolHandlers } from '../slides/slides-tools.js';
import { Drawing } from './drawing.js';
import { templateContent } from './template-content.js';
import { importTemplate } from './template-import.js';
import { TemplateStore } from './template-store.js';

const zipped = (files: Readonly<Record<string, string | Buffer>>): Promise<Buffer> => {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<Types/>');
  for (const [name, content] of Object.entries(files)) zip.file(name, content);
  return zip.generateAsync({ type: 'nodebuffer' });
};
const rels = (...all: readonly (readonly [string, string, string])[]): string =>
  `<Relationships>${all.map(([id, type, to]) => `<Relationship Id="${id}" Type="x/${type}" Target="${to}"/>`).join('')}</Relationships>`;
const picture = (): Buffer => {
  const drawing = new Drawing(40, 20);
  drawing.fill(
    [
      [
        [0, 0],
        [40, 0],
        [40, 20],
        [0, 20],
      ],
    ],
    { hex: '#112233', alpha: 1 },
  );
  return drawing.png();
};

const THEME = `<a:theme><a:themeElements><a:clrScheme><a:dk1><a:sysClr val="windowText" lastClr="111111"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="222222"/></a:dk2><a:lt2><a:srgbClr val="EEEEEE"/></a:lt2><a:accent1><a:srgbClr val="C00000"/></a:accent1><a:accent2><a:srgbClr val="0070C0"/></a:accent2></a:clrScheme><a:fontScheme><a:majorFont><a:latin typeface="Arial"/><a:ea typeface="思源宋体"/></a:majorFont><a:minorFont><a:latin typeface="Arial"/><a:ea typeface="微软雅黑"/></a:minorFont></a:fontScheme><a:fmtScheme/></a:themeElements></a:theme>`;
const at = (x: number, y: number, w: number, h: number, more = ''): string =>
  `<a:xfrm${more}><a:off x="${x * 12700}" y="${y * 12700}"/><a:ext cx="${w * 12700}" cy="${h * 12700}"/></a:xfrm>`;
const sheet = (name: string, tree: string, more = ''): string =>
  `<p:${name}><p:cSld>${more}<p:spTree><p:nvGrpSpPr/><p:grpSpPr/>${tree}</p:spTree></p:cSld></p:${name}>`;
const shape = (props: string, words = '', place = ''): string =>
  `<p:sp><p:nvSpPr><p:cNvPr id="1" name="x"/><p:cNvSpPr/><p:nvPr>${place}</p:nvPr></p:nvSpPr><p:spPr>${props}</p:spPr>${words && `<p:txBody><a:bodyPr/>${words}</p:txBody>`}</p:sp>`;
const says = (text: string, looks = ''): string =>
  `<a:p><a:r><a:rPr ${looks}/><a:t>${text}</a:t></a:r></a:p>`;
const solid = (color: string): string => `<a:solidFill><a:schemeClr val="${color}"/></a:solidFill>`;

/** A deck with a master, a layout and three slides, as another program would write them. */
const pptx = (): Promise<Buffer> => {
  const rect = '<a:prstGeom prst="rect"/>';
  const card = (x: number, text: string): string =>
    `<p:grpSp><p:nvGrpSpPr/><p:grpSpPr/>${shape(`${at(x, 200, 200, 120)}${rect}${solid('accent1')}`)}${shape(`${at(x + 10, 220, 180, 60)}${rect}`, says(text, 'sz="1600"'))}</p:grpSp>`;
  const slides = [
    sheet(
      'sld',
      shape('', says('年度汇报'), '<p:ph type="title"/>') +
        `<p:sp><p:nvSpPr><p:cNvPr id="3" name="y"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${at(600, 100, 300, 300)}<a:custGeom><a:pathLst><a:path w="10" h="10"><a:moveTo><a:pt x="0" y="0"/></a:moveTo><a:lnTo><a:pt x="10" y="5"/></a:lnTo><a:lnTo><a:pt x="0" y="10"/></a:lnTo><a:close/></a:path></a:pathLst></a:custGeom><a:blipFill><a:blip r:embed="rId2"/><a:stretch/></a:blipFill></p:spPr></p:sp>`,
    ),
    sheet(
      'sld',
      shape('', says('三件要事'), '<p:ph type="title"/>') +
        card(40, '第一件') +
        card(300, '第二件') +
        card(560, '第三件'),
      `<p:bg><p:bgPr>${solid('bg2')}</p:bgPr></p:bg>`,
    ),
    sheet(
      'sld',
      shape('', says('明细'), '<p:ph type="title"/>') +
        shape(
          at(700, 515, 200, 14),
          '<a:p><a:r><a:t>云杉生活 · 第 </a:t></a:r><a:fld type="slidenum"><a:t>3</a:t></a:fld><a:r><a:t> 页</a:t></a:r></a:p>',
        ) +
        `<p:graphicFrame><p:xfrm><a:off x="${40 * 12700}" y="${120 * 12700}"/><a:ext cx="${800 * 12700}" cy="${300 * 12700}"/></p:xfrm><a:graphic><a:graphicData><a:tbl><a:tblPr/><a:tblGrid><a:gridCol w="300"/><a:gridCol w="100"/></a:tblGrid>${[
          ['项目', '金额'],
          ['场地', '100'],
        ]
          .map(
            (row) =>
              `<a:tr h="10">${row.map((cell) => `<a:tc><a:txBody>${says(cell)}</a:txBody><a:tcPr/></a:tc>`).join('')}</a:tr>`,
          )
          .join('')}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`,
    ),
  ];
  return zipped({
    'ppt/presentation.xml': `<p:presentation><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${i}" r:id="rId${i + 1}"/>`).join('')}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': rels(
      ...slides.map((_, i) => [`rId${i + 1}`, 'slide', `slides/slide${i + 1}.xml`] as const),
    ),
    ...Object.fromEntries(
      slides.flatMap((slide, i) => [
        [`ppt/slides/slide${i + 1}.xml`, slide],
        [
          `ppt/slides/_rels/slide${i + 1}.xml.rels`,
          rels(
            ['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'],
            ['rId2', 'image', '../media/a.png'],
          ),
        ],
      ]),
    ),
    'ppt/media/a.png': picture(),
    'ppt/slideLayouts/slideLayout1.xml': sheet(
      'sldLayout',
      shape(at(40, 30, 700, 60), says('单击此处编辑标题'), '<p:ph type="title"/>'),
    ),
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels': rels([
      'rId1',
      'slideMaster',
      '../slideMasters/slideMaster1.xml',
    ]),
    'ppt/slideMasters/slideMaster1.xml': `<p:sldMaster><p:cSld><p:spTree><p:nvGrpSpPr/><p:grpSpPr/>${shape(`${at(0, 520, 960, 20)}${rect}${solid('accent2')}`)}${shape(at(40, 505, 200, 14), says('内部资料', 'sz="900"'))}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2"/><p:txStyles><p:titleStyle><a:lvl1pPr algn="ctr"><a:defRPr sz="4000" b="1">${solid('accent1')}</a:defRPr></a:lvl1pPr></p:titleStyle></p:txStyles></p:sldMaster>`,
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': rels(['rId1', 'theme', '../theme/theme1.xml']),
    'ppt/theme/theme1.xml': THEME,
  });
};

const p = (text: string, props = '', looks = ''): string =>
  `<w:p><w:pPr>${props}</w:pPr>${text && `<w:r><w:rPr>${looks}</w:rPr><w:t>${text}</w:t></w:r>`}</w:p>`;
/** A contract without any styles: headings are told by how they look. */
const docx = (): Promise<Buffer> => {
  const cell = (text: string, more = ''): string =>
    `<w:tc><w:tcPr>${more}</w:tcPr>${p(text)}</w:tc>`;
  const body = [
    p('采购合同', '<w:jc w:val="center"/>', '<w:b/><w:sz w:val="44"/>'),
    p('甲方：________'),
    p('第一条 标的', '', '<w:b/>'),
    p(
      '甲方向乙方采购下列货物，乙方应当按照约定的时间和地点交付，并对质量负责。',
      '<w:ind w:firstLineChars="200" w:firstLine="480"/><w:spacing w:line="360" w:lineRule="auto"/>',
    ),
    p('按时交付', '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>'),
    p('保证质量', '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>'),
    p('争议解决', '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr>', '<w:b/>'),
    `<w:tbl><w:tblGrid><w:gridCol w="3000"/><w:gridCol w="1000"/></w:tblGrid><w:tr>${cell('品名', '<w:shd w:fill="DDDDDD"/>')}${cell('数量', '<w:shd w:fill="DDDDDD"/>')}</w:tr><w:tr>${cell('桌子')}${cell('10')}</w:tr></w:tbl>`,
    `<w:p><w:r><w:drawing><wp:inline><wp:extent cx="2700000" cy="1000"/><a:graphic><a:blip r:embed="rId9"/></a:graphic></wp:inline></w:drawing></w:r></w:p>`,
  ].join('');
  const level = (format: string, text: string): string =>
    `<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${text}"/></w:lvl>`;
  return zipped({
    'word/document.xml': `<w:document><w:body>${body}<w:sectPr><w:headerReference w:type="default" r:id="rId8"/><w:pgSz w:w="11906"/><w:pgMar w:left="1800" w:right="1800"/></w:sectPr></w:body></w:document>`,
    'word/_rels/document.xml.rels': rels(
      ['rId1', 'styles', 'styles.xml'],
      ['rId2', 'numbering', 'numbering.xml'],
      ['rId8', 'header', 'header1.xml'],
      ['rId9', 'image', 'media/a.png'],
    ),
    'word/styles.xml':
      '<w:styles><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:eastAsia="宋体"/><w:sz w:val="24"/></w:rPr></w:rPrDefault></w:docDefaults></w:styles>',
    'word/numbering.xml': `<w:numbering><w:abstractNum w:abstractNumId="0">${level('decimal', '%1.')}</w:abstractNum><w:abstractNum w:abstractNumId="1">${level('chineseCounting', '第%1条')}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>`,
    'word/header1.xml': `<w:hdr>${p('云杉生活有限公司')}</w:hdr>`,
    'word/media/a.png': picture(),
  });
};

async function setUp(t: TestContext) {
  const dir = await mkdtemp(path.join(tmpdir(), 'templates-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const [assets, templates, store] = [
    new AssetStore(dir),
    new TemplateStore(dir),
    new ArtifactStore(dir),
  ];
  const deps = { store, assets, templates, notifyChanged: () => {} };
  const tools = {
    ...makeSlideToolHandlers(deps),
    ...makeDocToolHandlers(deps),
    ...makeSheetToolHandlers(deps),
  };
  const call = (name: string, input: Record<string, unknown>) =>
    withSessionRunContext({ sessionId: 's1', surface: 'partner', projectRoot: dir }, () =>
      tools[name]!(input),
    );
  const bring = async (file: string, bytes: Buffer) => {
    const read = await importTemplate(file, bytes, (name, image) => assets.keep(name, image));
    if (!read.ok) throw new Error(read.reason);
    const added = await templates.add({ kind: read.kind, name: read.name, file }, read.content);
    return { ...read, id: added!.id };
  };
  const made = async (said: string): Promise<string> => {
    const id = /\(id=([\w-]+), v/.exec(said)?.[1];
    assert.ok(id, said);
    return (await store.read(id))!.content!;
  };
  return { dir, assets, templates, store, call, bring, made };
}
const texts = (elements: readonly SlideElement[]): readonly string[] =>
  elements.flatMap((one) => (one.type === 'text' ? [one.text] : []));

test('a PPTX comes in with its pages, and what they take from the layout and the master', async (t) => {
  const { bring, assets } = await setUp(t);
  const read = await bring('公司模版.pptx', await pptx());
  const deck: SlideDeck = parseSlideDeck(read.content)!;
  assert.deepEqual(
    [read.kind, read.name, deck.pages.length, read.lost],
    ['slides', '公司模版', 3, []],
  );
  // The foot is drawn by Space, so that its number is right wherever the page goes.
  assert.equal(deck.brand, '云杉生活');
  assert.ok(!JSON.stringify(deck.pages).includes('云杉生活'));
  const [cover, cards, table] = deck.pages;
  const title = cover!.elements.find((one) => one.id === 'title')!;
  assert.equal(title.type, 'text');
  // Its place is said by the layout, its looks by the master, its color by the theme.
  assert.deepEqual(
    title.type === 'text' && [title.text, title.bold, title.align, title.color, title.size],
    ['年度汇报', true, 'center', '#C00000', 53.5],
  );
  assert.ok(title.x > 40 && title.x < 70 && title.y > 35);
  const bar = cover!.elements.find((one) => one.type === 'rect')!;
  assert.deepEqual(
    [bar.x, bar.w, bar.locked, bar.type === 'rect' && bar.fill],
    [0, 1280, true, '#0070C0'],
  );
  const cut = cover!.elements.find((one) => one.type === 'image')!;
  assert.deepEqual(cut.type === 'image' && cut.outline, [
    [0, 0],
    [1, 0.5],
    [0, 1],
  ]);
  assert.equal((await assets.get(cut.type === 'image' ? cut.asset : ''))?.kind, 'image');
  assert.deepEqual(await assets.list(), []);
  assert.equal(cards!.background, '#EEEEEE');
  const grid = table!.elements.find((one) => one.type === 'table')!;
  assert.deepEqual(grid.type === 'table' && [grid.rows, grid.widths], [
    [
      ['项目', '金额'],
      ['场地', '100'],
    ],
    [0.75, 0.25],
  ]);
  const style = slideStyle(deck.style);
  assert.deepEqual(
    [style.series[0], style.faces, style.font],
    ['#C00000', { heading: '思源宋体', body: '微软雅黑' }, 'serif'],
  );
});

test('the agent takes a page of the template and says what goes where', async (t) => {
  const { bring, call, made } = await setUp(t);
  const { id, content } = await bring('公司模版.pptx', await pptx());
  const template = parseSlideDeck(content)!;
  assert.match(
    templatePages(template)[1]!,
    /^t2 \(page 2\): title "三件要事" ≤\d+ \| e\d+ "第一件"/,
  );
  const [one, two, three] = template.pages[1]!.elements.filter(
    (it) => it.type === 'text' && it.group,
  );
  const said = await call('create_slides', {
    ...{ title: '周会', template: id },
    outline: [
      { title: '周会', layout: 't1' },
      { title: '两件事', layout: 't2' },
      { title: '数字', layout: 't3' },
    ],
    review: false,
    pages: [{ layout: 'own', from: 't1', title: '周会' }],
  });
  const deckId = /id=([\w-]+)/.exec(said)![1]!;
  const added = await call('update_slides', {
    ...{ artifactId: deckId, baseVersion: 1 },
    changes: [
      {
        op: 'add_page',
        content: {
          layout: 'own',
          from: 't2',
          title: '两件事',
          texts: { [one!.id]: '招人', [two!.id]: '搬家' },
        },
      },
    ],
  });
  const grid = template.pages[2]!.elements.find((it) => it.type === 'table')!;
  const last = await call('update_slides', {
    ...{ artifactId: deckId, baseVersion: 2 },
    changes: [
      {
        op: 'add_page',
        content: {
          layout: 'own',
          from: 't3',
          title: '数字',
          put: [
            {
              in: grid.id,
              chart: 'bar',
              categories: ['一', '二'],
              series: [{ name: '数', values: [1, 2] }],
            },
          ],
        },
      },
    ],
  });
  assert.match(added, /Slides updated/);
  const deck = parseSlideDeck(await made(last))!;
  assert.deepEqual([deck.style, deck.template, deck.pages.length], [template.style, id, 3]);
  const filled = deck.pages[1]!;
  assert.deepEqual(texts(filled.elements), ['内部资料', '两件事', '招人', '搬家']);
  // The third card has nothing to say, and goes with its ground.
  assert.ok(!filled.elements.some((it) => it.group === three!.group));
  assert.equal(filled.elements.filter((it) => it.type === 'rect').length, 3);
  const chart = deck.pages[2]!.elements.find((it) => it.id === grid.id)!;
  assert.deepEqual([chart.type, chart.x, chart.w], ['chart', grid.x, grid.w]);
  assert.match(
    await call('read_slides', { artifactId: deckId }),
    /Pages of the template \(layout "own"\):\nt1 /,
  );
  const wrong = await call('update_slides', {
    ...{ artifactId: deckId, baseVersion: 3 },
    changes: [
      { op: 'add_page', content: { layout: 'own', from: 't2', title: 'x', texts: { nope: 'y' } } },
    ],
  });
  assert.match(wrong, /"nope" is not on page "t2" of the template \(parts: .*title/);
});

test('a Word file comes in with its wording, and headings nobody marked are found', async (t) => {
  const { bring, call, made } = await setUp(t);
  const read = await bring('采购合同模版.docx', await docx());
  const doc: Doc = parseDoc(read.content)!;
  assert.deepEqual([read.kind, doc.title, doc.header], ['doc', '采购合同', '云杉生活有限公司']);
  const kinds = doc.blocks.map((block) =>
    block.type === 'heading' ? `h${block.level}` : block.type === 'item' ? block.list : block.type,
  );
  assert.deepEqual(kinds, ['h0', 'text', 'h2', 'text', 'number', 'number', 'h2', 'table', 'image']);
  const heading = doc.blocks[6]!;
  assert.equal('runs' in heading && heading.runs[0]!.text, '第一条 争议解决');
  const table = doc.blocks[7]!;
  assert.deepEqual(table.type === 'table' && [table.header, table.widths], [
    undefined,
    [0.75, 0.25],
  ]);
  const style = docStyle(doc.style);
  assert.deepEqual(
    [style.size, style.sizes[0], style.body, style.titleCentered, style.leading],
    [12, 22, 'serif', true, 1.8],
  );

  const said = await call('create_doc', { template: read.id, title: '办公家具采购合同' });
  assert.match(said, /copy of the user’s template[\s\S]*\[b2\] 甲方：________/);
  const copy = parseDoc(await made(said))!;
  assert.deepEqual(
    [copy.title, copy.style, copy.blocks.length],
    ['办公家具采购合同', doc.style, doc.blocks.length],
  );
  assert.match(
    await call('create_doc', { template: 'gone' }),
    /^Error: that template is not there any more/,
  );
});

test('clauses in Word keep their numbers, and what stands in controls is read', async (t) => {
  const { bring } = await setUp(t);
  const item = (text: string, id: number): string =>
    p(text, `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${id}"/></w:numPr>`);
  const list = (id: number, format: string, text: string): string =>
    `<w:abstractNum w:abstractNumId="${id}"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${text}"/></w:lvl></w:abstractNum>`;
  const control = (inside: string): string =>
    `<w:sdt><w:sdtPr><w:alias w:val="x"/></w:sdtPr><w:sdtContent>${inside}</w:sdtContent></w:sdt>`;
  const cell = (inside: string): string => `<w:tc><w:tcPr/>${inside}</w:tc>`;
  const body = [
    p('某某科技有限公司', '<w:jc w:val="center"/>', '<w:sz w:val="52"/>'),
    p('劳动合同', '<w:jc w:val="center"/>', '<w:sz w:val="36"/>'),
    item('租期一年。', 1) + p('期满可以续签。') + item('租金每月一万元。', 1),
    item('提供场地', 2) + item('支付费用', 2) + p('乙方：') + item('按时完工', 3),
    `<w:tbl><w:tr>${cell(p('姓名'))}${control(cell(p('张三')))}</w:tr>${control(`<w:tr>${cell(item('第一行', 4))}${cell(p('x'))}</w:tr>`)}</w:tbl>`,
    `<w:p><w:moveFrom><w:r><w:t>旧处</w:t></w:r></w:moveFrom><w:moveTo><w:r><w:t>移来的条款</w:t></w:r></w:moveTo><w:r><w:rPr><w:vanish/></w:rPr><w:t>底价</w:t></w:r></w:p>`,
  ].join('');
  const read = await bring(
    '合同.docx',
    await zipped({
      'word/document.xml': `<w:document><w:body>${body}</w:body></w:document>`,
      'word/_rels/document.xml.rels': rels(['rId2', 'numbering', 'numbering.xml']),
      'word/numbering.xml': `<w:numbering>${list(0, 'decimal', '%1.')}${list(1, 'chineseCounting', '（%1）')}${[
        [1, 0, ''],
        [2, 1, ''],
        [3, 1, '<w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride>'],
        [4, 0, '<w:lvlOverride w:ilvl="0"><w:startOverride w:val="7"/></w:lvlOverride>'],
      ]
        .map(
          ([id, from, more]) =>
            `<w:num w:numId="${id}"><w:abstractNumId w:val="${from}"/>${more}</w:num>`,
        )
        .join('')}</w:numbering>`,
    }),
  );
  const doc = parseDoc(read.content)!;
  assert.equal(doc.title, '劳动合同');
  assert.deepEqual(doc.blocks.map(blockWords), [
    ...['某某科技有限公司', '劳动合同', '1. 租期一年。', '期满可以续签。', '2. 租金每月一万元。'],
    ...['（一）提供场地', '（二）支付费用', '乙方：', '（一）按时完工'],
    ...['姓名\t张三\n7. 第一行\tx', '移来的条款'],
  ]);
  assert.deepEqual(read.lost, [{ what: 'hidden', count: 1 }]);
});

test('the joined cells of a form in Word come in, and go out again', async (t) => {
  const { bring } = await setUp(t);
  const cell = (text: string, props = ''): string =>
    `<w:tc><w:tcPr>${props}</w:tcPr>${p(text, '<w:jc w:val="center"/>')}</w:tc>`;
  const [start, on] = ['<w:vMerge w:val="restart"/>', '<w:vMerge/>'];
  // The lines of the rows miss each other by a hair, as they do where somebody drew them.
  const grid = [2000, 3000, 20, 2000].map((w) => `<w:gridCol w:w="${w}"/>`).join('');
  const rows = [
    cell('登记表', '<w:gridSpan w:val="4"/>'),
    cell('姓名') + cell('') + cell('照片', `<w:gridSpan w:val="2"/>${start}`),
    cell('电话') + cell('') + cell('', `<w:gridSpan w:val="2"/>${on}`),
    cell('备注') + cell('', '<w:gridSpan w:val="2"/>') + cell('无'),
  ];
  const file = await zipped({
    'word/document.xml': `<w:document><w:body>${p('登记表')}<w:tbl><w:tblGrid>${grid}</w:tblGrid>${rows.map((row) => `<w:tr>${row}</w:tr>`).join('')}</w:tbl></w:body></w:document>`,
  });
  const tableIn = async (bytes: Buffer) => {
    const read = await bring('登记表.docx', bytes);
    const doc = parseDoc(read.content)!;
    const table = doc.blocks.find((block) => block.type === 'table')!;
    return { doc, table, lost: read.lost };
  };
  const { doc, table, lost } = await tableIn(file);
  assert.deepEqual(lost, []);
  assert.ok(table.type === 'table');
  assert.equal(table.rows[0]!.length, 3);
  assert.deepEqual(table.joins, [
    { row: 0, column: 0, down: 1, across: 3 },
    { row: 1, column: 2, down: 2, across: 1 },
  ]);
  const again = await tableIn(await writeDocx(doc, async () => null));
  assert.ok(again.table.type === 'table');
  assert.deepEqual([blockWords(again.table), again.table.joins], [blockWords(table), table.joins]);
});

test('a workbook begins as a copy of a template, with its formulas and looks', async (t) => {
  const { bring, call, made, templates } = await setUp(t);
  const first = await call('create_sheet', {
    title: '报销',
    tables: [
      {
        name: '明细',
        columns: [{ name: '事项' }, { name: '金额', format: 'money0' }],
        rows: [
          ['打车', 30],
          ['餐费', 50],
        ],
        total: ['合计', '=SUM(B2:B3)'],
      },
    ],
  });
  const file = await writeXlsx(parseBook(await made(first))!);
  const read = await bring('报销模版.xltx', file);
  assert.equal(read.kind, 'sheet');
  const said = await call('create_sheet', { title: '十月报销', template: read.id });
  assert.match(said, /copy of the user’s template[\s\S]*=SUM\(B2:B3\)/);
  const book: SheetBook = parseBook(await made(said))!;
  const [tab] = book.tabs;
  assert.deepEqual(
    [book.title, tab!.name, tab!.cells[3]![1]!.f],
    ['十月报销', '明细', 'SUM(B2:B3)'],
  );
  assert.equal(lookOf(book, tab!.cells[1]![1]).format, '¥#,##0');
  assert.deepEqual(
    (await templates.list()).map(({ name, file: from }) => [name, from]),
    [['报销模版', '报销模版.xltx']],
  );
});

test('a damaged list of templates is made again from the files', async (t) => {
  const { bring, dir } = await setUp(t);
  const { id } = await bring('采购合同模版.docx', await docx());
  await writeFile(path.join(dir, 'templates', 'index.json'), '{"version":1,"templ');
  const store = new TemplateStore(dir);
  assert.deepEqual(
    (await store.list()).map((one) => [one.id, one.kind, one.name]),
    [[id, 'doc', '采购合同']],
  );
  assert.equal(await store.rename(id, '合同').then((one) => one?.name), '合同');
  assert.ok((await readdir(path.join(dir, 'templates'))).some((name) => /damaged/.test(name)));
});

test('templates are named anew and removed, and other files are refused in words', async (t) => {
  const { bring, templates, dir } = await setUp(t);
  const { id } = await bring('a.docx', await docx());
  assert.equal((await templates.rename(id, '合同'))?.name, '合同');
  // Another start of the program finds them again.
  assert.deepEqual(
    (await new TemplateStore(dir).list()).map((one) => one.name),
    ['合同'],
  );
  assert.deepEqual(
    [await templates.remove(id), await templates.remove(id), await templates.read(id)],
    [true, false, null],
  );
  const keep = async (): Promise<null> => null;
  const refused = async (name: string, bytes: Buffer) => {
    const read = await importTemplate(name, bytes, keep);
    return read.ok ? 'read' : read.reason;
  };
  assert.deepEqual(
    [
      await refused('a.ppt', Buffer.from('x')),
      await refused('a.pdf', Buffer.from('x')),
      await refused('a.pptx', Buffer.from('x')),
      await refused('a.docx', Buffer.alloc(0)),
    ],
    ['old', 'type', 'unreadable', 'size'],
  );
});

test('a work made here is kept without what belongs to its making', async (t) => {
  const { call, made } = await setUp(t);
  const said = await call('create_slides', {
    ...{ title: '方案', style: 'silk' },
    outline: [{ title: '方案' }, { title: '还没写' }],
    pages: [{ layout: 'cover', title: '方案' }],
  });
  const kept = templateContent('slides', await made(said))!;
  const deck = parseSlideDeck(kept.content)!;
  assert.deepEqual(
    [deck.style, deck.coming, deck.planning, deck.pages.length],
    ['silk', undefined, undefined, 1],
  );
  assert.equal(templateContent('markdown', 'x'), null);
});
