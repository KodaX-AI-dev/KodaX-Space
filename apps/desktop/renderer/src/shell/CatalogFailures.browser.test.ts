import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const skip = !existsSync(chromium.executablePath());
async function open(t: TestContext, component: string, source: string) {
  const output = await build({
    stdin: {
      contents: [
        "import {createRoot} from 'react-dom/client';",
        "import {I18nProvider} from '../i18n/I18nProvider.tsx';",
        "import {useAppStore} from '../store/appStore.ts';",
        "useAppStore.setState({currentProjectPath:'/A',currentSessionId:'one'});",
        'window.calls=[];',
        source,
        "createRoot(document.getElementById('root')).render(<I18nProvider>" +
          component +
          '</I18nProvider>);',
      ].join('\n'),
      resolveDir: fileURLToPath(new URL('.', import.meta.url)),
      loader: 'tsx',
    },
    bundle: true,
    write: false,
    platform: 'browser',
    jsx: 'automatic',
    define: { 'import.meta.env': '{}' },
    logLevel: 'silent',
  });
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'en-US' });
  page.setDefaultTimeout(3000);
  await page.route('http://catalog.test/', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }),
  );
  await page.goto('http://catalog.test/');
  page.on('pageerror', (error) => assert.fail(error));
  await page.addScriptTag({ content: output.outputFiles[0]!.text });
  return page;
}

test(
  'shared Host workflow launcher keeps native launch and never offers an unsupported Agent override',
  { skip },
  async (t) => {
    const page = await open(
      t,
      '<WorkflowLauncher/>',
      `
 import {WorkflowLauncher} from '../features/workflow/WorkflowLauncher.tsx';
 window.kodaxSpace={platform:'win32',on:()=>()=>{},invoke:async(c,input)=>{
 if(c.startsWith('workflow.')||c.startsWith('agent.'))window.calls.push([c,input]);
 if(c==='workflow.library')return {ok:true,data:{builtin:[{name:'sample'}],saved:[]}};
 if(c==='agent.external.dispatchable.list')return {ok:true,data:{agents:[{descriptor:{agentId:'chosen',displayName:'External',skills:[]},dispatchability:{status:'dispatchable',reasons:[]}}]}};
 if(c==='workflow.start')return {ok:true,data:{runId:'run'}};return {ok:false,error:{message:'unhandled'}};
 }};
 `,
    );
    await page.locator('button').first().click();
    const start = page.getByRole('button', { name: 'Start sample' });
    await start.waitFor();
    assert.equal(await page.getByTestId('workflow-external-agent-option').count(), 0);
    await start.click();
    assert.deepEqual(await page.evaluate('window.calls'), [
      ['workflow.library', { projectRoot: '/A' }],
      ['workflow.start', { sessionId: 'one', source: 'builtin', target: 'sample' }],
    ]);
  },
);

const failedCatalog = `
 window.kodaxSpace={platform:'win32',on:()=>()=>{},invoke:async(c,input)=>{
   if(c==='mcp.servers')return {ok:true,data:{servers:[]}};
   if(c==='agent.external.status')return {ok:true,data:{enabled:true,adapters:{},registrationCount:0}};
   if(c==='agent.external.registration.list')return {ok:true,data:{registrations:[]}};
   if(['agent.discover','agent.external.dispatchable.list','mcp.discover','slash.discover'].includes(c)){
    window.calls.push(c);
    return {ok:false,error:{code:'CATALOG_CHANGED',message:'changed'}};
   }
   return {ok:false,error:{message:'ignored'}};
 }};
`;

test(
  'Agent picker distinguishes unavailable from empty and retries on reopen',
  { skip },
  async (t) => {
    const page = await open(
      t,
      '<AgentPicker insertAtCaret={()=>{}}/>',
      "import {AgentPicker} from './AgentPicker.tsx';" + failedCatalog,
    );
    const button = page.locator('button').first();
    await button.click();
    await page.getByRole('alert').waitFor();
    assert.match(await page.getByRole('alert').innerText(), /agent/i);
    await button.click();
    await button.click();
    await page.waitForFunction('window.calls.length===4');
  },
);

test('MCP configuration failure cannot masquerade as an empty catalog', { skip }, async (t) => {
  const page = await open(
    t,
    '<McpPanel/>',
    "import {McpPanel} from './popouts/McpPanel.tsx';" + failedCatalog,
  );
  await page.getByRole('alert').waitFor();
  assert.match(await page.getByRole('alert').innerText(), /configuration/i);
  assert.doesNotMatch(await page.locator('body').innerText(), /No MCP servers/i);
});

test('external Agent settings report unavailable dispatch information', { skip }, async (t) => {
  const page = await open(
    t,
    '<SettingsModal initialTab="external-agents" onClose={()=>{}}/>',
    "import {SettingsModal} from '../features/settings/SettingsModal.tsx';" + failedCatalog,
  );
  await page
    .getByRole('alert')
    .filter({ hasText: /dispatch/i })
    .waitFor();
});

test('palette retains actions and flags a missing command directory', { skip }, async (t) => {
  const page = await open(
    t,
    '<CommandPaletteController/>',
    "import {CommandPaletteController} from './CommandPalette.tsx';" + failedCatalog,
  );
  await page.waitForFunction('!!window.kodaxSpace');
  await page.keyboard.press('Control+Shift+P');
  await page.getByRole('alert').filter({ hasText: /slash/i }).waitFor();
  assert.match(await page.locator('body').innerText(), /New session/i);
});

test(
  'Skill menu reports unavailable command aliases and still inserts explicit Skill tokens',
  { skip },
  async (t) => {
    const page = await open(
      t,
      '<AttachMenu open initialSub="skills" onClose={()=>{}} onAddFiles={()=>{}} onAddFolder={()=>{}} onInsertText={text=>window.result=text}/> ',
      "import {AttachMenu} from './AttachMenu.tsx';" +
        failedCatalog +
        `
 const fallback=window.kodaxSpace.invoke;
 window.kodaxSpace.invoke=async(c,input)=>c==='skill.discover'?{ok:true,data:{skills:[{name:'org:review',description:'review',path:'review.md',source:'project'}]}}:fallback(c,input);
 `,
    );
    await page.getByRole('alert').filter({ hasText: /slash/i }).waitFor();
    await page.getByRole('button', { name: /org:review/ }).click();
    assert.equal(await page.evaluate('window.result'), '/skill:org:review ');
  },
);
