import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright';

test(
  'execution status surfaces real deviations (work-mode mismatch or reasoning fallback) and stays silent for normal runs or foreign runs',
  { skip: !existsSync(chromium.executablePath()) },
  async (t) => {
    const bundle = await build({
      stdin: {
        contents: `
import React from 'react'; import {createRoot} from 'react-dom/client';
import {ExecutionFactsIndicator} from './ExecutionFactsIndicator.tsx';
import {useAppStore} from '../store/appStore.ts';
import {replaceProductSessionView} from '../store/productSessionView.ts';
import {I18nProvider} from '../i18n/I18nProvider.tsx';
window.kodaxSpace={invoke:async()=>({ok:true,data:{languageMode:'en-US',effectiveLocale:'en-US'}})};
window.renderFacts=({runWorkMode,sessionWorkMode,reasoningRunId,requestedEffort,sentEffort,fallbacks})=>{
 useAppStore.setState({
  currentSessionId:'s',
  sessions:[{sessionId:'s',workMode:'coding'}],
  liveProjectionBySession:{
   s:{
    settings: sessionWorkMode ? {revision:1,value:{workMode:sessionWorkMode}} : undefined,
    activeRun:{
     runId:'r',
     phase:'running',
     ...(runWorkMode?{workMode:runWorkMode,effectiveConfig:{workMode:runWorkMode,toolScope:['bash']}}:{})
    }
   }
  }
 });
 replaceProductSessionView({
  sessionId:'s',
  runtimeId:'h',
  epoch:'e1',
  revision:(window.revision=(window.revision||0)+1),
  items:[],
  ...(reasoningRunId ? {
   activity:{
    runId:reasoningRunId,
    reasoning:{
     provider:'p',
     model:'m',
     requestedEffort:requestedEffort??'high',
     ...(sentEffort!==undefined?{sentEffort}:{}),
     verified:false,
     fallbacks:fallbacks??[]
    }
   }
  } : {})
 });
};
window.renderFacts({runWorkMode:'agent',sessionWorkMode:'coding',reasoningRunId:'r',requestedEffort:'high',sentEffort:'low',fallbacks:[{effort:'low',reason:'unsupported-effort'}]});
createRoot(document.getElementById('root')).render(<I18nProvider><ExecutionFactsIndicator/></I18nProvider>);`,
        resolveDir: fileURLToPath(new URL('.', import.meta.url)),
        loader: 'tsx',
      },
      bundle: true,
      write: false,
      format: 'iife',
      platform: 'browser',
      jsx: 'automatic',
      define: { 'process.env.NODE_ENV': '"production"' },
      logLevel: 'silent',
    });
    const browser = await chromium.launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('http://fixture.test/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }),
    );
    await page.goto('http://fixture.test/');
    await page.addScriptTag({ content: bundle.outputFiles[0].text });

    // 1. Both a work-mode mismatch AND a reasoning fallback are shown clearly with localized labels.
    const label = page.getByTestId('execution-facts');
    await label.waitFor();
    assert.equal(await label.textContent(), 'Agent · High → Low');
    assert.match((await label.getAttribute('title')) ?? '', /server unverified/);
    assert.match((await label.getAttribute('title')) ?? '', /Effort rejected/);

    // 2. Normal matching run (max → max, same workMode) stays silent instead of showing "unknown" or "max → max".
    await page.evaluate(
      `window.renderFacts({runWorkMode:'coding',sessionWorkMode:'coding',reasoningRunId:'r',requestedEffort:'max',sentEffort:'max',fallbacks:[]})`,
    );
    await page.waitForFunction(
      () => document.querySelector('[data-testid="execution-facts"]') === null,
    );

    // 3. Unset workMode and waiting_model (reasoning cleared) stays silent instead of flashing "unknown".
    await page.evaluate(`window.renderFacts({sessionWorkMode:'coding'})`);
    assert.equal(await page.locator('[data-testid="execution-facts"]').count(), 0);

    // 4. Another Run's reasoning fallback is ignored and never leaks into the active Run.
    await page.evaluate(
      `window.renderFacts({runWorkMode:'coding',sessionWorkMode:'coding',reasoningRunId:'other',requestedEffort:'max',sentEffort:'low',fallbacks:[{reason:'unsupported-effort'}]})`,
    );
    assert.equal(await page.locator('[data-testid="execution-facts"]').count(), 0);

    // 5. Fallback alone (when workMode matches) shows only the effort transition without "unknown".
    await page.evaluate(
      `window.renderFacts({runWorkMode:'coding',sessionWorkMode:'coding',reasoningRunId:'r',requestedEffort:'max',sentEffort:undefined,fallbacks:[{reason:'unsupported-parameter'}]})`,
    );
    await label.waitFor();
    assert.equal(await label.textContent(), 'Max → no reasoning control');

    assert.deepEqual(errors, []);
  },
);
