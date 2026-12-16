import { expect, test } from '@playwright/test';
import path from 'node:path';
import { findReportRead, visualReviewEnv } from './visualReview.js';

test('only opted-in live visual review forwards the selected built-in provider key', async () => {
  const env = {
    OPENAI_API_KEY: 'fixture-selected',
    ANTHROPIC_API_KEY: 'fixture-other',
    CUSTOM_API_KEY: 'fixture-custom',
  };
  expect(await visualReviewEnv('openai', env)).toEqual({});
  const enabled = { ...env, SPACE_LIVE_VISUAL_REVIEW_E2E: '1' };
  expect(await visualReviewEnv('openai', enabled)).toEqual({ OPENAI_API_KEY: 'fixture-selected' });
  expect(await visualReviewEnv('custom', enabled)).toEqual({});
  expect(await visualReviewEnv('constructor', enabled)).toEqual({});
  expect(await visualReviewEnv('openai', { ...enabled, OPENAI_API_KEY: '' })).toEqual({});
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
