import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ProviderInfo } from '@kodax-space/space-ipc-schema';
import { I18nProvider } from '../../i18n/I18nProvider.js';
import { CustomProviderForm } from './CustomProviderForm.js';

const glm: ProviderInfo = {
  id: 'glm-gateway',
  displayName: 'glm-gateway',
  apiKeyEnv: 'GLM_GATEWAY_API_KEY',
  protocol: 'openai',
  defaultModel: 'glm-v',
  configured: true,
  configuredSource: 'env',
  isDefault: false,
  isCustom: true,
  baseUrl: 'https://glm.example.com/v1',
  imagePixelCap: 6_100_000,
};

test('editing a custom provider pre-fills its image pixel cap', () => {
  const html = renderToStaticMarkup(
    <I18nProvider>
      <CustomProviderForm provider={glm} onCancel={() => {}} />
    </I18nProvider>,
  );
  assert.match(html, /id="custom-provider-image-pixel-cap"[^>]*value="6100000"/);
});
