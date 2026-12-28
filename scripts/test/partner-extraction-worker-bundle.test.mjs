import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import esbuild from 'esbuild';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const WORKER_ENTRY = path.join(
  REPO_ROOT,
  'apps',
  'desktop',
  'electron',
  'kodax',
  'partner-source-extraction-worker.ts',
);

const MINIMAL_PDF = Buffer.from(
  [
    '%PDF-1.4',
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >> endobj',
    '4 0 obj << /Length 49 >> stream',
    'BT /F1 12 Tf 72 720 Td (Bundled PDF Worker OK) Tj ET',
    'endstream endobj',
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
    'xref',
    '0 6',
    '0000000000 65535 f ',
    '0000000009 00000 n ',
    '0000000058 00000 n ',
    '0000000115 00000 n ',
    '0000000241 00000 n ',
    '0000000340 00000 n ',
    'trailer << /Size 6 /Root 1 0 R >>',
    'startxref',
    '410',
    '%%EOF',
    '',
  ].join('\n'),
  'ascii',
);

function runBundledWorker(workerPath, format, bytes) {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const transferBuffer = copy.buffer;
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerPath, {
      workerData: { version: 2, format, bytes: transferBuffer },
      transferList: [transferBuffer],
      argv: [],
      env: {},
      execArgv: [],
    });
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      void worker.terminate().finally(() => fn(value));
    };
    worker.once('message', (response) => finish(resolve, response));
    worker.once('error', (error) => finish(reject, error));
    worker.once('exit', (code) => {
      if (!settled) finish(reject, new Error(`worker exited early with code ${code}`));
    });
  });
}

test('esbuild-bundled partner-source-extraction-worker extracts PDF without an external pdf.worker.mjs', async () => {
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'kodax-pdf-worker-bundle-'));
  const bundlePath = path.join(scratch, 'partner-source-extraction-worker.js');
  try {
    // Match scripts/build-main.mjs CJS single-file production bundling inside an isolated
    // temp directory with no sibling pdf.worker.mjs and no ancestor node_modules.
    await fs.writeFile(
      path.join(scratch, 'package.json'),
      JSON.stringify({ name: 'worker-bundle-probe', type: 'commonjs' }),
      'utf8',
    );
    await esbuild.build({
      entryPoints: [WORKER_ENTRY],
      outfile: bundlePath,
      bundle: true,
      platform: 'node',
      target: 'node24',
      format: 'cjs',
      minify: true,
      logLevel: 'silent',
    });

    const response = await runBundledWorker(bundlePath, 'PDF', MINIMAL_PDF);
    assert.equal(
      response.ok,
      true,
      `expected bundled PDF extraction to succeed, got: ${JSON.stringify(response)}`,
    );
    assert.equal(response.format, 'PDF');
    assert.match(response.text, /Bundled PDF Worker OK/);
    assert.equal(response.units[0]?.locator?.kind, 'pdf_page');
    assert.equal(response.units[0]?.locator?.page, 1);
  } finally {
    await fs.rm(scratch, { recursive: true, force: true });
  }
});
