import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium, type Page } from 'playwright';

// Shared by the conversation history browser tests, split across files to stay under the
// per-file test timeout on slow CI runners.

const fixture = `
import React from 'react';import{createRoot}from'react-dom/client';
import{ConversationStreamV2}from'./ConversationStreamV2.tsx';
import{I18nProvider}from'../i18n/I18nProvider.tsx';import{useAppStore}from'../store/appStore.ts';
import{restoreNewestSessionHistory,loadOlderSessionHistory,activateSessionHistoryPaging,deactivateSessionHistoryPaging,openLocatedHistory,sessionHistoryPagingSnapshot}from'./sessionHistoryPaging.ts';
import{useToastStore}from'../store/toastStore.ts';
import{replaceProductSessionView,productTranscriptSnapshot}from'../store/productSessionView.ts';
window.paging=()=>sessionHistoryPagingSnapshot(useAppStore.getState().currentSessionId);
window.transcript=()=>productTranscriptSnapshot(useAppStore.getState().currentSessionId);
window.loaded=()=>window.transcript()?.items.map(item=>item.id)??[];
window.requests=[];window.hold=false;window.fail=false;window.release=()=>{};window.toasts=()=>useToastStore.getState().toasts;
window.kodaxSpace={platform:'win32',on:()=>()=>{},invoke:async(channel,input)=>{
if(channel==='session.resolveHistoryTurn'){window.selectedTurn=input.selector;return{ok:true,data:{status:'unavailable',reason:'no_turns'}}}
if(channel==='session.productSearch')return{ok:true,data:{hits:[{itemId:'unique-hit',role:'user',snippet:'Archived needle'}]}};
if(channel==='session.productItem')return{ok:true,data:{text:'Archived needle detail',total:22}};
if(channel!=='session.history')return{ok:false,error:{message:'Unexpected '+channel}};
if(input.around?.itemId==='unique-hit')return{ok:true,data:{sessionId:input.sessionId,requestId:input.requestId,items:[],
productItems:window.locatedKind==='same-page'?window.samePageItems:window.locatedKind==='far'
?[...window.extraItems.slice(0,1500),{id:'located-input',type:'user',text:'Located record'},...window.extraItems.slice(1500)]
:window.locatedKind==='mixed'
// Item ids are stable in one transcript, so each kind's rows have their own ids.
?[{id:'mixed-thinking',type:'thinking',text:'Located thinking detail'},
{id:'located-answer',type:'assistant',text:'Located answer'},
{id:'mixed-tool',type:'tool',text:'Located tool detail',tool:{name:'read',callId:'mixed-call',status:'success'}},
{id:'mixed-tool-second',type:'tool',text:'Second located tool detail',tool:{name:'read',callId:'second-call',status:'success'}}]
:[window.locatedKind==='tool'
?{id:'located-tool',type:'tool',text:'Located tool detail',tool:{name:'read',callId:'located-call',inputText:'{"path":"needle.txt"}',status:'success'}}
:window.locatedKind==='thinking'
?{id:'located-thinking',type:'thinking',text:'Located thinking detail'}
:{id:'located-input',type:'user',text:'Located record'},
...(window.locatedKind==='thinking'?[{id:'following-tool',type:'tool',text:'Following result',tool:{name:'read',callId:'following-call',status:'success'}}]:[])],
page:{outcome:'ready',newerCursor:'newest',locatedItemId:{'same-page':'NEWEST0',mixed:'located-answer',tool:'located-tool',thinking:'located-thinking'}[window.locatedKind]??'located-input'}}};
window.requests.push(input.cursor??input.around?.itemId??'newest');
if(window.holdNewest&&!input.cursor){window.newestHeld=true;await new Promise((resolve,reject)=>window.releaseNewest=()=>reject(new Error('Obsolete newest read failed')));}
if(window.hold&&input.cursor)await new Promise((resolve,reject)=>window.release=()=>window.fail?reject(new Error('Late obsolete read failed')):resolve());
if(window.dataChanged&&input.cursor)return{ok:true,data:{sessionId:input.sessionId,requestId:input.requestId,items:[],page:{outcome:'data_changed'}}};
const boundary=input.cursor??input.around?.itemId??'newest';
// A page name reads that page; an item id reads its page and the one above, as a Host window around it does.
const named=['newest','middle','oldest'].includes(boundary);
const index=/oldest/i.test(boundary)?2:/middle/i.test(boundary)?1:0;
const top=named||window.singlePage?index:Math.min(index+1,2);
const pageItems=page=>{const label=['NEWEST','MIDDLE','OLDEST'][page];
const tool={id:'tool-'+label,type:'tool',text:'concealed tool result',tool:{name:'read',callId:'call-'+label,status:'success'}};
// The saved conversation ends with the rows the live view shows.
return[...Array.from({length:12},(_,i)=>({id:label+i,type:'assistant',text:label+' '+i+'\\n\\n'+('Readable report paragraph.\\n\\n').repeat(8)})),tool,{id:'info-'+label,type:'info',text:'Informational report'},...(page===0?[...window.extraItems??[],...productTranscriptSnapshot(input.sessionId)?.view?.items??[]]:[]),...(window.pageExtra?.[label]??[])]};
const pages=Array.from({length:top-index+1},(_,i)=>pageItems(top-i)).flat();
return{ok:true,data:{sessionId:input.sessionId,requestId:input.requestId,items:[],productItems:(window.samePageItems=pages),
conversation:window.historyStatus?{status:window.historyStatus}:undefined,
page:{outcome:'ready',locatedItemId:named?['NEWEST','MIDDLE','OLDEST'][index]+'0':boundary,...(index>0?{newerCursor:['newest','middle'][index-1]}:{}),...(!window.singlePage&&top<2?{nextCursor:['middle','oldest'][top]}:{})}}};
}};
useAppStore.setState({currentSessionId:'s',currentProjectPath:'/project',sessions:[{sessionId:'s',title:'History',surface:'code',projectRoot:'/project'}]});
function App(){const id=useAppStore(state=>state.currentSessionId);return <ConversationStreamV2 key={id}/>}
createRoot(document.getElementById('root')).render(<I18nProvider><App/></I18nProvider>);
window.start=async()=>{await restoreNewestSessionHistory('s','code');await loadOlderSessionHistory('s');await loadOlderSessionHistory('s');};
window.locate=async(id)=>{await restoreNewestSessionHistory('s','code');await openLocatedHistory('s',{itemId:id},new AbortController().signal);};
window.middle=()=>window.locate('middle');
window.settle=(count=12)=>new Promise(resolve=>{let frames=0;const tick=()=>++frames<count?requestAnimationFrame(tick):resolve();requestAnimationFrame(tick)});
window.select=id=>{deactivateSessionHistoryPaging(useAppStore.getState().currentSessionId);useAppStore.setState({currentSessionId:id});activateSessionHistoryPaging(id)};
window.streaming=on=>useAppStore.setState({pendingSendBySession:on?{s:true}:{}});
window.send=(id='s')=>useAppStore.getState().setPendingSend(id,true);
window.detail=mode=>useAppStore.getState().setTranscriptView(mode);
window.fontSize=size=>useAppStore.getState().setTranscriptFontSize(size);
window.live=(count,tail,prefix='view-')=>replaceProductSessionView({sessionId:'s',runtimeId:'rt',epoch:'e1',revision:window.liveRevision=(window.liveRevision??1)+1,
items:Array.from({length:count},(_,i)=>({id:prefix+i,type:'assistant',text:i===count-1?tail:'Live '+i+'\\n\\n'+('Current paragraph.\\n\\n').repeat(i%5)}))});
const liveRows=()=>replaceProductSessionView({sessionId:'s',runtimeId:'rt',epoch:'e1',revision:1,
  items:Array.from({length:20},(_,i)=>({id:'view-'+i,type:'assistant',text:'Live '+i+'\\n\\n'+('Current paragraph.\\n\\n').repeat(6)}))});
// The live view first: the newest saved page then ends with its rows and joins it.
window.primeLive=async()=>{window.holdNewest=false;liveRows();await restoreNewestSessionHistory('s','code');};
// Saved history read before the live view arrived: the two meet across a gap.
window.primeGap=async()=>{await restoreNewestSessionHistory('s','code');liveRows();};
const turnTool=(id)=>({id,type:'tool',text:'',tool:{name:'read',callId:id,status:'success',inputText:'{"file_path":"a.ts"}'}});
window.primeTurn=async(withQuery)=>{
  replaceProductSessionView({sessionId:'s',runtimeId:'rt',epoch:'e1',revision:1,items:[
    ...(withQuery?[{id:'turn-q',type:'user',text:'Turn query'}]:[]),
    {id:'head-think',type:'thinking',text:'look around'},turnTool('h1'),turnTool('h2'),turnTool('h3'),
    {id:'next-q',type:'user',text:'Next query'},
    {id:'next-think',type:'thinking',text:'next step'},turnTool('n1'),turnTool('n2')]});
  await restoreNewestSessionHistory('s','code');
};
`;

export const browserAvailable = existsSync(chromium.executablePath());
const bundled = browserAvailable
  ? await build({
      stdin: {
        contents: fixture,
        resolveDir: fileURLToPath(new URL('.', import.meta.url)),
        loader: 'tsx',
      },
      bundle: true,
      write: false,
      format: 'iife',
      platform: 'browser',
      jsx: 'automatic',
      logLevel: 'silent',
      define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
      loader: { '.css': 'empty' },
      plugins: [
        {
          name: 'unused-worker',
          setup(builder) {
            builder.onResolve({ filter: /\?worker$/ }, (args) => ({
              path: args.path,
              namespace: 'unused-worker',
            }));
            builder.onLoad({ filter: /.*/, namespace: 'unused-worker' }, () => ({
              contents: 'export default class {}',
              loader: 'js',
            }));
          },
        },
      ],
    })
  : undefined;

export function historyTest(name: string, run: (t: TestContext) => Promise<void>): void {
  test(name, { skip: !browserAvailable }, run);
}

// Loaded is not mounted: a loaded row far from the reader is a spacer.
export const loadedIds = (page: Page): Promise<string[]> =>
  page.evaluate<string[]>('window.loaded()');
export const isLoaded = async (page: Page, id: string): Promise<boolean> =>
  (await loadedIds(page)).includes(id);
export async function waitLoaded(page: Page, id: string): Promise<void> {
  await page.waitForFunction(
    (target) => (window as unknown as { loaded(): string[] }).loaded().includes(target),
    id,
  );
}

/** The first message row crossing the viewport, and its distance below the viewport top. */
export const rowInView = (page: Page, id?: string): Promise<{ id: string; offset: number }> =>
  page.getByTestId('conversation-scroll-container').evaluate((scroller, target) => {
    const frame = scroller.getBoundingClientRect();
    const row = [...scroller.querySelectorAll<HTMLElement>('[data-msg-id]')].find((element) =>
      target === undefined
        ? element.getBoundingClientRect().bottom > frame.top + 1
        : element.dataset.msgId === target,
    );
    if (!row) throw new Error(`no row ${target ?? 'in view'}`);
    return { id: row.dataset.msgId!, offset: row.getBoundingClientRect().top - frame.top };
  }, id);

export async function openHistoryFixture(t: TestContext, showScrollbars = false) {
  const browser = await chromium.launch({
    headless: true,
    ...(showScrollbars ? { ignoreDefaultArgs: ['--hide-scrollbars'] } : {}),
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1100, height: 700 } });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('http://history.test/chart.svg', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#888"/></svg>',
    }),
  );
  // A styled scrollbar always takes layout width; newer macOS systems draw overlay scrollbars
  // that leave no track for the pointer gesture.
  const scrollerStyle =
    '[data-testid="conversation-scroll-container"]{height:600px;overflow:auto}' +
    '[data-testid="conversation-scroll-container"]::-webkit-scrollbar{width:12px}';
  await page.route('http://history.test/', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<style>${scrollerStyle}</style><div id="root"></div>`,
    }),
  );
  await page.goto('http://history.test/');
  await page.evaluate(() => localStorage.setItem('kodax-space.languageMode', 'en-US'));
  await page.addScriptTag({ content: bundled!.outputFiles[0].text });
  return { page, errors };
}

export type HistoryDirection = 'newer' | 'older';

export async function sendHistoryPointer(
  page: Page,
  type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
): Promise<void> {
  const scroller = page.getByTestId('conversation-scroll-container');
  assert.ok(
    await scroller.evaluate(
      (element) => element instanceof HTMLElement && element.offsetWidth > element.clientWidth,
    ),
    'Scrollbar fixture needs a visible track',
  );
  const rect = await scroller.boundingBox();
  assert.ok(rect);
  await scroller.dispatchEvent(type, {
    pointerId: 7,
    buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1,
    clientX: rect.x + rect.width - 1,
    clientY: rect.y + 100,
  });
}

export async function startUnread(page: Page, direction: HistoryDirection): Promise<void> {
  await page.evaluate(
    (id) => (window as unknown as { locate(id: string): Promise<void> }).locate(id),
    direction === 'older' ? 'newest' : 'oldest',
  );
  await page
    .getByText(direction === 'older' ? 'NEWEST 11' : 'OLDEST 11', { exact: true })
    .waitFor();
  await page.evaluate('window.settle(48)');
}
