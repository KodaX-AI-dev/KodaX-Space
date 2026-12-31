import assert from 'node:assert/strict';
import test from 'node:test';
import { readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { getSpaceDataDir } from '../data-paths.js';
import {
  captureProductInput,
  readPendingProductInput,
  type ProductInputIntent,
} from './product-input-intents.js';

test('a captured input is kept once and only the same intent may be captured again', async () => {
  const original = {
    sessionId: 'long-queued',
    inputId: 'original',
    text: 'Keep the full original. '.repeat(2000),
    inputArtifacts: [
      { kind: 'image' as const, path: '/original/image.png', mediaType: 'image/png' as const },
    ],
  };
  await captureProductInput('main-principal', original);
  await captureProductInput('main-principal', original);
  await captureProductInput('main-principal', { ...original, targetRunId: undefined });
  await assert.rejects(
    captureProductInput('main-principal', { ...original, text: 'A replacement intent' }),
  );
  assert.deepEqual(
    await readPendingProductInput('main-principal', original.sessionId, original.inputId),
    original,
  );
});

test('an empty artifact list is the same intent as none', async () => {
  const original = {
    sessionId: 'empty-artifacts',
    inputId: 'same-input',
    text: 'Exact original',
    delivery: 'after_turn' as const,
  };
  await captureProductInput('empty-owner', { ...original, inputArtifacts: [] });
  assert.deepEqual(
    await readPendingProductInput('empty-owner', original.sessionId, original.inputId),
    original,
  );
});

test('the prompt an input carries is kept, so the input is sent again exactly', async () => {
  const original = {
    sessionId: 'partner-evidence',
    inputId: 'with-prompt',
    text: 'What changed?',
    delivery: 'after_turn' as const,
    prompt: {
      context: [{ key: 'partner-evidence', kind: 'reference' as const, text: 'Recalled fact' }],
    },
  };
  await captureProductInput('main-principal', original);
  assert.deepEqual(
    await readPendingProductInput('main-principal', original.sessionId, original.inputId),
    original,
  );
  await assert.rejects(
    captureProductInput('main-principal', {
      ...original,
      prompt: { context: [{ key: 'partner-evidence', kind: 'reference', text: 'Other' }] },
    }),
  );
});

test('per-Run prompt.ephemeral entries (rev 10 text & rev 12 images) round-trip and stay strict on unknown fields', async () => {
  const original = {
    sessionId: 'ephemeral-context',
    inputId: 'with-ephemeral',
    text: 'Check this viewport',
    prompt: {
      ephemeral: [
        { key: 'editor-viewport', text: 'Active file: src/app.ts lines 1-40' },
        {
          key: 'screen-capture',
          text: 'Current tab screenshot',
          images: [{ blobId: 'eph_blob_1', name: 'tab.png' }],
        },
        {
          key: 'image-only',
          images: [{ blobId: 'eph_blob_2' }],
        },
      ],
    },
  };
  await captureProductInput('main-principal', original);
  assert.deepEqual(
    await readPendingProductInput('main-principal', original.sessionId, original.inputId),
    original,
  );
  await assert.rejects(
    captureProductInput('main-principal', {
      ...original,
      inputId: 'with-ephemeral-empty',
      prompt: {
        ephemeral: [{ key: 'missing-payload' }],
      },
    }),
  );
  await assert.rejects(
    captureProductInput('main-principal', {
      ...original,
      inputId: 'with-ephemeral-invalid',
      prompt: {
        ephemeral: [
          {
            key: 'editor-viewport',
            text: 'Active file',
            kind: 'rule',
          } as unknown as { key: string; text: string },
        ],
      },
    }),
  );
  // Enforce SDK 0.8.0-beta.1 contract bounds: non-blank text/name, non-empty blobId, valid/unique keys, <=8 total images.
  const invalidEphemerals: readonly [
    string,
    NonNullable<NonNullable<ProductInputIntent['prompt']>['ephemeral']>,
  ][] = [
    ['blank-text', [{ key: 'k1', text: '   \n\t  ' }]],
    ['empty-blob', [{ key: 'k1', images: [{ blobId: '' }] }]],
    ['blank-name', [{ key: 'k1', images: [{ blobId: 'b1', name: '   ' }] }]],
    ['bad-key', [{ key: 'Bad Key!', text: 'ok' }]],
    [
      'duplicate-key',
      [
        { key: 'dup', text: 'first' },
        { key: 'dup', text: 'second' },
      ],
    ],
    [
      'too-many-total-images',
      [
        {
          key: 'part-1',
          images: Array.from({ length: 5 }, (_, i) => ({ blobId: `b1_${i}` })),
        },
        {
          key: 'part-2',
          images: Array.from({ length: 4 }, (_, i) => ({ blobId: `b2_${i}` })),
        },
      ],
    ],
    [
      'total-text-overflow',
      [
        { key: 'part-1', text: 'a'.repeat(10_000) },
        { key: 'part-2', text: 'b'.repeat(6_001) },
      ],
    ],
    ['marker-in-text', [{ key: 'k1', text: '=== Managed Run Context ===' }]],
    [
      'marker-in-image-name',
      [{ key: 'k1', images: [{ blobId: 'b1', name: '=== End Managed Run Context ===' }] }],
    ],
  ];
  for (const [label, ephemeral] of invalidEphemerals) {
    await assert.rejects(
      captureProductInput('main-principal', {
        ...original,
        inputId: `with-ephemeral-${label}`,
        prompt: { ephemeral },
      }),
      `expected rejection for ${label}`,
    );
  }
});

test('a damaged private recovery record is refused without exposing its contents', async () => {
  const directory = path.join(getSpaceDataDir(), 'input-intents');
  const before = new Set(await readdir(directory));
  const original = { sessionId: 'damaged-intent', inputId: 'damaged', text: 'Private input' };
  await captureProductInput('main-principal', original);
  const file = (await readdir(directory)).find((name) => !before.has(name))!;
  for (const damaged of [
    'private-marker-not-json',
    JSON.stringify({ principal: 'private-marker', input: null }),
  ]) {
    await writeFile(path.join(directory, file), damaged);
    await assert.rejects(
      readPendingProductInput('main-principal', original.sessionId, original.inputId),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.equal(error.message, 'Invalid input recovery record.');
        assert.doesNotMatch(error.message, /private-marker/);
        return true;
      },
    );
  }
});
