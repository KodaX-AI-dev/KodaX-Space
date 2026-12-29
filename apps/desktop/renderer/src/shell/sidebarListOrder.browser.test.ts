import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium, type Page } from 'playwright';

// The project list is one manual order owned by main (projects.json); the sidebar shows it as
// returned, never re-sorting by added time or recent use. Archived tasks and projects leave the
// sidebar for the Settings "Archived" page (F152), reached from the footer entry.
const fixture = `
import React from 'react';import{createRoot}from'react-dom/client';
import{SessionSearchController}from'./SessionSearch.tsx';import{LeftSidebar}from'./LeftSidebar.tsx';import{I18nProvider}from'../i18n/I18nProvider.tsx';
import{useAppStore}from'../store/appStore.ts';import{useConfirmStore}from'../store/confirmStore.ts';
import{useToastStore}from'../store/toastStore.ts';import{ArchivedSettings}from'../features/settings/ArchivedSettings.tsx';
const projects=[
{path:'/p/charlie',name:'charlie',addedAt:3,lastUsedAt:5},
{path:'/p/alpha',name:'alpha',addedAt:1,lastUsedAt:1},
{path:'/p/bravo',name:'bravo',addedAt:2,lastUsedAt:9}];
const meta=(sessionId,lastActivityAt,createdAt=1,extra={})=>({sessionId,title:sessionId,surface:'code',projectRoot:'/p/alpha',createdAt,lastActivityAt,...extra});
const sessions=[meta('live',2),meta('shelved',3),meta('runOld',100,10),meta('runNew',50,20),meta('forked',60,5,{parentSessionId:'live'}),meta('partnerTask',70,1,{surface:'partner'})];
const outsideWindow=[meta('farAway',1,1,{projectRoot:'/p/bravo'})];
window.store=useAppStore;window.fixtureSessions=sessions;window.idLookups=[];
window.flagCalls=[];window.archiveCalls=[];window.pinCalls=[];window.deleteCalls=[];window.removeCalls=[];
window.confirmStore=useConfirmStore;window.toastStore=useToastStore;
window.kodaxSpace={platform:'linux',rendererReady:()=>{},on:()=>()=>{},invoke:async(channel,input)=>{
if(channel==='settings.get')return{ok:true,data:{languageMode:'en-US',effectiveLocale:'en-US'}};
if(channel==='project.list')return{ok:true,data:{projects:[...projects]}};
if(channel==='project.pinned.set'){const pins=input.pinned.map((p)=>p.split(String.fromCharCode(92)).join('/'));window.pinCalls.push(pins);for(let i=0;i<projects.length;i++){const{pinnedIndex,...rest}=projects[i];const at=pins.indexOf(rest.path);projects[i]=at<0?rest:{...rest,pinnedIndex:at};}return{ok:true,data:{}};}
if(channel==='project.recent.setArchived'){window.archiveCalls.push(input);const i=projects.findIndex((p)=>p.path===input.path);projects[i]={...projects[i],archived:input.archived};return{ok:true,data:{ok:true}};}
if(channel==='project.recent.remove'){window.removeCalls.push(input);projects.splice(projects.findIndex((p)=>p.path===input.path),1);return{ok:true,data:{removed:true}};}
if(channel==='session.delete'){window.deleteCalls.push(input);return{ok:true,data:{deleted:true}};}
if(channel==='session.searchSummaries')return{ok:true,data:{sessions:[...sessions,...outsideWindow],limited:false}};
if(channel==='session.list'){if(input?.sessionIds){window.idLookups.push(input);return{ok:true,data:{sessions:[...sessions,...outsideWindow].filter((s)=>input.sessionIds.includes(s.sessionId))}};}return{ok:true,data:{sessions}};}
if(channel==='session.listRunning')return{ok:true,data:{peers:[]}};
if(channel==='session.flags.set'){window.flagCalls.push(input);const flags={};for(const[id,f]of Object.entries(useAppStore.getState().sessionFlags)){const{unread,...kept}=f??{};if(Object.keys(kept).length)flags[id]=kept;}return{ok:true,data:{flags}};}
return{ok:false,error:{message:'Unused fixture channel: '+channel}};
}};
useAppStore.setState({projects,expandedProjects:{'/p/alpha':true},sessions,sessionFlags:{shelved:{archivedAt:1}},pendingSendBySession:{runOld:true,runNew:true}});
createRoot(document.getElementById('root')).render(<I18nProvider><div style={{width:280,height:600,display:'flex',flexDirection:'column'}}><SessionSearchController onNavigate={()=>{}}/><LeftSidebar onOpenSettings={()=>{}}/></div></I18nProvider>);
window.openedTasks=0;window.mountArchived=()=>{const el=document.createElement('div');document.body.append(el);createRoot(el).render(<I18nProvider><ArchivedSettings onOpenTask={()=>{window.openedTasks+=1;}}/></I18nProvider>);};
`;

function bundleFixture() {
  return build({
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

async function openFixture(t: TestContext): Promise<{ page: Page; errors: string[] }> {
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
  await page.getByRole('button', { name: 'alpha', exact: true }).waitFor();
  return { page, errors };
}

const projectNames = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    Array.from(document.querySelectorAll('button[aria-expanded]'))
      .map((button) => button.textContent?.trim() ?? '')
      .filter((name) => ['alpha', 'bravo', 'charlie'].includes(name)),
  );

const menuActions = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>('[data-menu-action]')).map(
      (item) => item.dataset.menuAction ?? '',
    ),
  );

test(
  'projects show in the saved order, regardless of added time or recent use',
  { skip: !existsSync(chromium.executablePath()) },
  async (t) => {
    const { page, errors } = await openFixture(t);
    assert.deepEqual(await projectNames(page), ['charlie', 'alpha', 'bravo']);
    assert.deepEqual(errors, []);
  },
);

test(
  'running tasks stay first in a stable created-time order; forks list flat',
  { skip: !existsSync(chromium.executablePath()) },
  async (t) => {
    const { page, errors } = await openFixture(t);
    await page.getByRole('button', { name: /^live/ }).waitFor();
    const rows = await page.evaluate(() =>
      Array.from(document.querySelectorAll<HTMLElement>('[data-testid="sidebar-session-row"]')).map(
        (row) => ({ id: row.dataset.sessionId, indent: row.style.paddingLeft }),
      ),
    );
    // runOld was active more recently, but running rows keep their created-time order.
    assert.deepEqual(
      rows.map((row) => row.id),
      ['runNew', 'runOld', 'forked', 'live'],
    );
    assert.equal(new Set(rows.map((row) => row.indent)).size, 1);
    assert.deepEqual(errors, []);
  },
);

test(
  'task rows pin and archive from hover buttons without opening the task',
  { skip: !existsSync(chromium.executablePath()) },
  async (t) => {
    const { page, errors } = await openFixture(t);
    const live = page.locator('[data-session-id="live"]');
    await live.hover();
    await page.getByRole('button', { name: 'Pin task: live' }).click();
    await page.getByRole('button', { name: 'Unpin task: live' }).waitFor();
    await live.hover();
    await page.getByRole('button', { name: 'Archive: live' }).click();
    await live.waitFor({ state: 'detached' });
    assert.deepEqual(await page.evaluate('window.flagCalls'), [
      { sessionId: 'live', pinned: true },
      { sessionId: 'live', archived: true },
    ]);
    // The buttons act on the row without opening the task.
    assert.equal(
      await page.locator('[data-testid="sidebar-session-row"][aria-current="page"]').count(),
      0,
    );
    assert.deepEqual(errors, []);
  },
);

test(
  'archive comes before delete: live tasks archive rather than delete',
  { skip: !existsSync(chromium.executablePath()) },
  async (t) => {
    const { page, errors } = await openFixture(t);
    await page.locator('[data-session-id="live"]').click({ button: 'right' });
    const liveActions = await menuActions(page);
    assert.ok(liveActions.includes('archive-session'));
    assert.ok(!liveActions.includes('delete-session'));
    assert.deepEqual(errors, []);
  },
);

type Win = {
  store: { getState(): Record<string, unknown>; setState(s: object): void };
  confirmStore: {
    getState(): {
      current: { id: number; title?: string; danger: boolean } | null;
      settle(id: number, ok: boolean): void;
    };
  };
  toastStore: {
    getState(): {
      toasts: readonly { message: string; action?: { label: string; run(): void } }[];
    };
  };
};

const archivedEntry = (page: Page) => page.getByTestId('archived-entry');

function waitForArchivedCount(page: Page, count: number): Promise<unknown> {
  return page.waitForFunction(
    (label) =>
      document.querySelector('[data-testid="archived-entry"]')?.getAttribute('aria-label') ===
      label,
    `Archived (${count})`,
  );
}

async function openArchivedPage(page: Page) {
  await page.evaluate('window.mountArchived()');
  const view = page.getByTestId('archived-settings');
  await view.waitFor();
  return view;
}

function archiveProject(page: Page, path: string): Promise<void> {
  return page.evaluate((target) => {
    const store = (window as unknown as Win).store;
    const projects = store.getState().projects as { path: string }[];
    store.setState({
      projects: projects.map((p) => (p.path === target ? { ...p, archived: true } : p)),
    });
  }, path);
}

async function confirmPending(page: Page): Promise<{ title?: string; danger: boolean }> {
  await page.waitForFunction(() => (window as unknown as Win).confirmStore.getState().current);
  return page.evaluate(() => {
    const current = (window as unknown as Win).confirmStore.getState().current!;
    return { title: current.title, danger: current.danger };
  });
}

function settleConfirm(page: Page, ok: boolean): Promise<void> {
  return page.evaluate((accept) => {
    const confirm = (window as unknown as Win).confirmStore.getState();
    confirm.settle(confirm.current!.id, accept);
  }, ok);
}

test(
  'archived tasks leave their project list; the footer entry counts them',
  { skip: !existsSync(chromium.executablePath()) },
  async (t) => {
    const { page, errors } = await openFixture(t);
    await page.getByRole('button', { name: /^live/ }).waitFor();
    assert.equal(await page.getByRole('button', { name: /^shelved/ }).count(), 0);
    // No archived section or toggle in the sidebar; the footer entry is the way in.
    assert.equal(await page.getByRole('button', { name: 'Show archived sessions' }).count(), 0);
    assert.equal(await page.locator('[data-testid="sidebar-archived-section"]').count(), 0);
    await waitForArchivedCount(page, 1);

    const view = await openArchivedPage(page);
    const group = view.locator('[data-testid="archived-group"][data-project-path="/p/alpha"]');
    await group.locator('[data-session-id="shelved"]').waitFor();
    assert.deepEqual(errors, []);
  },
);

test(
  'archiving the open task says where it went and offers a way there',
  { skip: !existsSync(chromium.executablePath()) },
  async (t) => {
    const { page, errors } = await openFixture(t);
    await page.evaluate(() =>
      (window as unknown as Win).store.setState({ currentSessionId: 'live' }),
    );
    const live = page.locator('[data-session-id="live"]');
    await live.hover();
    await page.getByRole('button', { name: 'Archive: live' }).click();
    await live.waitFor({ state: 'detached' });
    await waitForArchivedCount(page, 2);
    const toast = await page.evaluate(() => {
      const found = (window as unknown as Win).toastStore
        .getState()
        .toasts.find((item) => item.action !== undefined);
      return found && { message: found.message, label: found.action!.label };
    });
    assert.match(toast?.message ?? '', /Settings › Archived/);
    assert.equal(toast?.label, 'View');

    await page.evaluate(() => {
      const w = window as unknown as Win & { opened: number };
      w.opened = 0;
      window.addEventListener('kodax-space.open-archived-settings', () => (w.opened += 1));
      w.toastStore
        .getState()
        .toasts.find((item) => item.action !== undefined)!
        .action!.run();
    });
    assert.equal(await page.evaluate('window.opened'), 1);
    assert.deepEqual(errors, []);
  },
);

test(
  'the footer entry opens the Archived page',
  { skip: !existsSync(chromium.executablePath()) },
  async (t) => {
    const { page, errors } = await openFixture(t);
    await page.evaluate(() => {
      const w = window as unknown as { opened: number };
      w.opened = 0;
      window.addEventListener('kodax-space.open-archived-settings', () => (w.opened += 1));
    });
    await archivedEntry(page).click();
    assert.equal(await page.evaluate('window.opened'), 1);
    assert.deepEqual(errors, []);
  },
);

test(
  'the Archived page searches and filters by kind and project',
  { skip: !existsSync(chromium.executablePath()) },
  async (t) => {
    const { page, errors } = await openFixture(t);
    await archiveProject(page, '/p/bravo');
    const view = await openArchivedPage(page);
    const groups = view.locator('[data-testid="archived-group"]');
    await groups.nth(1).waitFor();
    assert.equal(await groups.count(), 2);

    const kind = view.getByRole('combobox', { name: 'Type' });
    await kind.selectOption('projects');
    await view.locator('[data-project-path="/p/alpha"]').waitFor({ state: 'detached' });
    assert.equal(await groups.count(), 1);
    await kind.selectOption('all');

    const search = view.getByRole('searchbox');
    await search.fill('SHELV');
    await view.locator('[data-project-path="/p/bravo"]').waitFor({ state: 'detached' });
    await view.locator('[data-session-id="shelved"]').waitFor();
    await search.fill('nothing like this');
    await view.getByText('No archived projects or tasks match.').waitFor();
    await search.fill('');

    await view.getByRole('combobox', { name: 'Project' }).selectOption('/p/bravo');
    await view.locator('[data-project-path="/p/alpha"]').waitFor({ state: 'detached' });
    assert.deepEqual(errors, []);
  },
);

test(
  'an archived task opens in the middle or unarchives back into its project',
  { skip: !existsSync(chromium.executablePath()) },
  async (t) => {
    const { page, errors } = await openFixture(t);
    const view = await openArchivedPage(page);
    const shelved = view.locator('[data-session-id="shelved"]');
    await shelved.getByRole('button', { name: /^shelved/ }).click();
    assert.equal(
      await page.evaluate(() => (window as unknown as Win).store.getState().currentSessionId),
      'shelved',
    );
    assert.equal(await page.evaluate('window.openedTasks'), 1);

    await view.getByRole('button', { name: 'Unarchive: shelved' }).click();
    await shelved.waitFor({ state: 'detached' });
    assert.ok((await sessionRowIds(page, false)).includes('shelved'));
    await waitForArchivedCount(page, 0);
    assert.deepEqual(await page.evaluate('window.flagCalls'), [
      { sessionId: 'shelved', archived: false },
    ]);
    assert.deepEqual(errors, []);
  },
);

test(
  'an archived task deletes from a red button only after confirming',
  { skip: !existsSync(chromium.executablePath()) },
  async (t) => {
    const { page, errors } = await openFixture(t);
    const view = await openArchivedPage(page);
    const shelved = view.locator('[data-session-id="shelved"]');
    const remove = view.getByRole('button', { name: 'Delete task: shelved' });
    assert.match((await remove.getAttribute('class')) ?? '', /\btext-danger\b/);

    await remove.click();
    assert.deepEqual(await confirmPending(page), { title: 'Delete task', danger: true });
    await settleConfirm(page, false);
    assert.deepEqual(await page.evaluate('window.deleteCalls'), []);

    await remove.click();
    await confirmPending(page);
    await settleConfirm(page, true);
    await shelved.waitFor({ state: 'detached' });
    assert.deepEqual(await page.evaluate('window.deleteCalls'), [{ sessionId: 'shelved' }]);
    assert.deepEqual(errors, []);
  },
);

test(
  'projects archive first, then unarchive back to their place from the Archived page',
  { skip: !existsSync(chromium.executablePath()) },
  async (t) => {
    const { page, errors } = await openFixture(t);
    const alpha = page.getByRole('button', { name: 'alpha', exact: true });
    await alpha.click({ button: 'right' });
    const liveActions = await menuActions(page);
    assert.ok(liveActions.includes('archive-project'));
    assert.ok(!liveActions.includes('remove-project'));
    await page.locator('[data-menu-action="archive-project"]').click();
    await alpha.waitFor({ state: 'detached' });
    assert.deepEqual(await projectNames(page), ['charlie', 'bravo']);
    // The archived project counts once; its archived task "shelved" sits inside it.
    await waitForArchivedCount(page, 1);

    const view = await openArchivedPage(page);
    const group = view.locator('[data-project-path="/p/alpha"]');
    await group.locator('[data-session-id="shelved"]').waitFor();
    assert.equal(await group.getByText('Archived project').count(), 1);
    await view.getByRole('button', { name: 'Unarchive: alpha' }).click();
    await page.getByRole('button', { name: 'alpha', exact: true }).waitFor();
    assert.deepEqual(await projectNames(page), ['charlie', 'alpha', 'bravo']);
    // The task stays archived, now as an individually archived task of an open project.
    await group.getByText('Archived project').waitFor({ state: 'detached' });
    await group.locator('[data-session-id="shelved"]').waitFor();
    assert.deepEqual(await page.evaluate('window.archiveCalls'), [
      { path: '/p/alpha', archived: true },
      { path: '/p/alpha', archived: false },
    ]);
    assert.deepEqual(errors, []);
  },
);

test(
  'an archived project removes from a red button that confirms first',
  { skip: !existsSync(chromium.executablePath()) },
  async (t) => {
    const { page, errors } = await openFixture(t);
    await archiveProject(page, '/p/bravo');
    await page.getByRole('button', { name: 'bravo', exact: true }).waitFor({ state: 'detached' });
    const view = await openArchivedPage(page);
    const remove = view.getByRole('button', { name: 'Remove: bravo' });
    assert.match((await remove.getAttribute('class')) ?? '', /\btext-danger\b/);
    await remove.click();
    assert.equal((await confirmPending(page)).danger, true);
    await settleConfirm(page, true);
    await view.locator('[data-project-path="/p/bravo"]').waitFor({ state: 'detached' });
    assert.deepEqual(await page.evaluate('window.removeCalls'), [{ path: '/p/bravo' }]);
    assert.deepEqual(errors, []);
  },
);

const sessionRowIds = (page: Page, inPinnedArea: boolean): Promise<string[]> =>
  page.evaluate(
    (pinned) =>
      Array.from(document.querySelectorAll<HTMLElement>('[data-testid="sidebar-session-row"]'))
        .filter((row) => (row.closest('[data-testid="sidebar-pinned-tasks"]') !== null) === pinned)
        .map((row) => row.dataset.sessionId ?? ''),
    inPinnedArea,
  );

test(
  'pinned tasks sit above the projects, newest pin first, and leave their project list',
  { skip: !existsSync(chromium.executablePath()) },
  async (t) => {
    const { page, errors } = await openFixture(t);
    await page.evaluate(() =>
      (window as unknown as { store: { setState(s: object): void } }).store.setState({
        sessionFlags: {
          shelved: { archivedAt: 1 },
          live: { pinnedAt: 5 },
          runOld: { pinnedAt: 9 },
          farAway: { pinnedAt: 7 },
          partnerTask: { pinnedAt: 8 },
        },
      }),
    );
    // farAway is outside the loaded window, so the pinned area fetches it by id.
    await page
      .locator('[data-testid="sidebar-pinned-tasks"] [data-session-id="farAway"]')
      .waitFor();
    assert.deepEqual(await sessionRowIds(page, true), ['runOld', 'farAway', 'live']);
    assert.deepEqual(await sessionRowIds(page, false), ['runNew', 'forked']);
    assert.deepEqual(await page.evaluate('window.idLookups'), [
      { surface: 'code', sessionIds: ['farAway'] },
    ]);

    const pinned = page.locator('[data-testid="sidebar-pinned-tasks"]');
    await pinned.locator('[data-session-id="runOld"]').hover();
    await page.getByRole('button', { name: 'Unpin task: runOld' }).click();
    await page.locator('[data-testid="sidebar-pinned-tasks"] [data-session-id="runOld"]').waitFor({
      state: 'detached',
    });
    assert.deepEqual(await sessionRowIds(page, false), ['runNew', 'runOld', 'forked']);

    await pinned.locator('[data-session-id="live"]').hover();
    await page.getByRole('button', { name: 'Archive: live' }).click();
    await page.locator('[data-session-id="live"]').waitFor({ state: 'detached' });
    assert.deepEqual(await sessionRowIds(page, true), ['farAway']);
    assert.deepEqual(errors, []);
  },
);

const projectNamesIn = (page: Page, pinnedArea: boolean): Promise<string[]> =>
  page.evaluate(
    (pinned) =>
      Array.from(document.querySelectorAll<HTMLElement>('button[aria-expanded]'))
        .filter(
          (button) =>
            (button.closest('[data-testid="sidebar-pinned-projects"]') !== null) === pinned,
        )
        .map((button) => button.textContent?.trim() ?? '')
        .filter((name) => ['alpha', 'bravo', 'charlie'].includes(name)),
    pinnedArea,
  );

test(
  'pinned projects sit under pinned tasks, newest pin on top, and unpin back to their place',
  { skip: !existsSync(chromium.executablePath()) },
  async (t) => {
    const { page, errors } = await openFixture(t);
    const pin = async (name: string): Promise<void> => {
      await page.getByRole('button', { name, exact: true }).click({ button: 'right' });
      await page.locator('[data-menu-action="pin-project"]').click();
    };
    await pin('bravo');
    await page.locator('[data-testid="sidebar-pinned-projects"]').waitFor();
    await pin('charlie');
    await page.waitForFunction(
      () => (window as unknown as { pinCalls: unknown[] }).pinCalls.length === 2,
    );
    assert.deepEqual(await projectNamesIn(page, true), ['charlie', 'bravo']);
    assert.deepEqual(await projectNamesIn(page, false), ['alpha']);

    await page.getByRole('button', { name: 'bravo', exact: true }).click({ button: 'right' });
    const unpin = page.locator('[data-menu-action="pin-project"]');
    assert.equal((await unpin.textContent())?.trim(), 'Unpin project');
    await unpin.click();
    await page.waitForFunction(
      () => (window as unknown as { pinCalls: unknown[] }).pinCalls.length === 3,
    );
    assert.deepEqual(await projectNamesIn(page, true), ['charlie']);
    assert.deepEqual(await projectNamesIn(page, false), ['alpha', 'bravo']);
    assert.deepEqual(await page.evaluate('window.pinCalls'), [
      ['/p/bravo'],
      ['/p/charlie', '/p/bravo'],
      ['/p/charlie'],
    ]);

    // Pinned tasks come first, then pinned projects, then the main list.
    await page.evaluate(() =>
      (window as unknown as { store: { setState(s: object): void } }).store.setState({
        sessionFlags: { live: { pinnedAt: 5 } },
      }),
    );
    const tasks = page.locator('[data-testid="sidebar-pinned-tasks"]');
    await tasks.waitFor();
    const projectsFollowTasks = await tasks.evaluate(
      (el) =>
        (el.compareDocumentPosition(
          document.querySelector('[data-testid="sidebar-pinned-projects"]')!,
        ) &
          Node.DOCUMENT_POSITION_FOLLOWING) !==
        0,
    );
    assert.equal(projectsFollowTasks, true);
    assert.deepEqual(errors, []);
  },
);

test(
  'the shared project search includes pinned tasks and leaves archived tasks out',
  { skip: !existsSync(chromium.executablePath()) },
  async (t) => {
    const { page, errors } = await openFixture(t);
    await page.evaluate(() => {
      const w = window as unknown as {
        fixtureSessions: object[];
        store: { getState(): { sessions: object[] }; setState(s: object): void };
      };
      const filler = Array.from({ length: 20 }, (_, i) => ({
        sessionId: `filler${i}`,
        title: `filler${i}`,
        surface: 'code',
        projectRoot: '/p/alpha',
        createdAt: 1,
        lastActivityAt: 30 + i,
      }));
      w.fixtureSessions.push(...filler);
      w.store.setState({
        sessions: [...w.store.getState().sessions, ...filler],
        sessionFlags: { shelved: { archivedAt: 1 }, live: { pinnedAt: 5 } },
      });
    });
    for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Show more' }).click();
    await page.getByRole('button', { name: /^Browse all/ }).click();
    const picker = page.getByRole('dialog', { name: 'Sessions in alpha' });
    await picker.getByText('filler0', { exact: true }).waitFor();
    assert.equal(
      await picker.getByRole('button', { name: 'Session titles' }).getAttribute('aria-pressed'),
      'true',
    );
    const titles = await picker.locator('li button span[title].block').allTextContents();
    assert.equal(titles.includes('live'), true);
    assert.equal(titles.includes('shelved'), false);
    assert.equal(titles.includes('runOld'), true);
    assert.deepEqual(errors, []);
  },
);

test(
  'the pinned area has its own "Pinned" heading above the "Projects" heading',
  { skip: !existsSync(chromium.executablePath()) },
  async (t) => {
    const { page, errors } = await openFixture(t);
    const area = page.locator('[data-testid="sidebar-pinned-area"]');
    assert.equal(await area.count(), 0);

    await page.evaluate(() =>
      (window as unknown as { store: { setState(s: object): void } }).store.setState({
        sessionFlags: { live: { pinnedAt: 5 } },
      }),
    );
    await area.locator('[data-session-id="live"]').waitFor();
    const headings = await page.evaluate(() => {
      const sidebar = document.querySelector('[data-testid="left-sidebar"]')!;
      return Array.from(sidebar.querySelectorAll('span'))
        .map((span) => span.textContent?.trim() ?? '')
        .filter((text) => text === 'Pinned' || text === 'Projects');
    });
    assert.deepEqual(headings, ['Pinned', 'Projects']);
    assert.equal(await page.getByRole('region', { name: 'Pinned' }).count(), 1);
    assert.deepEqual(errors, []);
  },
);

test(
  'quick filter matches project names, titles and pinned tasks without saving expansion',
  { skip: !existsSync(chromium.executablePath()) },
  async (t) => {
    const { page, errors } = await openFixture(t);
    const input = page.getByRole('textbox', { name: 'Filter projects or sessions' });
    await input.fill('ALPHA');
    const rows = page.getByTestId('sidebar-session-row');
    assert.equal(await rows.count(), 4);
    await input.fill('alpha run');
    assert.equal(await rows.count(), 2);
    await input.fill('run');
    assert.equal(await rows.count(), 2);
    assert.equal(await page.locator('mark').count(), 2);
    await input.fill('partnerTask');
    assert.equal(await rows.count(), 0);
    await input.fill('shelved');
    assert.equal(await rows.count(), 0);
    await input.fill('bravo');
    await page.getByRole('button', { name: 'bravo', exact: true }).click();
    await input.press('Escape');
    assert.equal(await input.inputValue(), '');
    assert.deepEqual(await projectNames(page), ['charlie', 'alpha', 'bravo']);
    await page.evaluate(() =>
      (window as unknown as { store: { setState(s: object): void } }).store.setState({
        sessionFlags: { live: { pinnedAt: 4 }, shelved: { archivedAt: 1 } },
      }),
    );
    await input.fill('live');
    assert.equal(await rows.count(), 1);
    await input.press('Enter');
    await page.locator('[data-session-id="live"][aria-current="page"]').waitFor();
    assert.deepEqual(errors, []);
  },
);

test(
  'global search keeps the quick query, opens older results in the right working directory and supports recent view',
  { skip: !existsSync(chromium.executablePath()) },
  async (t) => {
    const { page, errors } = await openFixture(t);
    const input = page.getByRole('textbox', { name: 'Filter projects or sessions' });
    await input.fill('far');
    await input.press('Control+p');
    const dialog = page.getByRole('dialog', { name: 'Global search' });
    await dialog.getByRole('option', { name: /farAway/ }).waitFor();
    // Results can render before the modal transfers focus on the next frame.
    await dialog.locator('[role="combobox"]:focus').waitFor();
    assert.equal(await dialog.getByRole('combobox').inputValue(), 'far');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert.ok(await input.evaluate((el) => document.activeElement === el));
    assert.equal(await input.inputValue(), 'far');
    await page.getByTestId('sidebar-search-more').click();
    const box = dialog.getByRole('combobox');
    await box.fill('alpha fork');
    await dialog.getByRole('option', { name: /forked/ }).waitFor();
    await box.fill('ALPHA');
    await dialog.getByRole('button', { name: /forked/ }).waitFor();
    assert.equal(await dialog.getByText('shelved').count(), 0);
    assert.equal(await dialog.getByText('partnerTask').count(), 0);
    await box.fill('bravo');
    await dialog.getByRole('button', { name: /farAway/ }).waitFor();
    await box.press('Enter');
    await page.locator('[data-session-id="farAway"][aria-current="page"]').waitFor();
    assert.equal(
      await page.evaluate(
        () =>
          (
            window as unknown as { store: { getState(): { currentProjectPath: string } } }
          ).store.getState().currentProjectPath,
      ),
      '/p/bravo',
    );
    assert.equal(await input.inputValue(), '');
    await page.getByRole('button', { name: 'Recents', exact: true }).click();
    const rows = page.getByTestId('sidebar-session-row');
    assert.equal(await rows.count(), 5);
    assert.equal(await rows.first().getAttribute('data-session-id'), 'runOld');
    assert.match(await rows.last().innerText(), /bravo/);
    assert.deepEqual(errors, []);
  },
);

test(
  'recents load incrementally, the active project filter restores scroll and history fails visibly',
  { skip: !existsSync(chromium.executablePath()) },
  async (t) => {
    const { page, errors } = await openFixture(t);
    await page.evaluate(() => {
      const w = window as unknown as {
        store: { getState(): { sessions: object[] }; setState(s: object): void };
      };
      w.store.setState({
        sessions: Array.from({ length: 90 }, (_, i) => ({
          sessionId: 'history' + i,
          title: 'history ' + i,
          surface: 'code',
          lastActivityAt: 500 - i,
          createdAt: 1,
          projectRoot: '/p/alpha',
        })),
      });
    });
    await page.getByRole('button', { name: 'Recents', exact: true }).click();
    const rows = page.getByTestId('sidebar-session-row');
    assert.equal(await rows.count(), 50);
    await page.getByRole('button', { name: 'Show more' }).click();
    assert.equal(await rows.count(), 90);
    await page.getByRole('button', { name: 'Projects', exact: true }).click();
    await page.getByRole('button', { name: /Browse all/ }).waitFor();
    const filter = page.getByRole('textbox', { name: 'Filter projects or sessions' });
    const list = page.getByTestId('sidebar-list');
    await list.evaluate((el) => {
      el.style.height = '80px';
      el.style.overflowY = 'auto';
      el.scrollTop = 50;
    });
    assert.equal(await list.evaluate((el) => el.scrollTop), 50);
    await filter.fill('history 61');
    await filter.press('Escape');
    assert.equal(await list.evaluate((el) => el.scrollTop), 50);
    await filter.fill('history 89');
    await filter.press('ArrowDown');
    assert.ok(await filter.evaluate((el) => document.activeElement === el));
    await filter.press('Backspace');
    assert.equal(await filter.inputValue(), 'history 8');
    await filter.press('9');
    await filter.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.locator('[aria-current="page"][data-session-id="history89"]').waitFor();
    await page.evaluate(() => {
      const w = window as unknown as {
        kodaxSpace: { invoke: (channel: string) => Promise<unknown> };
      };
      const original = w.kodaxSpace.invoke;
      w.kodaxSpace.invoke = async (channel) =>
        channel === 'session.searchSummaries'
          ? { ok: false, error: { message: 'unavailable' } }
          : original(channel);
    });
    await page.getByRole('button', { name: 'Global search' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('alert').waitFor();
    assert.equal(await dialog.getByRole('option').count(), 50);
    await dialog.getByRole('combobox').fill('history 23');
    assert.ok((await dialog.getByRole('option').count()) > 0);
    await page.keyboard.press('Escape');
    assert.deepEqual(errors, []);
  },
);

test(
  'search ignores stale sidebar rows and refreshes only on changes after indexing',
  { skip: !existsSync(chromium.executablePath()) },
  async (t) => {
    const { page, errors } = await openFixture(t);
    await page.evaluate(`(()=>{
   const api=window.kodaxSpace,original=api.invoke;
   window.bodyCalls=0;
   api.on=(event,cb)=>{if(event==='session.searchChanged')window.changed=cb;return ()=>{}};
   api.invoke=async (event,args)=>{
    if(event==='session.searchBody'){window.bodyCalls++;return {ok:true,data:{hits:[],pending:0,skipped:0,more:false}}}
    if(event==='session.searchSummaries')return {ok:true,data:{sessions:window.fixtureSessions.filter(s=>s.sessionId!=='forked'),limited:false}};
    return original(event,args);
   };
 })()`);
    await page.keyboard.press('Control+p');
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('combobox').fill('forked');
    await page.waitForFunction('window.bodyCalls===1');
    assert.equal(await dialog.getByRole('option').count(), 0);
    await page.clock.install();
    await page.evaluate('window.changed()');
    await page.clock.runFor(1000);
    await page.waitForFunction('window.bodyCalls===2', undefined, { timeout: 3000 });
    await page.clock.runFor(12000);
    assert.equal(await page.evaluate('window.bodyCalls'), 2);
    assert.deepEqual(errors, []);
  },
);

test(
  'body results keep title rows stable and an ambiguous position still opens the session',
  { skip: !existsSync(chromium.executablePath()) },
  async (t) => {
    const { page, errors } = await openFixture(t);
    await page.evaluate(`(()=>{
    const api=window.kodaxSpace,original=api.invoke;
    const hit={sessionId:'live',role:'user',snippet:'alpha message'};
    window.fixtureSessions.push(...Array.from({length:10},(_,i)=>({...window.fixtureSessions[0],sessionId:'match'+i})));
    api.on=(event,cb)=>{if(event==='session.searchChanged')window.changed=cb;return ()=>{}};
    api.invoke=async(event,args)=>{
      if(event==='session.searchBody')return new Promise(resolve=>{window.answer=()=>resolve({ok:true,data:{hits:[hit],pending:0,skipped:0,more:false}})});
      if(event==='session.productSearch'){
        window.changed();
        await new Promise(r=>setTimeout(r,100));
        return {ok:true,data:{hits:[{...hit,itemId:'a'},{...hit,itemId:'b'}]}};
      }
      return original(event,args);
    };
  })()`);
    await page.keyboard.press('Control+p');
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('combobox').fill('alpha');
    await page.waitForFunction('!!window.answer');
    const titles = dialog.getByTestId('session-title-hit');
    assert.equal(await titles.count(), 5);
    await page.evaluate('window.answer()');
    const body = dialog.getByTestId('session-body-hit');
    await body.waitFor();
    assert.equal(await titles.count(), 5);
    await body.getByRole('button').click();
    await dialog.waitFor({ state: 'detached', timeout: 2500 });
    assert.equal(await page.evaluate('window.store.getState().currentSessionId'), 'live');
    assert.match(
      await page.evaluate<string>('window.toastStore.getState().toasts.at(-1).message'),
      /could not be located/,
    );
    assert.deepEqual(errors, []);
  },
);
