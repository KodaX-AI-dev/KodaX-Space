import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { chromium, type Page } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

async function bundleApp(app: string): Promise<string> {
  const bundle = await build({
    stdin: {
      contents: `
      import React, { useRef, useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import { ComposerEditor } from './ComposerEditor';
      ${app}
      createRoot(document.getElementById('root')).render(<App/>);`,
      loader: 'tsx',
      resolveDir: fileURLToPath(new URL('.', import.meta.url)),
    },
    bundle: true,
    write: false,
    format: 'iife',
    define: { 'process.env.NODE_ENV': '"test"' },
  });
  return bundle.outputFiles[0]!.text;
}

test('composer keeps canonical input through atomic deletion, undo, copy and external restore', async () => {
  const script = await bundleApp(`
      function App() {
        const [value, setValue] = useState('Please inspect ');
        const [readOnly, setReadOnly] = useState(false);
        const ref = useRef(null);
        return <><ComposerEditor ref={ref} value={value} onChange={setValue} onSelectionChange={()=>{}}
          placeholder="Message" readOnly={readOnly} onKeyDown={(event)=>{if(event.key==='Enter' && !event.shiftKey) event.preventDefault();}} onPaste={()=>{}} />
          <button onClick={()=>ref.current.insertToken(15,15,{kind:'file', label:'demo.ts', value:'@src/demo.ts'})}>Insert</button>
          <button onClick={()=>setValue('')}>Clear</button>
          <button onClick={()=>setValue('Please inspect @src/demo.ts ')}>Restore</button>
          <button onClick={()=>setReadOnly((value)=>!value)}>Read only</button>
          <button onClick={()=>ref.current.insertToken(0,0,{kind:'command',label:'/help',value:'/help'})}>Command</button>
          <button onClick={()=>ref.current.insertToken(0,0,{kind:'skill',label:'/review',value:'/skill:review',detail:'/skills/review/SKILL.md'})}>Skill</button>
          <button onClick={()=>setValue('/rev argument')}>Prefix</button>
          <button onClick={()=>ref.current.insertToken(0,4,{kind:'command',label:'/review',value:'/review'})}>Accept command</button>
          <button onClick={()=>ref.current.insertToken(ref.current.value.length,ref.current.value.length,{kind:'file',label:'demo.ts',value:'@tests/demo.ts'})}>Other file</button>
          <output>{value}</output></>;
      }`);
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    if (process.env.COMPOSER_COVERAGE)
      await page.coverage.startJSCoverage({ reportAnonymousScripts: true });
    await page.setContent(
      '<style>.relative{position:relative}.composer-token-details{position:absolute;bottom:100%;background:white}</style><div id="root" style="margin-top:200px"></div>',
    );
    await page.addScriptTag({ content: script });
    await page.getByText('Insert', { exact: true }).click();
    const editor = page.getByRole('textbox');
    await editor.focus();
    assert.equal(await page.locator('output').textContent(), 'Please inspect @src/demo.ts ');
    assert.equal(await editor.locator('[data-composer-token]').textContent(), 'demo.ts');
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('output').textContent(), 'Please inspect @src/demo.ts ');
    await page.keyboard.press('ControlOrMeta+a');
    const copied = await editor.evaluate((element) => {
      const data = new DataTransfer();
      element.dispatchEvent(
        new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }),
      );
      return Object.fromEntries(data.types.map((type) => [type, data.getData(type)]));
    });
    assert.equal(copied['text/plain'], 'Please inspect @src/demo.ts ');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Backspace');
    assert.equal(await page.locator('output').textContent(), 'Please inspect ');
    await page.keyboard.press('ControlOrMeta+z');
    await page.waitForFunction(
      () => document.querySelector('output')?.textContent === 'Please inspect @src/demo.ts ',
    );
    await page.getByText('Clear', { exact: true }).click();
    assert.equal(await editor.textContent(), '');
    await page.getByText('Restore', { exact: true }).click();
    await page.waitForSelector('[data-composer-token]');
    await editor.focus();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Backspace');
    assert.equal(await page.locator('output').textContent(), '');
    await page.keyboard.type('next');
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type('line');
    assert.equal(await page.locator('output').textContent(), 'next\nline');
    await page.getByText('Clear', { exact: true }).click();
    await editor.focus();
    await editor.evaluate((element, formats) => {
      const data = new DataTransfer();
      for (const [type, value] of Object.entries(formats)) data.setData(type, value);
      element.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
      );
    }, copied);
    await page.waitForFunction(
      () => document.querySelector('output')?.textContent === 'Please inspect @src/demo.ts ',
    );
    assert.equal(await page.locator('output').textContent(), 'Please inspect @src/demo.ts ');
    assert.equal(await editor.locator('[data-composer-token]').count(), 1);
    await page.getByText('Read only', { exact: true }).click();
    await editor.focus();
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Delete');
    assert.equal(await page.locator('output').textContent(), 'Please inspect @src/demo.ts ');
    await page.getByText('Read only', { exact: true }).click();
    await editor.focus();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('one two');
    await page.keyboard.press(
      process.platform === 'darwin' ? 'Alt+Backspace' : 'Control+Backspace',
    );
    assert.equal(await page.locator('output').textContent(), 'one ');
    await page.getByText('Clear', { exact: true }).click();
    await page.getByText('Command', { exact: true }).click();
    assert.equal(await page.locator('output').textContent(), '/help ');
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowLeft' : 'Home');
    await page.keyboard.press('Delete');
    assert.equal(await editor.locator('[data-composer-token]').count(), 0);
    await page.getByText('Clear', { exact: true }).click();
    await page.getByText('Skill', { exact: true }).click();
    assert.equal(await editor.locator('[data-composer-token="skill"]').textContent(), 'review');
    assert.equal(await page.locator('output').textContent(), '/skill:review ');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Delete');
    assert.equal(await page.locator('output').textContent(), '/skill:review');
    await page.keyboard.type(' ');
    await page.keyboard.press('Backspace');
    assert.equal(await editor.locator('[data-composer-token="skill"]').count(), 1);
    assert.equal(await page.locator('output').textContent(), '/skill:review');
    await editor.locator('[data-composer-token="skill"]').click();
    await page.getByRole('dialog').waitFor();
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    assert.equal(await editor.locator('[data-composer-token]').count(), 0);
    await page.getByText('Prefix', { exact: true }).click();
    await page.getByText('Accept command', { exact: true }).click();
    assert.equal(await page.locator('output').textContent(), '/review argument');
    await page.getByText('Clear', { exact: true }).click();
    await page.getByText('Insert', { exact: true }).click();
    await page.getByText('Other file', { exact: true }).click();
    assert.deepEqual(await editor.locator('[data-composer-token="file"]').allTextContents(), [
      'src/demo.ts',
      'tests/demo.ts',
    ]);
    assert.equal(await page.locator('output').textContent(), '@src/demo.ts @tests/demo.ts ');
    if (process.env.COMPOSER_COVERAGE) await recordCoverage(page);
  } finally {
    await browser.close();
  }
});

test('composer clears every line on send and maps offsets at trailing line breaks', async () => {
  const script = await bundleApp(`
      function App() {
        const [value, setValue] = useState('');
        return <><ComposerEditor value={value} onChange={setValue} onSelectionChange={()=>{}}
          placeholder="Message" onKeyDown={(event)=>{if(event.key==='Enter' && !event.shiftKey){event.preventDefault(); setValue('');}}} onPaste={()=>{}} />
          <button onClick={()=>setValue('first\\nsecond')}>Inject</button>
          <button onClick={()=>setValue((current)=>current + 'X')}>Append</button>
          <output>{value}</output></>;
      }`);
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent('<div id="root"></div>');
    await page.addScriptTag({ content: script });
    const editor = page.getByRole('textbox');
    const output = page.locator('output');
    const paste = (text: string) =>
      editor.evaluate((element, value) => {
        const data = new DataTransfer();
        data.setData('text/plain', value);
        element.dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
        );
      }, text);
    // The editor reports a change after Lexical commits its update, and React renders it later
    // still, so wait for the draft rather than reading it once right after a synthetic paste.
    const outputIs = (text: string) =>
      page.waitForFunction(
        (value) => document.querySelector('output')?.textContent === value,
        text,
        {
          timeout: 5_000,
        },
      );
    const sendAndExpectEmpty = async (draft: string) => {
      await outputIs(draft);
      await page.keyboard.press('Enter');
      await outputIs('');
      assert.equal(
        await editor.textContent(),
        '',
        `residue after sending ${JSON.stringify(draft)}`,
      );
    };

    await editor.focus();
    await page.keyboard.type('abc');
    await page.keyboard.press('Shift+Enter');
    await sendAndExpectEmpty('abc\n');

    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type('abc');
    await sendAndExpectEmpty('\nabc');

    await page.getByText('Inject', { exact: true }).click();
    await editor.focus();
    // macOS Chromium binds Cmd+Down (not Cmd+End) to move to the document end.
    await page.keyboard.press(
      process.platform === 'darwin' ? 'Meta+ArrowDown' : 'ControlOrMeta+End',
    );
    await page.keyboard.press('Shift+Enter');
    await paste('quote\n\nquestion\n');
    await sendAndExpectEmpty('first\nsecond\nquote\n\nquestion\n');

    await page.keyboard.type('abc');
    await page.keyboard.press('Shift+Enter');
    await page.getByText('Append', { exact: true }).click();
    assert.equal(await output.textContent(), 'abc\nX');
    assert.equal(await editor.textContent(), 'abcX');
  } finally {
    await browser.close();
  }
});

test('composer recovers from a failed update and reports it instead of locking input', async () => {
  const script = await bundleApp(`
      import { $getSelection } from 'lexical';
      window.breakComposer = () => {
        const editor = document.querySelector('[contenteditable]').__lexicalEditor;
        try {
          editor.update(() => {
            // A half-applied update: the selection points at a node that is not in the state.
            const selection = $getSelection();
            selection.anchor.key = 'missing';
            selection.focus.key = 'missing';
          }, { discrete: true });
        } catch (error) {
          window.updateThrew = String(error);
        }
      };
      function App() {
        const [value, setValue] = useState('abc');
        return <><ComposerEditor value={value} onChange={setValue} onSelectionChange={()=>{}}
          placeholder="Message" onKeyDown={()=>{}} onPaste={()=>{}} />
          <output>{value}</output></>;
      }`);
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent('<div id="root"></div>');
    await page.addScriptTag({
      content: `window.reports = [];
        window.kodaxSpace = { invoke: async (channel, input) => {
          window.reports.push({ channel, input });
          return { ok: true, data: { accepted: true } };
        } };`,
    });
    await page.addScriptTag({ content: script });
    const editor = page.getByRole('textbox');
    const outputIs = (text: string) =>
      page.waitForFunction(
        (value) => document.querySelector('output')?.textContent === value,
        text,
        {
          timeout: 5_000,
        },
      );
    await editor.focus();
    await page.evaluate(() => (window as unknown as { breakComposer(): void }).breakComposer());

    // Recovery restores the last committed selection, so place the caret only afterwards.
    await page.keyboard.press('End');
    await page.keyboard.type('d');
    await outputIs('abcd');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Backspace');
    await outputIs('ab');
    const state = await page.evaluate(() => {
      const view = window as unknown as {
        updateThrew?: string;
        reports: Array<{ channel: string; input: { level: string; event: string } }>;
      };
      return { threw: view.updateThrew, reports: view.reports };
    });
    assert.equal(state.threw, undefined);
    assert.equal(state.reports.length, 1);
    assert.equal(state.reports[0]!.channel, 'diagnostics.report');
    assert.equal(state.reports[0]!.input.level, 'error');
    assert.equal(state.reports[0]!.input.event, 'composer.update_failed');
  } finally {
    await browser.close();
  }
});

const HOOKED_APP = `
  window.keys = [];
  function App() {
    const [value, setValue] = useState('');
    const [readOnly, setReadOnly] = useState(false);
    window.setDraft = setValue;
    window.setReadOnly = setReadOnly;
    return <><ComposerEditor value={value} onChange={setValue} onSelectionChange={()=>{}}
      placeholder="Message" readOnly={readOnly} onPaste={()=>{}}
      onKeyDown={(event)=>{window.keys.push(event.key); if(event.key==='Enter') event.preventDefault();}} />
      <output>{value}</output></>;
  }`;

type HookedWindow = {
  keys: string[];
  setDraft(value: string): void;
  setReadOnly(value: boolean): void;
};

async function openHookedComposer(page: Page): Promise<void> {
  await page.setContent('<div id="root"></div>');
  await page.addScriptTag({ content: await bundleApp(HOOKED_APP) });
  await page.getByRole('textbox').focus();
}

function outputIs(page: Page, text: string) {
  return page.waitForFunction(
    (value) => document.querySelector('output')?.textContent === value,
    text,
    { timeout: 5_000 },
  );
}

test('restoring a saved draft into the focused composer keeps a caret for typing', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await openHookedComposer(page);
    await page.keyboard.type('hello');
    // A failed send clears the draft and then puts the same text back while focus stays here.
    await page.evaluate(() => (window as unknown as HookedWindow).setDraft(''));
    await outputIs(page, '');
    await page.evaluate(() => (window as unknown as HookedWindow).setDraft('hello'));
    await outputIs(page, 'hello');
    await page.keyboard.type('!');
    await outputIs(page, 'hello!');
    await page.keyboard.press('Backspace');
    await outputIs(page, 'hello');
  } finally {
    await browser.close();
  }
});

test('a composition the editor never saw end does not swallow keys or leave hidden characters', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await openHookedComposer(page);
    const cdp = await page.context().newCDPSession(page);
    await page.keyboard.type('ab');
    await cdp.send('Input.imeSetComposition', { text: 'ni', selectionStart: 2, selectionEnd: 2 });
    // The composer turns read-only mid-composition (a send starts), so Lexical drops compositionend.
    await page.evaluate(() => (window as unknown as HookedWindow).setReadOnly(true));
    await page.waitForSelector('[contenteditable="false"]');
    await page.evaluate(() => (window as unknown as HookedWindow).setReadOnly(false));
    await page.waitForSelector('[contenteditable="true"]');
    await page.getByRole('textbox').focus();
    await page.keyboard.press('End');
    await page.keyboard.type('x');
    await page.keyboard.press('Enter');
    const state = await page.evaluate(() => ({
      keys: (window as unknown as HookedWindow).keys,
      value: document.querySelector('output')?.textContent ?? '',
    }));
    assert.ok(state.keys.includes('Enter'), JSON.stringify(state));
    assert.ok(!state.value.includes('​'), JSON.stringify(state));
    assert.ok(state.value.endsWith('x'), JSON.stringify(state));
  } finally {
    await browser.close();
  }
});

async function recordCoverage(page: Page): Promise<void> {
  const entries = await page.coverage.stopJSCoverage();
  const report: Record<string, number> = {};
  let total = 0,
    coveredTotal = 0;
  for (const entry of entries) {
    const source = entry.source ?? '';
    const modules = [...source.matchAll(/^ {2}\/\/ (.+)$/gm)];
    const ranges = entry.functions.flatMap((fn) => fn.ranges);
    for (let m = 0; m < modules.length; m++) {
      const name = modules[m]![1]!;
      if (
        !/shell\/(ComposerEditor|ComposerTokenNode|composerEditorProjection|useComposerEditor)\.tsx?$/.test(
          name,
        )
      )
        continue;
      const start = modules[m]!.index!,
        end = modules[m + 1]?.index ?? source.length;
      const points = [
        ...new Set([
          start,
          end,
          ...ranges
            .flatMap((r) => [r.startOffset, r.endOffset])
            .filter((p) => p > start && p < end),
        ]),
      ].sort((a, b) => a - b);
      let covered = 0;
      for (let i = 0; i < points.length - 1; i++) {
        const left = points[i]!,
          right = points[i + 1]!;
        const active = ranges
          .filter((r) => r.startOffset <= left && r.endOffset >= right)
          .sort((a, b) => a.endOffset - a.startOffset - (b.endOffset - b.startOffset))[0];
        if (active?.count) covered += right - left;
      }
      report[name] = Math.round((covered / (end - start)) * 10000) / 100;
      coveredTotal += covered;
      total += end - start;
    }
  }
  report.total = total ? Math.round((coveredTotal / total) * 10000) / 100 : 0;
  await mkdir('artifacts/composer', { recursive: true });
  await writeFile('artifacts/composer/browser-coverage.json', JSON.stringify(report, null, 2));
  assert.ok(report.total >= 80, JSON.stringify(report));
}
