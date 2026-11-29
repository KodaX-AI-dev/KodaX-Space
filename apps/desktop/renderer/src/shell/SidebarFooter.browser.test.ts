import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright';

// Worst case for width: a three-digit archived count plus an attention badge.
const fixture = `
import React from 'react';import{createRoot}from'react-dom/client';
import{SidebarFooter}from'./SidebarFooter.tsx';import{I18nProvider}from'../i18n/I18nProvider.tsx';
import{useAppStore}from'../store/appStore.ts';
const sessions=Array.from({length:120},(_,i)=>({sessionId:'s'+i,title:'s'+i,surface:'code',projectRoot:'/p',createdAt:1,lastActivityAt:1}));
const sessionFlags=Object.fromEntries(sessions.map((s,i)=>[s.sessionId,{archivedAt:1,unread:i<12}]));
window.kodaxSpace={platform:'win32',rendererReady:()=>{},on:()=>()=>{},invoke:async(channel)=>{
if(channel==='settings.get')return{ok:true,data:{languageMode:window.__lang,effectiveLocale:window.__lang}};
return{ok:false,error:{message:'Unused fixture channel: '+channel}};
}};
useAppStore.setState({projects:[{path:'/p',name:'P',addedAt:1,lastUsedAt:1}],sessions,sessionFlags});
createRoot(document.getElementById('root')).render(<I18nProvider><div id="frame" style={{width:window.__width}}><SidebarFooter onOpenSettings={()=>{}}/></div></I18nProvider>);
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
  });
}

const STYLES = fileURLToPath(new URL('../styles.css', import.meta.url));
const TAILWIND_CONFIG = fileURLToPath(new URL('../../../tailwind.config.cjs', import.meta.url));

async function compiledCss(): Promise<string> {
  const { default: postcss } = await import('postcss');
  const { default: tailwind } = await import('tailwindcss');
  const { readFile } = await import('node:fs/promises');
  const result = await postcss([tailwind(createRequire(import.meta.url)(TAILWIND_CONFIG))]).process(
    (await readFile(STYLES, 'utf8')).replace(/^@import .*$/m, ''),
    { from: STYLES },
  );
  return result.css;
}

interface FooterLayout {
  readonly overflows: readonly string[];
  readonly leavesContentBox: boolean;
  readonly overlap: boolean;
  readonly labelsVisible: boolean;
}

// The app ships no font: Windows falls back to Segoe UI, macOS to the system font and a Linux
// runner to DejaVu Sans, which is about 8% wider. One pixel of letter spacing reproduces that
// width with the fonts of the machine running the test. Chinese labels are narrower and fit from
// the same sidebar width under both.
const LABELS_FIT_FROM = { 'zh-CN': [220, 246], 'en-US': [248, 260] } as const;
const FONTS = [
  { name: 'platform fonts', css: '', enUs: [248, 260] },
  {
    name: 'wide fonts',
    css: '[data-testid="left-sidebar-footer"]{letter-spacing:1px}',
    enUs: [262, 280],
  },
] as const;

test(
  'sidebar footer never clips or overlaps its entries at any sidebar width',
  { skip: !existsSync(chromium.executablePath()) },
  async (t) => {
    const [bundle, css] = await Promise.all([bundleFixture(), compiledCss()]);
    const browser = await chromium.launch({ headless: true });
    t.after(() => browser.close());

    for (const fonts of FONTS) {
      for (const lang of ['en-US', 'zh-CN']) {
        for (const width of [180, 220, 246, 248, 260, 262, 280, 320]) {
          const page = await browser.newPage({ viewport: { width: 800, height: 400 } });
          page.setDefaultTimeout(2500);
          await page.route('https://footer.test/', (route) =>
            route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }),
          );
          await page.goto('https://footer.test/');
          await page.addStyleTag({ content: `${css}\n${fonts.css}` });
          await page.evaluate(
            ([l, w]) => {
              localStorage.setItem('kodax-space.languageMode', l as string);
              Object.assign(window, { __lang: l, __width: w });
            },
            [lang, width] as const,
          );
          await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
          await page.getByTestId('archived-entry').getByRole('img').waitFor();

          const layout: FooterLayout = await page.evaluate(() => {
            const footer = document.querySelector('[data-testid="left-sidebar-footer"]')!;
            const archived = document.querySelector('[data-testid="archived-entry"]')!;
            const settings = document.querySelector('[data-testid="settings-button"]')!;
            // Inline callbacks only: a named function picks up tsx's __name helper in the page.
            const overflows = [footer, archived, settings, ...footer.querySelectorAll('span')]
              .filter((el) => el.scrollWidth > el.clientWidth + 0.5)
              .map((el) => el.getAttribute('data-testid') ?? el.textContent ?? '');
            const style = getComputedStyle(footer);
            const f = footer.getBoundingClientRect();
            const a = archived.getBoundingClientRect();
            const s = settings.getBoundingClientRect();
            const labels = [...footer.querySelectorAll('.sidebar-footer-label')];
            return {
              overflows,
              // Entries that run into the padding look cramped and are one step from clipping.
              leavesContentBox:
                a.left < f.left + parseFloat(style.paddingLeft) - 0.5 ||
                s.right > f.right - parseFloat(style.paddingRight) + 0.5,
              overlap: a.right > s.left || s.right > f.right || a.left < f.left,
              labelsVisible:
                labels.length === 2 && labels.every((l) => l.getClientRects().length > 0),
            };
          });
          const where = `${lang} @ ${width}px, ${fonts.name}`;
          const [hiddenUpTo, visibleFrom] =
            lang === 'en-US' ? fonts.enUs : LABELS_FIT_FROM['zh-CN'];
          assert.deepEqual(layout.overflows, [], `clipped content ${where}`);
          assert.equal(layout.leavesContentBox, false, `entry leaves the content box ${where}`);
          assert.equal(layout.overlap, false, `entries overlap or leave the footer ${where}`);
          if (width <= hiddenUpTo)
            assert.equal(
              layout.labelsVisible,
              false,
              `labels shown although they do not fit ${where}`,
            );
          if (width >= visibleFrom)
            assert.equal(layout.labelsVisible, true, `labels hidden ${where}`);
          await page.close();
        }
      }
    }
  },
);
