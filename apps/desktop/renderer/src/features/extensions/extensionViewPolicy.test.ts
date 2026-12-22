import assert from 'node:assert/strict';
import test from 'node:test';
import type { SpaceExtensionT } from '@kodax-space/space-ipc-schema';
import {
  buildRestrictedExtensionDocument,
  createExtensionViewSelection,
  enabledPartnerExtensions,
  resolveExtensionView,
} from './extensionViewPolicy.js';

const extension: SpaceExtensionT = {
  installationId: '11111111-1111-4111-8111-111111111111',
  id: 'partner-library',
  name: 'Partner library',
  description: 'Experts and connectors',
  version: '1.0.0',
  enabled: true,
  status: 'active',
  source: 'user',
  firstInstalledAt: 1788134400000,
  installedAt: 1788134400000,
  hasView: true,
  commandCount: 0,
  expertCount: 0,
  connectorCount: 0,
};
const context = { surface: 'partner' as const, projectRoot: '/project', sessionId: 'session-1' };

test('plugin navigation lists only active packages with a UI view in Partner', () => {
  const entries: SpaceExtensionT[] = [
    extension,
    {
      ...extension,
      installationId: '22222222-2222-4222-8222-222222222222',
      id: 'disabled',
      enabled: false,
      status: 'disabled',
    },
    {
      ...extension,
      installationId: '33333333-3333-4333-8333-333333333333',
      id: 'quick-actions',
      enabled: true,
      status: 'active',
      hasView: false,
      commandCount: 4,
    },
    {
      ...extension,
      installationId: '44444444-4444-4444-8444-444444444444',
      id: 'corrupted-html',
      enabled: true,
      status: 'invalid',
      statusReason: 'hash mismatch',
      hasView: true,
    },
  ];
  assert.deepEqual(enabledPartnerExtensions('partner', entries), [extension]);
  assert.deepEqual(enabledPartnerExtensions('code', entries), []);
  assert.deepEqual(enabledPartnerExtensions('partner', []), []);
});

test('view is retained only while its package and session scope are unchanged', () => {
  const selection = createExtensionViewSelection(extension, context);
  assert.equal(resolveExtensionView(selection, context, [extension]), extension);
  for (const nextContext of [
    { ...context, surface: 'code' as const },
    { ...context, projectRoot: '/another-project' },
    { ...context, sessionId: 'session-2' },
  ]) {
    assert.equal(resolveExtensionView(selection, nextContext, [extension]), null);
  }
  assert.equal(resolveExtensionView(selection, context, []), null);
  assert.equal(
    resolveExtensionView(selection, context, [{ ...extension, enabled: false, status: 'disabled' }]),
    null,
  );
  assert.equal(
    resolveExtensionView(selection, context, [{ ...extension, status: 'invalid' }]),
    null,
  );
  assert.equal(
    resolveExtensionView(selection, context, [{ ...extension, hasView: false }]),
    null,
  );
  assert.equal(
    resolveExtensionView(selection, context, [{ ...extension, version: '2.0.0' }]),
    null,
  );
  assert.equal(
    resolveExtensionView(selection, context, [
      { ...extension, installedAt: extension.installedAt + 1 },
    ]),
    null,
  );
  assert.equal(resolveExtensionView(null, context, [extension]), null);
});

test('installed UI is wrapped by an earlier restrictive CSP, not a trusted renderer import', () => {
  const installedHtml =
    '<!doctype html><html><head><style>body{color:red}</style></head><body><h1>Installed library</h1><script>window.ready=true</script></body></html>';
  const document = buildRestrictedExtensionDocument(installedHtml);
  assert.ok(document.indexOf('Content-Security-Policy') < document.indexOf('window.ready=true'));
  for (const directive of [
    "default-src 'none'",
    "connect-src 'none'",
    "frame-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    "object-src 'none'",
    "script-src 'unsafe-inline'",
    "style-src 'unsafe-inline'",
  ])
    assert.ok(document.includes(directive), directive);
  assert.ok(document.includes(installedHtml));
  assert.ok(!document.includes("script-src 'self'"));
});
