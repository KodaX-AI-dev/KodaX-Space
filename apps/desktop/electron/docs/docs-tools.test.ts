import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import JSZip from 'jszip';
import { applyDocChanges, blockWords, parseDoc, type Doc } from '@kodax-space/space-ipc-schema';
import { ArtifactStore } from '../artifact/store.js';
import { AssetStore } from '../assets/asset-store.js';
import { TemplateStore } from '../templates/template-store.js';
import { withSessionRunContext } from '../kodax/session-run-context.js';
import {
  CREATE_DOC_TOOL,
  makeDocToolHandlers,
  READ_DOC_TOOL,
  UPDATE_DOC_TOOL,
} from './docs-tools.js';
import { writeDocx } from './docs-docx.js';

async function setup(t: test.TestContext) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'space-docs-'));
  const store = new ArtifactStore(path.join(dir, 'artifacts.json'), dir);
  t.after(async () => {
    store.invalidate();
    await rm(dir, { recursive: true, force: true });
  });
  const tools = makeDocToolHandlers({
    store,
    assets: new AssetStore(dir),
    templates: new TemplateStore(dir),
    notifyChanged: () => {},
  });
  const call = (name: string, input: Record<string, unknown>, sessionId = 's1') =>
    withSessionRunContext({ sessionId, surface: 'partner', projectRoot: dir }, () =>
      tools[name]!(input),
    );
  const stored = async (id: string): Promise<Doc> => parseDoc((await store.read(id))!.content!)!;
  return { store, call, stored };
}
const idOf = (said: string): string => /\(id=([\w-]+), v\d+\)/.exec(said)![1]!;

test('an outline goes to the user first, and is written section by section after that', async (t) => {
  const { call, stored } = await setup(t);
  const created = await call('create_doc', {
    markdown: '# 三季度经营汇报\n{small} 市场部 · 10 月',
    style: 'report',
    outline: [
      { heading: '收入超出目标', about: '2,760 万，比目标多 2.2%' },
      { heading: '风险', about: '线下门店下滑' },
    ],
  });
  const artifactId = idOf(created);
  assert.match(created, /End your turn/);
  const planned = await stored(artifactId);
  assert.equal(planned.planning, true);
  assert.equal(planned.title, '三季度经营汇报');
  assert.deepEqual(
    planned.blocks.map(({ id, type }) => `${id} ${type}`),
    ['b1 heading', 'b2 text', 'b3 heading', 'b4 pending', 'b5 heading', 'b6 pending'],
  );
  const update = (baseVersion: number, ...changes: unknown[]) =>
    call('update_doc', { artifactId, baseVersion, changes });
  const early = await update(1, { op: 'write', block: 'b4', markdown: '太早' });
  assert.match(early, /still going over the outline/);
  assert.match(await update(1, { op: 'start' }), /Next: b4, under "收入超出目标"/);
  const first = await update(2, {
    op: 'write',
    block: 'b4',
    markdown: '收入 **2,760** 万。\n- 电商',
  });
  assert.match(first, /1 sections still to be written\. Next: b6, under "风险"/);
  // Filling an empty place is no danger to what the user did meanwhile.
  assert.match(await update(2, { op: 'write', block: 'b6', markdown: '两处。' }), /updated/);
  const read = await call('read_doc', { artifactId });
  assert.match(read, /^"三季度经营汇报" version=4 style=report\n\[b1\] # 三季度经营汇报/);
  assert.match(
    read,
    /\[b4\] 收入 \*\*2,760\*\* 万。\n\[b7\] - 电商\n\[b5\] ## 风险\n\[b6\] 两处。$/,
  );
  assert.match(
    await call('read_doc', { artifactId, section: 'b5' }),
    /report\n\[b5\] ## 风险\n\[b6\]/,
  );
});

test('a heading the user adds to the outline gets a place to be written in', async (t) => {
  const { call, stored } = await setup(t);
  const said = await call('create_doc', {
    markdown: '# 方案',
    outline: [{ heading: '目标', about: '做什么' }],
  });
  const doc = await stored(idOf(said));
  const mine = applyDocChanges(doc, [
    {
      op: 'put',
      block: { type: 'heading', id: 'bx1', level: 1, runs: [{ text: '预算' }] },
      after: 'b3',
    },
    { op: 'start' },
  ]);
  assert.deepEqual(
    mine.blocks.slice(-2).map(({ type }) => type),
    ['heading', 'pending'],
  );
});

test('a stale version, another session and words that are not there change nothing', async (t) => {
  const { call } = await setup(t);
  const artifactId = idOf(await call('create_doc', { markdown: '# 通知\n放假三天。' }));
  const change = (find: string, baseVersion = 1, session = 's1') =>
    call(
      'update_doc',
      {
        ...{ artifactId, baseVersion },
        changes: [{ op: 'text', block: 'b2', find, replace: '五天' }],
      },
      session,
    );
  assert.match(
    await change('两天'),
    /"两天" is not in b2, which says: "放假三天。"\. Nothing changed/,
  );
  assert.match(await change('三天', 1, 's2'), /no document with this artifactId/);
  assert.match(await change('三天'), /v2/);
  assert.match(await change('五天', 1), /at version 2, not 1/);
  assert.match(await call('create_doc', { markdown: '没有标题' }), /has to start with "# "/);
  assert.match(
    await call('create_doc', { markdown: '# A\n![x](made-up)' }),
    /no picture "made-up" in Assets/,
  );
});

test('the user goes on writing elsewhere, and only the same paragraph is in the way', async (t) => {
  const { store, call, stored } = await setup(t);
  const artifactId = idOf(await call('create_doc', { markdown: '# T\n门店下滑\n电商增长' }));
  const mine = applyDocChanges(await stored(artifactId), [
    { op: 'text', block: 'b2', find: '门店', replace: '线下门店' },
  ]);
  await store.upsert({
    ...{ id: artifactId, sessionId: 's1', surface: 'partner', kind: 'doc', title: 'T' },
    ...{ content: JSON.stringify(mine), baseVersion: 1 },
  });
  const update = (block: string, find: string) =>
    call('update_doc', {
      ...{ artifactId, baseVersion: 1 },
      changes: [{ op: 'text', block, find, replace: 'X' }],
    });
  assert.match(await update('b2', '门店'), /read_doc/);
  const elsewhere = await update('b3', '电商');
  assert.match(elsewhere, /updated/);
  assert.match(elsewhere, /changed other parts meanwhile/);
  assert.deepEqual((await stored(artifactId)).blocks.map(blockWords), [
    ...['T', '线下门店下滑', 'X增长'],
  ]);
});

test('a comment is read with its words, and only the agent answers as the agent', async (t) => {
  const { call, stored } = await setup(t);
  const artifactId = idOf(await call('create_doc', { markdown: '# A\n一句话' }));
  const change = (baseVersion: number, ...changes: unknown[]) =>
    call('update_doc', { artifactId, baseVersion, changes });
  await change(1, { op: 'comment', block: 'b2', quote: '一句', text: '太短' });
  const read = await call('read_doc', { artifactId });
  assert.match(read, /comment c1 on the words "一句" \[unanswered\] user: "太短"/);
  await change(2, { op: 'reply', comment: 'c1', by: 'user', text: '写长了' });
  assert.equal((await stored(artifactId)).comments![0]!.thread[1]!.by, 'agent');
});

test('the descriptions stay within what providers take', () => {
  for (const { name, description } of [CREATE_DOC_TOOL, READ_DOC_TOOL, UPDATE_DOC_TOOL])
    assert.ok(description.length <= 4096, `${name}: ${description.length}`);
});

test('the Word file has real headings, lists, tables, charts and links', async (t) => {
  const { call, stored } = await setup(t);
  const id = idOf(
    await call('create_doc', {
      style: 'official',
      header: '山屿咖啡 & 伙伴',
      markdown: `# 关于调整门店营业时间的通知
[[toc]]
## 一、时间
自 1 月 1 日起，**全部门店**执行。见 [附件](https://example.com/a?b=1&c=2)，[不行](javascript:alert)。
1. 工作日
   1. 早班
   2. 晚班
2. 周末
- 例外
1. 重新开始
- [x] 已通知
| 门店 | 时间 |
| --- | :---: |
| 华东 | 8:00 |

\`\`\`chart
{"chart":"bar","categories":["A","B"],"series":[{"name":"S","values":[1.5,2]}],"mark":"B","caption":"客流"}
\`\`\`
> [!WARNING] 注意
{right} 2027 年 1 月
节假日^[以国务院 <通知> 为准]不变，**周末**^[含调休]照常。
\`\`\`
a  b
  c
\`\`\``,
    }),
  );
  const doc = await stored(id);
  const zip = await JSZip.loadAsync(await writeDocx(doc, async () => null));
  const part = (name: string): Promise<string> => zip.file(name)!.async('string');
  const body = await part('word/document.xml');
  assert.match(body, /<w:pStyle w:val="Title"\/>/);
  assert.match(body, /<w:pStyle w:val="Heading1"\/>.*?<w:bookmarkStart [^>]*w:name="_b3"/);
  assert.match(body, /TOC \\o "1-3"[\s\S]*?w:anchor="_b3"/);
  assert.match(body, /<w:tblHeader\/>/);
  assert.match(body, /<w:ind w:firstLineChars="200"\/>/);
  assert.match(body, /<w:jc w:val="right"\/>/);
  // Only addresses that open a page are links.
  const links = await part('word/_rels/document.xml.rels');
  assert.match(links, /Target="https:\/\/example\.com\/a\?b=1&amp;c=2" TargetMode="External"/);
  assert.doesNotMatch(links, /javascript/);
  assert.match(await part('word/header1.xml'), /山屿咖啡 &amp; 伙伴/);
  // "1." starts again after the bullet, so it belongs to another of Word's lists.
  const lists = [...body.matchAll(/<w:ilvl w:val="(\d)"\/><w:numId w:val="(\d+)"\/>/g)].map(
    ([, level, list]) => `${level}/${list}`,
  );
  assert.deepEqual(lists, ['0/10', '1/10', '1/10', '0/10', '0/1', '0/11', '0/2']);
  assert.match(
    body,
    />日<\/w:t><\/w:r><w:r><w:rPr><w:rStyle w:val="FootnoteReference"\/><\/w:rPr><w:footnoteReference w:id="1"\/>/,
  );
  assert.match(body, /<w:footnoteReference w:id="2"\/>/);
  const feet = await part('word/footnotes.xml');
  assert.match(
    feet,
    /<w:footnote w:id="1">.*?> 以国务院 &lt;通知&gt; 为准<.*?<w:footnote w:id="2">/,
  );
  assert.match(links, /Target="footnotes\.xml"/);
  assert.match(await part('[Content_Types].xml'), /\/word\/footnotes\.xml/);
  assert.match(
    body,
    /w:val="Code"\/><\/w:pPr><w:r><w:t xml:space="preserve">a {2}b<\/w:t><w:br\/><w:t xml:space="preserve"> {2}c</,
  );
  const chart = await part('word/charts/chart1.xml');
  assert.match(chart, /<c:barChart>/);
  // "2.0" over one bar and "1.5" over the other; an optional decimal would leave "2.".
  const formats = [...chart.matchAll(/<c:numFmt formatCode="([^"]+)" sourceLinked="0"\/>/g)];
  assert.ok(formats.some(([, code]) => code === '#,##0.0'));
  assert.ok(formats.every(([, code]) => !code!.includes('.##')));
  assert.ok(zip.file('word/embeddings/chart1.xlsx'));
  for (const name of Object.keys(zip.files).filter((file) => /\.(xml|rels)$/.test(file)))
    assert.doesNotMatch(await part(name), /undefined|NaN/, name);
});
