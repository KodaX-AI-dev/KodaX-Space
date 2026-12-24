import assert from 'node:assert/strict';
import { test, expect, type Locator, type Page } from '@playwright/test';
import type { ChannelOutput, IpcResult } from '@kodax-space/space-ipc-schema';
import { launchSpace, type SpaceInstance } from './fixtures.js';

const TEST_ID = `settings-interactions-${Date.now()}`;
const TASK_FOCUS_TOGGLE = 'Auto-focus Task Dock and Review paths';
const CONFIRM_DIALOG = '[role="dialog"][aria-label="Confirm action"]';
const PROVIDER_CARD_TIMEOUT_MS = 20_000;
/** The custom provider form is a sub-view; its breadcrumb is the way back to the list. */
const PROVIDER_LIST = 'Models & providers';

async function invoke<T>(
  space: SpaceInstance,
  name: string,
  input?: unknown,
): Promise<IpcResult<T>> {
  return space.page.evaluate(
    async ({ name, input }) => {
      const bridge = (
        window as unknown as {
          kodaxSpace: { invoke(name: string, input?: unknown): Promise<unknown> };
        }
      ).kodaxSpace;
      return (await bridge.invoke(name, input)) as IpcResult<T>;
    },
    { name, input },
  );
}

const providerList = (space: SpaceInstance) =>
  invoke<ChannelOutput<'provider.list'>>(space, 'provider.list');

type ProviderItem = ChannelOutput<'provider.list'>['providers'][number];

async function listedProvider(space: SpaceInstance, providerId: string): Promise<ProviderItem> {
  const listed = await providerList(space);
  assert.ok(listed.ok, 'real Provider IPC must accept its own output schema');
  const found = listed.data.providers.find((item) => item.id === providerId);
  assert.ok(found, `provider ${providerId} is listed`);
  return found;
}

async function listedCustomProvider(
  space: SpaceInstance,
  displayName: string,
): Promise<ProviderItem> {
  const listed = await providerList(space);
  assert.ok(listed.ok, 'real Provider IPC must accept its own output schema');
  const found = listed.data.providers.find((item) => item.displayName === displayName);
  assert.ok(found, `custom provider ${displayName} is listed`);
  return found;
}

/** Saves a key through the real IPC, the way a CLI login leaves one behind. */
async function saveBuiltInKey(
  space: SpaceInstance,
  providerId: string,
  apiKey: string,
): Promise<void> {
  const current = await listedProvider(space, providerId);
  const saved = await invoke(space, 'provider.setKey', {
    providerId,
    apiKey,
    expected: current.credentialState,
  });
  assert.ok(saved.ok);
}

/** Built-in providers are collapsed accordion rows; their credential actions open in a drawer. */
async function openDrawer(page: Page, providerId: string): Promise<Locator> {
  const card = page.locator(`article[data-provider-id="${providerId}"]`);
  await card.locator('button[aria-expanded]').first().click();
  await expect(card).toHaveAttribute('data-provider-expanded', 'true');
  return card;
}

/** A custom provider row opens its full form instead of a drawer. */
async function openCustomForm(page: Page, name: string): Promise<Locator> {
  await page
    .locator('article', { hasText: name })
    .getByRole('button', { name })
    .click();
  const form = page.getByTestId('provider-subview');
  await expect(form.getByRole('heading', { name, exact: true })).toBeVisible();
  return form;
}

async function openSettings(page: Page): Promise<void> {
  await page.waitForTimeout(2000);
  await page.getByTestId('settings-button').click();
  await expect(settingsDialog(page)).toBeVisible();
}

function settingsDialog(page: Page) {
  return page.getByTestId('settings-workspace');
}

async function openProviders(page: Page): Promise<void> {
  const dialog = settingsDialog(page);
  await dialog.locator('#settings-tab-providers').click();
  await expect(page.locator('#settings-panel-providers')).toBeVisible();
}

async function addCustomProvider(
  page: Page,
  {
    name,
    env,
    model,
    models,
    key,
    setDefault = true,
    protocol = 'openai',
  }: {
    name: string;
    env: string;
    model: string;
    models?: string;
    key?: string;
    setDefault?: boolean;
    protocol?: 'openai' | 'anthropic';
  },
): Promise<void> {
  await page.getByRole('button', { name: 'Add custom' }).click();
  if (protocol === 'anthropic') {
    await page.getByRole('button', { name: 'Anthropic compatible' }).click();
  }
  await page.getByLabel('Display name').fill(name);
  await page
    .getByLabel('Base URL')
    .fill(`https://${env.toLowerCase().replaceAll('_', '-')}.example.com/v1`);
  if (!key) {
    await page.getByRole('button', { name: 'Use environment variable' }).click();
    await page.getByLabel('Environment variable name').fill(env);
  }
  await page.getByLabel('Default model').fill(model);
  if (models) {
    await page.getByLabel('Model list').fill(models);
  }
  if (key) {
    await page.getByPlaceholder('Paste API key').fill(key);
    if (!setDefault) {
      await page.getByLabel('Set as default after saving key').uncheck();
    }
  }
  await page.getByRole('button', { name: 'Add provider' }).click();
  await expect(page.locator('article', { hasText: name })).toBeVisible({
    timeout: PROVIDER_CARD_TIMEOUT_MS,
  });
}

interface InteractiveSnapshot {
  readonly tag: string;
  readonly role: string | null;
  readonly type: string | null;
  readonly name: string;
  readonly id: string;
  readonly disabled: boolean;
}

async function collectSettingsInteractives(page: Page): Promise<readonly InteractiveSnapshot[]> {
  return page.getByTestId('settings-workspace').evaluate((dialog) => {
    const selectors = [
      'button',
      'input',
      'select',
      'textarea',
      'a[href]',
      '[role="button"]',
      '[role="tab"]',
      '[role="checkbox"]',
      '[tabindex]:not([tabindex="-1"])',
    ].join(',');

    function textOf(value: string | null | undefined): string {
      return (value ?? '').replace(/\s+/g, ' ').trim();
    }

    function cssEscape(value: string): string {
      if ('CSS' in window && typeof window.CSS.escape === 'function') {
        return window.CSS.escape(value);
      }
      return value.replace(/["\\]/g, '\\$&');
    }

    function htmlLabel(el: Element): string {
      const id = el.getAttribute('id');
      if (id) {
        const explicit = dialog.querySelector(`label[for="${cssEscape(id)}"]`);
        const explicitText = textOf(explicit?.textContent);
        if (explicitText) return explicitText;
      }
      return textOf(el.closest('label')?.textContent);
    }

    function isVisible(el: Element): boolean {
      const rect = el.getBoundingClientRect();
      const style = window.getComputedStyle(el);
      return (
        rect.width > 0 &&
        rect.height > 0 &&
        style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        !el.closest('[hidden]')
      );
    }

    const seen = new Set<Element>();
    const items: InteractiveSnapshot[] = [];
    for (const el of Array.from(dialog.querySelectorAll(selectors))) {
      if (seen.has(el) || !isVisible(el)) continue;
      seen.add(el);
      const input = el as HTMLInputElement;
      const rawName =
        textOf(el.getAttribute('aria-label')) ||
        htmlLabel(el) ||
        textOf(el.textContent) ||
        textOf(input.placeholder) ||
        textOf(el.getAttribute('title'));
      items.push({
        tag: el.tagName.toLowerCase(),
        role: el.getAttribute('role'),
        type: input.type ?? null,
        name: rawName,
        id: el.getAttribute('id') ?? '',
        disabled: input.disabled === true || el.getAttribute('aria-disabled') === 'true',
      });
    }
    return items;
  });
}

async function expectNamedInteractionSurface(
  page: Page,
  context: string,
  expectedNames: readonly (string | RegExp)[],
): Promise<void> {
  const items = await collectSettingsInteractives(page);
  const unnamed = items.filter((item) => item.name.length === 0);
  expect(unnamed, `${context} has unnamed interactive controls`).toEqual([]);

  for (const expected of expectedNames) {
    const found = items.some((item) =>
      typeof expected === 'string' ? item.name.includes(expected) : expected.test(item.name),
    );
    expect(found, `${context} is missing interactive control ${String(expected)}`).toBe(true);
  }
}

test('Settings preferences controls are keyboardable, minimal, and persist edits', async () => {
  const space = await launchSpace(`${TEST_ID}-preferences`);
  try {
    const { page } = space;
    await openSettings(page);
    const dialog = settingsDialog(page);

    const workspaceInput = dialog.getByLabel('Default workspace');
    const saveWorkspace = dialog.getByRole('button', { name: 'Save workspace' });
    await expect(workspaceInput).toBeVisible();
    await expect(saveWorkspace).toBeDisabled();

    await workspaceInput.fill('');
    await expect(saveWorkspace).toBeEnabled();
    await saveWorkspace.click();
    await expect(page.getByText('Path cannot be empty.')).toBeVisible();

    const pickedWorkspace = `${space.testDataDir}\\picked-workspace`;
    await space.app.evaluate(async ({ dialog }, selectedPath) => {
      const patchedDialog = dialog as unknown as {
        showOpenDialog: () => Promise<{ canceled: boolean; filePaths: string[] }>;
      };
      patchedDialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [selectedPath as string],
      });
    }, pickedWorkspace);
    await dialog.getByRole('button', { name: 'Browse' }).click();
    await expect(workspaceInput).toHaveValue(pickedWorkspace);
    await saveWorkspace.click();
    await expect(dialog.getByText('Saved', { exact: true })).toBeVisible();

    const smartToggle = dialog.getByLabel(TASK_FOCUS_TOGGLE);
    await smartToggle.uncheck();
    await expect(smartToggle).not.toBeChecked();
    await smartToggle.check();
    await expect(smartToggle).toBeChecked();

    // KodaX 0.7.58 removed host-side natural-language workflow auto-start, so the
    // invocation-mode buttons (Off/Confirm/Auto) no longer exist — only the runtime
    // caps under "Advanced limits" remain (expanded by default).
    await dialog.locator('#settings-tab-context').click();
    const advanced = dialog.getByRole('button', { name: 'Advanced limits' });
    await expect(advanced).toHaveAttribute('aria-expanded', 'true');
    await advanced.click();
    await expect(advanced).toHaveAttribute('aria-expanded', 'false');
    await advanced.click();
    await expect(advanced).toHaveAttribute('aria-expanded', 'true');

    await dialog.getByLabel('Max agents').fill('999');
    await page.keyboard.press('Enter');
    await expect(dialog.getByLabel('Max agents')).toHaveValue('64');

    await dialog.getByLabel('Max concurrency').fill('999');
    await page.keyboard.press('Enter');
    await expect(dialog.getByLabel('Max concurrency')).toHaveValue('16');

    // Token-budget HARD ceiling is 100,000,000 (0 = unlimited default); a value
    // above it clamps down to the ceiling.
    await dialog.getByLabel('Token budget').fill('999999999');
    await page.keyboard.press('Enter');
    await expect(dialog.getByLabel('Token budget')).toHaveValue('100000000');
  } finally {
    await space.close();
  }
});

test('Settings interactive inventory has no unnamed controls across dynamic states', async () => {
  const space = await launchSpace(`${TEST_ID}-inventory`);
  try {
    const { page } = space;
    await openSettings(page);

    await expectNamedInteractionSurface(page, 'preferences panel', [
      'General',
      'Models & providers',
      'Close settings',
      'Default workspace',
      'Browse',
      'Save workspace',
      TASK_FOCUS_TOGGLE,
    ]);

    await settingsDialog(page).locator('#settings-tab-context').click();
    // The policy arrives asynchronously after the Context panel mounts.
    await expect(settingsDialog(page).getByLabel('Max agents')).toBeVisible();
    await expectNamedInteractionSurface(page, 'preferences advanced limits', [
      'Max agents',
      'Max concurrency',
      'Token budget',
    ]);

    await openProviders(page);
    await expectNamedInteractionSurface(page, 'providers list', [
      'Refresh',
      'Add custom',
      'Search providers',
    ]);

    await page.getByRole('button', { name: 'Add custom' }).click();
    await expectNamedInteractionSurface(page, 'custom provider form', [
      PROVIDER_LIST,
      'Display name',
      'OpenAI compatible',
      'Anthropic compatible',
      'Chat Completions',
      'Responses API',
      'Base URL',
      'Paste API key',
      'Use environment variable',
      'Default model',
      'Model list',
      'Fast tier model',
      'Deep tier model',
      'API key',
      'Show API key',
      'Set as default after saving key',
      'Add provider',
      'Cancel',
    ]);
    // The advanced settings stay folded until the reader asks for them.
    const advanced = page.getByText('Advanced settings', { exact: true });
    await advanced.click();
    await expectNamedInteractionSurface(page, 'custom provider advanced settings', [
      'Skip URL safety checks',
      'This model has no thinking capability',
      'Effort rungs (comma-separated)',
      'Default effort',
    ]);
    await advanced.click();

    await page.getByLabel('Display name').fill('Inventory Gateway');
    await page.getByLabel('Base URL').fill('https://inventory-gateway-api-key.example.com/v1');
    await page.getByRole('button', { name: 'Use environment variable' }).click();
    await page.getByLabel('Environment variable name').fill('INVENTORY_GATEWAY_API_KEY');
    await page.getByLabel('Default model').fill('inventory-model');
    await page.getByRole('button', { name: 'Add provider' }).click();
    const card = page.locator('article', { hasText: 'Inventory Gateway' });
    await expect(card).toBeVisible({ timeout: PROVIDER_CARD_TIMEOUT_MS });
    await openCustomForm(page, 'Inventory Gateway');
    // An environment source without a value opens on the key mode, ready to take a key.
    await expectNamedInteractionSurface(page, 'custom provider edit form', [
      PROVIDER_LIST,
      'Paste API key',
      'Use environment variable',
      'API key',
      'Show API key',
      'Test',
      'Delete',
      'Save provider',
      'Cancel',
    ]);
  } finally {
    await space.close();
  }
});

test('Settings language switch localizes provider settings and custom form', async () => {
  const space = await launchSpace(`${TEST_ID}-language-switch`);
  try {
    const { page } = space;
    await openSettings(page);

    await page.getByRole('button', { name: '简体中文' }).click();
    await expect(page.getByRole('tab', { name: '常规' })).toBeVisible();

    await page.getByRole('tab', { name: '模型与服务商' }).click();
    await expect(page.locator('#settings-panel-providers')).toBeVisible();
    // The KPI strip and the status filter share the "configured" label.
    await expect(page.getByText('已配置', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('密钥存储', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: '添加自定义' }).click();
    await expect(page.getByRole('heading', { name: '添加自定义服务商' })).toBeVisible();
    await expect(page.getByText('凭证来源', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '粘贴 API Key' })).toBeVisible();
    await expect(page.getByRole('button', { name: '使用环境变量', exact: true })).toBeVisible();
    await expect(page.getByText('默认模型', { exact: true })).toBeVisible();
    await expect(page.getByText('模型列表', { exact: true })).toBeVisible();
    await expect(page.getByText('Model aliases')).toHaveCount(0);
  } finally {
    await space.close();
  }
});

test('Settings providers toolbar and custom form stay compact but complete', async () => {
  const space = await launchSpace(`${TEST_ID}-provider-form`);
  try {
    const { page } = space;
    await openSettings(page);
    await openProviders(page);
    const providersPanel = page.locator('#settings-panel-providers');

    await providersPanel.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(
      providersPanel.getByRole('button', { name: 'Refresh', exact: true }),
    ).toBeEnabled();

    await page.getByRole('button', { name: 'Add custom' }).click();
    await expect(page.getByRole('heading', { name: 'Add custom provider' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add provider' })).toBeDisabled();
    await page.getByRole('button', { name: PROVIDER_LIST }).click();
    await expect(page.getByRole('heading', { name: 'Add custom provider' })).toHaveCount(0);

    await page.getByRole('button', { name: 'Add custom' }).click();
    await page.getByLabel('Display name').fill('Escape Draft Gateway');
    await page.keyboard.press('Escape');
    const confirm = page.locator(CONFIRM_DIALOG);
    await confirm.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByLabel('Display name')).toHaveValue('Escape Draft Gateway');
    await page.keyboard.press('Escape');
    await confirm.getByRole('button', { name: 'Discard' }).click();
    await expect(page.locator('#settings-modal-title')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Add custom provider' })).toHaveCount(0);

    await page.getByRole('button', { name: 'Add custom' }).click();
    await expect(page.getByRole('button', { name: 'OpenAI compatible' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.getByRole('button', { name: 'Anthropic compatible' }).click();
    await expect(page.getByRole('button', { name: 'Anthropic compatible' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    const defaultCheckbox = page.getByLabel('Set as default after saving key');
    await expect(defaultCheckbox).toBeDisabled();
    const keyInput = page.getByPlaceholder('Paste API key');
    await keyInput.fill('sk-toolbar-test');
    await expect(defaultCheckbox).toBeEnabled();
    await expect(keyInput).toHaveAttribute('type', 'password');
    await page.getByRole('button', { name: 'Show API key' }).click();
    await expect(keyInput).toHaveAttribute('type', 'text');
    await page.getByRole('button', { name: 'Hide API key' }).click();
    await expect(keyInput).toHaveAttribute('type', 'password');
    await page.getByRole('button', { name: 'Cancel' }).click();
    await confirm.getByRole('button', { name: 'Discard' }).click();
    await expect(page.getByRole('heading', { name: 'Add custom provider' })).toHaveCount(0);

    await addCustomProvider(page, {
      name: 'Searchable Gateway',
      env: 'SEARCHABLE_GATEWAY_API_KEY',
      model: 'search-model',
      models: 'search-model, search-model-fast',
      key: 'sk-searchable',
      setDefault: false,
    });
    const addedModels = await page.evaluate(async () => {
      type ProviderListResult = {
        ok: boolean;
        data?: { providers: Array<{ displayName: string; models?: string[] }> };
      };
      const bridge = (
        window as unknown as {
          kodaxSpace: { invoke: (name: string, input: unknown) => Promise<unknown> };
        }
      ).kodaxSpace;
      const list = (await bridge.invoke('provider.list', undefined)) as ProviderListResult;
      return list.data?.providers.find((p) => p.displayName === 'Searchable Gateway')?.models ?? [];
    });
    expect(addedModels).toEqual(['search-model', 'search-model-fast']);

    const search = page.getByRole('searchbox', { name: 'Search providers' });
    await search.fill('Searchable Gateway');
    await expect(page.locator('article', { hasText: 'Searchable Gateway' })).toBeVisible();
    await search.fill('definitely-no-provider');
    await expect(page.getByText('No custom providers match the search.')).toBeVisible();
    await search.fill('');
    await expect(page.locator('article', { hasText: 'Searchable Gateway' })).toBeVisible();
  } finally {
    await space.close();
  }
});

test('Custom provider form failures remain clear and non-destructive', async () => {
  const space = await launchSpace(`${TEST_ID}-form-errors`);
  try {
    const { page } = space;
    await openSettings(page);
    await openProviders(page);

    await page.getByRole('button', { name: 'Add custom' }).click();
    await page.getByLabel('Display name').fill('Invalid Gateway');
    await page.getByLabel('Base URL').fill('http://invalid.example.com/v1');
    await page.getByRole('button', { name: 'Use environment variable' }).click();
    await page.getByLabel('Environment variable name').fill('INVALID_GATEWAY_API_KEY');
    await page.getByLabel('Default model').fill('invalid-model');
    await expect(page.getByRole('button', { name: 'Add provider' })).toBeEnabled();
    await page.getByRole('button', { name: 'Add provider' }).click();
    await expect(page.getByText('SCHEMA_INVALID')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Add custom provider' })).toBeVisible();
    await expect(page.getByLabel('Display name')).toHaveValue('Invalid Gateway');

    await page.getByLabel('Base URL').fill('https://invalid.example.com/v1');
    await page.getByLabel('Environment variable name').fill('PATH');
    await page.getByRole('button', { name: 'Add provider' }).click();
    await expect(page.getByText('apiKeyEnv "PATH" is reserved')).toBeVisible();
    await expect(page.locator('article', { hasText: 'Invalid Gateway' })).toHaveCount(0);
  } finally {
    await space.close();
  }
});

test('Built-in provider drawers switch defaults, choose model tiers, and save or remove keys', async () => {
  const space = await launchSpace(`${TEST_ID}-builtin-drawers`);
  try {
    const { page } = space;
    await saveBuiltInKey(space, 'anthropic', 'sk-anthropic');
    await saveBuiltInKey(space, 'openai', 'sk-openai');
    await openSettings(page);
    await openProviders(page);

    // The default moves to whichever configured provider asks for it.
    const before = (await providerList(space)).data?.defaultProviderId;
    const target = before === 'openai' ? 'anthropic' : 'openai';
    const other = target === 'openai' ? 'anthropic' : 'openai';
    const card = await openDrawer(page, target);
    await card.getByRole('button', { name: 'Set default', exact: true }).click();
    await expect(card.getByText('Default', { exact: true })).toBeVisible();
    await expect(
      page.locator(`article[data-provider-id="${other}"]`).getByText('Default', { exact: true }),
    ).toHaveCount(0);

    // The listbox can include a recommendation badge alongside the model id.
    const fastTier = card.getByRole('combobox', { name: /Fast tier$/ });
    const fastModel = (await listedProvider(space, target)).models?.[0];
    assert.ok(fastModel, 'the provider lists a model for the fast tier');
    await fastTier.click();
    await card.getByRole('option').getByText(fastModel, { exact: true }).click();
    await expect(card.getByText('Saved', { exact: true })).toBeVisible();
    expect((await listedProvider(space, target)).fastModel).toBe(fastModel);

    await space.app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('provider.test');
      ipcMain.handle('provider.test', async () => {
        await new Promise((resolve) => setTimeout(resolve, 350));
        return { ok: true, data: { ok: true, latencyMs: 24 } };
      });
    });
    await card.getByRole('button', { name: 'Test', exact: true }).click();
    await expect(card.getByRole('button', { name: 'Test', exact: true })).toBeDisabled();
    await expect(card.getByText('Connection OK in 24ms')).toBeVisible();

    // The key field reveals on request and only saves a non-empty draft.
    const key = card.getByLabel(/^API key/);
    await expect(card.getByRole('button', { name: 'Save key', exact: true })).toBeDisabled();
    await key.fill('sk-replaced');
    await expect(key).toHaveAttribute('type', 'password');
    await card.getByRole('button', { name: 'Show key', exact: true }).click();
    await expect(key).toHaveAttribute('type', 'text');
    const revision = (await listedProvider(space, target)).credentialState?.revision;
    await card.getByRole('button', { name: 'Save key', exact: true }).click();
    await expect
      .poll(async () => (await listedProvider(space, target)).credentialState?.revision)
      .not.toBe(revision);

    // Removing the key drops the default claim with it.
    await card.getByRole('button', { name: 'Remove key', exact: true }).click();
    await page.locator(CONFIRM_DIALOG).getByRole('button', { name: 'Remove key' }).click();
    await expect(card.getByRole('button', { name: 'Remove key', exact: true })).toHaveCount(0);
    await expect(card.getByRole('button', { name: 'Set default', exact: true })).toHaveCount(0);
    await expect(card.getByText('API key needed', { exact: true })).toBeVisible();
  } finally {
    await space.close();
  }
});

test('Custom providers edit their key, test their connection and delete from the provider form', async () => {
  const space = await launchSpace(`${TEST_ID}-custom-form`);
  try {
    const { page } = space;
    await openSettings(page);
    await openProviders(page);

    await addCustomProvider(page, {
      name: 'Alpha Gateway',
      env: 'ALPHA_GATEWAY_API_KEY',
      model: 'alpha-model',
      key: 'sk-alpha',
    });
    await addCustomProvider(page, {
      name: 'Beta Gateway',
      env: 'BETA_GATEWAY_API_KEY',
      model: 'beta-model',
      key: 'sk-beta',
      setDefault: false,
    });
    const beta = page.locator('article', { hasText: 'Beta Gateway' });
    // Rows carry the default badge; the actions live in the form a row opens.
    await expect(
      page.locator('article', { hasText: 'Alpha Gateway' }).getByText('Default', { exact: true }),
    ).toBeVisible();
    await expect(beta.getByText('Default', { exact: true })).toHaveCount(0);

    await space.app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('provider.test');
      ipcMain.handle('provider.test', async () => {
        await new Promise((resolve) => setTimeout(resolve, 350));
        return { ok: true, data: { ok: true, latencyMs: 24 } };
      });
    });
    const revision = async () =>
      (await listedCustomProvider(space, 'Beta Gateway')).credentialState?.revision;
    let form = await openCustomForm(page, 'Beta Gateway');
    await form.getByRole('button', { name: 'Test', exact: true }).click();
    await expect(form.getByRole('button', { name: 'Test', exact: true })).toBeDisabled();
    await expect(form.getByText('Connection OK in 24ms')).toBeVisible();

    // A cancelled edit keeps the saved key.
    const kept = await revision();
    const betaKey = form.getByLabel(/^API key/);
    await betaKey.fill('sk-beta-new');
    await expect(betaKey).toHaveAttribute('type', 'password');
    await form.getByRole('button', { name: 'Show API key' }).click();
    await expect(betaKey).toHaveAttribute('type', 'text');
    await form.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.locator(CONFIRM_DIALOG).getByRole('button', { name: 'Discard' }).click();
    await expect(page.getByTestId('provider-subview')).toHaveCount(0);
    expect(await revision()).toBe(kept);

    form = await openCustomForm(page, 'Beta Gateway');
    await form.getByLabel(/^API key/).fill('sk-beta-new');
    await form.getByRole('button', { name: 'Save provider' }).click();
    await expect(page.getByTestId('provider-subview')).toHaveCount(0);
    await expect.poll(revision).not.toBe(kept);
    await expect(beta.getByText('Configured', { exact: true })).toBeVisible();

    // Back on the environment source, the stored key is removed with the save.
    form = await openCustomForm(page, 'Beta Gateway');
    await form.getByRole('button', { name: 'Use environment variable' }).click();
    await form.getByLabel('Environment variable name').fill('BETA_GATEWAY_API_KEY');
    await form.getByRole('button', { name: 'Save provider' }).click();
    await expect(page.getByTestId('provider-subview')).toHaveCount(0);
    await expect(beta.getByText('API key needed', { exact: true })).toBeVisible();

    // Delete uses the in-app ConfirmDialog. Cancel keeps the provider; Delete removes the row.
    form = await openCustomForm(page, 'Beta Gateway');
    await form.getByRole('button', { name: 'Delete', exact: true }).click();
    const betaConfirm = page.locator(CONFIRM_DIALOG);
    await expect(betaConfirm).toContainText('Delete custom provider "Beta Gateway"');
    await betaConfirm.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByTestId('provider-subview')).toBeVisible();
    await page
      .getByTestId('provider-subview')
      .getByRole('button', { name: 'Delete', exact: true })
      .click();
    await page.locator(CONFIRM_DIALOG).getByRole('button', { name: 'Delete' }).click();
    await expect(beta).toHaveCount(0);
    await expect(page.getByTestId('provider-subview')).toHaveCount(0);
  } finally {
    await space.close();
  }
});

test('The custom provider form saves a key on Enter, reports a failed test and clears the default with the key', async () => {
  const space = await launchSpace(`${TEST_ID}-custom-form-edges`);
  try {
    const { page } = space;
    await openSettings(page);
    await openProviders(page);

    await addCustomProvider(page, {
      name: 'Gamma Gateway',
      env: 'GAMMA_GATEWAY_API_KEY',
      model: 'gamma-model',
      key: undefined,
      setDefault: false,
    });
    // An environment source without a value leaves the provider unconfigured.
    const gamma = page.locator('article', { hasText: 'Gamma Gateway' });
    await expect(gamma.getByText('API key needed', { exact: true })).toBeVisible();
    await expect(gamma.getByRole('button', { name: 'Test', exact: true })).toHaveCount(0);

    // Enter inside the form saves: the key replaces the environment source.
    await gamma.getByRole('button', { name: 'Configure', exact: true }).click();
    const subview = page.getByTestId('provider-subview');
    await expect(
      subview.getByRole('heading', { name: 'Gamma Gateway', exact: true }),
    ).toBeVisible();
    await subview.getByRole('button', { name: 'Paste API key', exact: true }).click();
    await subview.getByLabel(/^API key/).fill('sk-gamma');
    await page.keyboard.press('Enter');
    await expect(subview).toHaveCount(0);
    await expect(gamma.getByText('Configured', { exact: true })).toBeVisible();

    // The model picker grants defaults outside Settings; an open list learns of it on Refresh.
    const gammaId = (await listedCustomProvider(space, 'Gamma Gateway')).id;
    assert.ok((await invoke(space, 'provider.setDefault', { providerId: gammaId })).ok);
    await page
      .locator('#settings-panel-providers')
      .getByRole('button', { name: 'Refresh' })
      .click();
    await expect(gamma.getByText('Default', { exact: true })).toBeVisible();

    await space.app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('provider.test');
      ipcMain.handle('provider.test', async () => {
        await new Promise((resolve) => setTimeout(resolve, 300));
        return { ok: true, data: { ok: false, error: 'network error' } };
      });
    });
    const form = await openCustomForm(page, 'Gamma Gateway');
    await form.getByRole('button', { name: 'Test', exact: true }).click();
    await expect(form.getByRole('button', { name: 'Test', exact: true })).toBeDisabled();
    await expect(form.getByText('network error')).toBeVisible();

    // Returning to the environment source removes the key, and the default with it.
    await form.getByRole('button', { name: 'Use environment variable' }).click();
    await form.getByLabel('Environment variable name').fill('GAMMA_GATEWAY_API_KEY');
    await form.getByRole('button', { name: 'Save provider' }).click();
    await expect(subview).toHaveCount(0);
    await expect(gamma.getByText('API key needed', { exact: true })).toBeVisible();
    await expect(gamma.getByText('Default', { exact: true })).toHaveCount(0);
    await expect.poll(async () => (await providerList(space)).data?.defaultProviderId).toBeNull();
    await expect(page.getByRole('group', { name: /Default: None\./ })).toBeVisible();

    const deletion = await openCustomForm(page, 'Gamma Gateway');
    await deletion.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.locator(CONFIRM_DIALOG).getByRole('button', { name: 'Delete' }).click();
    await expect(page.locator('article', { hasText: 'Gamma Gateway' })).toHaveCount(0);
  } finally {
    await space.close();
  }
});

test('Settings workspace close controls are predictable and non-destructive', async () => {
  const space = await launchSpace(`${TEST_ID}-close-controls`);
  try {
    const { page } = space;
    await openSettings(page);
    await page.locator('#settings-modal-title').click();
    await expect(page.locator('#settings-modal-title')).toBeVisible();

    await page.getByRole('button', { name: 'Close settings' }).click();
    await expect(page.locator('#settings-modal-title')).toHaveCount(0);

    await page.getByTestId('settings-button').click();
    await expect(page.locator('#settings-modal-title')).toBeVisible();
    await page.locator('#settings-modal-title').click();
    await expect(page.locator('#settings-modal-title')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#settings-modal-title')).toHaveCount(0);
  } finally {
    await space.close();
  }
});
