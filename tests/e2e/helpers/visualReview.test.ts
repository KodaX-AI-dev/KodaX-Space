import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { isolatedProcessEnv } from './isolatedProcessEnv.js';
import {
  findReportRead,
  readReportPng,
  visualReviewProvider,
  visualSkillEvidence,
  collectVisualEvidence,
  visualRequests,
  visualChecks,
  visualComparison,
} from './visualReview.js';

test('comparison evidence keeps only the six reported numbers and match flag', () => {
  const answer = {
    matches: false,
    quarters: {
      Q1: { data: 42, image: 13 },
      Q2: { data: 57, image: 26 },
      Q3: { data: 68, image: 39 },
    },
  };
  const result = visualComparison(JSON.stringify({ ...answer, notes: 'private' }));
  expect(result).toEqual({ comparison: answer, differencesCorrect: true });
  answer.quarters.Q3.image = 38;
  expect(visualComparison(JSON.stringify(answer)).differencesCorrect).toBe(false);
  expect(visualComparison('private text')).toEqual({ differencesCorrect: false });
});

test('automatic and explicit controls independently require Skill invocation, Skill body and Host bytes', () => {
  const image = { width: 960, height: 540, sha256: 'sha' };
  for (const explicitSkillRequested of [true, false]) {
    const evidence = {
      explicitSkillRequested,
      skillInvocation: true,
      skillBodyReturned: true,
      configuredRequests: true,
      report: image,
      hostImage: image,
      exactReportRead: true,
      initialImageSha256: 'sha',
      htmlValuesMatch: true,
      differencesCorrect: true,
    };
    expect(Object.values(visualChecks(evidence)).every(Boolean)).toBe(true);
    for (const key of [
      'skillInvocation',
      'skillBodyReturned',
      'exactReportRead',
      'hostImage',
      explicitSkillRequested ? 'differencesCorrect' : 'htmlValuesMatch',
    ]) {
      expect(
        Object.values(visualChecks({ ...evidence, [key]: undefined })).every(Boolean),
        key,
      ).toBe(false);
    }
    expect(visualChecks({ ...evidence, hostImage: { ...image, sha256: 'other' } }).hostBytes).toBe(
      false,
    );
  }
});

test('only a dispatched physical attempt for this run proves a request, never its image payload', () => {
  const configured = { provider: 'builtin', model: 'test' };
  const request = {
    ...configured,
    state: 'succeeded',
    boundary: 'physical_attempt',
    dispatch: 'dispatched',
    fallback: false,
    target: { kind: 'run', runId: 'run' },
    privateValue: 'redact',
  } as const;
  const operation = { ...request, boundary: 'provider_operation', dispatch: 'unknown' } as const;
  const result = visualRequests([operation, request], configured, 'run');
  expect(result).toMatchObject({ configuredRequests: true, imageInRequest: 'unverified' });
  expect(JSON.stringify(result)).not.toContain('redact');
  expect(visualRequests([operation], configured, 'run').configuredRequests).toBe(false);
  expect(visualRequests([request], configured, 'other').configuredRequests).toBe(false);
  expect(
    visualRequests([request, { ...request, fallback: true }], configured, 'run').configuredRequests,
  ).toBe(false);
});

test('a failed run stays the primary error while independent evidence survives other failures', async () => {
  const runError = new Error('private provider error');
  let saved = '';
  const evidence = { failures: [] as string[], hostImage: false };
  await expect(
    collectVisualEvidence(evidence, {
      run: async () => {
        throw runError;
      },
      requests: async () => {
        throw new Error('private IPC error');
      },
      image: async () => {
        evidence.hostImage = true;
      },
      close: async () => {
        throw new Error('private cleanup error');
      },
      save: async () => {
        saved = JSON.stringify(evidence);
      },
    }),
  ).rejects.toBe(runError);
  expect(JSON.parse(saved)).toEqual({ hostImage: true, failures: ['run', 'requests', 'close'] });
  await expect(
    collectVisualEvidence(
      { failures: [] },
      {
        save: async () => {
          throw new Error('disk full');
        },
      },
    ),
  ).rejects.toThrow('disk full');
});

test('only a successful visual-review call returning the installed builtin body proves a Skill tool result', async () => {
  const { SkillRegistry, expandSkillForLLM } = await import('@kodax-ai/kodax/skills');
  const registry = new SkillRegistry(undefined, {
    projectPaths: [],
    userPaths: [],
    pluginPaths: [],
  });
  await registry.discover();
  const skill = await registry.loadFull('visual-review');
  const { content } = await expandSkillForLLM(skill, 'private-argument', {
    workingDirectory: process.cwd(),
    disableDynamicContext: true,
  });
  const call = {
    status: 'success',
    name: 'skill',
    inputText: '{"skill":"visual-review"}',
    text: content,
  };
  const failed = { ...call, status: 'cancelled' };
  const other = { ...call, inputText: '{"skill":"visual-craft"}' };
  const headings = { ...call, text: '# Visual review\n## Obtain evidence' };
  expect(await visualSkillEvidence([failed, other, headings])).toMatchObject({
    skillInvocation: true,
    skillBodyReturned: false,
  });
  expect(await visualSkillEvidence([other])).toMatchObject({ skillInvocation: false });
  const evidence = await visualSkillEvidence([
    { ...call, inputText: '{"skill":"/skill:visual-review"}' },
  ]);
  expect(evidence).toMatchObject({ skillInvocation: true, skillBodyReturned: true });
  expect(JSON.stringify(evidence)).not.toContain('private-argument');
});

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
  const completed = {
    target: { kind: 'run', runId: 'run' },
    state: 'completed',
    result: 'succeeded',
  } as const;
  const script = { ...completed, toolId: 'cell', name: 'script_exec' };
  const read = { ...completed, toolId: 'leaf', name: 'read' };
  const image = {
    toolId: script.toolId,
    path: path.resolve('.media', hash),
    mediaType: 'image/png',
    sourceKey: 'read:' + report,
    readId: read.toolId,
    sha256: hash,
  };
  const tools = [script, read];
  expect(findReportRead([image], tools, report, hash, 'other')).toBeUndefined();
  expect(
    findReportRead([image], [script, { ...read, state: 'executing' }], report, hash, 'run'),
  ).toBeUndefined();
  expect(findReportRead([image], tools, report, hash, 'run')).toBe(image);
  expect(findReportRead([image], [script], report, hash, 'run')).toBeUndefined();
  expect(findReportRead([image], [read], report, hash, 'run')).toBeUndefined();
  expect(
    findReportRead([image], [script, { ...read, result: 'failed' }], report, hash, 'run'),
  ).toBeUndefined();
  expect(
    findReportRead([image], tools, path.resolve('other/report.png'), hash, 'run'),
  ).toBeUndefined();
  expect(findReportRead([image], tools, report, 'b'.repeat(64), 'run')).toBeUndefined();
  const direct = { ...image, toolId: read.toolId };
  expect(findReportRead([direct], [read], report, hash, 'run')).toBe(direct);
});
