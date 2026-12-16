import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

test('release smoke accepts the installed v2 Host inventory and rejects missing Host sidecars', async () => {
  const smoke = await import(new URL('../../../../scripts/smoke-pack.mjs', import.meta.url).href);
  const sdk = new URL('../../../../node_modules/@kodax-ai/kodax/', import.meta.url);
  const files = new Set(
    (await readdir(sdk, { recursive: true })).map((file) => file.replaceAll('\\', '/')),
  );
  assert.doesNotThrow(() => smoke.verifyKodaxPackageFiles(files));
  for (const name of [
    'dist/host-rpc-protocol.js',
    'dist/host-protocol.contract.json',
    'dist/host-protocol.conformance.json',
    'dist/search-worker.cjs',
    'dist/windows-native-scripts.json',
    'dist/sdk-browser.js',
  ]) {
    files.delete(name);
    assert.throws(
      () => smoke.verifyKodaxPackageFiles(files),
      (error: Error) => error.message.includes(name),
    );
    files.add(name);
  }
});

test('electron-builder keeps the complete KodaX native authority on the physical filesystem', async () => {
  const source = await readFile(
    new URL('../../../../electron-builder.yml', import.meta.url),
    'utf8',
  );

  assert.match(
    source,
    /asarUnpack:[\s\S]*['"]\*\*\/node_modules\/@kodax-ai\/kodax\/dist\/native\/\*\*['"]/,
  );
});

test('external-agent gateway preserves the Electron CJS require boundary', async () => {
  const gatewayUrl = new URL('../kodax/external-agent-gateway.ts', import.meta.url);
  const gatewayPath = fileURLToPath(gatewayUrl);
  const bundle = await build({
    bundle: true,
    entryPoints: [gatewayPath],
    external: ['@kodax-ai/kodax', '@kodax-ai/kodax/*'],
    format: 'cjs',
    logLevel: 'silent',
    platform: 'node',
    target: 'node24',
    write: false,
  });
  const output = bundle.outputFiles[0];
  assert.ok(output);

  const bundledModule: { exports: Record<string, unknown> } = { exports: {} };
  const requireFromGateway = createRequire(gatewayUrl);
  const evaluateCommonJs = new Function(
    'require',
    'module',
    'exports',
    '__filename',
    '__dirname',
    output.text,
  );

  assert.doesNotThrow(() => {
    evaluateCommonJs(
      requireFromGateway,
      bundledModule,
      bundledModule.exports,
      gatewayPath,
      path.dirname(gatewayPath),
    );
  });
  assert.equal(typeof bundledModule.exports.ExternalAgentGateway, 'function');
});
