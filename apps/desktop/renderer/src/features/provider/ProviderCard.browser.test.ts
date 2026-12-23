import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright';

test(
  'ProviderCard supports full-row click expansion, recommended fast model one-click apply, and searchable select for >=6 models',
  { skip: !existsSync(chromium.executablePath()) },
  async (t) => {
    const bundle = await build({
      stdin: {
        contents: `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { ProviderCard } from './ProviderCard.tsx';
import { I18nProvider } from '../../i18n/I18nProvider.tsx';

window.tierUpdates = [];
window.customEdits = [];
window.kodaxSpace = {
  invoke: async (channel, input) => {
    if (channel === 'settings.get') {
      return { ok: true, data: { languageMode: 'en-US', effectiveLocale: 'en-US' } };
    }
    if (channel === 'provider.setModelTiers') {
      window.tierUpdates.push(input);
      return { ok: true, data: { ok: true, fastModel: input.fastModel ?? undefined, deepModel: input.deepModel ?? undefined } };
    }
    return { ok: true, data: {} };
  },
  on: () => () => {},
};

const builtinProvider = {
  id: 'zhipu-coding',
  displayName: 'Zhipu Coding Plan',
  apiKeyEnv: 'ZHIPU_CODING_API_KEY',
  protocol: 'anthropic',
  defaultModel: 'glm-5.3',
  models: ['glm-5.4', 'glm-5.3', 'glm-5.3-highspeed', 'glm-5.3-flash', 'glm-5.2', 'glm-5-turbo', 'glm-4.7'],
  configured: true,
  configuredSource: 'file',
  isDefault: true,
  isCustom: false,
};

const customProvider = {
  id: 'selfDGX',
  displayName: 'selfDGX',
  apiKeyEnv: 'SELFDGX_API_KEY',
  protocol: 'openai',
  defaultModel: 'swift-qwen4-35b-a3b-basalt',
  configured: true,
  configuredSource: 'file',
  isDefault: false,
  isCustom: true,
  baseUrl: 'https://dgx.local/v1',
};

createRoot(document.getElementById('root')).render(
  <I18nProvider>
    <div>
      <ProviderCard provider={builtinProvider} onChanged={async () => {}} onEditCustom={() => {}} externallyEditing={false} />
      <ProviderCard provider={customProvider} onChanged={async () => {}} onEditCustom={(p) => window.customEdits.push(p.id)} externallyEditing={false} />
    </div>
  </I18nProvider>,
);`,
        resolveDir: fileURLToPath(new URL('.', import.meta.url)),
        loader: 'tsx',
      },
      bundle: true,
      write: false,
      format: 'iife',
      platform: 'browser',
      jsx: 'automatic',
      loader: { '.css': 'empty' },
      define: { 'process.env.NODE_ENV': '"production"' },
      logLevel: 'silent',
    });

    const browser = await chromium.launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.setDefaultTimeout(3000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('http://localhost/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }),
    );
    await page.goto('http://localhost/');
    await page.addScriptTag({ content: bundle.outputFiles[0].text });

    // 1. Clicking the middle model text column on a custom provider row opens edit mode.
    await page.getByText('swift-qwen4-35b-a3b-basalt').click();
    assert.deepEqual(await page.evaluate('window.customEdits'), ['selfDGX']);

    // 2. Clicking the middle model text column on a built-in provider row expands its detail drawer.
    await page.locator('[data-provider-id="zhipu-coding"]').getByText('glm-5.3').click();
    await page.locator('[data-provider-id="zhipu-coding"][data-provider-expanded="true"]').waitFor();

    // 3. SearchableSelect opens search input for >= 6 models and filters correctly.
    await page.getByRole('combobox', { name: /Zhipu Coding Plan Fast tier/i }).click();
    const searchInput = page.getByPlaceholder('Search models...');
    await searchInput.waitFor();
    await searchInput.fill('flash');
    assert.equal(await page.getByRole('option', { name: /glm-5\.3-flash/ }).count(), 1);
    await searchInput.press('Escape');

    // 4. One-click "Use recommended (glm-5.3-flash)" applies the fast tier immediately.
    await page.getByRole('button', { name: 'Use recommended (glm-5.3-flash)' }).click();
    await page.waitForFunction('window.tierUpdates.length === 1');
    assert.deepEqual(await page.evaluate('window.tierUpdates'), [
      { providerId: 'zhipu-coding', fastModel: 'glm-5.3-flash', deepModel: null },
    ]);
    assert.deepEqual(errors, []);
  },
);
