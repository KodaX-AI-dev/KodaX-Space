import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const fixture = `
import React from 'react';import{createRoot}from'react-dom/client';
import{ArtifactsView}from'./ArtifactsView.tsx';
import{useAppStore}from'../../store/appStore.ts';
import{I18nProvider}from'../../i18n/I18nProvider.tsx';
window.calls=[];window.handlers={};
window.outputFiles=[
  {path:'/project/report.txt',relPath:'report.txt',change:'modified',runId:'r2',changedAt:20},
  {path:'/project/out/deck.bin',relPath:'out/deck.bin',change:'created',runId:'r1',changedAt:10},
];
window.kodaxSpace={platform:'win32',on:(channel,fn)=>{window.handlers[channel]=fn;return()=>{delete window.handlers[channel]}},invoke:async(channel,input)=>{
window.calls.push({channel,input});
if(channel==='settings.get')return{ok:true,data:{languageMode:'en-US',effectiveLocale:'en-US'}};
if(channel==='artifact.list')return{ok:true,data:{artifacts:[]}};
if(channel==='session.outputFiles.list')return{ok:true,data:{files:window.outputFiles,incomplete:window.outputFiles.length>2}};
if(channel==='files.stat')return{ok:true,data:{exists:true,kind:'file'}};
if(channel==='files.read')return{ok:true,data:input.path.endsWith('.bin')?{content:'',isBinary:true,truncated:false}:{content:'Quarterly report',isBinary:false,truncated:false}};
if(channel==='shell.revealPath')return{ok:true,data:{revealed:true}};
if(channel==='shell.openFile')return{ok:true,data:{opened:true}};
return{ok:false,error:{message:'Unexpected '+channel}};
}};
useAppStore.setState({currentSessionId:'s',currentProjectPath:'/project',sessions:[{sessionId:'s',projectRoot:'/project',surface:'code',provider:'anthropic',createdAt:1,lastActivityAt:1}],runtimeConnection:{state:'ready',runtimeId:'host',stale:false}});
createRoot(document.getElementById('root')).render(<I18nProvider><ArtifactsView/></I18nProvider>);
`;

test(
  'Results lists the files this session changed, previews the newest and keeps open/reveal for the rest',
  { skip: !existsSync(chromium.executablePath()) },
  async (t) => {
    const bundle = await build({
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
          name: 'vite-assets',
          setup(builder) {
            builder.onResolve({ filter: /\?(?:url|worker)$/ }, (args) => ({
              path: args.path,
              namespace: 'asset',
            }));
            builder.onLoad({ filter: /.*/, namespace: 'asset' }, () => ({
              contents: 'export default class {}',
              loader: 'js',
            }));
          },
        },
      ],
    });
    const browser = await chromium.launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage();
    page.setDefaultTimeout(3000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('https://artifact.test/', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<div id="root" style="height:600px"></div>',
      }),
    );
    await page.goto('https://artifact.test/');
    await page.evaluate(() => localStorage.setItem('kodax-space.languageMode', 'en-US'));
    await page.addScriptTag({ content: bundle.outputFiles[0].text });

    // With no artifact, the newest changed file is previewed in place.
    await page.getByTestId('file-viewer').waitFor();
    const selector = page.getByTestId('artifact-selector');
    assert.equal(
      await selector.locator('optgroup').getAttribute('label'),
      "Files changed during this session's runs",
    );
    assert.deepEqual(await selector.locator('option').allTextContents(), [
      'report.txt · modified',
      'out/deck.bin · new',
    ]);
    await page.getByRole('button', { name: 'Open with default app', exact: true }).first().click();
    await page.waitForFunction("window.calls.some(c=>c.channel==='shell.openFile')");
    assert.deepEqual(
      await page.evaluate("window.calls.find(c=>c.channel==='shell.openFile').input"),
      { path: 'report.txt', projectRoot: '/project' },
    );

    // A file the viewer cannot render still offers open and reveal.
    await selector.selectOption('file:out/deck.bin');
    await page.getByTestId('output-file-unavailable').waitFor();
    await page.getByRole('button', { name: 'Reveal in file manager', exact: true }).click();
    await page.waitForFunction("window.calls.some(c=>c.channel==='shell.revealPath')");
    assert.deepEqual(
      await page.evaluate("window.calls.find(c=>c.channel==='shell.revealPath').input"),
      { path: '/project/out/deck.bin', projectRoot: '/project' },
    );

    // A finished Run re-reads the list; an incomplete list says so.
    await page.evaluate(
      "window.outputFiles=[...window.outputFiles,{path:'/project/c.txt',relPath:'c.txt',change:'created',changedAt:5}];window.handlers['session.outputFiles.changed']({sessionId:'s'})",
    );
    await page.getByText('some changes may be missing', { exact: false }).waitFor();
    assert.equal(await selector.locator('option').count(), 3);
    assert.deepEqual(errors, []);
  },
);
