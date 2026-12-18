import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const fixture = `
import React from 'react';import{createRoot}from'react-dom/client';
import{LeftSidebar}from'./LeftSidebar.tsx';import{I18nProvider}from'../i18n/I18nProvider.tsx';
import{useAppStore}from'../store/appStore.ts';
const meta=(sessionId,projectRoot)=>({sessionId,title:sessionId,surface:'code',projectRoot,createdAt:1,lastActivityAt:1});
const sessions=[meta('current','/cur'),meta('done','/other'),meta('failed','/other'),meta('quiet','/other'),meta('pinnedDone','/other')];
const projects=[{path:'/cur',name:'Current',addedAt:1,lastUsedAt:2},{path:'/other',name:'Other',addedAt:1,lastUsedAt:1}];
window.kodaxSpace={platform:'win32',rendererReady:()=>{},on:()=>()=>{},invoke:async(channel)=>{
if(channel==='settings.get')return{ok:true,data:{languageMode:'en-US',effectiveLocale:'en-US'}};
if(channel==='project.list')return{ok:true,data:{projects}};
if(channel==='session.list')return{ok:true,data:{sessions}};
if(channel==='session.listRunning')return{ok:true,data:{peers:[]}};
return{ok:false,error:{message:'Unused fixture channel: '+channel}};
}};
useAppStore.setState({projects,expandedProjects:{},sessions,currentSessionId:'current',currentProjectPath:'/cur',
sessionFlags:{done:{unread:true},pinnedDone:{pinnedAt:1,unread:true}},
runtimeConnection:{state:'ready',runtimeId:'rt',changedAt:0,stale:false,capabilities:[]},
liveProjectionBySession:{failed:{sessionId:'failed',projectionRevision:1,cursor:{runtimeId:'rt',seq:1},transcriptRevision:'t',
lastTerminalRun:{runId:'run',sessionId:'failed',phase:'failed',startedAt:1},queuedRuns:[],activeTools:[],todos:[],queuedInputs:[],interactions:[]}}});
window.store=useAppStore;
createRoot(document.getElementById('root')).render(<I18nProvider><div style={{width:280,height:600,display:'flex',flexDirection:'column'}}><LeftSidebar onOpenSettings={()=>{}}/></div></I18nProvider>);
`;

// Sessions the sidebar does not list right now: the other surface, an archived project group, and
// a Session archived inside an open project.
const hiddenFixture = `
import React from 'react';import{createRoot}from'react-dom/client';
import{LeftSidebar}from'./LeftSidebar.tsx';import{I18nProvider}from'../i18n/I18nProvider.tsx';
import{useAppStore}from'../store/appStore.ts';
const meta=(sessionId,projectRoot,surface='code')=>({sessionId,title:sessionId,surface,projectRoot,createdAt:1,lastActivityAt:1});
const sessions=[meta('current','/cur'),meta('shelved','/cur'),meta('old','/arch'),meta('partnerDone','/cur','partner')];
const projects=[{path:'/cur',name:'Current',addedAt:1,lastUsedAt:2},{path:'/arch',name:'Old',addedAt:1,lastUsedAt:1,archived:true}];
window.kodaxSpace={platform:'win32',rendererReady:()=>{},on:()=>()=>{},invoke:async(channel,input)=>{
if(channel==='settings.get')return{ok:true,data:{languageMode:'en-US',effectiveLocale:'en-US'}};
if(channel==='project.list')return{ok:true,data:{projects}};
if(channel==='session.list')return{ok:true,data:{sessions:sessions.filter((s)=>s.projectRoot===input.projectRoot&&s.surface===input.surface)}};
if(channel==='session.listRunning')return{ok:true,data:{peers:[]}};
return{ok:false,error:{message:'Unused fixture channel: '+channel}};
}};
useAppStore.setState({projects,expandedProjects:{},sessions,currentSessionId:'current',currentProjectPath:'/cur',
sessionFlags:{shelved:{archivedAt:1,unread:true},old:{unread:true},partnerDone:{unread:true}}});
createRoot(document.getElementById('root')).render(<I18nProvider><div style={{width:280,height:600,display:'flex',flexDirection:'column'}}><LeftSidebar onOpenSettings={()=>{}}/></div></I18nProvider>);
`;

// An open project with more Sessions than its first page of five; listed newest first and every
// id starting with "failed" carries an error.
const overflowFixture = (ids: readonly string[]): string => `
import React from 'react';import{createRoot}from'react-dom/client';
import{LeftSidebar}from'./LeftSidebar.tsx';import{I18nProvider}from'../i18n/I18nProvider.tsx';
import{useAppStore}from'../store/appStore.ts';
const ids=${JSON.stringify(ids)};
const sessions=ids.map((sessionId,i)=>({sessionId,title:sessionId,surface:'code',projectRoot:'/cur',createdAt:1,lastActivityAt:100-i}));
const projects=[{path:'/cur',name:'Current',addedAt:1,lastUsedAt:2}];
window.kodaxSpace={platform:'win32',rendererReady:()=>{},on:()=>()=>{},invoke:async(channel)=>{
if(channel==='settings.get')return{ok:true,data:{languageMode:'en-US',effectiveLocale:'en-US'}};
if(channel==='project.list')return{ok:true,data:{projects}};
if(channel==='session.list')return{ok:true,data:{sessions}};
if(channel==='session.listRunning')return{ok:true,data:{peers:[]}};
return{ok:false,error:{message:'Unused fixture channel: '+channel}};
}};
useAppStore.setState({projects,expandedProjects:{},sessions,currentSessionId:null,currentProjectPath:'/cur',
sessionFlags:{},
runtimeConnection:{state:'ready',runtimeId:'rt',changedAt:0,stale:false,capabilities:[]},
liveProjectionBySession:Object.fromEntries(ids.filter((id)=>id.startsWith('failed')).map((id)=>[id,{sessionId:id,projectionRevision:1,cursor:{runtimeId:'rt',seq:1},transcriptRevision:'t',lastTerminalRun:{runId:'run-'+id,sessionId:id,phase:'failed',startedAt:1},queuedRuns:[],activeTools:[],todos:[],queuedInputs:[],interactions:[]}]))});
createRoot(document.getElementById('root')).render(<I18nProvider><div style={{width:280,height:600,display:'flex',flexDirection:'column'}}><LeftSidebar onOpenSettings={()=>{}}/></div></I18nProvider>);
`;

function bundleFixture(contents = fixture) {
  return build({
    stdin: {
      contents,
      resolveDir: fileURLToPath(new URL('.', import.meta.url)),
      loader: 'tsx',
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    jsx: 'automatic',
    logLevel: 'silent',
    define: {
      'process.env.NODE_ENV': '"production"',
      'import.meta.env': '{}',
      'import.meta.glob': '__testAssetGlob',
    },
    banner: { js: 'const __testAssetGlob=()=>({});' },
    loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' },
    plugins: [
      {
        name: 'vite-assets',
        setup(builder) {
          builder.onResolve({ filter: /\?(?:url|inline|worker)$/ }, (args) => ({
            path: args.path,
            namespace: 'asset',
          }));
          builder.onLoad({ filter: /.*/, namespace: 'asset' }, (args) => ({
            contents: args.path.endsWith('?worker')
              ? 'export default class {}'
              : 'export default ""',
            loader: 'js',
          }));
        },
      },
    ],
  });
}

test(
  'collapsed project summarises Sessions that need the user and clears as they are read',
  { skip: !existsSync(chromium.executablePath()) },
  async (t) => {
    const bundle = await bundleFixture();
    const browser = await chromium.launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 800, height: 700 } });
    page.setDefaultTimeout(2500);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('https://sidebar.test/', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }),
    );
    await page.goto('https://sidebar.test/');
    await page.evaluate(() => localStorage.setItem('kodax-space.languageMode', 'en-US'));
    await page.addScriptTag({ content: bundle.outputFiles[0]!.text });

    // The pinned Session lives in the Pinned area, so the project does not count it.
    const summary = page.getByRole('img', { name: '1 failed · 1 finished, unread' });
    await summary.waitFor();
    assert.equal((await summary.textContent())?.trim(), '2');

    // Opening the finished Session clears its unread flag; the summary counts down.
    await page.evaluate(() => {
      const w = window as unknown as {
        store: { setState: (patch: Record<string, unknown>) => void };
      };
      w.store.setState({ sessionFlags: {} });
    });
    const remaining = page.getByRole('img', { name: '1 failed', exact: true });
    await remaining.waitFor();
    assert.equal((await remaining.textContent())?.trim(), '1');

    // Expanded projects show the rows themselves, so the summary steps aside.
    await page.getByRole('button', { name: 'Other', exact: true }).click();
    await page
      .getByRole('button', { name: /^failed/ })
      .first()
      .waitFor();
    assert.equal(await remaining.count(), 0);
    assert.deepEqual(errors, []);
  },
);

test(
  'Sessions that need the user stay visible from the other surface and archived places',
  { skip: !existsSync(chromium.executablePath()) },
  async (t) => {
    const bundle = await bundleFixture(hiddenFixture);
    const browser = await chromium.launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 800, height: 700 } });
    page.setDefaultTimeout(2500);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('https://sidebar.test/', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }),
    );
    await page.goto('https://sidebar.test/');
    await page.evaluate(() => localStorage.setItem('kodax-space.languageMode', 'en-US'));
    await page.addScriptTag({ content: bundle.outputFiles[0]!.text });

    const unread = { name: '1 finished, unread', exact: true } as const;
    // The Partner tab carries the Partner Session the Coder list cannot show.
    const partnerTab = page.getByRole('button', { name: /Partner/ });
    await partnerTab.getByRole('img', unread).waitFor();
    assert.equal(await page.getByRole('button', { name: /Coder/ }).getByRole('img').count(), 0);

    // The footer Archived entry carries both the archived project's unread Session and the
    // archived task of an open project; neither the project nor the task stays in the list.
    const archivedEntry = page.getByTestId('archived-entry');
    assert.equal(await archivedEntry.getAttribute('aria-label'), 'Archived (2)');
    await archivedEntry.getByRole('img', { name: '2 finished, unread', exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: /^shelved/ }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Old', exact: true }).count(), 0);
    let opened = 0;
    await page.exposeFunction('onArchivedOpen', () => (opened += 1));
    await page.evaluate(() =>
      window.addEventListener('kodax-space.open-archived-settings', () =>
        (window as unknown as { onArchivedOpen: () => void }).onArchivedOpen(),
      ),
    );
    await archivedEntry.click();
    await page.waitForFunction(() => true);
    assert.equal(opened, 1);
    assert.deepEqual(errors, []);
  },
);

test(
  'an open project keeps a Session that needs the user inside its first page of rows',
  { skip: !existsSync(chromium.executablePath()) },
  async (t) => {
    const bundle = await bundleFixture(
      overflowFixture(['s0', 's1', 's2', 's3', 's4', 's5', 'failed']),
    );
    const browser = await chromium.launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 800, height: 700 } });
    page.setDefaultTimeout(2500);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('https://sidebar.test/', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }),
    );
    await page.goto('https://sidebar.test/');
    await page.evaluate(() => localStorage.setItem('kodax-space.languageMode', 'en-US'));
    await page.addScriptTag({ content: bundle.outputFiles[0]!.text });

    // The oldest Session failed: it takes a first-page slot from the newest quiet one.
    await page.locator('button[title^="failed - "]').waitFor();
    for (const id of ['s0', 's1', 's2', 's3']) {
      assert.equal(await page.locator(`button[title^="${id} - "]`).count(), 1);
    }
    for (const id of ['s4', 's5']) {
      assert.equal(await page.locator(`button[title^="${id} - "]`).count(), 0);
    }
    assert.deepEqual(errors, []);
  },
);

test(
  'when Sessions that need the user outnumber the first page, Show more carries the hidden ones',
  { skip: !existsSync(chromium.executablePath()) },
  async (t) => {
    const ids = ['s0', 'failed1', 'failed2', 'failed3', 'failed4', 'failed5', 'failed6'];
    const bundle = await bundleFixture(overflowFixture(ids));
    const browser = await chromium.launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 800, height: 700 } });
    page.setDefaultTimeout(2500);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('https://sidebar.test/', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }),
    );
    await page.goto('https://sidebar.test/');
    await page.evaluate(() => localStorage.setItem('kodax-space.languageMode', 'en-US'));
    await page.addScriptTag({ content: bundle.outputFiles[0]!.text });

    // Five of the six failed Sessions fill the first page; the sixth waits behind Show more.
    const hidden = page.getByRole('img', { name: '1 failed', exact: true });
    await hidden.waitFor();
    assert.match((await hidden.locator('xpath=..').textContent()) ?? '', /Show more/);
    assert.equal((await hidden.textContent())?.trim(), '1');

    // Once every Session is on screen the rows carry their own marks.
    await page.getByRole('button', { name: 'Show more', exact: true }).click();
    await page.locator('button[title^="failed6 - "]').waitFor();
    assert.equal(await hidden.count(), 0);
    assert.deepEqual(errors, []);
  },
);

test(
  'sidebar attention bar jumps to hidden attention Sessions and clears unread/error notices in one click',
  { skip: !existsSync(chromium.executablePath()) },
  async (t) => {
    const bundle = await bundleFixture();
    const browser = await chromium.launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 800, height: 700 } });
    page.setDefaultTimeout(2500);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('https://sidebar.test/', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }),
    );
    await page.goto('https://sidebar.test/');
    await page.evaluate(() => localStorage.setItem('kodax-space.languageMode', 'en-US'));
    await page.addScriptTag({ content: bundle.outputFiles[0]!.text });

    // 3 Sessions need attention: failed, done, pinnedDone.
    const bar = page.getByTestId('sidebar-attention-bar');
    const jump = page.getByTestId('sidebar-attention-jump');
    await bar.waitFor();
    assert.equal((await jump.textContent())?.trim(), '3 need attention');

    // Expanding lists every item behind the badge count; clicking one opens and acknowledges it.
    await jump.click();
    await page.getByTestId('sidebar-attention-list').waitFor();
    await page.locator('[data-testid="sidebar-attention-item"][data-session-id="failed"]').click();
    const openedId = await page.evaluate(() => {
      const w = window as unknown as {
        store: { getState: () => { currentSessionId: string | null } };
      };
      return w.store.getState().currentSessionId;
    });
    assert.equal(openedId, 'failed');
    assert.equal((await jump.textContent())?.trim(), '2 need attention');

    // Clear acknowledges the remaining unread items so the bar disappears cleanly.
    await page.getByTestId('sidebar-attention-clear').click();
    assert.equal(await bar.count(), 0);

    // With a single attention Session, clicking the bar jumps straight into it without expanding.
    await page.evaluate(() => {
      const w = window as unknown as {
        store: { setState: (patch: Record<string, unknown>) => void };
      };
      w.store.setState({ sessionFlags: { done: { unread: true } } });
    });
    await bar.waitFor();
    assert.equal((await jump.textContent())?.trim(), '1 needs attention');
    await jump.click();
    const jumpedId = await page.evaluate(() => {
      const w = window as unknown as {
        store: { getState: () => { currentSessionId: string | null } };
      };
      return w.store.getState().currentSessionId;
    });
    assert.equal(jumpedId, 'done');
    assert.equal(await bar.count(), 0);
    assert.deepEqual(errors, []);
  },
);
