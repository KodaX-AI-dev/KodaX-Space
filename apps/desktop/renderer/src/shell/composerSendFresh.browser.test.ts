import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const fixture = `
import React from 'react';import{createRoot}from'react-dom/client';
import{BottomBar}from'./BottomBar.tsx';import{I18nProvider}from'../i18n/I18nProvider.tsx';
import{useAppStore}from'../store/appStore.ts';
window.executed=[];window.sent=[];
const commands=[
 {name:'help',aliases:['h'],description:'Help',argsHint:'[command]',source:'builtin'},
 {name:'agent-mode',description:'Agent mode',source:'builtin'},
 {name:'compact',description:'Compact',argsHint:'[instructions]',source:'builtin'},
 {name:'mode',description:'Mode',source:'builtin'},
 {name:'model',description:'Model',source:'builtin'},
 {name:'sessions',description:'Sessions',source:'builtin'},
 {name:'extensions',description:'Extensions',source:'builtin'},
];
window.kodaxSpace={platform:'win32',on:()=>()=>{},getPathForFile:(file)=>window.filePaths?.[file.name]??null,invoke:async(channel,input)=>{
 if(channel==='slash.discover'){
  if(window.discoveryMode==='hold')await new Promise(resolve=>window.releaseCommands=resolve);
  if(window.discoveryMode==='fail')return{ok:false,error:{message:'Discovery failed'}};
  return{ok:true,data:{commands}};
 }
 if(channel==='skill.discover')return{ok:true,data:{skills:[{name:'example-skill',path:'/skills/example',description:'Example skill'}]}};
 if(channel==='session.send'){window.sent.push(input.prompt);return{ok:true,data:{accepted:true}};}
 if(channel==='slash.exec'){
  window.executed.push({name:input.name,args:input.args});
  if(input.name==='compact')return new Promise(resolve=>window.failCompact=()=>resolve({ok:false,error:{message:'Compaction failed'}}));
  return{ok:true,data:{ok:true}};
 }
 if(channel==='clipboard.saveImage')return{ok:true,data:{path:'/tmp/pasted.png',mediaType:input.mediaType,bytes:4}};
 if(channel==='provider.modelContextWindow')return{ok:true,data:{contextWindow:200000,source:'provider',compactionTriggerPercent:75,...(window.imageSupport?{multimodalSupport:window.imageSupport}:{})}};
 return{ok:false,error:{message:'Not used in this scenario'}};
}};
useAppStore.setState({currentProjectPath:'/project',currentSessionId:'s',
 sessions:[{sessionId:'s',title:'Test',surface:'code',projectRoot:'/project',provider:'zhipu-coding',model:'glm-5.3'}]});
window.store=useAppStore;
createRoot(document.getElementById('root')).render(<I18nProvider><BottomBar/></I18nProvider>);
`;

const browserAvailable = existsSync(chromium.executablePath());
const bundle = browserAvailable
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
      define: {
        'process.env.NODE_ENV': '"test"',
        'import.meta.env': '{}',
        'import.meta.glob': '__fixtureGlob',
      },
      banner: { js: 'const __fixtureGlob=()=>({});' },
      loader: { '.css': 'empty', '.png': 'dataurl', '.svg': 'dataurl' },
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

async function openComposer(t: TestContext, discoveryMode: 'ready' | 'hold' | 'fail' = 'ready') {
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(3000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('https://slash.test/', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<div id="root"></div>',
    }),
  );
  await page.goto('https://slash.test/');
  await page.evaluate(() => localStorage.setItem('kodax-space.languageMode', 'en-US'));
  await page.evaluate((mode) => Object.assign(window, { discoveryMode: mode }), discoveryMode);
  await page.addScriptTag({ content: bundle!.outputFiles[0].text });
  const editor = page.getByRole('textbox');
  await editor.waitFor();
  return { page, editor, errors };
}

test(
  'Enter right after a paste sends the pasted text, not the draft from the last render',
  { skip: !browserAvailable },
  async (t) => {
    const { page, editor, errors } = await openComposer(t);
    await editor.focus();
    // Paste, let the editor commit (a microtask), then press Enter before React has rendered the
    // new draft: a busy renderer (a streaming run) can delay that render past a quick Ctrl+V, Enter.
    await page.evaluate(async () => {
      const root = document.querySelector('[contenteditable="true"]')!;
      const data = new DataTransfer();
      data.setData('text/plain', 'pasted question');
      root.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
      );
      await Promise.resolve();
      root.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          code: 'Enter',
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await page.waitForFunction('window.sent.length === 1');
    assert.deepEqual(await page.evaluate('window.sent'), ['pasted question']);
    assert.deepEqual(errors, []);
  },
);

test(
  'manual compaction marks only its own context gauge busy and clears it on failure',
  { skip: !browserAvailable },
  async (t) => {
    const { page, editor, errors } = await openComposer(t);
    const gauge = page.getByTestId('context-window-indicator').locator('[aria-busy="true"]');
    await editor.fill('/compact');
    await page.getByLabel('Send message').click();
    await page.waitForFunction('typeof window.failCompact === "function"');
    await gauge.waitFor();
    await page.evaluate("window.store.setState({currentSessionId:'other'})");
    await gauge.waitFor({ state: 'detached' });
    await page.evaluate("window.store.setState({currentSessionId:'s'})");
    await gauge.waitFor();
    await page.evaluate('window.failCompact()');
    await gauge.waitFor({ state: 'detached' });
    assert.deepEqual(errors, []);
  },
);

test(
  'a queued message taken back lands in the composer after the draft already there',
  { skip: !browserAvailable },
  async (t) => {
    const { page, editor, errors } = await openComposer(t);
    await editor.focus();
    await page.keyboard.type('my draft');
    await page.evaluate(() => {
      const store = (
        window as unknown as {
          store: { setState(partial: Record<string, unknown>): void };
        }
      ).store;
      // The other session's text waits until that session is open.
      store.setState({ composerRestoreBySession: { s: 'taken back', other: 'later' } });
    });
    await page.waitForFunction(() =>
      document.querySelector('[contenteditable="true"]')?.textContent?.includes('taken back'),
    );
    const text = await editor.evaluate((el) => (el as HTMLElement).innerText);
    assert.match(text, /^my draft\n+taken back\n?$/);
    assert.deepEqual(
      await page.evaluate(
        () =>
          (
            window as unknown as {
              store: { getState(): { composerRestoreBySession: Record<string, string> } };
            }
          ).store.getState().composerRestoreBySession,
      ),
      { other: 'later' },
    );
    assert.deepEqual(errors, []);
  },
);

test(
  'files copied in the file manager paste into the composer as references',
  { skip: !browserAvailable },
  async (t) => {
    const { page, editor, errors } = await openComposer(t);
    await editor.focus();
    await page.keyboard.type('review these');
    await editor.evaluate((el) => {
      Object.assign(window, {
        filePaths: { 'notes.txt': '/project/docs/notes.txt', 'spec.md': 'D:/shared/spec.md' },
      });
      const data = new DataTransfer();
      data.items.add(new File(['a'], 'notes.txt', { type: 'text/plain' }));
      data.items.add(new File(['b'], 'spec.md', { type: 'text/markdown' }));
      el.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
      );
    });
    await page.getByText('spec.md').first().waitFor();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => (window as unknown as { sent: string[] }).sent.length > 0);
    const [prompt] = (await page.evaluate('window.sent')) as string[];
    assert.match(prompt, /^review these\n\n@docs\/notes\.txt /);
    assert.match(prompt, /spec\.md/);
    assert.equal(await editor.evaluate((el) => (el as HTMLElement).innerText.trim()), '');
    assert.deepEqual(errors, []);
  },
);

for (const [imageSupport, warns] of [
  ['none', true],
  ['image-input', false],
] as const) {
  test(
    `a pasted image ${warns ? 'warns' : 'does not warn'} when the model's image support is ${imageSupport}`,
    { skip: !browserAvailable },
    async (t) => {
      const { page, editor, errors } = await openComposer(t);
      await page.evaluate(
        (support) => Object.assign(window, { imageSupport: support }),
        imageSupport,
      );
      await editor.evaluate((el) => {
        const data = new DataTransfer();
        data.items.add(new File(['png'], 'shot.png', { type: 'image/png' }));
        el.dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
        );
      });
      await page.getByText('shot.png').first().waitFor();
      const warning = page.getByText('The selected model does not accept image input');
      if (warns) await warning.waitFor();
      else {
        await page.waitForTimeout(200);
        assert.equal(await warning.count(), 0);
      }
      assert.deepEqual(errors, []);
    },
  );
}
