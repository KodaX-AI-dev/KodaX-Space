import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const browserPath = [
  chromium.executablePath(),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find(existsSync);
const manifest = JSON.parse(
  readFileSync(
    new URL('../../../../../../extensions/partner-library/manifest.json', import.meta.url),
    'utf8',
  ),
);

test(
  'a task binds its expert and leaves the composer to the user; a deck has its look chosen first',
  { skip: !browserPath },
  async (t) => {
    const fixture = `
import React from 'react';
import {createRoot} from 'react-dom/client';
import {I18nProvider} from '../../i18n/I18nProvider.tsx';
import {useAppStore} from '../../store/appStore.ts';
import {useSurfaceStore} from '../../store/surface.ts';
import {SpaceExtensionsProvider} from '../extensions/SpaceExtensionsProvider.tsx';
import {PartnerExpertProvider} from '../extensions/PartnerExpertProvider.tsx';
import {PartnerConversation} from './PartnerConversation.tsx';
import {requestPartnerSkillDraft} from './partnerSkillDraft.ts';
const manifest=${JSON.stringify(manifest)};
window.calls=[];window.fail=false;window.hold=false;window.release=null;
window.kodaxSpace={platform:'darwin',on:()=>()=>{},invoke:async(channel,input)=>{
 window.calls.push({channel,input});
 if(channel==='space.extensions.list')return {ok:true,data:{extensions:[{id:manifest.id,name:'Library',version:manifest.version,description:'',enabled:true,installedAt:1,expertCount:12,connectorCount:13}]}};
 if(channel==='space.extensions.catalog')return {ok:true,data:{experts:manifest.experts,connectors:manifest.connectors}};
 if(channel==='space.extensions.resolveExpert'){
  if(window.hold)await new Promise(resolve=>{window.release=resolve});
  if(window.fail)return {ok:false,error:{code:'UNAVAILABLE',message:'Expert unavailable'}};
  return {ok:true,data:{expert:{extensionId:manifest.id,extensionVersion:manifest.version,useSkill:input.useSkill,expert:manifest.experts.find(e=>e.id===input.expertId)}}};
 }
 if(channel==='artifact.list')return {ok:true,data:{artifacts:[]}};
 if(channel==='session.listRunning')return {ok:true,data:{peers:[]}};
 if(channel==='slash.discover')return {ok:true,data:{commands:[]}};
 if(channel==='project.fileSearch')return {ok:true,data:{paths:[]}};
 return {ok:false,error:{code:'ERR_TEST_UNAVAILABLE',message:'Fixture did not allow '+channel}};
}};
useSurfaceStore.getState().setSurface('partner');useAppStore.getState().setCurrentProject('/a');useAppStore.getState().setCurrentSession(null);
createRoot(document.getElementById('root')).render(<I18nProvider><SpaceExtensionsProvider><PartnerExpertProvider><button onClick={()=>useAppStore.getState().setCurrentProject('/b')}>换项目</button><button onClick={()=>requestPartnerSkillDraft('补充方法草稿。')}>插入方法草稿</button><PartnerConversation/></PartnerExpertProvider></SpaceExtensionsProvider></I18nProvider>);
`;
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
      define: {
        'import.meta.glob': '__testAssetGlob',
        'import.meta.env': '{}',
        'import.meta.url': '"about:blank"',
      },
      banner: { js: 'const __testAssetGlob = () => ({});' },
      loader: { '.png': 'dataurl', '.svg': 'dataurl', '.css': 'empty' },
      plugins: [
        {
          name: 'vite-asset-environment',
          setup(builder) {
            builder.onResolve({ filter: /\?(?:url|inline|worker)$/ }, (args) => ({
              path: args.path,
              namespace: 'test-asset',
            }));
            builder.onLoad({ filter: /.*/, namespace: 'test-asset' }, (args) => ({
              contents: args.path.endsWith('?worker')
                ? 'export default class TestWorker {}'
                : 'export default "";',
              loader: 'js',
            }));
          },
        },
      ],
    });
    const browser = await chromium.launch({ executablePath: browserPath, headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ locale: 'zh-CN' });
    page.setDefaultTimeout(process.env.CI ? 15_000 : 5000);
    page.on('pageerror', (error) => t.diagnostic(error.message));
    await page.route('**/*', (route) =>
      route.fulfill({ body: '<div id="root"></div>', contentType: 'text/html' }),
    );
    await page.goto('https://starter.test');
    await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
    const kinds = page.getByTestId('partner-kinds');
    const below = page.getByTestId('partner-home-notes');
    const more = page.getByTestId('partner-dock-more');
    const others = page.getByTestId('partner-starter-tasks');
    const picker = page.getByTestId('slide-template-picker');
    const attached = page.getByTestId('slide-template-chip');
    const composer = page.getByTestId('composer-input');
    const kind = (name: string) => kinds.getByRole('button', { name });
    const pressed = (button: ReturnType<typeof kind>) => button.getAttribute('aria-pressed');
    /** Without the page's styles its pictures lie over what is to be pressed. */
    const press = (button: ReturnType<typeof kind>) => button.dispatchEvent('click');
    /** One of those that are kept together in the last thing of the row. */
    const chooseOther = async (name: string): Promise<void> => {
      if ((await others.count()) === 0) await press(more);
      await press(others.getByRole('button', { name }));
    };
    const isNothingChosen = () =>
      page.waitForFunction(
        () => !document.querySelector('[data-testid="partner-kinds"] [aria-pressed="true"]'),
      );
    const lastExpert = async (): Promise<unknown> => {
      const calls = await page.evaluate(() => Reflect.get(window, 'calls'));
      return calls
        .filter((call: { channel: string }) => call.channel === 'space.extensions.resolveExpert')
        .at(-1).input;
    };
    const draftHas = async (text: string): Promise<void> => {
      await page.waitForFunction(
        (value) =>
          document.querySelector('[data-testid="composer-input"]')!.textContent!.includes(value),
        text,
      );
      await below.getByRole('status').waitFor({ state: 'detached' });
    };
    const chip = page.getByTestId('partner-expert-chip');
    const expectExpert = async (id: string | null): Promise<void> => {
      if (id === null) {
        await chip.waitFor({ state: 'detached' });
        return;
      }
      const expert = manifest.experts.find((entry: { id: string }) => entry.id === id);
      assert.deepEqual(await lastExpert(), {
        extensionId: manifest.id,
        expertId: id,
        revision: expert.revision,
        useSkill: Boolean(expert.skillRef),
      });
    };

    // The home names results, not experts.
    await press(more);
    assert.doesNotMatch(
      (await kinds.innerText()) + (await others.innerText()),
      /专家|文档处理|数据分析及可视化/,
    );
    await page.keyboard.press('Escape');

    // What could be asked for stands above the line, which stays empty.
    const example = (text: string) =>
      page.waitForFunction(
        (value) =>
          document
            .querySelector('[data-testid="partner-headline"]')!
            .getAttribute('data-text')!
            .includes(value),
        text,
      );
    for (const [name, id, text] of [
      ['做表格', null, '推广预算表'],
      ['写文档', null, '三季度工作汇报'],
      ['读材料', 'knowledge-synthesis', '比对两版合同'],
      ['整理会议纪要', 'meeting-minutes', '周会的记录'],
      ['做表格', null, '推广预算表'],
    ] as const) {
      if (id === null) await press(kind(name));
      else await chooseOther(name);
      const button = id === null ? kind(name) : more.filter({ hasText: name });
      await button.and(page.locator('[aria-pressed="true"]')).waitFor();
      await page.mouse.move(0, 0);
      await example(text);
      await expectExpert(id);
      assert.equal(await composer.innerText().then((words) => words.trim()), '');
    }
    assert.equal(await kinds.locator('[aria-pressed="true"]').count(), 1);
    // The same again undoes it, and so does taking its expert away.
    await press(kind('做表格'));
    await expectExpert(null);
    assert.equal(await pressed(kind('做表格')), 'false');
    await chooseOther('整理会议纪要');
    await chip.waitFor();
    await chip
      .locator('..')
      .getByRole('button', { name: /移除|取消|清除/ })
      .first()
      .click();
    await expectExpert(null);
    await isNothingChosen();

    // A deck: the request waits while its look is chosen, and is still there when that is given up.
    await press(kind('做 PPT'));
    await kind('做 PPT').and(page.locator('[aria-pressed="true"]')).waitFor();
    await composer.fill('三季度复盘，给董事会看');
    await composer.press('Enter');
    await picker.waitFor();
    assert.equal(await picker.getByRole('radio').count(), 8);
    // Covers are drawn once they come near; the words are on every one of them.
    await picker.getByRole('radio').first().getByText('三季度复盘').first().waitFor();
    await picker.press('Escape');
    await picker.waitFor({ state: 'detached' });
    assert.equal(await composer.innerText(), '三季度复盘，给董事会看');
    // Without a word typed, the example is what is asked for.
    await composer.fill('');
    await composer.press('Enter');
    await picker.getByText('做一份三季度经营复盘', { exact: true }).waitFor();
    await picker.press('Escape');
    // Words that ask for one do, whatever has been chosen; others go straight out.
    await press(kind('做 PPT'));
    await isNothingChosen();
    await composer.fill('做一份年会的 PPT');
    await composer.press('Enter');
    await picker.getByRole('radio', { name: '作品集' }).click();
    // No model is set up here, so it cannot go out; nothing chosen or written may be lost by that.
    await picker.getByRole('button', { name: '就用这份，开始做' }).click();
    await picker.waitFor({ state: 'detached' });
    await attached.waitFor();
    assert.match(await attached.innerText(), /模版：作品集/);
    await draftHas('做一份年会的 PPT');
    await page.getByRole('alert').getByText('暂无已配置服务商').waitFor();
    // Another kind has no use for a template.
    await press(kind('写文档'));
    await attached.waitFor({ state: 'detached' });
    await press(kind('写文档'));
    await isNothingChosen();
    assert.equal(await composer.innerText(), '做一份年会的 PPT');
    // The composer takes focus and places its caret on the next frame.
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    );

    await composer.fill('用户修改过的草稿。');
    await composer.press('End');
    // Without the page's styles its pictures lie over the buttons of the fixture.
    await page.getByRole('button', { name: '插入方法草稿', exact: true }).dispatchEvent('click');
    await draftHas('用户修改过的草稿。补充方法草稿。');
    const before = await composer.innerText();
    await page.evaluate(() => {
      Reflect.set(window, 'fail', true);
    });
    await chooseOther('调研一个主题');
    await below.getByRole('alert').waitFor();
    assert.equal(await composer.innerText(), before);
    await page.evaluate(() => {
      Reflect.set(window, 'fail', false);
      Reflect.set(window, 'hold', true);
    });
    await chooseOther('调研一个主题');
    await page.waitForFunction(() => !!Reflect.get(window, 'release'));
    assert.equal(await kind('写文档').isDisabled(), true);
    await page.getByRole('button', { name: '换项目' }).dispatchEvent('click');
    await page.evaluate(() => Reflect.get(window, 'release')());
    await below.getByRole('status').waitFor({ state: 'detached' });
    assert.equal(await composer.innerText(), before);
    const requests = await page.evaluate(() => Reflect.get(window, 'calls'));
    assert.ok(!requests.some((call: { channel: string }) => call.channel === 'session.send'));
  },
);
