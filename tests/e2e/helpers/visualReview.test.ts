import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { isolatedProcessEnv } from './isolatedProcessEnv.js';
import { findReportRead, readReportPng, visualReviewProvider } from './visualReview.js';

test('even opted-in live review excludes shell credentials before reading environment values', async () => {
  const { KODAX_PROVIDER_SNAPSHOTS } = await import('@kodax-ai/kodax/llm');
  expect(await visualReviewProvider('openai', '0')).toBeUndefined();
  expect(await visualReviewProvider('openai', '1')).toBe('openai');
  for (const name of ['custom', 'constructor', 'codex-cli'])
    expect(await visualReviewProvider(name, '1')).toBeUndefined();
  const names = Object.values(KODAX_PROVIDER_SNAPSHOTS).map(({ apiKeyEnv }) => apiKeyEnv);
  for (const enabled of ['0', '1']) {
    const safe = { PATH: 'example', SPACE_LIVE_VISUAL_REVIEW_E2E: enabled };
    const shell = { ...safe };
    for (const name of new Set([...names, 'CUSTOM_API_KEY', 'OTHER_TOKEN', 'GIT_CONFIG_VALUE_0']))
      Object.defineProperty(shell, name, {
        enumerable: true,
        get() {
          throw new Error('Credential value accessed');
        },
      });
    expect(isolatedProcessEnv(shell)).toEqual(safe);
  }
});

test('the final PNG must match the entire Host blob across independently encoded chunks', async () => {
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    'base64',
  );
  const sha256 = createHash('sha256').update(png).digest('hex');
  const metadata = { mediaType: 'image/png', sha256, byteLength: png.length };
  const first = { ...metadata, data: png.subarray(0, 32).toString('base64'), nextCursor: 'more' };
  const last = { ...metadata, data: png.subarray(32).toString('base64') };
  const read = async (id: string, cursor?: string) => {
    expect(id).toBe('blob');
    if (cursor === undefined) return first;
    expect(cursor).toBe('more');
    return last;
  };
  expect(await readReportPng(read, 'blob', sha256)).toEqual({
    width: 1,
    height: 1,
    sha256,
    bytes: png.length,
  });
  await expect(readReportPng(read, 'blob', '0'.repeat(64))).rejects.toThrow();
  await expect(readReportPng(async () => first, 'blob', sha256)).rejects.toThrow();
});

test('a script image needs a successful read of the exact final PNG and the matching receipt', () => {
  const report = path.resolve('project/report.png');
  const hash = 'a'.repeat(64);
  const script = { toolId: 'cell', name: 'script_exec', result: 'succeeded' };
  const read = { toolId: 'leaf', name: 'read', result: 'succeeded' };
  const image = {
    toolId: script.toolId,
    path: path.resolve('.media', hash),
    mediaType: 'image/png',
    sourceKey: 'read:' + report,
    readId: read.toolId,
    sha256: hash,
  };
  const tools = [script, read];
  expect(findReportRead([image], tools, report, hash)).toBe(image);
  expect(findReportRead([image], [script], report, hash)).toBeUndefined();
  expect(findReportRead([image], [read], report, hash)).toBeUndefined();
  expect(
    findReportRead([image], [script, { ...read, result: 'failed' }], report, hash),
  ).toBeUndefined();
  expect(findReportRead([image], tools, path.resolve('other/report.png'), hash)).toBeUndefined();
  expect(findReportRead([image], tools, report, 'b'.repeat(64))).toBeUndefined();
  const direct = { ...image, toolId: read.toolId };
  expect(findReportRead([direct], [read], report, hash)).toBe(direct);
});
